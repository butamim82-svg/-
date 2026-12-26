import { randomUUID } from 'node:crypto';
import { inTransaction } from './farm-operations.mjs';
import { recordPlatformAudit } from './platform-admin.mjs';

export const commercialAccess = (admin) => ['owner','manager'].includes(admin?.role);
export const validCommercialId = (v) => typeof v==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
import { validFils,integerIn } from '../public/special-offer-model.js';
export { validFils,integerIn };
export const commercialReason = (v) => typeof v==='string' && v.trim().length>=4 && v.trim().length<=500;
export const stampAfter = (previous) => new Date(Math.max(Date.now(),Date.parse(previous||0)+1)).toISOString();
export const parseObject = (v,fallback={}) => {try{return JSON.parse(v)??fallback;}catch{return fallback;}};
const noAccess = {error:'not_found'};
const planKeys=['start','farm','growth','business'];
const addonKeys=['sales','sites','outlets','users'];

export async function publishedCatalog(db) {
  const setting=await db.prepare("SELECT value_json,updated_at FROM platform_settings WHERE key='subscription_catalog'").get();
  const value=parseObject(setting?.value_json);
  if(value.currency!=='AED'||!Array.isArray(value.planCodes)||!value.addons) return {error:'catalog_unavailable'};
  const offers=value.offers??value.planCodes.map((code,i)=>({key:planKeys[i]??`plan-${i}`,code,active:true}));
  const plans=[];
  for(const offer of offers) {
    const plan=await db.prepare(`SELECT code,name_ar AS name,head_limit AS heads,user_limit AS users,
      site_limit AS sites,annual_price_fils AS annualFils,includes_sales AS includesSales,effective_from AS effectiveFrom FROM plan_versions WHERE code=?`).get(offer.code);
    if(!plan) return {error:'catalog_unavailable'};
    plans.push({...plan,includesSales:Boolean(plan.includesSales),key:offer.key,active:offer.active!==false});
  }
  return {currency:'AED',version:setting.updated_at,plans,addons:value.addons,value};
}

export async function readCommercialCatalog(db,admin) {return db.withConnection(async()=>{
  if(!commercialAccess(admin))return noAccess;
  const result=await publishedCatalog(db);if(result.error)return result;
  const {value,...data}=result;
  return data;
});}

export async function publishCommercialCatalog(db,admin,input) {return db.withConnection(async()=>{
  if(!commercialAccess(admin))return noAccess;
  if(!commercialReason(input.reason)||typeof input.previous!=='string'||!['plan','addons'].includes(input.kind))return {error:'invalid_catalog'};
  return inTransaction(db,async()=>{
    const current=await publishedCatalog(db);if(current.error)return current;
    if(current.version!==input.previous)return {error:'admin_request_changed'};
    const next=structuredClone(current.value);
    next.offers=current.plans.map(p=>({key:p.key,code:p.code,active:p.active}));
    if(input.kind==='plan'){
      const offer=next.offers.find(p=>p.key===input.key),v=input.plan;
      if(!offer||!v||typeof v.name!=='string'||v.name.trim().length<2||v.name.trim().length>80||
        !integerIn(v.heads,1,1_000_000)||!integerIn(v.users,1,10000)||!integerIn(v.sites,1,1000)||
        !validFils(v.annualFils)||typeof v.active!=='boolean'||(v.includesSales!==undefined&&typeof v.includesSales!=='boolean'))return {error:'invalid_catalog'};
      // Every publication creates an immutable version; running farms keep their original code.
      const code=`${offer.key}-${randomUUID()}`;
      const includesSales=v.includesSales===undefined?Boolean(current.plans.find(p=>p.key===input.key)?.includesSales):v.includesSales;
      await db.prepare(`INSERT INTO plan_versions(code,name_ar,head_limit,user_limit,site_limit,annual_price_fils,includes_sales,effective_from)
        VALUES(?,?,?,?,?,?,?,?)`).run(code,v.name.trim(),v.heads,v.users,v.sites,v.annualFils,Number(includesSales),new Date(Date.now()+4*3600000).toISOString().slice(0,10));
      offer.code=code;offer.active=v.active;
    } else {
      if(!input.addons||Object.keys(input.addons).length!==4)return {error:'invalid_catalog'};
      for(const key of addonKeys){const v=input.addons[key];
        if(!v||typeof v.title!=='string'||v.title.trim().length<2||v.title.trim().length>100||!validFils(v.annualFils)||
          !integerIn(v.units,1,100))return {error:'invalid_catalog'};
      }
      next.addons=Object.fromEntries(addonKeys.map(key=>[key,{...input.addons[key],title:input.addons[key].title.trim()}]));
    }
    next.planCodes=next.offers.filter(p=>p.active).map(p=>p.code);
    if(!next.planCodes.length)return {error:'last_plan_required'};
    const stamp=stampAfter(current.version),json=JSON.stringify(next);
    await db.prepare("UPDATE platform_settings SET value_json=?,updated_at=? WHERE key='subscription_catalog'").run(json,stamp);
    await db.prepare('INSERT INTO platform_catalog_history VALUES(?,?,?,?,?,?)').run(stamp,admin.id,input.reason.trim(),JSON.stringify(current.value),json,stamp);
    await recordPlatformAudit(db,admin.id,'catalog_publish','completed',JSON.stringify({revision:stamp,kind:input.kind,key:input.key??null}));
    return {ok:true,version:stamp};
  });
});}

