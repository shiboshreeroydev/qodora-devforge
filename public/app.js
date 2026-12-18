'use strict';
const $=s=>document.querySelector(s);const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let me=null,usage=null,view='dashboard',models=[];
async function api(path,opts={}){const r=await fetch(path,{headers:{'Content-Type':'application/json'},...opts,body:opts.body?JSON.stringify(opts.body):undefined});
 const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j;}
const post=(p,b)=>api(p,{method:'POST',body:b||{}}),put=(p,b)=>api(p,{method:'PUT',body:b}),patch=(p,b)=>api(p,{method:'PATCH',body:b}),del=p=>api(p,{method:'DELETE'});
function flash(el,text,ok){if(el){el.textContent=text;el.className=ok?'ok':'err';}}
async function boot(){try{const r=await api('/api/me');me=r.user;usage=r.usage;models=(await api('/api/models')).models;renderShell();show(new URLSearchParams(location.search).get('view')||'dashboard');}
 catch{renderAuth(new URLSearchParams(location.search).get('mode')==='register');}}
function renderAuth(register){$('#root').innerHTML=`<div class="auth"><a class="brand" style="color:#312e81" href="/"><img src="/logo.svg" width="36" height="36"><span>Qodora <b>DevForge</b></span></a>
 <h1>${register?'Create your free account':'Welcome back'}</h1>
 <form id="auth">${register?'<label>Name<input name="name" required></label>':''}
 <label>Email<input name="email" type="email" required></label>
 <label>Password<input name="password" type="password" required minlength="8"></label>
 ${register?'<label>Referral code (optional, +0.5 bonus hours)<input name="referralCode"></label>':''}
 <button class="cta" style="width:100%">${register?'Start free':'Sign in'}</button><p id="m"></p></form>
 <p>${register?'Already have an account? <a href="#" id="sw">Sign in</a>':'New here? <a href="#" id="sw">Create a free account</a>'}</p>
 <p class="muted">First run on a fresh server? Create the admin via <code>POST /api/setup</code> or set ADMIN_EMAIL/ADMIN_PASSWORD — see README.</p></div>`;
 $('#sw').onclick=e=>{e.preventDefault();renderAuth(!register);};
 $('#auth').onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));
  try{await post(register?'/api/auth/register':'/api/auth/login',d);boot();}catch(err){flash($('#m'),err.message);}};}
function renderShell(){const pct=usage.poolHours?Math.min(100,usage.usedHours/usage.poolHours*100):0;
 $('#root').innerHTML=`<div class="app"><aside class="side">
 <a class="brand" href="/"><img src="/logo.svg" width="32" height="32"><span>Dev<b>Forge</b></span></a>
 ${[['dashboard','Dashboard'],['code','Code'],['chat','Chat'],['build','Build'],['assistant','Forge Assistant'],['plans','Plans & rewards'],['integrations','Integrations'],['settings','Settings']].map(n=>`<button class="nav" data-v="${n[0]}">${n[1]}</button>`).join('')}
 ${me.role==='admin'?'<button class="nav" data-v="admin">Admin panel</button>':''}
 <div class="meter"><span class="badge">${esc(usage.planName)}</span><div class="bar"><i style="width:${pct}%"></i></div>
 ${usage.usedHours}h used / ${usage.poolHours}h today<br><span class="muted">${usage.remainingHours}h remaining · resets UTC midnight</span></div>
 <div class="ad" id="adslot"><small>AD</small><p class="muted">Loading…</p></div>
 <p style="font-size:13px">${esc(me.name)}<br><span class="muted">${esc(me.email)}</span></p>
 <button class="nav" id="logout">Sign out</button></aside>
 <main class="main" id="main"></main></div>`;
 document.querySelectorAll('[data-v]').forEach(b=>b.onclick=()=>show(b.dataset.v));
 $('#logout').onclick=async()=>{await post('/api/auth/logout');location.href='/';};
 api('/api/ads/next').then(r=>{const el=$('#adslot');if(!el)return;el.innerHTML=r.ad?`<small>AD</small><p><b>${esc(r.ad.title)}</b><br>${esc(r.ad.body)}</p><a href="${esc(r.ad.url)}" target="_blank" rel="noopener">Learn more</a>`:'<small>AD</small><p>Your ad could be here. <a href="/advertisers">Advertise</a></p>';}).catch(()=>{});}
async function refreshUsage(){const r=await api('/api/me');me=r.user;usage=r.usage;renderShell();}
function show(v){view=v;document.querySelectorAll('[data-v]').forEach(b=>b.classList.toggle('active',b.dataset.v===v));
 ({dashboard:vDashboard,code:vCode,chat:vChat,build:vBuild,assistant:vAssistant,plans:vPlans,integrations:vIntegrations,settings:vSettings,admin:vAdmin}[v]||vDashboard)();}
