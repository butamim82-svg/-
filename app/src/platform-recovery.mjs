import {randomBytes,randomUUID,createHash} from 'node:crypto';
const normalize=value=>typeof value==='string'?value.trim().toUpperCase():'';
export const validRecoveryCode=value=>/^[A-F0-9]{4}(?:-[A-F0-9]{4}){3}$/.test(normalize(value));
const hash=(id,value)=>createHash('sha256').update(id+':'+normalize(value)).digest('hex');
export async function createPlatformRecoveryCodes(db,id){
  const codes=Array.from({length:8},()=>randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g).join('-'));
  await db.prepare('DELETE FROM platform_admin_recovery_codes WHERE account_id=?').run(id);
  for(const value of codes)await db.prepare('INSERT INTO platform_admin_recovery_codes(id,account_id,code_hash,created_at) VALUES(?,?,?,?)').run(randomUUID(),id,hash(id,value),new Date().toISOString());
  return codes;
}
export async function consumePlatformRecoveryCode(db,id,value,now){
  if(!validRecoveryCode(value))return false;
  return Boolean((await db.prepare('UPDATE platform_admin_recovery_codes SET used_at=? WHERE account_id=? AND code_hash=? AND used_at IS NULL').run(new Date(now).toISOString(),id,hash(id,value))).changes);
}
