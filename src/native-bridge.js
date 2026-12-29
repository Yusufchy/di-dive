/**
 * Persistent Win64 Native Daemon Supervisor (`di-drive-native.exe`).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Wire protocol (UTF-8 newline-delimited JSON over stdio):
 *   Request  : { id: "1", method: "ui_tree", params: {...} }
 *   Response : { id: "1", ok: true, result: {...} } | { id: "1", ok: false, error: "..." }
 *   Events   : { event: "ready" | "kill_switch", data: {...} }
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { ensureNativeBuilt } = require('../native/windows/build');

const DEFAULT_CALL_TIMEOUT_MS = 15000;
const MAX_CALL_TIMEOUT_MS = 60000;
const READY_TIMEOUT_MS = 15000;
const MAX_RESTART_ATTEMPTS = 5;
const HOT_RELOAD_CHECK_INTERVAL_MS = 3000;

class NativeBridge extends EventEmitter {
  constructor({ exePath = null, stateDir = null, autoRestart = true, quietBuild = true, autoHotReload = true } = {}) {
    super();
    this.exePath = exePath;
    this.stateDir = stateDir ? path.resolve(stateDir) : null;
    this.autoRestart = autoRestart;
    this.quietBuild = quietBuild;
    this.autoHotReload = autoHotReload;

    this._proc = null;
    this._rl = null;
    this._reqId = 0;
    this._pending = new Map();
    this._startPromise = null;
    this._ready = false;
    this._readyInfo = null;
    this._stopping = false;
    this._restartCount = 0;
    this._restartTimer = null;
    this._loadedBinaryHash = null;
    this._lastHashCheckMs = 0;
  }

  _readBinaryHashFile() {
    if (!this.exePath) return null;
    try {
      const hashFile = path.join(path.dirname(this.exePath), 'di-drive-native.sha256');
      if (fs.existsSync(hashFile)) {
        return fs.readFileSync(hashFile, 'utf8').trim();
      }
    } catch (_e) {}
    return null;
  }

  async _maybeHotReloadBinary() {
    if (!this.autoHotReload || !this.isReady || this._pending.size > 0 || this._startPromise) return;
    const now = Date.now();
    if (now - this._lastHashCheckMs < HOT_RELOAD_CHECK_INTERVAL_MS) return;
    this._lastHashCheckMs = now;
    const diskHash = this._readBinaryHashFile();
    if (diskHash && this._loadedBinaryHash && diskHash !== this._loadedBinaryHash) {
      await this.stop();
      this._stopping = false;
      await this.start();
    }
  }

  get isRunning() {
    return Boolean(this._proc && !this._proc.killed && this._proc.exitCode === null);
  }

  get isReady() {
    return this._ready && this.isRunning;
  }

  get readyInfo() {
    return this._readyInfo;
  }

  get pid() {
    return this._proc ? this._proc.pid : null;
  }

  async start() {
    if (this._ready && this.isRunning) {
      return this._readyInfo;
    }
    if (this._startPromise) {
      return this._startPromise;
    }

    this._stopping = false;
    this._startPromise = this._spawnAndAwaitReady();
    try {
      const info = await this._startPromise;
      this._restartCount = 0;
      return info;
    } finally {
      this._startPromise = null;
    }
  }

  _spawnAndAwaitReady() {
    return new Promise((resolve, reject) => {
      let binaryPath = this.exePath;
      if (!binaryPath) {
        try {
          binaryPath = ensureNativeBuilt({ quiet: this.quietBuild });
          this.exePath = binaryPath;
        } catch (err) {
          reject(err);
          return;
        }
      }

      const childEnv = { ...process.env };
      if (this.stateDir) {
        childEnv.DI_DRIVE_STATE_DIR = this.stateDir;
      }
      const proc = spawn(binaryPath, [], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: childEnv,
        windowsHide: true
      });
      this._loadedBinaryHash = this._readBinaryHashFile();
      this._lastHashCheckMs = Date.now();
      this._proc = proc;
      this._ready = false;

      let settled = false;
      let stderrBuf = '';

      const readyTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error(`di-drive-native.exe timed out waiting for ready event (${READY_TIMEOUT_MS}ms). ${stderrBuf}`.trim()));
          this._killChild(proc);
        }
      }, READY_TIMEOUT_MS);
      readyTimer.unref?.();

      const rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
      this._rl = rl;

      rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch (_e) {
          return;
        }

        if (msg && msg.event) {
          if (msg.event === 'ready') {
            this._ready = true;
            this._readyInfo = msg.data || {};
            if (!settled) {
              settled = true;
              clearTimeout(readyTimer);
              resolve(this._readyInfo);
            }
            this.emit('ready', this._readyInfo);
          } else {
            this.emit(msg.event, msg.data || {});
            this.emit('event', msg);
          }
          return;
        }

        if (msg && msg.id !== undefined && msg.id !== null) {
          const key = String(msg.id);
          const pending = this._pending.get(key);
          if (pending) {
            this._pending.delete(key);
            clearTimeout(pending.timer);
            if (msg.ok) {
              pending.resolve(msg.result);
            } else {
              pending.reject(new Error(msg.error || 'Native daemon returned an error.'));
            }
          }
        }
      });

      proc.stderr.on('data', (chunk) => {
        stderrBuf = (stderrBuf + chunk.toString('utf8')).slice(-1000);
      });

      proc.on('error', (err) => {
        clearTimeout(readyTimer);
        if (!settled) {
          settled = true;
          reject(err);
        }
        this._rejectAllPending(err);
        this.emit('error_event', err);
      });

      proc.on('exit', (code, signal) => {
        clearTimeout(readyTimer);
        if (this._proc === proc) {
          this._proc = null;
        }
        if (this._rl === rl) {
          try {
            rl.close();
          } catch (_e) {}
          this._rl = null;
        }
        this._ready = false;

        const exitErr = new Error(`di-drive-native.exe exited (code=${code}, signal=${signal || 'none'}).`);
        if (!settled) {
          settled = true;
          reject(exitErr);
        }
        this._rejectAllPending(exitErr);
        this.emit('exit', { code, signal, intentional: this._stopping });

        if (!this._stopping && this.autoRestart && this._restartCount < MAX_RESTART_ATTEMPTS) {
          this._restartCount += 1;
          const delayMs = Math.min(4000, 300 * this._restartCount);
          this._restartTimer = setTimeout(() => {
            this._restartTimer = null;
            if (!this._stopping) {
              this.start().catch(() => {});
            }
          }, delayMs);
          this._restartTimer.unref?.();
        }
      });
    });
  }

  async call(method, params = {}, timeoutMs = DEFAULT_CALL_TIMEOUT_MS) {
    if (this._stopping) {
      throw new Error('NativeBridge has been stopped.');
    }
    await this._maybeHotReloadBinary();
    if (!this.isReady) {
      await this.start();
    }
    if (!this._proc || !this._proc.stdin || this._proc.stdin.destroyed) {
      throw new Error('Native daemon stdin is not writable.');
    }

    const boundedTimeout = Math.max(500, Math.min(MAX_CALL_TIMEOUT_MS, Number(timeoutMs) || DEFAULT_CALL_TIMEOUT_MS));
    const id = String(++this._reqId);
    const payload = JSON.stringify({ id, method, params: params || {} });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this._pending.delete(id)) {
          reject(new Error(`Native call "${method}" timed out after ${boundedTimeout}ms.`));
        }
      }, boundedTimeout);
      timer.unref?.();

      this._pending.set(id, { resolve, reject, timer, method });

      try {
        this._proc.stdin.write(`${payload}\n`, 'utf8');
      } catch (err) {
        this._pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  _rejectAllPending(err) {
    for (const [id, entry] of this._pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this._pending.delete(id);
    }
  }

  _killChild(proc) {
    if (!proc) return;
    try {
      proc.stdin?.end();
    } catch (_e) {}
    try {
      if (!proc.killed && proc.exitCode === null) {
        proc.kill();
      }
    } catch (_e) {}
  }

  async stop() {
    this._stopping = true;
    if (this._restartTimer) {
      clearTimeout(this._restartTimer);
      this._restartTimer = null;
    }
    this._rejectAllPending(new Error('NativeBridge stopped.'));

    const proc = this._proc;
    this._proc = null;
    this._ready = false;

    if (this._rl) {
      try {
        this._rl.close();
      } catch (_e) {}
      this._rl = null;
    }

    if (!proc || proc.exitCode !== null) {
      return;
    }

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      const forceTimer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch (_e) {
          try {
            proc.kill();
          } catch (_e2) {}
        }
        finish();
      }, 1500);
      forceTimer.unref?.();

      proc.once('exit', () => {
        clearTimeout(forceTimer);
        finish();
      });

      this._killChild(proc);
    });
  }
}

module.exports = {
  NativeBridge,
  DEFAULT_CALL_TIMEOUT_MS,
  MAX_CALL_TIMEOUT_MS
};
