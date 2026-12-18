'use strict';
/* Seed demo data: demo user + sample project + published site + ad + community post.
   Demo credentials are documented in README only. Change/remove before production. */
process.env.DATA_DIR=process.env.DATA_DIR||require('path').join(__dirname,'data');
const fs=require('fs'),path=require('path');
const srv=require('./server');const server=srv.createServer();const db=srv._db();
(async()=>{await new Promise(r=>server.listen(0,r));const base='http://127.0.0.1:'+server.address().port;
 const call=async(p,b,cookie)=>{const r=await fetch(base+p,{method:'POST',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(b)});
  return {status:r.status,json:await r.json().catch(()=>({})),cookie:(r.headers.get('set-cookie')||'').split(';')[0]};};
 let r=await call('/api/auth/register',{name:'Demo Builder',email:'demo@devforge.local',password:'demo12345'});
 if(r.status===409)r=await call('/api/auth/login',{email:'demo@devforge.local',password:'demo12345'});
 const cookie=r.cookie;console.log('Demo user ready:',r.status);
 const proj=await call('/api/projects',{name:'Hello DevForge'},cookie);console.log('Sample project:',proj.json.project&&proj.json.project.name);
 const site=await call('/api/sites',{name:'Demo Landing',starter:'landing'},cookie);
 if(site.json.site){const pub=await call(`/api/sites/${site.json.site.id}/publish`,{slug:'demo-landing'},cookie);console.log('Published sample site:',pub.json.url);}
 await call('/api/posts',{title:'Welcome to DevForge Community',body:'Introduce yourself: what are you building? Connect Ollama for free local AI, or bring your own API key.'},cookie);
 if(!db.ads.length){db.ads.push({id:'ad_seed',title:'Qodora Software Solution Service',body:'School, POS, lab and ERP software for Bangladesh businesses.',url:'https://example.com/qodora',active:true,weight:1});srv._save();}
 console.log('Seed complete. Demo login is in README (change before production).');server.close();process.exit(0);})();
