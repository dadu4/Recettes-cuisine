{
const C=window.RECETTES_CONFIG||{};
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const app=$('#app');
const PRESETS=['Entrées','Plats','Desserts','Gâteaux','Apéro','Noël','Végétarien','Pâtes','Rapide'];
const configured=!!C.supabaseUrl&&!/^A_/.test(C.supabaseUrl);
const sb=configured?supabase.createClient(C.supabaseUrl,C.supabaseKey):null;
let gone=new Set(),recipes=[],loaded=false,started=false,filter='',cat='',editing=null,cookIdx=0,wake=null,errMsg='',refPhoto=null,installEvt=null;

/* ---------- petites aides ---------- */
// Tuiles par ligne : choix de cet appareil (un pour la verticale, un pour l'horizontale).
// Sans choix : téléphone 1 en vertical / 3 en horizontal ; tablette 3 / 4.
const isLand=()=>innerWidth>innerHeight;
const nCols=o=>{const land=o?o==='h':isLand();const v=Math.min(4,+localStorage.getItem(land?'recettes-colonnes-h':'recettes-colonnes')||0);
  if(v)return v;const phone=Math.min(innerWidth,innerHeight)<600;return land?(phone?3:4):(phone?1:(innerWidth<1100?3:4))};
const byId=id=>recipes.find(r=>r.id===id);
const allCats=()=>{const s=new Set();recipes.forEach(r=>(r.categories||[]).forEach(c=>s.add(c)));return [...s].sort((a,b)=>a.localeCompare(b,'fr'))};
const norm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
const timeTxt=r=>[r.prep&&('Prépa '+r.prep),r.cuisson&&('Cuisson '+r.cuisson),r.portions&&(r.portions+' pers.')].filter(Boolean).join(' · ');
const errTxt=e=>!navigator.onLine?'pas de connexion internet':(e&&e.message)||'erreur';
const newId=t=>(norm(t).replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40)||'recette')+'-'+Date.now().toString(36);
const img=(path,cls,extra='')=>`<img class="${cls}" alt="" ${extra} data-ph="${esc(path)}">`;
const okUrl=u=>/^https:\/\//.test(u||'');
// Photo principale : la nôtre si on en a mis une, sinon l'image du site d'origine.
const cover=(r,cls,extra='')=>r.photo?img(r.photo,cls,extra):okUrl(r.image)?`<img class="${cls}" alt="" ${extra} referrerpolicy="no-referrer" src="${esc(r.image)}" onerror="this.remove()">`:'';

/* ---------- droits : famille (tout) ou lecture seule ---------- */
// Le vrai blocage est dans Supabase (acces-lecture-seule.sql) ; ici on cache seulement ce qui ne servirait à rien.
const DROITS='recettes-droits';
let canEdit=localStorage.getItem(DROITS)!=='lecture';
async function loadRights(){
  const {data,error}=await sb.rpc('peut_modifier');
  // PGRST202 : la fonction n'existe pas encore dans Supabase, donc tout le monde peut modifier.
  if(error&&error.code!=='PGRST202')return;   // hors connexion : on garde le dernier droit connu
  canEdit=error?true:data===true;
  localStorage.setItem(DROITS,canEdit?'famille':'lecture');
}
function needEdit(){if(!canEdit)throw new Error('cet accès permet seulement de lire les recettes')}

/* ---------- données partagées (Supabase) ---------- */
const CACHE='recettes-cache';
function keepCopy(){try{localStorage.setItem(CACHE,JSON.stringify(recipes))}catch(e){}}
async function loadAll(){
  const {data,error}=await sb.from('recettes').select('id,data');
  if(error)throw error;
  // Une recette supprimée garde une petite trace, pour ne pas revenir avec « Recevoir les nouvelles recettes ».
  gone=new Set(data.filter(x=>x.data&&x.data.supprime).map(x=>x.id));
  recipes=data.filter(x=>!gone.has(x.id)).map(x=>({...x.data,id:x.id}));
  keepCopy();
}
async function putDoc(id,doc){
  needEdit();
  const d={...doc};delete d.id;
  const {error}=await sb.from('recettes').upsert({id,data:d,maj:new Date().toISOString()});
  if(error)throw error;
  const rec={...d,id};const i=recipes.findIndex(x=>x.id===id);if(i<0)recipes.push(rec);else recipes[i]=rec;keepCopy();
  return rec;
}
// Change seulement quelques champs, en repartant de la dernière version enregistrée par la famille.
async function patch(id,fn){
  const {data,error}=await sb.from('recettes').select('data').eq('id',id).single();
  if(error)throw error;
  return putDoc(id,{...data.data,...fn(data.data),maj:Date.now()});
}
async function delDoc(id){
  needEdit();
  const {error}=await sb.from('recettes').upsert({id,data:{supprime:true},maj:new Date().toISOString()});
  if(error)throw error;
  gone.add(id);recipes=recipes.filter(r=>r.id!==id);keepCopy();
}
async function upload(blob){
  needEdit();
  const path=(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2))+'.jpg';
  const {error}=await sb.storage.from('photos').upload(path,blob,{contentType:'image/jpeg'});
  if(error)throw error;
  return path;
}
// Adresses des photos (valables 7 jours, gardées sur l'appareil).
const URLS='recettes-photos';
let urls={};try{urls=JSON.parse(localStorage.getItem(URLS)||'{}')}catch(e){}
async function showPhotos(){
  const els=[...document.querySelectorAll('img[data-ph]')].filter(e=>e.dataset.ph);
  const now=Date.now(),miss=[...new Set(els.map(e=>e.dataset.ph).filter(p=>!urls[p]||urls[p].exp<now))];
  if(miss.length&&navigator.onLine){
    const {data}=await sb.storage.from('photos').createSignedUrls(miss,7*86400).catch(()=>({}));
    (data||[]).forEach(x=>{if(x.signedUrl)urls[x.path]={u:x.signedUrl,exp:now+6*86400e3}});
    try{localStorage.setItem(URLS,JSON.stringify(urls))}catch(e){}
  }
  els.forEach(e=>{const u=urls[e.dataset.ph];if(u&&e.src!==u.u)e.src=u.u});
}

/* ---------- navigation ---------- */
let onList=false,listY=0;
function route(){
  if(!started)return;
  if(onList)listY=scrollY;
  const h=location.hash.slice(1);
  stopWake();
  if(!canEdit&&/^(ajouter$|modifier-)/.test(h))renderList();
  else if(h==='ajouter')renderForm(null);
  else if(h==='reglages')renderSettings();
  else if(h.startsWith('modifier-')){const r=byId(h.slice(9));r?renderForm(r):renderList()}
  else if(h.startsWith('cuisine-')){const r=byId(h.slice(8));r?renderCook(r):renderList()}
  else if(h.startsWith('r-')){const r=byId(h.slice(2));r?renderDetail(r):renderList()}
  else renderList();
  onList=!!document.querySelector('.hero');
  scrollTo(0,onList?listY:0);
  showPhotos();
}