function providerWarn(){return me.provider.baseUrl?'':`<div class="panel" style="border-color:#f59e0b"><b>No AI provider connected yet.</b> Chat and the agent need one — connect an OpenAI-compatible API, OpenRouter, or free local Ollama in <a href="#" onclick="show('settings');return false">Settings</a>. Projects, builder, publishing, tasks and everything else work without it.</div>`;}
async function vDashboard(){const b=await api('/api/brief');$('#main').innerHTML=`<h1>Assalamu alaikum, ${esc(me.name.split(' ')[0])}</h1>${providerWarn()}
 <div class="cards" style="padding:0"><article class="card"><h3>${b.projects}</h3><p>Projects</p><button class="btn" onclick="show('code')">Open Code</button></article>
 <article class="card"><h3>${b.sites}</h3><p>Published sites</p><button class="btn" onclick="show('build')">Open Builder</button></article>
 <article class="card"><h3>${usage.remainingHours}h</h3><p>Model-hours left today (${esc(usage.planName)})</p><button class="btn" onclick="show('plans')">Plans & rewards</button></article>
 <article class="card"><h3>${b.tasks.length}</h3><p>Open tasks${b.overdue.length?` · <span class="err">${b.overdue.length} overdue</span>`:''}</p><button class="btn" onclick="show('assistant')">Daily brief</button></article></div>
 <div class="panel"><h2>Today</h2>${b.tasks.length?b.tasks.map(t=>`<p>${t.kind==='reminder'?'⏰':'▢'} ${esc(t.title)} ${t.due?`<span class="muted">due ${esc(t.due)}</span>`:''}</p>`).join(''):'<p class="muted">No open tasks. Add one in Forge Assistant.</p>'}
 <h3>Recent jobs</h3>${b.jobs.length?b.jobs.map(j=>`<p>${j.ok?'✅':'❌'} ${esc(j.kind)} — ${esc(j.label||'')} <span class="muted">${esc(j.at.slice(0,16).replace('T',' '))}</span></p>`).join(''):'<p class="muted">No background jobs yet.</p>'}</div>`;}
// ---- Chat ----
let chatId=null;
async function vChat(){const {chats}=await api('/api/chats');$('#main').innerHTML=`<h1>Chat</h1>${providerWarn()}
 <div class="panel"><div class="row"><select id="chatlist"><option value="">— choose a session —</option>${chats.map(c=>`<option value="${c.id}" ${c.id===chatId?'selected':''}>${esc(c.title)} (${c.messages})</option>`).join('')}</select>
 <button class="btn" id="newchat">New chat</button><button class="btn danger" id="delchat">Delete</button>
 <select id="model"><option value="">My provider model (${esc(me.provider.model||'not set')})</option>${models.map(m=>`<option value="${esc(m.model)}">${esc(m.name)} · ×${m.multiplier}</option>`).join('')}</select></div>
 <div class="chatlog" id="log" style="margin:16px 0"></div>
 <form id="send" class="row"><input name="message" placeholder="Ask anything…" required autocomplete="off"><button class="cta">Send</button></form><p id="m"></p></div>`;
 const load=async()=>{if(!chatId){$('#log').innerHTML='<p class="muted">Start a new chat or pick a session.</p>';return;}
  const {chat}=await api('/api/chats/'+chatId);$('#log').innerHTML=chat.messages.map(x=>`<div class="bubble ${x.role}"><div class="msg">${esc(x.content)}</div></div>`).join('')||'<p class="muted">Say hello.</p>';$('#log').scrollTop=1e9;};
 $('#chatlist').onchange=e=>{chatId=e.target.value||null;load();};
 $('#newchat').onclick=async()=>{const {chat}=await post('/api/chats',{});chatId=chat.id;vChat();};
 $('#delchat').onclick=async()=>{if(chatId&&confirm('Delete this chat?')){await del('/api/chats/'+chatId);chatId=null;vChat();}};
 $('#send').onsubmit=async e=>{e.preventDefault();const input=e.target.message;const text=input.value.trim();if(!text)return;
  if(!chatId){const {chat}=await post('/api/chats',{});chatId=chat.id;}
  $('#log').innerHTML+=`<div class="bubble user"><div class="msg">${esc(text)}</div></div><div class="bubble assistant" id="typing">Thinking…</div>`;input.value='';
  try{const r=await post(`/api/chats/${chatId}/send`,{message:text,model:$('#model').value||undefined});usage=r.usage;await load();renderShell();show('chat');}
  catch(err){const t=$('#typing');if(t)t.remove();flash($('#m'),err.message);}};
 load();}
