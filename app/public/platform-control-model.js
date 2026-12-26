// Shared field contracts; the server validates these independently of the form.
export const speciesNames={sheep:'الضأن',goat:'الماعز',cattle:'البقر',camel:'الجمال'};
export const serviceKinds={service_config:'إعداد خدمة مرتبطة',service_test:'اختبار خدمة مرتبط'};
const n=(label,value,min=0,max=100000)=>({label,type:'number',value,min,max});
const d=(label,value,min=0,max=100000)=>({label,type:'number',value,min,max,decimal:true});
const b=(label,value=false)=>({label,type:'boolean',value});
const s=(label,value='',max=160)=>({label,type:'text',value,max});
export const saleReadinessDefaultsBySpecies={
 sheep:{targetWeightKg:45,minAgeDays:150,dailyGainGrams:250},
 goat:{targetWeightKg:35,minAgeDays:180,dailyGainGrams:180},
 cattle:{targetWeightKg:350,minAgeDays:365,dailyGainGrams:1100},
 camel:{targetWeightKg:400,minAgeDays:540,dailyGainGrams:750},
};
export const saleReadinessTargetsFromControl=flat=>Object.fromEntries(Object.entries(saleReadinessDefaultsBySpecies).map(([k,def])=>[k,{
 targetWeightKg:flat?.[k+'TargetWeightKg']??def.targetWeightKg,
 minAgeDays:flat?.[k+'MinAgeDays']??def.minAgeDays,
 dailyGainGrams:flat?.[k+'DailyGainGrams']??def.dailyGainGrams,
}]));
export const gestationDayFields=Object.fromEntries(Object.entries(speciesNames).map(([code,label])=>[
 'gestation_'+code,{...n(`مدة حمل ${label} (يوم)`,({sheep:150,goat:150,cattle:283,camel:390})[code],0,730),allowUnset:true},
]));
export const controlGroups={
 stage_defaults:{label:'المراحل والتكاثر',note:'العمر يطلق المراجعة فقط. مدة الحمل قيمة استرشادية لحساب موعد الولادة المتوقع، ويمكن تركها فارغة إذا لم تُعتمد.',fields:{breedingMinMonths:n('بدء مراجعة تكاثر الضأن والماعز — شهر',9,1,120),breedingMaxMonths:n('نهاية النافذة — شهر',12,1,120),femaleReviewYears:n('مراجعة إناث الضأن والماعز — سنة',6,1,30),sirePreparationDays:n('تجهيز الفحل قبل الموسم — يوم',30,1,365),heiferMonths:n('تقييم تجهيز العجلات — شهر',11,1,120),...gestationDayFields}},
 weaning_defaults:{label:'الفطام',note:'أسابيع العمر للمراجعة؛ تحتاج عملية الفطام تأكيدًا. البقر: التربية الاصطناعية فقط.',fields:{sheepMaleMin:n('ذكور الضأن — من',8,0,104),sheepMaleMax:n('ذكور الضأن — إلى',12,0,104),sheepFemale:n('إناث الضأن للتربية',12,0,104),goatMaleMin:n('ذكور الماعز — من',8,0,104),goatMaleMax:n('ذكور الماعز — إلى',12,0,104),goatFemale:n('إناث الماعز للتربية',12,0,104),cattleMin:n('العجول — من',5,0,104),cattleMax:n('العجول — إلى',6,0,104)}},
 sale_readiness_defaults:{label:'جاهزية البيع والتسمين',note:'أهداف افتراضية لكل صنف لحساب عدد الرؤوس الجاهزة للبيع أو التي تحتاج تسمين قبل الموسم. تقرأها المزرعة ما لم يخصصها المالك.',fields:Object.fromEntries(Object.entries(speciesNames).flatMap(([k,l])=>[[k+'TargetWeightKg',d(l+' — الوزن المستهدف (كجم)',saleReadinessDefaultsBySpecies[k].targetWeightKg,1,2000)],[k+'MinAgeDays',n(l+' — الحد الأدنى للعمر (يوم)',saleReadinessDefaultsBySpecies[k].minAgeDays,1,3650)],[k+'DailyGainGrams',n(l+' — معدل التسمين اليومي (جم/يوم)',saleReadinessDefaultsBySpecies[k].dailyGainGrams,10,5000)]]))},
 sacrifice_age_defaults:{label:'الحد الأدنى لسن الأضاحي',note:'أيام العمر الافتراضية لأهلية الأضاحي لكل صنف. يمكن ترك الصنف فارغًا أو تخصيصه من إعدادات المزرعة.',fields:Object.fromEntries(Object.entries(speciesNames).map(([k,l])=>[k,{...n(l+' — الحد الأدنى (يوم)',({sheep:180,goat:365,cattle:730,camel:1825})[k],0,3650),allowUnset:true}]))},
 quarantine_defaults:{label:'حجر الاستقبال',note:'مدة الحجر الافتراضية بالأيام للحيوانات الجديدة الواردة إلى المزرعة ما لم يخصصها المالك.',fields:{days:n('مدة حجر الاستقبال — يوم',15,1,180)}},
 health_limits:{label:'حدود تنبيه صحة النظام',note:'تُطبق على القراءات الفعلية. لا تنشئ خدمة مراقبة خارجية.',fields:{diskWarning:n('المساحة المتبقية — تحذير %',20,1,95),diskCritical:n('المساحة المتبقية — حرج %',10,1,90),memoryWarning:n('استخدام الذاكرة — تحذير %',90,10,100),jobCycles:n('دورات تأخر المهمة',3,1,20)}},
 weather_limits:{label:'الطقس والإجهاد الحراري',note:'تقديرات إرشادية؛ لا تغيّر مواعيد التعليف تلقائيًا. التحديث كل 12 ساعة والاحتفاظ أسبوع.',fields:{hot:n('حرارة مرتفعة °م',38,-10,65),cold:n('برودة °م',15,-40,40),sheepThi:n('THI للضأن',82,30,150),goatThi:n('THI للماعز',82,30,150)}},
 breeding_defaults:{label:'التكاثر وراحة ما بعد الإجهاض',note:'أرقام أولية يخصصها المالك. انتهاء المدة لا يغني عن تأكيد انتهاء الراحة.',fields:{sheep:n('راحة الضأن — يوم',45,1,365),goat:n('راحة الماعز — يوم',45,1,365),cattle:n('راحة البقر — يوم',60,1,365),camel:n('راحة الجمال — يوم',60,1,365)}},
 manure_defaults:{label:'تقدير الروث',note:'جرام / رأس / يوم. تقدير مرتبط بتأكيد مهمة إزالة الروث؛ لا يضاف إلى مخزون موزون تلقائيًا.',fields:Object.fromEntries(Object.entries(speciesNames).flatMap(([k,l])=>[[k+'Adult',n(l+' — بقية القطيع',({sheep:1000,goat:1000,cattle:7000,camel:8000})[k],1,1000000)],[k+'Newborn',n(l+' — المواليد',({sheep:500,goat:500,cattle:2000,camel:1000})[k],1,1000000)]]))},
 upload_limits:{label:'الصور والمرفقات',note:'تطبق الحدود على الملفات الجديدة فقط؛ لا تحذف مرفقات سابقة. لا يسمح برفع ملفات تنفيذية أو SVG.',fields:{imageBytes:n('حد الصورة بعد الضغط — بايت',1048576,51200,1048576),imageDimension:n('الضلع الأكبر — بكسل',1280,320,1280),animalImages:n('صور الحيوان',3,1,3),penImages:n('صور الحظيرة',3,1,3),eventImages:n('صور الحدث',3,1,3),pdfBytes:n('حد PDF — بايت',10485760,1048576,10485760),excelBytes:n('حد Excel — بايت',10485760,1048576,10485760),exportDays:n('صلاحية ملفات التصدير — يوم',7,1,7),importDays:n('أصل الاستيراد المعتمد — يوم',30,1,30)}},
 operator:{label:'بيانات الجهة المشغلة',note:'بيانات المنصة الرسمية، مستقلة عن بيانات المزارع. لا يُنشر الحقل غير المستكمل تلقائيًا.',fields:{legalName:s('الاسم القانوني'),tradeLicense:s('رقم الرخصة'),taxNumber:s('الرقم الضريبي'),email:s('بريد التواصل'),phone:s('الهاتف'),address:s('العنوان','',500)}},
 retention_policy:{label:'سياسة الاحتفاظ',readOnly:true,note:'المدد المعتمدة ثابتة هنا. لا تنفذ الشاشة حذف بيانات المزارع، ولا تتجاوز الاستثناءات أو الموافقة على السياسة.',fields:{auditDays:n('سجل الإدارة — يوم',365),weatherDays:n('الطقس — يوم',7),completedTaskYears:n('المهام المكتملة — سنة',2),departedAnimalYears:n('تفاصيل الحيوان بعد الخروج — سنة',1),transactionsYears:n('الإنتاج والمالية والمخزون — سنة',5),closedSupportYears:n('الدعم بعد الإغلاق — سنة',2),expiryReadDays:n('القراءة بعد عدم التجديد — يوم',30),expiryReminderDays:n('التذكير قبل نهاية المهلة — يوم',7)}},
};
export const serviceDefinitions={
 weather:{label:'الطقس',provider:'weatherapi',fields:{},secrets:{apiKey:'WeatherAPI — مفتاح الخادم'},testable:true},
 maps:{label:'الخرائط',provider:'google_maps',fields:{origins:s('المواقع المسموحة — أصل HTTPS في كل سطر','',2000)},secrets:{apiKey:'Google Maps — مفتاح المتصفح المقيّد'},testable:true},
 stripe:{label:'Stripe',provider:'stripe',fields:{publishableKey:s('Publishable Key','',300)},secrets:{secretKey:'Secret / Restricted Key',webhookSecret:'Webhook Signing Secret'},testable:false},
 tap:{label:'Tap Payments',provider:'tap',fields:{merchantId:s('Merchant ID'),publicKey:s('Public Key','',300)},secrets:{secretKey:'Secret Key'},testable:false},
 ngenius:{label:'Network International — N-Genius',provider:'ngenius',fields:{outletReference:s('Outlet Reference')},secrets:{apiKey:'Service Account API Key'},testable:false},
 hosting:{label:'مراقبة الاستضافة',provider:'unselected',fields:{providerName:s('اسم مزود الاستضافة'),backupPolicy:s('وصف سياسة النسخ لدى المزود','',500)},secrets:{},testable:false},
};
// Payment credentials belong to one provider AND environment. They are never
// carried into another provider or copied when the environment changes.
for(const code of ['stripe','tap','ngenius']){const base=serviceDefinitions[code];delete serviceDefinitions[code];for(const environment of ['sandbox','live'])serviceDefinitions[code+'_'+environment]={...base,environment,label:base.label+' · '+(environment==='sandbox'?'اختبار':'فعلي')};}
export const contentTypes={about:'من نحن',faq:'الأسئلة الشائعة',contact:'تواصل معنا',privacy:'سياسة الخصوصية',terms:'شروط الاستخدام',landing:'نصوص صفحة الهبوط',mail_account:'بريد التحقق من الحساب',mail_reset:'بريد استعادة كلمة المرور',mail_purchase:'بريد طلب الشراء',mail_vet:'بريد طلب الطبيب',mail_retention:'بريد انتهاء الاشتراك ومهلة القراءة',invoice_farm:'فاتورة مبيعات المزرعة',purchase_order:'طلب الشراء',invoice_subscription:'فاتورة الاشتراك'};
export const arabCountries=[
 ['AE','الإمارات العربية المتحدة','AED','971','Asia/Dubai'],['SA','المملكة العربية السعودية','SAR','966','Asia/Riyadh'],['BH','البحرين','BHD','973','Asia/Bahrain'],['KW','الكويت','KWD','965','Asia/Kuwait'],['OM','عمان','OMR','968','Asia/Muscat'],['QA','قطر','QAR','974','Asia/Qatar'],
 ['YE','اليمن','YER','967','Asia/Aden'],['IQ','العراق','IQD','964','Asia/Baghdad'],['JO','الأردن','JOD','962','Asia/Amman'],['PS','فلسطين','ILS','970','Asia/Hebron'],['LB','لبنان','LBP','961','Asia/Beirut'],['SY','سوريا','SYP','963','Asia/Damascus'],['EG','مصر','EGP','20','Africa/Cairo'],['SD','السودان','SDG','249','Africa/Khartoum'],['LY','ليبيا','LYD','218','Africa/Tripoli'],['TN','تونس','TND','216','Africa/Tunis'],['DZ','الجزائر','DZD','213','Africa/Algiers'],['MA','المغرب','MAD','212','Africa/Casablanca'],['MR','موريتانيا','MRU','222','Africa/Nouakchott'],['SO','الصومال','SOS','252','Africa/Mogadishu'],['DJ','جيبوتي','DJF','253','Africa/Djibouti'],['KM','جزر القمر','KMF','269','Indian/Comoro']
].map(([code,name,currency,dial,timeZone])=>({code,name,currency,dial,timeZone,enabled:code==='AE',taxEnabled:false,taxPercent:0}));
export const settingDefaults=code=>Object.fromEntries(Object.entries(controlGroups[code]?.fields??{}).map(([k,f])=>[k,f.value]));
export function estimateBirthWindow(method, start, end, days){
 const validDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
 if(!Number.isInteger(days)||days<1||days>730||!validDay(start)||method==='free'&&(!validDay(end)||end<start)||!['free','directed','artificial'].includes(method))return null;
 const addDays=date=>new Date(Date.parse(date)+days*86_400_000).toISOString().slice(0,10);
 return {expectedFrom:addDays(start),expectedTo:addDays(method==='free'?end:start)};
}
export const formatBirthWindow=(from,to)=>!from?'—':!to||from===to?from:`${from} إلى ${to}`;
const smallCalendar=[['الحمى القلاعية',[1,7],12],['الجدري',[2],16],['التسمم الدموي والمعوي',[3,10],8],['طاعون المجترات الصغيرة',[11],16]];
export const vaccinationDefaults=Object.fromEntries(Object.entries({sheep:smallCalendar,goat:smallCalendar,cattle:[['الحمى القلاعية',[1,7],16],['التسمم الدموي والمعوي',[3,10],12],['الجلد العقدي',[11],16],['حمى البروسيللا',[12],20]],camel:[['الجدري',[2],24],['التسمم الدموي والمعوي',[3,10],16]]}).map(([k,rows])=>['vaccines_'+k,rows.map(([name,months,firstAgeWeeks])=>({name,months,firstAgeWeeks:firstAgeWeeks??null}))]));
export const shearingLabelsBySpecies={sheep:'جز الصوف',goat:'جز الشعر والوبر',camel:'جز الوبر'};
export const seasonalCareDefaults=Object.fromEntries(Object.keys(speciesNames).map(code=>[code,{hoofTrimming:{enabled:false,months:[]},shearing:{enabled:false,months:[]}}]));
