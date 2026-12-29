const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const host=require('../src/antigravity-host');
const html=fs.readFileSync(path.join(__dirname,'../ui/hud.html'),'utf8').replace(/\r\n/g,'\n');
const policy=fs.readFileSync(path.join(__dirname,'../src/voice-policy.js'),'utf8').replace(/\r\n/g,'\n');
test('HUD bundles current admission policy even behind old hub',()=>{
 assert.equal(html.split('/* VOICE_POLICY_START */\n')[1].split('\n      /* VOICE_POLICY_END */')[0],policy);
 for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))new Function(m[1]);
});
function setup(){
 let now=0, seq=0, tasks=new Map(), sent=[];
 const state={voiceSessionActive:true,voiceExplicitNext:true,voiceDeadline:90000,voiceOneShot:true,handsFree:false,voiceConfidence:0,voiceSpeechActive:false,lastInterimUtterance:'',pendingUtterance:'',utteranceTimer:null,resumeMicTimer:null,listening:true};
 const ctx={state,el:{agentPromptInput:{value:''},voiceTranscript:{}},Date:{now:()=>now},setTimeout:(fn,ms)=>{tasks.set(++seq,{fn,at:now+ms});return seq},clearTimeout:id=>tasks.delete(id),beginSpeechRecognitionInstance(){},playSoundCue(){},detectTextLang:()=> 'bn-BD',updateAutoLangBadge(){},executeAgentPrompt:(t,m)=>sent.push({t,m}),HARD_STOP_PHRASE_RE:/^stop$/i,admitVoice:require('../src/voice-policy').classifyVoiceInput};
 const start=html.indexOf('      function clearUtteranceBuffer()');
 vm.runInNewContext(html.slice(start,html.indexOf('      function stopActiveVoiceCapture(endSession)',start))+'\nthis.finishVoiceTurn=finishVoiceTurn;this.scheduleVoiceTurn=scheduleVoiceTurn;this.cancelVoiceTurnTimer=cancelVoiceTurnTimer;this.voiceSessionMayResume=voiceSessionMayResume;',ctx);
 function tick(ms){const until=now+ms;while(true){const e=[...tasks.entries()].filter(([,t])=>t.at<=until).sort((a,b)=>a[1].at-b[1].at)[0];if(!e)break;tasks.delete(e[0]);now=e[1].at;e[1].fn()}now=until;}
 return {state,ctx,tick,sent};
}
test('mid-sentence pause does not send or shut off the microphone',()=>{
 const {state,ctx,tick,sent}=setup();
 state.pendingUtterance='open';ctx.scheduleVoiceTurn();tick(800);assert.equal(sent.length,0);
 state.voiceSpeechActive=true;ctx.cancelVoiceTurnTimer();tick(2200);assert.equal(sent.length,0);
 state.pendingUtterance='open notepad and type hello';state.voiceSpeechActive=false;ctx.scheduleVoiceTurn();
 tick(2599);assert.equal(sent.length,0);tick(1);assert.equal(sent.length,1);assert.equal(sent[0].t,'open notepad and type hello');
});
test('interim speech and unrelated speech do not consume one-shot mic',()=>{
 const {state,ctx,tick,sent}=setup();
 state.pendingUtterance='open';state.lastInterimUtterance='notepad';ctx.scheduleVoiceTurn();tick(3000);assert.equal(sent.length,0);
 state.pendingUtterance='do not open notepad';state.lastInterimUtterance='';ctx.scheduleVoiceTurn();tick(2600);assert.equal(sent.length,0);assert.equal(state.voiceExplicitNext,true);assert.equal(ctx.voiceSessionMayResume(),true);
 state.pendingUtterance='open notepad';ctx.scheduleVoiceTurn();tick(2600);assert.equal(sent.length,1);
});
test('exact addressed emergency stop is immediate',()=>{
 const {state,ctx,tick,sent}=setup();state.pendingUtterance='stop';ctx.scheduleVoiceTurn();tick(0);assert.equal(sent.length,1);
});
const id='11111111-2222-4333-8444-555555555555',id2='22222222-3333-4444-8555-666666666666';
test('session pin survives restart; never rotates or replaces after a transient error',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'di-dive-session-test-'));
 try {
  assert.equal(host.savePinnedConversationId(dir,id),true);
  assert.equal(host.savePinnedConversationId(dir,id2),false);
  let calls=[];
  const res=await host.resolveDedicatedConversationId({stateDir:dir,preferredId:id2,rotateIfBloated:true,callService:async(_,method)=>{calls.push(method);return {ok:false,notFound:false}}});
  assert.equal(res,id);assert.deepEqual(calls,['GetConversation']);assert.equal(host.loadPinnedConversationId(dir),id);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('uncertain discovery fails closed; one verified creation claim only',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'di-dive-session-test-'));
 try{
  await assert.rejects(host.resolveDedicatedConversationId({stateDir:dir,callService:async()=>({ok:false})}),/SESSION_DISCOVERY_UNAVAILABLE/);
  assert.equal(await host.resolveDedicatedConversationId({stateDir:dir,callService:async()=>({ok:true,data:{conversations:[]}})}),null);
  host.claimSessionCreation(dir);
  assert.throws(()=>host.claimSessionCreation(dir),/SESSION_CREATION_UNCERTAIN/);
  const recovered=await host.resolveDedicatedConversationId({stateDir:dir,callService:async()=>({ok:true,data:{conversations:[{id,annotations:{title:'DI Dive Desktop Assistant'}}]}})});
  assert.equal(recovered,id);assert.equal(host.loadPinnedConversationId(dir),id);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('new session identification rejects arbitrary message UUIDs',()=>{
 assert.equal(host.parseCreatedConversationId(JSON.stringify({response:{sendMessage:{id:id2}}})),null);
 assert.equal(host.parseCreatedConversationId(JSON.stringify({response:{newConversation:{conversationId:id}}})),id);
});
test('missing pinned session never creates new; existing named session may recover',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'di-dive-session-test-'));
 try{
  host.savePinnedConversationId(dir,id);
  const svc=async(_,method)=>method==='GetConversation'?{ok:false,notFound:true}:{ok:true,data:{conversations:[]}};
  await assert.rejects(host.resolveDedicatedConversationId({stateDir:dir,callService:svc}),/SESSION_MISSING/);
  const recovered=await host.resolveDedicatedConversationId({stateDir:dir,callService:async(_,method)=>method==='GetConversation'?{ok:false,notFound:true}:{ok:true,data:{conversations:[{id:id2,annotations:{title:'DI Dive Desktop Assistant'}}]}}});
  assert.equal(recovered,id2);assert.equal(host.loadPinnedConversationId(dir),id2);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('explicit clean recognizer ending promotes interim words, never duplicates dispatch',()=>{
 const {state,ctx,sent}=setup();
 state.pendingUtterance='open';state.lastInterimUtterance='calculator';state.voiceConfidence=.25;
 ctx.finishVoiceTurn(true);ctx.finishVoiceTurn(true);
 assert.equal(sent.length,1);assert.equal(sent[0].t,'open calculator');
});
test('interim text cannot dispatch in handsfree mode or while hard stopped',()=>{
 const {state,ctx,sent}=setup();
 state.voiceExplicitNext=false;state.pendingUtterance='open';state.lastInterimUtterance='calculator';
 ctx.finishVoiceTurn(true);assert.equal(sent.length,0);
 state.voiceExplicitNext=true;state.killSwitch=true;ctx.finishVoiceTurn(true);assert.equal(sent.length,0);
});
test('transient provider failure never persists Browser STT preference',()=>{
 const body=html.slice(html.indexOf('async function startNativeVoice()'),html.indexOf('async function beginSpeechRecognitionInstance()'));
 assert.match(body,/voiceFallbackThisTurn=true/);assert.doesNotMatch(body,/localStorage.setItem/);
 assert.match(html,/state.antigravityRunning || sessionGeminiApiKey/);
});