export async function commercialHistory(db,admin) {return db.withConnection(async()=>{
  if(!commercialAccess(admin))return noAccess;
  const rows=await db.prepare(`SELECT h.revision,h.reason,h.before_json AS beforeJson,h.after_json AS afterJson,
    h.created_at AS createdAt,a.email AS actor FROM platform_catalog_history h LEFT JOIN platform_admin_accounts a ON a.id=h.actor_id
    ORDER BY h.created_at DESC LIMIT 100`).all();
  const entries=rows.map(({beforeJson,afterJson,...r})=>({...r,before:parseObject(beforeJson,null),after:parseObject(afterJson)}));
  const codes=[...new Set(entries.flatMap(h=>[h.before,h.after].filter(Boolean).flatMap(s=>s.offers?.map(o=>o.code)??s.planCodes??[])))];
  const versions=(codes.length?await db.prepare(`SELECT code,name_ar AS name,head_limit AS heads,user_limit AS users,site_limit AS sites,
    annual_price_fils AS annualFils,includes_sales AS includesSales FROM plan_versions WHERE code IN (${codes.map(()=>'?').join(',')})`).all(...codes):[]).map(v=>({...v,includesSales:Boolean(v.includesSales)}));
  for(const entry of entries)for(const snapshot of [entry.before,entry.after])if(snapshot){const keys=snapshot.offers?.map(o=>o.code)??snapshot.planCodes??[];
    snapshot.planDetails=keys.map(code=>versions.find(p=>p.code===code)).filter(Boolean);}
  return {history:entries};
});}

export async function readDiscountCodes(db,admin) {return db.withConnection(async()=>{
  if(!commercialAccess(admin))return noAccess;
  const rows=await db.prepare(`SELECT d.*,f.name AS farm_name,(SELECT COUNT(*) FROM platform_discount_redemptions r WHERE r.discount_id=d.id) AS uses
    FROM platform_discount_codes d LEFT JOIN farms f ON f.id=d.farm_id ORDER BY d.created_at DESC LIMIT 300`).all();
  return {discounts:rows.map(r=>({id:r.id,code:r.code,farmId:r.farm_id,farmName:r.farm_name,kind:r.kind,value:r.value,
    plans:parseObject(r.eligible_plan_keys,[]),allowRenewal:Boolean(r.allow_renewal),allowSpecial:Boolean(r.allow_special),
    startsAt:r.starts_at,endsAt:r.ends_at,active:Boolean(r.active),version:r.version,uses:r.uses}))};
});}

