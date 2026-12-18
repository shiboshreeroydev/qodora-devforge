document.querySelectorAll('form.enquiry').forEach(f=>f.addEventListener('submit',async e=>{e.preventDefault();const msg=f.querySelector('.form-msg');const d=Object.fromEntries(new FormData(f));d.kind=f.dataset.kind;
 const r=await fetch('/api/enquiry',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});const j=await r.json().catch(()=>({}));
 msg.textContent=r.ok?'Thanks — your enquiry was stored. We will reply by email.':(j.error||'Failed');if(r.ok)f.reset();}));
const pf=document.getElementById('post-form');
if(pf)pf.addEventListener('submit',async e=>{e.preventDefault();const msg=pf.querySelector('.form-msg');const d=Object.fromEntries(new FormData(pf));
 const r=await fetch('/api/posts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});const j=await r.json().catch(()=>({}));
 if(r.ok)location.reload();else msg.textContent=r.status===401?'Sign in first (top right), then post.':(j.error||'Failed');});
