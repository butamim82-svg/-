import {batchRemainingSql,manureRemainingSql,materialRemainingSql} from './production-stock-operations.mjs';
import {milkBatchNetMl,milkBatchUsedMl} from './milk-production.mjs';

// Fixed SQL adapters; no table/column names come from a request. A candidate is
// an operational-detail bundle, not permission to delete identity/audit/FK rows.
const definition=(table,group,basis,label,extra='',where='TRUE',key='id')=>({table,group,key,query:`SELECT t.${key} AS id,t.farm_id AS "farmId",${['platform_support_cases','task_occurrences'].includes(table)?'NULL': 't.site_id'} AS "siteId",${basis} AS basis,${label} AS label${extra?','+extra:''} FROM ${table} t WHERE t.farm_id=? AND (${where})`});
export const retentionSources={
 daily_task:definition('farm_scheduled_tasks','tasks','COALESCE(t.accepted_at,t.completed_at)','t.title',"t.status<>'completed' AS incomplete", "t.status='completed'"),
 routine_task:definition('farm_routine_tasks','tasks','COALESCE(t.accepted_at,t.completed_at)','t.title',"t.status<>'completed' AS incomplete", "t.status='completed'"),
 weight_task:definition('task_occurrences','tasks',"(SELECT c.accepted_at FROM task_completions c WHERE c.task_occurrence_id=t.id)","'مهمة وزن'",'',"t.status='completed'"),
 animal:definition('animals','animals',`COALESCE(CASE WHEN t.status='dead' THEN (SELECT COALESCE((SELECT c.occurred_on FROM animal_death_corrections c WHERE c.death_id=d.id AND c.occurred_on IS NOT NULL ORDER BY c.record_order DESC LIMIT 1),d.occurred_on) FROM animal_deaths d WHERE d.animal_id=t.id AND d.voided_at IS NULL ORDER BY d.record_order DESC LIMIT 1)
 WHEN t.status='sold' THEN (SELECT MAX(s.recorded_at) FROM production_animal_sale_lines l JOIN production_sales s ON s.id=l.sale_id WHERE l.animal_id=t.id)
 WHEN t.status='archived' THEN (SELECT MAX(c.converted_on) FROM production_animal_inputs i JOIN production_conversions c ON c.id=i.conversion_id WHERE i.animal_id=t.id AND NOT EXISTS(SELECT 1 FROM production_conversion_reversals r WHERE r.conversion_id=c.id)) END,t.retention_exit_at)`,
 't.code',`t.status='active' AS active,EXISTS(SELECT 1 FROM animal_care_events e WHERE e.animal_id=t.id AND e.kind='illness' AND NOT EXISTS(SELECT 1 FROM animal_care_events r WHERE r.parent_event_id=e.id AND r.kind='recovery')) AS incomplete,
 EXISTS(SELECT 1 FROM animal_care_events e JOIN animal_birth_offspring o ON o.birth_id=e.id WHERE o.animal_id IS NOT NULL AND (e.animal_id=t.id OR json_extract(e.details,'$.fatherId')=t.id)) AS lineage`),
 support:definition('platform_support_cases','support','t.closed_at','t.subject',"t.state<>'closed' AS incomplete","t.kind='farm' AND t.state='closed'"),
 purchase:definition('purchase_orders','transactions',"GREATEST(t.created_at,COALESCE((SELECT MAX(r.created_at) FROM purchase_receipts r WHERE r.order_id=t.id),t.created_at))","'PO-'||t.number",`EXISTS(SELECT 1 FROM purchase_order_lines l WHERE l.order_id=t.id AND l.accepted<l.ordered) AS incomplete,
 EXISTS(SELECT 1 FROM purchase_receipts r JOIN purchase_receipt_lines rl ON rl.receipt_id=r.id JOIN feed_batches b ON b.id=rl.feed_batch_id WHERE r.order_id=t.id AND b.remaining_grams>0) AS balance,
 EXISTS(SELECT 1 FROM purchase_receipts r JOIN purchase_receipt_lines rl ON rl.receipt_id=r.id WHERE r.order_id=t.id AND rl.feed_batch_id IS NULL AND (${materialRemainingSql})-COALESCE((SELECT SUM(a.quantity_milli) FROM effective_medication_allocations a WHERE a.receipt_id=rl.receipt_id AND a.line_id=rl.line_id),0)<>0) AS linked`),
 expense:definition('farm_expenses','transactions',"CASE WHEN t.recurrence='once' THEN t.paid_on ELSE COALESCE(t.stopped_on,t.ends_on,t.paid_on) END",'t.description',"t.recurrence<>'once' AND t.stopped_on IS NULL AND (t.ends_on IS NULL OR t.ends_on>?) AS incomplete"),
 sale:definition('production_sales','transactions',"GREATEST(t.recorded_at,COALESCE((SELECT MAX(r.updated_at) FROM farm_sale_returns r WHERE r.sale_id=t.id),t.recorded_at))","'SL-'||t.number",`EXISTS(SELECT 1 FROM farm_sale_returns r WHERE r.sale_id=t.id AND r.state IN('requested','approved','received')) AS incomplete,
 EXISTS(SELECT 1 FROM farm_reservation_events e JOIN farm_sale_reservations r ON r.id=e.reservation_id WHERE r.state='active' AND r.farm_id=t.farm_id AND e.details LIKE '%'||t.id||'%') AS linked`),
 reservation:definition('farm_sale_reservations','transactions','t.updated_at',"'RS-'||t.number","t.state='active' AS incomplete"),
 conversion:definition('production_conversions','transactions',"GREATEST(t.converted_on,COALESCE((SELECT MAX(s.recorded_at) FROM production_sale_lines l JOIN production_sales s ON s.id=l.sale_id WHERE l.conversion_id=t.id),t.converted_on))","'PR-'||t.number",`EXISTS(SELECT 1 FROM production_output_batches b WHERE b.conversion_id=t.id AND (${batchRemainingSql})<>0 AND NOT EXISTS(SELECT 1 FROM production_conversion_reversals r WHERE r.conversion_id=t.id)) AS balance,
 EXISTS(SELECT 1 FROM production_correction_requests r WHERE r.conversion_id=t.id AND r.state='pending') AS incomplete`),
 milking:definition('milkings','transactions','t.milked_on',"'حلبة '||t.milked_on",`(SELECT (${milkBatchNetMl})-(${milkBatchUsedMl}) FROM milkings m WHERE m.id=t.id)<>0 AS balance,
 EXISTS(SELECT 1 FROM production_milk_inputs i JOIN production_conversions c ON c.id=i.conversion_id WHERE i.milking_id=t.id) AS linked`),
 feed_batch:definition('feed_batches','transactions','t.received_on',"'دفعة علف '||COALESCE(t.lot_code,t.id)",'t.remaining_grams<>0 AS balance'),
 feed_event:definition('feed_stock_events','transactions','t.event_on',"'حركة علف '||t.kind",`EXISTS(SELECT 1 FROM feed_stock_allocations a JOIN feed_batches b ON b.id=a.batch_id WHERE a.event_id=t.id AND b.remaining_grams<>0) AS balance`),
 manure:definition('manure_collections','transactions','t.collected_on',"'جمع روث '||t.collected_on",`t.destination='storage' AND (${manureRemainingSql('t')})<>0 AS balance`),
 manure_estimate:definition('manure_cleaning_estimates','transactions','t.estimated_on',"'تقدير روث '||t.pen_name",'','TRUE','task_id'),
};

