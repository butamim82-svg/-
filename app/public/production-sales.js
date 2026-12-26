import { action,createOperationDialog,field,node,requestJSON } from './operation-dialog.js';
import { createPosWorkspace } from './pos-workspace.js';
import { createSaleReceipt } from './sale-receipt.js';

const endpoint = '/api/production/sales';
const payments = {cash:'نقدًا',card:'بطاقة خارجية',transfer:'تحويل بنكي'};
const paymentChoices = [['cash','نقدًا'],['card','بطاقة']];
const units = {l:'لتر',ml:'مل',kg:'كجم',g:'جرام'};
const returnStates = {requested:'بانتظار الموافقة',approved:'معتمد للاستلام',rejected:'مرفوض',received:'استُلم المرتجع',refunded:'تم رد المبلغ'};
const format = new Intl.NumberFormat('ar-AE',{maximumFractionDigits:3});
const errors = {production_stock_changed:'تغيّر السعر أو الرصيد أو حالة الدفعة. افتح القائمة من جديد.',
  invalid_production_sale:'راجع الكمية وطريقة الدفع والإجمالي.',customer_phone_exists:'رقم الهاتف مسجّل لعميل آخر في المزرعة.',
  invalid_sale_return:'راجع البنود والكميات والسبب وطريقة الرد.',sale_return_changed:'تغيّر الطلب أو توجد عملية مرتجع مفتوحة لهذه الفاتورة.',
  sale_return_package_already_returned:'تم إرجاع هذه العبوة مسبقًا',
  sale_return_window_ended:'انتهت مهلة تقديم المرتجع لهذه الفاتورة.',sale_return_quarantine_required:'اختر حظيرة حجر استقبال متوافقة للحيوان.',
  sale_return_stock_blocked:'الدفعة غير صالحة للعودة إلى المخزون المتاح.',head_limit_reached:'بلغت المزرعة حد الرؤوس في الباقة.'};
Object.assign(errors,{invalid_reservation:'راجع العميل والكميات والمبلغ ومهلة الحجز.',reservation_changed:'تغيّر الحجز أو رصيده. حدّث القائمة وأعد المراجعة.',
  reservation_expired:'انتهت المهلة. يراجع المالك أو المدير تمديد الحجز أو إلغاءه أولًا.',reservation_balance_unsettled:'سوّ رصيد الحجز قبل طلب رد قيمة البنود المسلمة.'});

