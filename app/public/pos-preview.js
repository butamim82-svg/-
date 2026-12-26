import { createPosWorkspace } from './pos-workspace.js';
import { reservationExamples } from './pos-reservation-examples.js';
import { createSaleReceipt } from './sale-receipt.js';

const id = (number) => `00000000-0000-4000-8000-${String(number).padStart(12,'0')}`;
const products = [
  ['حليب طازج', 'لتر واحد', 1800, 24, 'l'], ['جبن طازج', '500 جرام', 3500, 12, 'kg'],
  ['لبن', 'لتر واحد', 1600, 18, 'l'], ['سمن', '500 جرام', 6000, 9, 'kg'],
  ['لحم ضأن', '500 جرام', 4000, 10, 'kg'], ['لحم مفروم', '500 جرام', 3200, 8, 'kg'],
].map(([name, description, priceFils, available, unit], index) => ({ name, description, priceFils, unit,
  remaining: available * 1000, batchId: id(index + 1), productId: id(index + 10), packaging: 'عبوة', species: 'sheep' }));
const animals = [{ animalId: id(42), batchId: id(42), productId: null, name: 'ضأن نعيمي', code: 'A-0042', species: 'sheep', breed: 'نعيمي',
  weightGrams: 48000, weightDate: '2026-11-05', priceFils: 95000, remaining: 1000, packaging: 'رأس' },
{ animalId: id(43), batchId: id(43), productId: null, name: 'ماعز بلدي', code: 'A-0043', species: 'goat', breed: 'بلدي',
  weightGrams: 37000, weightDate: '2026-11-04', priceFils: 78000, remaining: 1000, packaging: 'رأس' }];
const saleItem=(product,quantity=1000)=>({name:product.name,species:product.species,unit:product.packaging??product.unit,
  quantity,priceFils:product.priceFils,total:Math.round(product.priceFils*quantity/1000),
  ...(product.animalId ? {animalCode:product.code} : product.unit === 'l'
    ? {contentMilli:1000,contentUnit:'l'} : {contentMilli:500000,contentUnit:'g'})});
const receipts=[
  {id:id(142),number:'SL-00042',date:'2026-11-06T08:00:00Z',license:'CN-0000000',taxId:'100000000000001',
    customer:{name:'حسن المزروعي',phone:'+971 50 ••• 0101'},items:[saleItem(products[0],2000),saleItem(animals[0]),saleItem(products[1])]},
  {id:id(143),number:'SL-00043',date:'2026-11-05T09:00:00Z',customer:{name:'محمد الكتبي',phone:'+971 50 ••• 0102'},items:[saleItem(animals[0])]},
  {id:id(144),number:'SL-00044',date:'2026-11-04T10:00:00Z',customer:{name:'سارة النعيمي',phone:'+971 50 ••• 0103'},items:[saleItem(products[1])]},
  {id:id(145),number:'SL-00045',date:'2026-11-03T11:00:00Z',customer:{name:'أحمد العامري',phone:'+971 50 ••• 0104'},items:[saleItem(products[0])]},
  {id:id(146),number:'SL-00046',date:'2026-11-07T08:00:00Z',customer:{name:'عميل التجربة',phone:'+971 50 ••• 0105'},items:[saleItem(products[3],2000),saleItem(products[2],3000)]},
].map(row=>{const subtotal=row.items.reduce((sum,item)=>sum+item.total,0);const tax=Math.round(subtotal*.05);
  return {...row,subtotal,tax,total:subtotal+tax,taxRate:500,currency:'AED',payment:'cash',
    farm:'مزرعة النخيل',site:'الخوانيج، دبي',outlet:'منفذ المزرعة الرئيسي',actor:'خالد المهيري',contactEmail:'sales@farm.example'};});
