'use strict';

/**
 * DI Dive — Evidence-First Diagnosis, Per-Host Context Preservation & Authorized Workflow Engine.
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Responsibilities:
 *   1. Problem Report Classification (multilingual: Bengali, Banglish, English, Hindi, Urdu, etc.)
 *   2. Strict Facts vs. Hypotheses Diagnosis Engine (never presents hypotheses as verified facts)
 *   3. Safe Read-Only Local System Evidence Collector (zero system changes, zero credentials/PII)
 *   4. Authorization-Gated Workflow Planner & Closed-Loop Verifier (respects read_only / ask / auto / kill-switch)
 *   5. Per-Host Context Store (preserves selected-host turns, pending clarification, diagnosis & cross-host handoff)
 */

const { execFileSync } = require('node:child_process');
const { redactSecrets } = require('./security');
const { normalizeHostChoice } = require('./hosts/session-store');

const MAX_HOST_TURNS = 8;
const CLARIFICATION_TTL_MS = 5 * 60 * 1000;

function sanitizeText(input, maxLen = 320) {
  let text = redactSecrets(String(input ?? ''));
  text = text.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  // Mask Windows user SIDs (keep only relative RID suffix) and email addresses
  text = text.replace(/S-1-5-21-\d+-\d+-\d+-(\d+)/g, 'S-1-5-21-***-$1');
  text = text.replace(/S-1-5-96-0-\d+/g, 'S-1-5-96-0-*');
  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]');
  if (text.length > maxLen) text = `${text.slice(0, maxLen)}...`;
  return text;
}

function detectUtteranceLanguage(text) {
  const s = String(text || '');
  if (/[\u0980-\u09FF]/.test(s)) return 'bn';
  if (/[\u0900-\u097F]/.test(s)) return 'hi';
  if (/[\u0600-\u06FF]/.test(s)) return 'ur';
  if (/[\u4E00-\u9FFF]/.test(s)) return 'zh';
  if (/[\u3040-\u30FF]/.test(s)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(s)) return 'ko';
  if (/\b(?:por\s+qué|arregla|abre|revisa|problema|falla|correo|ventana)\b/i.test(s)) return 'es';
  if (/\b(?:pourquoi|ouvre|vérifie|problème|fenêtre|fichier)\b/i.test(s)) return 'fr';
  if (/\b(?:warum|öffne|prüfe|fehler|problem|datei|fenster)\b/i.test(s)) return 'de';
  return 'en';
}

/**
 * Classifies whether a user utterance describes a technical/PC/browser/voice problem
 * requiring read-only evidence collection before planning any fix.
 */
function classifyProblemReport(rawText) {
  const s = String(rawText || '').normalize('NFKC').trim();
  if (!s) {
    return {
      isProblemReport: false,
      category: 'none',
      requiresEvidenceFirst: false,
      noHypothesisAsFact: true,
      evidenceChecklist: []
    };
  }

  const problemSignalRe =
    /(?:\b(?:problem|issue|bug|error|fail(?:ed|ing|s)?|broken|crash(?:ed|ing|es)?|freeze|frozen|hang(?:ing|s)?|stuck|slow|not\s+working|doesn['’]t\s+work|won['’]t\s+(?:open|start|load|connect)|why\s+(?:is|does|did)|diagnos(?:e|is)|troubleshoot|root\s+cause|temporary\s+profile|fresh\s+windows|reset\s+after\s+restart|keeps?\s+(?:restarting|resetting|disconnecting|failing)|permission\s+denied|access\s+denied|file\s+not\s+found|no\s+space\s+left|disk\s+full)\b|(?:সমস্যা|কাজ\s+করছে\s+না|কাজ\s+করে\s+না|কাজ\s+করতেছে\s+না|ক্র্যাশ|হ্যাং|আটকে\s+আছে|পারমিশন\s+(?:নাই|নেই|ডিনাইড)|কেন\s+(?:হচ্ছে|হয়|হয়েছে|হলো|নাই)|কারণ\s+(?:বের|কী|কি|খুঁজে|যাচাই)|নতুন\s*(?:\/fresh)?\s*উইন্ডোজ|রিস্টার্ট(?:ের|\s+করলে|\s+এ).*?(?:নতুন|fresh|ফিরে|ফেরে|মুছে)|প্রোফাইল\s+(?:সমস্যা|লোড|হারিয়ে)|সমस्या|काम\s+नहीं\s+कर|کام\s+نہیں\s+کر|problème|problema|fehler))/iu;

  const isProblemReport = problemSignalRe.test(s);
  if (!isProblemReport) {
    return {
      isProblemReport: false,
      category: 'none',
      requiresEvidenceFirst: false,
      noHypothesisAsFact: true,
      evidenceChecklist: []
    };
  }

  let category = 'general_problem';
  let evidenceChecklist = [
    'Inspect live desktop state (`desktop_status`, `desktop_list_windows`) read-only',
    'Inspect relevant local logs or error outputs read-only before proposing changes'
  ];

  if (/(?:restart|reboot|profile|temp(?:orary)?\s+profile|fresh\s+windows|desktop\s+reset|boot|logon|logoff|রিস্টার্ট|প্রোফাইল|নতুন\s*উইন্ডোজ|আগের\s+পরিবেশ)/iu.test(s)) {
    category = 'windows_profile_boot';
    evidenceChecklist = [
      'Inspect active USERPROFILE path and C:\\Users\\TEMP* directories (read-only)',
      'Inspect HKLM ProfileList state flags and .bak keys (read-only)',
      'Inspect Microsoft-Windows-User Profiles Service Application & Operational events (1508/1511/1512/1515/1542/1552/67)',
      'Inspect System Kernel-Boot (27) / Fast Startup (HiberbootEnabled) and disk free space'
    ];
  } else if (/(?:chrome|browser|tab|website|page|http\s*[45]\d\d|console\s+error|network|cors|hydration|extension|ক্রোম|ব্রাউজার|ওয়েবসাইট|ওয়েবসাইট|ট্যাব|পেজ)/iu.test(s)) {
    category = 'browser_web_runtime';
    evidenceChecklist = [
      'Inspect connected Chrome hubs (`desktop_browser_handoff(status)`)',
      'Read active tab URL, DOM readiness (`chrome_deep_read`), console logs (`chrome_get_console_logs`), and failed network calls (`chrome_get_network_logs`) read-only'
    ];
  } else if (/(?:voice|mic|microphone|stt|whisper|audio|mcp|dock|host|codex|claude|deepseek|antigravity|ভয়েস|ভয়েস|মাইক|কণ্ঠ|ডক)/iu.test(s)) {
    category = 'voice_audio_mcp';
    evidenceChecklist = [
      'Inspect `/health`, `/api/hosts/status`, and `/api/voice/diagnostics` read-only',
      'Verify activeHost, preferredHost, dockedHost, routingSource, captureState, and lastAudioDiagnostics',
      'Run isolated read-only MCP stdio handshake check (`probe-mcp`) without touching host configs'
    ];
  } else if (/(?:disk|storage|space|permission|access\s+denied|file\s+not\s+found|path|ডিস্ক|ফাইল|ফোল্ডার|পারমিশন)/iu.test(s)) {
    category = 'filesystem_disk';
    evidenceChecklist = [
      'Check target path existence, disk free space, and read-only ACL summary',
      'Check recent relevant application/system error events'
    ];
  } else if (/(?:app|window|crash|freeze|hang|slow|উইন্ডো|অ্যাপ|ক্র্যাশ|হ্যাং)/iu.test(s)) {
    category = 'app_crash_freeze';
    evidenceChecklist = [
      'Inspect visible window/process state (`desktop_list_windows`, `desktop_status`) read-only',
      'Inspect recent Application Error / Application Hang events read-only'
    ];
  }

  return {
    isProblemReport: true,
    category,
    requiresEvidenceFirst: true,
    noHypothesisAsFact: true,
    evidenceChecklist
  };
}