// ---- Code ----
let projId=null,curFile=null;
async function vCode(){const {projects}=await api('/api/projects');$('#main').innerHTML=`<h1>Code agent</h1>${providerWarn()}
 <div class="panel"><form id="newproj" class="row"><input name="name" placeholder="New project name" required><button class="btn">Create project</button></form>
 <form id="gh" class="row" style="margin-top:10px"><input name="repo" placeholder="Import public GitHub repo: owner/repo"><button class="btn alt">Import from GitHub</button></form><p id="m"></p>
 <div class="row" style="margin-top:10px"><select id="plist"><option value="">— choose project —</option>${projects.map(p=>`<option value="${p.id}" ${p.id===projId?'selected':''}>${esc(p.name)}</option>`).join('')}</select>
 <button class="btn danger" id="delproj">Delete project</button><a class="btn alt" id="zip" style="text-decoration:none" href="#">Download zip</a></div></div>
 <div id="workspace"></div>`;
 $('#newproj').onsubmit=async e=>{e.preventDefault();const {project}=await post('/api/projects',{name:e.target.name.value});projId=project.id;vCode();};
 $('#gh').onsubmit=async e=>{e.preventDefault();flash($('#m'),'Importing…',1);try{const r=await post('/api/integrations/github-import',{repo:e.target.repo.value.trim()});projId=r.project.id;flash($('#m'),`Imported ${r.imported} files.`,1);vCode();}catch(err){flash($('#m'),err.message);}};
 $('#plist').onchange=e=>{projId=e.target.value||null;curFile=null;renderWorkspace();};
 $('#delproj').onclick=async()=>{if(projId&&confirm('Delete project and its files?')){await del('/api/projects/'+projId);projId=null;vCode();}};
 if(projId){$('#zip').href='/api/projects/'+projId+'/zip';renderWorkspace();}}
async function renderWorkspace(){if(!projId)return;const {files}=await api(`/api/projects/${projId}/files`);
 $('#workspace').innerHTML=`<div class="panel"><h2>Files</h2><div class="row"><input id="newfile" placeholder="path/to/new-file.js"><button class="btn alt" id="mkfile">Create file</button></div>
 <ul class="files">${files.map(f=>`<li data-f="${esc(f)}" class="${f===curFile?'sel':''}">${esc(f)}</li>`).join('')}</ul>
 <textarea class="code" id="editor" placeholder="Select a file…"></textarea>
 <div class="row" style="margin-top:10px"><button class="btn" id="save">Save file</button><button class="btn alt" id="rename">Rename</button><button class="btn danger" id="delfile">Delete file</button><span id="fm"></span></div></div>
 <div class="panel"><h2>Agent</h2><p class="muted">Planner → Explorer → Editor → Reviewer. You approve before anything is written; undo restores the snapshot.</p>
 <form id="agent" class="row"><input name="task" placeholder='e.g. Add a contact page and link it from index' required><button class="cta">Run agent</button></form>
 <div id="runout"></div><div id="runs"></div></div>
 <div class="panel"><h2>Run command</h2><p class="muted">Allowlist: node &lt;file&gt;, npm test, npm run &lt;script&gt;, python &lt;file&gt;, git status/diff/log, ls.</p>
 <form id="run" class="row"><input name="command" placeholder="npm test" required><button class="btn">Run</button></form><pre id="cmdout" style="display:none"></pre></div>`;
 document.querySelectorAll('[data-f]').forEach(li=>li.onclick=async()=>{curFile=li.dataset.f;const r=await api(`/api/projects/${projId}/file?path=${encodeURIComponent(curFile)}`);$('#editor').value=r.content;document.querySelectorAll('[data-f]').forEach(x=>x.classList.toggle('sel',x.dataset.f===curFile));});
 if(curFile&&files.includes(curFile)){const r=await api(`/api/projects/${projId}/file?path=${encodeURIComponent(curFile)}`);$('#editor').value=r.content;}
 $('#mkfile').onclick=async()=>{const p=$('#newfile').value.trim();if(!p)return;try{await put(`/api/projects/${projId}/file`,{path:p,content:''});curFile=p;renderWorkspace();}catch(e){flash($('#fm'),e.message);}};
 $('#save').onclick=async()=>{if(!curFile)return flash($('#fm'),'Select a file first');await put(`/api/projects/${projId}/file`,{path:curFile,content:$('#editor').value});flash($('#fm'),'Saved '+curFile,1);};
 $('#delfile').onclick=async()=>{if(curFile&&confirm('Delete '+curFile+'?')){await api(`/api/projects/${projId}/file`,{method:'DELETE',body:{path:curFile}});curFile=null;renderWorkspace();}};
 $('#rename').onclick=async()=>{if(!curFile)return;const to=prompt('New path',curFile);if(to){await post(`/api/projects/${projId}/rename`,{from:curFile,to});curFile=to;renderWorkspace();}};
 $('#run').onsubmit=async e=>{e.preventDefault();const out=$('#cmdout');out.style.display='block';out.textContent='Running…';
  try{const r=await post(`/api/projects/${projId}/run`,{command:e.target.command.value});out.textContent=r.output;}catch(err){out.textContent=err.message;}};
 $('#agent').onsubmit=async e=>{e.preventDefault();const out=$('#runout');out.innerHTML='<p>Agent working — gathering context, calling your model…</p>';
  try{const {run}=await post(`/api/projects/${projId}/agent`,{task:e.target.task.value});
   out.innerHTML=`<div class="panel"><h3>Review proposed changes</h3><p>${esc(run.summary)}</p>
   ${run.steps.map(s=>`<p>▸ <b>${esc(s.step)}</b> — ${esc(s.detail)}</p>`).join('')}
   ${run.files.map(f=>`<h4>${esc(f.path)}</h4><pre>${esc(f.preview)}</pre>`).join('')}
   ${run.commands.length?`<p>Commands after apply: ${run.commands.map(esc).join(', ')}</p>`:''}
   <div class="row"><button class="cta" id="approve">Approve & apply</button><button class="btn danger" id="reject">Reject</button></div><pre id="applyout" style="display:none"></pre></div>`;
   $('#approve').onclick=async()=>{const r=await post(`/api/runs/${run.id}/approve`);const o=$('#applyout');o.style.display='block';o.textContent='Applied.\n'+(r.testOutput||'');
    out.innerHTML+=`<p class="row"><button class="btn alt" id="undo">Undo this turn</button></p>`;$('#undo').onclick=async()=>{await post(`/api/runs/${run.id}/undo`);alert('Undone — previous files restored.');renderWorkspace();};renderRuns();};
   $('#reject').onclick=async()=>{await post(`/api/runs/${run.id}/reject`);out.innerHTML='<p class="muted">Rejected — nothing was written.</p>';renderRuns();};
  }catch(err){out.innerHTML=`<p class="err">${esc(err.message)}</p>`;}};
 renderRuns();}
