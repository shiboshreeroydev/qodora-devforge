'use strict';
const crypto=require('crypto'),fs=require('fs'),path=require('path'),zlib=require('zlib');
const id=(p='')=>p+crypto.randomBytes(9).toString('hex');
const now=()=>new Date().toISOString();
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function hashPassword(pw){const salt=crypto.randomBytes(16).toString('hex');const h=crypto.scryptSync(pw,salt,64).toString('hex');return `scrypt$${salt}$${h}`;}
function verifyPassword(pw,stored){try{const[,salt,h]=stored.split('$');const calc=crypto.scryptSync(pw,salt,64);return crypto.timingSafeEqual(calc,Buffer.from(h,'hex'));}catch{return false;}}
const sha256=s=>crypto.createHash('sha256').update(String(s)).digest('hex');
function secretKey(){let s=process.env.SERVER_SECRET;if(!s){s='devforge-dev-secret-change-me';if(!secretKey.warned){console.warn('[DevForge] WARNING: SERVER_SECRET not set — using dev fallback. Set it in production.');secretKey.warned=1;}}return crypto.createHash('sha256').update(s).digest();}
function encryptText(plain){if(!plain)return '';const iv=crypto.randomBytes(12);const c=crypto.createCipheriv('aes-256-gcm',secretKey(),iv);const enc=Buffer.concat([c.update(String(plain),'utf8'),c.final()]);return [iv.toString('base64'),c.getAuthTag().toString('base64'),enc.toString('base64')].join('.');}
function decryptText(blob){if(!blob)return '';try{const[iv,tag,data]=blob.split('.').map(x=>Buffer.from(x,'base64'));const d=crypto.createDecipheriv('aes-256-gcm',secretKey(),iv);d.setAuthTag(tag);return Buffer.concat([d.update(data),d.final()]).toString('utf8');}catch{return '';}}
function safeJoin(root,rel){const clean=String(rel||'').replace(/\\/g,'/').replace(/^\/+/,'');if(!clean||clean.includes('\0'))return null;const dest=path.resolve(root,clean);const base=path.resolve(root);if(dest!==base&&!dest.startsWith(base+path.sep))return null;return dest;}
function validRelPath(rel){const c=String(rel||'').replace(/\\/g,'/');return c&&!c.startsWith('/')&&!c.split('/').includes('..')&&!/^[a-zA-Z]:/.test(c)&&c.length<=300;}
// CRC32 + ZIP writer (store/deflate)
const crcTable=(()=>{const t=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function crc32(buf){let c=0xffffffff;for(const b of buf)c=crcTable[(c^b)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;}
function makeZip(files){ // files:[{name,data:Buffer}]
 const locals=[],centrals=[];let offset=0;
 for(const f of files){const name=Buffer.from(f.name.replace(/\\/g,'/'),'utf8');const data=Buffer.isBuffer(f.data)?f.data:Buffer.from(String(f.data));
  const comp=zlib.deflateRawSync(data);const useDeflate=comp.length<data.length;const body=useDeflate?comp:data;const method=useDeflate?8:0;const crc=crc32(data);
  const lh=Buffer.alloc(30);lh.writeUInt32LE(0x04034b50,0);lh.writeUInt16LE(20,4);lh.writeUInt16LE(0x800,6);lh.writeUInt16LE(method,8);lh.writeUInt32LE(crc,14);lh.writeUInt32LE(body.length,18);lh.writeUInt32LE(data.length,22);lh.writeUInt16LE(name.length,26);
  locals.push(lh,name,body);
  const ch=Buffer.alloc(46);ch.writeUInt32LE(0x02014b50,0);ch.writeUInt16LE(20,4);ch.writeUInt16LE(20,6);ch.writeUInt16LE(0x800,8);ch.writeUInt16LE(method,10);ch.writeUInt32LE(crc,16);ch.writeUInt32LE(body.length,20);ch.writeUInt32LE(data.length,24);ch.writeUInt16LE(name.length,28);ch.writeUInt32LE(offset,42);
  centrals.push(ch,name);offset+=30+name.length+body.length;}
 const central=Buffer.concat(centrals);const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...locals,central,end]);}
function listFiles(root,base=root,out=[]){if(!fs.existsSync(root))return out;for(const e of fs.readdirSync(root,{withFileTypes:true})){if(e.name==='node_modules'||e.name==='.git')continue;const p=path.join(root,e.name);if(e.isDirectory())listFiles(p,base,out);else out.push(path.relative(base,p).replace(/\\/g,'/'));}return out.sort();}
function parseGithubTree(tree){return (tree||[]).filter(x=>x.type==='blob'&&x.size<=200000&&/\.(js|ts|tsx|jsx|json|md|txt|html|css|py|php|rb|go|rs|java|c|cpp|h|yml|yaml|toml|env\.example|gitignore)$/i.test(x.path)||/^(README|LICENSE|Dockerfile|Makefile)/i.test(x.path)).slice(0,100);}
module.exports={id,now,esc,hashPassword,verifyPassword,sha256,encryptText,decryptText,safeJoin,validRelPath,crc32,makeZip,listFiles,parseGithubTree};