/**
 * Pure, deterministic Evidence-First Root-Cause Analyzer.
 * Strict Epistemic Invariant:
 *   - `observedFacts` contains ONLY directly observed values from `evidence`.
 *   - `verifiedRootCause` is populated ONLY when concrete causal evidence proves it; otherwise `null`.
 *   - Unproven explanations are ALWAYS placed inside `hypotheses` with `status: 'unverified_hypothesis'`.
 */
function analyzeDiagnosticEvidence(category, evidence = {}) {
  const cat = String(category || 'general_problem');
  const ev = evidence && typeof evidence === 'object' ? evidence : {};
  const observedFacts = [];
  const hypotheses = [];
  const missingEvidence = [];
  let verifiedRootCause = null;

  const addFact = (id, source, text, raw = null) => {
    observedFacts.push({
      id,
      source: String(source),
      evidence: sanitizeText(text, 320),
      ...(raw !== null ? { data: raw } : {})
    });
  };

  if (cat === 'windows_profile_boot') {
    const wp = ev.windowsProfile && typeof ev.windowsProfile === 'object' ? ev.windowsProfile : null;
    if (!wp) {
      missingEvidence.push('Windows profile state (USERPROFILE, ProfileList registry, User Profiles Service events) was not provided or could not be read.');
      hypotheses.push({
        id: 'hyp_temp_profile',
        statement: 'Intermittent temporary profile fallback or multi-account sign-in could produce an alternating fresh-vs-normal desktop.',
        status: 'unverified_hypothesis',
        requiredEvidence: 'Read HKLM ProfileList, C:\\Users\\TEMP*, and User Profiles Service Application/Operational event logs.'
      });
    } else {
      if (wp.userProfile) {
        addFact(
          'F_ACTIVE_PROFILE',
          'windows_env',
          `Current USERPROFILE is "${wp.userProfile}" (isTempProfilePath=${Boolean(wp.isTempProfilePath)}).`,
          { userProfile: sanitizeText(wp.userProfile, 120), isTempProfilePath: Boolean(wp.isTempProfilePath) }
        );
      }
      if (Array.isArray(wp.tempProfileFolders)) {
        addFact(
          'F_TEMP_FOLDERS',
          'filesystem_readonly',
          wp.tempProfileFolders.length > 0
            ? `Found ${wp.tempProfileFolders.length} temporary profile folder(s) under C:\\Users: ${wp.tempProfileFolders.slice(0, 8).join(', ')}.`
            : 'No TEMP* profile folders found under C:\\Users.',
          { count: wp.tempProfileFolders.length, folders: wp.tempProfileFolders.slice(0, 8) }
        );
      }
      if (Array.isArray(wp.profileListEntries)) {
        const bakEntries = wp.profileListEntries.filter((e) => e && e.hasBak);
        const tempFlagEntries = wp.profileListEntries.filter((e) => e && e.isTempFlag);
        addFact(
          'F_PROFILE_LIST',
          'registry_readonly',
          `ProfileList has ${wp.profileListEntries.length} user entry(ies); .bak keys=${bakEntries.length}, tempStateFlag=${tempFlagEntries.length}.`,
          { total: wp.profileListEntries.length, bakCount: bakEntries.length, tempFlagCount: tempFlagEntries.length }
        );
      }
      if (typeof wp.hiberbootEnabled === 'number' || typeof wp.hiberbootEnabled === 'boolean') {
        addFact(
          'F_FAST_STARTUP',
          'registry_readonly',
          `Fast Startup (HiberbootEnabled) is ${wp.hiberbootEnabled ? 'ENABLED (1)' : 'DISABLED (0)'}.`,
          { hiberbootEnabled: Number(Boolean(wp.hiberbootEnabled)) }
        );
      }
      if (Number.isFinite(wp.cDriveFreeGB)) {
        addFact(
          'F_DISK_SPACE',
          'filesystem_readonly',
          `System drive C: has ${wp.cDriveFreeGB} GB free.`,
          { cDriveFreeGB: wp.cDriveFreeGB }
        );
      }
      const counts = wp.eventCounts && typeof wp.eventCounts === 'object' ? wp.eventCounts : {};
      const lockProcs = Array.isArray(wp.registryLockProcesses) ? wp.registryLockProcesses : [];
      const tempLogons = Number(wp.temporaryLogonCount || 0);

      if (Object.keys(counts).length > 0) {
        const summaryParts = Object.entries(counts)
          .filter(([, c]) => Number(c) > 0)
          .map(([id, c]) => `ID=${id}:${c}`);
        addFact(
          'F_PROFILE_EVENTS',
          'eventlog_application',
          summaryParts.length > 0
            ? `User Profiles Service events observed: ${summaryParts.join(', ')}.`
            : 'No User Profiles Service error events observed in the sampled window.',
          counts
        );
      } else {
        missingEvidence.push('Application Event Log entries for Microsoft-Windows-User Profiles Service were not available.');
      }

      if (tempLogons > 0) {
        addFact(
          'F_TEMP_LOGON',
          'eventlog_operational',
          `Observed ${tempLogons} Temporary Profile logon event(s) (Operational ID=67).`,
          { temporaryLogonCount: tempLogons }
        );
      }
      if (lockProcs.length > 0) {
        addFact(
          'F_HIVE_LOCK_PROCS',
          'eventlog_application_1552',
          `User hive registry-lock processes logged in Event ID 1552: ${lockProcs.slice(0, 6).map((p) => `${p.name} (${p.count})`).join(', ')}.`,
          { processes: lockProcs.slice(0, 6) }
        );
      }

      // Causal determination ONLY when direct proof exists!
      const hasTempFallbackProof = Number(counts['1511'] || 0) > 0 || tempLogons > 0 || Boolean(wp.isTempProfilePath);
      const hasHiveLockProof = Number(counts['1512'] || 0) > 0 || Number(counts['1552'] || 0) > 0 || Number(counts['1542'] || 0) > 0;
      const hasBackupRecoveryProof = Number(counts['1515'] || 0) > 0;

      if (hasTempFallbackProof && hasHiveLockProof) {
        const supporting = ['F_PROFILE_EVENTS'];
        if (tempLogons > 0) supporting.push('F_TEMP_LOGON');
        if (lockProcs.length > 0) supporting.push('F_HIVE_LOCK_PROCS');
        if (Array.isArray(wp.tempProfileFolders) && wp.tempProfileFolders.length > 0) supporting.push('F_TEMP_FOLDERS');
        verifiedRootCause = {
          summary:
            'Windows fell back to a Temporary Profile (Event ID 1511 / Operational ID 67) because the user registry hive (NTUSER.DAT / UsrClass.dat) remained locked by running processes during logoff/restart (Event IDs 1512/1552/1542)' +
            (hasBackupRecoveryProof ? ', then restored the backed-up regular profile on a subsequent clean logon (Event ID 1515).' : '.'),
          confidence: 'verified_by_evidence',
          supportingFactIds: supporting
        };
        if (lockProcs.length > 1) {
          hypotheses.push({
            id: 'hyp_first_locker',
            statement: 'Event ID 1552 logs multiple concurrent processes holding handles to the user hive; which single process acquired the initial lock before logoff cannot be isolated solely from Event ID 1552.',
            status: 'unverified_hypothesis',
            requiredEvidence: 'Shutdown ETW/Process Monitor handle trace at logoff time.'
          });
        }
        if (wp.hiberbootEnabled) {
          hypotheses.push({
            id: 'hyp_fast_startup_amplifier',
            statement: 'Enabled Fast Startup (HiberbootEnabled=1) may carry incomplete shutdown/hive state across hybrid boots (boot type 0x1), increasing recurrence likelihood.',
            status: 'unverified_hypothesis',
            requiredEvidence: 'Observe recurrence rate after testing with Fast Startup disabled (requires user authorization).'
          });
        }
      } else if (hasTempFallbackProof) {
        verifiedRootCause = {
          summary: 'Windows logged the user into a Temporary Profile (Event ID 1511 / Operational ID 67), explaining the fresh-Windows appearance.',
          confidence: 'verified_by_evidence',
          supportingFactIds: observedFacts.map((f) => f.id)
        };
        missingEvidence.push('Underlying trigger for why the regular profile could not be loaded (no Event ID 1512/1552/1508 or disk/ACL error observed in supplied evidence).');
        hypotheses.push({
          id: 'hyp_profile_load_trigger',
          statement: 'Possible triggers include an unreleased user registry hive handle, profile ACL mismatch, or third-party security software locking NTUSER.DAT.',
          status: 'unverified_hypothesis',
          requiredEvidence: 'Inspect Event IDs 1508, 1512, 1542, 1552 and NTFS ACLs on NTUSER.DAT / UsrClass.dat.'
        });
      } else {
        // Insufficient causal evidence -> verifiedRootCause MUST stay null!
        missingEvidence.push('No Temporary Profile logon (ID 1511 / Operational ID 67) or hive-lock error (ID 1512/1552) was observed in the available evidence.');
        hypotheses.push({
          id: 'hyp_unconfirmed_profile_or_account',
          statement: 'Alternating desktop environments are commonly caused by Windows Temporary Profile fallback, signing into a different local/Microsoft account, or OneDrive Known Folder sync switching—none of which is confirmed by the current evidence alone.',
          status: 'unverified_hypothesis',
          requiredEvidence: 'Collect Application Event Log (Microsoft-Windows-User Profiles Service) and Operational ID 67 history covering the exact restart timestamps.'
        });
      }
    }
  } else if (cat === 'browser_web_runtime') {
    const br = ev.browser && typeof ev.browser === 'object' ? ev.browser : null;
    if (!br) {
      missingEvidence.push('Live browser console logs, network logs, and tab URL/DOM state were not provided.');
      hypotheses.push({
        id: 'hyp_browser_uninspected',
        statement: 'Page errors may stem from client-side JavaScript exceptions, failed API requests (4xx/5xx), expired auth cookies, or blocked CORS/CSP resources.',
        status: 'unverified_hypothesis',
        requiredEvidence: 'Inspect via chrome_get_console_logs, chrome_get_network_logs, and chrome_deep_read.'
      });
    } else {
      const consoleErrors = Array.isArray(br.consoleErrors) ? br.consoleErrors : [];
      const failedRequests = Array.isArray(br.failedRequests) ? br.failedRequests : [];
      if (br.url) addFact('F_TAB_URL', 'chrome_cdp', `Active tab URL: ${sanitizeText(br.url, 180)}.`);
      if (consoleErrors.length > 0) {
        addFact('F_CONSOLE_ERRORS', 'chrome_console', `Observed ${consoleErrors.length} console error(s): ${sanitizeText(consoleErrors[0], 180)}`, { count: consoleErrors.length });
      }
      if (failedRequests.length > 0) {
        const first = failedRequests[0];
        addFact('F_FAILED_NETWORK', 'chrome_network', `Observed ${failedRequests.length} failed request(s), e.g. HTTP ${first.status || 'ERR'} on ${sanitizeText(first.url || '', 140)}.`, { count: failedRequests.length });
      }
      if (consoleErrors.length > 0 || failedRequests.length > 0) {
        verifiedRootCause = {
          summary: [
            failedRequests.length > 0 ? `Failed network request(s) observed (e.g. HTTP ${failedRequests[0].status || 'ERR'})` : '',
            consoleErrors.length > 0 ? `Runtime console exception(s) observed (${sanitizeText(consoleErrors[0], 120)})` : ''
          ].filter(Boolean).join('; ') + '.',
          confidence: 'verified_by_evidence',
          supportingFactIds: observedFacts.filter((f) => f.id === 'F_CONSOLE_ERRORS' || f.id === 'F_FAILED_NETWORK').map((f) => f.id)
        };
      } else {
        missingEvidence.push('Zero console errors and zero failed network requests observed on the inspected tab.');
        hypotheses.push({
          id: 'hyp_ui_or_extension_conflict',
          statement: 'If the page still behaves unexpectedly without console/network errors, the issue could be an app-state logic defect or browser extension interference.',
          status: 'unverified_hypothesis',
          requiredEvidence: 'Inspect DOM state via chrome_deep_read or reproduce in an isolated tab.'
        });
      }
    }
  } else if (cat === 'voice_audio_mcp') {
    const vc = ev.voice && typeof ev.voice === 'object' ? ev.voice : null;
    if (!vc) {
      missingEvidence.push('Live voice diagnostics (/api/voice/diagnostics) and host router status (/api/hosts/status) were not provided.');
      hypotheses.push({
        id: 'hyp_voice_routing_or_capture',
        statement: 'Voice failure could be caused by microphone capture startup failure, an offline selected/docked host, or an active Kill Switch/Pause state.',
        status: 'unverified_hypothesis',
        requiredEvidence: 'Inspect /health, /api/hosts/status, and /api/voice/diagnostics.'
      });
    } else {
      addFact('F_VOICE_HOST', 'host_router', `activeHost=${vc.activeHost || 'none'}, preferredHost=${vc.preferredHost || 'auto'}, dockedHost=${vc.dockedHost || 'none'}, routingSource=${vc.routingSource || 'none'}.`);
      if (vc.killSwitchLatched || vc.paused) {
        addFact('F_SAFETY_HALT', 'hub_safety', `DI Dive safety halt active (paused=${Boolean(vc.paused)}, killSwitchLatched=${Boolean(vc.killSwitchLatched)}).`);
        verifiedRootCause = {
          summary: 'Voice/automation execution is blocked because DI Dive Pause or Hard Kill Switch is active.',
          confidence: 'verified_by_evidence',
          supportingFactIds: ['F_SAFETY_HALT']
        };
      } else if (!vc.activeHost && vc.unavailableTargetHost) {
        addFact('F_TARGET_OFFLINE', 'host_router', `Selected/docked target host "${vc.unavailableTargetHost}" is unavailable (${sanitizeText(vc.unavailableReason || 'offline', 160)}).`);
        verifiedRootCause = {
          summary: `Target AI host "${vc.unavailableTargetHost}" is offline or not ready, and DI Dive refused silent cross-host fallback.`,
          confidence: 'verified_by_evidence',
          supportingFactIds: ['F_VOICE_HOST', 'F_TARGET_OFFLINE']
        };
      } else if (vc.lastCaptureError || vc.lastWorkerError) {
        addFact('F_CAPTURE_ERR', 'voice_engine', `Voice worker reported error: ${sanitizeText(vc.lastCaptureError || vc.lastWorkerError, 180)}.`);
        verifiedRootCause = {
          summary: `Audio capture/transcription worker failed: ${sanitizeText(vc.lastCaptureError || vc.lastWorkerError, 160)}.`,
          confidence: 'verified_by_evidence',
          supportingFactIds: ['F_CAPTURE_ERR']
        };
      } else {
        missingEvidence.push('No active safety block, offline target host, or worker error was present in the diagnostic snapshot.');
        hypotheses.push({
          id: 'hyp_mic_hardware_or_os_perm',
          statement: 'If speech is still not recognized while workers are healthy, Windows microphone privacy permission, muted hardware input, or wrong audio device selection may be responsible.',
          status: 'unverified_hypothesis',
          requiredEvidence: 'Capture live audio input level telemetry (rms/db/frames) during a microphone test.'
        });
      }
    }
  } else {
    const customFacts = Array.isArray(ev.facts) ? ev.facts : [];
    for (let i = 0; i < customFacts.length; i++) {
      const f = customFacts[i];
      addFact(`F_OBS_${i + 1}`, f.source || 'observation', f.evidence || String(f));
    }
    if (ev.verifiedCause && customFacts.length > 0) {
      verifiedRootCause = {
        summary: sanitizeText(ev.verifiedCause, 240),
        confidence: 'verified_by_evidence',
        supportingFactIds: observedFacts.map((f) => f.id)
      };
    } else {
      missingEvidence.push('Direct causal evidence has not yet been gathered for this problem report.');
      hypotheses.push({
        id: 'hyp_needs_inspection',
        statement: 'Root cause cannot be declared before inspecting relevant logs, runtime state, or error outputs.',
        status: 'unverified_hypothesis',
        requiredEvidence: 'Run read-only inspection against the affected app, browser tab, or system log.'
      });
    }
  }

  return {
    category: cat,
    observedFacts,
    verifiedRootCause,
    hypotheses,
    missingEvidence,
    epistemicGuarantee: 'Observed facts and verified root cause are strictly separated from unverified hypotheses.'
  };
}

