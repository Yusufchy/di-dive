'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {EventEmitter}=require('node:events');
const voice=require('../src/voice-engine');
const host=require('../src/antigravity-host');
const speech=require('../src/stream-transcription');
const original={...voice};
const previousHost={...host};
const previousLive=speech.createLiveTranscriber;
const audio=Buffer.alloc(1000,1).toString('base64');

test('native endpoint bypasses paid API keys when local Antigravity host is running and executes in 1 single multimodal turn',async()=>{
 let recordings=0,turns=[],providerCalls=0;
 voice.localModelReady=()=>false;
 voice.voiceProcess=(mode)=>{
   assert.equal(mode,'capture');
   recordings++;
   return {promise:Promise.resolve({type:'audio',audioBase64:audio,device:'Microphone Array'}),finish(){}};
 };
 host.detectAntigravity=()=>({running:true,languageServer:'ls.exe',installed:true,version:'2.43.1'});
 host.sendToAntigravity=async opts=>{
   turns.push(opts);
   assert.doesNotMatch(opts.prompt,/transcription ONLY/);
   assert.match(opts.prompt,/Single-Pass Multimodal Voice-to-Action/);
   assert.match(opts.prompt,/read_file\(Path=".*cmd_.*\.wav"\)/);
   opts.onDispatched?.({transport:'agentapi_send_message'});
   if (/Hands-free ambient mode is active/.test(opts.prompt)) {
     return {ok:true,conversationId:'11111111-2222-4333-8444-555555555555',output:'[IGNORED_AMBIENT]'};
   }
   return {
     ok:true,
     conversationId:'11111111-2222-4333-8444-555555555555',
     output:'[Heard: ক্যালকুলেটর ওপেন করো]\nক্যালকুলেটর খুলে দিয়েছি।'
   };
 };
 speech.createLiveTranscriber=()=>{
   providerCalls++;
   throw new Error('Paid cloud STT must NEVER be called when local Antigravity host is running!');
 };

 const {DiDriveHub}=require('../src/hub');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'di-native-voice-singlepass-'));
 const native=new EventEmitter();
 Object.assign(native,{isReady:true,isRunning:true,stop:async()=>{},call:async()=>({ok:true})});
 const hub=new DiDriveHub({port:0,stateDir:dir,nativeBridge:native,antigravityHostEnabled:true});
 hub._getActiveWindowCached=async()=>null;

 try{
  await hub.start({startHttp:true,startNative:false});
  const response=await fetch(hub.url+'/api/voice/native/command',{
    method:'POST',
    headers:{Authorization:'Bearer '+hub.token,'Content-Type':'application/json'},
    body:JSON.stringify({apiKey:'AIzaPaidKeyShouldBeIgnored',voiceInput:{explicit:true,source:'hud_mic'}})
  });
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.activeHost,'antigravity');
  assert.equal(result.hostTurns,1);
  assert.equal(result.voiceEngine,'antigravity_multimodal_direct');
  assert.equal(result.transcript,'ক্যালকুলেটর ওপেন করো');
  assert.equal(result.replyText,'ক্যালকুলেটর খুলে দিয়েছি।');
  assert.equal(recordings,1);
  assert.equal(providerCalls,0,'Zero paid cloud STT calls allowed when local host is connected');
  assert.equal(turns.length,1,'Must execute in exactly 1 single multimodal host turn');
  assert.equal(fs.readdirSync(path.join(dir,'voice')).length,1,'Recent clip kept on disk (<=10 pruned asynchronously)');

  // Second turn: hands-free unaddressed ambient audio -> 1 turn, ignored cleanly, reuses pinned conversationId!
  const again=await fetch(hub.url+'/api/voice/native/command',{
    method:'POST',
    headers:{Authorization:'Bearer '+hub.token,'Content-Type':'application/json'},
    body:JSON.stringify({apiKey:'AIzaPaidKeyShouldBeIgnored',voiceInput:{explicit:false,source:'handsfree'}})
  });
  const ignored=await again.json();
  assert.equal(ignored.ignored,true);
  assert.equal(providerCalls,0);
  assert.equal(recordings,2);
  assert.equal(turns.length,2);
  assert.equal(turns[1].conversationId,'11111111-2222-4333-8444-555555555555');
 }finally{
  await hub.stop();
  Object.assign(voice,original);
  Object.assign(host,previousHost);
  speech.createLiveTranscriber=previousLive;
  fs.rmSync(dir,{recursive:true,force:true});
 }
});
