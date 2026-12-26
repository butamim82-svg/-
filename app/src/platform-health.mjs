import {platformValue} from './platform-control.mjs';
import {settingDefaults} from '../public/platform-control-model.js';
import {performance} from 'node:perf_hooks';
import {accountActive} from './platform-admin.mjs';
import {formatFarmCode} from '../public/farm-code.js';
const quote=value=>'"'+value.replaceAll('"','""')+'"';
const stamp=()=>new Date().toISOString();
const missing={error:'not_found'};

async function readDatabaseMetrics(db){const result={state:'unavailable',measuredAt:stamp(),latencyMs:null,storageBytes:null,schemaVersion:null,pendingTeamInvites:null};
 try{return await db.withConnection(async()=>{await db.exec('BEGIN READ ONLY');await db.exec("SET LOCAL statement_timeout='5000ms'");const start=performance.now();await db.prepare('SELECT 1 AS alive').get();result.latencyMs=Math.round((performance.now()-start)*10)/10;result.state='ok';
  try{const size=await db.prepare("SELECT COALESCE(SUM(pg_total_relation_size(c.oid)),0) AS bytes FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relkind IN ('r','m')").get();result.storageBytes=size.bytes;
   result.schemaVersion=(await db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()).version;
   result.connections=await db.prepare("SELECT COUNT(*) AS used,COUNT(*) FILTER(WHERE state='active') AS active,current_setting('max_connections')::int AS maximum FROM pg_stat_activity").get();
   const cutoff=new Date(Date.now()-86400000).toISOString();
   result.background=await db.prepare("SELECT COUNT(*) FILTER(WHERE delivery_state IN ('queued','sending')) AS pending,COUNT(*) FILTER(WHERE delivery_state='failed') AS failed FROM platform_team_invitations WHERE created_at>?").get(cutoff);
   result.purchaseMail=await db.prepare("SELECT COUNT(*) FILTER(WHERE status='sending') AS sending,COUNT(*) FILTER(WHERE status='failed') AS failed,COUNT(*) FILTER(WHERE status='uncertain') AS uncertain FROM purchase_order_delivery_attempts WHERE started_at>?").get(cutoff);
   result.sync=await db.prepare("SELECT COUNT(*) FILTER(WHERE status='accepted') AS accepted,COUNT(*) FILTER(WHERE status='rejected') AS rejected,MAX(accepted_at) AS last FROM sync_operations WHERE accepted_at>?").get(cutoff);
   result.pendingTeamInvites=(await db.prepare("SELECT COUNT(*) AS n FROM platform_team_invitations WHERE state='pending' AND expires_at>?").get(stamp())).n;
   result.serviceConfigured=await db.prepare("SELECT EXISTS(SELECT 1 FROM platform_service_settings WHERE service='weather' AND enabled=1) AS weather,EXISTS(SELECT 1 FROM platform_service_settings WHERE service='maps' AND enabled=1) AS maps").get();
   result.serviceChecks=await db.prepare("SELECT COUNT(*) FILTER(WHERE state='failed') AS failed FROM platform_service_checks WHERE created_at>?").get(cutoff);
   result.weather=await db.prepare('SELECT COUNT(*) AS readings,MAX(fetched_at) AS "lastFetchedAt" FROM farm_weather_readings').get();
   result.mail=await db.prepare("SELECT COUNT(*) FILTER(WHERE state IN('queued','retry_wait','sending')) AS pending,COUNT(*) FILTER(WHERE state='failed') AS failed,COUNT(*) FILTER(WHERE state='uncertain') AS uncertain FROM platform_mail_messages WHERE created_at>?").get(cutoff);
   result.mailConfigured=await db.prepare("SELECT EXISTS(SELECT 1 FROM platform_mail_senders s JOIN platform_mail_profiles p ON p.id=s.profile_id WHERE s.category='account') AS account,EXISTS(SELECT 1 FROM platform_mail_senders s JOIN platform_mail_profiles p ON p.id=s.profile_id WHERE s.category='purchase') AS purchase").get();
  }catch{result.metricsUnavailable=true;}await db.exec('ROLLBACK');return result;
 });}catch{return {...result,state:'unavailable'};}
}

