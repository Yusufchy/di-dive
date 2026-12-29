const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createLiveTranscriber,transcribeOpenAI,MODEL}=require('../src/stream-transcription');
class FakeSocket {
  static last;
  constructor(url){this.url=url;this.handlers={};this.sent=[];this.bufferedAmount=0;FakeSocket.last=this;}
  addEventListener(k,cb){this.handlers[k]=cb;}
  send(frame){this.sent.push(JSON.parse(frame));}
  emit(k,arg={}){this.handlers[k]?.(arg);}
  message(msg){this.emit('message',{data:JSON.stringify(msg)});}
  close(){}
}
const tick=()=>new Promise(r=>setImmediate(r));
test('stream audio before finish, show interim, only return final command',async()=>{
  const events=[];
  const stream=createLiveTranscriber({apiKey:'TEST',Socket:FakeSocket,onEvent:e=>events.push(e)});
  const ws=FakeSocket.last;
  stream.write('AAEC');
  ws.emit('open');assert.equal(ws.sent[0].setup.model,'models/'+MODEL);
  assert.equal(ws.sent[0].setup.inputAudioTranscription.mode,'VERBATIM');
  ws.message({setupComplete:{}});await tick();
  assert.deepEqual(ws.sent[1],{realtimeInput:{activityStart:{}}});
  assert.equal(ws.sent[2].realtimeInput.audio.data,'AAEC');
  stream.write('AgME');assert.equal(ws.sent[3].realtimeInput.audio.data,'AgME');
  ws.message({serverContent:{interimInputTranscription:{text:'open'}}});await tick();
  assert.equal(events.find(x=>x.type==='interim').text,'open');
  const result=stream.finish();
  assert.deepEqual(ws.sent.at(-1),{realtimeInput:{activityEnd:{}}});
  const bn='\u0997\u09c1\u0997\u09b2 Chrome \u0996\u09c1\u09b2\u09c1\u09a8';
  ws.message({serverContent:{inputTranscription:{text:bn,languageCode:'bn-BD'},turnComplete:true}});
  assert.deepEqual(await result,{transcript:bn,bcp47:'bn-BD',engine:MODEL});
});
test('abort cancels pending stream without returning a command',async()=>{
 const ctrl=new AbortController();
 const stream=createLiveTranscriber({apiKey:'TEST',Socket:FakeSocket,signal:ctrl.signal});
 ctrl.abort();await assert.rejects(stream.promise,/cancelled/);
});
test('provider error fails closed without exposing credentials',async()=>{
 const stream=createLiveTranscriber({apiKey:'secret-should-not-appear',Socket:FakeSocket});
 FakeSocket.last.emit('error');
 await assert.rejects(stream.promise,e=>/connection failed/.test(e.message)&&!e.message.includes('secret'));
});
test('no speech never sends activity start or end',async()=>{
 const stream=createLiveTranscriber({apiKey:'TEST',Socket:FakeSocket});
 FakeSocket.last.emit('open');FakeSocket.last.message({setupComplete:{}});
 const result=await stream.finish();
 assert.equal(result.transcript,'');
 assert.equal(FakeSocket.last.sent.length,1);
});
test('OpenAI optional batch adapter uses actual audio and explicit model',async()=>{
 const result=await transcribeOpenAI({audioBase64:'AAEC',apiKey:'TEST',fetchImpl:async(url,opts)=>{
    assert.equal(url,'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(opts.body.get('model'),'gpt-transcribe');
    assert.equal(opts.body.get('file').size,3);
    return {ok:true,json:async()=>({text:'Open Chrome',languages:[{code:'en'}]})};
 }});
 assert.equal(result.transcript,'Open Chrome');
});
const {createOpenAIRealtimeTranscriber}=require('../src/openai-live-transcription');
test('OpenAI realtime adapter waits for matching committed final, never runs an unrelated transcript',async()=>{
 const seen=[];
 const stream=createOpenAIRealtimeTranscriber({apiKey:'mock',Socket:FakeSocket,onEvent:e=>seen.push(e)});
 const ws=FakeSocket.last;ws.emit('open');
 const config=ws.sent[0].session.audio.input;
 assert.equal(config.format.rate,24000);assert.equal(config.transcription.model,'gpt-live-transcribe');assert.equal(config.turn_detection,null);
 const pcm=Buffer.alloc(4800).toString('base64');stream.write(pcm);
 ws.message({type:'session.updated'});await tick();
 assert.equal(ws.sent.at(-1).type,'input_audio_buffer.append');
 const pending=stream.finish();assert.equal(ws.sent.at(-1).type,'input_audio_buffer.commit');
 ws.message({type:'conversation.item.input_audio_transcription.completed',item_id:'wrong',transcript:'delete everything'});
 ws.message({type:'conversation.item.input_audio_transcription.delta',item_id:'right',delta:'open '});
 ws.message({type:'conversation.item.input_audio_transcription.completed',item_id:'right',transcript:'open calculator'});await tick();
 ws.message({type:'input_audio_buffer.committed',item_id:'right'});
 assert.deepEqual(await pending,{transcript:'open calculator',bcp47:'',engine:'gpt-live-transcribe'});
 assert.equal(seen.some(x=>x.type==='interim'),true);
});
test('OpenAI realtime cancel and incomplete response never produce a command',async()=>{
 const stream=createOpenAIRealtimeTranscriber({apiKey:'mock',Socket:FakeSocket});
 stream.cancel();await assert.rejects(stream.promise,/cancelled/);
 const second=createOpenAIRealtimeTranscriber({apiKey:'mock',Socket:FakeSocket});
 const ws=FakeSocket.last;ws.emit('open');ws.message({type:'session.updated'});await tick();
 second.write(Buffer.alloc(4800).toString('base64'));const p=second.finish();
 ws.emit('close');await assert.rejects(p,/disconnected/);
});
test('malformed REST transcript is never treated as a command',async()=>{
 const {transcribeAudioAutoLang}=require('../src/agent-runner');
 for(const text of ['open Gmail now',JSON.stringify({reply:'open Gmail now'})]){
  await assert.rejects(transcribeAudioAutoLang({audioBase64:'AAEC',apiKey:'mock',fetchImpl:async()=>({ok:true,json:async()=>({candidates:[{content:{parts:[{text}]}}]})})}),/No command dispatched/);
 }
});

test('WS 1011 quota reason trips shared breaker and skips next Gemini socket',async()=>{
 const health=require('../src/provider-health');
 const events=[];
 const stream=createLiveTranscriber({apiKey:'mock',Socket:FakeSocket,onEvent:e=>events.push(e)});
 FakeSocket.last.emit('close',{code:1011,reason:'Resource has been exhausted (e.g. check quota)'});
 await assert.rejects(stream.promise,/quota or billing cap/);
 assert.equal(health.isGeminiApiAvailable(),false);
 assert.equal(events.at(-1).code,1011);
 assert.equal(events.at(-1).quotaBlocked,true);
 assert.throws(()=>createLiveTranscriber({apiKey:'mock',Socket:FakeSocket}),/cooldown/);
});
