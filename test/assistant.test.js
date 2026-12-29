'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {correctVoice,answerQuestion,runNaturalCommand,parseDeterministicCommand,runVoiceAudioCommand}=require('../src/agent-runner');
const fs=require('node:fs');
const ok=parts=>({ok:true,json:async()=>({candidates:[{content:{role:'model',parts}}]})});
const call=(name,id,args={})=>({functionCall:{id,name,args}});
const options={prompt:'prepare a review of the active workspaces',apiKey:'test-only',useAntigravityHost:false};
test('Bangla launch corrections preserve dictated text, numbers and negation',()=>{
  for(const [raw,intent] of [['নোট প্যাড খুলুন','open_notepad'],['গুগল ক্রোম খুলুন','open_chrome'],['ক্যালকুলেটর খুলুন','open_calculator'],['open note pad','open_notepad']]){
    assert.equal(parseDeterministicCommand(correctVoice(raw)).intent,intent);
  }
  for(const v of ['write "open note pad"','নোট প্যাড খুলবেন না','file 01002','do not open chrome']) assert.equal(correctVoice(v),v);
});
test('Questions cannot request tools or receive desktop context by default',async()=>{
  const result=await answerQuestion({question:'এটা কী?',apiKey:'test-only',fetchImpl:async(url,o)=>{
    const body=JSON.parse(o.body);assert.equal(body.tools,undefined);assert.deepEqual(body.contents[0].parts,[{text:'এটা কী?'}]);
    return ok([{thought:true,text:'private'},{text:'উত্তর'}]);
  }});
  assert.equal(result.replyText,'উত্তর');
});
test('Explicit JPEG only and malformed images rejected',async()=>{
  await assert.rejects(answerQuestion({question:'what?',image:'wrong'}),/JPEG/);
  await answerQuestion({question:'what?',apiKey:'x',image:'/9j/AA==',fetchImpl:async(url,o)=>{
    assert.equal(JSON.parse(o.body).contents[0].parts[1].inlineData.mimeType,'image/jpeg');
    return ok([{text:'example'}]);
  }});
});
test('Cancel during a multi-action model response blocks the next action',async()=>{
  const ctrl=new AbortController();let n=0;
  const hub={executeTool:async name=>{if(name!=='desktop_annotate'){n++;ctrl.abort();}return {}}};
  const result=await runNaturalCommand(hub,{...options,signal:ctrl.signal,fetchImpl:async()=>ok([call('desktop_list_windows','a'),call('desktop_click','b')])});
  assert.equal(n,1);assert.equal(result.cancelled,true);assert.equal(result.ok,false);
});
test('Untrusted model cannot change safety or grant its own approval',async()=>{
  let t=0;const hub={executeTool:async name=>{assert.equal(name,'desktop_annotate');return {}}};
  const r=await runNaturalCommand(hub,{...options,fetchImpl:async()=>++t===1?ok([call('desktop_safety','1',{action:'resume'}),call('desktop_click','2',{confirmHighRisk:true})]):ok([{text:'done'}])});
  assert.equal(r.ok,false);assert.equal(r.steps.filter(x=>!x.ok).length,2);
});
test('Duplicate model ID executes once and smooth motion stays on',async()=>{
  let n=0,t=0;const hub={executeTool:async(name,p)=>{if(name==='desktop_click'){n++;assert.equal(p.smooth,true);assert.equal(p.takeoverGuard,true);assert.equal(p.durationMs,undefined);}return {}}};
  const action=call('desktop_click','1',{smooth:false,durationMs:0,x:30,y:30});
  const r=await runNaturalCommand(hub,{...options,fetchImpl:async()=>++t===1?ok([action,action]):ok([{text:'done'}])});
  assert.equal(n,1);assert.equal(r.ok,false);
});
test('Step exhaustion cannot report success',async()=>{
  const r=await runNaturalCommand({executeTool:async()=>({})},{...options,maxSteps:1,fetchImpl:async()=>ok([call('desktop_list_windows','1')])});
  assert.equal(r.ok,false);assert.equal(r.modelCalls,1);
});
test('Cancelled voice never falls through to another provider', async()=>{
  const ctrl=new AbortController();let forwarded=false;
  await assert.rejects(runVoiceAudioCommand({}, {signal:ctrl.signal,audioBase64:Buffer.alloc(700).toString('base64'),apiKey:'test',fetchImpl:async()=>{ctrl.abort();throw Error('cancelled')},antigravityHost:{detectAntigravity(){forwarded=true}}}));
  assert.equal(forwarded,false);
});
test('HUD compiles, unique bilingual controls and an opt-in snapshot',()=>{
  const html=fs.readFileSync('ui/hud.html','utf8');
  new Function(html.split('<script>')[1].split('</script>')[0]);
  for(const id of ['shortAction','attachShot','sideMic','sideAsk','localVideo','freezeFrame'])assert.equal(html.split('id="'+id+'"').length,2);
  assert.ok(html.includes('id="attachShot" disabled'));
  assert.ok(html.includes('id="localVersion"'));
  assert.ok(html.includes('window.location.host'));
  assert.ok(!html.includes('Local 127.0.0.1:17420'));
});

test('Bilingual status and side questions run without a second desktop command', async()=>{
  const script=fs.readFileSync('ui/hud.html','utf8');
  const code=script.slice(script.indexOf('      const byId ='),script.indexOf('      function handleActivityEvent'));
  const controls={};
  const document={getElementById:id=>controls[id] ||= {value:'',textContent:'',hidden:true}};
  const state={busy:true,killSwitch:false,listening:false};
  const apiCalls=[],speech=[];
  const apiFetch=async(url,opts)=>{apiCalls.push(url);return {replyText:'test response'}};
  const make=new Function('document','window','state','speakReply','apiFetch','appendChatBubble','HARD_STOP_PHRASE_RE','sessionGeminiApiKey',code+';return {caption,askSide,clear:()=>{clearTimeout(captionHide);clearInterval(captionTimer)}}');
  const hud=make(document,{addEventListener(){}},state,t=>speech.push(t),apiFetch,()=>{},/^stop$/,null);
  try {
    hud.caption({type:'step_start',tool:'desktop_click',language:'bn'});
    controls.sideQuestion.value='এখন কী করছেন?';await hud.askSide();
    assert.equal(speech[0],'ক্লিক করছি');
    controls.sideQuestion.value='What are you doing?';await hud.askSide();
    assert.equal(speech[1],'Clicking');assert.equal(apiCalls.length,0);
    controls.sideQuestion.value='Explain UI automation';await hud.askSide();
    assert.deepEqual(apiCalls,['/api/question']);assert.equal(state.busy,true);
    assert.equal(speech[2],'test response');
  }finally{hud.clear();}
});
