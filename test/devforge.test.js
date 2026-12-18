'use strict';
const {test,before,after}=require('node:test');const assert=require('node:assert');
const fs=require('fs'),os=require('os'),path=require('path'),http=require('http'),{execFileSync}=require('child_process');
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'devforge-test-'));
process.env.SERVER_SECRET='test-secret';
const {createServer,validateCommand}=require('../server');
const U=require('../lib/util');
let server,base,cookie,adminCookie,mock,mockBase,apiKey,projectId,siteId;
// Mock OpenAI-compatible provider
before(async()=>{
 mock=http.createServer((req,res)=>{let b='';req.on('data',c=>b+=c);req.on('end',()=>{
  if(req.url.endsWith('/models')){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({data:[{id:'mock-1'}]}));}
  const body=JSON.parse(b||'{}');const sys=(body.messages||[]).map(m=>m.content).join('\n');
  const content=sys.includes('coding agent')
   ?JSON.stringify({summary:'Added hello.txt',files:[{path:'hello.txt',content:'Hello from agent\n'}],commands:['ls']})
   :'Mock reply: hello builder';
  res.writeHead(200,{'Content-Type':'application/json'});
  res.end(JSON.stringify({choices:[{message:{content}}],usage:{total_tokens:120}}));});});
 await new Promise(r=>mock.listen(0,r));mockBase='http://127.0.0.1:'+mock.address().port+'/v1';
 server=createServer();await new Promise(r=>server.listen(0,r));base='http://127.0.0.1:'+server.address().port;});
after(()=>{server.close();mock.close();});
async function call(p,{method='GET',body,cookie:c,headers={}}={}){const r=await fetch(base+p,{method,headers:{'Content-Type':'application/json',...(c?{Cookie:c}:{}),...headers},body:body?JSON.stringify(body):undefined});
 const text=await r.text();let json;try{json=JSON.parse(text);}catch{json=null;}
 return {status:r.status,json,text,cookie:(r.headers.get('set-cookie')||'').split(';')[0],headers:r.headers};}
test('marketing pages render, live stats, no placeholder',async()=>{
 for(const p of ['/','/code','/chat','/build','/assistant','/plans','/free','/enterprise','/students','/advertisers','/docs','/integrations','/community','/trust','/privacy','/terms']){
  const r=await call(p);assert.equal(r.status,200,p);assert.match(r.text,/DevForge/);assert.doesNotMatch(r.text,/lorem ipsum/i);}
 const home=await call('/');assert.match(home.text,/registered builders/);
 const plans=await call('/api/plans');assert.deepEqual(plans.json.plans.map(p=>p.monthly),[0,8,25,60,25]);});
test('setup admin + admin guard',async()=>{
 const r=await call('/api/setup',{method:'POST',body:{name:'Admin',email:'admin@test.local',password:'admin12345'}});assert.equal(r.status,201);
 const again=await call('/api/setup',{method:'POST',body:{name:'X',email:'x@test.local',password:'admin12345'}});assert.equal(again.status,403);
 const login=await call('/api/auth/login',{method:'POST',body:{email:'admin@test.local',password:'admin12345'}});adminCookie=login.cookie;assert.ok(adminCookie);
 const stats=await call('/api/admin/stats',{cookie:adminCookie});assert.equal(stats.status,200);});
test('auth: register, weak password, wrong login, session, referral bonus',async()=>{
 const weak=await call('/api/auth/register',{method:'POST',body:{name:'A',email:'a@test.local',password:'short'}});assert.equal(weak.status,400);
 const r=await call('/api/auth/register',{method:'POST',body:{name:'Devil Test',email:'dev@test.local',password:'password1'}});assert.equal(r.status,201);cookie=r.cookie;
 assert.match(r.headers.get('set-cookie'),/HttpOnly/);assert.match(r.headers.get('set-cookie'),/SameSite=Lax/);
 const me=await call('/api/me',{cookie});assert.equal(me.json.user.email,'dev@test.local');const code=me.json.user.referralCode;
 const friend=await call('/api/auth/register',{method:'POST',body:{name:'Friend',email:'friend@test.local',password:'password1',referralCode:code}});assert.equal(friend.status,201);
 const me2=await call('/api/me',{cookie});assert.equal(me2.json.user.bonusHours,0.5);
 const bad=await call('/api/auth/login',{method:'POST',body:{email:'dev@test.local',password:'wrong123'}});assert.equal(bad.status,401);
 const noauth=await call('/api/me');assert.equal(noauth.status,401);
 const notAdmin=await call('/api/admin/stats',{cookie});assert.equal(notAdmin.status,403);});