/**
 * Pure Read-Only Local System Evidence Collector (Windows).
 * NEVER modifies registry, files, services, credentials, or running desktop windows.
 * Masks SIDs and emails automatically.
 */
function collectLocalSystemEvidenceReadOnly({
  category = 'windows_profile_boot',
  hostRouter = null,
  hub = null,
  voiceEngine = null,
  timeoutMs = 12000
} = {}) {
  const evidence = {
    collectedAt: new Date().toISOString(),
    readOnly: true,
    platform: process.platform
  };

  if (hostRouter && typeof hostRouter.getStatus === 'function') {
    const hs = hostRouter.getStatus();
    const vs = voiceEngine && typeof voiceEngine.getVoiceEngineStatus === 'function'
      ? voiceEngine.getVoiceEngineStatus()
      : (hs.voiceDiagnostics || {});
    evidence.voice = {
      activeHost: hs.activeHost,
      preferredHost: hs.preferredHost,
      dockedHost: hs.dockedHost,
      routingSource: hs.routingSource,
      unavailableTargetHost: hs.unavailableTargetHost || null,
      unavailableReason: hs.unavailableReason || null,
      paused: Boolean(hub?.paused),
      killSwitchLatched: Boolean(hub?.killSwitchLatched),
      captureState: vs.captureState || null,
      firstFrameReceived: Boolean(vs.firstFrameReceived),
      lastCaptureError: vs.lastCaptureError || null,
      lastWorkerError: vs.lastWorkerError || null
    };
  }

  if (category === 'windows_profile_boot' && process.platform === 'win32') {
    const psScript = [
      "$ErrorActionPreference='SilentlyContinue'",
      "$tempDirs = @(Get-ChildItem 'C:\\Users' -Force | Where-Object { $_.PSIsContainer -and $_.Name -match '^TEMP(\\.|$)' } | Select-Object -ExpandProperty Name)",
      "$profEntries = @(Get-ChildItem 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\ProfileList' | Where-Object { $_.PSChildName -match '^S-1-5-21-' } | ForEach-Object { $p = Get-ItemProperty $_.PSPath; [PSCustomObject]@{ hasBak = $_.PSChildName.EndsWith('.bak'); state = [int]($p.State); isTempFlag = (([int]($p.State) -band 0x800) -ne 0) } })",
      "$hiber = (Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power').HiberbootEnabled",
      "$drv = Get-PSDrive C",
      "$since = (Get-Date).AddDays(-30)",
      "$appEvs = @(Get-WinEvent -FilterHashtable @{ LogName='Application'; ProviderName='Microsoft-Windows-User Profiles Service'; StartTime=$since } -MaxEvents 400)",
      "$counts = @{}",
      "foreach ($id in @(1500,1508,1511,1512,1515,1517,1533,1542,1552)) { $c = @($appEvs | Where-Object { $_.Id -eq $id }).Count; if ($c -gt 0) { $counts[[string]$id] = $c } }",
      "$lockProcs = @($appEvs | Where-Object { $_.Id -eq 1552 } | ForEach-Object { if ($_.Message -match 'Process name:\\s*([^,\\r\\n]+)') { Split-Path -Leaf $Matches[1].Trim() } } | Group-Object | Sort-Object Count -Descending | Select-Object -First 6 | ForEach-Object { [PSCustomObject]@{ name = $_.Name; count = $_.Count } })",
      "$opTemp = @(Get-WinEvent -FilterHashtable @{ LogName='Microsoft-Windows-User Profile Service/Operational'; Id=67; StartTime=$since } -MaxEvents 100 | Where-Object { $_.Message -match 'Temporary|TEMP' }).Count",
      "[PSCustomObject]@{ userProfile = $env:USERPROFILE; isTempProfilePath = [bool]($env:USERPROFILE -match '\\\\TEMP(\\.|$)'); tempProfileFolders = $tempDirs; profileListEntries = $profEntries; hiberbootEnabled = if ($null -ne $hiber) { [int]$hiber } else { $null }; cDriveFreeGB = if ($drv) { [math]::Round($drv.Free / 1GB, 2) } else { $null }; eventCounts = $counts; registryLockProcesses = $lockProcs; temporaryLogonCount = $opTemp } | ConvertTo-Json -Depth 4 -Compress"
    ].join('; ');

    try {
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        { encoding: 'utf8', windowsHide: true, timeout: Math.max(3000, Number(timeoutMs) || 12000) }
      ).trim();
      if (out) {
        evidence.windowsProfile = JSON.parse(out);
      }
    } catch (err) {
      evidence.collectorError = sanitizeText(err?.message || 'Read-only PowerShell collector failed', 200);
    }
  }

  return evidence;
}

