import pg from 'pg';
import {PGlite} from '@electric-sql/pglite';
import {citext} from '@electric-sql/pglite/contrib/citext';
import {AsyncLocalStorage} from 'node:async_hooks';
import {mkdir,readFile,readdir,rm,stat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileSql} from './postgres-sql.mjs';
const contexts=new AsyncLocalStorage();
const appRoot=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const parseInt8=value=>{const n=Number(value);if(!Number.isSafeInteger(n))throw new RangeError('Database integer exceeds safe precision');return n;};
const parseNumeric=value=>{const n=Number(value);if(!Number.isFinite(n)||(/^-?\d+$/.test(value)&&!Number.isSafeInteger(n)))throw new RangeError('Database number exceeds safe precision');return n;};
const parseBool=value=>(value==='t'||value===true)?1:0;
pg.types.setTypeParser(20,parseInt8);
pg.types.setTypeParser(1700,parseNumeric);
pg.types.setTypeParser(16,parseBool);
const identifier=name=>'"'+name.replaceAll('"','""')+'"';

export function openEmbeddedPostgres(schema='public'){
  const primaryDir=path.join(appRoot,'var','pglite-data');
  const fallbackDir=path.join(os.tmpdir(),'alhadeera-pglite-data');
  let pglitePromise=null;
  const prepareDataDir=async(dir,reset=false)=>{
    if(reset){
      await rm(dir,{recursive:true,force:true});
    }
    await mkdir(dir,{recursive:true});
    const pidFile=path.join(dir,'postmaster.pid');
    const staleLock=await stat(pidFile).then(()=>true,()=>false);
    if(staleLock){
      console.warn(`[Alhadeera] Removing stale postmaster.pid in ${dir} while preserving database files`);
      await rm(pidFile,{force:true});
    }
  };
  const openAtDir=async(dir)=>{
    const opts={
      dataDir:dir,
      relaxedDurability:false,
      extensions:{citext},
      parsers:{20:parseInt8,1700:parseNumeric,16:parseBool}
    };
    await prepareDataDir(dir,false);
    try{
      return await PGlite.create(opts);
    }catch(err){
      console.warn(`[Alhadeera] Embedded PostgreSQL recovery failed in ${dir}, reinitializing cleanly:`,err?.message??err);
      await prepareDataDir(dir,true);
      return await PGlite.create(opts);
    }
  };
  let activeSearchPath=null;
  const getPglite=()=>{
    if(!pglitePromise){
      pglitePromise=(async()=>{
        let instance;
        try{
          instance=await openAtDir(primaryDir);
        }catch{
          instance=await openAtDir(fallbackDir);
        }
        await instance.exec("SET timezone = 'UTC'");
        activeSearchPath=null;
        return instance;
      })();
    }
    return pglitePromise;
  };
  let lockChain=Promise.resolve();
  const db={isEmbedded:true,schema,transactionActive(){const scope=contexts.getStore();return scope?.db===db&&scope.transaction;},
    async withConnection(action){
      const existing=contexts.getStore();if(existing?.db===db)return action();
      const prev=lockChain;
      let release;
      lockChain=new Promise(resolve=>{release=resolve;});
      await prev;
      try{
        const pglite=await getPglite();
        const client={
          async query(arg){
            if(typeof arg==='string'){
              const res=await pglite.exec(arg);
              const last=res[res.length-1]??{rows:[],affectedRows:0};
              return {rows:last.rows??[],rowCount:last.affectedRows??last.rows?.length??0};
            }
            const res=await pglite.query(arg.text,arg.values);
            return {rows:res.rows??[],rowCount:res.affectedRows??res.rows?.length??0};
          }
        };
        const scope={db,client,transaction:false};
        const targetSearchPath=identifier(schema)+',public';
        try{
          if(activeSearchPath!==targetSearchPath){
            await pglite.query("SELECT set_config('search_path',$1,false)",[targetSearchPath]);
            activeSearchPath=targetSearchPath;
          }
          return await contexts.run(scope,action);
        }finally{
          if(scope.transaction)await pglite.exec('ROLLBACK').catch(()=>{});
        }
      }finally{release();}
    },
    prepare(sql){const ignoreDuplicate=/\bUPDATE\s+OR\s+IGNORE\b/i.test(sql);
      const perform=async(parameters)=>db.withConnection(async()=>{
        const query=compileSql(ignoreDuplicate?sql.replace(/\bUPDATE\s+OR\s+IGNORE\b/i,'UPDATE'):sql,parameters),scope=contexts.getStore();
        if(!ignoreDuplicate)return scope.client.query(query);
        const nested=scope.transaction;
        await scope.client.query(nested?'SAVEPOINT ignore_duplicate_update':'BEGIN');
        try{const result=await scope.client.query(query);await scope.client.query(nested?'RELEASE SAVEPOINT ignore_duplicate_update':'COMMIT');return result;}
        catch(error){await scope.client.query(nested?'ROLLBACK TO SAVEPOINT ignore_duplicate_update':'ROLLBACK');
          if(nested)await scope.client.query('RELEASE SAVEPOINT ignore_duplicate_update');
          if(error.code==='23505')return {rowCount:0,rows:[]};throw error;
        }
      });return {async all(...args){return (await perform(args)).rows;},async get(...args){return (await perform(args)).rows[0];},async run(...args){const result=await perform(args);return {changes:result.rowCount};}};},
    async exec(sql){const scope=contexts.getStore();
      if(/^\s*BEGIN\b/i.test(sql)&&scope?.db!==db)throw new Error('Transactions require an operation connection scope');
      return db.withConnection(async()=>{const context=contexts.getStore();
        const query=/^\s*BEGIN(?:\s+IMMEDIATE)?\s*;?$/i.test(sql)?'BEGIN ISOLATION LEVEL SERIALIZABLE':sql;
        const result=await context.client.query(query);
        if(/^\s*BEGIN\b/i.test(query))context.transaction=true;
        if(/^\s*(COMMIT|ROLLBACK)\b/i.test(query))context.transaction=false;
        return result;
      });
    },
    async checkpoint(){
      if(!pglitePromise)return;
      return db.withConnection(async()=>{
        const instance=await pglitePromise.catch(()=>null);
        if(instance)await instance.exec('CHECKPOINT').catch(()=>{});
      }).catch(()=>{});
    },
    async close(){
      if(pglitePromise){
        const current=pglitePromise;
        pglitePromise=null;
        activeSearchPath=null;
        const instance=await current.catch(()=>null);
        if(instance){
          await instance.exec('CHECKPOINT').catch(()=>{});
          await instance.close().catch(()=>{});
        }
      }
    },
    async resetEmbedded(){
      const prev=lockChain;
      let release;
      lockChain=new Promise(resolve=>{release=resolve;});
      await prev;
      try{
        await db.close();
        await rm(primaryDir,{recursive:true,force:true}).catch(()=>{});
        await rm(fallbackDir,{recursive:true,force:true}).catch(()=>{});
      }finally{release();}
    }
  };
  return db;
}