async function renderRuns(){const el=$('#runs');if(!el)return;const {runs}=await api('/api/runs');const mine=runs.filter(r=>r.projectId===projId);
 el.innerHTML=mine.length?`<h3>Run history</h3>${mine.slice(0,10).map(r=>`<p><span class="badge">${esc(r.status)}</span> ${esc(r.task)} <span class="muted">${esc(r.createdAt.slice(0,16).replace('T',' '))}</span></p>`).join('')}`:'';}
// ---- Build ----
let siteId=null,siteFile=null;
async function vBuild(){const [{sites},{starters}]=await Promise.all([api('/api/sites'),api('/api/starters')]);
 $('#main').innerHTML=`<h1>Website builder</h1>${providerWarn()}
 <div class="panel"><form id="newsite" class="row"><input name="name" placeholder="Site name" required>
 <select name="starter">${starters.map(s=>`<option value="${s[0]}">${s[1]}</option>`).join('')}</select><button class="btn">Create from starter</button></form><p id="m"></p>
 <div class="row"><select id="slist"><option value="">— choose site —</option>${sites.map(s=>`<option value="${s.id}" ${s.id===siteId?'selected':''}>${esc(s.name)}${s.published?' · live /sites/'+esc(s.slug)+'/':''}</option>`).join('')}</select>
 <button class="btn danger" id="delsite">Delete site</button></div></div><div id="sitews"></div>`;
 $('#newsite').onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));const {site}=await post('/api/sites',d);siteId=site.id;siteFile='index.html';vBuild();};
 $('#slist').onchange=e=>{siteId=e.target.value||null;siteFile=null;renderSite(sites.find(s=>s.id===siteId));};
 $('#delsite').onclick=async()=>{if(siteId&&confirm('Delete this site?')){await del('/api/sites/'+siteId);siteId=null;vBuild();}};
 if(siteId)renderSite(sites.find(s=>s.id===siteId));}
async function renderSite(site){if(!siteId)return;const {files}=await api(`/api/sites/${siteId}/files`);const names=Object.keys(files);
 if(!siteFile||!files[siteFile])siteFile=names[0];
 $('#sitews').innerHTML=`<div class="panel"><h2>${esc(site?site.name:'Site')}</h2>
 <ul class="files">${names.map(f=>`<li data-sf="${esc(f)}" class="${f===siteFile?'sel':''}">${esc(f)}</li>`).join('')}</ul>
 <textarea class="code" id="seditor">${esc(files[siteFile]||'')}</textarea>
 <div class="row" style="margin-top:10px"><button class="btn" id="ssave">Save file</button>
 <input id="slug" placeholder="slug" value="${esc(site&&site.slug||'')}" style="max-width:200px">
 <button class="cta" id="publish">${site&&site.published?'Republish':'Publish live'}</button>
 <button class="btn alt" id="unpublish">Unpublish</button>
 <a class="btn alt" style="text-decoration:none" href="/api/sites/${siteId}/zip">Download zip</a><span id="sm"></span></div>
 ${site&&site.published?`<p>Live: <a href="/sites/${esc(site.slug)}/" target="_blank">/sites/${esc(site.slug)}/</a></p>`:''}
 <form id="aiedit" class="row" style="margin-top:14px"><input name="prompt" placeholder="AI edit: make the hero dark blue and add a pricing section"><button class="btn">AI edit</button></form></div>`;
 document.querySelectorAll('[data-sf]').forEach(li=>li.onclick=()=>{siteFile=li.dataset.sf;renderSite(site);});
 $('#ssave').onclick=async()=>{await put(`/api/sites/${siteId}/file`,{path:siteFile,content:$('#seditor').value});flash($('#sm'),'Saved',1);};
 $('#publish').onclick=async()=>{try{const r=await post(`/api/sites/${siteId}/publish`,{slug:$('#slug').value});flash($('#sm'),'Live at '+r.url,1);vBuild();}catch(e){flash($('#sm'),e.message);}};
 $('#unpublish').onclick=async()=>{await post(`/api/sites/${siteId}/unpublish`);vBuild();};
 $('#aiedit').onsubmit=async e=>{e.preventDefault();flash($('#sm'),'AI editing…',1);try{const r=await post(`/api/sites/${siteId}/ai-edit`,{prompt:e.target.prompt.value});flash($('#sm'),r.summary,1);renderSite(site);}catch(err){flash($('#sm'),err.message);}};}
