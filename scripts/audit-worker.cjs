const fs=require('fs'),voice=require('../src/voice-engine');
(async()=>{try{
 for(const file of process.argv.slice(2)){
  const start=Date.now();
  const r=await voice.voiceProcess('transcribe',{audioBase64:fs.readFileSync(file).toString('base64')}).promise;
  console.log(JSON.stringify({ms:Date.now()-start,text:r.transcript}));
 }
}finally{voice.stopLocalWorker()}})();