/**
 * Builds a staged, authorization-aware workflow plan for a diagnosed problem or multi-step task.
 */
function planAuthorizedWorkflow({
  goal = '',
  diagnosis = null,
  proposedFixSteps = [],
  language = 'en'
} = {}) {
  const steps = [];
  steps.push({
    step: 1,
    phase: 'inspect_readonly',
    action: 'gather_readonly_evidence',
    description: 'Collect read-only state/logs without modifying system, browser, or user files.',
    sideEffect: false,
    requiresAuthorization: false,
    verifyAfter: 'Confirm observed facts are recorded and redacted of secrets/PII.'
  });
  steps.push({
    step: 2,
    phase: 'diagnose',
    action: 'separate_facts_and_root_cause',
    description: 'Identify evidence-backed root cause; keep unproven possibilities explicitly marked as hypotheses.',
    sideEffect: false,
    requiresAuthorization: false,
    verifyAfter: 'Confirm verifiedRootCause cites observedFacts or remains null when evidence is insufficient.'
  });

  const fixes = Array.isArray(proposedFixSteps) ? proposedFixSteps : [];
  if (fixes.length > 0) {
    fixes.forEach((fix, idx) => {
      steps.push({
        step: steps.length + 1,
        phase: 'remediate',
        action: String(fix.action || `apply_authorized_fix_${idx + 1}`),
        description: sanitizeText(fix.description || fix.goal || 'Apply user-authorized fix', 200),
        sideEffect: fix.sideEffect !== false,
        requiresAuthorization: fix.sideEffect !== false,
        riskTier: String(fix.riskTier || 'tier_b'),
        verifyAfter: sanitizeText(fix.verifyAfter || 'Independently read back post-action state to verify fix succeeded.', 200)
      });
    });
  } else {
    steps.push({
      step: steps.length + 1,
      phase: 'report_only',
      action: 'present_diagnosis_and_options',
      description: 'Present verified findings, hypotheses, and safe remediation options for user authorization.',
      sideEffect: false,
      requiresAuthorization: false,
      verifyAfter: 'Confirm zero unauthorized modifications were performed.'
    });
  }

  return {
    goal: sanitizeText(goal, 220),
    language,
    hasVerifiedRootCause: Boolean(diagnosis && diagnosis.verifiedRootCause),
    hasSideEffects: steps.some((s) => s.sideEffect),
    steps
  };
}

