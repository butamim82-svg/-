import {contentTypes} from './platform-control-model.js';

const page=(variables=[])=>({kind:'page',variables,required:[],integration:'ready'});
const mail=(category,variables,required,condition='')=>({kind:'mail',category,variables,required,integration:'ready',condition});
const document=(variables,required)=>({kind:'document',variables,required,integration:'ready'});
export const landingFields={heroEyebrow:'عبارة بداية الصفحة',heroTitle:'العنوان الرئيسي — السطر الأول',heroAccent:'العنوان الرئيسي — السطر الثاني',heroDescription:'وصف المنصة',trialAction:'نص بدء التجربة',productionTitle:'عنوان الإنتاج — السطر الأول',productionAccent:'عنوان الإنتاج — السطر الثاني',productionDescription:'وصف الإنتاج',salesTitle:'عنوان المبيعات — السطر الأول',salesAccent:'عنوان المبيعات — السطر الثاني',salesDescription:'وصف المبيعات',startTitle:'عنوان خطوات البداية',pricingTitle:'عنوان الباقات',faqTitle:'عنوان الأسئلة الشائعة',closingTitle:'عنوان نهاية الصفحة'};
const definitions={
  about:page(['operatorLegalName','operatorCountry']),
  faq:page(),
  contact:page(['operatorSupportEmail','operatorContactPhone','contactUrl','supportHours','supportTimezone']),
  privacy:page(['policyVersion','effectiveDate','operatorLegalName','operatorCountry','operatorRegisteredAddress','privacyContactEmail','paymentDataHandlingSummary','voiceProcessingSummary','processingLegalBasesSummary','controllerProcessorDetails','serviceProvidersSummary','processingLocations','crossBorderTransferSummary','optionalStorageAndCookiesSummary','statutoryRetentionSummary','backupRetentionSummary','otherRetentionSummary','rightsAndComplaintsDetails']),
  terms:page(['termsVersion','effectiveDate','operatorLegalName','operatorCountry','operatorRegisteredAddress','operatorRegistrationDetails','operatorSupportEmail','privacyPolicyUrl','supportUrl','supportTerms','liabilityTerms','governingLawAndDisputes']),
  landing:{kind:'landing',variables:[],required:[],integration:'ready'},
  mail_account:mail('account',['verificationCode','expiresAt'],['verificationCode','expiresAt']),
  mail_reset:mail('account',['resetLink','expiresAt'],['resetLink','expiresAt']),
  mail_purchase:mail('purchase',['farmName','purchaseNumber','supplierName','siteName','date','items','locationUrl','farmPhone','farmEmail'],['purchaseNumber','farmName']),
  mail_vet:mail('vet',['farmName','veterinarianName','animalCode','species','siteName','penName','caseSummary','caseDate','locationUrl','farmContactName','farmPhone'],['farmName','animalCode','caseSummary']),
  mail_retention:{...mail('notice',['farmName','ownerName','endsAt','deletionDate','timezone','readDays','remainingDays','reviewLink'],['farmName','deletionDate','reviewLink']),deliveryDeferred:true,condition:'عند انتهاء الاشتراك ثم قبل انتهاء مهلة القراءة بـ7 أيام. لا تنبيهات 90/30 للاحتفاظ الدوري؛ البريد مؤجل لبريد الدومين.'},
  invoice_farm:document(['farmName','siteName','customerName','invoiceNumber','date','total','currency','subtotal','taxAmount','items','paymentMethod'],['invoiceNumber','total','currency']),
  purchase_order:document(['farmName','purchaseNumber','date','siteName','supplierName','farmPhone','farmEmail','locationUrl','items'],['purchaseNumber','farmName']),
  invoice_subscription:{...document(['farmName','customerName','invoiceNumber','date','total','currency','subtotal','taxAmount','paidFrom','paidUntil','provider','reference'],['invoiceNumber','total','currency']),condition:'تصدر من دفعة اشتراك مؤكدة فقط؛ تسجيل أو نشر القالب لا ينشئ دفعة.'},
};
export const contentCatalog=Object.fromEntries(Object.entries(definitions).map(([code,definition])=>[code,{code,label:contentTypes[code],...definition}]));
export const contentVariables=(value)=>[...String(value??'').matchAll(/\{\{([^{}]+)\}\}/g)].map(match=>match[1]);
export function normalizeReferenceTokens(value){return String(value).replace(/\{\{([a-z]+(?:_[a-z]+)+)\}\}/g,(_,key)=>'{{'+key.replace(/_([a-z])/g,(_,letter)=>letter.toUpperCase())+'}}');}

export function validateContent(code,title,body,{publish=false}={}){
  const definition=Object.hasOwn(contentCatalog,code??'')?contentCatalog[code]:null,issues=[];
  if(!definition)return [{code:'unknown_content'}];
  if(typeof title!=='string'||title.trim().length<2||title.length>160||/[\r\n\0]/.test(title))issues.push({code:'invalid_title'});
  if(typeof body!=='string'||!body.trim()||body.length>50000||/\0/.test(body))return [...issues,{code:'invalid_body'}];
  if(definition.kind==='landing'){
    let fields;try{fields=JSON.parse(body);}catch{return [...issues,{code:'invalid_landing'}];}
    if(!fields||Array.isArray(fields)||Object.keys(fields).some(key=>!Object.hasOwn(landingFields,key)))return [...issues,{code:'invalid_landing'}];
    for(const key of Object.keys(landingFields))if(typeof fields[key]!=='string'||fields[key].trim().length<2||fields[key].length>600||/[\0<>]/.test(fields[key])||contentVariables(fields[key]).length)issues.push({code:'invalid_landing_field',field:key});
    return issues;
  }
  const variables=contentVariables(title+'\n'+body);
  for(const variable of new Set(variables))if(!definition.variables.includes(variable))issues.push({code:'unsupported_variable',field:variable});
  const stripped=(title+'\n'+body).replace(/\{\{[^{}]+\}\}/g,'');
  if(stripped.includes('{{')||stripped.includes('}}'))issues.push({code:'malformed_variable'});
  if(publish){
    if(/\[(?:يستكمل|TODO|TBD)|\b(?:TODO|TBD)\b/u.test(body))issues.push({code:'unfinished_content'});
    if(definition.kind==='page')for(const variable of new Set(variables))issues.push({code:'unfilled_reference',field:variable});
    for(const variable of definition.required)if(!contentVariables(body).includes(variable))issues.push({code:'required_variable',field:variable});
  }
  return issues;
}

export function contentReadiness(code,versions=[],{mailReady=false}={}){
  const definition=contentCatalog[code],published=versions.find(row=>row.state==='published'),latest=versions[0];
  return {kind:definition.kind,integration:definition.integration,condition:definition.condition??'',variables:definition.variables,required:definition.required,
    publication:published?'published':latest?'draft':'reference',publishedVersion:published?.version??null,draftVersion:latest?.state==='draft'?latest.version:null,
    delivery:definition.kind==='mail'?(mailReady&&!definition.deliveryDeferred?'configured':'awaiting_domain_mail'):'not_applicable',
    issues:latest?validateContent(code,latest.title,latest.body,{publish:true}):[]};
}
