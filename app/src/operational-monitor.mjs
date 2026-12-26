import {statfs,stat,readFile,readdir,realpath} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const runtimeDirectory=fileURLToPath(new URL('../var/',import.meta.url));
const iso=time=>new Date(time).toISOString();
const validDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
const integer=value=>Number.isSafeInteger(value)&&value>=0;
function hostSample(){return {cpus:os.cpus().map(c=>c.times),memoryTotalBytes:os.totalmem(),memoryFreeBytes:os.freemem(),processMemory:process.memoryUsage(),uptimeSeconds:Math.floor(process.uptime())};}
export async function readStorageVolume(directory){const s=await statfs(directory,{bigint:true});const bytes=value=>{const n=Number(value*s.bsize);return integer(n)?n:null;};
 return {capacityBytes:bytes(s.blocks),usedBytes:bytes(s.blocks-s.bfree),availableBytes:bytes(s.bavail),freeBytes:bytes(s.bfree)};
}
export async function readBackupSummary(directory,schema){
 const backupDir=path.join(directory,'backups');let count=0,storageBytes=0;
 try{for(const entry of await readdir(backupDir,{withFileTypes:true})){if(!entry.isFile()||!/^alhadeera-[0-9TZ-]+\.dump$/.test(entry.name))continue;const info=await stat(path.join(backupDir,entry.name));count++;storageBytes+=info.size;}}catch(e){if(e.code!=='ENOENT')return {state:'unavailable',count:null,storageBytes:null};}
 const base={count,storageBytes};let report;
 try{const file=path.join(directory,'backup-last-attempt.json');if((await stat(file)).size<=16384){const a=JSON.parse(await readFile(file,'utf8'));if(a.schema===schema&&['running','ok','failed'].includes(a.state)&&validDate(a.startedAt))base.attempt={state:a.state,startedAt:a.startedAt,finishedAt:validDate(a.finishedAt)?a.finishedAt:null,stage:['dump','snapshot','restore','verify','report'].includes(a.stage)?a.stage:null,...(typeof a.offsite==='boolean'?{offsite:a.offsite}:{})};}}catch{/* No attempt report is distinct from a successful attempt. */}
 try{const file=path.join(directory,'backup-restore-report.json');if((await stat(file)).size>65536)return {...base,state:'invalid_report'};report=JSON.parse(await readFile(file,'utf8'));}
 catch(e){return {...base,state:e.code==='ENOENT'?'not_recorded':'invalid_report'};}
 if(report.schema!==schema||!validDate(report.createdAt)||Date.parse(report.createdAt)>Date.now()+300000||typeof report.archive!=='string'||!/^[a-f0-9]{64}$/.test(report.sha256??''))return {...base,state:'invalid_report'};
 const verified=report.restore?.verified===true&&integer(report.restore.tables)&&integer(report.restore.rows);
 if(Object.hasOwn(report,'snapshot')){
  if(!/^[a-f0-9]{64}$/.test(report.snapshot??'')||!/^alhadeera-[0-9TZ-]+\.dump$/.test(report.archive)||!integer(report.bytes)||!report.bytes||
    typeof report.offsite!=='boolean'||!validDate(report.verifiedAt)||Date.parse(report.verifiedAt)<Date.parse(report.createdAt)||Date.parse(report.verifiedAt)>Date.now()+300000)return {...base,state:'invalid_report'};
  return {...base,state:verified?'verified':'unverified',createdAt:report.createdAt,archive:report.archive,archiveBytes:report.bytes,offsite:report.offsite,
   verifiedAt:verified?report.verifiedAt:null,tables:verified?report.restore.tables:null,rows:verified?report.restore.rows:null};
 }
 const name=path.basename(report.archive),resolved=path.resolve(report.archive),relative=path.relative(path.resolve(backupDir),resolved);
 if(relative.startsWith('..')||path.isAbsolute(relative)||relative!==name||!/^alhadeera-[0-9TZ-]+\.dump$/.test(name))return {...base,state:'invalid_report'};
 let archive;
 try{const actual=await realpath(resolved),actualRoot=await realpath(backupDir);if(path.dirname(actual)!==actualRoot)return {...base,state:'invalid_report'};archive=await stat(actual);if(!archive.isFile()||archive.size<1)return {...base,state:'missing_archive'};}
 catch{return {...base,state:'missing_archive',createdAt:report.createdAt};}
 const changed=archive.mtimeMs>Date.parse(report.createdAt)+2000;
 return {...base,state:changed?'changed_archive':verified?'verified':'unverified',createdAt:report.createdAt,archive:name,archiveBytes:archive.size,
  verifiedAt:verified?report.createdAt:null,tables:verified?report.restore.tables:null,rows:verified?report.restore.rows:null};
}

