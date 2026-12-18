'use strict';
/* Qodora DevForge 1.0.0 — zero-dependency Node server.
   Storage: file-backed JSON DB (atomic writes) + per-user folders under data/.
   The store layer below is isolated so it can be swapped for Postgres later. */
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {spawn}=require('child_process');
const U=require('./lib/util');
const ROOT=__dirname, PUBLIC=path.join(ROOT,'public');
const DATA_DIR=process.env.DATA_DIR||path.join(ROOT,'data');
const DB_FILE=path.join(DATA_DIR,'db.json');
const PLANS=[
 {id:'free',name:'Free',monthly:0,yearly:0,dailyHours:1,siteLimit:6,blurb:'Ad-supported daily model-hours pool. Bring your own provider key or run Ollama locally.'},
 {id:'starter',name:'Starter',monthly:8,yearly:75,dailyHours:4,siteLimit:10,blurb:'For solo builders shipping side projects.'},
 {id:'plus',name:'Plus',monthly:25,yearly:234,dailyHours:12,siteLimit:25,blurb:'For professionals who code with AI every day.'},
 {id:'pro',name:'Pro',monthly:60,yearly:562,dailyHours:40,siteLimit:100,blurb:'Maximum hours, parallel workspaces and priority support.'},
 {id:'enterprise',name:'Enterprise',monthly:25,yearly:234,dailyHours:12,siteLimit:100,perSeat:true,blurb:'Per seat. Team controls, audit log and invoicing.'}];
const DEFAULT_MODELS=[
 {id:'m1',name:'GPT-class (via your provider)',model:'gpt-4o-mini',multiplier:1,note:'Set the exact model name in Provider settings.'},
 {id:'m2',name:'Claude-class (via OpenRouter)',model:'anthropic/claude-sonnet-4',multiplier:3,note:'Through OpenRouter or any OpenAI-compatible gateway.'},
 {id:'m3',name:'Llama local (Ollama)',model:'llama3.1',multiplier:0.2,note:'Runs free on your own PC with Ollama.'},
 {id:'m4',name:'Qwen Coder local (Ollama)',model:'qwen2.5-coder',multiplier:0.2,note:'Strong local coding model.'}];