/* ---------- connexion ---------- */
function renderNotReady(){
  app.innerHTML=`<div class="login"><h2>Presque prêt</h2><p>L’application n’est pas encore reliée au carnet de recettes en ligne. Claude s’en occupe.</p></div>`;
}
function renderLogin(msg){
  started=false;
  $('#addBtn').hidden=$('#setBtn').hidden=true;
  app.innerHTML=`<form class="login" id="lf"><h2>Bienvenue</h2><p>Entrez votre adresse e-mail et votre mot de passe. Vous ne les taperez qu’une fois sur cet appareil.</p>
  <label for="em" style="text-align:start">Adresse e-mail</label><input id="em" type="email" autocomplete="username" required value="${esc(localStorage.getItem('recettes-email')||C.familyEmail||'')}">
  <label for="pw" style="text-align:start">Mot de passe</label><input id="pw" type="password" autocomplete="current-password" required>
  <div id="msg">${msg?`<div class="msg">${esc(msg)}</div>`:''}</div>
  <div class="bar"><button class="pri" type="submit" id="go">Entrer</button></div></form>`;
  ($('#em').value?$('#pw'):$('#em')).focus();
  $('#lf').onsubmit=async e=>{
    e.preventDefault();const b=$('#go');b.disabled=true;
    const {error}=await sb.auth.signInWithPassword({email:$('#em').value.trim(),password:$('#pw').value});
    if(error){b.disabled=false;say(navigator.onLine?'L’adresse ou le mot de passe ne correspond pas.':'Pas de connexion internet.');return}
    localStorage.setItem('recettes-email',$('#em').value.trim());
    await loadRights();
    start();
  };
}

/* ---------- liste ---------- */
function renderList(){
  const q=norm(filter);
  const list=recipes.filter(r=>(!cat||(r.categories||[]).includes(cat))&&(!q||norm([r.titre,(r.categories||[]).join(' '),(r.ingredients||[]).join(' ')].join(' ')).includes(q)))
    .sort((a,b)=>String(a.titre).localeCompare(String(b.titre),'fr'));
  // Pendant une recherche, on ne garde que les catégories des recettes trouvées.
  const cats=q?allCats().filter(c=>c===cat||recipes.some(r=>(r.categories||[]).includes(c)&&norm([r.titre,(r.categories||[]).join(' '),(r.ingredients||[]).join(' ')].join(' ')).includes(q))):allCats();
  const cols=nCols();
  app.innerHTML=`<section class="hero"><div class="wrap"><p>${recipes.length} recette${recipes.length>1?'s':''}</p>
  <div class="sbox"><input class="search" id="q" type="search" placeholder="Recette ou ingrédient…" value="${esc(filter)}" aria-label="Chercher"><button type="button" id="qx" class="qx" aria-label="Effacer la recherche" ${filter?'':'hidden'}>×</button><svg class="qs" ${filter?'hidden':''} viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M15.5 15.5L21 21" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg></div></div></section>
  <div class="wrap"><div class="chips filt">${['',...cats].map(c=>`<button type="button" class="chip${c?'':' all'}" data-c="${esc(c)}" aria-pressed="${c===cat}">${c?esc(c):'Toutes les recettes'}</button>`).join('')}</div>
  ${errMsg?`<div class="msg">${esc(errMsg)}</div>`:''}
  ${!loaded?'<p class="empty">Chargement des recettes…</p>':list.length?`<div class="grid cols" style="--cols:${cols}">${list.map(card).join('')}</div>`:`<p class="empty">${recipes.length?'Aucune recette ne correspond.':'Aucune recette pour l’instant. Touchez « Ajouter une recette » pour commencer, ou allez dans « Réglages » pour reprendre les recettes de l’ancienne version.'}</p>`}</div>`;
  const qi=$('#q');qi.oninput=()=>{filter=qi.value;if(scrollY>0)scrollTo(0,0);const p=qi.selectionStart;renderList();showPhotos();const n=$('#q');n.focus();n.setSelectionRange(p,p)};
  $('#qx').onclick=()=>{filter='';renderList();showPhotos()};
  app.querySelectorAll('.chip').forEach(b=>b.onclick=()=>{cat=b.dataset.c;renderList();showPhotos()});
  app.querySelectorAll('.rc').forEach(b=>b.onclick=()=>location.hash='r-'+b.dataset.id);
}
function card(r){
  return `<button type="button" class="rc" data-id="${esc(r.id)}"><span class="ck${r.verifiee?' on':''}" title="${r.verifiee?'Contrôlée':'Pas encore contrôlée'}">${ICON.check}</span>${(r.photo||okUrl(r.image))?cover(r,'ph'):`<div class="noph">${esc(String(r.titre||'?').charAt(0).toUpperCase())}</div>`}
  <div class="tx"><h3>${esc(r.titre)}</h3><div class="meta">${esc(timeTxt(r))}</div>
</div></button>`;
}
const ICON={
  check:'<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="5,12.5 10,17.5 19,7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pen:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>'};