// ---- Assistant ----
async function vAssistant(){const [b,{notes},{webhooks}]=await Promise.all([api('/api/brief'),api('/api/notes'),api('/api/webhooks')]);
 const today=new Date().toISOString().slice(0,10);
 $('#main').innerHTML=`<h1>Forge Assistant</h1><div class="panel"><h2>Daily brief — ${b.date}</h2>
 <p>${b.tasks.length} open task(s), ${b.overdue.length} overdue · ${b.usage.remainingHours}h model time left · ${b.projects} project(s) · ${b.sites} live site(s)</p></div>
 <div class="panel"><h2>Tasks & reminders</h2><form id="task" class="row"><input name="title" placeholder="New task or reminder" required>
 <select name="kind"><option value="task">Task</option><option value="reminder">Reminder</option></select><input name="due" type="date"><button class="btn">Add</button></form>
 ${b.tasks.map(t=>`<p class="row"><span style="flex:1">${t.kind==='reminder'?'⏰':'▢'} ${esc(t.title)} ${t.due?`<span class="${t.due<today?'err':'muted'}">due ${esc(t.due)}${t.due<today?' (overdue)':''}</span>`:''}</span>
 <button class="btn alt" data-done="${t.id}">Done</button><button class="btn danger" data-delt="${t.id}">Delete</button></p>`).join('')||'<p class="muted">All clear.</p>'}</div>
 <div class="panel"><h2>Notes & memory</h2><form id="note"><label>Title<input name="title" required></label><label>Note<textarea name="body" rows="3"></textarea></label><button class="btn">Save note</button></form>
 ${notes.map(n=>`<article class="card" style="margin:10px 0"><h3>${esc(n.title)}</h3><p class="msg">${esc(n.body)}</p><button class="btn danger" data-deln="${n.id}">Delete</button></article>`).join('')}</div>
 <div class="panel"><h2>Webhooks</h2><form id="hook" class="row"><input name="name" placeholder="Name"><input name="url" placeholder="https://…" required><button class="btn">Add webhook</button></form>
 ${webhooks.map(w=>`<p class="row"><span style="flex:1"><b>${esc(w.name)}</b> ${esc(w.url)} ${w.lastResult?`<span class="muted">last: ${w.lastResult.ok?'ok '+w.lastResult.status:esc(w.lastResult.error||'failed')}</span>`:''}</span>
 <button class="btn alt" data-testw="${w.id}">Test ping</button><button class="btn danger" data-delw="${w.id}">Delete</button></p>`).join('')}
 <h3>Background job log</h3>${b.jobs.map(j=>`<p>${j.ok?'✅':'❌'} ${esc(j.kind)} — ${esc(j.label||'')}</p>`).join('')||'<p class="muted">No jobs yet.</p>'}</div>`;
 $('#task').onsubmit=async e=>{e.preventDefault();await post('/api/tasks',Object.fromEntries(new FormData(e.target)));vAssistant();};
 document.querySelectorAll('[data-done]').forEach(x=>x.onclick=async()=>{await patch('/api/tasks/'+x.dataset.done,{done:true});vAssistant();});
 document.querySelectorAll('[data-delt]').forEach(x=>x.onclick=async()=>{await del('/api/tasks/'+x.dataset.delt);vAssistant();});
 $('#note').onsubmit=async e=>{e.preventDefault();await post('/api/notes',Object.fromEntries(new FormData(e.target)));vAssistant();};
 document.querySelectorAll('[data-deln]').forEach(x=>x.onclick=async()=>{await del('/api/notes/'+x.dataset.deln);vAssistant();});
 $('#hook').onsubmit=async e=>{e.preventDefault();await post('/api/webhooks',Object.fromEntries(new FormData(e.target)));vAssistant();};
 document.querySelectorAll('[data-testw]').forEach(x=>x.onclick=async()=>{const r=await post(`/api/webhooks/${x.dataset.testw}/test`);alert('Webhook result: '+JSON.stringify(r.result));vAssistant();});
 document.querySelectorAll('[data-delw]').forEach(x=>x.onclick=async()=>{await del('/api/webhooks/'+x.dataset.delw);vAssistant();});}