export function createOperationalMonitor({directory=runtimeDirectory,clock=Date.now,readHost=hostSample,readVolume=readStorageVolume,readBackup=readBackupSummary,services={}}={}){
 const buckets=new Map(),jobs=new Map();let previous={at:clock(),sample:readHost()};
 function prune(now){for(const minute of buckets.keys())if(minute<Math.floor((now-15*60000)/60000))buckets.delete(minute);}
 function recordRequest(status,durationMs){if(!Number.isFinite(durationMs)||durationMs<0)return;const now=clock(),minute=Math.floor(now/60000);prune(now);const b=buckets.get(minute)??{requests:0,errors:0,totalMs:0,maxMs:0};b.requests++;b.errors+=status>=500?1:0;b.totalMs+=durationMs;b.maxMs=Math.max(b.maxMs,durationMs);buckets.set(minute,b);}
 function requestSnapshot(){prune(clock());const total={requests:0,errors:0,totalMs:0,maxMs:0};for(const b of buckets.values()){total.requests+=b.requests;total.errors+=b.errors;total.totalMs+=b.totalMs;total.maxMs=Math.max(total.maxMs,b.maxMs);}return {windowMinutes:15,requests:total.requests,serverErrors:total.errors,averageMs:total.requests?Math.round(total.totalMs/total.requests*10)/10:null,maxMs:total.requests?Math.round(total.maxMs*10)/10:null};}
 function registerJob(key,intervalMs){if(!jobs.has(key))jobs.set(key,{key,intervalMs,state:'waiting',lastStartedAt:null,lastFinishedAt:null,lastSuccessAt:null,durationMs:null,failedItems:0,running:null});}
 async function runJob(key,intervalMs,work){registerJob(key,intervalMs);const j=jobs.get(key);if(j.running)return j.running;
  const started=clock();j.state='running';j.lastStartedAt=iso(started);j.running=(async()=>{try{const result=await work();j.failedItems=Number.isSafeInteger(result?.failed)?result.failed:0;j.state=j.failedItems?'failed':'ok';if(key==='retention'&&result?.deletion){const r=result.deletion;j.retention={mode:['disabled','isolated','scheduled'].includes(r.mode)?r.mode:'disabled',state:['disabled','stopped','busy','ok','partial'].includes(r.state)?r.state:'partial',...Object.fromEntries(['checked','completed','skipped','failed','deletedRows'].map(k=>[k,integer(r[k])?r[k]:0]))};}if(!j.failedItems)j.lastSuccessAt=iso(clock());return result;}
   catch(error){j.state='failed';j.failedItems=0;throw error;}finally{j.lastFinishedAt=iso(clock());j.durationMs=Math.max(0,clock()-started);j.running=null;}})();return j.running;
 }
 function jobSnapshot(){return [...jobs.values()].map(({running,...j})=>({...j,stale:Boolean((j.state==='running'?j.lastStartedAt:j.lastFinishedAt)&&clock()-Date.parse(j.state==='running'?j.lastStartedAt:j.lastFinishedAt)>j.intervalMs*3),nextRunAt:j.lastStartedAt?iso(Date.parse(j.lastStartedAt)+j.intervalMs):null}));}
 async function runtimeSnapshot(schema){const now=clock(),sample=readHost(),intervalMs=now-previous.at;let cpuPercent=null;
  if(intervalMs>=1000&&sample.cpus.length===previous.sample.cpus.length){let idle=0,total=0;for(let i=0;i<sample.cpus.length;i++)for(const key of Object.keys(sample.cpus[i])){const delta=sample.cpus[i][key]-previous.sample.cpus[i][key];total+=Math.max(0,delta);if(key==='idle')idle+=Math.max(0,delta);}if(total>0)cpuPercent=Math.round((1-idle/total)*1000)/10;previous={at:now,sample};}
  const results=await Promise.allSettled([readVolume(directory),readBackup(directory,schema)]);
  return {measuredAt:iso(now),host:{cpuPercent,cpuWindowSeconds:Math.round(intervalMs/1000),cores:sample.cpus.length,memoryTotalBytes:sample.memoryTotalBytes,memoryUsedBytes:Math.max(0,sample.memoryTotalBytes-sample.memoryFreeBytes),processRssBytes:sample.processMemory.rss,heapUsedBytes:sample.processMemory.heapUsed,uptimeSeconds:sample.uptimeSeconds},
   volume:results[0].status==='fulfilled'?{state:'ok',...results[0].value}:{state:'unavailable',capacityBytes:null,usedBytes:null,availableBytes:null},
   backup:results[1].status==='fulfilled'?results[1].value:{state:'unavailable'},requests:requestSnapshot(),jobs:jobSnapshot(),services:{accountMail:Boolean(services.accountMail),purchaseMail:Boolean(services.purchaseMail),weather:Boolean(services.weather),maps:Boolean(services.maps),payments:false}};
 }
 return {recordRequest,registerJob,runJob,runtimeSnapshot,requestSnapshot,jobSnapshot};
}