export function healthAlerts(data,now=Date.now()){
 const limits=data.limits??settingDefaults('health_limits');
 const items=[],add=(code,severity,title,detail)=>items.push({code,severity,title,detail});
 if(data.database.state!=='ok')add('database','critical','تعذر الاتصال بقاعدة البيانات','لم تنجح قراءة قاعدة البيانات.');
 else if(data.database.metricsUnavailable)add('database_metrics','warning','بعض قياسات قاعدة البيانات غير متاحة','الاتصال يعمل، لكن تعذر استكمال المقاييس.');
 if(data.volume.state!=='ok')add('disk_unknown','warning','تعذر قياس سعة القرص','راجع صلاحية قراءة قرص بيانات التطبيق.');
 else if(data.volume.capacityBytes>0){const ratio=data.volume.availableBytes/data.volume.capacityBytes;if(ratio<=limits.diskCritical/100)add('disk','critical','المساحة المتبقية منخفضة جدًا',`أقل من ${limits.diskCritical}% متاح على قرص بيانات التطبيق.`);else if(ratio<=limits.diskWarning/100)add('disk','warning','المساحة المتبقية تقترب من الحد',`أقل من ${limits.diskWarning}% متاح على قرص بيانات التطبيق.`);}
 const b=data.backup;if(b.state!=='verified')add('backup','warning',b.state==='unverified'?'آخر نسخة دون اختبار استعادة موثق':'النسخة الاحتياطية تحتاج مراجعة','راجع توفر الأرشيف ونتيجة اختبار الاستعادة.');

 if(b.attempt?.state==='failed')add('backup_attempt','warning','آخر محاولة نسخ احتياطي لم تكتمل','تظل آخر نتيجة استعادة ناجحة معروضة بصورة مستقلة.');
 for(const j of data.jobs){if(j.state==='failed')add('job_'+j.key,'warning','تعذر إكمال مهمة مجدولة',j.key);else if(j.stale)add('job_'+j.key,'warning','تأخرت دورة مهمة مجدولة',j.key);}
 if(data.requests.serverErrors)add('requests','warning','أخطاء خادم خلال فترة القياس',String(data.requests.serverErrors));
 if(data.database.background?.failed)add('mail_invites','warning','تعذر إرسال دعوات إدارية','راجع محاولات الإرسال المسجلة خلال آخر 24 ساعة.');
 if(data.database.purchaseMail?.failed||data.database.purchaseMail?.uncertain)add('mail_purchases','warning','إرسال مشتريات يحتاج متابعة','توجد محاولات فاشلة أو نتائج إرسال غير محسومة خلال آخر 24 ساعة.');
 if(data.database.sync?.rejected)add('sync','warning','مزامنات مرفوضة تحتاج مراجعة','راجع أسباب رفض العمليات المسجلة خلال آخر 24 ساعة.');
 if(data.database.serviceChecks?.failed)add('service_checks','warning','اختبار خدمة يحتاج مراجعة','راجع نتائج اختبارات الخدمات المرتبطة.');
 if(data.database.mail?.failed||data.database.mail?.uncertain)add('mail_delivery','warning','إرسال البريد يحتاج متابعة','توجد رسائل فاشلة أو نتائج غير محسومة خلال آخر 24 ساعة.');
 if(data.host.memoryTotalBytes>0&&data.host.memoryUsedBytes/data.host.memoryTotalBytes>=limits.memoryWarning/100)add('memory','warning','استخدام الذاكرة مرتفع',`أكثر من ${limits.memoryWarning}% من ذاكرة الجهاز مستخدم.`);
 return items;
}

