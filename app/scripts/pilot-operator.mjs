import {loadPrivateEnvironment,validatePilotEnvironment} from './pilot-deployment.mjs';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
if(process.platform!=='linux'||process.getuid?.()!==0)throw Error('Protected pilot operator command requires root on the host');
const env=await loadPrivateEnvironment();validatePilotEnvironment(env,{mail:false});
const [command,...args]=process.argv.slice(2),files={invite:'pilot-invite.mjs',admin:'platform-admin-provision.mjs'};
if(!files[command])throw Error('Use pilot-operator.mjs invite issue|revoke|grant ... | admin EMAIL ROLE');
const child=spawn(process.execPath,[fileURLToPath(new URL('../src/'+files[command],import.meta.url)),...args],{env:{...process.env,...env},stdio:'inherit',windowsHide:true});
child.on('error',()=>{process.exitCode=1;});child.on('exit',code=>{process.exitCode=code??1;});
