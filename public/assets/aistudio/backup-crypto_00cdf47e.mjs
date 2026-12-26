// Portable encrypted backup envelope. No dependencies beyond Node.js built-ins.
import {createCipheriv,createDecipheriv,createPrivateKey,createPublicKey,privateDecrypt,publicEncrypt,randomBytes,randomUUID,constants} from 'node:crypto';
import {createReadStream,createWriteStream} from 'node:fs';
import {appendFile,link,lstat,mkdir,open,readFile,unlink} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const magic=Buffer.from('ALHBAK1\n','ascii');
const maxHeader=8192,tagBytes=16,maxPlaintext=2**36-32;
const wrapOptions={padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256',oaepLabel:Buffer.from('alhadeera-backup-v1','ascii')};
const headerKeys=['version','cipher','keyWrap','wrappedKey','iv','plaintextBytes'];

function rsaKey(key,privatePart=false) {
  const result=privatePart?createPrivateKey(key):createPublicKey(key);
  if(result.asymmetricKeyType!=='rsa'||![3072,4096].includes(result.asymmetricKeyDetails?.modulusLength))throw Error('A 3072-bit or 4096-bit RSA key is required.');
  return result;
}

function base64(value,min,max) {
  if(typeof value!=='string'||value.length>max*2||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw Error('Invalid backup header.');
  const bytes=Buffer.from(value,'base64');
  if(bytes.length<min||bytes.length>max||bytes.toString('base64')!==value)throw Error('Invalid backup header.');
  return bytes;
}

async function paths(inputPath,outputPath) {
  if(typeof inputPath!=='string'||typeof outputPath!=='string')throw Error('Input and output paths are required.');
  const input=path.resolve(inputPath),output=path.resolve(outputPath),info=await lstat(input);
  if(input===output||!info.isFile()||info.isSymbolicLink())throw Error('Input must be a regular file distinct from the output.');
  try{await lstat(output);throw Error('Output already exists.');}catch(error){if(error.code!=='ENOENT')throw error;}
  await mkdir(path.dirname(output),{recursive:true,mode:0o700});
  return {input,output,info,temporary:path.join(path.dirname(output),'.'+path.basename(output)+'.partial-'+randomUUID())};
}

async function publish(temporary,output) {
  // Same-directory hardlink publishes atomically and cannot replace an existing
  // destination, unlike rename() on POSIX. Plaintext is authenticated first.
  await link(temporary,output);
  await unlink(temporary);
}

async function exactRead(handle,length,position) {
  const bytes=Buffer.alloc(length);let read=0;
  while(read<length){const result=await handle.read(bytes,read,length-read,position+read);if(!result.bytesRead)throw Error('Truncated backup.');read+=result.bytesRead;}
  return bytes;
}

async function readEnvelope(input,size) {
  if(size<magic.length+4+tagBytes)throw Error('Truncated backup.');
  const file=await open(input,'r');
  try {
    const fixed=await exactRead(file,magic.length+4,0);
    if(!fixed.subarray(0,magic.length).equals(magic))throw Error('Unrecognized backup format.');
    const length=fixed.readUInt32BE(magic.length);
    if(length<2||length>maxHeader||size<fixed.length+length+tagBytes)throw Error('Invalid or truncated backup header.');
    const bytes=await exactRead(file,length,fixed.length);
    let header;try{header=JSON.parse(bytes.toString('utf8'));}catch{throw Error('Invalid backup header.');}
    if(!header||Array.isArray(header)||Object.keys(header).length!==headerKeys.length||!headerKeys.every(key=>Object.hasOwn(header,key))||
      header.version!==1||header.cipher!=='AES-256-GCM'||header.keyWrap!=='RSA-OAEP-SHA256'||
      !Number.isSafeInteger(header.plaintextBytes)||header.plaintextBytes<0||header.plaintextBytes>maxPlaintext)throw Error('Invalid backup header.');
    const iv=base64(header.iv,12,12),wrappedKey=base64(header.wrappedKey,384,512),start=fixed.length+length;
    if(size-start-tagBytes!==header.plaintextBytes)throw Error('Backup length mismatch or truncation.');
    return {header,iv,wrappedKey,start,aad:Buffer.concat([fixed,bytes]),tag:await exactRead(file,tagBytes,size-tagBytes)};
  }finally{await file.close();}
}

export async function encryptFile({inputPath,outputPath,publicKey}) {
  const target=await paths(inputPath,outputPath),key=randomBytes(32);
  try {
    if(!Number.isSafeInteger(target.info.size)||target.info.size>maxPlaintext)throw Error('Archive exceeds this format\'s 64-GiB message limit. Split it before encryption.');
    const recipient=rsaKey(publicKey),iv=randomBytes(12);
    const header={version:1,cipher:'AES-256-GCM',keyWrap:'RSA-OAEP-SHA256',
      wrappedKey:publicEncrypt({key:recipient,...wrapOptions},key).toString('base64'),iv:iv.toString('base64'),plaintextBytes:target.info.size};
    const json=Buffer.from(JSON.stringify(header)),length=Buffer.alloc(4);length.writeUInt32BE(json.length);
    if(json.length>maxHeader)throw Error('Backup header too large.');
    const aad=Buffer.concat([magic,length,json]),cipher=createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(aad);
    const file=await open(target.temporary,'wx',0o600);
    try{await file.writeFile(aad);}finally{await file.close();}
    await pipeline(createReadStream(target.input),cipher,createWriteStream(target.temporary,{flags:'a',mode:0o600}));
    if((await lstat(target.temporary)).size!==aad.length+target.info.size)throw Error('Input changed while encrypting.');
    await appendFile(target.temporary,cipher.getAuthTag());
    await publish(target.temporary,target.output);
    return {format:'alhadeera-backup-v1',plaintextBytes:target.info.size,encryptedBytes:(await lstat(target.output)).size};
  }finally{key.fill(0);await unlink(target.temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
}

export async function decryptFile({inputPath,outputPath,privateKey}) {
  const target=await paths(inputPath,outputPath);let key;
  try {
    const envelope=await readEnvelope(target.input,target.info.size),recipient=rsaKey(privateKey,true);
    if(envelope.wrappedKey.length!==recipient.asymmetricKeyDetails.modulusLength/8)throw Error('Backup key does not match.');
    try{key=privateDecrypt({key:recipient,...wrapOptions},envelope.wrappedKey);}catch{throw Error('Backup authentication failed or key does not match.');}
    if(key.length!==32)throw Error('Backup authentication failed or key does not match.');
    const decipher=createDecipheriv('aes-256-gcm',key,envelope.iv);decipher.setAAD(envelope.aad);decipher.setAuthTag(envelope.tag);
    const source=envelope.header.plaintextBytes?createReadStream(target.input,{start:envelope.start,end:target.info.size-tagBytes-1}):Readable.from([]);
    try{await pipeline(source,decipher,createWriteStream(target.temporary,{flags:'wx',mode:0o600}));}catch{throw Error('Backup authentication failed or archive is damaged.');}
    if((await lstat(target.temporary)).size!==envelope.header.plaintextBytes)throw Error('Backup plaintext length mismatch.');
    await publish(target.temporary,target.output);
    return {format:'alhadeera-backup-v1',plaintextBytes:envelope.header.plaintextBytes,authenticated:true};
  }finally{key?.fill(0);await unlink(target.temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const [mode,inputPath,outputPath,keyPath,...extra]=process.argv.slice(2);
  if(!['encrypt','decrypt'].includes(mode)||!inputPath||!outputPath||!keyPath||extra.length){console.error('Usage: node backup-crypto.mjs encrypt|decrypt INPUT OUTPUT KEY_FILE');process.exitCode=2;}
  else try {
    const keyFile=await lstat(keyPath);if(!keyFile.isFile()||keyFile.isSymbolicLink())throw Error('Key must be a regular local file.');
    const key=await readFile(keyPath);
    try{const result=await (mode==='encrypt'?encryptFile({inputPath,outputPath,publicKey:key}):decryptFile({inputPath,outputPath,privateKey:key}));console.log(JSON.stringify({ok:true,mode,...result}));}
    finally{key.fill(0);}
  }catch(error){console.error(error.message);process.exitCode=1;}
}
