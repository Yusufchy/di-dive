'use strict';
const {
  markGeminiApiQuotaBlocked,
  isGeminiApiAvailable,
  recordProviderSuccess,
  recordProviderError
} = require('./provider-health');
const URL_BASE='wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const MODEL='gemini-transcribe-live-1';
function createLiveTranscriber({apiKey,signal,onEvent=()=>{},Socket=globalThis.WebSocket,connectTimeoutMs=8000,finalTimeoutMs=15000}={}){
  if(!isGeminiApiAvailable())throw new Error('Gemini speech quota cooldown active');
  if(!apiKey||!Socket)throw new Error('Gemini Live transcription unavailable: API key or WebSocket missing.');
  signal?.throwIfAborted();
  let ws,settled=false,ready=false,started=false,ended=false,ending=false,queued=[],queuedBytes=0,finishTimer;
  let transcript=[],lang='',resolve,reject;
  const promise=new Promise((res,rej)=>{resolve=res;reject=rej;});
  // The socket may fail before microphone capture ends. Never emit an unhandled rejection.
  promise.catch(()=>{});
  const connectTimer=setTimeout(()=>settle(new Error('Gemini Live connection timed out')),connectTimeoutMs);
  const abort=()=>settle(new Error('Voice cancelled'));
  function settle(error,value){
    if(settled)return;settled=true;clearTimeout(connectTimer);clearTimeout(finishTimer);
    signal?.removeEventListener('abort',abort);queued=[];queuedBytes=0;
    try{ws?.close();}catch{}
    if(error){
      const isUserCancel = /cancelled|aborted/i.test(String(error.message || ''));
      const status = isUserCancel ? { lastErrorCategory: 'cancelled', state: 'available' } : recordProviderError('gemini_live',error,{code:error.code||null});
      if (!isUserCancel) markGeminiApiQuotaBlocked(error);
      onEvent({type:'provider_error',message:error.message,code:error.code||null,category:status.lastErrorCategory,providerState:status.state,quotaBlocked:!isGeminiApiAvailable()});
      reject(error);
    }
    else {recordProviderSuccess('gemini_live');resolve(value);}
  }
  function send(x){if(settled)return;try{ws.send(JSON.stringify(x));}catch{settle(new Error('Gemini Live send failed'));}}
  function flush(){
    if(!ready||settled)return;
    if(queued.length&&!started){started=true;send({realtimeInput:{activityStart:{}}});}
    if(ws.bufferedAmount>2*1024*1024){settle(new Error('Gemini Live stream is congested'));return;}
    for(const audio of queued)send({realtimeInput:{audio:{data:audio,mimeType:'audio/pcm;rate=16000'}}});
    queued=[];queuedBytes=0;
    if(ending&&!ended){
      if(!started){settle(null,{transcript:'',bcp47:'',engine:MODEL});return;}
      ended=true;send({realtimeInput:{activityEnd:{}}});
      finishTimer=setTimeout(()=>settle(new Error('Gemini Live did not finalize the transcript')),finalTimeoutMs);
    }
  }
  try{
    ws=new Socket(URL_BASE+'?key='+encodeURIComponent(apiKey));
    ws.binaryType='arraybuffer';
    ws.addEventListener('open',()=>send({setup:{
      model:'models/'+MODEL,generationConfig:{responseModalities:['TEXT']},
      realtimeInputConfig:{automaticActivityDetection:{disabled:true}},
      inputAudioTranscription:{languageCodes:[],mode:'VERBATIM',customVocabulary:['DI Dive','Antigravity','Gmail','Google Chrome','Codex','DeepSeek','Claude','VionixAI','WhatsApp','Telegram','Sharmin','ZoomBangla','Notepad','Playwright']}
    }}));
    let receive=Promise.resolve();
    ws.addEventListener('message',event=>{
      receive=receive.then(async()=>{
        if(settled)return;
        const data=event.data;
        const msg=JSON.parse(typeof data==='string'?data:data instanceof ArrayBuffer?Buffer.from(data).toString('utf8'):Buffer.from(await data.arrayBuffer()).toString('utf8'));
        if(msg.error){const quota=markGeminiApiQuotaBlocked([msg.error.code,msg.error.status,msg.error.message].join(' '));const error=new Error(quota?'Gemini Live quota or billing cap':'Gemini Live rejected the transcription session');error.code=msg.error.code;settle(error);return;}
        if('setupComplete' in msg){ready=true;clearTimeout(connectTimer);onEvent({type:'provider_ready',provider:MODEL});flush();}
        const sc=msg.serverContent;
        if(!sc)return;
        if(sc.interimInputTranscription?.text)onEvent({type:'interim',text:String(sc.interimInputTranscription.text).slice(0,3000)});
        if(sc.inputTranscription?.text){
          const text=String(sc.inputTranscription.text).trim();
          if(text&&transcript.at(-1)!==text)transcript.push(text);
          lang=sc.inputTranscription.languageCode||lang;
          onEvent({type:'final_preview',text:transcript.join(' ').slice(0,3000)});
        }
        if(ended&&(sc.turnComplete||sc.generationComplete))settle(null,{transcript:transcript.join(' ').trim(),bcp47:lang,engine:MODEL});
      }).catch(()=>settle(new Error('Invalid Gemini Live response')));
    });
    ws.addEventListener('error',()=>settle(new Error('Gemini Live connection failed')));
    ws.addEventListener('close',event=>{if(settled)return;const quota=markGeminiApiQuotaBlocked(event.reason);const error=new Error(quota?'Gemini Live quota or billing cap (WS '+event.code+')':'Gemini Live disconnected before transcript completion (WS '+(event.code||'unknown')+')');error.code=event.code;settle(error);});
  }catch{settle(new Error('Gemini Live WebSocket could not start'));}
  signal?.addEventListener('abort',abort,{once:true});
  return {
    write(audio){
      if(settled||ending||typeof audio!=='string')return;
      if(queuedBytes+audio.length>5*1024*1024){settle(new Error('Gemini Live audio buffer limit exceeded'));return;}
      queued.push(audio);queuedBytes+=audio.length;flush();
    },
    finish(){ending=true;flush();return promise;},
    cancel(){settle(new Error('Voice cancelled'));},
    promise
  };
}
async function transcribeOpenAI({audioBase64,apiKey,signal,fetchImpl=globalThis.fetch}){
  if(!apiKey)throw new Error('OpenAI transcription is not configured');
  const form=new FormData();
  form.append('file',new Blob([Buffer.from(audioBase64,'base64')],{type:'audio/wav'}),'voice.wav');
  form.append('model','gpt-transcribe');
  form.append('prompt','Transcribe original speech accurately. Preserve Bengali-English code-switching, addresses, names and technical terms. Do not translate or invent words.');
  const response=await fetchImpl('https://api.openai.com/v1/audio/transcriptions',{method:'POST',headers:{Authorization:'Bearer '+apiKey},body:form,signal:signal&&AbortSignal.any?AbortSignal.any([signal,AbortSignal.timeout(25000)]):AbortSignal.timeout(25000)});
  if(!response.ok){const e=new Error('OpenAI transcription HTTP '+response.status);e.code=response.status;recordProviderError('openai_rest',e,{code:response.status});throw e;}
  const result=await response.json();
  recordProviderSuccess('openai_rest');
  return {transcript:String(result.text||'').trim(),bcp47:result.languages?.[0]?.code||'',engine:'gpt-transcribe'};
}
module.exports={createLiveTranscriber,transcribeOpenAI,MODEL};
