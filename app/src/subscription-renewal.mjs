import {createHash,randomUUID} from 'node:crypto';
import {operationMember,inTransaction} from './farm-operations.mjs';
import {publishedCatalog,parseObject} from './platform-commercial-catalog.mjs';

const day=86400000;
const keys=['start','farm','growth','business'];
const planFields=`p.code,p.name_ar AS name,p.head_limit AS heads,p.user_limit AS users,p.site_limit AS sites,p.annual_price_fils AS annualFils,p.includes_sales AS includesSales`;
const findKey=(snapshot,code)=>snapshot.offers?.find(p=>p.code===code)?.key ?? keys[snapshot.planCodes?.indexOf(code)] ?? null;
async function offerKey(db,catalog,code){
  const direct=catalog.plans.find(p=>p.code===code);if(direct)return direct.key;
  const pattern='%'+code.replace(/[\\%_]/g,c=>'\\'+c)+'%';
  const history=await db.prepare(`SELECT before_json,after_json FROM platform_catalog_history
    WHERE after_json LIKE ? ESCAPE '\\' OR before_json LIKE ? ESCAPE '\\' ORDER BY created_at DESC`).all(pattern,pattern);
  for(const row of history)for(const raw of [row.after_json,row.before_json]){const key=findKey(parseObject(raw),code);if(key)return key;}
  return null;
}

async function currentNotice(db,farmId,now){
  const current=await db.prepare(`SELECT s.id AS subscriptionId,s.ends_at AS endsAt,s.status,${planFields}
    FROM subscriptions s JOIN plan_versions p ON p.code=s.plan_code WHERE s.farm_id=?
    ORDER BY s.created_at DESC,s.record_order DESC LIMIT 1`).get(farmId);
  const remaining=Date.parse(current?.endsAt)-now.getTime();
  if(!current||!['active','trial'].includes(current.status)||remaining<=0||remaining>30*day)return null;
  const catalog=await publishedCatalog(db);if(catalog.error)return {error:catalog.error};
  const scheduled=await db.prepare(`SELECT plan_code FROM platform_subscription_changes WHERE subscription_id=? AND state='scheduled'`).get(current.subscriptionId);
  const key=await offerKey(db,catalog,scheduled?.plan_code??current.code);
  const next=catalog.plans.find(p=>p.key===key&&p.active)??null;
  const before={code:current.code,name:current.name,annualFils:current.annualFils,heads:current.heads,users:current.users,sites:current.sites,includesSales:Boolean(current.includesSales)};
  const after=next?Object.fromEntries(Object.keys(before).map(k=>[k,k==='includesSales'?Boolean(next[k]):next[k]])):null;
  const changes=after?['annualFils','heads','users','sites','includesSales','name'].filter(k=>before[k]!==after[k]):['unavailable'];
  if(!changes.length)return null;
  const payload={currency:'AED',renewalAt:current.endsAt,before,after,changes,catalogVersion:catalog.version,scheduled:Boolean(scheduled),
    priceScope:'base_plan_before_tax_and_addons',channel:'in_app'};
  const signature=createHash('sha256').update(JSON.stringify({before,after,renewalAt:payload.renewalAt,scheduled:payload.scheduled})).digest('hex');
  const stage=remaining<=7*day?7:30;
  await db.prepare(`INSERT INTO subscription_renewal_notices(id,farm_id,subscription_id,ends_at,stage,signature,payload_json,created_at)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(subscription_id,ends_at,stage,signature) DO NOTHING`).run(randomUUID(),farmId,current.subscriptionId,current.endsAt,stage,signature,JSON.stringify(payload),now.toISOString());
  const saved=await db.prepare(`SELECT id,payload_json,created_at AS createdAt FROM subscription_renewal_notices
    WHERE subscription_id=? AND ends_at=? AND stage=? AND signature=?`).get(current.subscriptionId,current.endsAt,stage,signature);
  const notice={...JSON.parse(saved.payload_json),id:saved.id,createdAt:saved.createdAt,reminderDays:stage};
  const usage=await db.prepare(`SELECT (SELECT COUNT(*) FROM animals WHERE farm_id=? AND status='active') AS heads,
    (SELECT COUNT(*) FROM farm_memberships WHERE farm_id=? AND status='active')+
    (SELECT COUNT(*) FROM farm_invitations WHERE farm_id=? AND status='pending' AND expires_at>?) AS users,
    (SELECT COUNT(*) FROM sites WHERE farm_id=?) AS sites`).get(farmId,farmId,farmId,now.toISOString(),farmId);
  // Existing add-ons retain their quantities; published pack sizes apply only to the prospective renewal.
  const subscription=await db.prepare('SELECT addon_snapshot FROM subscriptions WHERE id=?').get(current.subscriptionId);
  const addons=parseObject(subscription.addon_snapshot);
  const extra=(field)=>Number.isSafeInteger(addons[field]?.quantity)?addons[field].quantity*catalog.addons[field].units:0;
  notice.exceeds=after?['heads','users','sites'].filter(k=>usage[k]>after[k]+(k==='heads'?0:extra(k))):[];
  return notice;
}

export async function readRenewalNotice(db,userId,farmId,now=new Date()){return db.withConnection(async()=>{
  if(!await operationMember(db,userId,farmId,['owner']))return {error:'not_found'};
  const read=async()=>({notice:await currentNotice(db,farmId,now)});
  // Callers settling a payment or saving a choice already hold the farm lock.
  // Starting/committing a second transaction would release that lock early.
  return db.transactionActive()?read():inTransaction(db,read);
});}

export async function syncRenewalNotices(db,now=new Date()){
  let cursor='';let created=0;
  for(;;){const rows=await db.prepare(`SELECT DISTINCT farm_id FROM subscriptions WHERE farm_id>? AND status IN ('active','trial')
    AND ends_at>? AND ends_at<=? ORDER BY farm_id LIMIT 200`).all(cursor,now.toISOString(),new Date(now.getTime()+30*day).toISOString());
    if(!rows.length)break;
    for(const row of rows){await db.withConnection(()=>inTransaction(db,async()=>{const notice=await currentNotice(db,row.farm_id,now);if(notice?.error)throw new Error(notice.error);if(notice)created++;return {ok:true};}));cursor=row.farm_id;}
  }
  return {checkedWithNotice:created};
}