/**
 * Evaluates whether a workflow plan is authorized to execute mutating steps under current safety controls.
 */
function evaluateWorkflowAuthorization(workflowPlan, {
  autonomyMode = 'auto',
  explicitApproval = false,
  paused = false,
  killSwitchLatched = false
} = {}) {
  const mode = String(autonomyMode || 'auto').toLowerCase();
  if (killSwitchLatched || paused) {
    return {
      allowed: false,
      status: 'blocked_safety',
      reason: 'DI Dive is paused or Hard Kill Switch is active.'
    };
  }
  const hasSideEffects = Boolean(workflowPlan && workflowPlan.hasSideEffects);
  if (!hasSideEffects) {
    return { allowed: true, status: 'authorized_readonly', reason: 'Workflow is strictly read-only.' };
  }
  if (mode === 'read_only') {
    return {
      allowed: false,
      status: 'blocked_read_only',
      reason: 'Autonomy mode is read_only; mutating remediation steps are blocked until user switches mode.'
    };
  }
  if (mode === 'ask' && !explicitApproval) {
    return {
      allowed: false,
      status: 'awaiting_confirmation',
      reason: 'Autonomy mode is ask; explicit user approval is required before running side-effect steps.'
    };
  }
  return {
    allowed: true,
    status: explicitApproval ? 'authorized_explicit' : 'authorized_auto',
    reason: 'User authorization verified for planned workflow steps.'
  };
}

