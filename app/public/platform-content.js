const params=new URLSearchParams(location.search),code=params.get('code')??'about',language=params.get('language')==='en'?'en':'ar',allowed=['about','faq','contact','privacy','terms','landing'];
const title=document.getElementById('public-content-title'),body=document.getElementById('public-content-body'),status=document.getElementById('public-content-status'),link=document.getElementById('public-content-language');document.documentElement.lang=language;document.documentElement.dir=language==='ar'?'rtl':'ltr';link.textContent=language==='ar'?'English':'العربية';link.href='/platform-content.html?'+new URLSearchParams({code,language:language==='ar'?'en':'ar'});
try{if(!allowed.includes(code))throw Error();const response=await fetch('/api/public/content?'+new URLSearchParams({code,language}));if(!response.ok)throw Error();const page=await response.json();title.textContent=page.title;document.title=page.title+' | الحظيرة';status.textContent='';
 // Content is text. Raw HTML, scripts, Markdown links and embedded media never execute.
 if(code==='landing'){const fields=JSON.parse(page.body);renderContentText(body,Object.values(fields).join('\n\n'));}else renderContentText(body,page.body);
 document.getElementById('public-content-version').textContent=(language==='ar'?'الإصدار ':'Version ')+page.version+' · '+new Date(page.publishedAt).toLocaleDateString(language==='ar'?'ar-AE':'en-AE');
}catch{status.textContent=language==='ar'?'هذه الصفحة غير منشورة بهذه اللغة بعد.':'This page is not published in this language yet.';}
import {renderContentText} from './landing/content-view.mjs';
