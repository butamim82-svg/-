import {readdir} from 'node:fs/promises';
import {migrate,schemaVersion} from './database.mjs';

export async function requiredSchemaVersion(){
 const files=await readdir(new URL('../migrations-postgresql/',import.meta.url));
 return Math.max(60,...files.filter(f=>/^\d{3,}_[a-z0-9_]+\.sql$/.test(f)).map(f=>Number(f.split('_')[0])));
}
// Production web/CLI credentials verify the schema, but never perform DDL.
export async function prepareRuntimeDatabase(db,config){
 if(config.migrateOnStart!==false)return migrate(db);
 const required=await requiredSchemaVersion();
 try{if(await schemaVersion(db)!==required)throw Error('schema_mismatch');}
 catch{throw Error('Database schema is not ready; run the release migration with the migration account');}
 if(config.closedPilot){
  const role=await db.prepare(`SELECT rolsuper,rolcreatedb,rolcreaterole,rolreplication,rolbypassrls,
   has_schema_privilege(current_user,current_schema(),'CREATE') AS schema_create,
   has_schema_privilege(current_user,'public','CREATE') AS public_create,
   has_database_privilege(current_user,current_database(),'CREATE') AS database_create
   FROM pg_roles WHERE rolname=current_user`).get();
  if(!role||Object.values(role).some(Boolean))throw Error('The pilot must use its limited runtime database account');
 }
 return false;
}
