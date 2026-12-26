import { readConfig } from './config.mjs';
import { openDatabase } from './database.mjs';
import {prepareRuntimeDatabase} from './runtime-database.mjs';
import { provisionPlatformAdmin } from './platform-admin.mjs';

const config = await readConfig();
const [email, role] = process.argv.slice(2);
if (!config.admin || !email || !role || process.stdin.isTTY) {
  throw new Error('Set the admin configuration and pipe the password from a protected source via stdin');
}
const pieces = [];
let size = 0;
for await (const chunk of process.stdin) {
  size += chunk.length;
  if (size > 516) throw new Error('password_input_too_large');
  pieces.push(chunk);
}
const password = Buffer.concat(pieces).toString('utf8').replace(/\r?\n$/, '');
const db = openDatabase(config.databaseUrl,{schema:config.databaseSchema});
try {
  await prepareRuntimeDatabase(db,config);
  const result = await provisionPlatformAdmin(db, config.admin, { email, role, password });
  process.stdout.write(JSON.stringify(result) + '\n');
} finally {await db.close();}