export function createProductionSalesUI(getFarm,notify,_speciesLabels,refreshProduction) {
  const menu = {dialog:node('dialog',null,'pos-dialog')};
  menu.dialog.setAttribute('aria-label','منفذ بيع المزرعة');
  document.body.append(menu.dialog);
  const checkout = createOperationDialog('sales-checkout-title');
  const receipt = createSaleReceipt();
  const returnEditor = createOperationDialog('sales-return-editor-title');
  const reservationEditor=createOperationDialog('sales-reservation-editor-title');
  let siteId, state, lastRefreshAt = 0, refreshing = false;
  const money = (value,currency=state.currency) => `${format.format(value / 100)} ${currency}`;
  const readSales = (farmId, target) => requestJSON(`${endpoint}?${new URLSearchParams({farmId,siteId:target})}`);
  const send = (suffix,input) => requestJSON(endpoint+suffix,{farmId:getFarm().id,...input},errors);
  const workspace = createPosWorkspace(menu.dialog,{
    onClose:() => menu.dialog.close(),
    onLogout:() => { menu.dialog.close(); document.getElementById('logout-button')?.click(); },
    onSiteChange:(nextSiteId) => {
      if (!nextSiteId || nextSiteId === siteId) return;
      siteId = nextSiteId;
      workspace.resetCart();
      void open();
    },
    onTabChange:(tab) => { if (tab === 'sale') void refreshStockQuietly(); },
    onReceipt:receipt.open,
    onReadReturns:() => requestJSON(`${endpoint}/returns?${new URLSearchParams({farmId:getFarm().id,siteId})}`),
    onReadReturnableSales:() => requestJSON(`${endpoint}/returns/eligible?${new URLSearchParams({farmId:getFarm().id,siteId})}`),
    onReturnRequest:openReturnRequest,onReturnAction:(row,context) => returnStep(row,context,siteId),
    onCustomerSearch:async (q) => (await requestJSON(`${endpoint}/customers?${new URLSearchParams({farmId:getFarm().id,siteId,q})}`)).customers,
    onAnimalPrice:async (item,priceFils) => { await send('/animal-readiness',{siteId,animalId:item.animalId,priceFils}); },
    onCheckout:confirmCheckout,
    onReserve:confirmReservation,
    onReadReservations:()=>requestJSON(`${endpoint}/reservations?${new URLSearchParams({farmId:getFarm().id,siteId})}`,undefined,errors),
    onReservationAction:reservationAction,
  });
  menu.dialog.addEventListener('close',() => workspace.dispose());

  async function refreshStockQuietly() {
    if (!menu.dialog.open || refreshing || !navigator.onLine) return;
    if (Date.now() - lastRefreshAt < 15000) return;
    const farm = getFarm(), targetSite = siteId;
    if (!farm?.id || !targetSite) return;
    refreshing = true;
    try {
      const latest = await readSales(farm.id, targetSite);
      if (!menu.dialog.open || getFarm()?.id !== farm.id || siteId !== targetSite) return;
      state = latest;
      lastRefreshAt = Date.now();
      workspace.refreshItems(latest.items);
    } catch { /* silent background refresh */ }
    finally { refreshing = false; }
  }
  window.addEventListener('focus', () => void refreshStockQuietly());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void refreshStockQuietly();
  });

  async function open() {
    const farm = getFarm();
    if (!farm?.sites?.length) return;
    if (!farm.sites.some((site) => site.id === siteId)) {
      const outletSite = farm.saleOutlet?.siteId;
      siteId = outletSite && farm.sites.some((site) => site.id === outletSite) ? outletSite : farm.sites[0].id;
    }
    const targetSite = siteId;
    try {
      const latest = await readSales(farm.id, targetSite);
      if (getFarm()?.id !== farm.id || siteId !== targetSite) return;
      state = latest;
      lastRefreshAt = Date.now();
      workspace.update(state, { ...farm, activeSiteId: targetSite });
      if (!menu.dialog.open) menu.dialog.showModal();
    } catch (error) { if (menu.dialog.open) workspace.notify(error.message); else notify(error.message); }
  }

  function confirmCheckout(draft) {
    if (state.outlet && state.outlet.siteId !== siteId) {
      workspace.notify('الموقع المختار يختلف عن موقع منفذ البيع؛ بدّل الموقع أو عدّل إعداد المنفذ من إعدادات المزرعة.');
      return Promise.resolve(false);
    }
    if (draft.lines.length > 30) {
      workspace.notify('تجاوزت الفاتورة 30 بندًا أو دفعة. قسّمها إلى فاتورتين.');
      return Promise.resolve(false);
    }
    const id = crypto.randomUUID();
    const customerRequestId = crypto.randomUUID();
    const sellingSite = siteId, sellingFarm = getFarm().id, snapshot = state;
    let customerId = draft.customerId, saved;
    return new Promise((resolve) => {
      checkout.open('مراجعة إتمام البيع','تأكيد استلام المبلغ وتسليم المشتريات',(body) => {
        body.append(node('p',`الإجمالي: ${money(draft.totals.total)} · ${payments[draft.payment]}`,'care-children'));
        if (draft.customer) body.append(node('p',`العميل: ${draft.customer.name}${draft.customer.phone ? ` · ${draft.customer.phone}` : ''}`));
        for (const {item,quantity} of draft.cart) body.append(node('p',`${item.code ?? item.name} · ${format.format(quantity/1000)} ${item.packaging ?? units[item.unit] ?? item.unit}`));
        body.append(node('p','أكد فقط بعد استلام المبلغ فعليًا وتسليم جميع البنود. سيعيد الخادم التحقق من الرصيد والأسعار والحالة الصحية.','care-children'));
      },async () => {
        if (!customerId && draft.customer) {
          const result = await requestJSON(endpoint+'/customers',{id:customerRequestId,farmId:sellingFarm,siteId:sellingSite,...draft.customer},errors);
          customerId = result.id;
        }
        saved = await requestJSON(endpoint,{id,farmId:sellingFarm,siteId:sellingSite,taxRate:snapshot.taxRate,
          payment:draft.payment,lines:draft.lines,customerId,outletName:snapshot.outlet?.name},errors);
      });
      checkout.dialog.addEventListener('close',() => {
        resolve(Boolean(saved));
        if (saved) {
          notify('تم البيع وحُفظت الفاتورة.');
          void refreshProduction();
          void open();
          receipt.open(saved);
        }
      },{once:true});
    });
  }

  function confirmReservation(draft) {
    const id=crypto.randomUUID(),customerRequestId=crypto.randomUUID(),farmId=getFarm().id,target=siteId,snapshot=state;
    let customerId=draft.customerId,saved;
    return new Promise(resolve=>{
      reservationEditor.open('حفظ حجز جديد','تأكيد الحجز',(body)=>{
        body.append(node('p',`العميل: ${draft.customer.name} · ${draft.customer.phone}`),node('strong',`قيمة الحجز ${money(draft.totals.total)}`));
        field(body,'نهاية مهلة الحجز','expiresOn',{type:'date',required:true,min:new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Dubai'}),value:new Date(Date.now()+7*86400000).toLocaleDateString('en-CA',{timeZone:'Asia/Dubai'})});
        field(body,'العربون المستلم فعليًا','deposit',{type:'number',min:0,max:draft.totals.total/100,step:.01,value:0,required:true});
        field(body,'طريقة استلام العربون خارج المنصة','payment',{options:paymentChoices,value:draft.payment});
        body.append(node('p','يحجز النظام البنود من المتاح، ويخصمها من المخزون عند التسليم الفعلي فقط. يمكن تعديل المهلة قبل تأكيد الحجز.','care-children'));
      },async values=>{
        if(!customerId)customerId=(await requestJSON(endpoint+'/customers',{id:customerRequestId,farmId,siteId:target,...draft.customer},errors)).id;
        saved=await requestJSON(endpoint+'/reservations',{id,farmId,siteId:target,customerId,expiresOn:values.expiresOn.value,
          deposit:Math.round(values.deposit.valueAsNumber*100),payment:values.payment.value,taxRate:snapshot.taxRate,lines:draft.lines,outletName:snapshot.outlet?.name},errors);
      });
      reservationEditor.dialog.addEventListener('close',()=>{
        resolve(Boolean(saved));if(saved){notify(`حُفظ الحجز ${saved.number}.`);void refreshProduction();void open();workspace.showTab('reservations');}
      },{once:true});
    });
  }

  function reservationAction(row,kind,context) {
    if(kind==='details') {
      reservationEditor.open(`تفاصيل الحجز · ${row.number}`,null,body=>{
        body.append(node('p',`${row.name} · ${row.phone}`),node('p',`المحصّل ${money(row.paid,row.currency)} · المتبقي ${money(row.due,row.currency)} · ${row.delivery}`));
        for(const line of row.lines)body.append(node('p',`${line.animalCode??line.name} · استُلم ${format.format(line.delivered/1000)} من ${format.format(line.quantity/1000)} ${units[line.unit]??line.unit}`));
        for(const receiptRow of row.receipts)action(body,`عرض وطباعة ${receiptRow.number}`,()=>receipt.open(receiptRow));
        for(const event of row.events)body.append(node('p',`${new Date(event.recordedAt).toLocaleString('ar-AE')} · ${event.actor} · ${{create:'إنشاء الحجز',payment:'دفعة مستلمة',delivery:'تسليم',extend:'تمديد المهلة',cancel:'إلغاء المتبقي',transfer_in:'تحويل رصيد إلى الحجز'}[event.kind]}${event.amount?` · ${money(event.amount,row.currency)}`:''}`));
        if(context.canReview&&row.state==='active') {
          const launch=next=>{reservationEditor.dialog.close();reservationAction(row,next,context);};
          action(body,'تمديد المهلة',()=>launch('extend'));if(row.lines.some(l=>l.delivered<l.quantity))action(body,'إلغاء البنود غير المسلمة',()=>launch('cancel'));
        }
      });return;
    }
    const id=crypto.randomUUID(),farmId=getFarm().id,target=siteId;let saved;
    const titles={payment:'تسجيل دفعة مستلمة',delivery:'تأكيد تسليم البنود',extend:'تمديد مهلة الحجز',cancel:'إلغاء المتبقي وتسوية العربون'};
    const counts=[];
    reservationEditor.open(`${titles[kind]} · ${row.number}`,'حفظ الإجراء',body=>{
      body.append(node('p',`${row.name} · المحصّل ${money(row.paid,row.currency)} · المتبقي ${money(row.due,row.currency)}`));
      if(kind==='payment') {
        field(body,'المبلغ المستلم فعليًا','amount',{type:'number',min:.01,max:row.due/100,step:.01,value:row.due/100,required:true});
        field(body,'طريقة الدفع خارج المنصة','payment',{options:paymentChoices,required:true});
      }
      if(kind==='extend')field(body,'نهاية المهلة الجديدة','expiresOn',{type:'date',required:true,min:context.today});
      if(kind==='delivery')for(const line of row.lines.filter(l=>l.quantity>l.delivered)) {
        const maximum=(line.quantity-line.delivered)/1000;
        const control=field(body,`${line.animalCode??line.name} · المتبقي ${format.format(maximum)} ${units[line.unit]??line.unit}`,`line${line.line}`,{type:'number',min:0,max:maximum,step:line.packaged?1:.001,value:maximum,required:true});
        counts.push({line:line.line,control});
      }
      if(kind==='cancel') {
        const unused=Math.max(0,row.paid-row.deliveredTotal);
        body.append(node('p',`الرصيد المدفوع غير المقابل لبنود مسلّمة: ${money(unused,row.currency)}. تبقى الفواتير والتسليمات السابقة محفوظة.`));
        const settlement=field(body,'مصير الرصيد حسب الاتفاق','settlement',{options:[['refund','رُدّ المبلغ للعميل خارج المنصة'],['retain','الاحتفاظ به وفق الاتفاق'],['transfer','تحويله لحجز آخر للعميل نفسه']],required:true});
        const method=field(body,'طريقة رد المبلغ','payment',{options:paymentChoices,required:true});
        const targets=context.rows.filter(r=>r.id!==row.id&&r.customerId===row.customerId&&r.kind==='active'&&r.due>=unused);
        const destination=field(body,'الحجز المستفيد','targetId',{options:[['','اختر الحجز'],...targets.map(r=>[r.id,`${r.number} · المتبقي ${money(r.due,row.currency)}`])]});
        const toggle=()=>{method.parentElement.hidden=settlement.value!=='refund';method.required=settlement.value==='refund';destination.parentElement.hidden=settlement.value!=='transfer';destination.required=settlement.value==='transfer'&&unused>0;};
        settlement.addEventListener('change',toggle);toggle();
      }
      if(['payment','delivery','cancel'].includes(kind))field(body,kind==='payment'?'أؤكد استلام المبلغ فعليًا':kind==='delivery'?'أؤكد تسليم البنود المحددة فعليًا':'أؤكد تنفيذ تسوية الرصيد المختارة وفق الاتفاق','confirmed',{type:'checkbox',required:true});
    },async values=>{
      const payload={id,farmId,siteId:target,reservationId:row.id,revision:row.revision,kind};
      if(kind==='payment')Object.assign(payload,{amount:Math.round(values.amount.valueAsNumber*100),payment:values.payment.value});
      if(kind==='extend')payload.expiresOn=values.expiresOn.value;
      if(kind==='delivery')payload.lines=counts.filter(c=>c.control.valueAsNumber>0).map(c=>({line:c.line,quantity:Math.round(c.control.valueAsNumber*1000)}));
      if(kind==='cancel')Object.assign(payload,{settlement:values.settlement.value,payment:values.payment.value,targetId:values.targetId.value});
      saved=await requestJSON(endpoint+'/reservations/action',payload,errors);
    });
    reservationEditor.dialog.addEventListener('close',()=>{
      if(saved){notify('حُفظ إجراء الحجز.');void refreshProduction();void open();workspace.refreshReservations();if(saved.receipt)receipt.open(saved.receipt);}
    },{once:true});
  }

  function openReturnRequest(row) {
    const id = crypto.randomUUID();
    const target = siteId;
    const inputs = [];
    returnEditor.open(`طلب مرتجع · ${row.number}`,'إرسال طلب المرتجع',(body) => {
      for (const {line,quantity} of row.returnableLines) {
        const item = row.items[line-1];
        const unit = units[item.unit] ?? item.unit;
        const count = field(body,`${item.name} · ${format.format(quantity/1000)} ${unit}`,`line${line}`,
          {type:'number',min:0,max:quantity/1000,step:item.animalCode || !Object.hasOwn(units,item.unit) ? 1 : 0.001});
        inputs.push({line,count});
      }
      field(body,'سبب المرتجع','reason',{multiline:true,rows:3,minLength:4,maxLength:500,required:true});
    },async (values) => {
      const lines = inputs.flatMap(({line,count}) => count.valueAsNumber > 0 ? [{line,quantity:Math.round(count.valueAsNumber*1000)}] : []);
      await send('/returns',{id,siteId:target,saleId:row.id,lines,reason:values.reason.value});
      notify('أُرسل طلب المرتجع للمراجعة.');
      workspace.showTab('returns');
    });
  }

  function returnStep(row,data,target) {
    const id = crypto.randomUUID(), farmId = getFarm().id;
    const decisions = row.state === 'requested' && data.canReview ? [['approved','اعتماد'],['rejected','رفض']]
      : row.state === 'approved' ? [['received','تأكيد الاستلام']]
      : row.state === 'received' ? [['refunded','تأكيد رد المبلغ']] : [];
    const inspections = [];
    returnEditor.open(`المرتجع · ${row.sale.number}`,decisions.length ? 'حفظ الإجراء' : null,(body) => {
      body.append(node('p',`${returnStates[row.state]} · ${row.reason}`,'care-children'),node('p',`قيمة الرد ${money(row.amount,row.sale.currency)}`,'care-children'));
      for (const entry of row.events) body.append(node('p',`${entry.actor} · ${returnStates[entry.state]}${entry.details.note ? ` · ${entry.details.note}` : ''}`,'care-children'));
      for (const line of row.lines) body.append(node('p',`${row.sale.items[line.line-1].name} · ${format.format(line.quantity/1000)}`,'care-children'));
      if (!decisions.length) return;
      const decision = field(body,'الإجراء','state',{options:decisions});
      const note = field(body,'ملاحظة الإجراء','note',{minLength:4,maxLength:500});
      if (row.state === 'requested') decision.addEventListener('change',() => { note.required = decision.value === 'rejected'; });
      if (row.state === 'received') field(body,'طريقة رد المبلغ خارج المنصة','payment',{options:paymentChoices,required:true});
      if (row.state === 'approved') for (const line of row.lines) {
        const item = row.sale.items[line.line-1];
        if (line.animalId) {
          const pens = data.pens.filter((pen) => pen.species === item.species && ['mixed',line.sex].includes(pen.sex));
          const pen = field(body,`حجر الاستقبال · ${item.name}`,`pen${line.line}`,{options:[['','اختر حظيرة'],...pens.map((entry) => [entry.id,entry.name])],required:true});
          inspections.push(() => ({line:line.line,restock:false,penId:pen.value}));
        } else if (line.canRestock && line.packaged && line.quantity > 1000) {
          const total = line.quantity / 1000;
          const unit = item.unit;
          const group = node('fieldset', null, 'care-children');
          group.append(node('legend', `${item.name} · ${format.format(total)} ${unit}`));
          const restock = field(group, 'عدد العبوات السليمة', `item${line.line}`,
            {type:'number',inputMode:'numeric',min:0,max:total,step:1,required:true});
          const damaged = node('output');
          const updateDamage = () => {
            const valid = restock.value !== '' && restock.validity.valid;
            damaged.textContent = valid ? `العبوات التالفة · ${format.format(total-restock.valueAsNumber)}` : `العبوات التالفة · —`;
          };
          restock.addEventListener('input', updateDamage);
          updateDamage();
          group.append(damaged);
          body.append(group);
          inspections.push(() => ({line:line.line,restockQuantity:restock.valueAsNumber*1000}));
        } else if (line.canRestock) {
          const restock = field(body,`فحص · ${item.name}`,`item${line.line}`,{options:[['0','غير صالح للبيع'],['1','صالح بعد الفحص ويعاد للمخزون']]});
          inspections.push(() => ({line:line.line,restock:restock.value === '1'}));
        } else inspections.push(() => ({line:line.line,restock:false}));
      }
    },decisions.length ? async (values) => {
      await send('/returns/action',{id,siteId:target,returnId:row.id,revision:row.revision,state:values.state.value,note:values.note.value,
        ...(row.state === 'received' ? {payment:values.payment.value,amount:row.amount} : {}),
        ...(row.state === 'approved' ? {inspection:inspections.map((item) => item())} : {})});
      let stockRefreshed = true;
      if (row.state === 'approved') {
        try {
          const { items } = await readSales(farmId, target);
          if (menu.dialog.open && getFarm()?.id === farmId && siteId === target) workspace.refreshItems(items);
        } catch {
          stockRefreshed = false;
        }
      }
      workspace.notify(stockRefreshed ? 'حُفظ إجراء المرتجع.' : 'حُفظ الاستلام. أعد فتح منفذ البيع لتحديث الرصيد.');
      void refreshProduction();
      workspace.refreshReturns();
    } : undefined);
  }
  return {open};
}
