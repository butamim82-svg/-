import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync } from 'node:fs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {retentionRuntimeSettings} from './retention-runtime-policy.mjs';

const appRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export async function readConfig(env = process.env) {
  const rawPort = env.ALHADEERA_PORT?.trim();
  const parsedPort = rawPort && /^\d+$/.test(rawPort) ? Number(rawPort) : 3000;
  const port = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 3000;

  const rawHost = env.ALHADEERA_HOST?.trim() || '';
  const validHosts = new Set(['0.0.0.0', '127.0.0.1', 'localhost', '::', '::1']);
  const host = validHosts.has(rawHost) ? rawHost : '0.0.0.0';
  const localDemo = env.ALHADEERA_LOCAL_DEMO !== '0' && env.ALHADEERA_CLOSED_PILOT !== '1' && (host === '127.0.0.1' || host === 'localhost' || host === '0.0.0.0');
  if (env.NODE_ENV === 'production' && env.ALHADEERA_CLOSED_PILOT === '1' && localDemo) {
    throw new Error('Local demo verification cannot run in production');
  }
  const pdfBrowserPath = env.ALHADEERA_PDF_BROWSER_PATH?.trim() || (await [
  env.ProgramFiles && path.join(env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
  env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  '/usr/bin/chromium', '/usr/bin/google-chrome'].
  find((file) => file && existsSync(file)));
  const smtpPort = Number(env.ALHADEERA_SMTP_PORT?.trim() || 587);
  const purchaseMail = env.ALHADEERA_SMTP_HOST?.trim() && env.ALHADEERA_SMTP_FROM?.trim() &&
  Number.isInteger(smtpPort) && smtpPort > 0 && smtpPort <= 65535 ?
  { host: env.ALHADEERA_SMTP_HOST.trim(), port: smtpPort, from: env.ALHADEERA_SMTP_FROM.trim(),
    user: env.ALHADEERA_SMTP_USER?.trim() || undefined, password: env.ALHADEERA_SMTP_PASSWORD || undefined } :
  null;
  const closedPilot = env.ALHADEERA_CLOSED_PILOT === '1' && !localDemo;
  const rawRegistrationMode = env.ALHADEERA_PILOT_REGISTRATION?.trim() || 'invitation';
  const registrationMode = ['invitation', 'approval'].includes(rawRegistrationMode) ? rawRegistrationMode : (closedPilot ? rawRegistrationMode : 'invitation');
  if(!['invitation','approval'].includes(registrationMode))throw Error('Manual approval registration requires the closed pilot runtime');
  let publicOrigin = null;
  for (const candidate of [env.ALHADEERA_PUBLIC_ORIGIN?.trim(), env.APP_URL?.trim()]) {
    if (!candidate || !/^https:\/\//i.test(candidate)) continue;
    try {
      const origin = new URL(candidate);
      if (origin.protocol === 'https:') {
        publicOrigin = origin.origin;
        break;
      }
    } catch {
      // Ignore malformed origin candidates in non-pilot mode
    }
  }
  if (!publicOrigin && env.ALHADEERA_PUBLIC_ORIGIN?.trim() && closedPilot) {
    throw new Error('ALHADEERA_PUBLIC_ORIGIN must be an HTTPS origin');
  }
  const cleanEnv = (v) => (v || '').trim().replace(/^["']|["']$/g, '').trim();
  const previewGoogleId = localDemo ? cleanEnv(env.G_CLIENT_ID) : '';
  const previewGoogleSecret = localDemo ? cleanEnv(env.G_CLIENT_SECRET) : '';
  const usePreviewGoogle = Boolean(previewGoogleId && previewGoogleSecret);
  const googleClientId = usePreviewGoogle
    ? previewGoogleId
    : (cleanEnv(env.ALHADEERA_GOOGLE_CLIENT_ID) || cleanEnv(env.GOOGLE_CLIENT_ID));
  const googleClientSecret = usePreviewGoogle
    ? previewGoogleSecret
    : (cleanEnv(env.ALHADEERA_GOOGLE_CLIENT_SECRET) || cleanEnv(env.GOOGLE_CLIENT_SECRET));
  const googleValid = /^[a-z0-9._-]+\.apps\.googleusercontent\.com$/i.test(googleClientId) &&
    /^[^\s]{20,256}$/.test(googleClientSecret);
  const googleEnabled = Boolean(googleClientId || googleClientSecret);
  if (googleEnabled && closedPilot && (registrationMode !== 'approval' || !publicOrigin || !googleValid)) {
    throw new Error('Google sign-in requires the HTTPS approval pilot and valid client credentials');
  }
  const googleReady = googleValid && (Boolean(publicOrigin) || localDemo);
  const localConfigPath=path.join(appRoot,'var','postgresql-local.json');
  const rawDbUrl=env.ALHADEERA_DATABASE_URL?.trim()||env.ALHADEERA_TEST_DATABASE_URL?.trim()||null;
  const envDbUrl=rawDbUrl&&/^postgres(?:ql)?:\/\//i.test(rawDbUrl)?rawDbUrl:null;
  const localDatabase=localDemo&&!envDbUrl&&existsSync(localConfigPath)?JSON.parse(await readFile(localConfigPath,'utf8')):null;
  const rawTrialKey=env.ALHADEERA_TRIAL_HMAC_KEY?.trim()||null;
  let trialIdentityKey=rawTrialKey&&/^[A-Za-z0-9_-]{43}$/.test(rawTrialKey)?rawTrialKey:(closedPilot?rawTrialKey:null);
  if(!trialIdentityKey&&!closedPilot){
    const keyPath=path.join(appRoot,'var','trial-identity-key.txt');
    try{
      await mkdir(path.dirname(keyPath),{recursive:true});
      try{await writeFile(keyPath,randomBytes(32).toString('base64url'),{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;}
      trialIdentityKey=(await readFile(keyPath,'utf8')).trim();
    }catch{
      trialIdentityKey=randomBytes(32).toString('base64url');
    }
  }
  if(trialIdentityKey&&!/^[A-Za-z0-9_-]{43}$/.test(trialIdentityKey))throw Error('Invalid trial identity protection key');
  const databaseUrl=envDbUrl??(localDatabase?`postgresql://${localDatabase.user}:${encodeURIComponent(localDatabase.password)}@127.0.0.1:${localDatabase.port}/${localDatabase.database}`:null);
  if(databaseUrl&&!['postgres:','postgresql:'].includes(new URL(databaseUrl).protocol))throw new Error('PostgreSQL connection URL required');
  const rawSchema=env.ALHADEERA_PG_SCHEMA?.trim()||localDatabase?.schema||'public';
  const databaseSchema=/^[a-z][a-z0-9_]{0,62}$/.test(rawSchema)?rawSchema:(closedPilot?rawSchema:'public');
  if(!/^[a-z][a-z0-9_]{0,62}$/.test(databaseSchema))throw new Error('Invalid PostgreSQL schema name');
  if (closedPilot && (!publicOrigin || (!purchaseMail&&!env.ALHADEERA_ADMIN_KEY?.trim()) || host !== '127.0.0.1' || !env.ALHADEERA_DATABASE_URL?.trim())) {
    throw new Error('Closed pilot requires HTTPS, a separate database, SMTP or protected admin bootstrap, and a loopback TLS-proxy listener');
  }
  const adminKey = env.ALHADEERA_ADMIN_KEY?.trim() || '';
  const adminDomain = env.ALHADEERA_ADMIN_DOMAIN?.trim().toLowerCase() || '';
  let admin = adminKey && /^[A-Za-z0-9_-]{43}$/.test(adminKey) && /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(adminDomain ?? '') ?
  { key: Buffer.from(adminKey, 'base64url'), domain: adminDomain } : null;
  if ((adminKey || adminDomain) && closedPilot && !admin) throw new Error('Platform administration requires the closed HTTPS runtime, an admin domain and a 256-bit key');
  if (!admin && !closedPilot && localDemo) {
    const fallbackDomain = /^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(adminDomain) ? adminDomain : 'alhadeera.ae';
    let localAdminKey = /^[A-Za-z0-9_-]{43}$/.test(adminKey) ? adminKey : null;
    if (!localAdminKey) {
      const adminKeyPath = path.join(appRoot, 'var', 'platform-admin-key.txt');
      try {
        await mkdir(path.dirname(adminKeyPath), { recursive: true });
        try { await writeFile(adminKeyPath, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
        localAdminKey = (await readFile(adminKeyPath, 'utf8')).trim();
      } catch {
        localAdminKey = randomBytes(32).toString('base64url');
      }
    }
    if (/^[A-Za-z0-9_-]{43}$/.test(localAdminKey)) {
      admin = { key: Buffer.from(localAdminKey, 'base64url'), domain: fallbackDomain };
    }
  }
  const retentionExecution=retentionRuntimeSettings(env,{localDemo,closedPilot,admin:closedPilot?admin:null,databaseSchema,databaseUrl});
  const rawMigration=env.ALHADEERA_MIGRATE_ON_START?.trim()||(env.NODE_ENV==='production'&&closedPilot?'0':'1');
  const migrationSetting=['0','1'].includes(rawMigration)?rawMigration:(closedPilot?rawMigration:'1');
  if(!['0','1'].includes(migrationSetting))throw Error('Invalid startup migration setting');

  return {
    host,
    port,
    databaseUrl,
    databaseSchema,
    trialIdentityKey,
    localDemo,
    closedPilot,
    registrationMode,
    publicOrigin,
    admin,
    retentionExecution,
    migrateOnStart:migrationSetting==='1',
    healthDirectory:env.ALHADEERA_RUNTIME_DIRECTORY||undefined,
    accountMail: purchaseMail && env.ALHADEERA_ACCOUNT_EMAIL_FROM ?
    { ...purchaseMail, from: env.ALHADEERA_ACCOUNT_EMAIL_FROM } : purchaseMail,
    pdfBrowserPath,
    purchaseMail,
    weatherApiKey: env.ALHADEERA_WEATHER_API_KEY || null,
    googleMapsApiKey: env.ALHADEERA_GOOGLE_MAPS_API_KEY ?? null,
    googleSignIn: googleReady ? { clientId: googleClientId, clientSecret: googleClientSecret } : null,
    googleMapsKeyPath: path.join(appRoot, 'var', 'google-maps-api-key.txt')
  };
}
