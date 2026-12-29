'use strict';
const {recordProviderError,recordProviderSuccess}=require('./provider-health');
const OPENAI_LIVE_MODEL='gpt-live-transcribe';
function createOpenAIRealtimeTranscriber({apiKey,signal,onEvent=()=>{},Socket=globalThis.WebSocket,connectTimeoutMs=8000,finalTimeoutMs=20000}={}){
  if(!apiKey||!Socket)throw Error('OpenAI Realtime is not configured.');
  signal?.throwIfAborted();
  let ws,ready=false,settled=false,ending=false,committed=false,itemId=null,queued=[],queuedBytes=0,sentBytes=0,finishTimer;
  const finals=new Map(),deltas=new Map(),failed=new Set();
  let resolve,reject;
  const promise=new Promise((a,b)=>{resolve=a;reject=b;});promise.catch(()=>{});
  const connectTimer=setTimeout(()=>settle(Error('OpenAI Realtime setup timed out')),connectTimeoutMs);
  const abort=()=>settle(Error('Voice cancelled'));
  function settle(error,transcript){
    if(settled)return;settled=true;clearTimeout(connectTimer);clearTimeout(finishTimer);signal?.removeEventListener('abort',abort);
    queued=[];queuedBytes=0;finals.clear();deltas.clear();failed.clear();try{ws?.close();}catch{}
    if(error){const isUserCancel=/cancelled|aborted/i.test(String(error.message||''));if(!isUserCancel)recordProviderError('openai_realtime',error);onEvent({type:'provider_error',message:error.message});reject(error);}
    else {recordProviderSuccess('openai_realtime');resolve({transcript:String(transcript||'').trim(),bcp47:'',engine:OPENAI_LIVE_MODEL});}
  }
  function send(msg){if(!settled)try{ws.send(JSON.stringify(msg));}catch{settle(Error('OpenAI Realtime send failed'));}}
  function match(){
    if(!committed||!itemId||settled)return;
    if(failed.has(itemId)){settle(Error('OpenAI Realtime transcription failed'));return;}
    if(finals.has(itemId)){settle(null,finals.get(itemId));}
  }
  function flush(){
    if(!ready||settled)return;
    if(queuedBytes>5*1024*1024||(ws.bufferedAmount||0)>2*1024*1024){settle(Error('OpenAI Realtime audio stream is congested'));return;}
    for(const audio of queued){send({type:'input_audio_buffer.append',audio});sentBytes+=Buffer.from(audio,'base64').length;}
    queued=[];queuedBytes=0;
    if(ending&&!committed){
      if(!sentBytes){settle(null,'');return;}
      if(sentBytes<4800){settle(Error('OpenAI Realtime audio is too short to commit'));return;}
      committed=true;send({type:'input_audio_buffer.commit'});
      finishTimer=setTimeout(()=>settle(Error('OpenAI Realtime did not finalize the committed transcript')),finalTimeoutMs);
    }
  }
  try{
    ws=new Socket('wss://api.openai.com/v1/realtime?intent=transcription',{headers:{Authorization:'Bearer '+apiKey}});
    ws.binaryType='arraybuffer';
    ws.addEventListener('open',()=>send({type:'session.update',session:{type:'transcription',audio:{input:{
      format:{type:'audio/pcm',rate:24000},transcription:{model:OPENAI_LIVE_MODEL,
      prompt:'Transcribe the original spoken words in their language, including Bengali-English code switching. Preserve names, email addresses and technical terms. Do not translate or invent words.',
      keywords:['DI Dive','Antigravity','Gmail','Chrome','VionixAI','Codex','Claude','DeepSeek'],delay:'low'},turn_detection:null}}}}));
    let receive=Promise.resolve();
    ws.addEventListener('message',event=>{
      receive=receive.then(async()=>{
        if(settled)return;
        const data=event.data;
        const msg=JSON.parse(typeof data==='string'?data:data instanceof ArrayBuffer?Buffer.from(data).toString('utf8'):Buffer.from(await data.arrayBuffer()).toString('utf8'));
        if(msg.type==='error'){settle(Error('OpenAI Realtime rejected the session or audio'));return;}
        if(msg.type==='session.updated'){ready=true;clearTimeout(connectTimer);onEvent({type:'provider_ready',provider:OPENAI_LIVE_MODEL});flush();return;}
        if(msg.type==='input_audio_buffer.committed'&&committed){if(itemId&&itemId!==msg.item_id){settle(Error('Unexpected additional committed audio turn'));return;}itemId=msg.item_id;match();return;}
        if(!msg.item_id)return;
        if(msg.type==='conversation.item.input_audio_transcription.delta'){
          const partial=((deltas.get(msg.item_id)||'')+String(msg.delta||'')).slice(0,3000);deltas.set(msg.item_id,partial);
          if(!itemId||msg.item_id===itemId)onEvent({type:'interim',text:partial});
        }else if(msg.type==='conversation.item.input_audio_transcription.completed'){
          finals.set(msg.item_id,String(msg.transcript||'').slice(0,3000));match();
        }else if(msg.type==='conversation.item.input_audio_transcription.failed'){failed.add(msg.item_id);match();}
      }).catch(()=>settle(Error('Invalid OpenAI Realtime response')));
    });
    ws.addEventListener('error',()=>settle(Error('OpenAI Realtime connection failed')));
    ws.addEventListener('close',()=>{if(!settled)settle(Error('OpenAI Realtime disconnected before final transcript'));});
  }catch{settle(Error('OpenAI Realtime WebSocket could not start'));}
  signal?.addEventListener('abort',abort,{once:true});
  return {write(audio){if(settled||ending||typeof audio!=='string')return;queued.push(audio);queuedBytes+=audio.length;
    if(queuedBytes>5*1024*1024){settle(Error('OpenAI Realtime audio buffer limit exceeded'));return;}flush();},
    finish(){ending=true;flush();return promise;},cancel(){settle(Error('Voice cancelled'));},promise};
}
module.exports={createOpenAIRealtimeTranscriber,OPENAI_LIVE_MODEL};