// ---- Plans ----
async function vPlans(){const [{plans},{orders},u]=await Promise.all([api('/api/plans'),api('/api/orders'),api('/api/usage')]);
 $('#main').innerHTML=`<h1>Plans, usage & rewards</h1>
 <div class="panel"><p>Current plan <span class="badge">${esc(usage.planName)}</span> · ${usage.usedHours}h / ${usage.poolHours}h today · bonus hours: ${usage.bonusHours}h</p>
 <p>Your referral code: <code>${esc(me.referralCode)}</code> — friends who sign up with it give you both +0.5 bonus hours.</p></div>
 <div class="cards" style="padding:0">${plans.map(p=>`<article class="card"><h3>${p.name}${p.perSeat?' / seat':''}</h3><p class="price">$${p.monthly}<span>/mo</span></p>
 <p>${p.dailyHours} model-hours/day · ${p.siteLimit} published sites</p>
 ${p.id==='free'?'<p class="muted">Ad-supported</p>':`<div class="row"><button class="btn" data-buy="${p.id}:monthly">Monthly $${p.monthly}</button><button class="btn alt" data-buy="${p.id}:yearly">Yearly $${p.yearly}</button></div>`}</article>`).join('')}</div>
 <div class="panel"><h2>Orders</h2><p class="muted">Upgrading creates an order/invoice record. Pay by bank transfer, mobile banking, or Stripe if the operator configured it — an admin then activates your plan. No fake checkout.</p>
 ${orders.map(o=>`<p><span class="badge">${esc(o.status)}</span> ${esc(o.planId)} ${esc(o.cycle)} — $${o.amount} <span class="muted">${esc(o.id)} · ${esc(o.createdAt.slice(0,10))}</span></p>`).join('')||'<p class="muted">No orders yet.</p>'}
 <h2>Usage ledger</h2><table><tr><th>When</th><th>Kind</th><th>Model</th><th>Tokens</th><th>Hours</th></tr>
 ${u.ledger.slice(0,30).map(x=>`<tr><td>${esc(x.at.slice(0,16).replace('T',' '))}</td><td>${esc(x.kind)}</td><td>${esc(x.model)}</td><td>${x.tokens}</td><td>${x.hours}</td></tr>`).join('')}</table>
 <h2>Rewards</h2>${u.rewards.map(r=>`<p>+${r.hours}h — ${esc(r.reason)} <span class="muted">${esc(r.at.slice(0,10))}</span></p>`).join('')||'<p class="muted">No rewards yet — share your referral code.</p>'}</div>`;
 document.querySelectorAll('[data-buy]').forEach(b=>b.onclick=async()=>{const[planId,cycle]=b.dataset.buy.split(':');const {order}=await post('/api/orders',{planId,cycle});alert(`Order ${order.id} created ($${order.amount}). ${order.note}`);vPlans();});}
// ---- Integrations ----
const INTEGRATIONS=[['github','GitHub','Token for repo import & private workflows'],['google','Google (Gmail/Calendar/Drive)','Config + webhook based; OAuth on roadmap'],['slack','Slack','Webhook notifications'],['notion','Notion','Token + database config'],['linear','Linear','API key + team config'],['vercel','Vercel','Deploy token config'],['supabase','Supabase','Project URL + service config'],['stripe','Stripe','Publishable/secret config for your apps'],['mcp','MCP (custom)','Register servers below and ping-test']];
async function vIntegrations(){const [{integrations},{servers}]=await Promise.all([api('/api/integrations'),api('/api/mcp')]);
 $('#main').innerHTML=`<h1>Integrations</h1><p class="muted">Honest token/webhook connections — tokens are encrypted at rest and never shown back. No fake OAuth.</p>
 <div class="cards" style="padding:0">${INTEGRATIONS.map(([kind,name,desc])=>{const cur=integrations.find(i=>i.kind===kind);return `<article class="card"><h3>${name}</h3><p>${desc}</p>
 <p>${cur?'<span class="ok">Configured</span>'+(cur.hasToken?' · token saved (encrypted)':''):'<span class="muted">Not configured</span>'}</p>
 <form data-int="${kind}"><label>Config (URL / workspace / notes)<input name="config" value="${esc(cur?cur.config:'')}"></label>
 <label>Token / API key<input name="token" type="password" placeholder="${cur&&cur.hasToken?'•••• saved — leave blank to keep':'paste token'}"></label>
 <button class="btn">Save</button></form></article>`;}).join('')}</div>
 <div class="panel"><h2>MCP servers</h2><form id="mcp" class="row"><input name="name" placeholder="Server name"><input name="url" placeholder="https://…/mcp" required><button class="btn">Register</button></form>
 ${servers.map(s=>`<p class="row"><span style="flex:1"><b>${esc(s.name)}</b> ${esc(s.url)} ${s.lastPing?`<span class="muted">last ping: ${s.lastPing.ok?'ok '+s.lastPing.status:esc(s.lastPing.error||'failed')}</span>`:''}</span>
 <button class="btn alt" data-ping="${s.id}">Ping (initialize)</button><button class="btn danger" data-delm="${s.id}">Delete</button></p>`).join('')}</div>`;
 document.querySelectorAll('[data-int]').forEach(f=>f.onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(f));await put('/api/integrations',{kind:f.dataset.int,...d});vIntegrations();});
 $('#mcp').onsubmit=async e=>{e.preventDefault();await post('/api/mcp',Object.fromEntries(new FormData(e.target)));vIntegrations();};
 document.querySelectorAll('[data-ping]').forEach(x=>x.onclick=async()=>{const r=await post(`/api/mcp/${x.dataset.ping}/ping`);alert('MCP ping: '+JSON.stringify(r.result).slice(0,400));vIntegrations();});
 document.querySelectorAll('[data-delm]').forEach(x=>x.onclick=async()=>{await del('/api/mcp/'+x.dataset.delm);vIntegrations();});}
