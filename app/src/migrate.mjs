import { readConfig } from './config.mjs';
import { migrate, openDatabase, schemaVersion } from './database.mjs';

const config = await readConfig();
const database = openDatabase(config.databaseUrl,{schema:config.databaseSchema});
try {
  const applied = await migrate(database);
  console.log(JSON.stringify({ database: 'postgresql', schemaVersion: await schemaVersion(database), applied }));
} finally {
  await database.close();
}
