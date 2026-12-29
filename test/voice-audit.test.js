'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {DiDriveHub}=require('../src/hub');
const {classifyVoiceInput:admit}=require('../src/voice-policy');
const {parseDeterministicCommand:parse,correctVoice}=require('../src/agent-runner');
const html=fs.readFileSync(path.join(__dirname,'../ui/hud.html'),'utf8');
test('50 explicit or addressed voice transcripts through isolated HTTP hub with real Windows files',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dive-audit-'));
 const hub=new DiDriveHub({port:0,stateDir:path.join(root,'state'),antigravityHostEnabled:false});
 const data=path.join(root,'data');fs.mkdirSync(data);
 hub.executeTool=async tool=>{assert.equal(tool,'desktop_annotate');return {ok:true}};
 const run=async(prompt,intent,check)=>{
   assert.equal(parse(correctVoice(prompt))?.intent,intent,prompt);
   const response=await fetch(hub.url+'/api/agent/run',{method:'POST',headers:{Authorization:'Bearer '+hub.token,'Content-Type':'application/json'},body:JSON.stringify({prompt:'ডি ডাইভ '+prompt,voiceInput:{explicit:false,confidence:.95}})});
   const result=await response.json();
   assert.equal(result.intent,intent,prompt+' '+result.reason);assert.equal(result.ok,true);check(result.steps[0].result);
 };
 try{
  await hub.start({startHttp:true,startNative:false});
  for(const [i,name] of ['Accounts','Audio','Drafts','Calendar','Reports','Articles','Media','Notes','Tables','Projects'].entries()){
    const dir=path.join(data,name),file='item'+i+'.txt';
    await run('create folder '+dir,'workspace_create_folder',r=>assert.ok(r.created&&fs.existsSync(dir)));
    fs.writeFileSync(path.join(dir,file),'test '+i);
    await run('list files in '+dir,'workspace_list_folder',r=>assert.equal(r.entries[0].name,file));
    await run('find '+file+' in '+data,'workspace_find_files',r=>assert.equal(r.matches[0].path,path.join(dir,file)));
    await run('search for txt files in '+dir,'workspace_find_files',r=>assert.equal(r.count,1));
    await run('find missing'+i+' in '+dir,'workspace_find_files',r=>assert.equal(r.count,0));
  }
 }finally{await hub.stop();fs.rmSync(root,{recursive:true,force:true});}
});
test('voice corrections respect negatives, emergency stops and multiple steps',()=>{
 for(const s of ['do not open Gmail','ক্রোম খুলবেন না','never open calculator'])assert.equal(admit(s,{explicit:true}).accepted,false);
 for(const s of ['halt','abort','freeze','stop','pause','cancel','বন্ধ করুন']){const r=admit('DI Dive '+s,{confidence:.1});assert.equal(r.accepted,true,s);assert.equal(parse(r.text).intent,'safety_pause');}
 for(const s of ['open calculator and type 123','open notepad and email me','open gmail but do not send a message'])assert.equal(parse(s),null,s);
 assert.equal(parse('ক্যালকুলেটর ওপেন করেন').intent,'open_calculator');
 assert.equal(admit('undo',{explicit:true}).accepted,true);
 assert.equal(admit('open gmail',{explicit:'false'}).accepted,false);
});
test('both browser modes select working array or explicit headset and release superseded streams',async()=>{
 const fn=html.slice(html.indexOf('      async function acquireVoiceStream'),html.indexOf('      async function startMultimodalAutoLangVoice'));
 const inputs=[{kind:'audioinput',label:'Headset',deviceId:'14'},{kind:'audioinput',label:'Microphone Array',deviceId:'15'}];
 const select={value:'auto',selectedOptions:[{textContent:'Headset (Default)'}]};
 let stopped=0;
 const media={enumerateDevices:async()=>inputs,getUserMedia:async({audio})=>({id:audio.deviceId?.exact||'14',getTracks:()=>[{stop:()=>stopped++}],getAudioTracks:()=>[{getSettings:()=>({deviceId:'14'})}]})};
 const ctx={state:{browserMicEpoch:1},navigator:{mediaDevices:media},document:{getElementById:()=>select},localStorage:{getItem:()=>null}};
 vm.runInNewContext(fn,ctx);
 assert.equal((await ctx.acquireVoiceStream(1)).id,'15');assert.equal(stopped,1);
 select.value='14';assert.equal((await ctx.acquireVoiceStream(1)).id,'14');
 assert.equal(await ctx.acquireVoiceStream(0),null);assert.equal(stopped,2);
});
test('50 desktop command plans without launching apps or sending messages',()=>{
 const cases=[
  ...'notepad calculator paint chrome word excel powerpoint settings explorer whatsapp telegram youtube codex antigravity claude'.split(' ').map(app=>['open '+app,'open_'+app]),
  ['open Gmail','gmail_open'],
  ...'downloads documents pictures music videos desktop'.split(' ').map(name=>['open '+name,'open_folder']),
  ['list windows','list_windows'],['list chrome tabs','chrome_list_tabs'],['take a screenshot','screenshot'],['scroll up','scroll_up'],['scroll down','scroll_down'],
  ...'copy paste undo refresh'.split(' ').map(k=>[k,'hotkey_'+k]),
  ['minimize window','minimize_window'],['maximize window','maximize_window'],['snap left','snap_left'],['snap right','snap_right'],['test cursor','cursor_demo'],['status','status'],['show progress',null],
  ['stop','safety_pause'],['pause','safety_pause'],['cancel','safety_pause'],['open notepad and type Hello','open_notepad_and_type'],['search google for Dhaka','web_search'],['write an email to test@example.com','gmail_compose'],
  ['নোটপ্যাড খুলুন','open_notepad'],['ক্রোম খুলুন','open_chrome'],['ক্যালকুলেটর ওপেন করেন','open_calculator'],['ডি ডাইভ বন্ধ করুন','safety_pause'],['আমার কথা শুনতে পাচ্ছেন','hearing_check'],['আমার জিমেইল খুলুন','gmail_open']
 ];
 assert.equal(cases.length,50);
 for(const [phrase,expected] of cases){
  const m=admit(phrase,{explicit:true});assert.ok(m.accepted,phrase);
  assert.equal(parse(correctVoice(m.text))?.intent??null,expected,phrase);
 }
});