// ---- Settings ----
const PRESETS={openai:['OpenAI-compatible','https://api.openai.com/v1','gpt-4o-mini'],openrouter:['OpenRouter','https://openrouter.ai/api/v1','anthropic/claude-sonnet-4'],ollama:['Ollama (local, free)','http://localhost:11434/v1','qwen2.5-coder'],custom:['Custom','https://','']};
async function vSettings(){const {keys}=await api('/api/apikeys');const p=me.provider;
 $('#main').innerHTML=`<h1>Settings</h1><div class="panel"><h2>AI provider</h2>
 <p class="muted">DevForge runs AI through <b>your</b> provider. Keys are AES-256-GCM encrypted and never shown back. Ollama is free and local.</p>
 <form id="prov"><label>Preset<select name="preset" id="preset">${Object.entries(PRESETS).map(([k,v])=>`<option value="${k}" ${p.preset===k?'selected':''}>${v[0]}</option>`).join('')}</select></label>
 <label>Base URL<input name="baseUrl" id="baseUrl" value="${esc(p.baseUrl)}" placeholder="https://api.openai.com/v1"></label>
 <label>Model<input name="model" id="model" value="${esc(p.model)}" placeholder="gpt-4o-mini"></label>
 <label>API key<input name="apiKey" type="password" placeholder="${p.hasKey?'•••••••• saved (encrypted) — leave blank to keep':'paste key (not needed for Ollama)'}"></label>
 <div class="row"><button class="btn">Save provider</button><button type="button" class="btn alt" id="test">Test connection</button><span id="pm"></span></div></form>
 <p class="muted">Ollama quick start: install from ollama.com → <code>ollama pull qwen2.5-coder</code> → choose the Ollama preset → Test. If DevForge is hosted remotely, localhost means that server.</p></div>
 <div class="panel"><h2>API keys (for the devforge CLI)</h2><form id="newkey" class="row"><input name="name" placeholder="Key name (e.g. my PC)"><button class="btn">Generate key</button></form>
 <p id="newkeyout"></p>
 ${keys.map(k=>`<p class="row"><span style="flex:1"><b>${esc(k.name)}</b> <code>${esc(k.prefix)}</code> ${k.revoked?'<span class="err">revoked</span>':''} <span class="muted">created ${esc(k.createdAt.slice(0,10))}${k.lastUsed?' · last used '+esc(k.lastUsed.slice(0,10)):''}</span></span>
 ${k.revoked?'':`<button class="btn danger" data-revoke="${k.id}">Revoke</button>`}</p>`).join('')}
 <pre>npm install -g .
devforge login --server ${esc(location.origin)} --key df_…
devforge agent "add a README"</pre></div>
 <div class="panel"><h2>Account</h2><p>${esc(me.name)} · ${esc(me.email)} · plan <span class="badge">${esc(usage.planName)}</span> · referral <code>${esc(me.referralCode)}</code></p></div>`;
 $('#preset').onchange=e=>{const v=PRESETS[e.target.value];$('#baseUrl').value=v[1];if(v[2])$('#model').value=v[2];};
 $('#prov').onsubmit=async e=>{e.preventDefault();try{const r=await put('/api/provider',Object.fromEntries(new FormData(e.target)));me=r.user;flash($('#pm'),'Saved.',1);}catch(err){flash($('#pm'),err.message);}};
 $('#test').onclick=async()=>{flash($('#pm'),'Testing…',1);try{const r=await post('/api/provider/test');flash($('#pm'),'Connected ✓ '+(r.models?r.models.length+' models available':('ping: '+r.ping)),1);}catch(err){flash($('#pm'),err.message);}};
 $('#newkey').onsubmit=async e=>{e.preventDefault();const r=await post('/api/apikeys',{name:e.target.name.value});$('#newkeyout').innerHTML=`<span class="ok">Copy now (shown once):</span> <code>${esc(r.key)}</code>`;setTimeout(vSettings,60000);};
 document.querySelectorAll('[data-revoke]').forEach(x=>x.onclick=async()=>{await del('/api/apikeys/'+x.dataset.revoke);vSettings();});}
