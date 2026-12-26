// Run only on the dedicated VPS. Does not open a database or start the app.
import {isMainModule,verifyRelease,stateDirectory,privateDirectory} from './pilot-deployment.mjs';
import {mkdir,copyFile,lstat,symlink,rename,chmod,access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {pilotUnitNames} from './pilot-system-backup.mjs';
const exec=promisify(execFile);
async function main(){
 if(process.platform!=='linux'||process.getuid?.()!==0||Number(process.versions.node.split('.')[0])<24)throw Error('Dedicated Linux host, root and Node 24+ required');
 // Operators commonly use umask 077. Published source and npm dependencies must
 // remain readable by the unprivileged service; private paths set stricter modes.
 process.umask(0o022);
 const source=path.resolve(process.argv[2]??fileURLToPath(new URL('../../',import.meta.url))),manifest=await verifyRelease(source);
 let active=false;try{await exec('systemctl',['is-active','--quiet','alhadeera-pilot.service']);active=true;}catch{}if(active)throw Error('Stop the pilot service before switching releases');
 if(!/^[a-zA-Z0-9_.-]+$/.test(manifest.releaseId))throw Error('Invalid release identifier');
 const base='/opt/alhadeera-pilot',release=base+'/releases/'+manifest.releaseId;
 for(const directory of [base,base+'/releases',stateDirectory,privateDirectory]){
  try{if((await lstat(directory)).isSymbolicLink())throw Error('Unexpected installation symlink');}catch(e){if(e.code!=='ENOENT')throw e;}
  const mode=directory===privateDirectory?0o700:directory===stateDirectory?0o750:0o755;
  await mkdir(directory,{recursive:true,mode});await chmod(directory,mode);
 }
 try{await exec('id',['alhadeera-pilot']);}catch{await exec('useradd',['--system','--user-group','--home-dir',stateDirectory,'--shell','/usr/sbin/nologin','alhadeera-pilot']);}
 await exec('chown',['root:alhadeera-pilot',stateDirectory]);await chmod(stateDirectory,0o750);
 await mkdir(stateDirectory+'/runtime',{recursive:true,mode:0o750});await chmod(stateDirectory+'/runtime',0o750);await exec('chown',['alhadeera-pilot:alhadeera-pilot',stateDirectory+'/runtime']);
 await mkdir(release,{mode:0o755});
 for(const file of manifest.files){const target=path.join(release,file.path);await mkdir(path.dirname(target),{recursive:true});await copyFile(path.join(source,file.path),target);await chmod(target,0o644);}
 await copyFile(path.join(source,'release-manifest.json'),release+'/release-manifest.json');
 await exec('npm',['ci','--omit=dev','--omit=optional','--ignore-scripts','--no-audit','--no-fund'],{cwd:release+'/app',env:{...process.env,npm_config_cache:stateDirectory+'/npm-cache'},timeout:180000,maxBuffer:1048576});
 for(const name of pilotUnitNames)await copyFile(release+'/deploy/closed-pilot/'+name,'/etc/systemd/system/'+name);
 // Switching the link is explicit and atomic. Preserve all old releases for rollback.
 const next=base+'/current.new';try{await access(next);throw Error('Pending release switch exists');}catch(e){if(e.code!=='ENOENT')throw e;}
 await symlink(release,next);await rename(next,base+'/current');await exec('systemctl',['daemon-reload']);
 console.log(JSON.stringify({installed:manifest.releaseId,databaseTouched:false,servicesStarted:false,next:'Prepare settings, initialize the fresh pilot database, migrate, configure HTTPS and backups, then start services.'}));
}
if(await isMainModule(import.meta.url))await main().catch(()=>{console.error('Installation stopped. Check prerequisites and release paths; no automatic database changes or cleanup were attempted.');process.exitCode=1;});