function defaultDB(){return {users:[],sessions:[],projects:[],sites:[],chats:[],tasks:[],notes:[],jobs:[],webhooks:[],ads:[],adEvents:[],orders:[],enquiries:[],posts:[],models:JSON.parse(JSON.stringify(DEFAULT_MODELS)),plans:JSON.parse(JSON.stringify(PLANS)),integrations:[],mcp:[],apiKeys:[],usage:[],rewards:[],audit:[],runs:[]};}
let db;
function loadDB(){fs.mkdirSync(DATA_DIR,{recursive:true});if(fs.existsSync(DB_FILE)){try{db={...defaultDB(),...JSON.parse(fs.readFileSync(DB_FILE,'utf8'))};}catch{db=defaultDB();}}else db=defaultDB();saveDB();}
let saveTimer=null;
function saveDB(){fs.mkdirSync(DATA_DIR,{recursive:true});const tmp=DB_FILE+'.tmp';fs.writeFileSync(tmp,JSON.stringify(db,null,1));fs.renameSync(tmp,DB_FILE);}
function saveSoon(){clearTimeout(saveTimer);saveTimer=setTimeout(()=>{try{saveDB();}catch(e){if(!e.status||e.status>=500)console.error(e);}},50);}
function audit(userId,action,detail){db.audit.unshift({id:U.id('a_'),userId:userId||null,action,detail:String(detail||'').slice(0,300),at:U.now()});db.audit=db.audit.slice(0,1000);}
function planOf(user){return db.plans.find(p=>p.id===(user&&user.plan))||db.plans[0];}
function todayKey(){return new Date().toISOString().slice(0,10);}
function usageToday(userId){return db.usage.filter(u=>u.userId===userId&&u.day===todayKey()).reduce((s,u)=>s+u.hours,0);}
function usageSummary(user){const plan=planOf(user);const used=+usageToday(user.id).toFixed(4);const pool=plan.dailyHours+(user.bonusHours||0);return {plan:plan.id,planName:plan.name,dailyHours:plan.dailyHours,bonusHours:user.bonusHours||0,poolHours:pool,usedHours:used,remainingHours:+Math.max(0,pool-used).toFixed(4),day:todayKey()};}
function meter(user,kind,model,tokens,ms){const cat=db.models.find(m=>m.model===model);const mult=cat?cat.multiplier:1;const hours=Math.max(0.001,((tokens||500)/10000)*mult+(ms||0)/3600000*0.1);const rec={id:U.id('u_'),userId:user.id,kind,model:model||'',tokens:tokens||0,multiplier:mult,hours:+hours.toFixed(5),day:todayKey(),at:U.now()};db.usage.push(rec);saveSoon();return rec;}
function checkPool(user){const s=usageSummary(user);if(s.remainingHours<=0){const e=new Error(`Daily model-hours pool exhausted (${s.usedHours}/${s.poolHours}h). It resets at UTC midnight, or upgrade your plan / earn referral hours.`);e.status=402;throw e;}return s;}
// ---------- AI provider (OpenAI-compatible) ----------
function providerOf(user){const p=user.provider||{};return {preset:p.preset||'',baseUrl:(p.baseUrl||'').replace(/\/+$/,''),model:p.model||'',apiKey:p.apiKeyEnc?U.decryptText(p.apiKeyEnc):''};}
async function aiChat(user,messages,modelOverride){
 const p=providerOf(user);const model=modelOverride||p.model;
 if(!p.baseUrl||!model){const e=new Error('No AI provider connected. Open Settings → AI Provider and connect an OpenAI-compatible API, OpenRouter, or local Ollama (free). Non-AI features keep working without it.');e.status=400;e.code='NO_PROVIDER';throw e;}
 checkPool(user);const t0=Date.now();
 let res;try{res=await fetch(p.baseUrl+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',...(p.apiKey?{Authorization:'Bearer '+p.apiKey}:{})},body:JSON.stringify({model,messages,temperature:0.3}),signal:AbortSignal.timeout(120000)});}
 catch(err){const e=new Error('Could not reach your AI provider at '+p.baseUrl+' — check the base URL and that Ollama/your gateway is running. ('+err.message+')');e.status=502;throw e;}
 const text=await res.text();let data;try{data=JSON.parse(text);}catch{data=null;}
 if(!res.ok){const e=new Error('Provider error '+res.status+': '+((data&&data.error&&(data.error.message||data.error))||text.slice(0,300)));e.status=502;throw e;}
 const content=data&&data.choices&&data.choices[0]&&data.choices[0].message&&data.choices[0].message.content;
 if(content==null){const e=new Error('Provider returned no message content.');e.status=502;throw e;}
 const tokens=(data.usage&&data.usage.total_tokens)||Math.ceil((JSON.stringify(messages).length+content.length)/4);
 return {content,model,tokens,ms:Date.now()-t0};}
async function aiTest(user){const p=providerOf(user);if(!p.baseUrl)throw Object.assign(new Error('Set a base URL first.'),{status:400});
 try{const r=await fetch(p.baseUrl+'/models',{headers:p.apiKey?{Authorization:'Bearer '+p.apiKey}:{},signal:AbortSignal.timeout(15000)});
  if(r.ok){const d=await r.json().catch(()=>({}));return {ok:true,models:(d.data||[]).map(m=>m.id).slice(0,50)};}
  // some gateways lack /models — fall back to a tiny chat ping
  const out=await aiChat(user,[{role:'user',content:'Reply with exactly: ok'}]);return {ok:true,ping:out.content.slice(0,80)};}
 catch(e){if(e.status)throw e;throw Object.assign(new Error('Connection failed: '+e.message),{status:502});}}
// ---------- starters ----------
function starterFiles(kind,name){const n=U.esc(name||'My Site');
 const css=`body{font-family:system-ui,Segoe UI,Arial,sans-serif;margin:0;color:#0f172a;background:#f8fafc}header{background:linear-gradient(135deg,#0b1026,#312e81);color:#fff;padding:56px 20px;text-align:center}h1{margin:0 0 10px;font-size:40px}.btn{display:inline-block;background:#f59e0b;color:#111827;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:700}main{max-width:960px;margin:0 auto;padding:32px 20px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}.card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:20px}footer{text-align:center;color:#64748b;padding:28px}`;
 const page=(title,hero,cards)=>({'index.html':`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="stylesheet" href="style.css"></head><body><header><h1>${n}</h1><p>${hero}</p><p><a class="btn" href="#start">Get started</a></p></header><main id="start"><div class="grid">${cards.map(c=>`<section class="card"><h2>${c[0]}</h2><p>${c[1]}</p></section>`).join('')}</div></main><footer>Built with Qodora DevForge</footer><script src="app.js"><\/script></body></html>`,'style.css':css,'app.js':`console.log('${name||'site'} ready');\n`});
 switch(kind){
  case 'portfolio':return page(n+' — Portfolio','I design and build software that ships.',[['About','Tell your story here — edit this file in DevForge.'],['Projects','Showcase your best work with links and screenshots.'],['Contact','Add your email and social links.']]);
  case 'shop':return page(n+' — Shop','Quality products, honest prices, fast delivery.',[['Featured product','৳ 499 — replace with your real product and price.'],['Best seller','৳ 899 — add photos and a buy button.'],['New arrival','৳ 1,299 — connect payments when ready.']]);
  case 'dashboard':return page(n+' — Dashboard','Your numbers at a glance.',[['Revenue','৳ 0 — wire this to your real data.'],['Users','0 — connect your API in app.js.'],['Orders','0 — charts can be added with canvas.']]);
  case 'restaurant':return page(n,'Fresh food, cooked to order.',[['Menu','List dishes with prices.'],['Today special','Highlight one dish daily.'],['Book a table','Add phone / WhatsApp ordering.']]);
  case 'school':return page(n,'Learning for every child.',[['Admissions','Admission open — add dates and requirements.'],['Classes','Play group to Class 10.'],['Notice board','Publish notices for guardians.']]);
  default:return page(n,'One clear promise for your visitors.',[['Fast','A real starter you can edit right away.'],['Yours','Every file is editable in the Builder.'],['Live','Publish to a public URL in one click.']]);}}
const STARTERS=[['landing','Landing page'],['portfolio','Portfolio'],['shop','Shop'],['dashboard','Dashboard'],['restaurant','Restaurant'],['school','School']];
// ---------- http helpers ----------
function send(res,status,body,type='application/json; charset=utf-8',extra={}){const buf=Buffer.isBuffer(body)?body:Buffer.from(typeof body==='string'?body:JSON.stringify(body));res.writeHead(status,{'Content-Type':type,'Content-Length':buf.length,'X-Content-Type-Options':'nosniff','X-Frame-Options':'SAMEORIGIN','Referrer-Policy':'same-origin','Content-Security-Policy':"default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'",...extra});res.end(buf);}
const json=(res,status,obj,extra)=>send(res,status,obj,'application/json; charset=utf-8',extra);
function readBody(req){return new Promise((resolve,reject)=>{let size=0;const chunks=[];req.on('data',c=>{size+=c.length;if(size>8*1024*1024){reject(Object.assign(new Error('Body too large (8 MB limit)'),{status:413}));req.destroy();}else chunks.push(c);});req.on('end',()=>{const raw=Buffer.concat(chunks).toString('utf8');if(!raw)return resolve({});const ct=req.headers['content-type']||'';if(ct.includes('application/x-www-form-urlencoded'))return resolve(Object.fromEntries(new URLSearchParams(raw)));try{resolve(JSON.parse(raw));}catch{reject(Object.assign(new Error('Invalid JSON body'),{status:400}));}});req.on('error',reject);});}
function cookies(req){const out={};for(const part of (req.headers.cookie||'').split(';')){const i=part.indexOf('=');if(i>0)out[part.slice(0,i).trim()]=decodeURIComponent(part.slice(i+1).trim());}return out;}
const rateMap=new Map();
function rateLimit(key,limit,windowMs){const t=Date.now();const arr=(rateMap.get(key)||[]).filter(x=>t-x<windowMs);arr.push(t);rateMap.set(key,arr);return arr.length<=limit;}
function authUser(req){const bearer=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');
 if(bearer){const h=U.sha256(bearer);const k=db.apiKeys.find(x=>x.hash===h&&!x.revoked);if(k){k.lastUsed=U.now();const u=db.users.find(x=>x.id===k.userId&&!x.disabled);if(u)return {user:u,via:'apikey'};}}
 const tok=cookies(req).df_session;if(!tok)return null;const h=U.sha256(tok);const s=db.sessions.find(x=>x.hash===h&&new Date(x.expires)>new Date());if(!s)return null;const u=db.users.find(x=>x.id===s.userId&&!x.disabled);return u?{user:u,via:'cookie',session:s}:null;}
function requireAuth(req,res){const a=authUser(req);if(!a){json(res,401,{error:'Sign in required'});return null;}return a;}
function publicUser(u){const p=u.provider||{};return {id:u.id,name:u.name,email:u.email,plan:u.plan,role:u.role,referralCode:u.referralCode,bonusHours:u.bonusHours||0,createdAt:u.createdAt,provider:{preset:p.preset||'',baseUrl:p.baseUrl||'',model:p.model||'',hasKey:!!p.apiKeyEnc,keyMasked:p.apiKeyEnc?'•••••••• (saved, encrypted)':''}};}
function projectDir(userId,projectId){return path.join(DATA_DIR,'projects',userId,projectId);}
function siteDir(siteId){return path.join(DATA_DIR,'sites-data',siteId);}
function writeFiles(root,files){for(const [rel,content] of Object.entries(files)){const dest=U.safeJoin(root,rel);if(!dest)throw Object.assign(new Error('Unsafe path: '+rel),{status:400});fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,String(content));}}
const MIME={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.ico':'image/x-icon','.txt':'text/plain; charset=utf-8','.md':'text/plain; charset=utf-8','.webmanifest':'application/manifest+json'};
// ---------- marketing site (original copy/design) ----------
const NAV=[['/code','Code'],['/chat','Chat'],['/build','Build'],['/assistant','Assistant'],['/plans','Plans'],['/docs','Docs'],['/integrations','Integrations'],['/community','Community']];
function layout(title,body){return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${U.esc(title)} — Qodora DevForge</title><meta name="description" content="Qodora DevForge: one AI workspace to code, chat, build and ship."><link rel="icon" href="/favicon.svg"><link rel="manifest" href="/manifest.webmanifest"><link rel="stylesheet" href="/style.css"></head><body>
<header class="top"><a class="brand" href="/"><img src="/logo.svg" alt="" width="34" height="34"><span>Qodora <b>DevForge</b></span></a><nav>${NAV.map(n=>`<a href="${n[0]}">${n[1]}</a>`).join('')}</nav><div class="top-actions"><a class="ghost" href="/app">Sign in</a><a class="cta" href="/app?mode=register">Start free</a></div></header>
<main>${body}</main>
<footer class="foot"><div><b>Qodora DevForge</b><p>One AI workspace to code, chat, build and ship.<br>Built by Qodora Software Solution Service Ltd., Dhaka.</p></div>
<div><h4>Product</h4><a href="/code">Code agent</a><a href="/chat">Chat</a><a href="/build">Website builder</a><a href="/assistant">Forge Assistant</a><a href="/plans">Plans</a></div>
<div><h4>Company</h4><a href="/free">How free works</a><a href="/enterprise">Enterprise</a><a href="/students">Students</a><a href="/advertisers">Advertisers</a><a href="/community">Community</a></div>
<div><h4>Trust</h4><a href="/trust">Trust centre</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/docs">Documentation</a><a href="/integrations">Integrations</a></div></footer>
<script src="/site.js"></script></body></html>`;}
function hero(kicker,h1,sub,cta='Start free'){return `<section class="hero"><p class="kicker">${kicker}</p><h1>${h1}</h1><p class="sub">${sub}</p><p><a class="cta big" href="/app?mode=register">${cta}</a> <a class="ghost big" href="/docs">Read the docs</a></p><p class="install"><code>npm install -g .</code> then <code>devforge --help</code> · or just use the web app</p></section>`;}
function cards(items){return `<section class="cards">${items.map(i=>`<article class="card"><h3>${i[0]}</h3><p>${i[1]}</p></article>`).join('')}</section>`;}
function statsBar(){const users=db.users.length,projects=db.projects.length,sites=db.sites.filter(s=>s.published).length;return `<section class="stats"><div><b>${users}</b><span>registered builders</span></div><div><b>${projects}</b><span>projects created</span></div><div><b>${sites}</b><span>sites published live</span></div><div><b>${db.posts.length}</b><span>community posts</span></div></section><p class="note">Live counts from this server's real database — no invented numbers.</p>`;}
function planCards(){return `<section class="cards plans">${db.plans.map(p=>`<article class="card plan"><h3>${p.name}${p.perSeat?' <small>/ seat</small>':''}</h3><p class="price">$${p.monthly}<span>/month</span></p><p class="yearly">$${p.yearly}/year (about 22% less)</p><p>${p.blurb}</p><ul><li>${p.dailyHours} model-hours per day</li><li>Publish up to ${p.siteLimit} sites</li><li>Code, Chat, Builder &amp; Assistant</li><li>Bring your own AI provider or Ollama</li></ul><a class="cta" href="/app?mode=register">Choose ${p.name}</a></article>`).join('')}</section>`;}
const PAGES={
'/':()=>layout('Home',hero('QODORA DEVFORGE','One AI workspace to code, chat, build and ship.','A real coding agent with diffs you approve, a chat that remembers your sessions, a website builder that publishes live sites, and a personal assistant — in your browser and your terminal.')+statsBar()+cards([
 ['Code agent, with approval','The agent reads your project, proposes file changes as a reviewable diff, and only applies them when you approve. Undo restores the previous snapshot.'],
 ['Chat on your terms','Connect any OpenAI-compatible API, OpenRouter, or free local Ollama. Your key is encrypted at rest and never shown back to the browser.'],
 ['Builder that publishes','Start from real starters — landing, portfolio, shop, dashboard, restaurant, school — edit every file, publish to a live URL, download a zip.'],
 ['Forge Assistant','Tasks, reminders, notes, a daily brief and webhook automations that run whether or not an AI provider is connected.'],
 ['CLI for your terminal','<code>devforge agent "fix the login bug"</code> in any local folder, with the same approve-before-apply safety.'],
 ['Honest free tier','Free is ad-supported with a daily model-hours pool. Ads appear in waiting areas, never inside your code.']])+`<section class="band"><h2>How it works</h2><ol class="steps"><li><b>Create an account</b> — free, no card.</li><li><b>Connect a provider</b> — paste an API key, or run Ollama locally for free.</li><li><b>Build</b> — chat, run the agent, publish a site.</li><li><b>Ship</b> — download a zip, push with git, or keep hosting here.</li></ol></section>`),
'/code':()=>layout('Code',hero('CODE AGENT','Plan → edit → run → review. You approve every change.','DevForge gathers your project context, asks your model for structured file actions, validates every path, and shows a preview before anything touches disk.')+cards([
 ['Parallel workspaces','Create as many projects as you need and run agent turns in each; every run is logged with Planner, Explorer, Editor and Reviewer steps.'],
 ['Safe command runner','Run allowlisted commands (node, npm test/run, python, git status/diff/log) with timeouts. Shell chaining and destructive commands are blocked.'],
 ['Snapshots & undo','Every applied turn snapshots the previous files. One click undoes the last turn.'],
 ['GitHub import','Import a small public GitHub repo as a project through the GitHub API.'],
 ['CLI twin','The same agent works in your local folder via the <code>devforge</code> CLI.'],
 ['Your model','OpenAI-compatible, OpenRouter or Ollama — DevForge never pretends to have free frontier models.']])),
'/chat':()=>layout('Chat',hero('CHAT','Chat sessions that persist, metered fairly.','Every conversation is saved, searchable in your workspace, and metered against your daily model-hours pool with a clear per-model multiplier.')+cards([
 ['Sessions CRUD','Create, rename by first message, delete — history survives reloads.'],
 ['Model picker','Choose from the admin model catalog or your own provider model.'],
 ['Usage ledger','Every request records tokens, multiplier and hours used.'],
 ['No fake answers','Without a provider, chat tells you exactly how to connect one instead of inventing replies.']])),
'/build':()=>layout('Build',hero('WEBSITE & APP BUILDER','Describe it, edit it, publish it live.','Starters generate real editable files instantly — no AI required. With a provider connected, generate and edit sites from a prompt.')+cards([
 ['Six real starters','Landing, portfolio, shop, dashboard, restaurant and school — real HTML/CSS/JS you own.'],
 ['Publish up to 6 sites free','Live at <code>/sites/your-slug/</code> on this server, unpublish any time.'],
 ['Download as zip','Take your site anywhere — standard zip export.'],
 ['AI editing','Ask for changes; review the new files before they replace the old ones.']])),
'/assistant':()=>layout('Forge Assistant',hero('FORGE ASSISTANT','Your day, organised next to your code.','Tasks, reminders, notes and webhooks with a daily brief — the personal-assistant surface of DevForge.')+cards([
 ['Tasks & reminders','Due dates, done states and overdue highlighting.'],
 ['Notes & memory','Keep project memory beside the code it belongs to.'],
 ['Daily brief','Today\'s tasks, reminders, usage and projects in one view.'],
 ['Webhooks','Register URLs, send test pings, and see the logged result.']])),
'/plans':()=>layout('Plans',hero('PLANS','Simple pricing, honest limits.','Free is ad-supported. Paid plans raise your daily model-hours pool and site limit. AI runs on your own provider key or local Ollama — that is how the free tier stays real.')+planCards()+`<section class="band"><h2>Payments</h2><p>Upgrade inside the app: it creates an order/invoice record. An admin activates your plan after payment (bank transfer, mobile banking, or Stripe when the operator configures keys). No fake checkout, no card form pretending to work.</p></section>`),
'/free':()=>layout('How free works',hero('HOW FREE WORKS','Free means ad-supported, not magic.','DevForge does not run free frontier models. Your AI calls go to a provider you connect — including free local Ollama — and the free plan is funded by clearly labelled ads in waiting areas.')+cards([
 ['Daily pool','Free includes a daily model-hours pool that resets at UTC midnight.'],
 ['Ads in waiting surfaces','Labelled “Ad”, in the sidebar/waiting area — never inside your code or published sites.'],
 ['Rewards','Invite friends with your referral code; both sides earn bonus hours.'],
 ['Upgrade any time','Starter $8, Plus $25, Pro $60 per month.']])),
'/enterprise':()=>layout('Enterprise',hero('ENTERPRISE','DevForge for teams, $25 per seat.','Team workspaces on your own deployment: run the same zero-dependency server on your VPS, keep data on your disk, and bring your own model provider.')+cards([
 ['Self-hostable','Dockerfile and docker-compose included; data stays on your infrastructure.'],
 ['Audit log','Admin actions, orders and activations are recorded.'],
 ['Bring your own keys','Per-user encrypted provider keys; no vendor lock-in.'],
 ['Invoicing','Order records with manual activation fit local payment methods.']])+enquiryForm('enterprise')),
'/students':()=>layout('Students',hero('STUDENTS','Learn to ship real software.','Start free, run Ollama locally at zero API cost, publish up to 6 sites for your portfolio, and read every diff the agent proposes — that is how you learn.')+cards([
 ['Free local AI','Ollama + Qwen Coder runs on a student laptop.'],
 ['Portfolio hosting','Publish class projects to live URLs.'],
 ['Readable diffs','Approve changes line by line instead of blindly accepting.']])+enquiryForm('students')),
'/advertisers':()=>layout('Advertisers',hero('ADVERTISERS','Reach builders while they wait, not while they code.','Ads appear in labelled waiting/sidebar slots inside the app. Campaigns support weighting, impression and click tracking.')+cards([
 ['Labelled, always','Every ad is marked “Ad”. No disguised placements.'],
 ['Measured','Impressions and clicks are tracked per campaign.'],
 ['Relevant audience','Developers, students and small-business builders in Bangladesh and beyond.']])+enquiryForm('advertiser')),
'/integrations':()=>layout('Integrations',hero('INTEGRATIONS','Connect the tools you already use — honestly.','DevForge uses token/webhook connections you control. We label them as such instead of faking one-click OAuth.')+cards([
 ['GitHub','Import public repos; store a token (encrypted) for private workflows.'],
 ['Google / Gmail / Calendar / Drive','Store connection config and use webhooks; full OAuth is on the roadmap.'],
 ['Slack, Notion, Linear','Webhook-based notifications and task sync config.'],
 ['Vercel, Supabase, Stripe','Deployment, database and payment config storage for your projects.'],
 ['MCP servers','Register Model Context Protocol servers and ping-test them.'],
 ['Custom webhooks','Any URL, test ping, logged result.']])),
'/trust':()=>layout('Trust',hero('TRUST CENTRE','Security you can inspect.','DevForge is a small, auditable, zero-dependency codebase. Here is exactly how it protects you — and what it does not claim.')+cards([
 ['Passwords','scrypt-hashed, never stored in plain text. Sessions are httpOnly cookies with expiry.'],
 ['Provider keys','AES-256-GCM encrypted with the server secret; masked in the UI; never returned to the browser.'],
 ['CSRF & headers','SameSite cookies, origin checks on state-changing requests, security headers on every response.'],
 ['Path safety','Project file access is traversal-guarded; agent paths are validated before apply.'],
 ['Command safety','Allowlisted runner, no shell, timeouts, destructive commands blocked.'],
 ['Honest limits','Single-node file database in v1; no native mobile/desktop binary (installable PWA + CLI + web).']])),
'/privacy':()=>layout('Privacy',`<section class="doc"><h1>Privacy Policy</h1><p><i>Qodora DevForge — original policy, effective 2026-12-19.</i></p>
<h2>What we store</h2><p>Your account (name, email, scrypt password hash), your projects and site files, chat sessions, tasks, notes, usage records, and provider configuration (API keys encrypted with AES-256-GCM).</p>
<h2>AI providers</h2><p>When you use chat or the agent, your prompts and relevant project files are sent to the AI provider <b>you</b> configured (for example OpenRouter or your local Ollama). Their policies apply to that traffic. DevForge does not sell your data.</p>
<h2>Ads</h2><p>The free plan shows labelled ads. We record ad impressions and clicks in aggregate per campaign. Ads never appear inside your code or published sites.</p>
<h2>Your controls</h2><p>You can delete projects, sites, chats, notes and API keys at any time. Contact the operator to delete your account and its data.</p>
<h2>Cookies</h2><p>One httpOnly session cookie keeps you signed in. No third-party tracking cookies.</p></section>`),
'/terms':()=>layout('Terms',`<section class="doc"><h1>Terms of Service</h1><p><i>Qodora DevForge — original terms, effective 2026-12-19.</i></p>
<h2>The service</h2><p>DevForge provides a coding agent, chat, website builder and assistant. AI output comes from the provider you connect; review it before use. You are responsible for code you ship.</p>
<h2>Acceptable use</h2><p>No abuse of the command runner, no attempts to access other users' data, no hosting of unlawful content on published sites. Operators may disable accounts that violate these terms.</p>
<h2>Plans &amp; payments</h2><p>Plan prices are shown on the Plans page. Upgrades create an order record and are activated by an admin after payment. Daily model-hours pools reset at UTC midnight and do not roll over, except referral bonus hours.</p>
<h2>Availability</h2><p>The service is provided “as is” without warranty. Keep your own backups — zip export is provided for sites and projects.</p></section>`),
'/docs':()=>layout('Docs',docsHtml()),
'/community':()=>layout('Community',communityHtml()),
};
function enquiryForm(kind){return `<section class="band"><h2>Talk to us</h2><form class="enquiry" data-kind="${kind}"><label>Your name<input name="name" required></label><label>Email<input name="email" type="email" required></label><label>Message<textarea name="message" required rows="4"></textarea></label><button class="cta" type="submit">Send enquiry</button><p class="form-msg" role="status"></p></form></section>`;}
function docsHtml(){return `<section class="doc"><h1>DevForge documentation</h1>
<h2>Quick start (web)</h2><ol><li>Create a free account in the <a href="/app">app</a>.</li><li>Open <b>Settings → AI Provider</b>. Choose a preset and save.</li><li>Use Chat, Code, Build and Assistant from the dashboard.</li></ol>
<h2>Free local AI with Ollama</h2><ol><li>Install Ollama from ollama.com on your PC.</li><li>Run <code>ollama pull qwen2.5-coder</code> (or <code>llama3.1</code>).</li><li>In DevForge provider settings choose <b>Ollama (local)</b>: base URL <code>http://localhost:11434/v1</code>, model <code>qwen2.5-coder</code>, no API key.</li><li>Click <b>Test connection</b>. Note: if DevForge runs on a remote server, “localhost” is that server — run DevForge locally or use a tunnel for local Ollama.</li></ol>
<h2>OpenRouter / OpenAI-compatible</h2><p>Choose the preset, paste your API key, pick a model name exactly as the provider lists it, and test. Keys are AES-256-GCM encrypted and never shown again.</p>
<h2>Code agent</h2><p>Create a project, edit files, then prompt the agent. It returns structured file actions; you review the preview and Approve or Reject. Undo restores the snapshot. The command runner allows node, npm test/run, python, and git status/diff/log.</p>
<h2>Website builder</h2><p>Pick a starter, edit files, publish to <code>/sites/&lt;slug&gt;/</code>. Free plan: up to 6 published sites. Download any site as a zip.</p>
<h2>CLI</h2><pre>npm install -g .
devforge login --server http://localhost:3000 --key df_...
devforge agent "add a contact page"
devforge publish ./my-site --slug my-site
devforge undo</pre>
<h2>API</h2><p>Generate an API key in Settings, then call <code>GET /api/me</code>, <code>GET /api/usage</code>, <code>POST /api/chat/send</code>, <code>POST /api/agent</code> with <code>Authorization: Bearer df_...</code>.</p>
<h2>Self-hosting</h2><p><code>node server.js</code> (Node 18+, zero dependencies), or <code>docker compose up</code>. Set <code>SERVER_SECRET</code>, <code>ADMIN_EMAIL</code> and <code>ADMIN_PASSWORD</code> in production.</p>
<h2>Honest limits</h2><p>Single-node file database; PWA instead of native mobile/desktop binaries in v1; payments are manual-activation (Stripe keys can be added by the operator); integrations are token/webhook based, not fake OAuth.</p></section>`;}
function communityHtml(){const posts=db.posts.slice(0,50).map(p=>`<article class="card post"><h3>${U.esc(p.title)}</h3><p>${U.esc(p.body)}</p><small>by ${U.esc(p.authorName)} · ${U.esc(p.at.slice(0,10))}</small></article>`).join('')||'<p>No posts yet — be the first.</p>';
 return `<section class="hero"><p class="kicker">COMMUNITY</p><h1>Builders helping builders.</h1><p class="sub">Real posts from this server's database. Sign in to post.</p></section><section class="band"><h2>New post</h2><form id="post-form"><label>Title<input name="title" required maxlength="140"></label><label>Message<textarea name="body" required rows="4" maxlength="4000"></textarea></label><button class="cta" type="submit">Post</button><p class="form-msg" role="status"></p></form></section><section class="cards">${posts}</section>`;}
// ---------- command runner (allowlist, no shell) ----------
function parseArgs(s){const out=[];let cur='',q=null;for(const ch of String(s)){if(q){if(ch===q)q=null;else cur+=ch;}else if(ch==='"'||ch==="'")q=ch;else if(/\s/.test(ch)){if(cur)out.push(cur);cur='';}else cur+=ch;}if(cur)out.push(cur);return out;}
function validateCommand(cmd){const raw=String(cmd||'').trim();if(!raw)return 'Empty command';if(/[;&|><`$\\]|\$\(/.test(raw))return 'Shell chaining/redirection is blocked. Run one allowlisted command at a time.';
 const [bin,...args]=parseArgs(raw);
 if(bin==='ls'||bin==='dir')return null;
 if(bin==='node'){if(args.some(a=>['-e','--eval','-p','--print'].includes(a)))return 'node -e is blocked; run a project file instead.';return args.length?null:'Usage: node <file.js>';}
 if(bin==='npm')return (args[0]==='test'||(args[0]==='run'&&args[1])||args[0]==='--version')?null:'Only: npm test, npm run <script>, npm --version';
 if(bin==='python'||bin==='python3')return args.length&&!args[0].startsWith('-')?null:'Usage: python <file.py>';
 if(bin==='git')return ['status','diff','log'].includes(args[0])?null:'Only: git status | diff | log';
 return `Command not allowlisted: ${bin}. Allowed: node, npm test/run, python, git status/diff/log, ls/dir.`;}
function runCommand(cmd,cwd){return new Promise(resolve=>{const err=validateCommand(cmd);if(err)return resolve({ok:false,output:err});
 const [bin,...args]=parseArgs(cmd);
 if(bin==='ls'||bin==='dir'){try{return resolve({ok:true,output:U.listFiles(cwd).join('\n')||'(empty)'});}catch(e){return resolve({ok:false,output:e.message});}}
 const exe=process.platform==='win32'&&bin==='npm'?'npm.cmd':bin;
 const child=spawn(exe,args,{cwd,shell:false,timeout:20000,env:{...process.env,CI:'1'}});let out='';
 child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>out+=d);
 child.on('error',e=>resolve({ok:false,output:out+e.message}));
 child.on('close',code=>resolve({ok:code===0,code,output:out.slice(0,20000)||`(exit ${code})`}));});}
// ---------- agent core ----------
function extractJson(text){const a=text.indexOf('{'),b=text.lastIndexOf('}');if(a<0||b<=a)throw Object.assign(new Error('Model did not return structured JSON actions. Try again or use a stronger coding model.'),{status:502});return JSON.parse(text.slice(a,b+1));}
async function agentPlan(user,task,files){const ctx=Object.entries(files).slice(0,40).map(([p,c])=>`--- FILE: ${p} ---\n${String(c).slice(0,6000)}`).join('\n\n');
 const sys='You are the DevForge coding agent. Reply with ONLY a JSON object, no markdown fences: {"summary":"what you changed and why","files":[{"path":"relative/path","content":"full new file content"}],"commands":["npm test"]}. Paths must be relative, no .. . Include complete file contents for every file you create or modify. Keep changes focused.';
 const out=await aiChat(user,[{role:'system',content:sys},{role:'user',content:`Task: ${task}\n\nProject files:\n${ctx||'(empty project)'}`}]);
 const plan=extractJson(out.content);
 if(!Array.isArray(plan.files))throw Object.assign(new Error('Model JSON missing files array.'),{status:502});
 for(const f of plan.files){if(!U.validRelPath(f.path)||typeof f.content!=='string'||f.content.length>500000)throw Object.assign(new Error('Model proposed an unsafe or oversized file: '+f.path),{status:502});}
 plan.commands=(plan.commands||[]).filter(c=>!validateCommand(c)).slice(0,5);
 meter(user,'agent',out.model,out.tokens,out.ms);
 return {summary:String(plan.summary||'Agent changes'),files:plan.files,commands:plan.commands,model:out.model};}
function pickAd(){const active=db.ads.filter(a=>a.active);if(!active.length)return null;const total=active.reduce((s,a)=>s+(a.weight||1),0);let r=Math.random()*total;for(const a of active){r-=(a.weight||1);if(r<=0)return a;}return active[0];}
function ownProject(user,id){return db.projects.find(p=>p.id===id&&p.userId===user.id);}
function ownSite(user,id){return db.sites.find(s=>s.id===id&&s.userId===user.id);}
function projectFiles(user,project){const root=projectDir(user.id,project.id);const out={};for(const rel of U.listFiles(root).slice(0,200)){try{const c=fs.readFileSync(path.join(root,rel),'utf8');if(c.length<=200000)out[rel]=c;}catch{}}return out;}
// ---------- API ----------
async function handleApi(req,res,url){
 const p=url.pathname,m=req.method;
 const body=(m==='POST'||m==='PUT'||m==='PATCH'||m==='DELETE')?await readBody(req):{};
 // CSRF: SameSite cookie + origin check for cookie-authenticated writes
 if(m!=='GET'&&req.headers.origin){try{const o=new URL(req.headers.origin);if(o.host!==req.headers.host)return json(res,403,{error:'Cross-origin request blocked (CSRF protection)'});}catch{return json(res,403,{error:'Bad origin'});}}
 const seg=p.split('/').filter(Boolean); // ['api',...]
 const route=seg.slice(1).join('/');
 // public
 if(route==='stats'&&m==='GET')return json(res,200,{users:db.users.length,projects:db.projects.length,publishedSites:db.sites.filter(s=>s.published).length,posts:db.posts.length});
 if(route==='plans'&&m==='GET')return json(res,200,{plans:db.plans});
 if(route==='models'&&m==='GET')return json(res,200,{models:db.models});
 if(route==='enquiry'&&m==='POST'){if(!rateLimit('enq:'+req.socket.remoteAddress,10,3600000))return json(res,429,{error:'Too many enquiries, try later.'});
  const {name,email,message,kind}=body;if(!name||!/@/.test(email||'')||!message)return json(res,400,{error:'Name, valid email and message required'});
  const e={id:U.id('e_'),kind:kind||'general',name,email,message:String(message).slice(0,4000),at:U.now()};db.enquiries.unshift(e);saveSoon();return json(res,201,{ok:true,id:e.id});}
 if(route==='ads/next'&&m==='GET'){const ad=pickAd();if(!ad)return json(res,200,{ad:null});db.adEvents.push({id:U.id('ae_'),adId:ad.id,type:'impression',at:U.now()});saveSoon();return json(res,200,{ad:{id:ad.id,title:ad.title,body:ad.body,url:'/ads/click/'+ad.id}});}
 if(route==='setup'&&m==='POST'){if(db.users.some(u=>u.role==='admin'))return json(res,403,{error:'Admin already exists'});
  const {name,email,password}=body;const err=validateAccount(name,email,password);if(err)return json(res,400,{error:err});
  const user=createUser(name,email,password,'enterprise','admin');saveDB();return json(res,201,{ok:true,user:publicUser(user)});}
 if(route==='auth/register'&&m==='POST'){if(!rateLimit('reg:'+req.socket.remoteAddress,20,3600000))return json(res,429,{error:'Too many sign-ups from this network, try later.'});
  const {name,email,password,referralCode}=body;const err=validateAccount(name,email,password);if(err)return json(res,400,{error:err});
  if(db.users.some(u=>u.email===email.toLowerCase()))return json(res,409,{error:'Email already registered — sign in instead.'});
  const user=createUser(name,email,password,'free','user');
  if(referralCode){const ref=db.users.find(u=>u.referralCode===String(referralCode).trim().toUpperCase()&&u.id!==user.id);
   if(ref){for(const u of [user,ref]){u.bonusHours=(u.bonusHours||0)+0.5;db.rewards.unshift({id:U.id('r_'),userId:u.id,hours:0.5,reason:u===user?'Referral signup bonus':'Referral invite bonus',at:U.now()});}}}
  audit(user.id,'register',user.email);saveDB();return startSession(res,user,201);}
 if(route==='auth/login'&&m==='POST'){if(!rateLimit('login:'+req.socket.remoteAddress+':'+(body.email||''),15,900000))return json(res,429,{error:'Too many login attempts — wait 15 minutes.'});
  const user=db.users.find(u=>u.email===String(body.email||'').toLowerCase());
  if(!user||!U.verifyPassword(String(body.password||''),user.passwordHash))return json(res,401,{error:'Wrong email or password'});
  if(user.disabled)return json(res,403,{error:'Account disabled by admin'});
  return startSession(res,user,200);}
 if(route==='auth/logout'&&m==='POST'){const tok=cookies(req).df_session;if(tok){const h=U.sha256(tok);db.sessions=db.sessions.filter(s=>s.hash!==h);saveSoon();}
  return json(res,200,{ok:true},{'Set-Cookie':'df_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax'});}
 if(route==='posts'&&m==='GET')return json(res,200,{posts:db.posts.slice(0,100)});
 // everything below needs auth
 const a=requireAuth(req,res);if(!a)return;const user=a.user;
 if(route==='me'&&m==='GET')return json(res,200,{user:publicUser(user),usage:usageSummary(user),via:a.via});
 if(route==='usage'&&m==='GET')return json(res,200,{summary:usageSummary(user),ledger:db.usage.filter(u=>u.userId===user.id).slice(-100).reverse(),rewards:db.rewards.filter(r=>r.userId===user.id).slice(0,50)});
 if(route==='provider'&&m==='PUT'){const {preset,baseUrl,model,apiKey}=body;
  if(baseUrl&&!/^https?:\/\//.test(baseUrl))return json(res,400,{error:'Base URL must start with http:// or https://'});
  user.provider={preset:preset||'custom',baseUrl:String(baseUrl||'').replace(/\/+$/,''),model:String(model||''),apiKeyEnc:apiKey?U.encryptText(apiKey):(user.provider&&user.provider.apiKeyEnc)||''};
  audit(user.id,'provider.update',user.provider.preset+' '+user.provider.baseUrl);saveDB();return json(res,200,{ok:true,user:publicUser(user)});}
 if(route==='provider/test'&&m==='POST'){const r=await aiTest(user);return json(res,200,r);}
 // chat
 if(route==='chats'&&m==='GET')return json(res,200,{chats:db.chats.filter(c=>c.userId===user.id).map(c=>({id:c.id,title:c.title,updatedAt:c.updatedAt,messages:c.messages.length}))});
 if(route==='chats'&&m==='POST'){const c={id:U.id('c_'),userId:user.id,title:body.title||'New chat',messages:[],createdAt:U.now(),updatedAt:U.now()};db.chats.unshift(c);saveDB();return json(res,201,{chat:c});}
 if(seg[1]==='chats'&&seg[2]){const c=db.chats.find(x=>x.id===seg[2]&&x.userId===user.id);if(!c)return json(res,404,{error:'Chat not found'});
  if(m==='GET'&&seg.length===3)return json(res,200,{chat:c});
  if(m==='DELETE'&&seg.length===3){db.chats=db.chats.filter(x=>x.id!==c.id);saveDB();return json(res,200,{ok:true});}
  if(m==='POST'&&seg[3]==='send'){const msg=String(body.message||'').trim();if(!msg)return json(res,400,{error:'Message required'});
   const history=[{role:'system',content:'You are Forge, the helpful assistant inside Qodora DevForge. Be concise and practical.'},...c.messages.slice(-20).map(x=>({role:x.role,content:x.content})),{role:'user',content:msg}];
   const out=await aiChat(user,history,body.model||undefined);meter(user,'chat',out.model,out.tokens,out.ms);
   c.messages.push({role:'user',content:msg,at:U.now()},{role:'assistant',content:out.content,at:U.now(),model:out.model});
   if(c.title==='New chat')c.title=msg.slice(0,60);c.updatedAt=U.now();saveDB();
   return json(res,200,{reply:out.content,model:out.model,usage:usageSummary(user)});}}
 if(route==='chat/send'&&m==='POST'){const msg=String(body.message||'').trim();if(!msg)return json(res,400,{error:'Message required'});
  const out=await aiChat(user,[{role:'user',content:msg}],body.model||undefined);meter(user,'chat',out.model,out.tokens,out.ms);
  return json(res,200,{reply:out.content,model:out.model,usage:usageSummary(user)});}
 // projects + files
 if(route==='projects'&&m==='GET')return json(res,200,{projects:db.projects.filter(p=>p.userId===user.id)});
 if(route==='projects'&&m==='POST'){const name=String(body.name||'Untitled project').slice(0,80);const proj={id:U.id('p_'),userId:user.id,name,createdAt:U.now()};
  db.projects.unshift(proj);const root=projectDir(user.id,proj.id);fs.mkdirSync(root,{recursive:true});
  writeFiles(root,{'README.md':`# ${name}\n\nCreated in Qodora DevForge.\n`,'index.js':`console.log("Hello from ${name}");\n`,'package.json':JSON.stringify({name:name.toLowerCase().replace(/[^a-z0-9]+/g,'-'),version:'1.0.0',scripts:{test:'node index.js'}},null,2)});
  saveDB();return json(res,201,{project:proj});}
 if(seg[1]==='projects'&&seg[2]){const proj=ownProject(user,seg[2]);if(!proj)return json(res,404,{error:'Project not found'});const root=projectDir(user.id,proj.id);
  if(m==='DELETE'&&seg.length===3){db.projects=db.projects.filter(p=>p.id!==proj.id);fs.rmSync(root,{recursive:true,force:true});saveDB();return json(res,200,{ok:true});}
  if(route.endsWith('/files')&&m==='GET')return json(res,200,{files:U.listFiles(root)});
  if(route.endsWith('/file')&&m==='GET'){const dest=U.safeJoin(root,url.searchParams.get('path'));if(!dest||!fs.existsSync(dest))return json(res,404,{error:'File not found'});return json(res,200,{path:url.searchParams.get('path'),content:fs.readFileSync(dest,'utf8')});}
  if(route.endsWith('/file')&&m==='PUT'){if(!U.validRelPath(body.path))return json(res,400,{error:'Unsafe path'});if(String(body.content||'').length>500000)return json(res,413,{error:'File too large (500 KB)'});writeFiles(root,{[body.path]:body.content||''});return json(res,200,{ok:true});}
  if(route.endsWith('/file')&&m==='DELETE'){const dest=U.safeJoin(root,body.path);if(!dest||!fs.existsSync(dest))return json(res,404,{error:'File not found'});fs.rmSync(dest);return json(res,200,{ok:true});}
  if(route.endsWith('/rename')&&m==='POST'){const from=U.safeJoin(root,body.from),to=U.safeJoin(root,body.to);if(!from||!to||!U.validRelPath(body.to))return json(res,400,{error:'Unsafe path'});if(!fs.existsSync(from))return json(res,404,{error:'Source not found'});fs.mkdirSync(path.dirname(to),{recursive:true});fs.renameSync(from,to);return json(res,200,{ok:true});}
  if(route.endsWith('/run')&&m==='POST'){const r=await runCommand(body.command,root);db.jobs.unshift({id:U.id('j_'),userId:user.id,kind:'command',label:body.command,ok:r.ok,output:String(r.output).slice(0,2000),at:U.now()});saveSoon();return json(res,200,r);}
  if(route.endsWith('/agent')&&m==='POST'){const task=String(body.task||'').trim();if(!task)return json(res,400,{error:'Describe the task'});
   const steps=[{step:'Planner',detail:'Task received: '+task.slice(0,200),at:U.now()}];
   const files=projectFiles(user,proj);steps.push({step:'Explorer',detail:Object.keys(files).length+' files gathered as context',at:U.now()});
   const plan=await agentPlan(user,task,files);steps.push({step:'Editor',detail:plan.files.length+' file change(s) proposed by '+plan.model,at:U.now()});
   steps.push({step:'Reviewer',detail:'Paths validated; awaiting your approval',at:U.now()});
   const run={id:U.id('run_'),userId:user.id,projectId:proj.id,task,summary:plan.summary,files:plan.files,commands:plan.commands,steps,status:'pending',createdAt:U.now()};
   db.runs.unshift(run);saveDB();return json(res,200,{run:{id:run.id,summary:run.summary,files:run.files.map(f=>({path:f.path,preview:f.content.slice(0,4000)})),commands:run.commands,steps}});}
  if(route.endsWith('/zip')&&m==='GET'){const files=U.listFiles(root).map(rel=>({name:rel,data:fs.readFileSync(path.join(root,rel))}));return send(res,200,U.makeZip(files),'application/zip',{'Content-Disposition':`attachment; filename="${proj.name.replace(/\W+/g,'-')}.zip"`});}}
 if(seg[1]==='runs'&&seg[2]){const run=db.runs.find(r=>r.id===seg[2]&&r.userId===user.id);if(!run)return json(res,404,{error:'Run not found'});const proj=ownProject(user,run.projectId);if(!proj)return json(res,404,{error:'Project gone'});const root=projectDir(user.id,proj.id);
  if(seg[3]==='approve'&&m==='POST'){if(run.status!=='pending')return json(res,409,{error:'Run already '+run.status});
   run.snapshot={};for(const f of run.files){const dest=U.safeJoin(root,f.path);run.snapshot[f.path]=dest&&fs.existsSync(dest)?fs.readFileSync(dest,'utf8'):null;}
   writeFiles(root,Object.fromEntries(run.files.map(f=>[f.path,f.content])));run.status='applied';run.steps.push({step:'Apply',detail:run.files.length+' file(s) written after approval',at:U.now()});
   let testOutput='';for(const cmd of run.commands||[]){const r=await runCommand(cmd,root);testOutput+=`$ ${cmd}\n${r.output}\n`;run.steps.push({step:'Test',detail:cmd+' → '+(r.ok?'ok':'failed'),at:U.now()});}
   audit(user.id,'agent.apply',proj.name+': '+run.summary);saveDB();return json(res,200,{ok:true,testOutput,steps:run.steps});}
  if(seg[3]==='reject'&&m==='POST'){run.status='rejected';saveDB();return json(res,200,{ok:true});}
  if(seg[3]==='undo'&&m==='POST'){if(run.status!=='applied'||!run.snapshot)return json(res,409,{error:'Nothing to undo for this run'});
   for(const [rel,content] of Object.entries(run.snapshot)){const dest=U.safeJoin(root,rel);if(!dest)continue;if(content===null)fs.rmSync(dest,{force:true});else{fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,content);}}
   run.status='undone';saveDB();return json(res,200,{ok:true});}}
 if(route==='runs'&&m==='GET')return json(res,200,{runs:db.runs.filter(r=>r.userId===user.id).slice(0,50).map(r=>({id:r.id,projectId:r.projectId,task:r.task,summary:r.summary,status:r.status,steps:r.steps,createdAt:r.createdAt}))});
 // stateless agent for CLI
 if(route==='agent'&&m==='POST'){const task=String(body.task||'').trim();if(!task)return json(res,400,{error:'Task required'});
  const files=body.files&&typeof body.files==='object'?body.files:{};const plan=await agentPlan(user,task,files);return json(res,200,plan);}
 // builder sites
 if(route==='starters'&&m==='GET')return json(res,200,{starters:STARTERS});
 if(route==='sites'&&m==='GET')return json(res,200,{sites:db.sites.filter(s=>s.userId===user.id)});
 if(route==='sites'&&m==='POST'){const name=String(body.name||'My Site').slice(0,80);const kind=STARTERS.some(s=>s[0]===body.starter)?body.starter:'landing';
  const site={id:U.id('s_'),userId:user.id,name,starter:kind,slug:null,published:false,createdAt:U.now()};db.sites.unshift(site);
  const root=siteDir(site.id);fs.mkdirSync(root,{recursive:true});writeFiles(root,starterFiles(kind,name));saveDB();return json(res,201,{site});}
 if(seg[1]==='sites'&&seg[2]){const site=ownSite(user,seg[2]);if(!site)return json(res,404,{error:'Site not found'});const root=siteDir(site.id);
  if(m==='DELETE'&&seg.length===3){db.sites=db.sites.filter(s=>s.id!==site.id);fs.rmSync(root,{recursive:true,force:true});saveDB();return json(res,200,{ok:true});}
  if(route.endsWith('/files')&&m==='GET'){const out={};for(const rel of U.listFiles(root))out[rel]=fs.readFileSync(path.join(root,rel),'utf8');return json(res,200,{files:out});}
  if(route.endsWith('/file')&&m==='PUT'){if(!U.validRelPath(body.path))return json(res,400,{error:'Unsafe path'});writeFiles(root,{[body.path]:body.content||''});return json(res,200,{ok:true});}
  if(route.endsWith('/publish')&&m==='POST'){const slug=String(body.slug||site.slug||site.name).toLowerCase().replace(/[^a-z0-9-]+/g,'-').replace(/^-+|-+$/g,'');
   if(!/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug))return json(res,400,{error:'Slug must be 2-49 chars: lowercase letters, numbers, hyphens'});
   if(db.sites.some(s=>s.slug===slug&&s.id!==site.id&&s.published))return json(res,409,{error:'Slug already taken'});
   const limit=planOf(user).siteLimit;const published=db.sites.filter(s=>s.userId===user.id&&s.published&&s.id!==site.id).length;
   if(published>=limit)return json(res,403,{error:`Your ${planOf(user).name} plan allows ${limit} published sites. Unpublish one or upgrade.`});
   site.slug=slug;site.published=true;saveDB();return json(res,200,{ok:true,url:'/sites/'+slug+'/',site});}
  if(route.endsWith('/unpublish')&&m==='POST'){site.published=false;saveDB();return json(res,200,{ok:true,site});}
  if(route.endsWith('/ai-edit')&&m==='POST'){const prompt=String(body.prompt||'').trim();if(!prompt)return json(res,400,{error:'Describe the change'});
   const files={};for(const rel of U.listFiles(root))files[rel]=fs.readFileSync(path.join(root,rel),'utf8');
   const plan=await agentPlan(user,'Edit this website: '+prompt,files);writeFiles(root,Object.fromEntries(plan.files.map(f=>[f.path,f.content])));saveSoon();
   return json(res,200,{ok:true,summary:plan.summary,changed:plan.files.map(f=>f.path)});}
  if(route.endsWith('/zip')&&m==='GET'){const files=U.listFiles(root).map(rel=>({name:rel,data:fs.readFileSync(path.join(root,rel))}));return send(res,200,U.makeZip(files),'application/zip',{'Content-Disposition':`attachment; filename="${site.name.replace(/\W+/g,'-')}.zip"`});}}
 // CLI publish upload
 if(route==='publish'&&m==='POST'){const slug=String(body.slug||'').toLowerCase();if(!/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug))return json(res,400,{error:'Valid slug required'});
  if(!body.files||typeof body.files!=='object')return json(res,400,{error:'files object required'});
  let site=db.sites.find(s=>s.userId===user.id&&s.slug===slug);
  if(!site){const limit=planOf(user).siteLimit;if(db.sites.filter(s=>s.userId===user.id&&s.published).length>=limit)return json(res,403,{error:`Site limit (${limit}) reached for your plan`});
   site={id:U.id('s_'),userId:user.id,name:body.name||slug,starter:'cli',slug,published:true,createdAt:U.now()};db.sites.unshift(site);}
  const root=siteDir(site.id);fs.mkdirSync(root,{recursive:true});
  for(const [rel,content] of Object.entries(body.files)){if(!U.validRelPath(rel))return json(res,400,{error:'Unsafe path: '+rel});}
  writeFiles(root,body.files);site.published=true;saveDB();return json(res,200,{ok:true,url:'/sites/'+slug+'/',site});}
 // assistant
 if(route==='tasks'&&m==='GET')return json(res,200,{tasks:db.tasks.filter(t=>t.userId===user.id)});
 if(route==='tasks'&&m==='POST'){const t={id:U.id('t_'),userId:user.id,title:String(body.title||'').slice(0,200),due:body.due||null,kind:body.kind==='reminder'?'reminder':'task',done:false,createdAt:U.now()};if(!t.title)return json(res,400,{error:'Title required'});db.tasks.unshift(t);saveDB();return json(res,201,{task:t});}
 if(seg[1]==='tasks'&&seg[2]){const t=db.tasks.find(x=>x.id===seg[2]&&x.userId===user.id);if(!t)return json(res,404,{error:'Task not found'});
  if(m==='PATCH'){if(body.done!==undefined)t.done=!!body.done;if(body.title)t.title=String(body.title).slice(0,200);if(body.due!==undefined)t.due=body.due;saveDB();return json(res,200,{task:t});}
  if(m==='DELETE'){db.tasks=db.tasks.filter(x=>x.id!==t.id);saveDB();return json(res,200,{ok:true});}}
 if(route==='notes'&&m==='GET')return json(res,200,{notes:db.notes.filter(n=>n.userId===user.id)});
 if(route==='notes'&&m==='POST'){const n={id:U.id('n_'),userId:user.id,title:String(body.title||'Note').slice(0,120),body:String(body.body||'').slice(0,20000),createdAt:U.now(),updatedAt:U.now()};db.notes.unshift(n);saveDB();return json(res,201,{note:n});}
 if(seg[1]==='notes'&&seg[2]){const n=db.notes.find(x=>x.id===seg[2]&&x.userId===user.id);if(!n)return json(res,404,{error:'Note not found'});
  if(m==='PATCH'){if(body.title)n.title=String(body.title).slice(0,120);if(body.body!==undefined)n.body=String(body.body).slice(0,20000);n.updatedAt=U.now();saveDB();return json(res,200,{note:n});}
  if(m==='DELETE'){db.notes=db.notes.filter(x=>x.id!==n.id);saveDB();return json(res,200,{ok:true});}}
 if(route==='brief'&&m==='GET'){const today=todayKey();return json(res,200,{date:today,tasks:db.tasks.filter(t=>t.userId===user.id&&!t.done),overdue:db.tasks.filter(t=>t.userId===user.id&&!t.done&&t.due&&t.due<today),usage:usageSummary(user),projects:db.projects.filter(p=>p.userId===user.id).length,sites:db.sites.filter(s=>s.userId===user.id&&s.published).length,jobs:db.jobs.filter(j=>j.userId===user.id).slice(0,10)});}
 if(route==='jobs'&&m==='GET')return json(res,200,{jobs:db.jobs.filter(j=>j.userId===user.id).slice(0,50)});
 if(route==='webhooks'&&m==='GET')return json(res,200,{webhooks:db.webhooks.filter(w=>w.userId===user.id)});
 if(route==='webhooks'&&m==='POST'){if(!/^https?:\/\//.test(body.url||''))return json(res,400,{error:'Valid http(s) URL required'});const w={id:U.id('w_'),userId:user.id,name:String(body.name||'Webhook').slice(0,80),url:body.url,createdAt:U.now(),lastResult:null};db.webhooks.unshift(w);saveDB();return json(res,201,{webhook:w});}
 if(seg[1]==='webhooks'&&seg[2]){const w=db.webhooks.find(x=>x.id===seg[2]&&x.userId===user.id);if(!w)return json(res,404,{error:'Webhook not found'});
  if(m==='DELETE'){db.webhooks=db.webhooks.filter(x=>x.id!==w.id);saveDB();return json(res,200,{ok:true});}
  if(seg[3]==='test'&&m==='POST'){let result;try{const r=await fetch(w.url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({event:'devforge.test',at:U.now(),from:user.email}),signal:AbortSignal.timeout(10000)});result={ok:r.ok,status:r.status,at:U.now()};}catch(e){result={ok:false,error:e.message,at:U.now()};}
   w.lastResult=result;db.jobs.unshift({id:U.id('j_'),userId:user.id,kind:'webhook',label:w.name,ok:result.ok,output:JSON.stringify(result),at:U.now()});saveDB();return json(res,200,{result});}}
 // plans / orders
 if(route==='orders'&&m==='GET')return json(res,200,{orders:db.orders.filter(o=>o.userId===user.id)});
 if(route==='orders'&&m==='POST'){const plan=db.plans.find(p=>p.id===body.planId);if(!plan||plan.id==='free')return json(res,400,{error:'Choose a paid plan'});
  const cycle=body.cycle==='yearly'?'yearly':'monthly';const amount=cycle==='yearly'?plan.yearly:plan.monthly;
  const o={id:U.id('ord_'),userId:user.id,planId:plan.id,cycle,amount,status:'pending',createdAt:U.now(),note:'Pay by bank transfer / mobile banking / Stripe (if operator configured), then admin activates.'};
  db.orders.unshift(o);audit(user.id,'order.create',plan.id+' $'+amount);saveDB();return json(res,201,{order:o});}
 // community post
 if(route==='posts'&&m==='POST'){const title=String(body.title||'').trim(),text=String(body.body||'').trim();if(!title||!text)return json(res,400,{error:'Title and message required'});
  const post={id:U.id('post_'),userId:user.id,authorName:user.name,title:title.slice(0,140),body:text.slice(0,4000),at:U.now()};db.posts.unshift(post);saveDB();return json(res,201,{post});}
 // integrations + MCP
 if(route==='integrations'&&m==='GET')return json(res,200,{integrations:db.integrations.filter(i=>i.userId===user.id).map(i=>({...i,tokenEnc:undefined,hasToken:!!i.tokenEnc}))});
 if(route==='integrations'&&m==='PUT'){const kind=String(body.kind||'');if(!kind)return json(res,400,{error:'kind required'});
  let rec=db.integrations.find(i=>i.userId===user.id&&i.kind===kind);
  if(!rec){rec={id:U.id('int_'),userId:user.id,kind};db.integrations.push(rec);}
  rec.config=String(body.config||'').slice(0,2000);if(body.token)rec.tokenEnc=U.encryptText(body.token);rec.updatedAt=U.now();saveDB();
  return json(res,200,{ok:true,integration:{...rec,tokenEnc:undefined,hasToken:!!rec.tokenEnc}});}
 if(route==='integrations/github-import'&&m==='POST'){const m2=String(body.repo||'').match(/^([\w.-]+)\/([\w.-]+)$/);if(!m2)return json(res,400,{error:'Use owner/repo format'});
  const apiBase=process.env.GITHUB_API_BASE||'https://api.github.com';
  const headers={'User-Agent':'Qodora-DevForge',Accept:'application/vnd.github+json'};
  const gh=db.integrations.find(i=>i.userId===user.id&&i.kind==='github');if(gh&&gh.tokenEnc)headers.Authorization='Bearer '+U.decryptText(gh.tokenEnc);
  const treeRes=await fetch(`${apiBase}/repos/${m2[1]}/${m2[2]}/git/trees/HEAD?recursive=1`,{headers,signal:AbortSignal.timeout(20000)});
  if(!treeRes.ok)return json(res,502,{error:'GitHub API error '+treeRes.status+' (repo public? name correct?)'});
  const tree=await treeRes.json();const files=U.parseGithubTree(tree.tree);
  const proj={id:U.id('p_'),userId:user.id,name:m2[1]+'/'+m2[2],createdAt:U.now()};db.projects.unshift(proj);const root=projectDir(user.id,proj.id);fs.mkdirSync(root,{recursive:true});
  let imported=0;for(const f of files){try{const r=await fetch(`${apiBase}/repos/${m2[1]}/${m2[2]}/contents/${f.path.split('/').map(encodeURIComponent).join('/')}`,{headers,signal:AbortSignal.timeout(15000)});
   if(!r.ok)continue;const d=await r.json();if(d.encoding==='base64'&&U.validRelPath(f.path)){writeFiles(root,{[f.path]:Buffer.from(d.content,'base64').toString('utf8')});imported++;}}catch{}}
  saveDB();return json(res,201,{project:proj,imported});}
 if(route==='mcp'&&m==='GET')return json(res,200,{servers:db.mcp.filter(s=>s.userId===user.id)});
 if(route==='mcp'&&m==='POST'){if(!/^https?:\/\//.test(body.url||''))return json(res,400,{error:'Valid MCP server URL required'});const s={id:U.id('mcp_'),userId:user.id,name:String(body.name||'MCP server').slice(0,80),url:body.url,lastPing:null};db.mcp.unshift(s);saveDB();return json(res,201,{server:s});}
 if(seg[1]==='mcp'&&seg[2]){const s=db.mcp.find(x=>x.id===seg[2]&&x.userId===user.id);if(!s)return json(res,404,{error:'MCP server not found'});
  if(m==='DELETE'){db.mcp=db.mcp.filter(x=>x.id!==s.id);saveDB();return json(res,200,{ok:true});}
  if(seg[3]==='ping'&&m==='POST'){let result;try{const r=await fetch(s.url,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'Qodora DevForge',version:'1.0.0'}}}),signal:AbortSignal.timeout(10000)});
   result={ok:r.ok,status:r.status,body:(await r.text()).slice(0,500),at:U.now()};}catch(e){result={ok:false,error:e.message,at:U.now()};}
   s.lastPing=result;saveDB();return json(res,200,{result});}}
 // API keys
 if(route==='apikeys'&&m==='GET')return json(res,200,{keys:db.apiKeys.filter(k=>k.userId===user.id).map(k=>({id:k.id,name:k.name,prefix:k.prefix,createdAt:k.createdAt,lastUsed:k.lastUsed,revoked:k.revoked}))});
 if(route==='apikeys'&&m==='POST'){const raw='df_'+crypto.randomBytes(24).toString('hex');const k={id:U.id('k_'),userId:user.id,name:String(body.name||'CLI key').slice(0,60),prefix:raw.slice(0,10)+'…',hash:U.sha256(raw),createdAt:U.now(),lastUsed:null,revoked:false};
  db.apiKeys.unshift(k);saveDB();return json(res,201,{key:raw,id:k.id,note:'Copy it now — it is shown once and stored hashed.'});}
 if(seg[1]==='apikeys'&&seg[2]&&m==='DELETE'){const k=db.apiKeys.find(x=>x.id===seg[2]&&x.userId===user.id);if(!k)return json(res,404,{error:'Key not found'});k.revoked=true;saveDB();return json(res,200,{ok:true});}
 // admin
 if(seg[1]==='admin'){if(user.role!=='admin')return json(res,403,{error:'Admin only'});return handleAdmin(req,res,seg,body,user);}
 return json(res,404,{error:'Unknown API route: '+p});
}
function validateAccount(name,email,password){if(!name||String(name).trim().length<2)return 'Name required';if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email||''))return 'Valid email required';
 if(!password||password.length<8)return 'Password must be at least 8 characters';if(!/[a-zA-Z]/.test(password)||!/[0-9]/.test(password))return 'Password needs letters and numbers';return null;}
