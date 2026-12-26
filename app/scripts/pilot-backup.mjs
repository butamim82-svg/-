import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile,mkdir,mkdtemp,rename,chmod,chown,stat,lstat,realpath,rm} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {isMainModule,loadPrivateEnvironment,validatePilotEnvironment,stateDirectory,privateDirectory,pilotDatabase,pilotSchema,ownerRole,quoteIdentifier,sha256,verifyRelease} from './pilot-deployment.mjs';
import {peerPostgres} from './pilot-host.mjs';
import {captureSystemBackup,fullSnapshotId,pilotUnitNames,saveResticFiles} from './pilot-system-backup.mjs';
const execute=promisify(execFile),identifier=name=>{if(!/^[a-z][a-z0-9_]{0,62}$/.test(name))throw Error('invalid_backup_identifier');return quoteIdentifier(name);};
const localRepository=path.join(stateDirectory,'restic-repository');
const snapshotTag='alhadeera-pilot';
const archiveName=/^alhadeera-[0-9TZ-]+\.dump$/;
export function postgresEnvironment(connectionString){const u=new URL(connectionString);if(!['postgres:','postgresql:'].includes(u.protocol))throw Error('invalid_backup_connection');return {...process.env,PGHOST:u.hostname,PGPORT:u.port||'5432',PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password),PGDATABASE:u.pathname.slice(1)};}
export async function databaseFingerprints(client,schema){
 const tables=(await client.query('SELECT tablename FROM pg_tables WHERE schemaname=$1 ORDER BY tablename',[schema])).rows,result={};
 for(const {tablename}of tables){const q=`SELECT COUNT(*) AS count,md5(COALESCE(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text COLLATE "C"),'')) AS digest FROM ${identifier(schema)}.${identifier(tablename)} t`;
  const row=(await client.query(q)).rows[0];result[tablename]={count:Number(row.count),digest:row.digest};
 }return result;
}
export async function createDatabaseBackup({connectionString,schema,directory,pgDump='pg_dump',releaseId}){
 identifier(schema);await mkdir(directory,{recursive:true,mode:0o750});
 const archive=path.join(directory,'alhadeera-'+new Date().toISOString().replaceAll(/[:.]/g,'-')+'.dump'),client=new pg.Client({connectionString});await client.connect();
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const snapshot=(await client.query('SELECT pg_export_snapshot() AS snapshot')).rows[0].snapshot;
  await execute(pgDump,['--format=custom','--no-owner','--no-acl','--schema',schema,'--snapshot',snapshot,'--file',archive],{env:postgresEnvironment(connectionString),windowsHide:true,timeout:120000,maxBuffer:1048576});await chmod(archive,0o600);
  const metadata={kind:'alhadeera-pilot-backup',version:1,createdAt:new Date().toISOString(),schema,archive,sha256:sha256(await readFile(archive)),tables:await databaseFingerprints(client,schema),...(releaseId?{releaseId}:{})};
  await writeFile(archive+'.json',JSON.stringify(metadata,null,2),{flag:'wx',mode:0o600});return metadata;
 }finally{await client.query('ROLLBACK').catch(()=>{});await client.end();}
}
export async function verifyDatabaseBackup({connectionString,metadata,createDatabase,dropDatabase,pgRestore='pg_restore'}){
 if(metadata.kind!=='alhadeera-pilot-backup'||metadata.version!==1||!metadata.tables||!Object.keys(metadata.tables).length||sha256(await readFile(metadata.archive))!==metadata.sha256)throw Error('backup_integrity_failed');
 identifier(metadata.schema);for(const table of Object.keys(metadata.tables))identifier(table);
 const database='alhadeera_restore_'+randomUUID().replaceAll('-','');let created=false,copy;
 try{
  await createDatabase(database);created=true;const url=new URL(connectionString);url.pathname='/'+database;
  copy=new pg.Client({connectionString:url.href});await copy.connect();
  await copy.query('REVOKE ALL ON DATABASE '+identifier(database)+' FROM PUBLIC');await copy.query('CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public');
  await execute(pgRestore,['--exit-on-error','--single-transaction','--no-owner','--no-acl','--dbname',database,metadata.archive],{env:postgresEnvironment(url.href),windowsHide:true,timeout:120000,maxBuffer:1048576});
  const actual=await databaseFingerprints(copy,metadata.schema);if(JSON.stringify(actual)!==JSON.stringify(metadata.tables))throw Error('backup_restoration_mismatch');
  if(Number((await copy.query('SELECT COUNT(*) AS count FROM pg_constraint WHERE connamespace=$1::regnamespace AND NOT convalidated',[metadata.schema])).rows[0].count))throw Error('backup_constraint_failure');
  return {verified:true,tables:Object.keys(actual).length,rows:Object.values(actual).reduce((n,t)=>n+t.count,0)};
 }finally{await copy?.end();if(created){if(!/^alhadeera_restore_[a-f0-9]{32}$/.test(database))throw Error('invalid_restore_target');await dropDatabase(database);}}
}

