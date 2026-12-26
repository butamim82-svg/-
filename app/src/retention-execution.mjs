import {randomUUID} from 'node:crypto';
import {inTransaction} from './farm-operations.mjs';
import {evaluateFarmRetention} from './farm-retention.mjs';
import {retentionPolicy} from '../public/retention-policy.js';
import {retentionSources} from './retention-sources.mjs';
import {retentionGraph,descendants,protectAncestors} from './retention-record-graph.mjs';
import {retentionDigest} from './retention-runtime-policy.mjs';
const scheduledCapabilities=new WeakSet();

// Deliberate closed allowlist. Adding a table requires classifying its retention
// before the worker can certify an expired farm as cleared.
const operational=new Set(`animal_bcs animal_birth_offspring animal_care_events animal_death_cancelled_tasks animal_death_corrections animal_deaths animal_group_history animal_medication_adjustments animal_medication_allocations animal_profile_revisions animal_record_images arrival_quarantine_reviews arrival_quarantines bcs_standard_revisions cleaning_occurrences cleaning_programs farm_care_standard_revisions farm_cleaning_cursors farm_cleaning_standard_revisions farm_expenses farm_heat_limits farm_invitations farm_quarantine_settings farm_reservation_events farm_reservation_lines farm_routine_cursors farm_routine_revisions farm_routine_tasks farm_sale_customers farm_sale_outlets farm_sale_reservations farm_sale_return_events farm_sale_return_lines farm_sale_returns farm_scheduled_tasks farm_species farm_stage_reviews farm_stage_standard_revisions farm_task_commands farm_task_device_keys farm_weather_attempts farm_weather_readings feed_batch_values feed_batches feed_items feed_ration_components feed_ration_times feed_rations feed_refusals feed_stock_allocations feed_stock_events feed_summer_schedules feed_tmr_recipes fresh_milk_prices invitation_sites live_animal_sale_readiness manure_cleaning_estimates manure_collection_pens manure_collections manure_standard_revisions manure_stock_movements mating_program_animals mating_program_decisions mating_program_sire_withdrawals mating_programs milking_animals milkings opening_herd_imports pen_audits pen_equipment pens production_animal_inputs production_animal_sale_lines production_conversion_reversals production_conversions production_correction_requests production_material_inputs production_milk_inputs production_output_batches production_output_corrections production_price_revisions production_product_movements production_products production_sale_lines production_sales purchase_materials purchase_order_delivery_attempts purchase_order_documents purchase_order_lines purchase_order_material_snapshots purchase_orders purchase_receipt_lines purchase_receipts qr_references suppliers supplier_content_preferences sync_operations task_completions task_occurrences task_series vaccination_appointments veterinary_visit_requests weight_measurements platform_support_replies`.split(' '));
const retained=new Set(`farms sites animals farm_memberships member_sites policy_acceptances audit_events subscriptions pilot_subscription_grants subscription_checkout_intents subscription_payment_confirmations subscription_reactivations subscription_renewal_notices farm_expiry_notices retention_candidates retention_holds retention_scan_status retention_execution_runs platform_billing_payments platform_billing_documents platform_refund_cases platform_free_periods platform_discount_redemptions platform_special_offers platform_subscription_changes platform_discount_codes platform_status_requests platform_support_cases platform_support_events platform_support_grants platform_support_sessions`.split(' '));
// Approved requests contain the submitted farm details. Clear that copy with
// the farm's operational data; pending requests have no farm and are untouched.
operational.add('pilot_registration_requests');
operational.add('farm_sacrifice_age_revisions');
function rootFor(graph,source,id){const d=retentionSources[source];return graph.lookup(d.table,d.key,id);}
export function deletionMode(db,options={}){
 if(options.mode==='isolated'&&process.env.ALHADEERA_TEST_DATABASE_URL&&/^test_[a-f0-9]{32}$/.test(db.schema))return 'isolated';
 const permit=options.authorization;
 if(options.mode==='scheduled'&&permit&&scheduledCapabilities.has(permit)&&permit.db===db&&permit.schema===db.schema&&permit.policyDigest===retentionDigest)return 'scheduled';
 return 'disabled';
}
// Only the startup-bound scheduler receives this closure; request payloads never
// supply execution authority, and changing the schema or policy invalidates it.
export function createScheduledRetentionExecutor(db,settings){
 if(settings?.mode!=='scheduled'||settings.schema!==db.schema||settings.policyDigest!==retentionDigest)throw Error('Invalid scheduled retention binding');
 const authorization=Object.freeze({db,schema:db.schema,policyDigest:retentionDigest});scheduledCapabilities.add(authorization);
 return (farmId,now=new Date())=>executeFarmRetention(db,farmId,{mode:'scheduled',authorization,now});
}
export async function executeFarmRetention(db,farmId,{mode='disabled',authorization,now=new Date(),beforeCommit}={}){
 const executionMode=deletionMode(db,{mode,authorization});
 if(executionMode==='disabled')return {state:'disabled',deletedRows:0};
 return db.withConnection(()=>inTransaction(db,async()=>{
  const farm=await db.prepare('SELECT * FROM farms WHERE id=? FOR UPDATE').get(farmId);if(!farm)return {error:'not_found'};
  const scan=await evaluateFarmRetention(db,farmId,now);if(scan.state!=='ok')return {state:scan.state,deletedRows:0};
  const sub=await db.prepare('SELECT * FROM subscriptions WHERE farm_id=? ORDER BY created_at DESC,record_order DESC LIMIT 1 FOR UPDATE').get(farmId);
  const expiry=sub&&Date.parse(sub.ends_at)+retentionPolicy.rules.expiryReadDays*86400000<=now.getTime(),firstExpiry=expiry&&!farm.operational_data_deleted_at;
  const candidates=await db.prepare('SELECT * FROM retention_candidates WHERE farm_id=? FOR UPDATE').all(farmId),eligible=candidates.filter(c=>c.status==='eligible'&&c.scheduled_due_at<=now.toISOString());
  if(!eligible.length&&!firstExpiry)return {state:'nothing_due',deletedRows:0};
  const graph=await retentionGraph(db,farmId);
  for(const [name]of graph.byTable)if(!operational.has(name)&&!retained.has(name))throw Error('retention_unclassified_table:'+name);
  const eligibleRoots=eligible.map(c=>rootFor(graph,c.source,c.source_id)).filter(Boolean),eligibleSet=new Set(eligible),rootSet=new Set(eligibleRoots);
  let targets=firstExpiry?new Set(graph.rows.filter(r=>operational.has(r.table))):descendants(eligibleRoots);
  const protectedRoots=candidates.filter(c=>!eligibleSet.has(c)).map(c=>rootFor(graph,c.source,c.source_id)).filter(Boolean);
  // Any source not due (or missing a reliable clock) remains protected. For an
  // expired farm this also preserves every held transaction with its evidence.
  for(const d of Object.values(retentionSources))for(const r of graph.byTable.get(d.table)??[]){if(!rootSet.has(r))protectedRoots.push(r);}
  const protectedRows=descendants(protectedRoots);
  for(const r of graph.rows){
   if(retained.has(r.table)&&r.table!=='platform_support_cases')protectedRows.add(r);
   // Birth records and their parent chain constitute lineage evidence.
   if(r.table==='animal_birth_offspring')protectedRows.add(r);
  }
  let protectedAll=protectAncestors(protectedRows);
  for(const image of graph.byTable.get('animal_record_images')??[])if(image.parents.some(p=>p.table!=='animals'&&protectedAll.has(p)))protectedRows.add(image);
  protectedAll=protectAncestors(protectedRows);
  // Preserve complete financial bundles when another retained record needs any
  // part of their proof; never strip lines from an otherwise retained invoice.
  const financialBundles=eligible.filter(c=>c.group_code==='transactions').map(c=>rootFor(graph,c.source,c.source_id)).filter(Boolean).map(root=>descendants([root]));
  for(let pass=0;pass<graph.rows.length;pass++){let changed=false;for(const bundle of financialBundles)if([...bundle].some(r=>protectedAll.has(r)))for(const r of bundle)if(!protectedRows.has(r)){protectedRows.add(r);changed=true;}if(!changed)break;protectedAll=protectAncestors(protectedRows);}
  const removing=new Set([...targets].filter(r=>!protectedAll.has(r)&&operational.has(r.table))),deleted={};
  await db.exec('SET CONSTRAINTS ALL DEFERRED');
  const visited=new Set(),ordered=[];function visit(r){if(visited.has(r))return;visited.add(r);for(const c of r.children)if(removing.has(c))visit(c);ordered.push(r);}for(const r of removing)visit(r);
  for(const r of ordered)deleted[r.table]=(deleted[r.table]??0)+await graph.remove(r);
  for(const c of eligible){const root=rootFor(graph,c.source,c.source_id);if(!root)continue;
   const details=[...descendants([root])].filter(r=>r!==root&&operational.has(r.table));
   const blocked=!['animal','support'].includes(c.source)&&(details.some(r=>protectedAll.has(r))||(c.group_code==='transactions'&&protectedAll.has(root)));
   if(!blocked){if(c.source==='support')await db.prepare("UPDATE platform_support_cases SET subject='سجل دعم منتهي الاحتفاظ',description='' WHERE id=? AND farm_id=?").run(c.source_id,farmId);
    await db.prepare("UPDATE retention_candidates SET purged_at=?,status='withdrawn',reasons_json='[\"purged\"]' WHERE id=?").run(now.toISOString(),c.id);
   }
   if(c.source==='animal'&&c.basis_at)await db.prepare('UPDATE animals SET retention_exit_at=? WHERE id=? AND farm_id=?').run(c.basis_at,c.source_id,farmId);
  }
  if(firstExpiry){
   await db.prepare("UPDATE farm_memberships SET status='disabled',disabled_reason='subscription_data_deleted',disabled_at=? WHERE farm_id=? AND role<>'owner' AND status<>'disabled'").run(now.toISOString(),farmId);
   await db.prepare('UPDATE farms SET operational_data_deleted_at=? WHERE id=? AND operational_data_deleted_at IS NULL').run(now.toISOString(),farmId);
  }
  // This hook is available only behind the isolated-schema guard, for proving
  // rollback under a failure at the last instruction of the transaction.
  if(executionMode==='isolated'&&beforeCommit)await beforeCommit();
  const total=Object.values(deleted).reduce((a,b)=>a+b,0),at=now.toISOString(),run=randomUUID();
  if(!total&&!firstExpiry)return {state:'nothing_due',deletedRows:0};
  await db.prepare('INSERT INTO retention_execution_runs VALUES(?,?,?,?,?,?,?,?,?,?)').run(run,farmId,expiry?'expiry':'periodic',sub.id,sub.ends_at,retentionPolicy.version,'completed',JSON.stringify(deleted),protectedAll.size,at);
  return {state:'completed',runId:run,cause:expiry?'expiry':'periodic',deletedRows:total,deleted,retainedRows:protectedAll.size,dataDeletedAt:firstExpiry?at:farm.operational_data_deleted_at};
 }));
}
