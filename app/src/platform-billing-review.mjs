import {platformScope,scopedFarm} from './platform-scope.mjs';
import {recordPlatformAudit} from './platform-admin.mjs';
import {inTransaction} from './farm-operations.mjs';
import {operationalContent} from './content-runtime.mjs';
const missing={error:'not_found'},invalid={error:'invalid_billing_review'},conflict={error:'admin_request_changed'};
// Only confirmed ledger entries with an invoice number may issue a document.
// The first issuance freezes both the amounts and the selected template version.
export async function readSubscriptionInvoice(db,admin,paymentId,language='ar'){return db.withConnection(()=>inTransaction(db,async()=>{
 const scope=await platformScope(db,admin);if(!scope||typeof paymentId!=='string'||!['ar','en'].includes(language))return missing;
 const p=await db.prepare(`SELECT p.*,f.name AS farm_name,u.display_name AS customer_name FROM platform_billing_payments p JOIN farms f ON f.id=p.farm_id JOIN users u ON u.id=f.owner_user_id WHERE p.id=? AND p.invoice_number IS NOT NULL`).get(paymentId);
 if(!p?.invoice_number||!await scopedFarm(db,scope,p.farm_id))return missing;
 await db.prepare('SELECT pg_advisory_xact_lock(hashtext(?))').get('subscription-invoice:'+paymentId);
 const old=await db.prepare('SELECT document_json FROM platform_billing_documents WHERE payment_id=?').get(paymentId);
 if(old)return JSON.parse(old.document_json);
 const values={farmName:p.farm_name,customerName:p.customer_name,invoiceNumber:p.invoice_number,date:p.confirmed_at.slice(0,10),currency:p.currency,subtotal:(p.net_paid_fils/100).toFixed(2),taxAmount:(p.tax_fils/100).toFixed(2),total:((p.net_paid_fils+p.tax_fils)/100).toFixed(2),paidFrom:p.paid_from,paidUntil:p.paid_until,provider:p.provider,reference:p.provider_reference};
 const result={paymentId,language,values,template:await operationalContent(db,'invoice_subscription',language,values),issuedAt:new Date().toISOString()};
 await db.prepare('INSERT INTO platform_billing_documents(payment_id,farm_id,language,document_json,created_at) VALUES(?,?,?,?,?)').run(paymentId,p.farm_id,language,JSON.stringify(result),result.issuedAt);
 await recordPlatformAudit(db,admin.id,'subscription_invoice_issue','completed',paymentId);return result;
}));}
export async function readBillingReview(db,admin){const scope=await platformScope(db,admin);if(!scope)return missing;
 const payments=await db.prepare(`SELECT p.id,p.provider,p.provider_reference AS reference,p.invoice_number AS invoice,p.net_paid_fils AS net,p.tax_fils AS tax,p.refunded_net_fils AS refunded,p.confirmed_at AS at,f.name AS farm FROM platform_billing_payments p JOIN farms f ON f.id=p.farm_id WHERE (? IS NULL OR f.country_code=?) ORDER BY p.confirmed_at DESC LIMIT 200`).all(scope.country,scope.country);
 const refunds=await db.prepare(`SELECT r.id,r.payment_id AS paymentId,r.amount_fils AS fils,r.reason_type AS type,r.details,r.state,r.version,r.created_at AS at,r.decision_note AS note,p.invoice_number AS invoice,f.name AS farm FROM platform_refund_cases r JOIN platform_billing_payments p ON p.id=r.payment_id JOIN farms f ON f.id=p.farm_id WHERE (? IS NULL OR f.country_code=?) ORDER BY r.created_at DESC LIMIT 200`).all(scope.country,scope.country);
 const summary=await db.prepare("SELECT COUNT(*) AS count,COALESCE(SUM(p.net_paid_fils),0) AS net,COALESCE(SUM(p.tax_fils),0) AS tax,COALESCE(SUM(p.refunded_net_fils),0) AS refunded FROM platform_billing_payments p JOIN farms f ON f.id=p.farm_id WHERE (? IS NULL OR f.country_code=?)").get(scope.country,scope.country);return {payments,refunds,summary,currency:'AED',executionAvailable:false};
}
export async function saveBillingReview(db,admin,input){return db.withConnection(()=>inTransaction(db,async()=>{
 const scope=await platformScope(db,admin);if(!scope)return missing;if(typeof input.id!=='string'||!/^[a-f0-9-]{36}$/i.test(input.id))return invalid;
 const old=await db.prepare('SELECT * FROM platform_refund_cases WHERE id=?').get(input.id),note=input.note??'';
 if(old){const payment=await db.prepare('SELECT farm_id FROM platform_billing_payments WHERE id=?').get(old.payment_id);if(!payment||!await scopedFarm(db,scope,payment.farm_id))return missing;if(old.version!==input.version||old.state!=='review'||!['approved','rejected'].includes(input.decision)||typeof note!=='string'||note.trim().length<4||note.length>1000)return conflict;
  const currentPayment=await db.prepare('SELECT net_paid_fils,refunded_net_fils FROM platform_billing_payments WHERE id=?').get(old.payment_id);if(input.decision==='approved'&&old.amount_fils>currentPayment.net_paid_fils-currentPayment.refunded_net_fils)return conflict;
  await db.prepare('UPDATE platform_refund_cases SET state=?,version=version+1,reviewer_id=?,decided_at=?,decision_note=? WHERE id=?').run(input.decision,admin.id,new Date().toISOString(),note.trim(),input.id);await recordPlatformAudit(db,admin.id,'subscription_refund_decision','completed',JSON.stringify({id:input.id,decision:input.decision}));return {ok:true,executionAvailable:false};}
 const p=await db.prepare('SELECT * FROM platform_billing_payments WHERE id=?').get(input.paymentId);if(!p||!await scopedFarm(db,scope,p.farm_id))return missing;
 if(!['financial_error','service_unavailable'].includes(input.type)||!Number.isSafeInteger(input.fils)||input.fils<1||input.fils>p.net_paid_fils-p.refunded_net_fils||typeof input.details!=='string'||input.details.trim().length<4||input.details.length>2000)return invalid;
 if(await db.prepare("SELECT 1 FROM platform_refund_cases WHERE payment_id=? AND state IN('review','approved')").get(p.id))return conflict;
 await db.prepare(`INSERT INTO platform_refund_cases(id,payment_id,amount_fils,reason_type,details,state,maker_id,created_at) VALUES(?,?,?,?,?,'review',?,?)`).run(input.id,p.id,input.fils,input.type,input.details.trim(),admin.id,new Date().toISOString());await recordPlatformAudit(db,admin.id,'subscription_refund_review','completed',input.id);return {ok:true,executionAvailable:false};
}));}
