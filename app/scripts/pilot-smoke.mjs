// Run against the hosted pilot after DNS/TLS/mail setup; never bypass certificate checks.
import {randomUUID} from 'node:crypto';
const input=process.argv[2],url=new URL(input);
if(url.protocol!=='https:'||url.href!==url.origin+'/'||url.username||url.password)throw Error('Specify the pilot HTTPS origin');
const checks=[],check=(name,ok)=>{checks.push({name,ok});if(!ok)throw Error(name);};
try{
 const request=(path,options={})=>fetch(new URL(path,url),{...options,redirect:'manual',signal:AbortSignal.timeout(15000)});
 const health=await request('/api/health');check('health',health.status===200&&(await health.json()).status==='ok');
 check('https_headers',health.headers.get('strict-transport-security')?.includes('max-age=')&&health.headers.get('x-content-type-options')==='nosniff');
 for(const path of ['/landing/','/','/platform-admin.html'])check('page:'+path,(await request(path)).status===200);
 const meta=await (await request('/api/meta')).json();check('invitation_runtime',meta.closedPilot===true&&meta.localDemo===false);
 for(const path of ['/.env','/app/var/postgresql-local.json','/platform-admin-preview.html','/platform-admin-preview.js','/onboarding-preview.html','/onboarding-preview.js','/api/local-platform-health'])check('private:'+path,(await request(path)).status===404);
 const denied=await request('/api/auth/register',{method:'POST',headers:{Origin:url.origin,'Content-Type':'application/json','X-Alhadeera-Request':'1'},body:JSON.stringify({email:randomUUID()+'@example.test',displayName:'اختبار منع التسجيل العام',password:'Synthetic-only#2026'})});
 check('registration_requires_invitation',denied.status===403&&(await denied.json()).error==='invitation_required');
 console.log(JSON.stringify({ok:true,checks},null,2));
}catch{console.error(JSON.stringify({ok:false,checks},null,2));process.exitCode=1;}
