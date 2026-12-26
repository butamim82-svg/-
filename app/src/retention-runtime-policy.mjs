import {createHash} from 'node:crypto';
import {retentionPolicy} from '../public/retention-policy.js';
export const retentionDigest=createHash('sha256').update(JSON.stringify(retentionPolicy)).digest('hex');
export function retentionRuntimeSettings(env,{localDemo,closedPilot,admin,databaseSchema,databaseUrl}){
 const rawMode=env.ALHADEERA_RETENTION_EXECUTION?.trim()||'disabled';
 const mode=['disabled','scheduled'].includes(rawMode)?rawMode:(closedPilot?rawMode:'disabled');
 if(!['disabled','scheduled'].includes(mode))throw Error('Invalid retention execution mode');
 if(mode==='disabled'||!closedPilot)return {mode:'disabled'};
 if(env.NODE_ENV!=='production'||localDemo||!closedPilot||!admin||!databaseUrl||env.ALHADEERA_RETENTION_SCHEMA!==databaseSchema||env.ALHADEERA_RETENTION_POLICY_DIGEST!==retentionDigest)throw Error('Scheduled retention requires a closed production runtime and an explicit schema/policy binding');
 return {mode,schema:databaseSchema,policyDigest:retentionDigest};
}