function createUser(name,email,password,plan,role){const user={id:U.id('usr_'),name:String(name).trim(),email:String(email).toLowerCase(),passwordHash:U.hashPassword(password),plan,role,referralCode:crypto.randomBytes(4).toString('hex').toUpperCase(),bonusHours:0,provider:{},disabled:false,createdAt:U.now()};db.users.push(user);return user;}
function startSession(res,user,status){const tok=crypto.randomBytes(32).toString('hex');db.sessions.push({hash:U.sha256(tok),userId:user.id,expires:new Date(Date.now()+7*864e5).toISOString()});saveDB();
 return json(res,status,{ok:true,user:publicUser(user),usage:usageSummary(user)},{'Set-Cookie':`df_session=${tok}; HttpOnly; Path=/; Max-Age=${7*86400}; SameSite=Lax`});}
function handleAdmin(req,res,seg,body,admin){const m=req.method;const sub=seg[2];
 if(sub==='stats'&&m==='GET')return json(res,200,{users:db.users.length,projects:db.projects.length,sites:db.sites.length,published:db.sites.filter(s=>s.published).length,ordersPending:db.orders.filter(o=>o.status==='pending').length,enquiries:db.enquiries.length,adImpressions:db.adEvents.filter(e=>e.type==='impression').length,adClicks:db.adEvents.filter(e=>e.type==='click').length,audit:db.audit.slice(0,50)});
 if(sub==='users'&&m==='GET')return json(res,200,{users:db.users.map(u=>({id:u.id,name:u.name,email:u.email,plan:u.plan,role:u.role,disabled:u.disabled,createdAt:u.createdAt,usage:usageSummary(u)}))});
 if(sub==='users'&&seg[3]&&m==='PATCH'){const u=db.users.find(x=>x.id===seg[3]);if(!u)return json(res,404,{error:'User not found'});
  if(body.plan&&db.plans.some(p=>p.id===body.plan))u.plan=body.plan;if(body.disabled!==undefined)u.disabled=!!body.disabled;
  audit(admin.id,'admin.user',u.email+' plan='+u.plan+' disabled='+u.disabled);saveDB();return json(res,200,{ok:true});}
 if(sub==='models'&&m==='POST'){const mod={id:U.id('m_'),name:String(body.name||body.model||'Model'),model:String(body.model||''),multiplier:+body.multiplier||1,note:String(body.note||'')};if(!mod.model)return json(res,400,{error:'model id required'});db.models.push(mod);saveDB();return json(res,201,{model:mod});}
 if(sub==='models'&&seg[3]&&m==='DELETE'){db.models=db.models.filter(x=>x.id!==seg[3]);saveDB();return json(res,200,{ok:true});}
 if(sub==='plans'&&m==='PUT'){for(const p of body.plans||[]){const cur=db.plans.find(x=>x.id===p.id);if(cur){cur.monthly=+p.monthly;cur.yearly=+p.yearly;cur.dailyHours=+p.dailyHours;cur.siteLimit=+p.siteLimit;}}audit(admin.id,'admin.plans','updated');saveDB();return json(res,200,{plans:db.plans});}
 if(sub==='ads'&&m==='GET')return json(res,200,{ads:db.ads.map(a=>({...a,impressions:db.adEvents.filter(e=>e.adId===a.id&&e.type==='impression').length,clicks:db.adEvents.filter(e=>e.adId===a.id&&e.type==='click').length}))});
 if(sub==='ads'&&m==='POST'){const ad={id:U.id('ad_'),title:String(body.title||''),body:String(body.body||''),url:String(body.url||''),active:body.active!==false,weight:+body.weight||1};if(!ad.title||!/^https?:\/\//.test(ad.url))return json(res,400,{error:'Title and valid URL required'});db.ads.unshift(ad);saveDB();return json(res,201,{ad});}
 if(sub==='ads'&&seg[3]){const ad=db.ads.find(x=>x.id===seg[3]);if(!ad)return json(res,404,{error:'Ad not found'});
  if(m==='PATCH'){Object.assign(ad,{title:body.title??ad.title,body:body.body??ad.body,url:body.url??ad.url,active:body.active??ad.active,weight:body.weight??ad.weight});saveDB();return json(res,200,{ad});}
  if(m==='DELETE'){db.ads=db.ads.filter(x=>x.id!==ad.id);saveDB();return json(res,200,{ok:true});}}
 if(sub==='orders'&&m==='GET')return json(res,200,{orders:db.orders.map(o=>({...o,email:(db.users.find(u=>u.id===o.userId)||{}).email}))});
 if(sub==='orders'&&seg[3]&&seg[4]==='activate'&&m==='POST'){const o=db.orders.find(x=>x.id===seg[3]);if(!o)return json(res,404,{error:'Order not found'});
  const u=db.users.find(x=>x.id===o.userId);if(u)u.plan=o.planId;o.status='active';o.activatedAt=U.now();audit(admin.id,'order.activate',o.id+' → '+o.planId);saveDB();return json(res,200,{ok:true,order:o});}
 if(sub==='enquiries'&&m==='GET')return json(res,200,{enquiries:db.enquiries});
 if(sub==='posts'&&seg[3]&&m==='DELETE'){db.posts=db.posts.filter(x=>x.id!==seg[3]);audit(admin.id,'admin.post.delete',seg[3]);saveDB();return json(res,200,{ok:true});}
 if(sub==='audit'&&m==='GET')return json(res,200,{audit:db.audit.slice(0,200)});
 return json(res,404,{error:'Unknown admin route'});}
// ---------- router ----------
function createServer(){
 loadDB();
 if(process.env.ADMIN_EMAIL&&process.env.ADMIN_PASSWORD&&!db.users.some(u=>u.email===process.env.ADMIN_EMAIL.toLowerCase())){
  createUser(process.env.ADMIN_NAME||'Admin',process.env.ADMIN_EMAIL,process.env.ADMIN_PASSWORD,'enterprise','admin');saveDB();console.log('[DevForge] Admin created from env:',process.env.ADMIN_EMAIL);}
 return http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');const p=decodeURIComponent(url.pathname);
  try{
   if(p.startsWith('/api/'))return await handleApi(req,res,url);
   if(p.startsWith('/ads/click/')){const ad=db.ads.find(a=>a.id===p.split('/')[3]);if(!ad)return send(res,404,'Ad not found','text/plain');
    db.adEvents.push({id:U.id('ae_'),adId:ad.id,type:'click',at:U.now()});saveSoon();res.writeHead(302,{Location:ad.url});return res.end();}
   if(p.startsWith('/sites/')){const parts=p.split('/').filter(Boolean);const slug=parts[1];const site=db.sites.find(s=>s.slug===slug&&s.published);
    if(!site)return send(res,404,layout('Not found','<section class="hero"><h1>Site not found</h1><p class="sub">It may be unpublished.</p></section>'),'text/html; charset=utf-8');
    let rel=parts.slice(2).join('/')||'index.html';if(rel.endsWith('/'))rel+='index.html';
    const dest=U.safeJoin(siteDir(site.id),rel);if(!dest||!fs.existsSync(dest)||fs.statSync(dest).isDirectory())return send(res,404,'Not found','text/plain');
    return send(res,200,fs.readFileSync(dest),MIME[path.extname(dest)]||'application/octet-stream');}
   if(PAGES[p]&&req.method==='GET')return send(res,200,PAGES[p](),'text/html; charset=utf-8');
   if(p==='/app')return send(res,200,fs.readFileSync(path.join(PUBLIC,'app.html')),'text/html; charset=utf-8');
   const staticFile=U.safeJoin(PUBLIC,p.slice(1));
   if(staticFile&&fs.existsSync(staticFile)&&fs.statSync(staticFile).isFile())return send(res,200,fs.readFileSync(staticFile),MIME[path.extname(staticFile)]||'application/octet-stream');
   return send(res,404,layout('Not found','<section class="hero"><h1>404</h1><p class="sub">That page does not exist.</p><p><a class="cta" href="/">Go home</a></p></section>'),'text/html; charset=utf-8');
  }catch(e){if(!e.status||e.status>=500)console.error(e);if(!res.headersSent)json(res,e.status||500,{error:e.message||'Server error',code:e.code});}
 });}
if(require.main===module){const port=+process.env.PORT||3000;createServer().listen(port,()=>console.log(`Qodora DevForge 1.0.0 → http://localhost:${port}  (data: ${DATA_DIR})`));}
module.exports={createServer,validateCommand,starterFiles,PLANS,_db:()=>db,_save:saveDB};
