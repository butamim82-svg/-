import {createOperationDialog,field,node,action} from './operation-dialog.js';

export function createRegistrationReview(request,notify,onChanged){
 const button=document.getElementById('admin-registrations');
 const dialog=createOperationDialog('registration-review-title');
 const decision=createOperationDialog('registration-decision-title');
 const errors={admin_request_changed:'تمت مراجعة الطلب بالفعل. حدّث القائمة.',invalid_grant:'اختر تاريخ انتهاء صالحًا خلال سنة.',invalid_farm:'تغيّرت حدود الباقة أو إعدادات المواقع. راجع الطلب قبل التفعيل.',registration_exists:'وسيلة الدخول مرتبطة بحساب آخر.'};
 const api=(path,payload)=>request('/api/platform-admin/registrations'+path,payload,errors);
 let currentAdmin=null;
 async function rows(){return (await api('')).requests;}
 async function open(){
  const requests=await rows();
  dialog.open('طلبات التسجيل للتجربة','',body=>{
   const note=node('p','تُنشأ المزرعة ويُتاح الدخول بعد اعتمادك فقط. الباقة يختارها المتقدّم، دون تحصيل أي مبلغ.','hint');body.append(note);
   if(!requests.length){body.append(node('p','لا توجد طلبات تسجيل حتى الآن.'));return;}
   const wrap=node('div',null,'herd-table-wrap'),table=node('table',null,'herd-table'),head=node('thead'),tr=node('tr');
   for(const label of ['المتقدّم والتواصل','المزرعة / الدولة','الباقة / القطيع','التاريخ','الحالة','الإجراء'])tr.append(node('th',label));head.append(tr);table.append(head);
   const tbody=node('tbody');
   for(const row of requests){
    const line=node('tr');
    for(const text of [row.name+' · '+(row.email??row.phone),row.farm.name+' · '+row.farm.countryCode+' / '+row.farm.city,row.farm.planCode+' · '+row.farm.estimatedHeadCount+' رأس',new Intl.DateTimeFormat('ar-AE',{dateStyle:'short'}).format(new Date(row.createdAt)),{pending:'بانتظار الاعتماد',approved:'معتمد',rejected:'غير فعال'}[row.state]])line.append(node('td',text));
    const cell=node('td');
    if(row.state==='pending')for(const [kind,title]of [['approve','اعتماد وتفعيل'],['reject','رفض']])action(cell,title,()=>{
     decision.open(title,kind==='approve'?'تفعيل الحساب':'تأكيد الرفض',body=>{
      body.append(node('p',`${row.name} · ${row.farm.name}`));
      if(kind==='approve'){
       field(body,'تاريخ انتهاء الفترة المجانية الممنوحة','through',{type:'date',required:true,value:new Date(Date.now()+30*86400000).toISOString().slice(0,10),min:new Date(Date.now()+86400000).toISOString().slice(0,10)});
       body.append(node('p','اعتماد يدوي للتجربة فقط. وسيلة الاتصال تبقى غير موثّقة، ولا تُسجّل أي دفعة.','hint'));
      }else body.append(node('p','يبقى الطلب غير فعال ولا يُنشأ له حساب مزرعة.'));
     },async controls=>{
      await api('/decision',{id:row.id,action:kind,...(kind==='approve'?{through:controls.through.value}:{})});
      dialog.dialog.close();await load(currentAdmin);await onChanged();notify(kind==='approve'?'تم اعتماد الحساب وتفعيله.':'تم رفض الطلب.');
     });
    });
    line.append(cell);tbody.append(line);
   }
   table.append(tbody);wrap.append(table);body.append(wrap);
  });
 }
 button.addEventListener('click',()=>void open().catch(e=>notify(e.message)));
 async function load(admin){currentAdmin=admin;button.hidden=admin?.role!=='owner';if(button.hidden){dialog.dialog.close();decision.dialog.close();return;}const requests=await rows();button.textContent=`طلبات التسجيل · ${requests.filter(r=>r.state==='pending').length}`;}
 return {load};
}
