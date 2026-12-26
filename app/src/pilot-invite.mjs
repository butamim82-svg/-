import { readConfig } from './config.mjs';
import { openDatabase } from './database.mjs';
import {prepareRuntimeDatabase} from './runtime-database.mjs';
import { issuePilotInvite } from './pilot-access.mjs';
import { grantPilotEntitlement } from './pilot-entitlements.mjs';

const config = await readConfig();
const [command, contact, period, reason, salesOption] = process.argv.slice(2);
if (!config.publicOrigin || !config.closedPilot || !['issue', 'revoke', 'grant'].includes(command) || !contact) {
  throw new Error('Use pilot-invite.mjs issue email [days] | revoke invite-id | grant farm-id YYYY-MM-DD "reason" [sales]');
}
const db = openDatabase(config.databaseUrl,{schema:config.databaseSchema});
try {
  await prepareRuntimeDatabase(db,config);
  if (command === 'issue') {
    const invitation = await issuePilotInvite(db, contact, period === undefined ? undefined : Number(period));
    const url = new URL('/', config.publicOrigin);
    url.hash = new URLSearchParams({ pilot: invitation.token });
    process.stdout.write(JSON.stringify({ id: invitation.id, expiresAt: invitation.expiresAt, url: url.href }) + '\n');
  } else if (command === 'revoke') {
    const result = await db.prepare('UPDATE pilot_invitations SET revoked_at=? WHERE id=? AND revoked_at IS NULL AND claimed_user_id IS NULL').
    run(new Date().toISOString(), contact);
    process.stdout.write(JSON.stringify({ revoked: Boolean(result.changes) }) + '\n');
  } else {
    if (salesOption && salesOption !== 'sales') throw new Error('invalid_grant_option');
    const result = await grantPilotEntitlement(db, { farmId: contact, through: period, reason, sales: salesOption === 'sales' });
    if (result.error) throw new Error(result.error);
    process.stdout.write(JSON.stringify(result) + '\n');
  }
} finally {await db.close();}