/**
 * Executes a planned workflow respecting authorization gates AND independent post-action verification.
 * Never fabricates `status: "verified"` if a mutating step fails independent read-back verification.
 */
async function executeAuthorizedWorkflow(workflowPlan, {
  autonomyMode = 'auto',
  explicitApproval = false,
  paused = false,
  killSwitchLatched = false,
  stepRunner = null,
  verifier = null
} = {}) {
  const plan = workflowPlan && Array.isArray(workflowPlan.steps) ? workflowPlan : { steps: [], hasSideEffects: false };
  const stepResults = [];

  for (const step of plan.steps) {
    if (killSwitchLatched || paused) {
      return {
        ok: false,
        status: 'blocked_safety',
        reason: 'Halted by Pause / Hard Kill Switch.',
        stepResults
      };
    }
    if (step.sideEffect) {
      const auth = evaluateWorkflowAuthorization({ hasSideEffects: true }, {
        autonomyMode,
        explicitApproval,
        paused,
        killSwitchLatched
      });
      if (!auth.allowed) {
        stepResults.push({
          step: step.step,
          action: step.action,
          executed: false,
          verified: false,
          status: auth.status,
          reason: auth.reason
        });
        return {
          ok: false,
          status: auth.status,
          reason: auth.reason,
          stepResults
        };
      }
    }

    let runOut = { ok: true };
    if (typeof stepRunner === 'function') {
      runOut = await stepRunner(step);
    }
    if (runOut && runOut.ok === false) {
      stepResults.push({
        step: step.step,
        action: step.action,
        executed: true,
        verified: false,
        status: 'failed',
        error: sanitizeText(runOut.error || 'Step execution failed', 200)
      });
      return {
        ok: false,
        status: 'failed',
        reason: sanitizeText(runOut.error || `Step ${step.step} (${step.action}) failed.`, 200),
        stepResults
      };
    }

    let verified = !step.sideEffect;
    let verifyDetail = '';
    if (step.sideEffect) {
      if (typeof verifier === 'function') {
        const vRes = await verifier(step, runOut);
        verified = Boolean(vRes && vRes.verified === true);
        verifyDetail = sanitizeText(vRes?.detail || '', 180);
      } else {
        // Side-effect step with no independent verifier MUST NOT claim verified!
        verified = false;
        verifyDetail = 'No independent post-action verifier supplied.';
      }
    }

    stepResults.push({
      step: step.step,
      action: step.action,
      executed: true,
      verified,
      status: verified ? 'verified' : 'unverified',
      ...(verifyDetail ? { verifyDetail } : {})
    });

    if (step.sideEffect && !verified) {
      return {
        ok: false,
        status: 'unverified',
        reason: `Step ${step.step} (${step.action}) executed but failed independent verification: ${verifyDetail || 'unverified'}.`,
        stepResults
      };
    }
  }

  return {
    ok: true,
    status: 'verified',
    reason: 'All authorized steps executed and passed independent verification.',
    stepResults
  };
}