export function openDatabase(connectionString,{schema:requestedSchema}={}){
  const testMode=Boolean(process.env.ALHADEERA_TEST_DATABASE_URL?.trim());
  const isPostgresUrl=value=>typeof value==='string'&&/^postgres(?:ql)?:\/\//i.test(value.trim());
  const rawEnvUrl=process.env.ALHADEERA_DATABASE_URL?.trim()||process.env.ALHADEERA_TEST_DATABASE_URL?.trim()||null;
  const validEnvUrl=isPostgresUrl(rawEnvUrl)?rawEnvUrl:null;
  const url=connectionString===null?null:(isPostgresUrl(connectionString)?connectionString.trim():validEnvUrl);
  if(requestedSchema&&!/^[a-z][a-z0-9_]{0,62}$/.test(requestedSchema))throw new Error('Invalid PostgreSQL schema name');
  const temporary=testMode&&!isPostgresUrl(connectionString)&&!requestedSchema;
  const schema=requestedSchema??(temporary?'test_'+randomUUID().replaceAll('-',''):'public');
  if(!url){
    console.log('[Alhadeera] Using embedded PostgreSQL (PGlite) at app/var/pglite-data');
    return openEmbeddedPostgres(schema);
  }
  const pool=new pg.Pool({connectionString:url,max:testMode?3:12,connectionTimeoutMillis:4000,idleTimeoutMillis:15000,
    application_name:'alhadeera',options:'-c timezone=UTC'});
  pool.on('error',()=>console.error('A database connection closed unexpectedly'));
  const db={schema,transactionActive(){const scope=contexts.getStore();return scope?.db===db&&scope.transaction;},async withConnection(action){
    const existing=contexts.getStore();if(existing?.db===db)return action();
    for(let attempt=0;attempt<5;attempt++){
      const client=await pool.connect(),scope={db,client,transaction:false};
      try{
        await client.query("SELECT set_config('search_path',$1,false)",[identifier(schema)+',public']);
        return await contexts.run(scope,action);
      }catch(error){if(!['40001','40P01'].includes(error.code)||attempt===4)throw error;}
      finally{if(scope.transaction)await client.query('ROLLBACK').catch(()=>{});client.release();}
      await new Promise(resolve=>setTimeout(resolve,10*(attempt+1)));
    }
  },
  prepare(sql){const ignoreDuplicate=/\bUPDATE\s+OR\s+IGNORE\b/i.test(sql);
   const perform=async(parameters)=>db.withConnection(async()=>{
    const query=compileSql(ignoreDuplicate?sql.replace(/\bUPDATE\s+OR\s+IGNORE\b/i,'UPDATE'):sql,parameters),scope=contexts.getStore();
    if(!ignoreDuplicate)return scope.client.query(query);
    const nested=scope.transaction;
    await scope.client.query(nested?'SAVEPOINT ignore_duplicate_update':'BEGIN');
    try{const result=await scope.client.query(query);await scope.client.query(nested?'RELEASE SAVEPOINT ignore_duplicate_update':'COMMIT');return result;}
    catch(error){await scope.client.query(nested?'ROLLBACK TO SAVEPOINT ignore_duplicate_update':'ROLLBACK');
      if(nested)await scope.client.query('RELEASE SAVEPOINT ignore_duplicate_update');
      if(error.code==='23505')return {rowCount:0,rows:[]};throw error;
    }
  });return {async all(...args){return (await perform(args)).rows;},async get(...args){return (await perform(args)).rows[0];},async run(...args){const result=await perform(args);return {changes:result.rowCount};}};},
  async exec(sql){const scope=contexts.getStore();
    if(/^\s*BEGIN\b/i.test(sql)&&scope?.db!==db)throw new Error('Transactions require an operation connection scope');
    return db.withConnection(async()=>{const context=contexts.getStore();
      const query=/^\s*BEGIN(?:\s+IMMEDIATE)?\s*;?$/i.test(sql)?'BEGIN ISOLATION LEVEL SERIALIZABLE':sql;
      const result=await context.client.query(query);
      if(/^\s*BEGIN\b/i.test(query))context.transaction=true;
      if(/^\s*(COMMIT|ROLLBACK)\b/i.test(query))context.transaction=false;
      return result;
    });
  },
  async close(){if(temporary){const client=await pool.connect();try{await client.query(`DROP SCHEMA IF EXISTS ${identifier(schema)} CASCADE`);}finally{client.release();}}await pool.end();}
  };
  return db;
}