// ---- Admin ----
async function vAdmin(){const [stats,{users},{ads},{orders},{enquiries},{posts}]=await Promise.all([api('/api/admin/stats'),api('/api/admin/users'),api('/api/admin/ads'),api('/api/admin/orders'),api('/api/admin/enquiries'),api('/api/posts')]);
 $('#main').innerHTML=`<h1>Admin panel</h1><div class="cards" style="padding:0">
 ${[['Users',stats.users],['Projects',stats.projects],['Sites (published)',stats.sites+' ('+stats.published+')'],['Pending orders',stats.ordersPending],['Enquiries',stats.enquiries],['Ad impressions / clicks',stats.adImpressions+' / '+stats.adClicks]].map(x=>`<article class="card"><h3>${x[1]}</h3><p>${x[0]}</p></article>`).join('')}</div>
 <div class="panel"><h2>Users</h2><table><tr><th>Name</th><th>Email</th><th>Plan</th><th>Used today</th><th>Actions</th></tr>
 ${users.map(u=>`<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td><select data-plan="${u.id}">${['free','starter','plus','pro','enterprise'].map(p=>`<option ${p===u.plan?'selected':''}>${p}</option>`).join('')}</select></td>
 <td>${u.usage.usedHours}h</td><td><button class="btn alt" data-disable="${u.id}:${u.disabled?0:1}">${u.disabled?'Enable':'Disable'}</button></td></tr>`).join('')}</table></div>
 <div class="panel"><h2>Orders</h2>${orders.map(o=>`<p class="row"><span style="flex:1"><span class="badge">${esc(o.status)}</span> ${esc(o.email||'')} → ${esc(o.planId)} ${esc(o.cycle)} $${o.amount}</span>
 ${o.status==='pending'?`<button class="btn" data-activate="${o.id}">Activate plan</button>`:''}</p>`).join('')||'<p class="muted">No orders.</p>'}</div>
 <div class="panel"><h2>Ad campaigns</h2><form id="ad"><div class="row"><input name="title" placeholder="Title" required><input name="url" placeholder="https://advertiser…" required><input name="weight" type="number" value="1" min="1" style="max-width:90px"></div>
 <label>Body<input name="body"></label><button class="btn">Create campaign</button></form>
 ${ads.map(a=>`<p class="row"><span style="flex:1"><b>${esc(a.title)}</b> ${a.active?'':'<span class="err">(inactive)</span>'} · ${a.impressions} impressions · ${a.clicks} clicks · weight ${a.weight}</span>
 <button class="btn alt" data-adtoggle="${a.id}:${a.active?0:1}">${a.active?'Pause':'Activate'}</button><button class="btn danger" data-addel="${a.id}">Delete</button></p>`).join('')}</div>
 <div class="panel"><h2>Model catalog</h2><form id="model" class="row"><input name="name" placeholder="Display name"><input name="model" placeholder="model-id" required><input name="multiplier" type="number" step="0.1" value="1" style="max-width:100px"><button class="btn">Add model</button></form>
 ${models.map(m=>`<p class="row"><span style="flex:1">${esc(m.name)} · <code>${esc(m.model)}</code> · ×${m.multiplier}</span><button class="btn danger" data-modeldel="${m.id}">Delete</button></p>`).join('')}</div>
 <div class="panel"><h2>Enquiries</h2>${enquiries.map(e=>`<p><b>[${esc(e.kind)}]</b> ${esc(e.name)} &lt;${esc(e.email)}&gt; — ${esc(e.message)} <span class="muted">${esc(e.at.slice(0,10))}</span></p>`).join('')||'<p class="muted">None.</p>'}
 <h2>Community moderation</h2>${posts.map(p=>`<p class="row"><span style="flex:1"><b>${esc(p.title)}</b> by ${esc(p.authorName)}</span><button class="btn danger" data-postdel="${p.id}">Delete post</button></p>`).join('')||'<p class="muted">No posts.</p>'}
 <h2>Audit log</h2>${stats.audit.slice(0,30).map(a=>`<p class="muted">${esc(a.at.slice(0,16).replace('T',' '))} · ${esc(a.action)} · ${esc(a.detail)}</p>`).join('')}</div>`;
 document.querySelectorAll('[data-plan]').forEach(s=>s.onchange=async()=>{await patch('/api/admin/users/'+s.dataset.plan,{plan:s.value});alert('Plan updated');});
 document.querySelectorAll('[data-disable]').forEach(b=>b.onclick=async()=>{const[id,v]=b.dataset.disable.split(':');await patch('/api/admin/users/'+id,{disabled:v==='1'});vAdmin();});
 document.querySelectorAll('[data-activate]').forEach(b=>b.onclick=async()=>{await post(`/api/admin/orders/${b.dataset.activate}/activate`);vAdmin();});
 $('#ad').onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.weight=+d.weight;await post('/api/admin/ads',d);vAdmin();};
 document.querySelectorAll('[data-adtoggle]').forEach(b=>b.onclick=async()=>{const[id,v]=b.dataset.adtoggle.split(':');await patch('/api/admin/ads/'+id,{active:v==='1'});vAdmin();});
 document.querySelectorAll('[data-addel]').forEach(b=>b.onclick=async()=>{await del('/api/admin/ads/'+b.dataset.addel);vAdmin();});
 $('#model').onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(e.target));d.multiplier=+d.multiplier;await post('/api/admin/models',d);models=(await api('/api/models')).models;vAdmin();};
 document.querySelectorAll('[data-modeldel]').forEach(b=>b.onclick=async()=>{await del('/api/admin/models/'+b.dataset.modeldel);models=(await api('/api/models')).models;vAdmin();});
 document.querySelectorAll('[data-postdel]').forEach(b=>b.onclick=async()=>{await del('/api/admin/posts/'+b.dataset.postdel);vAdmin();});}
boot();