/**
 * Per-Host Context Store:
 *   - Preserves redacted turns, pending clarifications, and recent diagnosis per selected AI host.
 *   - Supports clean cross-host context handoff when user switches primary host (e.g. Codex -> Claude).
 *   - Never stores raw secrets, credentials, or full SIDs.
 */
class HostContextStore {
  constructor({ maxTurnsPerHost = MAX_HOST_TURNS, clarificationTtlMs = CLARIFICATION_TTL_MS } = {}) {
    this.maxTurnsPerHost = Math.max(2, Number(maxTurnsPerHost) || MAX_HOST_TURNS);
    this.clarificationTtlMs = Math.max(15000, Number(clarificationTtlMs) || CLARIFICATION_TTL_MS);
    this._byHost = new Map();
    this._lastActiveHostId = null;
  }

  _key(hostId) {
    return normalizeHostChoice(hostId) || 'default';
  }

  _ensure(hostId) {
    const k = this._key(hostId);
    if (!this._byHost.has(k)) {
      this._byHost.set(k, {
        hostId: k,
        turns: [],
        pendingClarification: null,
        lastDiagnosis: null,
        updatedAt: null
      });
    }
    return this._byHost.get(k);
  }

  recordTurn(hostId, {
    rawTranscript = '',
    correctedTranscript = '',
    reply = '',
    intent = '',
    domain = '',
    outcome = 'verified',
    activeWindow = ''
  } = {}) {
    const bucket = this._ensure(hostId);
    const nowIso = new Date().toISOString();
    bucket.turns.push({
      ts: nowIso,
      hostId: bucket.hostId,
      user: sanitizeText(correctedTranscript || rawTranscript, 220),
      rawUser: sanitizeText(rawTranscript, 220),
      assistant: sanitizeText(reply, 220),
      intent: sanitizeText(intent, 60),
      domain: sanitizeText(domain, 40),
      outcome: String(outcome || 'verified'),
      activeWindow: sanitizeText(activeWindow, 100)
    });
    if (bucket.turns.length > this.maxTurnsPerHost) {
      bucket.turns.splice(0, bucket.turns.length - this.maxTurnsPerHost);
    }
    bucket.updatedAt = nowIso;
    this._lastActiveHostId = bucket.hostId;
    return bucket.turns[bucket.turns.length - 1];
  }

  setPendingClarification(hostId, {
    originalPrompt,
    normalizedPrompt,
    question,
    domain = '',
    nowMs = Date.now()
  } = {}) {
    const bucket = this._ensure(hostId);
    bucket.pendingClarification = {
      hostId: bucket.hostId,
      originalPrompt: sanitizeText(originalPrompt, 260),
      normalizedPrompt: sanitizeText(normalizedPrompt || originalPrompt, 260),
      question: sanitizeText(question, 220),
      domain: String(domain || ''),
      createdAtMs: nowMs,
      expiresAtMs: nowMs + this.clarificationTtlMs
    };
    bucket.updatedAt = new Date(nowMs).toISOString();
    this._lastActiveHostId = bucket.hostId;
    return bucket.pendingClarification;
  }

  getPendingClarification(hostId, nowMs = Date.now()) {
    const bucket = this._ensure(hostId);
    const p = bucket.pendingClarification;
    if (!p) return null;
    if (nowMs > p.expiresAtMs) {
      bucket.pendingClarification = null;
      return null;
    }
    return p;
  }

  clearPendingClarification(hostId) {
    const bucket = this._ensure(hostId);
    bucket.pendingClarification = null;
  }

