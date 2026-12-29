const fs=require('fs'),url='http://127.0.0.1:17420';
(async()=>{
 const h=await(await fetch(url+'/health')).json();
 if(h.paused||h.agentBusy||h.killSwitchLatched||!h.antigravityRunning)throw Error('unavailable');
 const start=Date.now();
 const r=await fetch(url+'/api/voice/command',{method:'POST',headers:{Authorization:'Bearer '+fs.readFileSync(require('../src/config').TOKEN_FILE,'utf8').trim(),'Content-Type':'application/json'},body:JSON.stringify({audioBase64:fs.readFileSync(process.argv[2]).toString('base64'),mimeType:'audio/wav',model:'flash',voiceInput:{explicit:true}}),signal:AbortSignal.timeout(145000)});
 const d=await r.json();console.log({status:r.status,ok:d.ok,ms:Date.now()-start,engine:d.voiceEngine,intent:d.intent,mode:d.mode,reason:d.reason,ignored:d.ignored,heard:d.transcript?.slice(0,70),error:d.error?.slice(0,120),summary:d.summary?.slice(0,110)});
})()

