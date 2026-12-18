#!/usr/bin/env node
'use strict';
/* devforge CLI — talks to a Qodora DevForge server with an API key. */
const fs=require('fs'),path=require('path'),os=require('os'),readline=require('readline');
const {spawnSync}=require('child_process');
const CFG_DIR=path.join(os.homedir(),'.devforge'),CFG=path.join(CFG_DIR,'config.json');
function loadCfg(){try{return JSON.parse(fs.readFileSync(CFG,'utf8'));}catch{return {};}}
function saveCfg(c){fs.mkdirSync(CFG_DIR,{recursive:true});fs.writeFileSync(CFG,JSON.stringify(c,null,2));}
function argVal(args,name){const i=args.indexOf(name);return i>=0?args[i+1]:null;}
async function api(cfg,method,p,body){if(!cfg.server||!cfg.key){console.error('Not logged in. Run: devforge login --server http://localhost:3000 --key df_...');process.exit(1);}
 const r=await fetch(cfg.server.replace(/\/+$/,'')+p,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+cfg.key},body:body?JSON.stringify(body):undefined});
 const j=await r.json().catch(()=>({}));if(!r.ok){console.error('Error:',j.error||r.status);process.exit(1);}return j;}
function gather(dir,base=dir,out={}){for(const e of fs.readdirSync(dir,{withFileTypes:true})){if(['node_modules','.git','data'].includes(e.name))continue;
 const p=path.join(dir,e.name);if(e.isDirectory())gather(p,base,out);else if(/\.(js|ts|tsx|jsx|json|md|txt|html|css|py|php)$/i.test(e.name)&&fs.statSync(p).size<100000&&Object.keys(out).length<40)
  out[path.relative(base,p).replace(/\\/g,'/')]=fs.readFileSync(p,'utf8');}return out;}
function ask(q){return new Promise(res=>{const rl=readline.createInterface({input:process.stdin,output:process.stdout});rl.question(q,a=>{rl.close();res(a.trim().toLowerCase());});});}
const HELP=`Qodora DevForge CLI 1.0.0
Usage: devforge <command> [options]
  login --server <url> --key <df_...>   Save server + API key (~/.devforge/config.json)
  whoami                                Show account and plan
  usage                                 Show today's model-hours usage
  init [name]                           Scaffold a new project in ./<name>
  chat "prompt"                         One-shot chat via your provider
  agent "task" [--yes]                  Agent in current folder: review changes, approve, apply (snapshot for undo)
  undo                                  Undo the last agent turn in this folder
  run <command...>                      Run an allowlisted command locally (node/npm/python/git/ls)
  publish <folder> --slug <slug>        Publish a folder as a live site
  sites                                 List your sites
  --help                                This help`;