test('CSRF origin check blocks cross-origin write',async()=>{
 const r=await call('/api/tasks',{method:'POST',cookie,body:{title:'x'},headers:{Origin:'https://evil.example'}});assert.equal(r.status,403);});
test('chat without provider gives clear error, not fake answer',async()=>{
 const c=await call('/api/chats',{method:'POST',cookie,body:{}});const id=c.json.chat.id;
 const r=await call(`/api/chats/${id}/send`,{method:'POST',cookie,body:{message:'hi'}});
 assert.equal(r.status,400);assert.match(r.json.error,/No AI provider connected/);});
test('provider settings: encrypted, masked, test connection',async()=>{
 const r=await call('/api/provider',{method:'PUT',cookie,body:{preset:'custom',baseUrl:mockBase,model:'mock-1',apiKey:'sk-secret-123'}});
 assert.equal(r.status,200);assert.equal(r.json.user.provider.hasKey,true);assert.doesNotMatch(JSON.stringify(r.json),/sk-secret/);
 const dbRaw=fs.readFileSync(path.join(process.env.DATA_DIR,'db.json'),'utf8');assert.doesNotMatch(dbRaw,/sk-secret-123/);
 const t=await call('/api/provider/test',{method:'POST',cookie,body:{}});assert.equal(t.json.ok,true);assert.deepEqual(t.json.models,['mock-1']);});
test('chat via mock provider + usage metering',async()=>{
 const c=await call('/api/chats',{method:'POST',cookie,body:{}});const id=c.json.chat.id;
 const r=await call(`/api/chats/${id}/send`,{method:'POST',cookie,body:{message:'hello'}});
 assert.equal(r.status,200);assert.match(r.json.reply,/Mock reply/);assert.ok(r.json.usage.usedHours>0);
 const got=await call('/api/chats/'+id,{cookie});assert.equal(got.json.chat.messages.length,2);});
test('project/file CRUD + traversal blocked',async()=>{
 const p=await call('/api/projects',{method:'POST',cookie,body:{name:'Demo'}});projectId=p.json.project.id;
 const files=await call(`/api/projects/${projectId}/files`,{cookie});assert.ok(files.json.files.includes('index.js'));
 const put=await call(`/api/projects/${projectId}/file`,{method:'PUT',cookie,body:{path:'src/a.js',content:'module.exports=1;'}});assert.equal(put.status,200);
 const evil=await call(`/api/projects/${projectId}/file`,{method:'PUT',cookie,body:{path:'../evil.js',content:'x'}});assert.equal(evil.status,400);
 const evil2=await call(`/api/projects/${projectId}/file?path=${encodeURIComponent('../../etc/passwd')}`,{cookie});assert.equal(evil2.status,404);
 const ren=await call(`/api/projects/${projectId}/rename`,{method:'POST',cookie,body:{from:'src/a.js',to:'src/b.js'}});assert.equal(ren.status,200);});
test('command allowlist blocks chaining/destructive, runs npm test',async()=>{
 assert.ok(validateCommand('rm -rf /'));assert.ok(validateCommand('node index.js && rm x'));assert.ok(validateCommand('node -e "x"'));
 assert.equal(validateCommand('npm test'),null);
 const blocked=await call(`/api/projects/${projectId}/run`,{method:'POST',cookie,body:{command:'rm -rf .'}});assert.equal(blocked.json.ok,false);
 const ok=await call(`/api/projects/${projectId}/run`,{method:'POST',cookie,body:{command:'npm test'}});assert.equal(ok.json.ok,true);assert.match(ok.json.output,/Hello from Demo/);});
test('agent via mock: plan → approve → applied → undo',async()=>{
 const r=await call(`/api/projects/${projectId}/agent`,{method:'POST',cookie,body:{task:'add hello file'}});
 assert.equal(r.status,200);assert.equal(r.json.run.files[0].path,'hello.txt');
 assert.deepEqual(r.json.run.steps.map(s=>s.step),['Planner','Explorer','Editor','Reviewer']);
 const runId=r.json.run.id;
 const before=await call(`/api/projects/${projectId}/files`,{cookie});assert.ok(!before.json.files.includes('hello.txt'),'not applied before approval');
 const ap=await call(`/api/runs/${runId}/approve`,{method:'POST',cookie,body:{}});assert.equal(ap.json.ok,true);
 const f=await call(`/api/projects/${projectId}/file?path=hello.txt`,{cookie});assert.match(f.json.content,/Hello from agent/);
 const un=await call(`/api/runs/${runId}/undo`,{method:'POST',cookie,body:{}});assert.equal(un.json.ok,true);
 const afterFiles=await call(`/api/projects/${projectId}/files`,{cookie});assert.ok(!afterFiles.json.files.includes('hello.txt'));});
