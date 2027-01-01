#!/usr/bin/env node
'use strict';

/**
 * DI Dive — Read-Only Voice, STT & TTS Readiness Diagnostic (`npm run voice:audit`).
 * Zero mutations, zero credentials disclosed, zero mic activation.
 */

const voiceEngine = require('../src/voice-engine');
const { VERSION } = require('../src/config');

const status = voiceEngine.getVoiceEngineStatus();
const capabilityProfile = voiceEngine.getVoiceCapabilityProfile({ refreshTts: true });

console.log(
  JSON.stringify(
    {
      ok: true,
      version: VERSION,
      checkedAt: new Date().toISOString(),
      readOnly: true,
      voiceStatus: status,
      capabilityProfile
    },
    null,
    2
  )
);
