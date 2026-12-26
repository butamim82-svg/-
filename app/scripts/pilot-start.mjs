import {validatePilotEnvironment} from './pilot-deployment.mjs';
import {fileURLToPath} from 'node:url';
import {access,constants} from 'node:fs/promises';
if(Number(process.versions.node.split('.')[0])<24)throw Error('Node 24+ required');
validatePilotEnvironment(process.env);
await access(process.env.ALHADEERA_PDF_BROWSER_PATH,constants.X_OK);
// Preserve the standard server entry point and its shutdown/maintenance lifecycle.
process.argv[1]=fileURLToPath(new URL('../src/server.mjs',import.meta.url));
await import('../src/server.mjs');