test('builder starter, publish, site served, zip export valid',async()=>{
 const s=await call('/api/sites',{method:'POST',cookie,body:{name:'My Shop',starter:'shop'}});siteId=s.json.site.id;
 const pub=await call(`/api/sites/${siteId}/publish`,{method:'POST',cookie,body:{slug:'my-shop'}});assert.equal(pub.json.url,'/sites/my-shop/');
 const live=await call('/sites/my-shop/');assert.equal(live.status,200);assert.match(live.text,/My Shop/);
 const zipRes=await fetch(base+`/api/sites/${siteId}/zip`,{headers:{Cookie:cookie}});const buf=Buffer.from(await zipRes.arrayBuffer());
 assert.equal(buf.readUInt32LE(0),0x04034b50);assert.ok(buf.includes(Buffer.from('index.html')));
 // zip writer unit check
 const z=U.makeZip([{name:'a.txt',data:Buffer.from('hello')}]);assert.equal(z.readUInt32LE(0),0x04034b50);
 assert.equal(U.crc32(Buffer.from('123456789')),0xcbf43926);});
test('free plan 6 published sites limit enforced',async()=>{
 for(let i=0;i<5;i++){const s=await call('/api/sites',{method:'POST',cookie,body:{name:'S'+i,starter:'landing'}});
  const p=await call(`/api/sites/${s.json.site.id}/publish`,{method:'POST',cookie,body:{slug:'limit-'+i}});assert.equal(p.status,200);}
 const extra=await call('/api/sites',{method:'POST',cookie,body:{name:'Extra',starter:'landing'}});
 const p=await call(`/api/sites/${extra.json.site.id}/publish`,{method:'POST',cookie,body:{slug:'limit-extra'}});
 assert.equal(p.status,403);assert.match(p.json.error,/6 published sites/);});
test('assistant tasks/notes/brief/webhook log',async()=>{
 const t=await call('/api/tasks',{method:'POST',cookie,body:{title:'Ship v1',due:'2020-01-01',kind:'reminder'}});assert.equal(t.status,201);
 const brief=await call('/api/brief',{cookie});assert.ok(brief.json.overdue.length>=1);
 const n=await call('/api/notes',{method:'POST',cookie,body:{title:'Memory',body:'Client wants Bangla UI'}});assert.equal(n.status,201);
 const w=await call('/api/webhooks',{method:'POST',cookie,body:{name:'mock',url:mockBase+'/models'}});
 const ping=await call(`/api/webhooks/${w.json.webhook.id}/test`,{method:'POST',cookie,body:{}});assert.ok('result' in ping.json);});
test('orders: upgrade creates pending, admin activates',async()=>{
 const o=await call('/api/orders',{method:'POST',cookie,body:{planId:'starter',cycle:'monthly'}});
 assert.equal(o.json.order.amount,8);assert.equal(o.json.order.status,'pending');
 const act=await call(`/api/admin/orders/${o.json.order.id}/activate`,{method:'POST',cookie:adminCookie,body:{}});assert.equal(act.json.ok,true);
 const me=await call('/api/me',{cookie});assert.equal(me.json.user.plan,'starter');});
test('ads: admin CRUD, impression + click tracking, enquiry stored',async()=>{
 const ad=await call('/api/admin/ads',{method:'POST',cookie:adminCookie,body:{title:'Test Ad',body:'Buy stuff',url:'https://example.com/',weight:1}});assert.equal(ad.status,201);
 const next=await call('/api/ads/next');assert.equal(next.json.ad.title,'Test Ad');
 const click=await fetch(base+next.json.ad.url,{redirect:'manual'});assert.equal(click.status,302);
 const list=await call('/api/admin/ads',{cookie:adminCookie});assert.ok(list.json.ads[0].impressions>=1);assert.ok(list.json.ads[0].clicks>=1);
 const enq=await call('/api/enquiry',{method:'POST',body:{kind:'advertiser',name:'Biz',email:'biz@test.local',message:'Rates please'}});assert.equal(enq.status,201);
 const enqs=await call('/api/admin/enquiries',{cookie:adminCookie});assert.ok(enqs.json.enquiries.length>=1);});
