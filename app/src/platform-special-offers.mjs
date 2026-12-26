import { inTransaction } from './farm-operations.mjs';
import { recordPlatformAudit } from './platform-admin.mjs';
import { commercialAccess,commercialReason,validCommercialId,integerIn,parseObject } from './platform-commercial-catalog.mjs';
const forbidden={error:'not_found'};
import { calculateSpecialOffer } from '../public/special-offer-model.js';
export { calculateSpecialOffer };

export async function readSpecialOffers(db,admin) {return db.withConnection(async()=>{
  if(!commercialAccess(admin))return forbidden;
  const rows=await db.prepare(`SELECT o.*,f.name AS farm_name,a.email AS actor,r.email AS reviewer FROM platform_special_offers o
    JOIN farms f ON f.id=o.farm_id JOIN platform_admin_accounts a ON a.id=o.actor_id
    LEFT JOIN platform_admin_accounts r ON r.id=o.reviewer_id ORDER BY o.created_at DESC LIMIT 200`).all();
  return {offers:rows.map(row=>({id:row.id,number:`Q-${String(row.offer_number).padStart(6,'0')}`,farmId:row.farm_id,farmName:row.farm_name,
    input:parseObject(row.input_json),calculation:parseObject(row.calculation_json),state:Date.parse(row.expires_at)<=Date.now()&&row.state!=='cancelled'?'expired':row.state,
    expiresAt:row.expires_at,reason:row.reason,version:row.version,actor:row.actor,reviewer:row.reviewer,createdAt:row.created_at,reviewedAt:row.reviewed_at}))};
});}

export async function saveSpecialOffer(db,admin,input) {return db.withConnection(async()=>{
  if(!commercialAccess(admin))return forbidden;
  const calculation=calculateSpecialOffer(input.calculationInput);
  if(calculation.error)return calculation;
  if(!validCommercialId(input.id)||!validCommercialId(input.farmId)||!commercialReason(input.reason)||
    !Number.isFinite(Date.parse(input.expiresAt))||Date.parse(input.expiresAt)<=Date.now()||Date.parse(input.expiresAt)>Date.now()+366*86400000)return {error:'invalid_special_offer'};
  return inTransaction(db,async()=>{
    if(!(await db.prepare('SELECT 1 FROM farms WHERE id=?').get(input.farmId)))return forbidden;
    const old=await db.prepare('SELECT * FROM platform_special_offers WHERE id=?').get(input.id);
    if(old&&(old.version!==input.version||old.state!=='draft'))return {error:'admin_request_changed'};
    const stamp=new Date().toISOString();
    if(old)await db.prepare(`UPDATE platform_special_offers SET farm_id=?,input_json=?,calculation_json=?,expires_at=?,reason=?,
      version=version+1,actor_id=?,updated_at=? WHERE id=?`).run(input.farmId,JSON.stringify(input.calculationInput),JSON.stringify(calculation),
      new Date(input.expiresAt).toISOString(),input.reason.trim(),admin.id,stamp,input.id);
    else await db.prepare(`INSERT INTO platform_special_offers(id,farm_id,input_json,calculation_json,state,expires_at,reason,actor_id,created_at,updated_at)
      VALUES(?,?,?,?,'draft',?,?,?,?,?)`).run(input.id,input.farmId,JSON.stringify(input.calculationInput),JSON.stringify(calculation),
      new Date(input.expiresAt).toISOString(),input.reason.trim(),admin.id,stamp,stamp);
    await recordPlatformAudit(db,admin.id,'special_offer_draft','completed',JSON.stringify({farmId:input.farmId,id:input.id,reason:input.reason.trim(),calculation}));
    return {ok:true,id:input.id,calculation};
  });
});}

export async function decideSpecialOffer(db,admin,input) {return db.withConnection(async()=>{
  if(!commercialAccess(admin))return forbidden;
  if(!validCommercialId(input.id)||!integerIn(input.version,1,100000)||!['approved','cancelled'].includes(input.decision)||!commercialReason(input.reason))return {error:'invalid_special_offer'};
  return inTransaction(db,async()=>{
    const offer=await db.prepare('SELECT * FROM platform_special_offers WHERE id=?').get(input.id);if(!offer)return forbidden;
    if(offer.version!==input.version||offer.state==='cancelled'||input.decision==='approved'&&
      (offer.state!=='draft'||Date.parse(offer.expires_at)<=Date.now()))return {error:'admin_request_changed'};
    await db.prepare('UPDATE platform_special_offers SET state=?,version=version+1,reviewer_id=?,reviewed_at=?,updated_at=? WHERE id=?').
      run(input.decision,admin.id,new Date().toISOString(),new Date().toISOString(),offer.id);
    await recordPlatformAudit(db,admin.id,'special_offer_decision','completed',JSON.stringify({farmId:offer.farm_id,id:offer.id,
      decision:input.decision,reason:input.reason.trim(),version:input.version}));
    return {ok:true};
  });
});}
