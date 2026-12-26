import {readFile} from 'node:fs/promises';
import {contentTypes} from '../public/platform-control-model.js';
import {landingFields,normalizeReferenceTokens} from '../public/content-catalog.js';

const files={about:'W01-نصوص-الموقع-العامة.md',faq:'W01-نصوص-الموقع-العامة.md',contact:'W01-نصوص-الموقع-العامة.md',privacy:'P02-سياسة-خصوصية-المنصة.md',terms:'P03-شروط-الاستخدام-والاشتراك.md'};
// Editable references only. Loading these never creates a version or publishes
// content. Authentication examples use the tokens the current sender supplies.
const accountReferences={
  mail_purchase:{
    ar:{title:'طلب شراء {{purchaseNumber}} من {{farmName}}',body:'مرحبًا {{supplierName}}،\n\nمرفق طلب الشراء {{purchaseNumber}} من مزرعة {{farmName}} بتاريخ {{date}}.\nالمواد المطلوبة:\n{{items}}\n\nموقع التسليم: {{siteName}}\nالخريطة: {{locationUrl}}\nللتواصل: {{farmPhone}}\n{{farmEmail}}\n\nيرجى تأكيد توفر المواد وموعد التوريد.'},
    en:{title:'Purchase order {{purchaseNumber}} from {{farmName}}',body:'Hello {{supplierName}},\n\nAttached is purchase order {{purchaseNumber}} from {{farmName}}, dated {{date}}.\nRequested items:\n{{items}}\n\nDelivery site: {{siteName}}\nMap: {{locationUrl}}\nContact: {{farmPhone}}\n{{farmEmail}}\n\nPlease confirm availability and the delivery date.'},
  },
  mail_vet:{
    ar:{title:'طلب زيارة بيطرية — {{farmName}} — {{animalCode}}',body:'مرحبًا {{veterinarianName}}،\n\nتطلب مزرعة {{farmName}} زيارة بيطرية.\nالحيوان: {{animalCode}} · {{species}}\nالحالة: {{caseSummary}}\nتاريخ الإصابة: {{caseDate}}\nالموقع: {{siteName}} · {{penName}}\nالخريطة: {{locationUrl}}\n\nللتنسيق: {{farmContactName}} · {{farmPhone}}'},
    en:{title:'Veterinary visit request — {{farmName}} — {{animalCode}}',body:'Hello {{veterinarianName}},\n\n{{farmName}} requests a veterinary visit.\nAnimal: {{animalCode}} · {{species}}\nCase: {{caseSummary}}\nRecorded on: {{caseDate}}\nLocation: {{siteName}} · {{penName}}\nMap: {{locationUrl}}\n\nContact: {{farmContactName}} · {{farmPhone}}'},
  },
  mail_retention:{
    ar:{title:'مهلة القراءة لمزرعة {{farmName}} — متبقٍ {{remainingDays}} يومًا',body:'مرحبًا {{ownerName}}،\n\nانتهى اشتراك مزرعة {{farmName}} في {{endsAt}}. تتاح القراءة والتنزيل لمدة {{readDays}} يومًا، حتى {{deletionDate}} ({{timezone}}).\nمتبقٍ {{remainingDays}} يومًا.\n\nبعد المهلة تستحق البيانات التشغيلية المؤهلة الحذف وفق السياسة المقبولة والاستثناءات اللازمة. التجديد يلغي استحقاق الحذف بسبب انتهاء الاشتراك ويعيد إمكانية العمل.\n\nراجع الاشتراك ونزّل نسخة من سجلاتك:\n{{reviewLink}}'},
    en:{title:'Read-only period for {{farmName}} — {{remainingDays}} days remaining',body:'Hello {{ownerName}},\n\nThe subscription for {{farmName}} expired on {{endsAt}}. Read-only access and export remain available for {{readDays}} days, until {{deletionDate}} ({{timezone}}).\n{{remainingDays}} days remain.\n\nAfter that period, eligible operational data becomes due for deletion under the accepted policy and applicable exceptions. Renewal cancels expiry-based deletion eligibility and restores normal access.\n\nReview your subscription and export a copy:\n{{reviewLink}}'},
  },
  invoice_farm:{
    ar:{title:'فاتورة {{invoiceNumber}} — {{farmName}}',body:'المزرعة: {{farmName}}\nالموقع: {{siteName}}\nرقم الفاتورة: {{invoiceNumber}}\nالتاريخ: {{date}}\nالعميل: {{customerName}}\n\n{{items}}\n\nقبل الضريبة: {{subtotal}} {{currency}}\nالضريبة: {{taxAmount}} {{currency}}\nالإجمالي: {{total}} {{currency}}\nطريقة الدفع: {{paymentMethod}}'},
    en:{title:'Invoice {{invoiceNumber}} — {{farmName}}',body:'Farm: {{farmName}}\nSite: {{siteName}}\nInvoice: {{invoiceNumber}}\nDate: {{date}}\nCustomer: {{customerName}}\n\n{{items}}\n\nSubtotal: {{subtotal}} {{currency}}\nTax: {{taxAmount}} {{currency}}\nTotal: {{total}} {{currency}}\nPayment method: {{paymentMethod}}'},
  },
  purchase_order:{
    ar:{title:'طلب شراء {{purchaseNumber}} — {{farmName}}',body:'المزرعة: {{farmName}}\nرقم الطلب: {{purchaseNumber}}\nالتاريخ: {{date}}\nالمورد: {{supplierName}}\nالموقع: {{siteName}}\n\nالمواد المطلوبة:\n{{items}}\n\nالخريطة: {{locationUrl}}\nللتواصل: {{farmPhone}} · {{farmEmail}}'},
    en:{title:'Purchase order {{purchaseNumber}} — {{farmName}}',body:'Farm: {{farmName}}\nOrder: {{purchaseNumber}}\nDate: {{date}}\nSupplier: {{supplierName}}\nSite: {{siteName}}\n\nRequested items:\n{{items}}\n\nMap: {{locationUrl}}\nContact: {{farmPhone}} · {{farmEmail}}'},
  },
  invoice_subscription:{
    ar:{title:'فاتورة اشتراك {{invoiceNumber}}',body:'رقم الفاتورة: {{invoiceNumber}}\nالمزرعة: {{farmName}}\nالعميل: {{customerName}}\nالتاريخ: {{date}}\nفترة الاشتراك: {{paidFrom}} — {{paidUntil}}\n\nقبل الضريبة: {{subtotal}} {{currency}}\nالضريبة: {{taxAmount}} {{currency}}\nالإجمالي المدفوع: {{total}} {{currency}}\nمزود الدفع: {{provider}}\nمرجع الدفع: {{reference}}'},
    en:{title:'Subscription invoice {{invoiceNumber}}',body:'Invoice: {{invoiceNumber}}\nFarm: {{farmName}}\nCustomer: {{customerName}}\nDate: {{date}}\nSubscription period: {{paidFrom}} — {{paidUntil}}\n\nSubtotal: {{subtotal}} {{currency}}\nTax: {{taxAmount}} {{currency}}\nTotal paid: {{total}} {{currency}}\nPayment provider: {{provider}}\nPayment reference: {{reference}}'},
  },
  mail_reset:{
    ar:{title:'طلب إعادة تعيين كلمة المرور في الحظيرة',body:'مرحبًا،\n\nوصلنا طلب لإعادة تعيين كلمة مرور حسابك في الحظيرة.\nلتعيين كلمة مرور جديدة، افتح الرابط التالي:\n{{resetLink}}\n\nصلاحية الرابط: {{expiresAt}}، ويُستخدم مرة واحدة.\nإذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة؛ لا تتغير كلمة المرور بمجرد إرسال الطلب.\n\nفريق الحظيرة'},
    en:{title:'Reset your Alhadeera password',body:'Hello,\n\nWe received a request to reset your Alhadeera account password.\nUse this link to set a new password:\n{{resetLink}}\n\nThe link is valid for {{expiresAt}} and can be used once.\nIf you did not request this, you can ignore this email. Requesting a reset does not change your password.\n\nThe Alhadeera team'},
  },
  mail_account:{
    ar:{title:'تأكيد حسابك في الحظيرة',body:'مرحبًا،\n\nرمز تأكيد حسابك في الحظيرة هو:\n{{verificationCode}}\n\nصلاحية الرمز: {{expiresAt}}.\nإذا لم تنشئ حسابًا أو تطلب التحقق، يمكنك تجاهل هذه الرسالة.\n\nفريق الحظيرة'},
    en:{title:'Verify your Alhadeera account',body:'Hello,\n\nYour Alhadeera account verification code is:\n{{verificationCode}}\n\nThe code is valid for {{expiresAt}}.\nIf you did not create an account or request verification, you can ignore this email.\n\nThe Alhadeera team'},
  },
};