test('community post + admin moderation',async()=>{
 const p=await call('/api/posts',{method:'POST',cookie,body:{title:'Hello builders',body:'First post'}});assert.equal(p.status,201);
 const page=await call('/community');assert.match(page.text,/Hello builders/);
 const del=await call('/api/admin/posts/'+p.json.post.id,{method:'DELETE',cookie:adminCookie});assert.equal(del.json.ok,true);});
test('integrations token encrypted + MCP ping + github tree parser',async()=>{
 const r=await call('/api/integrations',{method:'PUT',cookie,body:{kind:'github',config:'shiboshreeroydev',token:'ghp_secret'}});
 assert.equal(r.json.integration.hasToken,true);assert.doesNotMatch(JSON.stringify(r.json),/ghp_secret/);
 const m=await call('/api/mcp',{method:'POST',cookie,body:{name:'mock mcp',url:mockBase+'/models'}});
 const ping=await call(`/api/mcp/${m.json.server.id}/ping`,{method:'POST',cookie,body:{}});assert.ok('result' in ping.json);
 const parsed=U.parseGithubTree([{type:'blob',path:'index.js',size:10},{type:'blob',path:'big.bin',size:10},{type:'tree',path:'src',size:0}]);
 assert.deepEqual(parsed.map(x=>x.path),['index.js']);});
test('API keys: create, Bearer auth, revoke',async()=>{
 const k=await call('/api/apikeys',{method:'POST',cookie,body:{name:'test cli'}});apiKey=k.json.key;assert.match(apiKey,/^df_/);
 const me=await call('/api/me',{headers:{Authorization:'Bearer '+apiKey}});assert.equal(me.status,200);assert.equal(me.json.via,'apikey');
 await call('/api/apikeys/'+k.json.id,{method:'DELETE',cookie});
 const dead=await call('/api/me',{headers:{Authorization:'Bearer '+apiKey}});assert.equal(dead.status,401);});
test('CLI help, init, run allowlist',()=>{
 const cli=path.join(__dirname,'..','cli','devforge.js');
 const help=execFileSync('node',[cli,'--help'],{encoding:'utf8'});assert.match(help,/agent "task"/);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'devforge-cli-'));
 const out=execFileSync('node',[cli,'init','myproj'],{cwd:dir,encoding:'utf8'});assert.match(out,/Created/);
 assert.ok(fs.existsSync(path.join(dir,'myproj','index.js')));
 assert.throws(()=>execFileSync('node',[cli,'run','rm','-rf','.'],{cwd:dir,encoding:'utf8',stdio:'pipe'}));});
test('CLI login/whoami/agent/publish against server+mock',async()=>{
 const k=await call('/api/apikeys',{method:'POST',cookie,body:{name:'cli e2e'}});
 const cli=path.join(__dirname,'..','cli','devforge.js');
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'devforge-home-'));
 const env={...process.env,HOME:home,USERPROFILE:home};
 const {execFile}=require('child_process');const run=(args,cwd)=>new Promise((res,rej)=>execFile('node',[cli,...args],{cwd:cwd||home,env},(e,stdout,stderr)=>e?rej(new Error(stderr||e.message)):res(stdout)));
 assert.match(await run(['login','--server',base,'--key',k.json.key]),/Logged in/);
 assert.match(await run(['whoami']),/dev@test\.local/);
 const proj=path.join(home,'work');fs.mkdirSync(proj);fs.writeFileSync(path.join(proj,'index.js'),'console.log(1);\n');
 const agentOut=await run(['agent','add hello','--yes'],proj);assert.match(agentOut,/Applied/);
 assert.match(fs.readFileSync(path.join(proj,'hello.txt'),'utf8'),/Hello from agent/);
 assert.match(await run(['undo'],proj),/Undone/);assert.ok(!fs.existsSync(path.join(proj,'hello.txt')));
 const site=path.join(home,'site');fs.mkdirSync(site);fs.writeFileSync(path.join(site,'index.html'),'<h1>CLI site</h1>');
 assert.match(await run(['publish',site,'--slug','cli-site']),/Published/);
 const live=await call('/sites/cli-site/');assert.match(live.text,/CLI site/);});