const chkLbl=r=>r.verifiee?'Recette contrôlée (toucher pour enlever)':'Recette pas encore contrôlée (toucher pour cocher)';
const backBtn=(id,t)=>`<button type="button" class="ghost back" id="${id}">${ICON.back}<span>${esc(t)}</span></button>`;
// Notes de fin : une liste (les anciennes notes en un seul texte sont découpées ligne par ligne).
const noteList=r=>Array.isArray(r.notes)?r.notes.filter(Boolean):String(r.notes||'').split(/\n+/).map(x=>x.trim()).filter(Boolean);
// Ingrédients dont parle une étape (pour les mettre en rouge en mode cuisine).
const STOP=new Set('les des une pour avec sans dans sur par puis ajouter mettre bien tout toute tous petit petite petits petites grand grande grandes gros environ paquet paquets tasse tasses cuillere cuilleres soupe cafe pincee poignee boite boites conserve morceau morceaux verre peine moitie reste restant gramme grammes litre fois plus moins tres giclee cube cubes tranche tranches feuille feuilles brin brins gousse gousses filet filets ramolli fondu fondue rape rapee moulu moulues moulus entier entiere frais fraiche selon gout facultatif'.split(' '));
const words=t=>norm(t).replace(/[’']/g,' ').split(/[^a-z]+/).filter(w=>w.length>=3&&!STOP.has(w)).map(w=>w.replace(/(?<=..)(s|x)$/,''));
const ingKeys=t=>words(String(t).replace(/^[\d\s.,/½¼¾⅓–-]+(?:k?g|m?l|[cdm]?l|dl|cl|c\.|cs|cc)?\.?\s+(?:de |d['’])?/i,''));
function stepIngs(r,step){const sw=new Set(words(step));return (r.ingredients||[]).map((t,i)=>!/:\s*$/.test(t)&&ingKeys(t).some(k=>sw.has(k))?i:-1).filter(i=>i>=0)}
// Texte d'une étape avec les mots des ingrédients mis en évidence (mode cuisine).
function markIngs(r,step,hot){const keys=new Set(hot.flatMap(i=>ingKeys(r.ingredients[i])));return String(step||'').split(/(\p{L}+)/u).map((p,i)=>i%2&&keys.has(words(p)[0])?`<mark class="iw">${esc(p)}</mark>`:esc(p)).join('')}
function ingList(r,prefix,hot){
  return (r.ingredients||[]).map((t,i)=>/:\s*$/.test(t)?`<li class="grp">${esc(t.replace(/:\s*$/,''))}</li>`:`<li${hot&&hot.includes(i)?' class="hot"':''}><label><input type="checkbox" id="${prefix}${i}"><span>${esc(t)}</span></label></li>`).join('');
}

/* ---------- fiche recette ---------- */
function renderDetail(r){
  app.innerHTML=`<div class="wrap det">
  <div class="bar">${backBtn('back','Toutes les recettes')}<span class="acts">${canEdit?'<button type="button" id="edit">Modifier</button>':''}<button type="button" class="pri" id="cook">Mode cuisine</button></span></div>
  <div id="heroBox"></div>
  <h2>${esc(r.titre)}<button type="button" class="chk inl" id="chk2" hidden></button></h2><div class="meta">${esc(timeTxt(r))}</div>
  <div class="tags">${(r.categories||[]).map(c=>`<span class="tag">${esc(c)}</span>`).join('')}</div>
  ${/^https:\/\//.test(r.source||'')?`<p class="small">Source : <a href="${esc(r.source)}" target="_blank" rel="noopener">${esc(new URL(r.source).hostname.replace(/^www\./,''))}</a></p>`:r.source?`<p class="small">Source : ${esc(r.source)}</p>`:''}
  <div class="cols"><div><h3>Ingrédients</h3><ul class="ing">${ingList(r,'i')}</ul></div>
  <div><h3>Préparation</h3><ol class="steps" id="steps"></ol></div></div>
  <section class="notes"><h3>Nos notes</h3>${canEdit?'<p class="hint">Une case par note : changements, astuces, remarques. Enregistré automatiquement pour toute la famille.</p>':''}
  <div id="nlist"></div>${canEdit?'<div class="bar"><button type="button" id="nadd">+ Ajouter une note</button><span class="saved" id="saved"></span></div>':''}</section>
  <section class="notes"><h3>Nos photos</h3><p class="hint">Les photos des étapes et du résultat, pour se souvenir comment c’était. Touchez une photo pour l’agrandir.</p>
  <div class="gal" id="gal"></div><input type="file" id="galFile" accept="image/*" multiple hidden><span class="saved" id="galMsg"></span></section></div>`;
  renderGal(r);
  $('#back').onclick=()=>location.hash='accueil';
  if(canEdit)$('#edit').onclick=()=>location.hash='modifier-'+r.id;
  $('#cook').onclick=()=>{cookIdx=0;location.hash='cuisine-'+r.id};
  renderHero(r);renderSteps(r);renderNotes(r);
  if(canEdit)$('#nadd').onclick=()=>{addNoteRow('');$('#nlist').lastElementChild.querySelector('textarea').focus()};
}
/* Grande photo, coche « contrôlée » et miniatures. La photo principale de la tuile ne change pas. */
function heroItems(r){
  const it=[];if(r.photo)it.push({ph:r.photo});else if(okUrl(r.image))it.push({url:r.image});
  (r.galerie||[]).forEach((p,i)=>it.push({ph:p.id,g:i}));return it;
}
function renderHero(r){
  const box=$('#heroBox');if(!box)return;
  const it=heroItems(r),sig=JSON.stringify(it)+!!r.verifiee;if(box.dataset.sig===sig)return;
  const sel=Math.min(+(box.dataset.sel||0),Math.max(0,it.length-1));box.dataset.sig=sig;box.dataset.sel=sel;
  const pic=(x,cls,extra)=>x.url?`<img class="${cls}" alt="" ${extra} referrerpolicy="no-referrer" src="${esc(x.url)}">`:img(x.ph,cls,extra);
  const chk=!canEdit?(r.verifiee?`<span class="chk on" id="chk" title="Recette contrôlée">${ICON.check}</span>`:''):`<button type="button" class="chk${r.verifiee?' on':''}" id="chk" aria-pressed="${!!r.verifiee}" aria-label="${chkLbl(r)}" title="${chkLbl(r)}">${ICON.check}</button>`;
  const c2=$('#chk2');
  if(!it.length){box.innerHTML='';if(!chk){c2.hidden=true;return}c2.hidden=false;c2.outerHTML=chk.replace('class="chk','class="chk inl').replace('id="chk"','id="chk2"');wireChk(r,'#chk2');return}
  if(c2)c2.hidden=true;
  box.innerHTML=`<div class="himg">${pic(it[sel],'cover','id="big"')}${chk}</div>
  ${it.length>1?`<div class="thumbs">${it.map((x,i)=>`<button type="button" data-i="${i}" aria-label="Voir la photo ${i+1}" aria-pressed="${i===sel}">${pic(x,'','loading="lazy"')}</button>`).join('')}</div>`:''}`;
  box.querySelectorAll('.thumbs button').forEach(b=>b.onclick=()=>{box.dataset.sel=b.dataset.i;box.dataset.sig='';renderHero(byId(r.id)||r);showPhotos()});
  const big=$('#big');big.onclick=()=>{const x=it[+box.dataset.sel];if(x&&x.g!=null)lightbox(r.id,x.g)};
  big.onerror=()=>big.classList.add('broken');
  wireChk(r,'#chk');showPhotos();
}
// Petit « vu » : on a contrôlé la recette par rapport à l'originale (partagé avec toute la famille).
function wireChk(r,sel){
  const b=$(sel);if(!b||!canEdit)return;
  b.onclick=async ev=>{ev.stopPropagation();const v=b.getAttribute('aria-pressed')!=='true';b.disabled=true;
    try{const n=await patch(r.id,()=>({verifiee:v}));b.setAttribute('aria-pressed',v);b.classList.toggle('on',v);b.title=b.ariaLabel=chkLbl(n)}catch(e){alertMsg('Pas enregistré : '+errTxt(e))}b.disabled=false};
}
function alertMsg(t){const s=$('#saved');if(s)s.textContent=t}
/* Étapes avec une petite note grise possible sous chacune. */
function renderSteps(r){
  const ol=$('#steps');if(!ol)return;const notes=r.etapesNotes||[];
  ol.innerHTML=(r.etapes||[]).map((s,i)=>`<li><div class="st"><span>${esc(s)}</span>${notes[i]?`<p class="snote">${esc(notes[i])}</p>`:''}<div class="sed"></div></div>
  ${canEdit?`<button type="button" class="sn${notes[i]?' has':''}" data-i="${i}" aria-label="Note pour l’étape ${i+1}" title="Ajouter ou modifier une note pour cette étape">${ICON.pen}</button>`:''}</li>`).join('');
  ol.querySelectorAll('.sn').forEach(b=>b.onclick=()=>{
    const i=+b.dataset.i,li=b.closest('li'),ed=li.querySelector('.sed');if(ed.innerHTML){ed.innerHTML='';return}
    const cur=(byId(r.id)?.etapesNotes||[])[i]||'';
    ed.innerHTML=`<textarea rows="2" placeholder="Note pour cette étape (ex. : 10 min de plus dans notre four)">${esc(cur)}</textarea><div class="bar"><button type="button" class="pri" data-a="ok">Enregistrer</button><button type="button" data-a="no">Annuler</button></div>`;
    const ta=ed.querySelector('textarea');ta.focus();
    ed.querySelector('[data-a=no]').onclick=()=>ed.innerHTML='';
    ed.querySelector('[data-a=ok]').onclick=async()=>{const v=ta.value.trim();
      try{const n=await patch(r.id,d=>{const a=[...(d.etapesNotes||[])];while(a.length<(d.etapes||[]).length)a.push('');a[i]=v;return {etapesNotes:a}});renderSteps(n)}catch(e){ed.querySelector('.bar').insertAdjacentHTML('beforeend',`<span class="saved">Pas enregistré : ${esc(errTxt(e))}</span>`)}};
  });
}
/* Notes de fin : une case par note. */
const grow=t=>{t.style.height='auto';t.style.height=t.scrollHeight+2+'px'};
let noteTimer=null;
function renderNotes(r){
  const l=$('#nlist');if(!l)return;l.innerHTML='';const n=noteList(r);
  if(!canEdit){l.closest('section').hidden=!n.length;l.innerHTML=n.map(t=>`<p class="nread">${esc(t)}</p>`).join('');return}
  (n.length?n:['']).forEach(addNoteRow);
}
function addNoteRow(v){
  const l=$('#nlist'),id=location.hash.slice(3);
  const d=document.createElement('div');d.className='nrow';
  d.innerHTML=`<textarea rows="1" placeholder="Ex. : 75 g de sucre suffisent.">${esc(v)}</textarea><button type="button" aria-label="Supprimer cette note">✕</button>`;
  l.appendChild(d);const ta=d.querySelector('textarea');grow(ta);
  ta.oninput=()=>{grow(ta);$('#saved').textContent='…';clearTimeout(noteTimer);noteTimer=setTimeout(()=>saveNotes(id),800)};
  d.querySelector('button').onclick=()=>{d.remove();if(!l.children.length)addNoteRow('');saveNotes(id)};
}
function collectNotes(){return [...document.querySelectorAll('#nlist textarea')].map(t=>t.value.trim()).filter(Boolean)}
function renderGal(r){
  const g=$('#gal');if(!g)return;
  const list=r.galerie||[];
  g.closest('section').hidden=!canEdit&&!list.length;
  g.innerHTML=list.map((p,i)=>`<figure><button type="button" data-i="${i}" aria-label="Agrandir la photo ${i+1}">${img(p.id,'','loading="lazy"')}</button>${p.legende?`<figcaption>${esc(p.legende)}</figcaption>`:''}</figure>`).join('')+(canEdit?`<button type="button" class="addph" id="galAdd">+ Ajouter des photos</button>`:'');
  g.querySelectorAll('figure button').forEach(b=>b.onclick=()=>lightbox(r.id,+b.dataset.i));
  if(!canEdit)return showPhotos();
  $('#galAdd').onclick=()=>$('#galFile').click();
  $('#galFile').onchange=async ev=>{
    const files=[...ev.target.files];ev.target.value='';if(!files.length)return;
    const m=$('#galMsg'),added=[];
    for(let k=0;k<files.length;k++){m.textContent=`Envoi de la photo ${k+1} sur ${files.length}…`;
      try{added.push({id:await upload(await shrink(files[k],1600)),legende:'',date:Date.now()})}catch(e){m.textContent='Une photo n’a pas pu être envoyée : '+errTxt(e)}}
    if(added.length)await saveGal(r.id,cur=>cur.concat(added),m);
  };
  showPhotos();
}
async function saveGal(id,fn,m){
  try{const r=await patch(id,d=>({galerie:fn([...(d.galerie||[])])}));if(m)m.textContent='Enregistré';if(location.hash==='#r-'+id){renderGal(r);renderHero(r)}}
  catch(e){if(m)m.textContent='Pas enregistré : '+errTxt(e)}
}
function lightbox(id,i){
  document.querySelector('.lb')?.remove();
  const r=byId(id),list=r?.galerie||[];if(!list[i])return;const p=list[i];
  const d=document.createElement('div');d.className='lb';d.setAttribute('role','dialog');
  d.innerHTML=`<div class="lbt"><span>Photo ${i+1} sur ${list.length}</span><button type="button" data-a="prev" ${i?'':'disabled'}>←</button><button type="button" data-a="next" ${i<list.length-1?'':'disabled'}>→</button>${canEdit?'<button type="button" data-a="del">Supprimer</button>':''}<button type="button" data-a="close">Fermer</button></div>
  ${canEdit?`<div class="lbt"><input id="lbLeg" placeholder="Légende (ex. : la pâte après repos)" value="${esc(p.legende||'')}"></div>`:p.legende?`<div class="lbt"><span>${esc(p.legende)}</span></div>`:''}
  <div class="lbi">${img(p.id,'')}</div>`;
  document.body.appendChild(d);showPhotos();
  const close=()=>{const v=canEdit?$('#lbLeg').value.trim():p.legende||'';d.remove();document.removeEventListener('keydown',key);if(v!==(p.legende||''))saveGal(id,g=>g.map(x=>x.id===p.id?{...x,legende:v}:x),$('#galMsg'))};
  const go=j=>{close();lightbox(id,j)};
  const key=e=>{if(e.target.id==='lbLeg'&&e.key!=='Escape')return;if(e.key==='Escape')close();if(e.key==='ArrowLeft'&&i>0)go(i-1);if(e.key==='ArrowRight'&&i<list.length-1)go(i+1)};
  document.addEventListener('keydown',key);
  let armed=false;
  d.onclick=e=>{const a=e.target.closest('button')?.dataset.a;if(!a)return;
    if(a==='close')close();if(a==='prev')go(i-1);if(a==='next')go(i+1);
    if(a==='del'){if(!armed){armed=true;e.target.textContent='Confirmer la suppression';return}d.remove();document.removeEventListener('keydown',key);saveGal(id,g=>g.filter(x=>x.id!==p.id),$('#galMsg'))}};
}
async function saveNotes(id){
  clearTimeout(noteTimer);const s=$('#saved'),v=collectNotes();
  if(JSON.stringify(v)===JSON.stringify(noteList(byId(id)||{}))){if(s&&s.textContent==='…')s.textContent='Enregistré';return}
  try{await patch(id,()=>({notes:v}));if(s)s.textContent='Enregistré'}
  catch(e){if(s)s.textContent='Pas enregistré : '+errTxt(e)}
}

/* ---------- étapes dans le formulaire : une case numérotée par étape ---------- */
function getSteps(keepEmpty){return [...document.querySelectorAll('#f_et li')].map(li=>({t:li.querySelector('.stx').value.trim(),n:li.querySelector('.snx').value.trim()})).filter(x=>keepEmpty||x.t)}
function setSteps(list){
  const ol=$('#f_et');list=list.map(x=>typeof x==='string'?{t:x,n:''}:x);if(!list.length)list=[{t:'',n:''}];
  ol.innerHTML=list.map(({t,n},i)=>`<li><span class="n">${i+1}</span><div class="sc"><textarea class="stx" rows="2" aria-label="Étape ${i+1}">${esc(t)}</textarea><textarea class="snx" rows="1" placeholder="Note pour cette étape (facultatif)" aria-label="Note de l’étape ${i+1}">${esc(n)}</textarea></div>
  <span class="sb"><button type="button" data-a="up" aria-label="Monter" ${i?'':'disabled'}>↑</button><button type="button" data-a="down" aria-label="Descendre" ${i<list.length-1?'':'disabled'}>↓</button><button type="button" data-a="del" aria-label="Supprimer l’étape">✕</button></span></li>`).join('');
  ol.querySelectorAll('textarea').forEach(t=>{grow(t);t.oninput=()=>grow(t)});
  ol.querySelectorAll('button').forEach(b=>b.onclick=()=>{
    const all=getSteps(true),i=[...ol.children].indexOf(b.closest('li'));
    if(b.dataset.a==='del')all.splice(i,1);
    else{const j=b.dataset.a==='up'?i-1:i+1;[all[i],all[j]]=[all[j],all[i]]}
    setSteps(all);
  });
}
/* ---------- mode cuisine ---------- */
function renderCook(r){
  const st=r.etapes||[],N=st.length;cookIdx=Math.max(0,Math.min(cookIdx,N-1));
  const notes=r.etapesNotes||[],du=durations(st[cookIdx]),hot=N?stepIngs(r,st[cookIdx]):[];
  // Toutes les étapes : celle en cours en grand, les autres en gris (on peut les toucher pour y aller).
  const flow=st.map((t,i)=>i===cookIdx?`<div class="cur" id="cur"><div class="num">Étape ${i+1} <span>sur ${N}</span></div>
    <p class="big">${markIngs(r,t,hot)}</p>${hot.length?`<ul class="cing">${hot.map(k=>`<li>${esc(r.ingredients[k])}</li>`).join('')}</ul>`:''}${notes[i]?`<p class="cnote">${ICON.pen} ${esc(notes[i])}</p>`:''}
    ${du.length?`<div class="tm">${du.map(m=>`<button type="button" data-m="${m}">⏱ Minuteur ${fmtMin(m)}</button>`).join('')}</div>`:''}</div>`
    :`<button type="button" class="ghost" data-i="${i}"><b>Étape ${i+1}</b> ${esc(t)}</button>`).join('');
  app.innerHTML=`<div class="cook"><div class="top"><h2>${esc(r.titre)}</h2><button type="button" id="close">Fermer</button></div>
  <div class="body"><div class="side"><h3>Ingrédients</h3><ul class="ing">${ingList(r,'c',hot)}</ul></div>
  <div class="main"><div class="flow" id="flow">${N?flow:'<p class="big">Aucune étape.</p>'}</div>
  <div class="foot"><div class="prog" role="progressbar" aria-valuemin="1" aria-valuemax="${N}" aria-valuenow="${cookIdx+1}">${st.map((_,i)=>`<button type="button" data-i="${i}" class="${i<cookIdx?'done':i===cookIdx?'now':''}" aria-label="Aller à l’étape ${i+1}"></button>`).join('')}</div>
  <div class="nav"><button type="button" id="prev" ${cookIdx?'':'disabled'}>${ICON.back}<span>Précédente</span></button><button type="button" class="pri" id="next">${cookIdx<N-1?`<span>Suivante</span>${ICON.back.replace('<svg ','<svg class="fw" ')}`:'Terminé'}</button></div></div></div></div></div>`;
  const go=i=>{cookIdx=i;renderCook(r)};
  $('#close').onclick=()=>location.hash='r-'+r.id;
  $('#prev').onclick=()=>go(cookIdx-1);
  $('#next').onclick=()=>{if(cookIdx<N-1)go(cookIdx+1);else location.hash='r-'+r.id};
  app.querySelectorAll('.flow .ghost,.prog button').forEach(b=>b.onclick=()=>go(+b.dataset.i));
  app.querySelectorAll('.tm [data-m]').forEach(b=>b.onclick=()=>startTimer(+b.dataset.m,r.titre));
  if(tEnd)drawTimer();
  const f=$('#flow'),c=$('#cur');if(f&&c)f.scrollTop=Math.max(0,c.offsetTop-f.offsetTop-f.clientHeight*.22);
  keepAwake();
}
/* ---------- minuteur ---------- */
// Trouve les durées écrites dans une étape : « 20 min », « 8-12 min », « 20 à 30 minutes », « 1 h 30 », « 2 heures ».
function durations(t){
  const out=[];t=String(t||'');let m;
  const re=/(\d+(?:[.,]\d+)?)\s*(?:(?:à|-|–|ou)\s*\d+(?:[.,]\d+)?\s*)?(min(?:ute)?s?|h(?:eures?)?)\b\s*(\d{1,2})?/gi;
  while((m=re.exec(t))){let v=parseFloat(m[1].replace(',','.'));if(/^h/i.test(m[2]))v=v*60+(m[3]?+m[3]:0);if(v>0&&v<=600&&!out.includes(v))out.push(v)}
  return out.slice(0,3);
}
const fmtMin=m=>m>=60?Math.floor(m/60)+' h'+(m%60?' '+String(Math.round(m%60)).padStart(2,'0'):''):m+' min';
let tEnd=0,tLabel='',tTick=null,tAudio=null,tBeep=null;
function startTimer(min,label){
  try{tAudio=tAudio||new (window.AudioContext||window.webkitAudioContext)();tAudio.resume()}catch(e){}
  stopTimer();tEnd=Date.now()+min*60000;tLabel=label||'';tTick=setInterval(drawTimer,500);drawTimer();
}
function stopTimer(){clearInterval(tTick);clearInterval(tBeep);tTick=tBeep=null;tEnd=0;const b=$('#timer');if(b)b.remove()}
function beep(){try{const o=tAudio.createOscillator(),g=tAudio.createGain();o.frequency.value=880;o.connect(g);g.connect(tAudio.destination);g.gain.setValueAtTime(.4,tAudio.currentTime);g.gain.exponentialRampToValueAtTime(.001,tAudio.currentTime+.6);o.start();o.stop(tAudio.currentTime+.6)}catch(e){}try{navigator.vibrate&&navigator.vibrate(400)}catch(e){}}
function drawTimer(){
  let b=$('#timer');
  if(!b){b=document.createElement('div');b.id='timer';b.innerHTML='<span class="tl"></span><span class="tv"></span><button type="button">Arrêter</button>';b.querySelector('button').onclick=stopTimer}
  // En mode cuisine : au-dessus de la barre de progression, sur toute la largeur. Ailleurs : petit encadré flottant.
  const foot=document.querySelector('.cook .foot');
  if(foot){if(b.parentNode!==foot)foot.prepend(b);b.classList.add('inline')}else{if(b.parentNode!==document.body)document.body.appendChild(b);b.classList.remove('inline')}
  const left=Math.max(0,Math.ceil((tEnd-Date.now())/1000));
  b.querySelector('.tl').textContent='⏱ '+(foot?'Minuteur':tLabel);
  b.querySelector('.tv').textContent=left?(left>=3600?Math.floor(left/3600)+':':'')+String(Math.floor(left%3600/60)).padStart(left>=3600?2:1,'0')+':'+String(left%60).padStart(2,'0'):'C’est prêt !';
  if(!left&&!tBeep){b.classList.add('ring');beep();tBeep=setInterval(beep,1200)}
}
async function keepAwake(){try{if(!wake&&navigator.wakeLock)wake=await navigator.wakeLock.request('screen')}catch(e){}}
function stopWake(){try{wake&&wake.release()}catch(e){}wake=null}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&location.hash.startsWith('#cuisine-')){wake=null;keepAwake()}});
document.addEventListener('keydown',e=>{if(!location.hash.startsWith('#cuisine-'))return;if(e.key==='ArrowRight')$('#next')?.click();if(e.key==='ArrowLeft')$('#prev')?.click()});

/* ---------- ajouter / modifier ---------- */
function renderForm(r){
  editing=r?{...r}:{titre:'',categories:[],ingredients:[],etapes:[],notes:'',source:''};
  refPhoto=null;
  const e=editing;
  app.innerHTML=`<div class="wrap form">
  <div class="bar">${backBtn('cancel','Annuler')}</div>
  <h2>${r?'Modifier la recette':'Nouvelle recette'}</h2>
  ${r?'':`<div class="imp"><button type="button" id="impPhoto">Depuis une photo<small>Livre, fiche, note manuscrite</small></button>
  <button type="button" id="impText">Depuis un texte<small>Copié d’un site ou de vos notes</small></button>
  <button type="button" id="impHand">À la main<small>Remplir les champs</small></button></div>
  <input type="file" id="photoFile" accept="image/*" hidden>
  <div id="impPanel"></div>`}
  <div id="msg"></div>
  <label for="f_titre">Titre</label><input id="f_titre" value="${esc(e.titre)}">
  <div class="row"><div><label for="f_portions">Personnes</label><input id="f_portions" value="${esc(e.portions||'')}"></div>
  <div><label for="f_prep">Préparation</label><input id="f_prep" value="${esc(e.prep||'')}" placeholder="15 min"></div>
  <div><label for="f_cuisson">Cuisson</label><input id="f_cuisson" value="${esc(e.cuisson||'')}" placeholder="30 min"></div></div>
  <label for="f_cats">Catégories <span class="small">(séparées par des virgules)</span></label><input id="f_cats" value="${esc((e.categories||[]).join(', '))}">
  <div class="chips" id="presets">${[...new Set([...PRESETS,...allCats()])].map(c=>`<button type="button" class="chip" data-c="${esc(c)}">${esc(c)}</button>`).join('')}</div>
  <label for="f_ing">Ingrédients <span class="small">(un par ligne ; une ligne finissant par « : » fait un sous-titre)</span></label><textarea id="f_ing" rows="8">${esc((e.ingredients||[]).join('\n'))}</textarea>
  <label>Étapes</label><ol class="esteps" id="f_et"></ol>
  <button type="button" id="addStep">+ Ajouter une étape</button>
  <label for="f_src">Source <span class="small">(lien du site, livre, « Mamie »…)</span></label><input id="f_src" value="${esc(e.source||'')}">
  <label for="f_photo">Photo du plat</label>${cover(e,'cover','style="max-height:200px;margin-bottom:8px"')}<input type="file" id="f_photo" accept="image/*">
  <label for="f_img">Ou lien d’une image <span class="small">(clic droit / appui long sur l’image du site › « Copier l’adresse de l’image »)</span></label><input id="f_img" value="${esc(e.image||'')}" placeholder="https://…">
  <div class="bar"><button type="button" class="pri" id="save">Enregistrer</button><span class="sp"></span>${r?'<button type="button" id="del" class="danger">Supprimer la recette</button>':''}</div></div>`;
  $('#cancel').onclick=()=>history.back();
  setSteps((e.etapes||[]).map((t,i)=>({t,n:(e.etapesNotes||[])[i]||''})));
  $('#addStep').onclick=()=>{setSteps([...getSteps(true),{t:'',n:''}]);const t=[...document.querySelectorAll('#f_et .stx')].pop();t.focus()};
  const cats=$('#f_cats');
  $('#presets').onclick=ev=>{const c=ev.target.closest('.chip')?.dataset.c;if(!c)return;const l=cats.value.split(',').map(s=>s.trim()).filter(Boolean);if(!l.includes(c))l.push(c);cats.value=l.join(', ')};
  $('#save').onclick=save;
  if(r){const d=$('#del');let armed=false;d.onclick=async()=>{if(!armed){armed=true;d.textContent='Confirmer la suppression';return}d.disabled=true;try{await delDoc(r.id);location.hash='accueil'}catch(err){d.disabled=false;say('Suppression impossible : '+errTxt(err))}}}
  else{
    $('#impHand').onclick=()=>$('#f_titre').focus();
    $('#impText').onclick=()=>{$('#impPanel').innerHTML=`<div class="panel"><label for="rawText" style="margin-top:0">Collez le texte de la recette</label><textarea id="rawText" rows="8" placeholder="Copiez la recette depuis le site ou vos notes, et collez-la ici."></textarea><div class="bar"><button type="button" class="pri" id="goText">Ranger dans les cases</button></div></div>`;$('#rawText').focus();$('#goText').onclick=()=>{const t=$('#rawText').value.trim();if(t)fillFromText(t)}};
    $('#impPhoto').onclick=()=>$('#photoFile').click();
    $('#photoFile').onchange=async ev=>{
      const f=ev.target.files[0];if(!f)return;
      refPhoto=await shrink(f,1800);
      $('#impPanel').innerHTML=`<div class="panel"><p style="margin-top:0"><b>Recopiez la recette dans les cases en regardant la photo.</b> La photo sera gardée dans « Nos photos » de la recette, sous le nom « Recette d’origine ». <br><span class="small">Astuce : vous pouvez aussi envoyer la photo à Claude dans le projet ; il vous renvoie un fichier à ouvrir avec Réglages › Importer un fichier.</span></p><img class="ref" alt="Photo de la recette" src="${URL.createObjectURL(refPhoto)}"></div>`;
      $('#f_titre').focus();
    };
  }
}
// Range un texte collé dans les bonnes cases (titre, ingrédients, étapes).
function fillFromText(t){
  const clean=s=>s.replace(/^\s*(?:[-•*·▪●–]|\d+\s*[.)/-]|étape\s*\d+\s*[:.-]?)\s*/i,'').trim();
  const lines=t.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  let mode='head',head=[],ing=[],st=[];
  for(const l of lines){
    const n=norm(l).replace(/[:\s]+$/,'');
    if(/^ingredients?\b/.test(n)&&n.length<40){mode='ing';continue}
    if(/^(preparation|etapes?|instructions?|deroulement|realisation|recette)\b/.test(n)&&n.length<40){mode='st';continue}
    if(mode==='head')head.push(l);else if(mode==='ing')ing.push(/:\s*$/.test(l)?l:clean(l));else st.push(clean(l));
  }
  if(!ing.length&&!st.length){say('Je n’ai pas trouvé les mots « Ingrédients » et « Préparation » dans le texte. Le texte a été mis dans les étapes, à corriger si besoin.');setSteps(lines);return}
  const set=(id,v)=>{if(v&&!$(id).value)$(id).value=v};
  set('#f_titre',head[0]);
  const all=lines.join(' ');
  const pick=re=>(all.match(re)||[])[1];
  set('#f_portions',pick(/(?:pour|personnes?\s*:?)\s*(\d+)\s*(?:pers|personnes?|parts?)?/i));
  set('#f_prep',pick(/pr[ée]paration\s*:?\s*(\d+\s*(?:min|h)[^\s,]*)/i));
  set('#f_cuisson',pick(/cuisson\s*:?\s*(\d+\s*(?:min|h)[^\s,]*)/i));
  if(ing.length)$('#f_ing').value=ing.filter(Boolean).join('\n');
  if(st.length)setSteps(st.filter(Boolean));
  say('C’est rangé. Relisez, corrigez si besoin, puis touchez « Enregistrer ».');
}
function say(t){const m=$('#msg');if(m)m.innerHTML=t?`<div class="msg">${esc(t)}</div>`:''}
function shrink(file,max){return new Promise((res,rej)=>{const im=new Image();im.onload=()=>{const k=Math.min(1,max/Math.max(im.width,im.height));const c=document.createElement('canvas');c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);c.getContext('2d').drawImage(im,0,0,c.width,c.height);URL.revokeObjectURL(im.src);c.toBlob(b=>b?res(b):rej(new Error('image')),'image/jpeg',.82)};im.onerror=()=>rej(new Error('Image illisible'));im.src=URL.createObjectURL(file)})}

async function save(){
  const lines=v=>v.split('\n').map(s=>s.trim()).filter(Boolean);
  const e=editing,b=$('#save');
  const d={titre:$('#f_titre').value.trim(),portions:$('#f_portions').value.trim(),prep:$('#f_prep').value.trim(),cuisson:$('#f_cuisson').value.trim(),
    categories:[...new Set($('#f_cats').value.split(',').map(s=>s.trim()).filter(Boolean))],ingredients:lines($('#f_ing').value),etapes:getSteps().map(x=>x.t),etapesNotes:getSteps().map(x=>x.n),
    source:$('#f_src').value.trim(),photo:e.photo||'',image:okUrl($('#f_img').value.trim())?$('#f_img').value.trim():'',maj:Date.now()};
  if(!d.titre){say('Donnez un titre à la recette.');return}
  b.disabled=true;
  try{
    const f=$('#f_photo').files[0];
    if(f){say('Envoi de la photo…');d.photo=await upload(await shrink(f,1400))}
    const extra=[];
    if(refPhoto){say('Envoi de la photo de la recette…');extra.push({id:await upload(refPhoto),legende:'Recette d’origine',date:Date.now()})}
    if(e.id){await patch(e.id,cur=>({...d,galerie:(cur.galerie||[]).concat(extra)}));location.hash='r-'+e.id}
    else{const id=newId(d.titre);d.cree=Date.now();d.galerie=extra;await putDoc(id,d);location.hash='r-'+id}
  }catch(err){b.disabled=false;say('Pas enregistré : '+errTxt(err))}
}

/* ---------- réglages ---------- */
function renderSettings(){
  const ios=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  const installed=matchMedia('(display-mode: standalone)').matches||navigator.standalone;
  app.innerHTML=`<div class="wrap form set">
  <div class="bar">${backBtn('back','Toutes les recettes')}</div>
  <h2>Réglages</h2><div id="msg"></div>
  <section><h3>Tuiles par ligne sur cet appareil</h3><p>Choisissez combien de recettes s’affichent côte à côte. Chaque appareil garde son propre choix.</p>
  <div class="colset">${[['v','À la verticale'],['h','À l’horizontale']].map(([o,t])=>`<div><p class="small"><b>${t}</b></p><div class="chips cols" data-o="${o}">${[1,2,3,4].map(n=>`<button type="button" class="chip" data-n="${n}" aria-pressed="${n===nCols(o)}">${n}</button>`).join('')}</div></div>`).join('')}</div></section>
  <section><h3>Installer sur cet appareil</h3>
  ${installed?'<p>L’application est déjà installée ici.</p>':installEvt?'<p>Ajoute l’icône « Recettes » sur cet appareil.</p><div class="bar"><button type="button" class="pri" id="inst">Installer l’application</button></div>':ios?'<p>Sur iPad ou iPhone, dans Safari : touchez le bouton <b>Partager</b> (le carré avec une flèche), puis <b>Sur l’écran d’accueil</b>.</p>':'<p>Sur Android, dans Chrome : menu <b>⋮</b>, puis <b>Installer l’application</b> ou <b>Ajouter à l’écran d’accueil</b>.<br>Sur ordinateur, dans Chrome ou Edge : l’icône d’installation à droite de la barre d’adresse.</p>'}</section>
  ${canEdit?`<section><h3>Recettes préparées par Claude</h3><p>Ajoute les recettes que vous avez envoyées à Claude (photos, liens). Celles déjà présentes ne sont pas dupliquées.</p>
  <div class="bar"><button type="button" class="pri" id="claude">Recevoir les nouvelles recettes</button></div></section>`:''}
  <section><h3>Copie de sécurité</h3><p>Télécharge toutes les recettes et les notes dans un fichier à garder (les photos restent en ligne).${canEdit?' Le bouton « Importer » permet de les remettre.':''}</p>
  <div class="bar"><button type="button" id="exp">Télécharger une copie</button>${canEdit?'<button type="button" id="imp">Importer un fichier</button><input type="file" id="impFile" accept=".json,application/json" hidden>':''}</div></section>
  ${C.motDePasse===false?'':`<section><h3>Cet appareil</h3><p>Pour retirer l’accès à cet appareil (par exemple un appareil prêté).</p>
  <div class="bar"><button type="button" class="danger" id="out">Se déconnecter</button></div></section>`}</div>`;
  $('#back').onclick=()=>location.hash='accueil';
  app.querySelectorAll('.cols .chip').forEach(b=>b.onclick=()=>{const g=b.parentNode;localStorage.setItem(g.dataset.o==='h'?'recettes-colonnes-h':'recettes-colonnes',b.dataset.n);g.querySelectorAll('.chip').forEach(x=>x.setAttribute('aria-pressed',x===b))});
  if($('#inst'))$('#inst').onclick=async()=>{installEvt.prompt();await installEvt.userChoice;installEvt=null;renderSettings()};
  // Le bandeau de résultat s'affiche juste sous le bouton qu'on vient de toucher.
  const msgUnder=b=>{const m=$('#msg');b.closest('.bar').after(m);m.innerHTML=''};
  if(canEdit)$('#claude').onclick=async()=>{msgUnder($('#claude'));try{
    const get=f=>fetch(f+'?'+Date.now(),{cache:'no-store'}).then(r=>r.json());
    const [list,imgs]=await Promise.all([get('a-importer.json'),get('images.json').catch(()=>({}))]);
    await importList(list);const added=$('#msg').textContent;
    let n=0;for(const [id,u] of Object.entries(imgs)){const r=byId(id);if(r&&!r.image&&!r.photo&&okUrl(u)){await patch(id,()=>({image:u}));n++}}
    say(added+(n?` ${n} image${n>1?'s':''} ajoutée${n>1?'s':''}.`:''));
  }catch(e){say('Impossible : '+errTxt(e))}};
  $('#exp').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(recipes,null,1)],{type:'application/json'}));a.download='recettes-'+new Date().toISOString().slice(0,10)+'.json';a.click()};
  if(!canEdit){wireOut();return}
  $('#imp').onclick=()=>$('#impFile').click();
  $('#impFile').onchange=async ev=>{const f=ev.target.files[0];ev.target.value='';if(!f)return;msgUnder($('#imp'));try{await importList(JSON.parse(await f.text()))}catch(e){say('Ce fichier n’a pas pu être lu : '+errTxt(e))}};
  wireOut();
}
function wireOut(){
  if($('#out'))$('#out').onclick=async()=>{await sb.auth.signOut().catch(()=>{});localStorage.removeItem(CACHE);localStorage.removeItem(DROITS);location.hash='';location.reload()};
}
async function importList(list){
  if(!Array.isArray(list))throw new Error('fichier inattendu');
  let n=0,u=0,x=0;
  for(const r of list){
    if(!r||!r.titre)continue;
    if(r.id&&gone.has(r.id))continue;
    const cur=r.id&&byId(r.id);
    if(r.supprime){if(cur){say(`Suppression de « ${r.titre} »…`);await delDoc(r.id);x++}else if(r.id){await delDoc(r.id)}continue}
    if(cur){
      // Recette corrigée par Claude après coup : on la met à jour, sauf si la famille l’a modifiée depuis.
      if((r.maj||0)>(cur.maj||0)){say(`Mise à jour de « ${r.titre} »…`);await patch(r.id,d=>({...r,photo:d.photo||'',galerie:d.galerie||[],id:undefined}));u++}
      continue;
    }
    const id=r.id||newId(r.titre);
    // Les photos de la première version ne sont pas reprises (il n’y en avait pas).
    const d={...r,photo:/\.jpg$/.test(r.photo||'')?r.photo:'',galerie:(r.galerie||[]).filter(p=>/\.jpg$/.test(p.id||''))};
    say(`Ajout de « ${r.titre} »…`);await putDoc(id,d);n++;
  }
  const t=[n&&`${n} recette${n>1?'s':''} ajoutée${n>1?'s':''}`,u&&`${u} mise${u>1?'s':''} à jour`,x&&`${x} supprimée${x>1?'s':''}`].filter(Boolean).join(', ');
  say(t?t+'.':'Rien à ajouter : ces recettes sont déjà là.');
}

