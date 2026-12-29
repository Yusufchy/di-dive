const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseDeterministicCommand:parse,runNaturalCommand:run}=require('../src/agent-runner');
const {classifyVoiceInput:c}=require('../src/voice-policy');
const {assessGmailNavigation}=require('../src/mail-intent');
const spoken='আমার ইমেইলে ঢুকে গুগল ক্রোমে গিয়ে আমার ইমেইলটা খুলে dreammaver@gmail ডট কম একটা ইমেইল করার জন্য';
test('Bengali Banglish voice command uses complete Gmail compose path',()=>{
 const admitted=c(spoken,{explicit:true,confidence:.9});
 assert.equal(admitted.accepted,true);
 const parsed=parse(admitted.text);
 assert.equal(parsed.intent,'gmail_compose');
 assert.equal(parsed.mailTarget.address,'dreammaver@gmail.com');
 assert.equal(parsed.steps[0].params.target,'chrome.exe');
 const url=new URL(parsed.steps[0].params.arguments.slice(1,-1));
 assert.equal(url.hostname,'mail.google.com');
 assert.equal(url.searchParams.get('to'),'dreammaver@gmail.com');
 assert.equal(url.searchParams.get('view'),'cm');
 assert.equal(parsed.steps.some(x=>x.params.toolName==='chrome_click'),false);
});
test('English compound mail command does not end after launching Chrome',()=>{
 const p=parse('Open Google Chrome and open my Gmail and write an email to sample@example.com');
 assert.equal(p.intent,'gmail_compose');assert.equal(p.mailTarget.address,'sample@example.com');
 assert.equal(parse('open Chrome and then open calculator'),null);
 assert.equal(parse('আমার ইমেইলে ঢুকুন').intent,'gmail_open');
 assert.equal(c('আমার ইমেইলে ঢুকুন',{explicit:true}).accepted,true);
});
test('ambiguous recipient is never guessed or sent',()=>{
 const p=parse('write an email to dreammaver@gmail');
 assert.equal(p.mailTarget.addressAmbiguous,true);assert.equal(p.mailTarget.address,'');assert.equal(p.intent,'gmail_open');
 assert.equal(parse('write email to sample@example.com saying hello'),null);
});
test('mocked real action pipeline executes Chrome navigation, checks active Gmail, never sends',async()=>{
 const calls=[];
 const hub={executeTool:async(tool,args)=>{
  calls.push({tool,args});
  if(tool==='desktop_launch_app')return {launched:true};
  if(tool==='desktop_wait_for')return {matched:true};
  if(tool==='desktop_browser_handoff')return {ok:true,data:{activeTabId:42,tabs:[{tabId:42,active:true,url:'https://mail.google.com/mail/u/0/?fs=1&to=dreammaver@gmail.com&tf=cm'}]}};
  return {ok:true};
 }};
 const res=await run(hub,{prompt:spoken,voiceInput:{explicit:true,confidence:.9},antigravityHost:{detectAntigravity(){throw Error('Should not call external AI for deterministic Gmail')}}});
 assert.equal(res.ok,true);assert.equal(res.intent,'gmail_compose');
 assert.ok(calls.some(c=>c.tool==='desktop_launch_app'&&c.args.target==='chrome.exe'));
 assert.ok(calls.some(c=>c.args.toolName==='chrome_list_tabs'));
 assert.ok(calls.every(c=>!['desktop_click','desktop_type','desktop_hotkey'].includes(c.tool)));
});
test('does not announce completion when actual Gmail tab cannot be confirmed',async()=>{
 const hub={executeTool:async(tool)=>tool==='desktop_wait_for'?{matched:false}:tool==='desktop_browser_handoff'?{ok:true,data:{activeTabId:42,tabs:[{tabId:42,active:true,url:'https://accounts.google.com/'}]}}:{ok:true}};
 const res=await run(hub,{prompt:spoken,voiceInput:{explicit:true}});
 assert.equal(res.ok,false);
 assert.equal(res.intent,'gmail_compose');
 assert.match(res.replyText,/Gmail/);
});
test('active Gmail URL and recipient must match',()=>{
 assert.equal(assessGmailNavigation([{tool:'desktop_browser_handoff',ok:true,result:{data:{activeTabId:1,tabs:[{tabId:1,active:true,url:'https://mail.google.com/mail/?view=cm&to=wrong%40example.com'}]}}}],{compose:true,address:'sample@example.com'}).verified,false);
});

test('explicit test send defers to grounded full agent; ordinary incomplete compose remains draft-only',()=>{
 assert.deepEqual(require('../src/mail-intent').parseGmailIntent('send a test email to sample@example.com','en'),{defer:true});
 assert.equal(parse('send a test email to sample@example.com'),null);
 assert.equal(parse('write an email to sample@example.com').intent,'gmail_compose');
});