  /**
   * Resolves a pending clarification when the user answers the question on the next turn.
   * Preserves the user's original intent AND any new constraints/negations in the reply.
   */
  resolvePendingClarification(hostId, replyText, nowMs = Date.now()) {
    const pending = this.getPendingClarification(hostId, nowMs);
    const cleanReply = String(replyText || '').trim();
    if (!pending || !cleanReply) {
      return { resolved: false, mergedPrompt: cleanReply, pending: null };
    }
    // If the user explicitly cancelled or asked to stop, clear pending clarification without merging!
    if (/^(?:cancel|never\s*mind|forget\s+it|stop|bad\s+dao|baad\s+dao|বাতিল|বাদ\s*(?:দাও|দিন|দে)|থাক|দরকার\s+(?:নেই|নাই)|থামো|বন্ধ\s+কর)/iu.test(cleanReply)) {
      this.clearPendingClarification(hostId);
      return { resolved: false, cancelled: true, mergedPrompt: cleanReply, pending };
    }
    // If the user moves on to a brand-new standalone command (e.g. launching/checking another app),
    // supersede the old clarification cleanly instead of merging two unrelated intents!
    const isNewStandaloneCommand =
      /^(?:(?:please\s+)?(?:open|launch|start|switch\s+to|focus|search|snap|maximize|minimize|list|check|run)\s+\S+|(?:ক্যালকুলেটর|জিমেইল|ক্রোম|সেটিংস|ডাউনলোড\s+ফোল্ডার|নোটপ্যাড)\s+(?:খুলে|ওপেন|চালু|ব্রাউজারে))/iu.test(cleanReply) &&
      !/^(?:open\s+and\s+send|send|reply|delete)\b/iu.test(cleanReply);
    if (isNewStandaloneCommand) {
      this.clearPendingClarification(hostId);
      return { resolved: false, superseded: true, mergedPrompt: cleanReply, pending };
    }
    this.clearPendingClarification(hostId);
    const mergedPrompt = `${pending.normalizedPrompt} — ${cleanReply}`;
    return {
      resolved: true,
      mergedPrompt,
      originalPrompt: pending.originalPrompt,
      clarificationAnswer: cleanReply,
      domain: pending.domain
    };
  }

  recordDiagnosis(hostId, diagnosis) {
    if (!diagnosis || typeof diagnosis !== 'object') return;
    const bucket = this._ensure(hostId);
    bucket.lastDiagnosis = {
      ts: new Date().toISOString(),
      category: diagnosis.category || 'general_problem',
      observedFacts: (diagnosis.observedFacts || []).slice(0, 8),
      verifiedRootCause: diagnosis.verifiedRootCause || null,
      hypotheses: (diagnosis.hypotheses || []).slice(0, 4)
    };
    bucket.updatedAt = bucket.lastDiagnosis.ts;
    this._lastActiveHostId = bucket.hostId;
  }

  getHostState(hostId, nowMs = Date.now()) {
    const bucket = this._ensure(hostId);
    const pending = this.getPendingClarification(hostId, nowMs);
    return {
      hostId: bucket.hostId,
      turnCount: bucket.turns.length,
      recentTurns: bucket.turns.slice(-4),
      pendingClarification: pending,
      lastDiagnosis: bucket.lastDiagnosis,
      updatedAt: bucket.updatedAt
    };
  }

  getRecentTurnsForHost(hostId, limit = 4) {
    const bucket = this._ensure(hostId);
    if (bucket.turns.length > 0) {
      return bucket.turns.slice(-limit);
    }
    // Cross-host continuity: if user just switched to a fresh host, provide the last 2 redacted turns from previous active host
    if (this._lastActiveHostId && this._lastActiveHostId !== bucket.hostId) {
      const prev = this._byHost.get(this._lastActiveHostId);
      if (prev && prev.turns.length > 0) {
        return prev.turns.slice(-Math.min(2, limit));
      }
    }
    return [];
  }

  buildHostContextBlock(hostId, { foregroundWindow = null } = {}) {
    const key = this._key(hostId);
    const bucket = this._ensure(key);
    const lines = [];
    const ownTurns = bucket.turns.slice(-3);
    const switchedFrom =
      ownTurns.length === 0 && this._lastActiveHostId && this._lastActiveHostId !== key
        ? this._byHost.get(this._lastActiveHostId)
        : null;

    if (ownTurns.length > 0) {
      lines.push(`[Selected-Host Preserved Context (${key})]`);
      for (const t of ownTurns) {
        lines.push(`- User: "${t.user}" -> Outcome (${t.outcome}): "${t.assistant}"`);
      }
    } else if (switchedFrom && switchedFrom.turns.length > 0) {
      lines.push(`[Cross-Host Context Handoff (${switchedFrom.hostId} -> ${key})]`);
      for (const t of switchedFrom.turns.slice(-2)) {
        lines.push(`- Prior (${switchedFrom.hostId}): "${t.user}" -> "${t.assistant}"`);
      }
    }

    const diag = bucket.lastDiagnosis || switchedFrom?.lastDiagnosis || null;
    if (diag) {
      lines.push(`[Preserved Diagnostic Evidence (${diag.category})]`);
      if (diag.verifiedRootCause) {
        lines.push(`- Verified Root Cause: ${diag.verifiedRootCause.summary}`);
      } else {
        lines.push('- Verified Root Cause: NONE YET (do NOT state hypotheses as facts).');
      }
      for (const f of (diag.observedFacts || []).slice(0, 4)) {
        lines.push(`- Observed Fact [${f.id}]: ${f.evidence}`);
      }
    }

    const fgTitle = typeof foregroundWindow === 'string'
      ? sanitizeText(foregroundWindow, 100)
      : sanitizeText(foregroundWindow?.title || '', 100);
    if (fgTitle && !/^DI Dive/i.test(fgTitle)) {
      lines.push(`- Active Window: "${fgTitle}"`);
    }

    return lines.join('\n');
  }
}

module.exports = {
  sanitizeText,
  detectUtteranceLanguage,
  classifyProblemReport,
  analyzeDiagnosticEvidence,
  collectLocalSystemEvidenceReadOnly,
  planAuthorizedWorkflow,
  evaluateWorkflowAuthorization,
  executeAuthorizedWorkflow,
  HostContextStore
};