/* ---------- démarrage ---------- */
async function start(){
  started=true;
  $('#setBtn').hidden=false;$('#addBtn').hidden=!canEdit;
  try{recipes=JSON.parse(localStorage.getItem(CACHE)||'[]')}catch(e){recipes=[]}
  loaded=recipes.length>0;route();
  const before=canEdit;await loadRights().catch(()=>{});
  if(canEdit!==before){$('#addBtn').hidden=!canEdit;route()}
  try{await loadAll();errMsg='';$('#offline').hidden=true}
  catch(e){$('#offline').hidden=false;if(!recipes.length)errMsg='Impossible de charger les recettes : '+errTxt(e)}
  loaded=true;refresh();
  sb.channel('recettes').on('postgres_changes',{event:'*',schema:'public',table:'recettes'},p=>{
    if(p.eventType==='DELETE')recipes=recipes.filter(r=>r.id!==p.old.id);
    else if(p.new.data&&p.new.data.supprime){gone.add(p.new.id);recipes=recipes.filter(r=>r.id!==p.new.id)}
    else{const rec={...p.new.data,id:p.new.id};gone.delete(rec.id);const i=recipes.findIndex(x=>x.id===rec.id);if(i<0)recipes.push(rec);else recipes[i]=rec}
    keepCopy();refresh();
  }).subscribe();
}
// Met l'écran à jour quand la famille change quelque chose, sans déranger ce qu'on est en train de taper.
function refresh(){
  const h=location.hash;
  if(h===''||h==='#accueil'){if(document.activeElement?.id!=='q'){renderList();showPhotos()}}
  else if(h.startsWith('#cuisine-')&&!document.querySelector('.cook'))route();
  else if(h.startsWith('#r-')){const r=byId(h.slice(3));if(!r)return route();renderHero(r);if(!document.querySelector('#steps .sed textarea'))renderSteps(r);const nl=$('#nlist');if(nl&&!nl.contains(document.activeElement)&&JSON.stringify(collectNotes())!==JSON.stringify(noteList(r)))renderNotes(r);if(!document.querySelector('.lb'))renderGal(r)}
}
window.addEventListener('online',async()=>{if(started){try{await loadRights();await loadAll();$('#addBtn').hidden=!canEdit;$('#offline').hidden=true;refresh()}catch(e){}}});
window.addEventListener('offline',()=>{if(started)$('#offline').hidden=false});
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEvt=e;if(location.hash==='#reglages')renderSettings()});
$('#addBtn').onclick=()=>location.hash='ajouter';
$('#setBtn').onclick=()=>location.hash='reglages';
window.addEventListener('hashchange',route);
// Le bandeau rouge se cache quand on descend et revient dès qu'on remonte un peu.
let lastY=scrollY;window.addEventListener('scroll',()=>{const y=scrollY,h=document.querySelector('header');if(!h)return;
  document.documentElement.style.setProperty('--hh',h.offsetHeight+'px');
  // Sur la liste, le champ de recherche revient avec le bandeau.
  if(y<80||y<lastY-4){h.classList.remove('hid');document.body.classList.remove('hdr-hid')}else if(y>lastY+4){h.classList.add('hid');document.body.classList.add('hdr-hid')}if(Math.abs(y-lastY)>4)lastY=y},{passive:true});
// Quand on tourne l'appareil, la liste se refait avec le bon nombre de tuiles.
let lastLand=isLand();window.addEventListener('resize',()=>{if(isLand()!==lastLand){lastLand=isLand();const g=document.querySelector('.grid.cols');if(g)g.style.setProperty('--cols',nCols())}});
// Nouvelle version de l'application : elle s'installe toute seule, puis la page se recharge (sauf pendant une saisie).
if('serviceWorker' in navigator){
  const busy=()=>/^#(ajouter|modifier|cuisine)/.test(location.hash)||tEnd>0||/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName||'');
  let pending=false;
  navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(reg=>{
    const check=()=>reg.update().catch(()=>{});
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')check()});
    setInterval(check,30*60000);
  }).catch(()=>{});
  const had=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(!had)return;if(busy())pending=true;else location.reload()});
  window.addEventListener('hashchange',()=>{if(pending&&!busy())location.reload()});
}

(async()=>{
  if(!sb)return renderNotReady();
  const {data:{session}}=await sb.auth.getSession();
  sb.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT'&&started)renderLogin('Reconnectez-vous avec votre mot de passe.')});
  (session||C.motDePasse===false)?start():renderLogin();
})();
}