async function farmResources(db){
 const columns=await db.prepare(`SELECT c.relname AS name,a.attname AS column,t.typname AS type,a.attnotnull AS required
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid JOIN pg_type t ON t.oid=a.atttypid
 WHERE n.nspname=current_schema() AND c.relkind IN ('r','p') AND NOT c.relispartition AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum`).all();
 const tables=new Map();for(const c of columns){if(!tables.has(c.name))tables.set(c.name,{name:c.name,columns:[]});tables.get(c.name).columns.push(c);}
 const resources=new Map();for(const table of tables.values())if(table.name==='farms'||table.columns.some(c=>c.column==='farm_id'))resources.set(table.name,{...table,ownerColumn:table.name==='farms'?'id':'farm_id'});
 const foreign=await db.prepare(`SELECT child.relname AS child,parent.relname AS parent,
 ARRAY(SELECT a.attname::text FROM unnest(f.conkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=f.conrelid AND a.attnum=k.num ORDER BY k.ord) AS child_columns,
 ARRAY(SELECT a.attname::text FROM unnest(f.confkey) WITH ORDINALITY k(num,ord) JOIN pg_attribute a ON a.attrelid=f.confrelid AND a.attnum=k.num ORDER BY k.ord) AS parent_columns
 FROM pg_constraint f JOIN pg_class child ON child.oid=f.conrelid JOIN pg_class parent ON parent.oid=f.confrelid
 WHERE f.contype='f' AND child.relnamespace=current_schema()::regnamespace AND parent.relnamespace=current_schema()::regnamespace ORDER BY child.relname,f.conname`).all();
 for(let pass=0;pass<12;pass++){let added=0;for(const table of tables.values()){if(resources.has(table.name))continue;
  const links=foreign.filter(f=>f.child===table.name&&resources.has(f.parent)&&f.child_columns.every(key=>table.columns.find(c=>c.column===key)?.required));
  // A single required ownership path is attributable. Ambiguous/shared records remain in platform totals.
  if(links.length===1){resources.set(table.name,{...table,via:links[0]});added++;}}
  if(!added)break;
 }
 for(let pass=0;pass<12;pass++){let removed=0;for(const [name,r]of resources){if(r.ownerColumn)continue;const links=foreign.filter(f=>f.child===name&&resources.has(f.parent)&&f.child_columns.every(key=>r.columns.find(c=>c.column===key)?.required));if(links.length!==1||!resources.has(r.via.parent)){resources.delete(name);removed++;}}if(!removed)break;}
 return resources;
}
function ownership(resources,name,alias='t',depth=0){const r=resources.get(name);if(r.ownerColumn)return {owner:alias+'.'+quote(r.ownerColumn),joins:''};if(depth>12)throw new Error('Invalid ownership depth');
 const parent='h'+depth,f=r.via,next=ownership(resources,f.parent,parent,depth+1);
 return {owner:next.owner,joins:` JOIN ${quote(f.parent)} ${parent} ON ${f.child_columns.map((key,i)=>alias+'.'+quote(key)+'='+parent+'.'+quote(f.parent_columns[i])).join(' AND ')}${next.joins}`};
}
function validFilters(filters){const page=Number(filters.page??1),search=String(filters.search??'').trim(),sort=filters.sort??'usage_desc';return Number.isSafeInteger(page)&&page>=1&&page<=100000&&search.length<=120&&['usage_desc','usage_asc','code'].includes(sort)?{page,search,sort}:null;}
function presentStorage(data,filters){const f=validFilters(filters);if(!f)return {error:'invalid_health_filter'};const rows=data.farms.filter(r=>!f.search||[r.name,r.code].some(v=>v.toLowerCase().includes(f.search.toLowerCase()))).sort((a,b)=>f.sort==='code'?a.code.localeCompare(b.code):(f.sort==='usage_desc'?b.contentBytes-a.contentBytes:a.contentBytes-b.contentBytes)||a.code.localeCompare(b.code));return {...data,page:f.page,pageSize:25,total:rows.length,farms:rows.slice((f.page-1)*25,f.page*25)};}
export async function measureFarmStorage(db,filters={}){if(!validFilters(filters))return {error:'invalid_health_filter'};return presentStorage(await collectFarmStorage(db),filters);}
async function collectFarmStorage(db){
 return db.withConnection(async()=>{await db.exec('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');try{await db.exec("SET LOCAL statement_timeout='5000ms'");
  // Search codes in JS after fetching only farm identifiers; names and codes never enter SQL text.
  const all=await db.prepare('SELECT id,name,country_code AS country,record_order AS serial FROM farms ORDER BY record_order').all();
  const farms=all.map(f=>({...f,code:formatFarmCode(f.country,f.serial)})),resources=await farmResources(db),totals=new Map();let measuredTables=0;
  if(farms.length){const parts=[],params=[];for(const r of resources.values()){const scope=ownership(resources,r.name),data=r.columns.filter(c=>c.type!=='bytea').map(c=>'t.'+quote(c.column));
    const binary=r.columns.filter(c=>c.type==='bytea').map(c=>'COALESCE(octet_length(t.'+quote(c.column)+'),0)');
    parts.push(`SELECT ${scope.owner} AS farm_id,COALESCE(SUM(pg_column_size(ROW(${data.join(',')}))),0) AS metadata_bytes,COALESCE(SUM(${binary.join('+')||'0'}),0) AS attachment_bytes,COUNT(*) AS rows FROM ${quote(r.name)} t${scope.joins} WHERE ${scope.owner} IS NOT NULL GROUP BY ${scope.owner}`);measuredTables++;}
   for(const r of await db.prepare('SELECT farm_id,SUM(metadata_bytes)::bigint AS metadata_bytes,SUM(attachment_bytes)::bigint AS attachment_bytes,SUM(rows)::bigint AS rows FROM ('+parts.join(' UNION ALL ')+') sizes GROUP BY farm_id').all(...params))totals.set(r.farm_id,r);
  }
  await db.exec('COMMIT');return {state:'ok',measuredAt:stamp(),measuredTables,allocation:'shared',farms:farms.map(f=>{const t=totals.get(f.id);return {id:f.id,code:f.code,name:f.name,records:t?.rows??0,metadataBytes:t?.metadata_bytes??0,attachmentBytes:t?.attachment_bytes??0,contentBytes:(t?.metadata_bytes??0)+(t?.attachment_bytes??0),availableBytes:null};})};
 }catch(error){await db.exec('ROLLBACK');throw error;}});
}

