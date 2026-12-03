// GSU Meeting Desk: shared-state layer.
// Three modes:
//   firebase : live sharing through Firebase (config in firebase-config.js)
//   sim      : test mode (?test=1). Tabs on this computer share state; no internet needed.
//   solo     : nothing set up. The secretary view works alone on this device.
(function(){
 const CFG = window.GSU_CONFIG || {};
 const qs = new URLSearchParams(location.search);
 try{ if(qs.has('test')) sessionStorage.setItem('gsu-test', qs.get('test')==='0'?'':'1'); }catch(e){}
 let testOn=false; try{ testOn=!!sessionStorage.getItem('gsu-test'); }catch(e){}
 const mode = testOn ? 'sim' : (CFG.firebase ? 'firebase' : 'solo');
 const ROLES = ['secretary','chair','admin'];
 const authFns = [];
 let cur = {uid:'', role:'', ready:false};
 const setAuth = (uid, role) => { cur = {uid, role, ready:true}; authFns.forEach(f=>{try{f(cur)}catch(e){console.error(e)}}); };
 const api = {
  mode, ROLES,
  get uid(){ return cur.uid }, get role(){ return cur.role }, get authReady(){ return cur.ready },
  onAuth(fn){ authFns.push(fn); if(cur.ready) fn(cur); },
  online(){ return mode==='sim' ? true : navigator.onLine; }
 };

 // ---------------- test mode: localStorage + BroadcastChannel ----------------
 if(mode==='sim'){
  const P='gsu-sim:', bc=('BroadcastChannel' in window)?new BroadcastChannel('gsu-sim'):null;
  const docL=new Map(), colL=[];
  const read=p=>{try{const v=localStorage.getItem(P+p);return v?JSON.parse(v):null}catch(e){return null}};
  const colOf=p=>p.split('/').slice(0,-1).join('/');
  const listCol=c=>{const out=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith(P+c+'/')){const rest=k.slice((P+c+'/').length);if(!rest.includes('/'))out.push({id:rest,...read(c+'/'+rest)})}}return out;};
  const fire=p=>{(docL.get(p)||[]).forEach(f=>f(read(p)));const c=colOf(p);colL.filter(l=>l.c===c).forEach(l=>l.fn(listCol(c).filter(l.filter)));};
  // localStorage can lag behind the message between tabs, so the message carries the value too
  if(bc)bc.onmessage=e=>{const d=e.data;try{if(d.v==null)localStorage.removeItem(P+d.p);else localStorage.setItem(P+d.p,d.v)}catch(x){}fire(d.p)};
  window.addEventListener('storage',e=>{if(e.key&&e.key.startsWith(P)&&!bc)fire(e.key.slice(P.length))});
  const touch=p=>{setTimeout(()=>fire(p),0);bc&&bc.postMessage({p,v:localStorage.getItem(P+p)});};
  let uid=''; try{uid=sessionStorage.getItem('gsu-sim-uid')||'';if(!uid){uid='u'+Math.random().toString(36).slice(2,10);sessionStorage.setItem('gsu-sim-uid',uid)}}catch(e){uid='u'+Math.random().toString(36).slice(2,10)}
  let role=''; try{role=sessionStorage.getItem('gsu-sim-role')||''}catch(e){}
  setTimeout(()=>setAuth(uid,role),0);
  Object.assign(api,{
   async signIn(r,pw){ if(!ROLES.includes(r))throw new Error('Unknown login'); if(pw!=='test'){const e=new Error('Wrong password. In test mode the password is "test".');e.code='auth/wrong-password';throw e;} role=r; try{sessionStorage.setItem('gsu-sim-role',r)}catch(e){} setAuth(uid,r); },
   async signOut(){ role=''; try{sessionStorage.removeItem('gsu-sim-role')}catch(e){} setAuth(uid,''); },
   async set(p,data){ localStorage.setItem(P+p,JSON.stringify(data)); touch(p); },
   async del(p){ localStorage.removeItem(P+p); touch(p); },
   async add(c,data){ const id='r'+Date.now().toString(36)+Math.random().toString(36).slice(2,6); await api.set(c+'/'+id,data); return id; },
   async get(p){ return read(p); },
   onDoc(p,fn){ if(!docL.has(p))docL.set(p,[]); docL.get(p).push(fn); setTimeout(()=>fn(read(p)),0); return ()=>{const a=docL.get(p);a.splice(a.indexOf(fn),1)}; },
   onCol(c,fn,opt){ const filter=opt&&opt.whereUid?(d=>d.uid===opt.whereUid):(()=>true); const l={c,fn,filter}; colL.push(l); setTimeout(()=>fn(listCol(c).filter(filter)),0); return ()=>colL.splice(colL.indexOf(l),1); },
   async wipe(){ api.reset(); try{sessionStorage.removeItem('gsu-sim-role')}catch(e){} },
   reset(){ const ks=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith(P))ks.push(k)}ks.forEach(k=>localStorage.removeItem(k)); }
  });
 }

 // ---------------- Firebase ----------------
 if(mode==='firebase'){
  const V='10.12.2', base='https://www.gstatic.com/firebasejs/'+V+'/';
  const load=src=>new Promise((res,rej)=>{const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=()=>rej(new Error('Could not load '+src));document.head.appendChild(s);});
  let db=null,auth=null;
  const ready=(async()=>{
   await load(base+'firebase-app-compat.js');
   await Promise.all([load(base+'firebase-auth-compat.js'),load(base+'firebase-firestore-compat.js')]);
   firebase.initializeApp(CFG.firebase);
   auth=firebase.auth(); db=firebase.firestore();
   try{ db.settings({ignoreUndefinedProperties:true,merge:true}); }catch(e){}
   try{ await db.enablePersistence({synchronizeTabs:true}); }catch(e){ console.warn('[GSU] offline cache unavailable',e&&e.code); }
   auth.onAuthStateChanged(u=>{
    if(!u){ auth.signInAnonymously().catch(e=>console.error('[GSU] anonymous sign-in failed',e)); return; }
    // The role is the one picked at sign-in on this device. Firebase's security rules
    // check the real email, so picking the wrong role only means nothing works.
    let saved='';try{saved=localStorage.getItem('gsu-role')||''}catch(e){}
    const role=u.email&&ROLES.includes(saved)?saved:'';
    api.email=u.email||''; // shown on the desk if the database refuses it, to help check the rules
    setAuth(u.uid,role);
   });
  })();
  ready.catch(e=>{console.error(e); api.error=e; authFns.forEach(f=>{try{f({uid:'',role:'',ready:false,error:e})}catch(x){}})});
  const w=fn=>ready.then(fn);
  Object.assign(api,{
   async signIn(r,pw,email){ await ready; email=String(email||'').trim(); if(!email)throw new Error('Type the email for this login.'); try{localStorage.setItem('gsu-role',r)}catch(e){} try{ await auth.signInWithEmailAndPassword(email,pw); }catch(e){ try{localStorage.removeItem('gsu-role')}catch(x){} throw e; } },
   async signOut(){ await ready; try{localStorage.removeItem('gsu-role')}catch(e){} await auth.signOut(); },
   set:(p,data)=>w(()=>db.doc(p).set(data)),
   del:(p)=>w(()=>db.doc(p).delete()),
   add:(c,data)=>w(()=>db.collection(c).add(data).then(r=>r.id)),
   get:(p)=>w(()=>db.doc(p).get().then(s=>s.exists?s.data():null)),
   // Signs out and deletes Firebase's offline copy of the data on this device.
   async wipe(){ try{localStorage.removeItem('gsu-role')}catch(e){} try{await ready;await auth.signOut();await db.terminate();await db.clearPersistence();}catch(e){console.warn('[GSU] wipe',e);} },
   onDoc(p,fn,onErr){ let un=null,dead=false; w(()=>{if(dead)return;un=db.doc(p).onSnapshot(s=>fn(s.exists?s.data():null),e=>{console.warn('[GSU]',p,e);onErr&&onErr(e)})}); return ()=>{dead=true;un&&un()}; },
   onCol(c,fn,opt,onErr){ let un=null,dead=false; w(()=>{if(dead)return;let q=db.collection(c);if(opt&&opt.whereUid)q=q.where('uid','==',opt.whereUid);un=q.onSnapshot(s=>fn(s.docs.map(d=>({id:d.id,...d.data()}))),e=>{console.warn('[GSU]',c,e);onErr&&onErr(e)})}); return ()=>{dead=true;un&&un()}; }
  });
 }

 // ---------------- solo: nothing shared ----------------
 if(mode==='solo'){
  setTimeout(()=>setAuth('solo','secretary'),0);
  const noop=async()=>null;
  Object.assign(api,{signIn:noop,signOut:noop,wipe:noop,set:noop,del:noop,add:noop,get:noop,onDoc:()=>()=>{},onCol:()=>()=>{}});
 }

 // live documents are stored as one JSON string so any shape is allowed
 api.pack=o=>({json:JSON.stringify(o),at:Date.now()});
 api.unpack=d=>{try{return d&&d.json?JSON.parse(d.json):null}catch(e){return null}};
 window.GSUSync=api;
})();
