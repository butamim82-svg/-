import {createSubscriptionWorkspace} from './subscription-workspace.js';
import {requestJSON,node} from './operation-dialog.js';
const $=id=>document.getElementById(id),date=value=>new Intl.DateTimeFormat('ar-AE',{dateStyle:'medium',timeZone:'Asia/Dubai'}).format(new Date(value));
let farm,loading=false;
const notify=text=>{$('return-message').textContent=text;};
const workspace=createSubscriptionWorkspace(()=>farm,notify,()=>{},{recovery:true});
async function refresh(){if(loading)return;loading=true;try{
 const response=await fetch('/api/account/subscription',{cache:'no-store'});if(response.status===401){location.replace('/?view=login');return;}
 const data=await response.json();if(!response.ok)throw Error('تعذر تحميل الاشتراك الآن. أعد تحميل الصفحة للمحاولة.');
 const current=data.farms[0];if(!current){location.replace('/');return;}
 if(!['read_only','stopped'].includes(current.status)&&!current.dataDeletedAt){location.replace('/owner-preview.html');return;}
 farm={...current,role:'owner'};$('return-card').setAttribute('aria-busy','false');
 $('return-status').textContent=current.name;$('return-title').textContent=current.status==='read_only'?'واصل العمل في مزرعتك.':'حسابك موجود. عد إلى مزرعتك.';
 $('return-copy').textContent=current.status==='read_only'?'انتهى الاشتراك، وما زالت القراءة وتنزيل السجلات متاحة خلال المهلة. اختر باقة لاستئناف العمل.':'انتهت مهلة الوصول إلى سجلات المزرعة. اختر الباقة المناسبة لاستئناف الخدمة؛ لا تحتاج إلى إنشاء حساب آخر.';
 $('return-dates').replaceChildren(node('span',`انتهاء الاشتراك: ${date(current.endsAt)}`),node('span',`نهاية مهلة القراءة: ${date(current.readOnlyEndsAt)}`));
 $('return-data-note').textContent=current.dataDeletedAt?'حُذفت التفاصيل التشغيلية المستحقة؛ تبقى الاستثناءات والسجلات المرتبطة اللازمة وفق السياسة. الاشتراك الجديد يبدأ ببيانات جديدة ولا يسترجع المحذوف.':'لم يُسجّل حذف فعلي للبيانات التشغيلية. تستعاد إمكانية العمل بعد تفعيل الاشتراك، وفق سياسة الاحتفاظ والاستثناءات.';
 $('return-subscribe').hidden=false;
}catch(error){notify(error.message);$('return-card').setAttribute('aria-busy','false');}finally{loading=false;}}
$('return-subscribe').addEventListener('click',async()=>{const button=$('return-subscribe');button.disabled=true;try{$('settings-subscription-panel').hidden=false;await workspace.load();$('subscription-workspace').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth',block:'start'});}finally{button.disabled=false;}});
$('return-logout').addEventListener('click',async()=>{try{await requestJSON('/api/auth/logout',{});location.replace('/?view=login');}catch{notify('تعذر تسجيل الخروج. أعد المحاولة.');}});
await refresh();setInterval(()=>{if(!document.hidden&&navigator.onLine)void refresh();},30000);