export async function* sourceFacts(db,source,farmId,now,{expiry=false}={}){
 const d=retentionSources[source],parameters=source==='expense'?[now.toISOString().slice(0,10),farmId]:[farmId],cutoff=new Date(now);let cursor='';
 cutoff.setUTCFullYear(cutoff.getUTCFullYear()-(d.group==='animals'?1:d.group==='transactions'?5:2));
 for(;;){const rows=await db.prepare(`SELECT * FROM (${d.query}) facts WHERE id>? ${expiry?'':"AND (basis IS NULL OR basis<=?)"} ORDER BY id LIMIT 250`).all(...parameters,cursor,...(expiry?[]:[cutoff.toISOString()]));if(!rows.length)break;
  for(const row of rows){cursor=row.id;if(source==='animal'&&row.active&&!expiry)continue;yield row;}
 }
}

export async function exportSource(db,source,id,farmId){
 const d=retentionSources[source];if(!d)return null;
 const record=await db.prepare(`SELECT to_jsonb(t) AS record FROM ${d.table} t WHERE t.${d.key}=? AND t.farm_id=?`).get(id,farmId);if(!record)return null;
 const data={record:record.record};
 if(source==='animal'){
  data.weights=await db.prepare('SELECT id,grams,measured_on,created_at FROM weight_measurements WHERE animal_id=? AND farm_id=? ORDER BY measured_on,id LIMIT 20001').all(id,farmId);
  data.care=await db.prepare('SELECT id,kind,occurred_on,parent_event_id,details FROM animal_care_events WHERE animal_id=? AND farm_id=? ORDER BY occurred_on,id LIMIT 20001').all(id,farmId);
  data.images=await db.prepare('SELECT record_id,record_kind,octet_length(contents) AS bytes FROM animal_record_images WHERE animal_id=? AND farm_id=? ORDER BY record_id LIMIT 20001').all(id,farmId);
 }
 if(source==='support')data.replies=await db.prepare('SELECT id,message,state,replied_at FROM platform_support_replies WHERE case_id=? ORDER BY replied_at,id LIMIT 20001').all(id);
 if(source==='purchase'){data.document=(await db.prepare('SELECT details_json FROM purchase_order_documents WHERE order_id=?').get(id))?.details_json??null;data.lines=await db.prepare('SELECT l.*,m.name,m.unit FROM purchase_order_lines l JOIN purchase_order_material_snapshots m ON m.line_id=l.id WHERE l.order_id=? ORDER BY l.id').all(id);}
 if(Object.values(data).some(value=>Array.isArray(value)&&value.length>20000)||Buffer.byteLength(JSON.stringify(data))>16*1048576)return {error:'export_too_large'};return data;
}