export async function migrate(db,{directory=new URL('../migrations-postgresql/',import.meta.url)}={}){
  const runMigrate=()=>db.withConnection(async()=>{
    // Take a fresh snapshot after the advisory lock when another process installs first.
    await db.exec('BEGIN ISOLATION LEVEL READ COMMITTED');
    try{
      await db.prepare('SELECT pg_advisory_xact_lock(?)').get(17461060);
      if(db.schema!=='public')await db.exec(`CREATE SCHEMA IF NOT EXISTS ${identifier(db.schema)}`);
      const exists=await db.prepare("SELECT to_regclass(current_schema()||'.schema_migrations') AS name").get();
      let applied=false;
      if(!exists.name){
        await db.exec(await readFile(new URL('000_functions.sql',directory),'utf8'));
        await db.exec(await readFile(new URL('001_baseline.sql',directory),'utf8'));
        applied=true;
      }
      const installed=await schemaVersion(db),seen=new Set();
      for(const file of (await readdir(directory)).filter(name=>/^\d{3,}_[a-z0-9_]+\.sql$/.test(name)).sort()){
        const version=Number(file.split('_')[0]);if(version<=60)continue;
        if(seen.has(version))throw new Error('Duplicate PostgreSQL migration version');seen.add(version);
        if(version<=installed)continue;
        await db.exec(await readFile(new URL(file,directory),'utf8'));
        await db.prepare('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)').run(version,new Date().toISOString());
        applied=true;
      }
      await db.exec('COMMIT');
      if(db.isEmbedded&&applied){
        await db.exec('CHECKPOINT').catch(()=>{});
      }
      if(db.isEmbedded){
        try{
          await db.prepare("SELECT value_json FROM platform_settings WHERE key='subscription_catalog'").get();
          await db.prepare("SELECT code FROM plan_versions WHERE effective_from<=pg_date('now','+4 hours') LIMIT 1").get();
        }catch(integrityError){
          integrityError._embeddedIntegrityFailed=true;
          throw integrityError;
        }
      }
      return applied;
    }catch(error){await db.exec('ROLLBACK').catch(()=>{});throw error;}
  });
  try{
    return await runMigrate();
  }catch(error){
    const recoverableCodes=new Set(['42710','42725','42P07','42P01','42883','XX000','XX001','XX002','58P01','58030']);
    if(db.isEmbedded&&typeof db.resetEmbedded==='function'&&(error?._embeddedIntegrityFailed||recoverableCodes.has(error?.code)||/already exists|not unique|corrupt|invalid page|could not open file|does not exist|catalog is missing/i.test(error?.message??''))){
      console.warn('[Alhadeera] Embedded PostgreSQL catalog appears inconsistent during migration; reinitializing cleanly:',error?.message??error);
      await db.resetEmbedded();
      return await runMigrate();
    }
    throw error;
  }
}
export async function schemaVersion(db){return (await db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM schema_migrations').get()).version;}