const demoReturns=['requested','approved','received','refunded'].map((state,index)=>({
  id:id(242+index),saleId:receipts[index].id,sale:receipts[index],reason:['تسرب في عبوة الحليب','إعادة الحيوان بعد قبول الطلب','عبوة جبن غير مناسبة','مرتجع مكتمل للتجربة'][index],
  amount:[1890,99750,3675,1890][index],state,revision:1,createdAt:'2026-11-07T09:00:00Z',
  lines:[{line:1,quantity:1000,canRestock:index===2,...(index===1?{animalId:animals[0].animalId,sex:'male'}:{})}],events:[],
}));
const demoReturnContext={rows:demoReturns,canReview:true,pens:[{id:id(333),name:'حجر الاستقبال · الضأن',species:'sheep',sex:'mixed'}]};
for(const row of demoReturns){
  const steps=['requested','approved','received','refunded'];
  row.events=steps.slice(0,steps.indexOf(row.state)+1).map(state=>({state,actor:'فريق المزرعة · مثال تجريبي',recordedAt:row.createdAt,details:{}}));
}
let timeout;
function notify(text) {
  const toast = document.getElementById('pos-toast'); toast.textContent = text; toast.hidden = false;
  clearTimeout(timeout); timeout = setTimeout(() => { toast.hidden = true; }, 5000);
}
const receipt = createSaleReceipt({ preview: true });
const initialTab = location.hash.slice(1);
const workspace = createPosWorkspace(document.getElementById('pos-preview'), {
  preview: true, notify, reservations: reservationExamples, initialTab: initialTab === 'invoice' ? 'invoices' : initialTab,
  onTabChange:tab=>history.replaceState(null,'',`#${tab}`),
  onClose: () => { location.href = '/owner-preview.html'; },
  onCheckout: async () => { notify('هذه معاينة للتصميم؛ لم يُحفظ بيع أو يُخصم مخزون.'); return false; },
  onReceipt: receipt.open,
  onReadReturns:async()=>demoReturnContext,
  onPreviewReturnCreate:async({sale,lines,reason})=>{
    if(demoReturns.some(row=>row.saleId===sale.id&&['requested','approved','received'].includes(row.state)))throw new Error('لهذه الفاتورة طلب مرتجع مفتوح بالفعل.');
    let subtotal=0;
    for(const line of lines){
      const item=sale.items[line.line-1];
      const previous=demoReturns.filter(row=>row.saleId===sale.id&&row.state==='refunded').flatMap(row=>row.lines).filter(row=>row.line===line.line).reduce((sum,row)=>sum+row.quantity,0);
      if(line.quantity+previous>item.quantity)throw new Error('الكمية تتجاوز المباع بعد احتساب المرتجع السابق.');
      subtotal+=Math.round(item.priceFils*line.quantity/1000);
    }
    demoReturns.unshift({id:crypto.randomUUID(),saleId:sale.id,sale,lines:lines.map(row=>({...row,canRestock:true})),reason,
      amount:subtotal+Math.round(subtotal*sale.taxRate/10000),state:'requested',revision:1,createdAt:new Date().toISOString(),events:[]});
  },
  onPreviewReturnAdvance:async(row,action)=>{
    const allowed={requested:['approved','rejected'],approved:['received'],received:['refunded']};
    if(!allowed[row.state]?.includes(action.state))throw new Error('أكمل الخطوة السابقة أولًا.');
    if(action.state==='rejected'&&action.note.trim().length<4)throw new Error('اذكر سبب الرفض.');
    if(action.state==='received'&&row.lines.some(line=>line.animalId&&!action.inspection.find(item=>item.line===line.line)?.penId))throw new Error('اختر حجر استقبال للحيوان.');
    if(action.state==='refunded'&&!['cash','card','transfer'].includes(action.payment))throw new Error('اختر طريقة رد المبلغ.');
    row.state=action.state;row.revision++;row.events.push({state:action.state,actor:'مدير المزرعة · مثال تجريبي',recordedAt:new Date().toISOString(),details:action});
  },
});
workspace.update({ items: [...products, ...animals], currency: 'AED', taxRate: 500, canPrice: true,
  receipts, outlet: { name: 'منفذ المزرعة الرئيسي' } }, { name: 'مزرعة الحظيرة · مثال تجريبي' });
if (initialTab === 'invoice') receipt.open(receipts[0]);
window.addEventListener('hashchange',()=>{const tab=location.hash.slice(1);if(['sale','reservations','invoices','returns'].includes(tab))workspace.showTab(tab);});
