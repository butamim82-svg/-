import {createScheduledRetentionExecutor,executeFarmRetention,deletionMode} from './retention-execution.mjs';
import {retentionDigest} from './retention-runtime-policy.mjs';
import {syncRetention} from './farm-retention.mjs';
import {syncAllStageReviews} from './stage-standards.mjs';
const stateKey='retention_scheduler_state',intervalMs=3600000;
const failureCode=error=>String(error.message).startsWith('retention_unclassified_table:')?'unclassified_table':error.message==='retention_batch_too_large'?'farm_batch_too_large':'execution_failed';
export function createRetentionScheduler(db,settings={mode:'disabled'},{batchSize=100}={}){
 if(!Number.isInteger(batchSize)||batchSize<1||batchSize>500)throw Error('Invalid retention scheduler batch size');
 let mode=settings.mode??'disabled',execute;
 if(mode==='scheduled')execute=createScheduledRetentionExecutor(db,settings);
 else if(mode==='isolated'&&deletionMode(db,{mode})==='isolated')execute=(farm,now)=>executeFarmRetention(db,farm,{mode,now});
 else if(mode!=='disabled')throw Error('Isolated retention requires a disposable test schema');
 let running=null,stopping=false;
 const empty=state=>({state,mode,checked:0,completed:0,skipped:0,failed:0,deletedRows:0,failureCodes:[]});
 async function cycle(now){
  if(!execute||stopping)return empty(stopping?'stopped':'disabled');
  if(!(now instanceof Date)||!Number.isFinite(now.getTime()))throw Error('Invalid retention scheduler clock');
  return db.withConnection(async()=>{
   const lock='alhadeera:retention-scheduler:'+db.schema,locked=(await db.prepare('SELECT pg_try_advisory_lock(hashtextextended(?,0)) AS acquired').get(lock)).acquired;
   if(!locked)return empty('busy');
   try{
    const stored=await db.prepare('SELECT value_json FROM platform_settings WHERE key=?').get(stateKey),previous=stored?JSON.parse(stored.value_json):null;
    let cursor=previous?.policyDigest===retentionDigest?previous.cursor:'';
    if(cursor&&!/^[a-f0-9-]{36}$/i.test(cursor))throw Error('Invalid retention scheduler checkpoint');
    const farms=await db.prepare('SELECT id FROM farms WHERE id>? ORDER BY id LIMIT ?').all(cursor??'',batchSize+1),result=empty('ok'),startedAt=new Date().toISOString();
    const checkpoint=async next=>db.prepare('INSERT INTO platform_settings(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(stateKey,JSON.stringify({policyDigest:retentionDigest,cursor:next,startedAt,finishedAt:new Date().toISOString(),mode,...result}),new Date().toISOString());
    for(const farm of farms.slice(0,batchSize)){
     if(stopping)break;
     try{const deleted=await execute(farm.id,now);if(deleted.error)throw Error('Farm disappeared during scheduled deletion');result.checked++;if(deleted.state==='completed'){result.completed++;result.deletedRows+=deleted.deletedRows;}else result.skipped++;}
     catch(error){result.checked++;result.failed++;const code=failureCode(error);if(!result.failureCodes.includes(code))result.failureCodes.push(code);}
     cursor=farm.id;await checkpoint(cursor);
    }
    result.state=stopping?'stopped':result.failed?'partial':'ok';
    const more=farms.length>result.checked;
    await checkpoint(more?cursor:'');return result;
   }finally{await db.prepare('SELECT pg_advisory_unlock(hashtextextended(?,0))').get(lock);}
  });
 }
 return {mode,run(now=new Date()){if(running)return running;running=cycle(now).finally(()=>{running=null;});return running;},stop(){stopping=true;return running??Promise.resolve(empty('stopped'));}};
}
// The same controller is used by the app entry point and timer tests. The server
// factory alone never starts timers, preserving HTTP-test and request isolation.
export function createRetentionMaintenance(db,settings={mode:'disabled'},{monitor,clock=()=>new Date(),schedule=setInterval,cancel=clearInterval,batchSize=100}={}){
 const scheduler=createRetentionScheduler(db,settings,{batchSize});let running=null,timer=null,stopped=false;
 const work=async()=>{const now=clock(),scan=await syncRetention(db,now),stages=await syncAllStageReviews(db,now),deletion=await scheduler.run(now);return {...scan,failed:scan.failed+stages.failed+deletion.failed,stageReviews:stages.checked,deletionExecution:scheduler.mode,deletion};};
 const run=()=>{if(stopped)return Promise.resolve({state:'stopped'});if(!running)running=(monitor?monitor.runJob('retention',intervalMs,work):work()).finally(()=>{running=null;});return running;};
 return {mode:scheduler.mode,run,start(){if(stopped)return Promise.resolve({state:'stopped'});if(!timer){timer=schedule(()=>void run().catch(()=>console.error('Retention maintenance failed.')),intervalMs);timer.unref?.();}return run();},async stop(){stopped=true;if(timer){cancel(timer);timer=null;}await scheduler.stop();await running;}};
}