async function main(){const [cmd,...args]=process.argv.slice(2);const cfg=loadCfg();
 if(!cmd||cmd==='--help'||cmd==='-h'||cmd==='help'){console.log(HELP);return;}
 if(cmd==='login'){const server=argVal(args,'--server'),key=argVal(args,'--key');if(!server||!key){console.error('Usage: devforge login --server <url> --key <df_...>');process.exit(1);}
  saveCfg({server:server.replace(/\/+$/,''),key});const me=await api(loadCfg(),'GET','/api/me');console.log(`Logged in as ${me.user.name} <${me.user.email}> · plan ${me.usage.planName}`);return;}
 if(cmd==='whoami'){const me=await api(cfg,'GET','/api/me');console.log(`${me.user.name} <${me.user.email}> · plan ${me.usage.planName} · referral ${me.user.referralCode}`);return;}
 if(cmd==='usage'){const u=await api(cfg,'GET','/api/usage');console.log(`${u.summary.usedHours}h used / ${u.summary.poolHours}h today · ${u.summary.remainingHours}h remaining (${u.summary.planName})`);return;}
 if(cmd==='init'){const name=args[0]||'devforge-project';const dir=path.resolve(name);if(fs.existsSync(dir)){console.error('Folder exists:',dir);process.exit(1);}
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'index.js'),`console.log("Hello from ${name}");\n`);
  fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({name,version:'1.0.0',scripts:{test:'node index.js'}},null,2));
  fs.writeFileSync(path.join(dir,'README.md'),`# ${name}\n\nCreated with devforge init.\n`);
  console.log('Created',dir,'\nNext: cd',name,'&& devforge agent "build something"');return;}
 if(cmd==='chat'){const prompt=args.join(' ');if(!prompt){console.error('Usage: devforge chat "prompt"');process.exit(1);}
  const r=await api(cfg,'POST','/api/chat/send',{message:prompt});console.log(r.reply);return;}
 if(cmd==='agent'){const yes=args.includes('--yes');const task=args.filter(a=>a!=='--yes').join(' ');if(!task){console.error('Usage: devforge agent "task"');process.exit(1);}
  const files=gather(process.cwd());console.log(`Gathered ${Object.keys(files).length} files. Asking your model…`);
  const plan=await api(cfg,'POST','/api/agent',{task,files});
  console.log('\nSummary:',plan.summary);for(const f of plan.files)console.log('  '+(files[f.path]!==undefined?'modify':'create'),f.path,`(${f.content.length} chars)`);
  if(plan.commands&&plan.commands.length)console.log('Suggested commands:',plan.commands.join(', '));
  const ok=yes||(await ask('\nApply these changes? [y/N] '))==='y';if(!ok){console.log('Rejected — nothing written.');return;}
  const snapshot={};for(const f of plan.files){const dest=path.resolve(process.cwd(),f.path);
   if(!dest.startsWith(process.cwd()+path.sep)){console.error('Unsafe path blocked:',f.path);process.exit(1);}
   snapshot[f.path]=fs.existsSync(dest)?fs.readFileSync(dest,'utf8'):null;
   fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,f.content);}
  fs.writeFileSync(path.join(process.cwd(),'.devforge-undo.json'),JSON.stringify(snapshot));
  console.log('Applied',plan.files.length,'file(s). Undo with: devforge undo');
  for(const c of plan.commands||[]){console.log('$',c);const [bin,...rest]=c.split(/\s+/);spawnSync(process.platform==='win32'&&bin==='npm'?'npm.cmd':bin,rest,{stdio:'inherit',shell:false});}
  return;}
 if(cmd==='undo'){const f=path.join(process.cwd(),'.devforge-undo.json');if(!fs.existsSync(f)){console.error('No undo snapshot in this folder.');process.exit(1);}
  const snap=JSON.parse(fs.readFileSync(f,'utf8'));for(const[rel,content]of Object.entries(snap)){const dest=path.resolve(process.cwd(),rel);
   if(content===null)fs.rmSync(dest,{force:true});else{fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,content);}}
  fs.rmSync(f);console.log('Undone — previous files restored.');return;}
 if(cmd==='run'){const c=args.join(' ');const allowed=/^(node\s+\S+|npm\s+(test|run\s+\S+|--version)|python3?\s+\S+|git\s+(status|diff|log)|ls|dir)$/;
  if(!allowed.test(c)||/[;&|><`]/.test(c)){console.error('Blocked. Allowlist: node <file>, npm test/run, python <file>, git status/diff/log, ls/dir');process.exit(1);}
  if(c==='ls'||c==='dir'){console.log(fs.readdirSync(process.cwd()).join('\n'));return;}
  const [bin,...rest]=c.split(/\s+/);const r=spawnSync(process.platform==='win32'&&bin==='npm'?'npm.cmd':bin,rest,{stdio:'inherit',shell:false});process.exit(r.status||0);}
 if(cmd==='publish'){const folder=args[0];const slug=argVal(args,'--slug');if(!folder||!slug){console.error('Usage: devforge publish <folder> --slug <slug>');process.exit(1);}
  const dir=path.resolve(folder);const files={};(function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){if(e.name==='node_modules')continue;const p=path.join(d,e.name);
   if(e.isDirectory())walk(p);else if(fs.statSync(p).size<500000)files[path.relative(dir,p).replace(/\\/g,'/')]=fs.readFileSync(p,'utf8');}})(dir);
  const r=await api(cfg,'POST','/api/publish',{slug,name:path.basename(dir),files});console.log('Published:',cfg.server+r.url);return;}
 if(cmd==='sites'){const r=await api(cfg,'GET','/api/sites');for(const s of r.sites)console.log(s.published?'LIVE ':'draft',s.name,s.slug?cfg.server+'/sites/'+s.slug+'/':'');return;}
 console.error('Unknown command:',cmd,'\n');console.log(HELP);process.exit(1);}
main().catch(e=>{console.error('Error:',e.message);process.exit(1);});