export async function saveResticSnapshot(runRestic,metadata){
 return saveResticFiles(runRestic,snapshotTag,[metadata.archive,metadata.archive+'.json']);
}

export async function verifyResticSnapshot(runRestic,{directory,snapshot,metadata,...restoreOptions}){
 if(!fullSnapshotId.test(snapshot??'')||!path.isAbsolute(metadata.archive)||!archiveName.test(path.basename(metadata.archive)))throw Error('backup_snapshot_invalid');
 const target=await mkdtemp(path.join(directory,'restore-stage-'));
 try{
  const archivePath=metadata.archive;
  await runRestic(['restore',snapshot,'--target',target,'--include',archivePath,'--include',archivePath+'.json']);
  const archive=path.join(await realpath(target),path.relative(path.parse(archivePath).root,archivePath));
  if((await realpath(archive))!==archive||(await realpath(archive+'.json'))!==archive+'.json')throw Error('backup_restored_path_invalid');
  const restoredMetadata=JSON.parse(await readFile(archive+'.json','utf8'));
  if(JSON.stringify(restoredMetadata)!==JSON.stringify(metadata))throw Error('backup_manifest_mismatch');
  return await verifyDatabaseBackup({...restoreOptions,metadata:{...restoredMetadata,archive}});
 }finally{await rm(target,{recursive:true,force:true});}
}

async function resticConfiguration(){
 const env=await loadPrivateEnvironment('backup.env');
 const offsite=/^(?:sftp:|s3:https:\/\/)/.test(env.RESTIC_REPOSITORY??'');
 if((!offsite&&env.RESTIC_REPOSITORY!==localRepository)||env.RESTIC_PASSWORD_FILE!==privateDirectory+'/restic-password')throw Error('backup_repository_required');
 const password=await lstat(env.RESTIC_PASSWORD_FILE);
 if(!password.isFile()||password.uid!==0||(password.mode&0o077)!==0)throw Error('backup_password_permissions_invalid');
 if(!offsite){
  await mkdir(localRepository,{mode:0o700,recursive:true});
  const repository=await lstat(localRepository);
  if(!repository.isDirectory()||repository.uid!==0||(repository.mode&0o077)!==0||await realpath(localRepository)!==localRepository)throw Error('backup_repository_permissions_invalid');
 }
 return {offsite,run:args=>execute('restic',args,{env:{...process.env,...env},windowsHide:true,timeout:300000,maxBuffer:4*1048576})};
}

async function report(name,value){const target=stateDirectory+'/'+name,temp=target+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(value,null,2),{flag:'wx',mode:0o600});const group=(await stat(stateDirectory)).gid;await chown(temp,0,group);await chmod(temp,0o640);await rename(temp,target);}

async function backupInstalledSystem() {
 const releaseRoot=await realpath(fileURLToPath(new URL('../../',import.meta.url)));
 const release=await verifyRelease(releaseRoot);
 const repository=await resticConfiguration();
 const pointer='system-backup-current.json';
 const previous=await readFile(path.join(stateDirectory,pointer),'utf8').then(JSON.parse).catch(error=>{
  if(error.code!=='ENOENT')throw error;
  return null;
 });
 const settingsFiles=[...['runtime.env','migration.env','backup.env','restic-password'].map(name=>path.join(privateDirectory,name)),
  '/etc/caddy/Caddyfile',...pilotUnitNames.map(name=>path.join('/etc/systemd/system',name))];
 const {changed,...result}=await captureSystemBackup(repository.run,{releaseRoot,releaseId:release.releaseId,releaseFiles:release.files,settingsFiles,previous});
 if(changed)await report(pointer,{...result,createdAt:new Date().toISOString(),offsite:repository.offsite});
 console.log(JSON.stringify({systemBackup:changed?'saved':'unchanged',releaseId:result.releaseId,files:result.files,offsite:repository.offsite}));
}

