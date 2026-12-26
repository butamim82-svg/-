import {isMainModule,createEnvironmentFiles,loadPrivateEnvironment,validatePilotEnvironment,grantsSql,pilotDatabase,pilotSchema,ownerRole,webRole,privateDirectory} from './pilot-deployment.mjs';
import {spawn} from 'node:child_process';
import {readConfig} from '../src/config.mjs';
import {openDatabase,migrate} from '../src/database.mjs';
import {initializeTrialProtection} from '../src/trial-protection.mjs';
export function peerPostgres(sql){return new Promise((resolve,reject)=>{
 const child=spawn('runuser',['-u','postgres','--','psql','--no-psqlrc','--set','ON_ERROR_STOP=on','--dbname','postgres'],{stdio:['pipe','ignore','pipe'],windowsHide:true});
 child.stderr.resume();child.on('error',()=>reject(Error('postgres_peer_command_failed')));child.on('close',code=>code===0?resolve():reject(Error('postgres_peer_command_failed')));child.stdin.on('error',()=>{});child.stdin.end(sql);
});}
async function main(){
 if(process.platform!=='linux'||process.getuid?.()!==0)throw Error('Run this command as root on the dedicated Linux pilot host');
 const [command,...args]=process.argv.slice(2);
 if(command==='prepare'){
  if(args.length!==2)throw Error('Use prepare https://pilot.example.com admin.example.com');
  console.log(JSON.stringify(await createEnvironmentFiles(privateDirectory,{origin:args[0],adminDomain:args[1]})));return;
 }
 const env=await loadPrivateEnvironment();validatePilotEnvironment(env,{mail:command==='check'});
 if(command==='check'){console.log(JSON.stringify(validatePilotEnvironment(env)));return;}
 const owner=await loadPrivateEnvironment('migration.env'),url=new URL(owner.ALHADEERA_DATABASE_URL);
 // Runtime changes to mail/origin are shared; the owner file supplies only its DB authority.
 if(url.hostname!=='127.0.0.1'||url.pathname!=='/'+pilotDatabase||decodeURIComponent(url.username)!==ownerRole||!/^[A-Za-z0-9_-]{43}$/.test(url.password))throw Error('migration_database_binding_invalid');
 if(command==='init-db'){
  const web=new URL(env.ALHADEERA_DATABASE_URL),quote=s=>"'"+s.replaceAll("'","''")+"'";
  await peerPostgres(`SELECT pg_advisory_lock(17461061);
 DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_database WHERE datname='${pilotDatabase}') OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('${ownerRole}','${webRole}')) THEN RAISE EXCEPTION 'pilot_target_already_exists'; END IF; END $$;
 CREATE ROLE ${ownerRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${quote(url.password)};
 CREATE ROLE ${webRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${quote(web.password)};
 CREATE DATABASE ${pilotDatabase} OWNER ${ownerRole} TEMPLATE template0;
 REVOKE ALL ON DATABASE ${pilotDatabase} FROM PUBLIC;
 GRANT CONNECT ON DATABASE ${pilotDatabase} TO ${webRole};`);
  console.log(JSON.stringify({created:pilotDatabase,existingData:'refused'}));return;
 }
 if(command!=='migrate')throw Error('Use prepare | check | init-db | migrate');
 const config=await readConfig({...env,ALHADEERA_DATABASE_URL:owner.ALHADEERA_DATABASE_URL});
 const db=openDatabase(config.databaseUrl,{schema:pilotSchema});
 try{await migrate(db);await db.exec(grantsSql());await initializeTrialProtection(db,env.ALHADEERA_TRIAL_HMAC_KEY);console.log(JSON.stringify({migrated:true,schema:pilotSchema}));}finally{await db.close();}
}
if(await isMainModule(import.meta.url))await main().catch(()=>{console.error('Pilot host operation failed; verify the dedicated host prerequisites, protected settings, target existence and database permissions.');process.exitCode=1;});