export async function saveDiscountCode(db,admin,input) {return db.withConnection(async()=>{
  if(!commercialAccess(admin))return noAccess;
  const code=typeof input.code==='string'?input.code.trim().toUpperCase():'';
  const starts=Date.parse(input.startsAt),ends=Date.parse(input.endsAt);
  if(!validCommercialId(input.id)||!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code)||!['percent','fixed'].includes(input.kind)||
    !integerIn(input.value,1,input.kind==='percent'?1000:100_000_000)||!Array.isArray(input.plans)||
    !input.plans.length||new Set(input.plans).size!==input.plans.length||input.plans.some(k=>!planKeys.includes(k))||
    typeof input.active!=='boolean'||typeof input.allowRenewal!=='boolean'||typeof input.allowSpecial!=='boolean'||
    !Number.isFinite(starts)||!Number.isFinite(ends)||starts>=ends||!commercialReason(input.reason)||
    input.farmId!=null&&!validCommercialId(input.farmId))return {error:'invalid_discount'};
  return inTransaction(db,async()=>{
    const old=await db.prepare('SELECT * FROM platform_discount_codes WHERE id=?').get(input.id);
    if(old&&old.version!==input.version)return {error:'admin_request_changed'};
    if(input.farmId&&!(await db.prepare('SELECT 1 FROM farms WHERE id=?').get(input.farmId)))return noAccess;
    const duplicate=await db.prepare('SELECT id FROM platform_discount_codes WHERE code=? AND id<>?').get(code,input.id);
    if(duplicate)return {error:'discount_code_exists'};
    const stamp=new Date().toISOString();
    const values=[code,input.farmId??null,input.kind,input.value,'AED',JSON.stringify(input.plans),Number(input.allowRenewal),
      Number(input.allowSpecial),new Date(starts).toISOString(),new Date(ends).toISOString(),Number(input.active)];
    if(old)await db.prepare(`UPDATE platform_discount_codes SET code=?,farm_id=?,kind=?,value=?,currency=?,eligible_plan_keys=?,allow_renewal=?,
      allow_special=?,starts_at=?,ends_at=?,active=?,version=version+1,actor_id=?,updated_at=? WHERE id=?`).run(...values,admin.id,stamp,input.id);
    else await db.prepare(`INSERT INTO platform_discount_codes(id,code,farm_id,kind,value,currency,eligible_plan_keys,allow_renewal,allow_special,
      starts_at,ends_at,active,actor_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(input.id,...values,admin.id,stamp,stamp);
    await recordPlatformAudit(db,admin.id,'discount_change','completed',JSON.stringify({id:input.id,reason:input.reason.trim(),before:old??null,after:{...input,code}}));
    return {ok:true};
  });
});}

export async function evaluateSubscriptionDiscount(db,{code,farmId,planKey,netFils,renewal=false,special=false,alreadyDiscounted=false},now=Date.now()) {
  if(!code)return {discountFils:0};
  if(alreadyDiscounted)return {error:'discount_stacking'};
  const row=await db.prepare('SELECT * FROM platform_discount_codes WHERE code=?').get(String(code).trim().toUpperCase());
  if(!row||!row.active||Date.parse(row.starts_at)>now||Date.parse(row.ends_at)<=now||row.farm_id&&row.farm_id!==farmId||
    !parseObject(row.eligible_plan_keys,[]).includes(planKey)||renewal&&!row.allow_renewal||special&&!row.allow_special)return {error:'discount_ineligible'};
  if(await db.prepare('SELECT 1 FROM platform_discount_redemptions WHERE discount_id=? AND farm_id=?').get(row.id,farmId))return {error:'discount_used'};
  const discountFils=row.kind==='percent'?Math.floor(netFils*row.value/10000):row.value;
  if(!validFils(netFils)||discountFils>Math.floor(netFils/10))return {error:'discount_limit'};
  // Checking/quoting never consumes a code. Redemption requires a confirmed payment row.
  return {discountFils,discountId:row.id};
}