function between(text,start,end){const from=text.indexOf(start);if(from<0)return '';const rest=text.slice(from+start.length);const to=end?rest.indexOf(end):-1;return (to<0?rest:rest.slice(0,to)).trim();}
function localizedSection(text,language){return language==='ar'?between(text,'## العربية','## English'):between(text,'## English','## ملاحظات إدارة النصوص');}

export async function readContentReference(code,language){
  if(!Object.hasOwn(contentTypes,code??'')||!['ar','en'].includes(language))return null;
  if(accountReferences[code])return {...accountReferences[code][language],sourceState:'reference_not_published',sourceNote:'نص أولي غير منشور. يملأ النظام المتغيرات من بيانات العملية؛ عرض النص لا يفعّل إرسال البريد.'};
  if(code==='landing'){
    const html=await readFile(new URL('../../preview/landing/index.html',import.meta.url),'utf8'),fields={};
    for(const tag of html.matchAll(/<[^>]+data-content-key="([^"]+)"[^>]*>/g)){const value=tag[0].match(new RegExp(`data-${language}="([^"]*)"`))?.[1];if(Object.hasOwn(landingFields,tag[1])&&value)fields[tag[1]]=value.replaceAll('&amp;','&').replaceAll('&quot;','"').replaceAll('&#39;',"'");}
    if(Object.keys(fields).length!==Object.keys(landingFields).length)throw new Error('Landing content reference is incomplete');
    return {title:language==='ar'?'نصوص صفحة الهبوط':'Landing page copy',body:JSON.stringify(fields,null,2),sourceState:'reference_not_published',sourceNote:'حقول نصية مرتبطة بأجزاء صفحة الهبوط الحالية. النشر يحدّث النصوص دون تغيير الصور أو التوزيع أو الأسعار.'};
  }
  const filename=files[code]??'نماذج-البريد-ورسائل-التواصل.md';
  const document=(await readFile(new URL('../../docs/المستندات-والمحتوى/'+filename,import.meta.url),'utf8')).replaceAll('\r\n','\n');
  let title=contentTypes[code],body=document,sourceNote='مرجع من وثائق المشروع للمراجعة، غير منشور. راجع الحقول المتغيرة وبيانات الجهة المشغلة قبل إعداد نسخة للنشر.';
  if(code==='about')body=localizedSection(between(document,'# أولًا: من نحن','# ثانيًا: الأسئلة الشائعة'),language);
  else if(code==='contact')body=localizedSection(between(document,'# ثالثًا: التواصل'),language);
  else if(code==='faq'){
    const questions=between(document,'# ثانيًا: الأسئلة الشائعة','# ثالثًا: التواصل').split(/^## Q\d+ — /m).slice(1);
    body=questions.map(q=>{const first=q.indexOf('\n'),english=q.slice(first+1).match(/^\*\*([^\n]+)\*\*\n([\s\S]*)/m);return language==='ar'?q.slice(0,first)+'\n'+q.slice(first+1,english?first+1+english.index:undefined).trim():english?english[1]+'\n'+english[2].trim():'';}).filter(Boolean).join('\n\n');
  }else if(['privacy','terms'].includes(code))body=language==='ar'?between(document,'# النسخة العربية','# English version'):between(document,'# English version','## ملاحظات استكمال القالب');
  if(!body?.trim())throw new Error('Content reference is unavailable');
  return {title:normalizeReferenceTokens(title),body:normalizeReferenceTokens(body.trim()),sourceState:'reference_not_published',sourceNote};
}
