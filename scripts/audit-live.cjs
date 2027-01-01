'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=fs.mkdtempSync(path.join(__dirname,'audit-'));
const api='http://127.0.0.1:17420';
const token=fs.readFileSync(require('../src/config').TOKEN_FILE,'utf8').trim();
const rows=[],files=[],dirs=[];
async function check(name,url,body,verify){
 const start=performance.now();
 const response=await fetch(api+url,{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000)});
 const data=await response.json();
 if(response.status===409||response.status===401||data.killSwitchLatched||data.paused||data.agentBusy)throw Error('Hub unavailable or busy');
 let ok=false;try{ok=response.ok&&verify(data)===true}catch{}
 rows.push({name,ok,ms:Math.round(performance.now()-start)});
}
async function run(){
 const h=await (await fetch(api+'/health')).json();
 assert((h.service==='di-dive'||h.service==='di-drive')&&h.ok&&!h.paused&&!h.killSwitchLatched&&!h.agentBusy);
 console.log('Hub',h.version,h.voicePipelineRevision||'legacy',h.autonomyMode);
 const items=['news.txt','budget.csv','settings.json','schedule.md','sample.html','report.xml','script.js','module.py','notes 01.txt','বাংলা.txt'];
 for(const [i,file] of items.entries()){
  const dir=path.join(root,['Articles','Finance','Settings','Calendar','Web Pages','Reports','Scripts','Models','Team Notes','বাংলা'][i]);
  dirs.push(dir);
  if(h.autonomyMode==='auto')await check('create '+i,'/api/fs',{action:'mkdir',path:dir},r=>r.created&&fs.statSync(dir).isDirectory());
  if(!fs.existsSync(dir))fs.mkdirSync(dir);
  const full=path.join(dir,file),content='DI Dive audit '+i+' '+file;
  fs.writeFileSync(full,content,{flag:'wx'}); files.push(full);
  await check('resolve '+i,'/api/fs',{action:'resolve',path:dir},r=>r.path===dir);
  await check('list '+i,'/api/fs',{action:'list',path:dir},r=>r.fileCount===1&&r.entries[0].name===file);
  await check('read '+i,'/api/fs',{action:'read',path:full},r=>r.preview===content&&r.provenance.untrusted===true);
  await check('search '+i,'/api/fs',{action:'find',path:root,query:file},r=>r.matches.some(m=>m.path===full));
  await check('filter '+i,'/api/fs',{action:'list',path:dir,filter:'absent-data'},r=>r.totalCount===0);
 }
 for(const [name,route,verify] of [
 ['microphones','/api/voice/devices',r=>r.devices.length>0],['voice config','/api/voice/config',r=>!!r],['telemetry','/telemetry',r=>!!r],['activity','/api/events',r=>Array.isArray(r.events)],['audit','/api/audit',r=>!!r],['health','/health',r=>r.nativeReady===true]
 ])await check(name,route,null,verify);
 for(const [n,t,args,verify] of [
 ['status','desktop_status',{probeChrome:false},s=>s.nativeReady===true],['windows','desktop_list_windows',{},s=>s.count>=1],['safety','desktop_safety',{action:'status'},s=>!s.paused&&!s.killSwitchLatched],['browser availability','desktop_browser_handoff',{action:'advise'},s=>!!s]
 ])await check(n,'/mcp',{jsonrpc:'2.0',id:n,method:'tools/call',params:{name:t,arguments:args}},r=>!r.result.isError&&verify(r.result.structuredContent));
}
run().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>{
 for(const file of files)fs.unlinkSync(file);
 for(const dir of dirs)if(fs.existsSync(dir))fs.rmdirSync(dir);
 fs.rmdirSync(root);
 const sorted=rows.map(r=>r.ms).sort((a,b)=>a-b);
 console.log(JSON.stringify({count:rows.length,failed:rows.filter(r=>!r.ok),median:sorted[Math.floor(sorted.length/2)],p95:sorted[Math.ceil(sorted.length*.95)-1]}));
 fs.writeFileSync(path.join(__dirname,'../docs/windows-audit-results.json'),JSON.stringify(rows,null,2));
});