export function createHealthReader(db,monitor){let snapshotCache=null,inflight=null,farmCache=null,farmRun=null;const history=[];
 async function snapshot(){if(snapshotCache&&Date.now()-Date.parse(snapshotCache.measuredAt)<30000)return snapshotCache;if(inflight)return inflight;
  inflight=(async()=>{const [runtime,database]=await Promise.all([monitor.runtimeSnapshot(db.schema),readDatabaseMetrics(db)]);runtime.services.weather||=Boolean(database.serviceConfigured?.weather);runtime.services.maps||=Boolean(database.serviceConfigured?.maps);runtime.services.accountMail||=Boolean(database.mailConfigured?.account);runtime.services.purchaseMail||=Boolean(database.mailConfigured?.purchase);const data={...runtime,database,measuredAt:stamp(),refreshSeconds:30};try{data.limits=await platformValue(db,'health_limits',settingDefaults('health_limits'));data.limitsState='ok';}catch{data.limits=settingDefaults('health_limits');data.limitsState='fallback';}data.jobs=data.jobs.map(j=>({...j,stale:j.lastStartedAt&&j.intervalMs?Date.now()-Date.parse(j.lastStartedAt)>j.intervalMs*data.limits.jobCycles:j.stale}));data.alerts=healthAlerts(data);history.push({at:data.measuredAt,databaseBytes:database.storageBytes,volumeUsedBytes:runtime.volume.usedBytes??null});if(history.length>48)history.shift();data.history=history.map(row=>({...row}));snapshotCache=data;return data;})().finally(()=>{inflight=null;});return inflight;
 }
 async function farms(filters){if(!validFilters(filters))return {error:'invalid_health_filter'};
  try{if(!farmCache||Date.now()-farmCache.at>=60000){farmRun??=collectFarmStorage(db).then(value=>{farmCache={at:Date.now(),value};return value;}).finally(()=>{farmRun=null;});await farmRun;}return presentStorage(farmCache.value,filters);}
  catch{return {state:'unavailable',measuredAt:stamp(),farms:[],total:null,page:1,pageSize:25,lastSuccessAt:farmCache?.value.measuredAt??null};}
 }
 async function allowed(admin){const row=admin&&await db.prepare('SELECT * FROM platform_admin_accounts WHERE id=?').get(admin.id);return row&&row.role===admin.role&&accountActive(row,Date.now());}
 return {snapshot,farms,
  async readAdmin(admin){if(!['owner','manager','support_development'].includes(admin?.role)||!await allowed(admin))return missing;return {...await snapshot(),scope:'platform',farmsAllowed:['owner','manager'].includes(admin.role)};},
  async readAdminFarms(admin,filters){if(!['owner','manager'].includes(admin?.role)||!await allowed(admin))return missing;return farms(filters);},
  async readLocal(){return {...await snapshot(),scope:'local',farmsAllowed:true};},
 };
}
