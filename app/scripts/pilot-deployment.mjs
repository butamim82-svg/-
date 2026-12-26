// Shared by deployment commands and isolated acceptance tests. No local DB fallback.
import {randomBytes,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,stat,realpath} from 'node:fs/promises';
import path from 'node:path';
import {parseEnv} from 'node:util';
import {fileURLToPath} from 'node:url';
// Deployments use an atomic /current symlink. Node resolves import.meta.url to
// the release path, while argv may retain /current; comparing them raw is a no-op.
export async function isMainModule(url,entry=process.argv[1]){
 if(!entry)return false;
 try{return await realpath(fileURLToPath(url))===await realpath(entry);}catch{return false;}
}
export const pilotDatabase='alhadeera_pilot',pilotSchema='pilot',ownerRole='alhadeera_pilot_owner',webRole='alhadeera_pilot_web';
export const privateDirectory='/etc/alhadeera-pilot',stateDirectory='/var/lib/alhadeera-pilot';
const token=()=>randomBytes(32).toString('base64url');
export const quoteIdentifier=s=>'"'+s.replaceAll('"','""')+'"';
export function validatePilotEnvironment(env,{mail=true}={}){
 if(env.NODE_ENV!=='production'||env.ALHADEERA_LOCAL_DEMO!=='0'||env.ALHADEERA_CLOSED_PILOT!=='1'||env.ALHADEERA_HOST!=='127.0.0.1'||env.ALHADEERA_PORT!=='4189'||env.ALHADEERA_MIGRATE_ON_START!=='0'||env.ALHADEERA_RETENTION_EXECUTION!=='disabled'||env.ALHADEERA_TEST_DATABASE_URL)throw Error('pilot_runtime_flags_invalid');
 const origin=new URL(env.ALHADEERA_PUBLIC_ORIGIN);
 if(origin.protocol!=='https:'||origin.href!==origin.origin+'/'||origin.username||origin.password||origin.port||!/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(origin.hostname))throw Error('pilot_origin_invalid');
 const db=new URL(env.ALHADEERA_DATABASE_URL);
 if(!['postgres:','postgresql:'].includes(db.protocol)||db.hostname!=='127.0.0.1'||db.port!=='5432'||db.search||db.pathname!=='/'+pilotDatabase||decodeURIComponent(db.username)!==webRole||!db.password||env.ALHADEERA_PG_SCHEMA!==pilotSchema)throw Error('pilot_database_binding_invalid');
 if(!/^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(env.ALHADEERA_ADMIN_DOMAIN??''))throw Error('pilot_admin_domain_invalid');
 for(const key of ['ALHADEERA_ADMIN_KEY','ALHADEERA_TRIAL_HMAC_KEY'])if(!/^[A-Za-z0-9_-]{43}$/.test(env[key]??''))throw Error('pilot_keys_required');
 if(env.ALHADEERA_ADMIN_KEY===env.ALHADEERA_TRIAL_HMAC_KEY)throw Error('pilot_keys_must_differ');
 if(env.ALHADEERA_RUNTIME_DIRECTORY!==stateDirectory||!env.ALHADEERA_PDF_BROWSER_PATH?.startsWith('/'))throw Error('pilot_paths_invalid');
 const approval=env.ALHADEERA_PILOT_REGISTRATION==='approval';
 if(env.ALHADEERA_PILOT_REGISTRATION&&!['invitation','approval'].includes(env.ALHADEERA_PILOT_REGISTRATION))throw Error('pilot_registration_invalid');
 if(mail&&!approval&&(!env.ALHADEERA_SMTP_HOST||!env.ALHADEERA_SMTP_FROM||!['465','587'].includes(env.ALHADEERA_SMTP_PORT)))throw Error('pilot_mail_required');
 return {origin:origin.origin,database:pilotDatabase,schema:pilotSchema,invitationOnly:!approval,...(approval?{ownerApprovalRequired:true}:{}),deletionEnabled:false};
}
export function environmentFiles({origin,adminDomain}){
 const password=token(),ownerPassword=token(),base={NODE_ENV:'production',ALHADEERA_LOCAL_DEMO:'0',ALHADEERA_CLOSED_PILOT:'1',ALHADEERA_HOST:'127.0.0.1',ALHADEERA_PORT:'4189',ALHADEERA_PUBLIC_ORIGIN:origin,ALHADEERA_DATABASE_URL:`postgresql://${webRole}:${password}@127.0.0.1:5432/${pilotDatabase}`,ALHADEERA_PG_SCHEMA:pilotSchema,ALHADEERA_ADMIN_DOMAIN:adminDomain,ALHADEERA_ADMIN_KEY:token(),ALHADEERA_TRIAL_HMAC_KEY:token(),ALHADEERA_MIGRATE_ON_START:'0',ALHADEERA_RETENTION_EXECUTION:'disabled',ALHADEERA_RUNTIME_DIRECTORY:stateDirectory,ALHADEERA_PDF_BROWSER_PATH:'/usr/bin/google-chrome',ALHADEERA_SMTP_HOST:'',ALHADEERA_SMTP_PORT:'587',ALHADEERA_SMTP_FROM:'',ALHADEERA_ACCOUNT_EMAIL_FROM:'',ALHADEERA_SMTP_USER:'',ALHADEERA_SMTP_PASSWORD:''};
 validatePilotEnvironment(base,{mail:false});
 const owner={...base,ALHADEERA_DATABASE_URL:`postgresql://${ownerRole}:${ownerPassword}@127.0.0.1:5432/${pilotDatabase}`};
 return {'runtime.env':base,'migration.env':owner,'backup.env':{RESTIC_REPOSITORY:'',RESTIC_PASSWORD_FILE:privateDirectory+'/restic-password',RESTIC_CACHE_DIR:stateDirectory+'/restic-cache'},'restic-password':token()};
}
export function encodeEnvironment(env){return Object.entries(env).map(([k,v])=>{if(!/^[A-Z][A-Z0-9_]*$/.test(k)||/[\r\n"\\\0]/.test(v))throw Error('unsupported_env_value');return k+'="'+v+'"';}).join('\n')+'\n';}
export async function createEnvironmentFiles(directory,input){
 await mkdir(directory,{recursive:true,mode:0o700});
 const files=environmentFiles(input);
 for(const name of Object.keys(files))try{await stat(path.join(directory,name));throw Error('environment_already_exists');}catch(e){if(e.code!=='ENOENT')throw e;}
 for(const [name,value]of Object.entries(files))await writeFile(path.join(directory,name),typeof value==='string'?value+'\n':encodeEnvironment(value),{flag:'wx',mode:0o600});
 return {created:Object.keys(files),directory};
}
export async function loadPrivateEnvironment(name='runtime.env',directory=privateDirectory){
 if(!['runtime.env','migration.env','backup.env'].includes(name))throw Error('invalid_environment_file');
 const filename=path.join(directory,name),info=await stat(filename);
 if(process.platform!=='win32'&&(info.uid!==0||(info.mode&0o077)!==0))throw Error('environment_permissions_invalid');
 return parseEnv(await readFile(filename,'utf8'));
}
export function grantsSql(schema=pilotSchema,role=webRole,owner=ownerRole){
 for(const name of [schema,role,owner])if(!/^[a-z][a-z0-9_]{0,62}$/.test(name))throw Error('invalid_database_identifier');
 const s=quoteIdentifier(schema),r=quoteIdentifier(role),o=quoteIdentifier(owner);
 return `REVOKE CREATE ON SCHEMA public FROM PUBLIC;
 GRANT USAGE ON SCHEMA public,${s} TO ${r};
 GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${s} TO ${r};
 GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${s} TO ${r};
 GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${s} TO ${r};
 ALTER DEFAULT PRIVILEGES FOR ROLE ${o} IN SCHEMA ${s} GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO ${r};
 ALTER DEFAULT PRIVILEGES FOR ROLE ${o} IN SCHEMA ${s} GRANT USAGE,SELECT ON SEQUENCES TO ${r};
 ALTER DEFAULT PRIVILEGES FOR ROLE ${o} IN SCHEMA ${s} GRANT EXECUTE ON FUNCTIONS TO ${r};`;
}
export const sha256=value=>createHash('sha256').update(value).digest('hex');
export function isReleasePathAllowed(name){
 if(/^app\/public\/vendor\/jsqr-(?:1\.4\.0\.js|LICENSE\.txt)$/.test(name))return true;
 if(name.includes('\\')||name.split('/').some(p=>!p||p==='.'||p==='..'||p.startsWith('.'))||/\.(?:env|dump|db|sqlite|pem|pfx|log)$/i.test(name))return false;
 return /^app\/src\/[a-z0-9-]+\.mjs$/.test(name)||/^app\/migrations-postgresql\/[a-z0-9_]+\.sql$/.test(name)||/^app\/public\/[a-zA-Z0-9_.-]+\.(?:js|css|html|svg|png|webp|jpe?g|gif|ttf|woff2?|ico)$/.test(name)&&!/(?:onboarding-preview|platform-admin-preview|platform-admin-.*-demo)/.test(name)||/^app\/scripts\/pilot-[a-z-]+\.mjs$/.test(name)||/^app\/package(?:-lock)?\.json$/.test(name)||/^preview\/landing\/(?:[a-z0-9-]+\.(?:html|css|js|mjs)|assets\/(?:[a-z0-9.-]+\.(?:png|webp|jpe?g|svg|ttf)|tajawal-license\.txt))$/.test(name)||/^assets\/brand\/alhadeera-logo-(?:approved|night-neon-muted-v3)\.png$/.test(name)||/^deploy\/closed-pilot\/[a-zA-Z0-9_.-]+$/.test(name)||/^docs\/المستندات-والمحتوى\/(?:W01-نصوص-الموقع-العامة|P02-سياسة-خصوصية-المنصة|P03-شروط-الاستخدام-والاشتراك|نماذج-البريد-ورسائل-التواصل)\.md$/.test(name);
}
export async function verifyRelease(directory){
 const root=await realpath(directory),manifest=JSON.parse(await readFile(path.join(root,'release-manifest.json'),'utf8'));
 if(manifest.kind!=='alhadeera-closed-pilot'||manifest.version!==1||!Array.isArray(manifest.files)||manifest.files.length<20)throw Error('invalid_release_manifest');
 const seen=new Set();
 for(const entry of manifest.files){
  if(typeof entry.path!=='string'||!isReleasePathAllowed(entry.path)||path.posix.isAbsolute(entry.path)||seen.has(entry.path)||! /^[a-f0-9]{64}$/.test(entry.sha256))throw Error('invalid_release_path');
  seen.add(entry.path);const full=await realpath(path.join(root,entry.path));
  if(!full.startsWith(root+path.sep)||sha256(await readFile(full))!==entry.sha256)throw Error('release_integrity_failed');
 }
 return manifest;
}