async function main(){
 if(process.platform!=='linux'||process.getuid?.()!==0)throw Error('Protected backup operator required');
 const [command]=process.argv.slice(2);
 if(command==='system')return backupInstalledSystem();
 const env=await loadPrivateEnvironment();validatePilotEnvironment(env,{mail:false});const owner=await loadPrivateEnvironment('migration.env'),u=new URL(owner.ALHADEERA_DATABASE_URL);
 if(u.hostname!=='127.0.0.1'||u.pathname!=='/'+pilotDatabase||decodeURIComponent(u.username)!==ownerRole)throw Error('backup_database_binding_invalid');
 const directory=stateDirectory+'/backups';await mkdir(directory,{recursive:true,mode:0o750});
 if((await lstat(directory)).isSymbolicLink()||(await stat(directory)).uid!==0||await realpath(directory)!==directory)throw Error('backup_directory_invalid');
 await chown(directory,0,(await stat(stateDirectory)).gid);
 const startedAt=new Date().toISOString();let stage='dump';
 if(command==='init-repository'){
  const repository=await resticConfiguration();
  await repository.run(['init']);console.log(JSON.stringify({repositoryInitialized:true,offsite:repository.offsite}));return;
 }
 try{
  await report('backup-last-attempt.json',{schema:pilotSchema,state:'running',stage,startedAt});
  const repository=await resticConfiguration();
  if(command==='create'){
   const staging=await mkdtemp(path.join(directory,'backup-stage-'));
   try{
    const releaseId=path.basename(await realpath(fileURLToPath(new URL('../../',import.meta.url))));
    const metadata=await createDatabaseBackup({connectionString:owner.ALHADEERA_DATABASE_URL,schema:pilotSchema,directory:staging,releaseId});
    const bytes=(await stat(metadata.archive)).size;
    stage='snapshot';
    const snapshot=await saveResticSnapshot(repository.run,metadata);
    stage='report';
    await report('backup-current.json',{metadata,snapshot,bytes,offsite:repository.offsite});
    await report('backup-last-attempt.json',{schema:pilotSchema,state:'ok',stage,startedAt,finishedAt:new Date().toISOString(),offsite:repository.offsite});
    console.log(JSON.stringify({backedUp:true,offsite:repository.offsite,snapshot,archive:path.basename(metadata.archive)}));return;
   }finally{await rm(staging,{recursive:true,force:true});}
  }
  if(command!=='verify')throw Error('Use create | system | verify');
  const pointer=stateDirectory+'/backup-current.json';if((await lstat(pointer)).isSymbolicLink()||(await stat(pointer)).uid!==0)throw Error('backup_pointer_invalid');
  const {metadata,snapshot,bytes,offsite}=JSON.parse(await readFile(pointer,'utf8'));
  if(offsite!==repository.offsite||metadata?.schema!==pilotSchema||!Number.isSafeInteger(bytes)||bytes<1||!archiveName.test(path.basename(metadata.archive))||
    path.dirname(path.dirname(metadata.archive))!==directory||!path.basename(path.dirname(metadata.archive)).startsWith('backup-stage-'))throw Error('backup_pointer_invalid');
  stage='restore';const restore=await verifyResticSnapshot(repository.run,{connectionString:owner.ALHADEERA_DATABASE_URL,directory,snapshot,metadata,createDatabase:async name=>{
   if(!/^alhadeera_restore_[a-f0-9]{32}$/.test(name))throw Error('invalid_restore_target');
   await peerPostgres(`CREATE DATABASE ${identifier(name)} OWNER ${identifier(ownerRole)} TEMPLATE template0;`);
  },dropDatabase:name=>peerPostgres('DROP DATABASE '+identifier(name)+' WITH (FORCE)')});
  stage='report';
  const finishedAt=new Date().toISOString();
  await report('backup-restore-report.json',{createdAt:metadata.createdAt,verifiedAt:finishedAt,schema:pilotSchema,archive:path.basename(metadata.archive),sha256:metadata.sha256,bytes,snapshot,offsite,restore});
  await report('backup-last-attempt.json',{schema:pilotSchema,state:'ok',stage,startedAt,finishedAt,verified:true,offsite});
  console.log(JSON.stringify({restore,offsite,snapshot}));
 }catch{await report('backup-last-attempt.json',{schema:pilotSchema,state:'failed',stage,startedAt,finishedAt:new Date().toISOString()});throw Error('pilot_backup_failed');}
}
if(await isMainModule(import.meta.url))await main().catch(()=>{console.error('Pilot backup failed; check private settings, permissions, tools and encrypted offsite connectivity.');process.exitCode=1;});
