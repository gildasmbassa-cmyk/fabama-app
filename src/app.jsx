const {useState,useEffect,useRef,useCallback}=React;

// ─── SUPABASE CLIENT ──────────────────────────────────────────────────────────
const SUPA_URL='https://qygjxmgfmfnquxvszzqy.supabase.co';
const SUPA_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InF5Z2p4bWdmbWZucXV4dnN6enF5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU2NjIwMjIsImV4cCI6MjEwMTIzODAyMn0.BKg5Ty-SfAeNw5LJDsNeXdeB7B_rWXmRl6l7ksH28Ow';

let _token=null,_refresh=null,_exp=0,_userId=null,_userEmail=null;
// La session survit à un rechargement du même onglet, sans être conservée
// durablement dans localStorage. Le profil sera toujours revalidé par statut_compte().
const SESSION_KEY='fabama_auth_session';
try{
  const saved=JSON.parse(sessionStorage.getItem(SESSION_KEY)||'null');
  if(saved&&typeof saved.access_token==='string'&&typeof saved.refresh_token==='string'&&saved.user?.id){
    _token=saved.access_token;_refresh=saved.refresh_token;_exp=Number(saved.exp)||0;
    _userId=saved.user.id;_userEmail=saved.user.email||null;
  }
}catch(e){}
function sauvegarderSession(){
  try{
    if(!_token||!_refresh||!_userId){sessionStorage.removeItem(SESSION_KEY);return;}
    sessionStorage.setItem(SESSION_KEY,JSON.stringify({
      access_token:_token,refresh_token:_refresh,exp:_exp,
      user:{id:_userId,email:_userEmail}
    }));
  }catch(e){console.warn('Stockage temporaire de session indisponible.');}
}
const MSG_SESSION='Session expirée : déconnectez-vous puis reconnectez-vous.';
// Renouvelle le jeton de connexion (valable ~1 h) avec le refresh_token, une seule fois à la fois.
let _renouv=null;
function renouvelerSession(){
  if(!_refresh)return Promise.resolve(false);
  if(!_renouv)_renouv=fetch(SUPA_URL+'/auth/v1/token?grant_type=refresh_token',{method:'POST',headers:{'Content-Type':'application/json','apikey':SUPA_KEY},body:JSON.stringify({refresh_token:_refresh})})
    .then(r=>r.ok?r.json():null).then(d=>{if(d&&d.access_token){_token=d.access_token;_refresh=d.refresh_token||_refresh;_exp=Date.now()+(d.expires_in||3600)*1000;sauvegarderSession();return true;}return false;})
    .catch(()=>false).finally(()=>{_renouv=null;});
  return _renouv;
}
async function assurerSession(){if(_token&&_refresh&&Date.now()>_exp-120000)await renouvelerSession();}
let ANNEE=2026; // exercice affiché : l'exercice ouvert, ou une année archivée choisie
let EXO=2026;   // exercice ouvert, relu en base (exercice_courant) à la connexion
let ANNEE_VUE=null; // année archivée choisie dans le sélecteur (null = exercice ouvert)
let EXERCICES=[]; // [{annee,cloture,cloture_le}] lus en base (fonction exercices)
const enArchive=()=>ANNEE!==EXO;
const cacheKey=()=>'fabama_cache_'+ANNEE;

async function supaFetch(path,opts={},_rejoue=false){
  if(!_rejoue)await assurerSession();
  const headers={'Content-Type':'application/json','apikey':SUPA_KEY,'Prefer':'return=representation',...(opts.headers||{})};
  if(_token) headers['Authorization']='Bearer '+_token;
  const r=await fetch(SUPA_URL+path,{...opts,headers});
  if(r.status===401&&_token&&!_rejoue){
    if(await renouvelerSession())return supaFetch(path,opts,true);
    throw new Error(MSG_SESSION);
  }
  if(!r.ok){const e=await r.json().catch(()=>({}));throw new Error(/jwt expired/i.test(e.message||'')?MSG_SESSION:(e.message||r.statusText))}
  return r.status===204?null:r.json();
}

const supa={
  from:(t)=>({
    select:(cols='*')=>({
      eq:(c,v)=>({
        order:(col,{ascending:asc=true}={})=>supaFetch(`/rest/v1/${t}?select=${cols}&${c}=eq.${encodeURIComponent(v)}&order=${col}.${asc?'asc':'desc'}`),
        single:()=>supaFetch(`/rest/v1/${t}?select=${cols}&${c}=eq.${encodeURIComponent(v)}`).then(d=>({data:d?.[0]||null})),
        then:(r)=>supaFetch(`/rest/v1/${t}?select=${cols}&${c}=eq.${encodeURIComponent(v)}`).then(d=>({data:d||[]})).then(r),
      }),
      order:(col,{ascending:asc=true}={})=>supaFetch(`/rest/v1/${t}?select=${cols}&order=${col}.${asc?'asc':'desc'}`).then(d=>({data:d||[]})),
      then:(r)=>supaFetch(`/rest/v1/${t}?select=${cols}`).then(d=>({data:d||[]})).then(r),
    }),
    insert:(body)=>({
      select:()=>({single:()=>supaFetch(`/rest/v1/${t}`,{method:'POST',body:JSON.stringify(body)})}),
      then:(r)=>supaFetch(`/rest/v1/${t}`,{method:'POST',body:JSON.stringify(body)}).then(d=>({data:d,error:null})).catch(e=>({data:null,error:e})).then(r),
    }),
    update:(body)=>({
      eq:(c,v)=>supaFetch(`/rest/v1/${t}?${c}=eq.${encodeURIComponent(v)}`,{method:'PATCH',body:JSON.stringify(body)}).then(d=>({data:d,error:null})).catch(e=>({data:null,error:e})),
    }),
    delete:()=>({
      eq:(c,v)=>supaFetch(`/rest/v1/${t}?${c}=eq.${encodeURIComponent(v)}`,{method:'DELETE'}).then(()=>({error:null})).catch(e=>({error:e})),
    }),
  }),
  auth:{
    signInWithPassword:async({email,password})=>{
      const d=await supaFetch('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password}),headers:{'Content-Type':'application/json','apikey':SUPA_KEY}});
      _token=d.access_token;_refresh=d.refresh_token||null;_exp=Date.now()+(d.expires_in||3600)*1000;_userId=d.user?.id;_userEmail=d.user?.email;sauvegarderSession();
      return {data:{user:d.user},error:null};
    },
    signInMemberWithName:async({nom,password})=>{
      const r=await fetch(SUPA_URL+'/functions/v1/fabama-member-login',{method:'POST',headers:{'Content-Type':'application/json','apikey':SUPA_KEY},body:JSON.stringify({nom,password})});
      const d=await r.json().catch(()=>({}));
      if(!r.ok){const ex=new Error(d?.error||'Identifiants incorrects.');ex.status=r.status;throw ex;}
      if(!d.access_token||!d.user)throw new Error('Identifiants incorrects.');
      _token=d.access_token;_refresh=d.refresh_token||null;_exp=Date.now()+(d.expires_in||3600)*1000;_userId=d.user?.id;_userEmail=d.user?.email;sauvegarderSession();
      return {data:{user:d.user},error:null};
    },
    signOut:()=>{_token=null;_refresh=null;_exp=0;_userId=null;_userEmail=null;try{sessionStorage.removeItem(SESSION_KEY)}catch(e){}return Promise.resolve()},
    getUser:async()=>{
      if(!_token)return {data:{user:null},error:null};
      try{
        const user=await supaFetch('/auth/v1/user');
        if(!user?.id){await supa.auth.signOut();return {data:{user:null},error:null};}
        _userId=user.id;_userEmail=user.email||_userEmail;sauvegarderSession();
        return {data:{user},error:null};
      }catch(error){
        if(error?.message===MSG_SESSION){await supa.auth.signOut();return {data:{user:null},error:null};}
        throw error;
      }
    },
  }
};

// ─── CONTACT ET PHOTO DES MEMBRES ─────────────────────────────────────────────
// Photos : stockage Supabase privé « photos-membres », un fichier <id>.jpg par membre.
// Lisibles seulement connecté (bureau : toutes ; membre : la sienne). Jamais en cache hors ligne.
const PHOTO_BUCKET='photos-membres';
async function storageFetch(path,opts={},_rejoue=false){
  if(!_rejoue)await assurerSession();
  const headers={'apikey':SUPA_KEY,...(opts.headers||{})};
  if(_token)headers['Authorization']='Bearer '+_token;
  const r=await fetch(SUPA_URL+'/storage/v1/object/'+path,{...opts,headers});
  if((r.status===401||r.status===403)&&_token&&!_rejoue&&await renouvelerSession())return storageFetch(path,opts,true);
  if(!r.ok){const e=await r.json().catch(()=>({}));const err=new Error(e.message||e.error||r.statusText);err.status=r.status;throw err;}
  return r;
}
const _photos={}; // 'id@photo_maj' -> Promise<url|null>
function chargerPhoto(m){
  if(!m||!m.photo_maj||!_token)return Promise.resolve(null);
  const k=m.id+'@'+m.photo_maj;
  if(!_photos[k])_photos[k]=storageFetch('authenticated/'+PHOTO_BUCKET+'/'+m.id+'.jpg',{cache:'no-store'})
    .then(r=>r.blob()).then(b=>URL.createObjectURL(b)).catch(()=>{delete _photos[k];return null;});
  return _photos[k];
}
// Réduit la photo sur le téléphone : JPEG, 512 px max, ~50 Ko
function compresserPhoto(file){
  return new Promise((res,rej)=>{
    if(!file||!/^image\//.test(file.type||''))return rej(new Error('Choisissez une image (photo).'));
    const url=URL.createObjectURL(file);const img=new Image();
    img.onload=()=>{
      const s=Math.min(1,512/Math.max(img.naturalWidth||1,img.naturalHeight||1));
      const w=Math.max(1,Math.round(img.naturalWidth*s)),h=Math.max(1,Math.round(img.naturalHeight*s));
      const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');
      x.fillStyle='#fff';x.fillRect(0,0,w,h);x.drawImage(img,0,0,w,h);URL.revokeObjectURL(url);
      const essai=(q)=>c.toBlob(b=>{if(!b)return rej(new Error('Image illisible.'));if(b.size>400000&&q>0.5)return essai(q-0.2);res(b);},'image/jpeg',q);
      essai(0.82);
    };
    img.onerror=()=>{URL.revokeObjectURL(url);rej(new Error('Image illisible. Essayez une autre photo.'));};
    img.src=url;
  });
}
// Numéro : on garde chiffres et +, 9 chiffres -> +237… (même règle qu'en base)
const normTel=(v)=>{let t=String(v||'').replace(/[^0-9+]/g,'');if(t.indexOf('00')===0)t='+'+t.slice(2);if(/^[0-9]{9}$/.test(t))t='+237'+t;if(/^237[0-9]{9}$/.test(t))t='+'+t;return t;};
const telValide=(t)=>!t||/^\+?[0-9]{6,15}$/.test(t);
const telCameroun=(t)=>/^\+237[26][0-9]{8}$/.test(t);
const afficheTel=(t)=>{const m=/^\+237([0-9]{3})([0-9]{2})([0-9]{2})([0-9]{2})$/.exec(t||'');return m?`+237 ${m[1]} ${m[2]} ${m[3]} ${m[4]}`:(t||'');};
const AVERT_TEL='Format inhabituel pour un numéro camerounais (+237 6XX XX XX XX). Enregistré tel quel.';

// ─── UTILS ────────────────────────────────────────────────────────────────────
const fmt=(n)=>n!=null?Number(n).toLocaleString('fr-FR'):'—';
const MOIS=['','Janvier','Février','Mars','Avril','Mai','Juin','Juillet','Août','Septembre','Octobre','Novembre','Décembre'];
// Une AG est « tenue » dès que sa date (enregistrée depuis le Communiqué) est passée.
// Même règle côté base : fonction fabama_sync_ag() (trigger + tâche quotidienne).
const todayISO=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;};
const agTenue=(reunions,mois)=>{
  if(!reunions||!reunions.length)return false;
  const r=reunions.find(x=>x.mois===mois);
  return !!(r&&r.date_reunion&&String(r.date_reunion).slice(0,10)<=todayISO());
};
const prochaineAG=(reunions)=>{for(let m=1;m<=12;m++){if(!agTenue(reunions,m))return m;}return 13;};

// ── Calculs à partir des données chargées après connexion (rien de nominatif dans le code) ──
const normNom=(n)=>String(n||'').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/^(MTRE|MME|M\.)\s+/,'').split(/\s+/).slice(0,2).join(' ');
const calcSynthese=(data={})=>{
  const {cotisations=[],tontine=[],reunions=[]}=data;
  const tenues=Array.from({length:12},(_,i)=>i+1).filter(m=>agTenue(reunions,m)).length;
  const par={};
  cotisations.forEach(c=>{
    const k=c.membre_nom||'';if(!k)return;
    const x=par[k]||(par[k]={membre:k,total_cotise:0,epargne:0,tontine:0,emprunts:0,_mois:new Set()});
    x.total_cotise+=c.total||0;x.epargne+=c.epargne||0;x.emprunts+=c.emprunt||0;x._mois.add(c.mois);
  });
  tontine.filter(t=>t.statut==='Reçu').forEach(t=>{
    const x=Object.values(par).find(m=>normNom(m.membre)===normNom(t.beneficiaire_nom));
    if(x)x.tontine+=t.pot||120000;
  });
  return Object.values(par).map(({_mois,...m})=>({...m,reunions:`${_mois.size}/${tenues}`}))
    .sort((a,b)=>a.membre.localeCompare(b.membre));
};
const moisAvecActivite=(data={})=>{
  const {cotisations=[],tontine=[],reunions=[],remboursementsPrets=[]}=data;
  return Array.from({length:12},(_,i)=>i+1).filter(m=>{
    const cs=cotisations.filter(c=>Number(c.mois)===m);
    const r=reunions.find(x=>Number(x.mois)===m);
    const t=tontine.find(x=>Number(x.rang)===m&&x.statut==='Reçu');
    return cs.length>0||remboursementsPrets.some(x=>Number(x.mois)===m&&!x.annule_le)||!!t||!!(r&&(r.date_reunion||Number(r.recettes_diverses)||Number(r.depenses_diverses)));
  });
};
const calcBilans=(data={})=>{
  const {cotisations=[],tontine=[],reunions=[],remboursementsPrets=[]}=data;
  const out=[];
  for(const m of moisAvecActivite(data)){
    const cs=cotisations.filter(c=>Number(c.mois)===m);
    const sum=k=>cs.reduce((s,c)=>s+Number(c[k]||0),0);
    const t=tontine.find(x=>Number(x.rang)===m&&x.statut==='Reçu');
    const r=reunions.find(x=>Number(x.mois)===m);
    const rembs=remboursementsPrets.filter(x=>Number(x.mois)===m&&!x.annule_le);
    const e=sum('total')+rembs.reduce((a,x)=>a+Number(x.capital_rembourse||0)+Number(x.interets||0),0)+Number(r?.recettes_diverses||0);
    const so=sum('emprunt')+sum('aide')+sum('frais_collation')+(t?Number(t.pot||120000):0)+Number(r?.depenses_diverses||0);
    out.push({mois:m,date:r?.date_reunion||'',entrees:e,sorties:so,solde:e-so,beneficiaire:t?.beneficiaire_nom||''});
  }
  return out;
};

// ── Source unique : hôtes = table calendrier_reception, bénéficiaires = table tontine ──
const hoteDe=(data,m)=>((data&&data.calendrier)||[]).find(x=>x.mois===m)?.famille_nom||'';
const lieuDe=(data,m)=>((data&&data.calendrier)||[]).find(x=>x.mois===m)?.lieu||'';
const beneficiaireDe=(data,m)=>((data&&data.tontine)||[]).find(x=>x.rang===m)?.beneficiaire_nom||'';
// Mois écoulés depuis janvier de l'exercice : décembre = 12, janvier suivant = 13… (retards et pénalités continuent après le 31/12).
const moisCourant=()=>{const d=new Date();return (d.getFullYear()-ANNEE)*12+d.getMonth()+1;};
const fmtDateFR=(iso)=>iso?String(iso).slice(0,10).split('-').reverse().join('/'):'';
// Vraie date d'une AG pour la pastille (mois réel, pas le mois du cycle) : AG d'avril tenue le 02/05 -> « Mai 02 ».
const dateJJMM=(d)=>d instanceof Date&&!isNaN(d)?d.toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'}):'—';
const jourAG=(iso)=>{if(!iso)return null;const [y,m,d]=String(iso).slice(0,10).split('-');if(!m||!d)return null;return {m:MOIS_COURT[+m]||'',d,court:d+'/'+m};};
// Bilans affichés = calcul à partir des cotisations + tontine
const bilansAffichage=(data)=>calcBilans(data).map(b=>({mois:b.mois,date_reunion:fmtDateFR(b.date),total_entrees:b.entrees,total_sorties:b.sorties,solde_mois:b.solde,beneficiaire_tontine:b.beneficiaire}));
// ── Échéance des prêts, jour pour jour (règle du SG, 20/12/2026) ──
// Date d'octroi = date de l'AG où le prêt est accordé.
// Prêt pris de janvier à fin août : échéance 2 mois jour pour jour après ; pénalité arrêtée au 30 septembre.
// Prêt pris de septembre à décembre : échéance 1 mois jour pour jour après ; pénalité arrêtée à la cassation (AG de décembre).
let DATES_AG={}; // mois de l'AG -> 'AAAA-MM-JJ', mis à jour à chaque chargement
const majDatesAG=(rows)=>{const o={};(rows||[]).forEach(x=>{if(x&&x.mois&&x.date_reunion)o[x.mois]=String(x.date_reunion).slice(0,10);});DATES_AG=o;};
const ajouterMois=(d,n)=>{const j=d.getDate(),x=new Date(d.getFullYear(),d.getMonth()+n,1);x.setDate(Math.min(j,new Date(x.getFullYear(),x.getMonth()+1,0).getDate()));return x;};
const dateOctroi=(p)=>{const s=DATES_AG[p.mois_emprunt];if(s){const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d);}return new Date(p.annee||ANNEE,(p.mois_emprunt||1)-1,1);};
const priseAvantSeptembre=(p)=>dateOctroi(p)<new Date(p.annee||ANNEE,8,1);
const echeancePret=(p)=>ajouterMois(dateOctroi(p),priseAvantSeptembre(p)?2:1);
// Lendemain de la cassation (date de l'AG de décembre, sinon 31/12) : la pénalité ne court plus au-delà.
const finPenalite=(p)=>{const a=p.annee||ANNEE;if(priseAvantSeptembre(p))return new Date(a,9,1);const s=DATES_AG[12];if(s){const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d+1);}return new Date(a+1,0,1);};
const aujourdhui=()=>{const d=new Date();return new Date(d.getFullYear(),d.getMonth(),d.getDate());};
// Mois de retard entamés : le lendemain de l'échéance = 1, puis +1 à chaque date anniversaire dépassée.
const moisEntames=(ech,ref)=>{let n=0;while(n<600&&ajouterMois(ech,n)<ref)n++;return n;};
// Statut d'un prêt déduit des chiffres : soldé si rien à rembourser, retard si l'échéance est dépassée
const statutPret=(p)=>{
  const reste=(p.capital||0)-(p.montant_rembourse||0),st=String(p.statut||'').toLowerCase();
  if(st.startsWith('annul'))return 'annule';
  if(st.startsWith('sold')||reste<=0)return 'solde';
  return aujourdhui()>echeancePret(p)?'retard':'encours';
};


// ─── COMPOSANTS UTILITAIRES ───────────────────────────────────────────────────
function Loading(){return <div className="loading"><div className="spinner"/><p style={{marginTop:12}}>Chargement…</p></div>}
function Alert({type='info',children}){const ic={info:'info',warn:'alert',danger:'alert',success:'check'}[type]||'info';return <div className={`notice ${type}`}><Icon n={ic} size="sm"/><div>{children}</div></div>}

// ─── UI DE BASE (design v2) ───────────────────────────────────────────────────
const ICONS={
  home:'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  users:'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20 M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7 M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35 M15.5 4.6a3.5 3.5 0 0 1 0 6.8',
  wallet:'M19 8V6a1 1 0 0 0-1-1H5.5A2.5 2.5 0 0 0 3 7.5v10A2.5 2.5 0 0 0 5.5 20H20a1 1 0 0 0 1-1v-3 M3 7.5A2.5 2.5 0 0 0 5.5 10H20a1 1 0 0 1 1 1v2 M21 12h-4a2 2 0 0 0 0 4h4z',
  calendar:'M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z M4 10h16 M8 3v4 M16 3v4',
  more:'M5 12h.01 M12 12h.01 M19 12h.01',
  bell:'M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9 M10.3 21a1.94 1.94 0 0 0 3.4 0',
  cycle:'M20.5 12a8.5 8.5 0 0 1-14.9 5.6L3.5 15.5 M3.5 20v-4.5H8 M3.5 12A8.5 8.5 0 0 1 18.4 6.4l2.1 2.1 M20.5 4v4.5H16',
  loan:'M3 7h18v10H3z M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5 M6.5 10v.01 M17.5 14v.01',
  clipboard:'M9 3h6a1 1 0 0 1 1 1v1.5H8V4a1 1 0 0 1 1-1 M8 4.5H6.5A1.5 1.5 0 0 0 5 6v13.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H16 M8.5 11h7 M8.5 15h4.5',
  chart:'M4 20V11 M10 20V4 M16 20v-7 M21 20H3',
  alert:'M12 9v4 M12 17h.01 M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0',
  house:'M3 10.5 12 3l9 7.5 M5 9.5V20h14V9.5 M10 20v-5h4v5',
  megaphone:'M3 10.5v3a1 1 0 0 0 1 1h2.5l5.5 4v-13l-5.5 4H4a1 1 0 0 0-1 1 M15.5 9a4.5 4.5 0 0 1 0 6 M18.5 6a8.5 8.5 0 0 1 0 12',
  sparkles:'M11 3l1.7 4.3L17 9l-4.3 1.7L11 15l-1.7-4.3L5 9l4.3-1.7z M18.5 14.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z',
  search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14 M20 20l-4-4',
  download:'M12 4v11 M7.5 10.5 12 15l4.5-4.5 M5 20h14',
  phone:'M5.5 4h3l1.8 4.6-2.3 1.4a11 11 0 0 0 6 6l1.4-2.3L20 15.5v3a1.5 1.5 0 0 1-1.6 1.5A15.5 15.5 0 0 1 4 5.6 1.5 1.5 0 0 1 5.5 4',
  check:'M5 12.5 9.5 17 19 7.5',
  clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M12 7.5V12l3 2',
  pin:'M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5',
  chevron:'M9 6l6 6-6 6',
  down:'M6 9l6 6 6-6',
  logout:'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3 M10 16.5 5.5 12 10 7.5 M5.5 12H16',
  edit:'M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17z M13.5 8.5l3 3',
  eye:'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12 M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  eyeoff:'M3 3l18 18 M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2 M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6 M9.9 9.9a3 3 0 0 0 4.2 4.2',
  lock:'M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  shield:'M12 3l7 3v5.5c0 4.4-3 8-7 9.5-4-1.5-7-5.1-7-9.5V6z M9 12l2 2 4-4',
  save:'M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1z M8 4v5h7 M8 20v-6h8v6',
  trash:'M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3',
  up:'M12 19V5 M6.5 10.5 12 5l5.5 5.5',
  dn:'M12 5v14 M6.5 13.5 12 19l5.5-5.5',
  copy:'M9 9h11v11H9z M5 15H4V4h11v1',
  info:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M12 11v5 M12 8h.01',
  x:'M6 6l12 12 M18 6 6 18',
  briefcase:'M4 8h16v11H4z M9 8V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V8 M4 13h16',
  user:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4.5 20.5a7.5 7.5 0 0 1 15 0',
  left:'M19 12H5 M11 6l-6 6 6 6',
  printer:'M7 9V4h10v5 M7 17H5a1 1 0 0 1-1-1v-5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v5a1 1 0 0 1-1 1h-2 M7 14h10v6H7z',
  whatsapp:'M4 20l1.3-3.9A8 8 0 1 1 8 19z M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.4-1.9-1-.8.8a4 4 0 0 1-2.4-2.4l.8-.8-1-1.9z',
};
function Icon({n,size='',className=''}){return <svg className={`ico ico-${n} ${size} ${className}`} viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[n]||''}/></svg>}
const PALETTE=[['#e7f1e8','#1f5a2e'],['#fbf3d9','#765800'],['#eaf1fb','#1d5bbf'],['#f3e9f6','#6b2c91'],['#fdecea','#9a2a1c'],['#e4f3ef','#0f6b5c']];
const initialesNom=(n)=>{const w=String(n||'?').replace(/^(Mtre|Mme|M\.)\s+/i,'').split(/\s+/).filter(Boolean);const p=w.filter(x=>!/^(à|a|de|du|des|la|le|et)$/i.test(x));return (p.length?p:w).slice(0,2).map(x=>x[0]).join('').toUpperCase();};
function Avatar({name,size=40}){let h=0;for(const c of String(name||''))h=(h*31+c.charCodeAt(0))>>>0;const [bg,fg]=PALETTE[h%PALETTE.length];return <div className="avatar" style={{background:bg,color:fg,width:size,height:size,fontSize:Math.round(size*0.34)}}>{initialesNom(name)}</div>}
function PhotoAvatar({m,name,size=40}){
  const [src,setSrc]=useState(null);
  const k=m&&m.photo_maj?m.id+'@'+m.photo_maj:'';
  useEffect(()=>{let actif=true;setSrc(null);if(k)chargerPhoto(m).then(u=>{if(actif)setSrc(u)});return()=>{actif=false};},[k]);
  if(src)return <img className="avatar avatar-photo" src={src} alt="" width={size} height={size} style={{width:size,height:size}}/>;
  return <Avatar name={name||(m&&m.nom)} size={size}/>;
}
function Chip({tone='neutral',icon,children}){return <span className={`chip ${tone}`}>{icon&&<Icon n={icon} size="xs"/>}{children}</span>}
function Stat({label,value,unit,tone,hint,icon,wide}){return <div className={`stat${wide?' wide':''}`}><div className="stat-l">{icon&&<Icon n={icon} size="sm"/>}{label}</div><div className={`stat-v ${tone||''}`}>{value}{unit&&<small>{unit}</small>}</div>{hint&&<div className="stat-h">{hint}</div>}</div>}
function Progress({value,max,tone}){const p=max>0?Math.max(0,Math.min(100,Math.round(value/max*100))):0;return <div className={`progress ${tone||''}`} role="progressbar" aria-valuenow={p} aria-valuemin="0" aria-valuemax="100"><span style={{width:p+'%'}}/></div>}
function Sec({title,action,onAction}){return <div className="sec"><h2>{title}</h2>{action&&<button className="section-link" onClick={onAction}>{action}</button>}</div>}
function Empty({icon='info',title,text}){return <div className="empty"><div className="sq"><Icon n={icon} size="lg"/></div><h3>{title}</h3>{text&&<p>{text}</p>}</div>}
function Amt({v,tone,unit=true}){return <span className={`amt ${tone||''}`}>{fmt(v)}{unit&&<small>F</small>}</span>}
// ══ EXPORTS EXCEL OFFICIELS — début (bloc sans JSX : testable sous Node avec exceljs) ══
// En-tête + logo, totaux lignes/colonnes (formules), bilan de caisse (kola = sortie), signatures du bureau.
const ASSO={nom:'FAMILLE BAFIA DE MAROUA (FABAMA)',devise:"Association familiale d'entraide, d'épargne et de tontine",
  siege:"Siège : Maroua — Région de l'Extrême-Nord — République du Cameroun",ville:'Maroua',annee:2026};
const XC={vert:'FF184D2E',or:'FFC9A227',orClair:'FFF7EDCB',gris:'FFF3F4F6',blanc:'FFFFFFFF',texte:'FF1F2937'};
const XNUM='#,##0;-#,##0;"-"';
// Colonnes des cotisations d'une AG (Secours avant Épargne). Le total de la base = somme de ces colonnes.
const AG_COLS=[['inscription','Inscription'],['secours','Secours'],['epargne','Épargne'],['loto','Loto'],['tontine_versee','Tontine'],
  ['frais_collation','Kola'],['timbres','Timbres'],['remboursement','Rembours.'],['interets','Intérêts']];

const xlCol=i=>{let s='';i+=1;while(i>0){const m=(i-1)%26;s=String.fromCharCode(65+m)+s;i=Math.floor((i-1)/26);}return s;};
const xlFill=c=>({type:'pattern',pattern:'solid',fgColor:{argb:c}});
const xlTrait={style:'thin',color:{argb:'FFA3A3A3'}};
const xlBord={top:xlTrait,left:xlTrait,bottom:xlTrait,right:xlTrait};
const F=(formula,result)=>({formula,result});
const xc=(ws,addr,v,st={})=>{
  const c=ws.getCell(addr);c.value=v;
  c.font={name:'Arial',size:st.size||10,bold:!!st.bold,italic:!!st.italic,color:{argb:st.color||XC.texte}};
  c.alignment={horizontal:st.h||'left',vertical:'middle',wrapText:!!st.wrap};
  if(st.fill)c.fill=xlFill(st.fill);
  if(st.border)c.border=xlBord;
  if(st.num)c.numFmt=XNUM;
  return c;
};
// Cellules fusionnées (colonnes 0-based) : style appliqué à toute la plage pour les bordures et le fond
const xm=(ws,r1,c1,r2,c2,v,st={})=>{
  if(c2>c1||r2>r1)ws.mergeCells(r1,c1+1,r2,c2+1);
  for(let r=r1;r<=r2;r++)for(let k=c1;k<=c2;k++){const c=ws.getCell(xlCol(k)+r);if(st.border)c.border=xlBord;if(st.fill)c.fill=xlFill(st.fill);}
  return xc(ws,xlCol(c1)+r1,v,st);
};

const nombreEnLettres=(n)=>{
  n=Math.round(Math.abs(Number(n)||0));if(n===0)return 'zéro';
  const U=['','un','deux','trois','quatre','cinq','six','sept','huit','neuf','dix','onze','douze','treize','quatorze','quinze','seize','dix-sept','dix-huit','dix-neuf'];
  const D=['','dix','vingt','trente','quarante','cinquante','soixante','soixante','quatre-vingt','quatre-vingt'];
  const de99=x=>{if(x<20)return U[x];const d=Math.floor(x/10),u=x%10;
    if(d===7||d===9)return D[d]+(d===7&&u===1?'-et-':'-')+U[10+u];
    if(u===0)return D[d]+(d===8?'s':'');
    return D[d]+(u===1&&d!==8?'-et-':'-')+U[u];};
  const de999=x=>{const c=Math.floor(x/100),r=x%100;let s='';
    if(c)s=(c>1?U[c]+'-':'')+'cent'+(c>1&&!r?'s':'');
    if(r)s+=(s?'-':'')+de99(r);return s;};
  const p=[],g=Math.floor(n/1e9),m=Math.floor(n/1e6)%1000,k=Math.floor(n/1000)%1000,r=n%1000;
  if(g)p.push(de999(g)+'-milliard'+(g>1?'s':''));
  if(m)p.push(de999(m)+'-million'+(m>1?'s':''));
  if(k)p.push(k===1?'mille':de999(k).replace(/s$/,'')+'-mille');
  if(r)p.push(de999(r));
  return p.join('-');
};
const montantEnLettres=n=>(n<0?'moins ':'')+nombreEnLettres(n)+' francs CFA';
const fmtF=n=>Math.round(Number(n)||0).toLocaleString('fr-FR').replace(/[  ]/g,' ')+' F CFA';
const dateLongue=iso=>{if(!iso)return '';const [y,m,d]=String(iso).slice(0,10).split('-').map(Number);return `${d===1?'1er':d} ${MOIS[m].toLowerCase()} ${y}`;};

const misePage=(ws,titre,paysage)=>{
  ws.pageSetup={paperSize:9,orientation:paysage?'landscape':'portrait',fitToPage:true,fitToWidth:1,fitToHeight:0,horizontalCentered:true,
    margins:{left:0.4,right:0.4,top:0.45,bottom:0.6,header:0.2,footer:0.3}};
  ws.headerFooter={oddFooter:`&L&"Arial,Italique"&8FABAMA — Document officiel&C&"Arial"&8${titre}&R&"Arial"&8Page &P / &N`};
};

// En-tête officiel : logo, raison sociale, siège, filet or, référence, date, titre, sous-titre. Renvoie la 1re ligne libre.
const enTete=(ws,ctx,n,titre,sousTitre,ref)=>{
  const L=n-1;
  [[1,ASSO.nom,{size:15,bold:true,color:XC.vert}],[2,ASSO.devise,{size:9,italic:true}],[3,ASSO.siege,{size:9}],
   [4,`Exercice ${ASSO.annee}`,{size:9,bold:true,color:XC.or}]].forEach(([r,v,st])=>xm(ws,r,0,r,L,v,{...st,h:'center'}));
  ws.getRow(1).height=24;[2,3,4].forEach(r=>{ws.getRow(r).height=15;});
  ws.getRow(5).height=4;for(let k=0;k<=L;k++)ws.getCell(xlCol(k)+5).fill=xlFill(XC.or);
  const mi=Math.max(1,Math.floor(n/2));
  xm(ws,6,0,6,mi-1,ref||'',{size:8,italic:true});
  xm(ws,6,mi,6,L,`${ASSO.ville}, le ${dateLongue(ctx.aujourdhui)}`,{size:8,italic:true,h:'right'});
  ws.getRow(6).height=16;
  xm(ws,7,0,7,L,titre,{size:13,bold:true,color:XC.blanc,fill:XC.vert,h:'center'});ws.getRow(7).height=24;
  let r=8;
  if(sousTitre){xm(ws,8,0,8,L,sousTitre,{size:9,bold:true,fill:XC.orClair,h:'center',wrap:true});ws.getRow(8).height=22;r=9;}
  if(ctx.logoId!=null)(ctx.feuillesLogo=ctx.feuillesLogo||[]).push([ws,n]);
  return r+1;
};
// Logos à gauche et à droite de l'en-tête, en miroir. Posés en fin de construction, sur les largeurs de colonnes définitives.
const LOGO_PX=80,EMU_PX=9525;
const poserLogos=ctx=>(ctx.feuillesLogo||[]).forEach(([ws,n])=>{
  const px=Array.from({length:n},(_,k)=>Math.round((ws.getColumn(k+1).width||10)*7+5));
  const marge=6,total=px.reduce((a,b)=>a+b,0);
  let x=total-marge-LOGO_PX,c=0;while(c<n-1&&x>=px[c]){x-=px[c];c++;}
  const ext={width:LOGO_PX,height:LOGO_PX},haut=2*EMU_PX;
  ws.addImage(ctx.logoId,{tl:{nativeCol:0,nativeColOff:marge*EMU_PX,nativeRow:0,nativeRowOff:haut},ext,editAs:'oneCell'});
  ws.addImage(ctx.logoId,{tl:{nativeCol:c,nativeColOff:Math.max(0,x)*EMU_PX,nativeRow:0,nativeRowOff:haut},ext,editAs:'oneCell'});
});

// 3 blocs de signature symétriques par rapport au centre de la page, d'après les largeurs réelles des colonnes.
// Élargit au besoin (≤ 4) la colonne la plus large et la dernière pour une symétrie exacte.
const _blocs=(w)=>{
  const n=w.length,T=w.reduce((a,b)=>a+b,0),pre=[0];w.forEach(x=>pre.push(pre[pre.length-1]+x));
  let best=null;
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)for(let k=j;k<n;k++)for(let m=k+1;m<n;m++){
    const WL=pre[i+1],WR=T-pre[m],WM=pre[k+1]-pre[j];
    if(Math.min(WL,WR,WM)<0.18*T)continue;
    const c=Math.abs(WL-WR)+2*Math.abs((pre[j]+pre[k+1])/2-T/2)+0.05*(Math.abs(WL-0.3*T)+Math.abs(WR-0.3*T)+Math.abs(WM-0.3*T));
    if(!best||c<best.c)best={c,g:[[0,i],[j,k],[m,n-1]]};
  }
  return best;
};
const blocsSymetriques=(ws,n)=>{
  const w0=Array.from({length:n},(_,k)=>ws.getColumn(k+1).width||10);
  let big=0;for(let k=0;k<n-1;k++)if(w0[k]>w0[big])big=k;
  const paires=[];
  if(n<=8){for(let p=0;p<n;p++)for(let q=p+1;q<n;q++)paires.push([p,q]);}
  else paires.push([big,n-1],[0,n-1],[0,big]);
  let best=null;
  paires.forEach(([p,q])=>{
    for(let a=0;a<=16;a++)for(let b=0;b<=16;b++){
      const w=[...w0];w[p]+=a/4;w[q]+=b/4;
      const r=_blocs(w);if(!r)continue;const c=r.c+0.02*(a+b)/4;
      if(!best||c<best.c)best={c,w,g:r.g};
    }
  });
  if(!best)return [[0,0],[Math.floor(n/2),Math.floor(n/2)],[n-1,n-1]];
  best.w.forEach((x,k)=>{ws.getColumn(k+1).width=x;});
  return best.g;
};
// Bloc « Fait à … » + signatures des trois membres du bureau, colonnes réparties par largeur
const signatures=(ws,ctx,r,n)=>{
  const L=n-1;
  xm(ws,r,0,r,L,`Fait à ${ASSO.ville}, le ${dateLongue(ctx.aujourdhui)}`,{italic:true,h:'right'});r+=2;
  const grp=blocsSymetriques(ws,n);
  [['La Trésorière',ctx.bureau.tresoriere],['Le Secrétaire général',ctx.bureau.sg],['Le Président',ctx.bureau.president]].forEach(([t,nom],i)=>{
    const [c1,c2]=grp[i];
    xm(ws,r,c1,r,c2,t,{bold:true,h:'center'});
    xm(ws,r+1,c1,r+1,c2,'(signature et cachet)',{italic:true,size:8,h:'center',color:'FF6B7280'});
    xm(ws,r+3,c1,r+3,c2,'.'.repeat(45),{size:9,h:'center',color:'FF6B7280'});
    xm(ws,r+4,c1,r+4,c2,nom||'',{size:9,h:'center',wrap:true,bold:true});
  });
  ws.getRow(r+4).height=26;
  return r+5;
};

const ctxBureau=(data)=>{
  const ms=data.membres||[],q=re=>(ms.find(m=>re.test(String(m.role||'')))||{}).nom||'';
  return {president:q(/^pr[ée]sident/i),sg:q(/^secr/i),tresoriere:q(/^tr[ée]sori/i)};
};

// ── Feuille « AG <Mois> » : cotisations + bilan de caisse + observations + signatures ──
const feuilleAG=(wb,ctx,data,m)=>{
  const ws=wb.addWorksheet(`AG ${MOIS[m]}`,{views:[{showGridLines:false}]});
  const n=AG_COLS.length+3,L=n-1,lastC=xlCol(n-2),totC=xlCol(L);
  ws.columns=[{width:5},{width:30},...AG_COLS.map(()=>({width:11.5})),{width:14}];
  const reu=(data.reunions||[]).find(x=>x.mois===m)||{};
  const t=(data.tontine||[]).find(x=>x.rang===m&&x.statut==='Reçu');
  const hote=hoteDe(data,m),benef=beneficiaireDe(data,m);
  const sous=[reu.date_reunion?`Assemblée générale du ${dateLongue(reu.date_reunion)}`:`Assemblée générale de ${MOIS[m].toLowerCase()} ${ASSO.annee}`,
    hote&&`Réception : famille ${hote}`,benef&&`Bénéficiaire de la tontine : ${benef}`].filter(Boolean).join('     •     ');
  let r=enTete(ws,ctx,n,`RÉCAPITULATIF DE L'ASSEMBLÉE GÉNÉRALE — ${MOIS[m].toUpperCase()} ${ASSO.annee}`,sous,
    `Réf. : N° ${String(m).padStart(3,'0')}/FABAMA/SG/${ASSO.annee}`);

  // I. Cotisations
  xm(ws,r,0,r,L,'I. COTISATIONS ET VERSEMENTS DES MEMBRES (montants en FCFA)',{bold:true,color:XC.vert,size:11});r++;
  ['N°','Nom et prénom',...AG_COLS.map(c=>c[1]),'TOTAL VERSÉ'].forEach((h,k)=>
    xc(ws,xlCol(k)+r,h,{bold:true,color:XC.blanc,fill:XC.vert,h:'center',border:true,wrap:true,size:9}));
  ws.getRow(r).height=26;r++;
  const cs=(data.cotisations||[]).filter(c=>c.mois===m).sort((a,b)=>String(a.membre_nom).localeCompare(String(b.membre_nom),'fr'));
  const r1=r;
  cs.forEach((c,i)=>{
    const z=i%2?XC.gris:null;let s=0;
    xc(ws,'A'+r,i+1,{h:'center',border:true,fill:z,size:9});
    xc(ws,'B'+r,c.membre_nom,{border:true,fill:z,size:9});
    AG_COLS.forEach(([k],j)=>{const v=Number(c[k]||0);s+=v;xc(ws,xlCol(j+2)+r,v,{num:true,h:'right',border:true,fill:z,size:9});});
    xc(ws,totC+r,F(`SUM(C${r}:${lastC}${r})`,s),{num:true,bold:true,h:'right',border:true,fill:XC.orClair,size:9});
    r++;
  });
  const r2=Math.max(r1,r-1),rT=r;
  xm(ws,rT,0,rT,1,'TOTAL GÉNÉRAL',{bold:true,fill:XC.or,border:true,h:'center'});
  const sums={};
  AG_COLS.forEach(([k],j)=>{const v=cs.reduce((a,c)=>a+Number(c[k]||0),0),X=xlCol(j+2);sums[k]=v;
    xc(ws,X+rT,F(`SUM(${X}${r1}:${X}${r2})`,v),{num:true,bold:true,fill:XC.or,border:true,h:'right'});});
  const totE=Object.values(sums).reduce((a,b)=>a+b,0);
  xc(ws,totC+rT,F(`SUM(${totC}${r1}:${totC}${r2})`,totE),{num:true,bold:true,fill:XC.or,border:true,h:'right'});
  ws.getRow(rT).height=20;r=rT+1;
  xm(ws,r,0,r,L,F(`IF(${totC}${rT}=SUM(C${rT}:${lastC}${rT}),"✔ Contrôle : total des lignes = total des colonnes","✘ Écart entre le total des lignes et celui des colonnes")`,
    '✔ Contrôle : total des lignes = total des colonnes'),{italic:true,size:8,color:XC.vert,h:'right'});
  r+=2;

  // II. Bilan de caisse : entrées (B / C:D) à gauche, sorties (F:J / K:L) à droite
  ws.getRow(r-1).addPageBreak();
  xm(ws,r,0,r,L,'II. BILAN DE CAISSE DU MOIS (montants en FCFA)',{bold:true,color:XC.vert,size:11});r++;
  const SL=[5,n-3],SA=[n-2,L],sA=xlCol(SA[0]);
  const th=(c1,c2,v)=>xm(ws,r,c1,r,c2,v,{bold:true,color:XC.blanc,fill:XC.vert,h:'center',border:true,size:9});
  th(1,1,'ENTRÉES');th(2,3,'Montant');th(SL[0],SL[1],'SORTIES');th(SA[0],SA[1],'Montant');r++;
  const kolaX=xlCol(2+AG_COLS.findIndex(c=>c[0]==='frais_collation'));
  const entrees=AG_COLS.map(([k,l],j)=>[l,F(`${xlCol(j+2)}${rT}`,sums[k])]);
  const rembs=(data.remboursementsPrets||[]).filter(x=>Number(x.mois)===Number(m)&&!x.annule_le);
  const rembsCapital=rembs.reduce((a,x)=>a+Number(x.capital_rembourse||0),0),rembsInterets=rembs.reduce((a,x)=>a+Number(x.interets||0),0);
  if(rembsCapital>0)entrees.push(['Remboursements de prêts — capital (journal dédié)',rembsCapital]);
  if(rembsInterets>0)entrees.push(['Intérêts sur prêts — journal dédié',rembsInterets]);
  const recDiv=Number(reu.recettes_diverses)||0;
  if(recDiv>0)entrees.push([reu.libelle_recettes||'Recettes diverses',recDiv]);
  const totB=totE+rembsCapital+rembsInterets+recDiv;
  const sorties=[['kola',"Kola (collation de l'AG)",F(`${kolaX}${rT}`,sums.frais_collation)]];
  if(t)sorties.push(['tontine',`Tontine versée — ${t.beneficiaire_nom}`,Number(t.pot||120000)]);
  cs.filter(c=>c.emprunt>0).forEach(c=>sorties.push(['credit',`Crédit accordé — ${c.membre_nom}`,Number(c.emprunt)]));
  cs.filter(c=>c.aide>0).forEach(c=>sorties.push(['aide',`Aide — ${c.membre_nom}`,Number(c.aide)]));
  if(Number(reu.depenses_diverses)>0)sorties.push(['divers',reu.libelle_depenses||'Dépenses diverses',Number(reu.depenses_diverses)]);
  const cat={kola:[],tontine:[],credit:[],aide:[],divers:[]};
  const b1=r,nb=Math.max(entrees.length,sorties.length);
  for(let i=0;i<nb;i++){
    const e=entrees[i],s=sorties[i];
    xc(ws,'B'+r,e?e[0]:'',{border:true,size:9});
    xm(ws,r,2,r,3,e?e[1]:null,{num:true,h:'right',border:true,size:9});
    const fk=s&&s[0]==='kola'?XC.orClair:null;
    xm(ws,r,SL[0],r,SL[1],s?s[1]:'',{border:true,size:9,fill:fk,bold:!!fk});
    xm(ws,r,SA[0],r,SA[1],s?s[2]:null,{num:true,h:'right',border:true,size:9,fill:fk,bold:!!fk});
    if(s)cat[s[0]].push(sA+r);
    r++;
  }
  const b2=r-1,totS=sorties.reduce((a,s)=>a+(typeof s[2]==='object'?s[2].result:s[2]),0);
  xc(ws,'B'+r,'TOTAL ENTRÉES',{bold:true,fill:XC.or,border:true});
  const recRef=recDiv>0?`C${b1+AG_COLS.length}`:null;
  xm(ws,r,2,r,3,F(`SUM(C${b1}:C${b2})`,totB),{num:true,bold:true,fill:XC.or,border:true,h:'right'});
  xm(ws,r,SL[0],r,SL[1],'TOTAL SORTIES',{bold:true,fill:XC.or,border:true});
  xm(ws,r,SA[0],r,SA[1],F(`SUM(${sA}${b1}:${sA}${b2})`,totS),{num:true,bold:true,fill:XC.or,border:true,h:'right'});
  const rTot=r;r+=2;
  const solde=totB-totS;
  xm(ws,r,1,r,SL[1],'SOLDE DU MOIS (Total entrées − Total sorties)',{bold:true,color:XC.blanc,fill:XC.vert,border:true,size:11});
  xm(ws,r,SA[0],r,SA[1],F(`C${rTot}-${sA}${rTot}`,solde),{num:true,bold:true,color:XC.blanc,fill:XC.vert,border:true,h:'right',size:11});
  ws.getRow(r).height=22;const rSolde=r;r++;
  xm(ws,r,1,r,L,`Arrêté le présent bilan à la somme de : ${montantEnLettres(solde)} (${fmtF(solde)}).`,{italic:true,size:9,wrap:true});
  ws.getRow(r).height=26;r+=2;

  // III. Observations
  xm(ws,r,0,r,L,'III. OBSERVATIONS',{bold:true,color:XC.vert,size:11});r++;
  const obs=String(reu.notes||'').trim();
  xm(ws,r,0,r+2,L,obs||'',{size:9,wrap:true,border:true});r+=4;
  r=signatures(ws,ctx,r,n);
  misePage(ws,`Récapitulatif AG — ${MOIS[m]} ${ASSO.annee}`,true);
  return {nom:ws.name,rT,totE:totB,totS,solde,sums,cat,recDiv,recRef,
    ref:k=>`'${ws.name}'!${xlCol(2+AG_COLS.findIndex(c=>c[0]===k))}${rT}`,
    soldeRef:`'${ws.name}'!${sA}${rSolde}`};
};

// ── Feuille « Synthèse annuelle » : une ligne par AG, liée aux feuilles AG par formules ──
const remplirSyntheseAnnuelle=(ws,ctx,infos)=>{
  const SO=[['kola','Kola'],['tontine','Tontine versée'],['credit','Crédits'],['aide','Aides'],['divers','Dépenses diverses']];
  const n=2+AG_COLS.length+2+SO.length+1+2,L=n-1;
  const cE=2,cRD=cE+AG_COLS.length,cTE=cRD+1,cS=cTE+1,cTS=cS+SO.length,cSo=cTS+1,cCu=cSo+1;
  ws.columns=[{width:12},{width:11},...AG_COLS.map(()=>({width:10.5})),{width:10.5},{width:13},...SO.map(()=>({width:10.5})),{width:13},{width:12},{width:13}];
  let r=enTete(ws,ctx,n,`SYNTHÈSE ANNUELLE DES ASSEMBLÉES GÉNÉRALES — EXERCICE ${ASSO.annee}`,
    `${infos.length} assemblée${infos.length>1?'s':''} générale${infos.length>1?'s':''} récapitulée${infos.length>1?'s':''} — montants en FCFA — chaque ligne renvoie à la feuille de l'AG`,
    `Réf. : N° 100/FABAMA/SG/${ASSO.annee}`);
  const g=(c1,c2,v,f)=>xm(ws,r,c1,r,c2,v,{bold:true,color:XC.blanc,fill:f,h:'center',border:true,size:9});
  g(0,1,'',XC.vert);g(cE,cTE,'ENTRÉES',XC.vert);g(cS,cTS,'SORTIES',XC.vert);g(cSo,cCu,'RÉSULTAT',XC.vert);r++;
  ['Mois','Date AG',...AG_COLS.map(c=>c[1]),'Recettes diverses','TOTAL ENTRÉES',...SO.map(s=>s[1]),'TOTAL SORTIES','SOLDE','SOLDE CUMULÉ'].forEach((h,k)=>
    xc(ws,xlCol(k)+r,h,{bold:true,color:XC.blanc,fill:XC.vert,h:'center',border:true,wrap:true,size:9}));
  ws.getRow(r).height=28;r++;
  const r1=r;let cumul=0;
  const tot=Array(n).fill(0);
  infos.forEach((x,i)=>{
    const z=i%2?XC.gris:null,st={num:true,h:'right',border:true,fill:z,size:9};
    xc(ws,'A'+r,MOIS[x.mois],{border:true,fill:z,size:9,bold:true});
    xc(ws,'B'+r,x.date?fmtDateFR(x.date):'',{border:true,fill:z,size:9,h:'center'});
    AG_COLS.forEach(([k],j)=>{xc(ws,xlCol(cE+j)+r,F(x.ref(k),x.sums[k]),st);tot[cE+j]+=x.sums[k];});
    xc(ws,xlCol(cRD)+r,x.recRef?F(`'${x.nom}'!${x.recRef}`,x.recDiv):0,st);tot[cRD]+=x.recDiv||0;
    xc(ws,xlCol(cTE)+r,F(`SUM(${xlCol(cE)}${r}:${xlCol(cTE-1)}${r})`,x.totE),{...st,bold:true,fill:XC.orClair});tot[cTE]+=x.totE;
    SO.forEach(([k],j)=>{
      const refs=x.cat[k],v=x.vals[k];tot[cS+j]+=v;
      xc(ws,xlCol(cS+j)+r,refs.length?F(refs.map(a=>`'${x.nom}'!${a}`).join('+'),v):0,st);
    });
    xc(ws,xlCol(cTS)+r,F(`SUM(${xlCol(cS)}${r}:${xlCol(cTS-1)}${r})`,x.totS),{...st,bold:true,fill:XC.orClair});tot[cTS]+=x.totS;
    xc(ws,xlCol(cSo)+r,F(`${xlCol(cTE)}${r}-${xlCol(cTS)}${r}`,x.solde),{...st,bold:true});tot[cSo]+=x.solde;
    cumul+=x.solde;
    xc(ws,xlCol(cCu)+r,F(i?`${xlCol(cCu)}${r-1}+${xlCol(cSo)}${r}`:`${xlCol(cSo)}${r}`,cumul),{...st,bold:true});
    r++;
  });
  const r2=Math.max(r1,r-1);
  xm(ws,r,0,r,1,'TOTAL ANNUEL',{bold:true,fill:XC.or,border:true,h:'center'});
  for(let k=cE;k<=cSo;k++){const X=xlCol(k);xc(ws,X+r,F(`SUM(${X}${r1}:${X}${r2})`,tot[k]),{num:true,bold:true,fill:XC.or,border:true,h:'right',size:9});}
  xc(ws,xlCol(cCu)+r,F(`${xlCol(cCu)}${r2}`,cumul),{num:true,bold:true,fill:XC.or,border:true,h:'right',size:9});
  ws.getRow(r).height=20;const rT=r;r++;
  const TE=xlCol(cTE),TS=xlCol(cTS),SO_=xlCol(cSo);
  xm(ws,r,0,r,L,F(`IF(AND(${SO_}${rT}=${TE}${rT}-${TS}${rT},${TE}${rT}=SUM(${xlCol(cE)}${rT}:${xlCol(cTE-1)}${rT})),"✔ Contrôle : totaux des lignes et des colonnes concordants","✘ Écart dans les totaux")`,
    '✔ Contrôle : totaux des lignes et des colonnes concordants'),{italic:true,size:8,color:XC.vert,h:'right'});r+=2;
  xm(ws,r,0,r,L,`Solde cumulé de l'exercice : ${montantEnLettres(cumul)} (${fmtF(cumul)}).`,{italic:true,size:9,wrap:true});ws.getRow(r).height=24;r++;
  xm(ws,r,0,r,L,"Entrées = versements des membres + recettes diverses (ex. surplus loto). Sorties = kola + tontine versée au bénéficiaire + crédits accordés + aides + dépenses diverses de l'AG.",{italic:true,size:8,color:'FF6B7280'});r+=2;
  signatures(ws,ctx,r,n);
  misePage(ws,`Synthèse annuelle ${ASSO.annee}`,true);
};

// ── Feuille « Synthèse membres » ──
const feuilleSyntheseMembres=(wb,ctx,data)=>{
  const ws=wb.addWorksheet('Synthèse membres',{views:[{showGridLines:false}]});
  const n=7,L=n-1;
  ws.columns=[{width:5},{width:34},{width:15},{width:14},{width:14},{width:14},{width:12}];
  const liste=[...calcSynthese(data)].sort((a,b)=>String(a.membre).localeCompare(String(b.membre),'fr'));
  let r=enTete(ws,ctx,n,`SYNTHÈSE PAR MEMBRE — EXERCICE ${ASSO.annee}`,`${liste.length} membres — montants en FCFA`,`Réf. : N° 101/FABAMA/SG/${ASSO.annee}`);
  ['N°','Nom et prénom','Total cotisé','dont épargne','Tontine reçue','Emprunts','Présences'].forEach((h,k)=>
    xc(ws,xlCol(k)+r,h,{bold:true,color:XC.blanc,fill:XC.vert,h:'center',border:true,wrap:true,size:9}));
  ws.getRow(r).height=24;r++;
  const r1=r,keys=['total_cotise','epargne','tontine','emprunts'],tot=[0,0,0,0];
  liste.forEach((m,i)=>{
    const z=i%2?XC.gris:null;
    xc(ws,'A'+r,i+1,{h:'center',border:true,fill:z,size:9});
    xc(ws,'B'+r,m.membre,{border:true,fill:z,size:9});
    keys.forEach((k,j)=>{tot[j]+=m[k]||0;xc(ws,xlCol(2+j)+r,m[k]||0,{num:true,h:'right',border:true,fill:z,size:9,bold:j===0});});
    xc(ws,'G'+r,m.reunions,{h:'center',border:true,fill:z,size:9});
    r++;
  });
  const r2=Math.max(r1,r-1);
  xm(ws,r,0,r,1,'TOTAL',{bold:true,fill:XC.or,border:true,h:'center'});
  keys.forEach((k,j)=>{const X=xlCol(2+j);xc(ws,X+r,F(`SUM(${X}${r1}:${X}${r2})`,tot[j]),{num:true,bold:true,fill:XC.or,border:true,h:'right'});});
  xc(ws,'G'+r,'',{fill:XC.or,border:true});r+=2;
  xm(ws,r,0,r,L,"Total cotisé = somme de tous les versements de l'année (inscription, secours, épargne, loto, tontine, kola, timbres, remboursements, intérêts).",{italic:true,size:8,wrap:true,color:'FF6B7280'});
  ws.getRow(r).height=22;r+=2;
  signatures(ws,ctx,r,n);
  misePage(ws,`Synthèse par membre ${ASSO.annee}`,false);
};

// ── Feuille « Membres » ──
const feuilleMembres=(wb,ctx,liste)=>{
  const ws=wb.addWorksheet('Membres',{views:[{showGridLines:false}]});
  const n=5,L=n-1;
  ws.columns=[{width:6},{width:36},{width:20},{width:22},{width:14}];
  let r=enTete(ws,ctx,n,`LISTE DES MEMBRES — EXERCICE ${ASSO.annee}`,null,`Réf. : N° 102/FABAMA/SG/${ASSO.annee}`);
  ['N°','Nom et prénom','Téléphone','Rôle','Statut'].forEach((h,k)=>xc(ws,xlCol(k)+r,h,{bold:true,color:XC.blanc,fill:XC.vert,h:'center',border:true,size:9}));
  ws.getRow(r).height=20;r++;
  const r1=r;
  liste.forEach((m,i)=>{
    const z=i%2?XC.gris:null;
    [i+1,m.nom,m.telephone||'',m.role||'Membre',m.statut||''].forEach((v,k)=>xc(ws,xlCol(k)+r,v,{border:true,fill:z,size:9,h:k===0||k===4?'center':'left'}));
    r++;
  });
  xm(ws,r,0,r,2,'EFFECTIF TOTAL',{bold:true,fill:XC.or,border:true,h:'center'});
  xm(ws,r,3,r,L,F(`COUNTA(B${r1}:B${Math.max(r1,r-1)})&" membres"`,`${liste.length} membres`),{bold:true,fill:XC.or,border:true,h:'center'});
  r+=2;
  signatures(ws,ctx,r,n);
  misePage(ws,`Liste des membres ${ASSO.annee}`,false);
};

// Infos d'une AG pour la synthèse (mêmes règles que calcBilans)
const infoAG=(x,data,m)=>{
  const reu=(data.reunions||[]).find(z=>z.mois===m)||{};
  const cs=(data.cotisations||[]).filter(c=>c.mois===m),sum=k=>cs.reduce((a,c)=>a+Number(c[k]||0),0);
  const t=(data.tontine||[]).find(z=>z.rang===m&&z.statut==='Reçu');
  return {...x,mois:m,date:reu.date_reunion||'',vals:{kola:sum('frais_collation'),tontine:t?Number(t.pot||120000):0,credit:sum('emprunt'),aide:sum('aide'),divers:Number(reu.depenses_diverses)||0}};
};

// Construit le classeur. type : 'membres' | 'ag' | 'synthese'. Pur (sans DOM) → testable sous Node.
const construireClasseur=(ExcelJS,logoB64,type,data,opts={})=>{
  const wb=new ExcelJS.Workbook();
  wb.creator='FABAMA — Secrétariat général';wb.company=ASSO.nom;wb.created=new Date();
  const ctx={aujourdhui:opts.aujourdhui||todayISO(),bureau:ctxBureau(data),logoId:null};
  if(logoB64)ctx.logoId=wb.addImage({base64:logoB64,extension:'png'});
  if(type==='membres'){
    feuilleMembres(wb,ctx,opts.liste||data.membres||[]);poserLogos(ctx);
    return {wb,nom:`FABAMA_Membres_${ASSO.annee}.xlsx`};
  }
  if(type==='ag'){
    const x=feuilleAG(wb,ctx,data,opts.mois);poserLogos(ctx);
    wb.title=`Récapitulatif AG ${MOIS[opts.mois]} ${ASSO.annee}`;
    return {wb,nom:`FABAMA_AG_${MOIS[opts.mois].normalize('NFD').replace(/[\u0300-\u036f]/g,'')}_${ASSO.annee}.xlsx`,info:x};
  }
  const ws=wb.addWorksheet('Synthèse annuelle',{views:[{showGridLines:false}]});
  feuilleSyntheseMembres(wb,ctx,data);
  const mois=moisAvecActivite(data);
  const infos=mois.map(m=>infoAG(feuilleAG(wb,ctx,data,m),data,m));
  remplirSyntheseAnnuelle(ws,ctx,infos);poserLogos(ctx);
  wb.title=`Synthèse FABAMA ${ASSO.annee}`;
  return {wb,nom:`FABAMA_Synthese_${ASSO.annee}.xlsx`,infos};
};

// ── Côté navigateur : chargement à la demande d'ExcelJS + logo, puis téléchargement ──
let _exceljsP=null;
const chargerExcelJS=()=>{
  if(window.ExcelJS)return Promise.resolve(window.ExcelJS);
  if(!_exceljsP)_exceljsP=new Promise((ok,ko)=>{
    const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    s.onload=()=>window.ExcelJS?ok(window.ExcelJS):ko(new Error('module Excel indisponible'));
    s.onerror=()=>{_exceljsP=null;ko(new Error('impossible de charger le module Excel (vérifie la connexion)'));};
    document.head.appendChild(s);
  });
  return _exceljsP;
};
const chargerLogoB64=()=>fetch('/assets/logo-officiel.png').then(r=>r.ok?r.arrayBuffer():null).then(b=>{
  if(!b)return null;const u=new Uint8Array(b);let s='';
  for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));
  return btoa(s);
}).catch(()=>null);
const exporterExcel=async(type,data,opts={})=>{
  const [ExcelJS,logo]=await Promise.all([chargerExcelJS(),chargerLogoB64()]);
  const {wb,nom}=construireClasseur(ExcelJS,logo,type,data,opts);
  const buf=await wb.xlsx.writeBuffer();
  const url=URL.createObjectURL(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  const a=document.createElement('a');a.href=url;a.download=nom;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
};
// ══ EXPORTS EXCEL OFFICIELS — fin ══
// Bouton d'export : état « en cours » + message d'erreur lisible
function useExportExcel(){
  const [enCours,setEnCours]=useState(false);
  const lancer=async(type,data,opts)=>{
    if(enCours)return;setEnCours(true);
    try{await exporterExcel(type,data,opts);}
    catch(e){console.error(e);window.alert('Export Excel impossible : '+(e&&e.message||e));}
    finally{setEnCours(false);}
  };
  return [enCours,lancer];
}
const sansAccent=(s)=>String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
const MOIS_COURT=['','Janv','Févr','Mars','Avr','Mai','Juin','Juil','Août','Sept','Oct','Nov','Déc'];

// ─── CONNEXION ────────────────────────────────────────────────────────────────
// Deux espaces : Membres (identifiant FBMxxx) et Bureau (rôle + mot de passe).
// Le choix du rôle n'est qu'une commodité : après connexion, la base (fonction statut_compte)
// confirme le compte, son rôle réel et son statut. Toute incohérence = déconnexion immédiate.
const BUREAU_ROLES=[
  {role:'Président',email:'president.fabama@gmail.com'},
  {role:'Trésorière',email:'tresoriere.fabama@gmail.com'},
  {role:'Secrétaire général',email:'sg.fabama@gmail.com'},
];
const MSG_IDENTIFIANTS='Identifiants incorrects. Vérifiez vos informations puis réessayez.';
const MSG_INACTIF="Votre compte membre n'est pas actuellement actif. Veuillez contacter le Bureau.";
const normCode=(v)=>{const s=String(v||'').toUpperCase().replace(/[^A-Z0-9]/g,'');const m=s.match(/^FBM0*(\d{1,3})$/);return m?'FBM'+m[1].padStart(3,'0'):s;};
const statutCompte=()=>supaFetch('/rest/v1/rpc/statut_compte',{method:'POST',body:'{}'});
// Exercice en cours = dernière année de la table annees (fonction exercice_courant).
const chargerExercice=async()=>{
  try{const a=Number(await supaFetch('/rest/v1/rpc/exercice_courant',{method:'POST',body:'{}'}));if(a>2000&&a<2100)EXO=a;}catch(e){}
  try{const l=await supaFetch('/rest/v1/rpc/exercices',{method:'POST',body:'{}'});EXERCICES=Array.isArray(l)?l:[];}catch(e){EXERCICES=[];}
  ANNEE=(ANNEE_VUE&&ANNEE_VUE!==EXO&&EXERCICES.some(x=>x.annee===ANNEE_VUE))?ANNEE_VUE:EXO;ASSO.annee=ANNEE;
};
// Sélecteur d'année : l'exercice ouvert + les exercices archivés (consultation seulement)
function ChoixAnnee({onChange}){
  if(EXERCICES.length<2)return null;
  return <select className="choix-annee" aria-label="Exercice affiché" value={ANNEE} onChange={e=>{const a=Number(e.target.value);ANNEE_VUE=a===EXO?null:a;onChange&&onChange();}}>
    {EXERCICES.map(x=><option key={x.annee} value={x.annee}>{x.annee}{x.cloture?' · archive':' · en cours'}</option>)}
  </select>;
}
function BandeauArchive({onRetour}){
  if(!enArchive())return null;
  return <div className="offline-banner archive-banner" role="status">Archive {ANNEE} · consultation seulement · <button style={{background:'none',border:'none',color:'inherit',textDecoration:'underline',padding:0,font:'inherit',cursor:'pointer'}} onClick={()=>{ANNEE_VUE=null;onRetour&&onRetour();}}>Revenir à {EXO}</button></div>;
}

function Login({onLogin,message}){
  const [espace,setEspace]=useState(null);   // choix sur l'écran d'accueil
  const [etape,setEtape]=useState('choix');  // 'choix' | 'membre' | 'bureau' | 'nouveau' (1re connexion)
  const [nom,setNom]=useState('');
  const [noms,setNoms]=useState(null);
  const [profilTmp,setProfilTmp]=useState(null);
  const [n1,setN1]=useState(''),[n2,setN2]=useState('');
  const [role,setRole]=useState('');
  const [pass,setPass]=useState('');
  const [showPass,setShowPass]=useState(false);
  const [err,setErr]=useState(message||'');
  const [loading,setLoading]=useState(false);
  const [ok,setOk]=useState(false);
  const firstRef=useRef(null);
  useEffect(()=>{setErr(message||'')},[message]);
  useEffect(()=>{if(etape!=='choix'&&firstRef.current)firstRef.current.focus()},[etape,noms]);
  const chargerNoms=()=>{setNoms(null);supaFetch('/rest/v1/membres?select=nom&order=nom.asc')
    .then(d=>setNoms(Array.isArray(d)?d:[])).catch(()=>{setNoms([]);setErr('Liste des membres indisponible. Vérifiez votre accès internet puis réessayez.');});};
  useEffect(()=>{if(etape==='membre'&&!noms)chargerNoms();},[etape]);

  const ouvrir=()=>{if(!espace)return;setErr('');setPass('');setShowPass(false);setEtape(espace);};
  const retour=()=>{setErr('');setPass('');setEtape('choix');};
  const echec=async(msg)=>{await supa.auth.signOut();setErr(msg);setLoading(false);};

  const submit=async(e)=>{
    e&&e.preventDefault();
    if(loading)return;
    setErr('');
    let email;
    if(etape==='membre'){
      if(!String(nom||'').trim()||!pass){setErr(MSG_IDENTIFIANTS);return;}
    }else{
      const r=BUREAU_ROLES.find(x=>x.role===role);
      if(!r||!pass){setErr(r?MSG_IDENTIFIANTS:'Sélectionnez votre rôle.');return;}
      email=r.email;
    }
    setLoading(true);
    try{
      if(etape==='membre')await supa.auth.signInMemberWithName({nom,password:pass});
      else await supa.auth.signInWithPassword({email,password:pass});
    }
    catch(ex){
      const reseau=ex instanceof TypeError||/fetch|network/i.test(ex.message||'');
      return echec(reseau?'Connexion impossible. Vérifiez votre accès internet puis réessayez.':(ex?.status===429?(ex.message||'Trop de tentatives. Réessayez dans 15 minutes.'):MSG_IDENTIFIANTS));
    }
    let p=null;try{p=await statutCompte();}catch(ex){}
    if(etape==='membre'){
      if(!p||p.type!=='membre')return echec(MSG_IDENTIFIANTS);
      if(p.statut!=='actif')return echec(MSG_INACTIF);
      if(p.mdp_provisoire){setProfilTmp(p);setPass('');setShowPass(false);setLoading(false);setEtape('nouveau');return;}
    }else{
      if(!p||p.type!=='bureau'||p.role!==role)return echec(MSG_IDENTIFIANTS);
    }
    setOk(true);
    setTimeout(()=>onLogin(p),380);
  };

  // 1re connexion : le mot de passe remis par le SG doit être remplacé avant d'entrer
  const changerMdp=async(e)=>{
    e&&e.preventDefault();if(loading)return;setErr('');
    if(n1.length<8)return setErr('Le nouveau mot de passe doit contenir au moins 8 caractères.');
    if(n1!==n2)return setErr('Les deux mots de passe ne correspondent pas.');
    setLoading(true);
    try{
      await supaFetch('/auth/v1/user',{method:'PUT',body:JSON.stringify({password:n1})});
      await supaFetch('/rest/v1/rpc/confirmer_nouveau_mdp',{method:'POST',body:'{}'});
    }catch(ex){setLoading(false);return setErr(/same|different/i.test(ex.message||'')?'Choisissez un mot de passe différent de celui remis par le Bureau.':'Enregistrement impossible. Vérifiez votre accès internet puis réessayez.');}
    setOk(true);setTimeout(()=>onLogin({...profilTmp,mdp_provisoire:false}),380);
  };
  const annulerNouveau=()=>{supa.auth.signOut();setN1('');setN2('');setProfilTmp(null);setErr('');setEtape('membre');};

  const carte=(id,icon,titre,texte)=>(
    <button type="button" id={'lg-c-'+id} role="radio" aria-checked={espace===id} tabIndex={espace&&espace!==id?-1:0} className={`lg-choice${espace===id?' on':''}`}
      onClick={()=>setEspace(id)} onDoubleClick={()=>{setEspace(id);setErr('');setEtape(id);}}>
      <span className="lg-choice-ico"><Icon n={icon}/></span>
      <span className="lg-choice-txt"><b>{titre}</b><small>{texte}</small></span>
      <span className="lg-choice-radio" aria-hidden="true"/>
    </button>
  );
  const champMdp=(
    <div className="lg-field">
      <label htmlFor="lg-pass">Mot de passe</label>
      <div className="lg-input">
        <Icon n="lock" size="sm"/>
        <input id="lg-pass" type={showPass?'text':'password'} value={pass} onChange={e=>setPass(e.target.value)}
          placeholder="Votre mot de passe" autoComplete="current-password"/>
        <button type="button" className="lg-eye" onClick={()=>setShowPass(!showPass)}
          aria-label={showPass?'Masquer le mot de passe':'Afficher le mot de passe'} aria-pressed={showPass}><Icon n={showPass?'eyeoff':'eye'} size="sm"/></button>
      </div>
    </div>
  );

  return(
    <div className={`lg-screen${ok?' lg-out':''}`}>
      <header className="lg-brand">
        <div className="lg-logo"><img src="/assets/logo.webp" alt="Emblème officiel FABAMA"/></div>
        <h1>FABAMA</h1>
        <p className="lg-sub">Famille Bafia de Maroua</p>
        <p className="lg-plat">Plateforme de Gestion des Membres et des Cotisations</p>
      </header>

      <main className="lg-card" aria-live="polite">
        {etape==='choix'&&(
          <>
            <h2 className="lg-title">Comment souhaitez-vous vous connecter ?</h2>
            <div className="lg-choices" role="radiogroup" aria-label="Espace de connexion"
              onKeyDown={e=>{if(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const n=espace==='membre'?'bureau':'membre';setEspace(n);const b=document.getElementById('lg-c-'+n);b&&b.focus();}}}>
              {carte('membre','users','Membres','Espace personnel (membres actifs)')}
              {carte('bureau','briefcase','Bureau','Espace de gestion (Président, Trésorier, Secrétaire général, ...)')}
            </div>
            <button type="button" className="lg-btn" disabled={!espace} onClick={ouvrir}>Continuer <span aria-hidden="true">→</span></button>
            {err&&<div className="lg-error" role="alert"><Icon n="alert" size="sm"/><span>{err}</span></div>}
          </>
        )}

        {etape==='nouveau'&&(
          <form onSubmit={changerMdp} noValidate>
            <button type="button" className="lg-back" onClick={annulerNouveau}><Icon n="left" size="sm"/>Retour</button>
            <div className="lg-head">
              <span className="lg-head-ico"><Icon n="lock"/></span>
              <h2>Choisissez votre mot de passe</h2>
              <p>Bienvenue {profilTmp?.nom}. Pour votre sécurité, remplacez le mot de passe remis par le Bureau.</p>
            </div>
            <div className="lg-field">
              <label htmlFor="lg-n1">Nouveau mot de passe</label>
              <div className="lg-input"><Icon n="lock" size="sm"/>
                <input id="lg-n1" ref={firstRef} type={showPass?'text':'password'} value={n1} onChange={e=>setN1(e.target.value)} placeholder="8 caractères minimum" autoComplete="new-password"/>
                <button type="button" className="lg-eye" onClick={()=>setShowPass(!showPass)} aria-label={showPass?'Masquer le mot de passe':'Afficher le mot de passe'} aria-pressed={showPass}><Icon n={showPass?'eyeoff':'eye'} size="sm"/></button>
              </div>
            </div>
            <div className="lg-field">
              <label htmlFor="lg-n2">Confirmer le mot de passe</label>
              <div className="lg-input"><Icon n="lock" size="sm"/>
                <input id="lg-n2" type={showPass?'text':'password'} value={n2} onChange={e=>setN2(e.target.value)} placeholder="Retapez le mot de passe" autoComplete="new-password"/>
              </div>
            </div>
            <button type="submit" className="lg-btn" disabled={loading}>
              {loading?<><span className="lg-spin" aria-hidden="true"/>Enregistrement…</>:<>Enregistrer et continuer <span aria-hidden="true">→</span></>}
            </button>
            {err&&<div className="lg-error" role="alert"><Icon n="alert" size="sm"/><span>{err}</span></div>}
          </form>
        )}

        {(etape==='membre'||etape==='bureau')&&(
          <form onSubmit={submit} noValidate>
            <button type="button" className="lg-back" onClick={retour}><Icon n="left" size="sm"/>Retour</button>
            <div className="lg-head">
              <span className="lg-head-ico"><Icon n={etape==='membre'?'users':'briefcase'}/></span>
              <h2>{etape==='membre'?'Connexion — Membres':'Connexion — Bureau'}</h2>
              <p>{etape==='membre'?'Accédez à votre espace personnel':'Sélectionnez votre rôle puis saisissez votre mot de passe'}</p>
            </div>
            {etape==='membre'?(
              <div className="lg-field">
                <label htmlFor="lg-code">Nom du membre</label>
                <div className="lg-input">
                  <Icon n="user" size="sm"/>
                  <select id="lg-code" ref={firstRef} value={nom} onChange={e=>setNom(e.target.value)} disabled={!noms} autoComplete="username">
                    <option value="">{noms?'Sélectionnez votre nom':'Chargement de la liste…'}</option>
                    {(noms||[]).map((m,i)=><option key={m.nom+'-'+i} value={m.nom}>{m.nom}</option>)}
                  </select>
                </div>
                {noms&&noms.length===0&&<button type="button" className="lg-back" style={{margin:'6px 0 0'}} onClick={()=>{setErr('');chargerNoms();}}>Recharger la liste</button>}
              </div>
            ):(
              <div className="lg-field">
                <label htmlFor="lg-role">Rôle</label>
                <div className="lg-input">
                  <Icon n="briefcase" size="sm"/>
                  <select id="lg-role" ref={firstRef} value={role} onChange={e=>setRole(e.target.value)}>
                    <option value="">Sélectionnez votre rôle</option>
                    {BUREAU_ROLES.map(r=><option key={r.role} value={r.role}>{r.role}</option>)}
                  </select>
                </div>
              </div>
            )}
            {champMdp}
            <button type="submit" className="lg-btn" disabled={loading}>
              {loading?<><span className="lg-spin" aria-hidden="true"/>Connexion…</>:<>Se connecter <span aria-hidden="true">→</span></>}
            </button>
            {err&&<div className="lg-error" role="alert"><Icon n="alert" size="sm"/><span>{err}</span></div>}
            {etape==='membre'&&<p className="lg-help">Mot de passe oublié ? Contactez le Secrétaire général.</p>}
          </form>
        )}
      </main>

      <footer className="lg-foot">
        <div className="lg-sign">
          <span><Icon n="eye" size="xs"/>Transparence</span><i aria-hidden="true">·</i>
          <span><Icon n="chart" size="xs"/>Suivi</span><i aria-hidden="true">·</i>
          <span><Icon n="users" size="xs"/>Solidarité</span>
        </div>
        <p>© {ANNEE} FABAMA — Famille Bafia de Maroua</p>
      </footer>
    </div>
  );
}

// ─── TABLEAU DE BORD ──────────────────────────────────────────────────────────
function TabDashboard({data,setActiveTab}){
  const {reunions=[],membres=[],prets=[]}=data;
  const [moisGraphe,setMoisGraphe]=useState(null);

  // ── Calculs réels ──
  const liste=bilansAffichage(data);
  const totalEntrees=liste.reduce((s,r)=>s+(r.total_entrees||0),0);
  const totalSorties=liste.reduce((s,r)=>s+(r.total_sorties||0),0);
  const solde=totalEntrees-totalSorties;
  const reunionsTenues=Array.from({length:12},(_,i)=>i+1).filter(m=>agTenue(reunions,m)).length;
  const membresActifs=membres.filter(m=>m.statut==='actif').length||membres.length;
  const reports=data.reports||[];
  const impayes=reports.reduce((s,r)=>s+(r.reste_a_payer||0),0); // reports impayés (table reports_impayes)
  const impayesNoms=[...new Set(reports.filter(r=>(r.reste_a_payer||0)>0).map(r=>r.membre_nom))].join(' · ');
  const retards=prets.map(detailPret).filter(p=>p.statut==='retard');
  const pretsEnRetard=retards.length;
  const retardCapital=retards.reduce((s,p)=>s+p.solde,0),retardPenalites=retards.reduce((s,p)=>s+p.penalite,0);
  const dernierRang=[...(data.tontine||[])].filter(t=>t.statut==='Reçu').sort((a,b)=>b.rang-a.rang)[0];
  const prochainRang=[...(data.tontine||[])].filter(t=>t.statut!=='Reçu').sort((a,b)=>a.rang-b.rang)[0];
  const rangAffiche=prochainRang||dernierRang;

  // ── Prochaine réunion (mois suivant le dernier tenu) ──
  const prochainMois=reunions.length?prochaineAG(reunions):0;
  const prochainNom=MOIS[prochainMois]||'—';

  // ── Graphique données réelles ──
  const maxE=Math.max(...liste.map(r=>r.total_entrees||0),1);
  const maxS=Math.max(...liste.map(r=>r.total_sorties||0),1);
  const maxVal=Math.max(maxE,maxS);

  // ── Date ──
  const today=new Date();
  const dateStr=today.toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'});

  return(
    <div className="tab-content">

      {/* Salutation */}
      <div className="dash-greeting">
        <h2>Bonjour 👋</h2>
        <p>Voici la situation financière de FABAMA</p>
        <div className="dash-date">{dateStr}</div>
      </div>

      {/* Hero Solde */}
      <div className="hero-card">
        <div className="hero-label">Solde disponible</div>
        <div className="hero-amount">{fmt(solde)}</div>
        <div className="hero-sub">FCFA · Tontine FABAMA {ANNEE}</div>
        <div className="hero-row">
          <div className="hero-item">
            <div className="hero-item-label">↑ Entrées</div>
            <div className="hero-item-val green">{fmt(totalEntrees)}</div>
          </div>
          <div className="hero-item">
            <div className="hero-item-label">↓ Sorties</div>
            <div className="hero-item-val red">{fmt(totalSorties)}</div>
          </div>
          <div className="hero-item">
            <div className="hero-item-label">Réunions</div>
            <div className="hero-item-val">{reunionsTenues}/12</div>
          </div>
        </div>
        <button className="hero-cta" onClick={()=>setActiveTab('reunions')}>Voir le détail des AG →</button>
      </div>

      {/* KPI */}
      <div className="kpi-grid">
        <button className="kpi-card" onClick={()=>setActiveTab('membres')}>
          <span className="kpi-ico brand"><Icon n="users"/></span>
          <div className="kpi-val green">{membresActifs}</div>
          <div className="kpi-desc">Membres actifs</div>
        </button>
        <button className="kpi-card" onClick={()=>setActiveTab('tontine')}>
          <span className="kpi-ico brand"><Icon n="cycle"/></span>
          <div className="kpi-val green">{(data.tontine||[]).filter(t=>t.statut==='Reçu').length}<span style={{fontSize:14,color:'var(--ink3)',fontWeight:700}}> / {(data.tontine||[]).length||12}</span></div>
          <div className="kpi-desc">Rangs de tontine versés</div>
        </button>
        <button className="kpi-card" onClick={()=>setActiveTab('prets')}>
          <span className="kpi-ico danger"><Icon n="alert"/></span>
          <div className="kpi-val red">{pretsEnRetard}</div>
          <div className="kpi-desc">Prêts en retard</div>
        </button>
        <button className="kpi-card" onClick={()=>setActiveTab('reports')}>
          <span className="kpi-ico gold"><Icon n="wallet"/></span>
          <div className="kpi-val gold">{fmt(impayes)}</div>
          <div className="kpi-desc">FCFA d’impayés à recouvrer</div>
        </button>
      </div>

      {/* À surveiller */}
      <div className="section-header">
        <span className="section-title">À surveiller</span>
        <button className="section-link" onClick={()=>setActiveTab('prets')}>Voir tout →</button>
      </div>
      <div className="alert-card">
        <div className="alert-item">
          <div className="alert-dot red"/>
          <div className="alert-info">
            <div className="alert-info-title">Reports impayés 2025</div>
            <div className="alert-info-sub">{impayesNoms||'—'}</div>
          </div>
          <div className="alert-amount">{fmt(impayes)} F</div>
        </div>
        <div className="alert-item">
          <div className="alert-dot red"/>
          <div className="alert-info">
            <div className="alert-info-title">{pretsEnRetard} prêt{pretsEnRetard>1?'s':''} en retard</div>
            <div className="alert-info-sub">{pretsEnRetard?`Capital ${fmt(retardCapital)} F + pénalités ${fmt(retardPenalites)} F`:'—'}</div>
          </div>
          <div className="alert-amount">{fmt(retardCapital+retardPenalites)} F</div>
        </div>
        <div className="alert-item">
          <div className="alert-dot green"/>
          <div className="alert-info">
            <div className="alert-info-title">{rangAffiche?`${prochainRang?'Prochain rang':'Rang'} tontine n°${rangAffiche.rang} — ${MOIS[rangAffiche.rang]}`:'Tontine'}</div>
            <div className="alert-info-sub">{rangAffiche?`Bénéficiaire : ${rangAffiche.beneficiaire_nom}`:'Aucun rang'}</div>
          </div>
          {rangAffiche&&(prochainRang?<Chip tone="warn" icon="clock">À verser</Chip>:<Chip tone="ok" icon="check">Reçu</Chip>)}
        </div>
      </div>

      {/* Prochaine réunion */}
      <div className="section-header">
        <span className="section-title">Prochaine réunion</span>
        <button className="section-link" onClick={()=>setActiveTab('reunions')}>Toutes →</button>
      </div>
      <div className="next-meeting">
        <div className="next-meeting-badge">
          {(()=>{const r=reunions.find(x=>x.mois===prochainMois),j=jourAG(r&&r.date_reunion);return <><div className="next-meeting-month">{j?j.m:prochainNom?.slice(0,3)}</div><div className="next-meeting-day">{j?j.d:'—'}</div></>;})()}
        </div>
        <div className="next-meeting-info">
          <div className="next-meeting-title">AG {prochainNom} {ANNEE}</div>
          <div className="next-meeting-sub">Famille hôte : {hoteDe(data,prochainMois)||'À confirmer'}</div>
          <div className="next-meeting-tag">{(()=>{const r=reunions.find(x=>x.mois===prochainMois);return r&&r.date_reunion?`AG du ${fmtDateFR(r.date_reunion)}`:'Date à confirmer';})()}</div>
          {(()=>{const r=reunions.find(x=>x.mois===prochainMois);return !enArchive()&&prochainMois>=1&&prochainMois<=12&&!(r&&r.date_reunion)?<button className="section-link" style={{marginTop:6,padding:0}} onClick={()=>setActiveTab('communique')}>Fixer la date →</button>:null;})()}
        </div>
      </div>

      {/* Graphique activité */}
      <div className="section-header">
        <span className="section-title">Activité financière {ANNEE}</span>
      </div>
      <div className="chart-card">
        <div className="chart-legend">
          <div className="legend-item"><div className="legend-dot" style={{background:'var(--green)'}}/>Entrées</div>
          <div className="legend-item"><div className="legend-dot" style={{background:'rgba(192,57,43,0.5)'}}/>Sorties</div>
        </div>
        <div className="chart-bars">
          {liste.map((r,i)=>{
            const hIn=Math.round((r.total_entrees/maxVal)*65)||2;
            const hOut=Math.round((r.total_sorties/maxVal)*65)||2;
            return(
              <button key={i} type="button" className={`bar-group${(moisGraphe??liste[liste.length-1]?.mois)===r.mois?' sel':''}`} onClick={()=>setMoisGraphe(r.mois)} aria-label={`${MOIS[r.mois]} : entrées ${fmt(r.total_entrees)} F, sorties ${fmt(r.total_sorties)} F`}>
                <div className="bar-wrap">
                  <div className="bar in" style={{height:hIn+'px'}}/>
                  <div className="bar out" style={{height:hOut+'px'}}/>
                </div>
                <div className="bar-month">{r.mois===6?'Jun':r.mois===7?'Jul':r.mois===8?'Aoû':MOIS[r.mois]?.slice(0,3)}</div>
              </button>
            );
          })}
        </div>
        {(()=>{const g=liste.find(r=>r.mois===(moisGraphe??liste[liste.length-1]?.mois));return g?<div className="chart-detail"><b>{MOIS[g.mois]}</b> · entrées {fmt(g.total_entrees)} F · sorties {fmt(g.total_sorties)} F · solde <b>{fmt(g.solde_mois)} F</b></div>:null;})()}
        <div style={{display:'flex',justifyContent:'space-between',marginTop:8,paddingTop:10,borderTop:'1px solid var(--border)'}}>
          <div style={{fontSize:12,color:'var(--muted)'}}>Bilan {ANNEE} à ce jour</div>
          <div style={{fontSize:14,fontWeight:800,color:'var(--green)'}}>{fmt(solde)} FCFA</div>
        </div>
      </div>

    </div>
  );
}

// ─── MEMBRES ──────────────────────────────────────────────────────────────────
// Situation d'un membre pour la liste (bureau) : même calcul que le PDF « Situation du membre »
// (prêts : capital restant + pénalités ; impayés des années précédentes). null = chiffres non chargés.
const situationListe=(data,m)=>{
  const ch=data&&data._charge;
  if(ch&&(!ch.prets||!ch.reports))return null;
  const sit=situationMembre(donneesMembre(data,m)),du=sit.pretsDu+sit.impayes;
  if(!Number.isFinite(du))return null;
  return {...sit,du,urgent:sit.impayes>0||sit.prets.some(p=>p.statut==='retard'&&p.total_du>0)};
};
function BadgeSituation({s}){
  if(!s)return <Chip tone="neutral">Situation ?</Chip>;
  if(s.du<=0)return <Chip tone="ok" icon="check">À jour</Chip>;
  return <Chip tone={s.urgent?'danger':'warn'}>Doit {fmt(s.du)} F</Chip>;
}
function TabMembres({data,role}){
  const [maj,setMaj]=useState({}); // corrections de contact faites ici par le SG
  const membres=(data.membres||[]).map(m=>maj[m.id]?{...m,...maj[m.id]}:m);
  const sg=role==='Secrétaire général'&&!enArchive();
  const [edit,setEdit]=useState(null),[saisie,setSaisie]=useState(''),[saisie2,setSaisie2]=useState(''),[editMsg,setEditMsg]=useState(null),[editBusy,setEditBusy]=useState(false);
  const ouvrir=(m)=>{setEdit(m.id);setSaisie(afficheTel(m.telephone||''));setSaisie2(afficheTel(m.telephone2||''));setEditMsg(null);};
  const enregistrer=async(m)=>{
    const t=normTel(saisie),t2=normTel(saisie2);
    if(!telValide(t)||!telValide(t2))return setEditMsg({t:'warn',m:'Numéro trop court ou trop long.'});
    setEditBusy(true);setEditMsg(null);
    try{const v=await supaFetch('/rest/v1/rpc/maj_telephone',{method:'POST',body:JSON.stringify({p_membre:m.id,p_telephone:t})});
      const v2=await supaFetch('/rest/v1/rpc/maj_telephone2',{method:'POST',body:JSON.stringify({p_membre:m.id,p_telephone:t2})});
      setMaj(x=>({...x,[m.id]:{...(x[m.id]||{}),telephone:v||null,telephone2:v2||null}}));
      if((v&&!telCameroun(v))||(v2&&!telCameroun(v2)))setEditMsg({t:'warn',m:AVERT_TEL,fin:true});else setEdit(null);}
    catch(ex){setEditMsg({t:'warn',m:'Enregistrement impossible : '+(ex.message||'réessayez.')});}
    setEditBusy(false);
  };
  const [fiche,setFiche]=useState(null);
  const [search,setSearch]=useState('');
  const filtres=membres.filter(m=>sansAccent(m.nom).includes(sansAccent(search)));
  const [xlEnCours,lancerXL]=useExportExcel();
  const exportXL=()=>lancerXL('membres',data,{liste:filtres});
  const [pdfEnCours,lancerPDF,pdfApercu,fermerPDF]=useExportPDF();
  const pdfUn=(m)=>lancerPDF(data,[m],nomFichier(m.nom));
  const avecMvt=filtres.filter(m=>aDesMouvements(data,m));
  const pdfGeneral=()=>lancerPDF(data,[],'Fabama_Rapport_Annuel_Consolide_'+ANNEE,true);
  const pdfTous=()=>avecMvt.length?lancerPDF(data,avecMvt,'Fabama_Situations_Membres_'+ANNEE+''):window.alert('Aucun membre avec des mouvements en '+ANNEE+' dans cette liste.');
  const BUREAU=['Président','Trésorière','Trésorier','Secrétaire général'];
  return(
    <div className="tab-content">
      <div className="toolbar">
        <label className="search"><Icon n="search" size="sm"/><input placeholder="Rechercher un membre" value={search} onChange={e=>setSearch(e.target.value)} aria-label="Rechercher un membre"/></label>
        <button className="icon-btn" onClick={exportXL} disabled={xlEnCours} title="Exporter en Excel (document officiel)" aria-label="Exporter la liste en Excel"><Icon n="download"/></button>
      </div>
      <div className="export-pdf">
        <button className="export-card" onClick={pdfTous} disabled={pdfEnCours||!filtres.length} aria-label="Prévisualiser les situations individuelles en PDF"><Icon n="users"/><span><b>Situations</b><small>{pdfEnCours?'Génération…':`${avecMvt.length} membres avec mouvements · 1 PDF`}</small></span></button>
        <button className="export-card" onClick={pdfGeneral} disabled={pdfEnCours} aria-label="Prévisualiser le rapport annuel consolidé en PDF"><Icon n="chart"/><span><b>Rapport annuel consolidé</b><small>{pdfEnCours?'Génération…':'Synthèse annuelle · 12 AG · prêts en cours'}</small></span></button>
      </div>
      <div className="list-meta">{filtres.length} membre{filtres.length>1?'s':''}{search?` sur ${membres.length}`:''}</div>
      {filtres.length===0
        ?<Empty icon="users" title="Aucun membre" text={search?'Aucun nom ne correspond à la recherche.':'La liste s’affiche une fois connecté.'}/>
        :<div className="list">
          {filtres.map(m=>(
            <div className="row" key={m.id||m.nom} role="button" tabIndex={0} aria-label={`Ouvrir la fiche de ${m.nom}`}
              onClick={()=>setFiche(m.id)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setFiche(m.id);}}}>
              <PhotoAvatar m={m}/>
              <div className="row-main">
                <div className="row-title">{m.nom}</div>
                <div className="row-sub">
                  <Chip tone={m.statut==='actif'?'ok':m.statut==='debiteur'?'danger':'neutral'}>{m.statut==='actif'?'Actif':m.statut==='inactif'?'Inactif':(m.statut||'Statut ?')}</Chip>
                  {m.telephone||m.telephone2?[m.telephone,m.telephone2].filter(Boolean).map(t=><a key={t} className="tel-lien" href={`tel:${t}`} onClick={e=>e.stopPropagation()}>{afficheTel(t)}</a>):<span className="tel-vide">Contact non renseigné</span>}
                </div>
                <div className="row-sub">
                  {m.code_membre&&<span className="mono">{m.code_membre}</span>}
                  {BUREAU.includes(m.role)?<Chip tone="warn">{m.role}</Chip>:<span>{m.role||'Membre'}</span>}
                </div>
              </div>
              <div className="row-right"><BadgeSituation s={situationListe(data,m)}/></div>
            </div>
          ))}
        </div>}
      {fiche!=null&&(()=>{const m=membres.find(x=>x.id===fiche);return m?<FicheMembre m={m} data={data} sg={sg} BUREAU={BUREAU}
        onClose={()=>{setFiche(null);setEdit(null);}} pdf={()=>pdfUn(m)} pdfEnCours={pdfEnCours}
        edition={{actif:edit===m.id,ouvrir:()=>ouvrir(m),fermer:()=>setEdit(null),saisie,setSaisie,saisie2,setSaisie2,editMsg,editBusy,enregistrer:()=>enregistrer(m)}}/>:null;})()}
      {pdfApercu&&<ApercuPDF apercu={pdfApercu} onClose={fermerPDF}/>}
    </div>
  );
}

// Fiche d'un membre (bureau) : situation détaillée, contact, téléchargement PDF, correction du contact (SG).
function FicheMembre({m,data,sg,BUREAU,onClose,pdf,pdfEnCours,edition:e}){
  const s=situationListe(data,m);
  useEffect(()=>{const k=ev=>{if(ev.key==='Escape')onClose();};window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k);},[]);
  const pretsDus=s?s.prets.filter(p=>p.total_du>0):[];
  const reports=s?(donneesMembre(data,m).reports||[]).filter(r=>(r.reste_a_payer||0)>0):[];
  const libStatut=m.statut==='actif'?'Actif':m.statut==='inactif'?'Inactif':(m.statut||'Statut ?');
  return(<>
    <div className="sheet-overlay" onClick={onClose}/>
    <div className="sheet fiche-membre" role="dialog" aria-modal="true" aria-label={`Fiche de ${m.nom}`}>
      <div className="sheet-grab"/>
      <div className="fm-tete">
        <PhotoAvatar m={m} size={56}/>
        <div className="fm-id">
          <div className="fm-nom">{m.nom}</div>
          <div className="row-sub">
            {m.code_membre&&<span className="mono">{m.code_membre}</span>}
            {BUREAU.includes(m.role)?<Chip tone="warn">{m.role}</Chip>:<span>{m.role||'Membre'}</span>}
            <Chip tone={m.statut==='actif'?'ok':m.statut==='debiteur'?'danger':'neutral'}>{libStatut}</Chip>
          </div>
        </div>
        <button className="fm-fermer" onClick={onClose} aria-label="Fermer la fiche"><Icon n="x" size="sm"/></button>
      </div>

      <div className="fm-bloc">
        <div className="fm-titre">Contact</div>
        <div className="row-sub">
          {m.telephone||m.telephone2?[m.telephone,m.telephone2].filter(Boolean).map(t=><a key={t} className="tel-lien" href={`tel:${t}`}>{afficheTel(t)}</a>):<span className="tel-vide">Contact non renseigné</span>}
          {sg&&!e.actif&&<button className="tel-edit" onClick={e.ouvrir} aria-label={`Modifier le contact de ${m.nom}`}>Modifier</button>}
        </div>
        {sg&&e.actif&&<div className="tel-form">
          <input type="tel" inputMode="tel" autoComplete="off" placeholder="+237 6XX XX XX XX" value={e.saisie} onChange={x=>e.setSaisie(x.target.value)} aria-label={`Contact de ${m.nom}`}/>
          <input type="tel" inputMode="tel" autoComplete="off" placeholder="2e numéro (facultatif)" value={e.saisie2} onChange={x=>e.setSaisie2(x.target.value)} aria-label={`Deuxième numéro de ${m.nom}`}/>
          {e.editMsg&&e.editMsg.fin
            ?<button className="btn btn-secondary btn-sm" onClick={e.fermer}>OK</button>
            :<><button className="btn btn-primary btn-sm" disabled={e.editBusy} onClick={e.enregistrer}>{e.editBusy?'…':'Enregistrer'}</button>
              <button className="btn btn-secondary btn-sm" disabled={e.editBusy} onClick={e.fermer}>Annuler</button></>}
          {e.editMsg&&<div className="tel-msg">{e.editMsg.m}</div>}
        </div>}
      </div>

      <div className="fm-bloc">
        <div className="fm-titre">Situation {ANNEE}</div>
        {!s?<div className="fm-note">Chiffres des prêts ou des impayés non chargés. Rechargez la page pour voir la situation.</div>:<>
          <div className={`fm-total ${s.du<=0?'ok':s.urgent?'danger':'warn'}`}>
            <span>{s.du<=0?'À jour':'Reste à régler à FABAMA'}</span>
            <b>{fmt(s.du)} F</b>
          </div>
          {pretsDus.map(p=>(
            <div className="fm-ligne" key={'p'+p.id}>
              <span>Prêt {p.type_credit?String(p.type_credit).toLowerCase()+' ':''}octroyé en {String(MOIS[p.mois_emprunt]||'?').toLowerCase()}<small>{p.statut==='retard'?`En retard${p.penalite?` · pénalité ${fmt(p.penalite)} F`:''}`:`En cours · échéance ${echeancePret(p).toLocaleDateString('fr-FR')}`} · reste {fmt(p.solde)} F</small></span>
              <b className={p.statut==='retard'?'neg':''}>{fmt(p.total_du)} F</b>
            </div>
          ))}
          {reports.map(r=>(
            <div className="fm-ligne" key={'r'+r.id}>
              <span>Impayé {r.annee_source} · {r.type_report}<small>dû {fmt(r.montant_du)} F{r.montant_rembourse>0?` · versé ${fmt(r.montant_rembourse)} F`:''}</small></span>
              <b className="neg">{fmt(r.reste_a_payer)} F</b>
            </div>
          ))}
          <div className="fm-ligne fm-discret"><span>Total versé en {ANNEE}</span><b>{fmt(s.verse)} F</b></div>
          {s.tontineRecue>0&&<div className="fm-ligne fm-discret"><span>Tontine reçue</span><b>{fmt(s.tontineRecue)} F</b></div>}
        </>}
      </div>

      <button className="btn btn-primary btn-block" onClick={pdf} disabled={pdfEnCours}><Icon n="download" size="sm"/>{pdfEnCours?'Génération…':`Prévisualiser la situation ${ANNEE} en PDF`}</button>
    </div>
  </>);
}

// ─── TONTINE ──────────────────────────────────────────────────────────────────
function TabTontine({data}){
  const {tontine=[],reunions=[]}=data;
  const rangs=tontine.map(t=>({
    rang:t.rang,mois:MOIS[t.rang]||'',beneficiaire:t.beneficiaire_nom||t.beneficiaire||'',
    // Rang N = AG du mois N : reçu dès que la date de cette AG est passée
    recu:(reunions.length>0&&agTenue(reunions,t.rang))||t.statut==='Reçu',
    date:t.date_paiement||null,
  }));
  const nbRecu=rangs.filter(r=>r.recu).length, total=rangs.length||12;
  const prochain=rangs.find(r=>!r.recu);
  const pot=tontine[0]?.pot||120000, mise=tontine[0]?.mise||10000;
  const multi=Object.entries(rangs.reduce((a,r)=>{a[r.beneficiaire]=(a[r.beneficiaire]||0)+1;return a;},{})).filter(([n,c])=>c>1&&!/^FABAMA/.test(n)).map(([n])=>n);
  if(!rangs.length)return <div className="tab-content"><Empty icon="cycle" title="Aucun rang" text="Les rangs de tontine s’affichent une fois connecté."/></div>;
  return(
    <div className="tab-content">
      <div className="band">
        <div className="k">Tontine {ANNEE}</div>
        <div className="v">{nbRecu} / {total}<small>rangs versés</small></div>
        <Progress value={nbRecu} max={total}/>
        <div className="band-row">
          <div><div className="l">Pot mensuel</div><div className="n">{fmt(pot)} F</div></div>
          <div><div className="l">Mise / rang</div><div className="n">{fmt(mise)} F</div></div>
          <div><div className="l">Déjà versé</div><div className="n">{fmt(nbRecu*pot)} F</div></div>
        </div>
      </div>
      {prochain&&(
        <div className="next-meeting">
          <div className="next-meeting-badge"><div className="next-meeting-month">Rang</div><div className="next-meeting-day">{prochain.rang}</div></div>
          <div className="next-meeting-info">
            <div className="next-meeting-sub">Prochain bénéficiaire</div>
            <div className="next-meeting-title">{prochain.beneficiaire}</div>
            <div className="next-meeting-tag">AG de {prochain.mois} · {fmt(pot)} F</div>
          </div>
        </div>
      )}
      {multi.length>0&&<Alert type="info">{multi.join(' et ')} {multi.length>1?'détiennent':'détient'} deux rangs.</Alert>}
      <Sec title="Ordre des rangs"/>
      <div className="list">
        {rangs.map(r=>{
          const st=r.recu?'done':(prochain&&r.rang===prochain.rang)?'next':'todo';
          return(
            <div className={`row${st==='todo'?' muted':''}`} key={r.rang}>
              <div className={`rank ${st}`}>{r.rang}</div>
              <div className="row-main">
                <div className="row-title">{r.beneficiaire}</div>
                <div className="row-sub">{r.mois} {ANNEE}{r.date?` · versé le ${fmtDateFR(r.date)}`:''}</div>
              </div>
              {st==='done'?<Chip tone="ok" icon="check">Reçu</Chip>:st==='next'?<Chip tone="warn" icon="clock">Prochain</Chip>:<Chip>À venir</Chip>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── PRÊTS ────────────────────────────────────────────────────────────────────
function TabPrets({data,role,onSaved}){
  const {prets=[]}=data;
  const [formPret,setFormPret]=useState(null),[capital,setCapital]=useState(''),[interets,setInterets]=useState('0');
  const [moisPaiement,setMoisPaiement]=useState(()=>new Date().getMonth()+1),[datePaiement,setDatePaiement]=useState(todayISO()),[notePaiement,setNotePaiement]=useState('');
  const [pretBusy,setPretBusy]=useState(false),[pretMsg,setPretMsg]=useState('');
  const peutRembourser=!enArchive()&&(role==='Trésorière'||role==='Secrétaire général');
  const remboursements=data.remboursementsPrets||[];
  const enregistrerRemboursement=async(p)=>{
    const v=Math.round(Number(capital)||0),it=Math.round(Number(interets)||0),reste=Math.max(0,Number(p.capital||0)-Number(p.montant_rembourse||0));
    if(v<=0||it<0){setPretMsg('Saisis un capital positif et des intérêts valides.');return;}
    if(v>reste){setPretMsg('Le capital remboursé dépasse le capital restant ('+fmt(reste)+' F).');return;}
    setPretBusy(true);setPretMsg('');
    try{await supaFetch('/rest/v1/rpc/enregistrer_remboursement_pret',{method:'POST',body:JSON.stringify({p_operation_id:crypto.randomUUID(),p_pret_id:p.id,p_annee:ANNEE,p_mois:moisPaiement,p_date_paiement:datePaiement,p_capital:v,p_interets:it,p_note:notePaiement||null})});
      setCapital('');setInterets('0');setNotePaiement('');setFormPret(null);const ok=onSaved?await onSaved():true;
      setPretMsg(ok===false?'Remboursement enregistré, mais actualisation impossible. Recharge avant une nouvelle opération.':'Remboursement enregistré et solde actualisé.');
    }catch(e){setPretMsg('Remboursement non enregistré : '+(e.message||e));}finally{setPretBusy(false);}
  };
  const annulerRemboursement=async(r)=>{
    const motif=prompt('Motif obligatoire pour annuler ce remboursement :');if(!motif||!motif.trim())return;
    if(!confirm('Confirmer l’annulation de '+fmt(r.capital_rembourse+r.interets)+' F ? L’historique sera conservé.'))return;
    setPretBusy(true);setPretMsg('');try{await supaFetch('/rest/v1/rpc/annuler_remboursement_pret',{method:'POST',body:JSON.stringify({p_remboursement_id:r.id,p_motif:motif.trim()})});
      const ok=onSaved?await onSaved():true;setPretMsg(ok===false?'Annulation effectuée, actualisation impossible. Recharge les données.':'Remboursement annulé ; solde recalculé.');
    }catch(e){setPretMsg('Annulation refusée : '+(e.message||e));}finally{setPretBusy(false);}
  };
  const moisActuel=moisCourant();
  const [filtre,setFiltre]=useState('actifs');
  const [ouvert,setOuvert]=useState(null);
  const liste=prets.map(p=>{
    const statut=statutPret(p);
    const moisRetard=statut==='retard'?moisRetardPret(p):0;
    const penalite=statut==='retard'?Math.round((p.capital-(p.montant_rembourse||0))*0.10*moisPenalite(p)):0;
    const solde=statut==='annule'?0:Math.max(0,(p.capital||0)-(p.montant_rembourse||0));
    return {
      membre:p.membre_nom||p.membre||'',type:p.type_credit||p.type||'',capital:p.capital||0,rembourse:p.montant_rembourse||0,
      mois_emprunt:MOIS[p.mois_emprunt]||p.mois_emprunt||'',limite:MOIS[p.mois_limite]||'',
      statut,mois_retard:moisRetard,penalite,solde,total_du:solde+penalite,p,
    };
  }).sort((a,b)=>({retard:0,encours:1,solde:2,annule:3}[a.statut]-{retard:0,encours:1,solde:2,annule:3}[b.statut])||b.total_du-a.total_du);
  const nb={retard:liste.filter(p=>p.statut==='retard').length,encours:liste.filter(p=>p.statut==='encours').length,solde:liste.filter(p=>p.statut==='solde').length,annule:liste.filter(p=>p.statut==='annule').length};
  const totalDu=liste.reduce((s,p)=>s+(p.total_du||0),0);
  const totalCapital=liste.reduce((s,p)=>s+(p.statut==='solde'?0:p.solde),0),totalPen=liste.reduce((s,p)=>s+(p.penalite||0),0);
  const vus=liste.filter(p=>filtre==='tous'||(filtre==='actifs'?(p.statut==='retard'||p.statut==='encours'):p.statut===filtre));
  const reportsTotal=(data.reports||[]).reduce((s,r)=>s+(r.reste_a_payer||0),0);
  const legacyRemboursements=(data.cotisations||[]).reduce((s,c)=>s+Number(c.remboursement||0),0);
  return(
    <div className="tab-content">
      <div className="stats c3">
        <Stat wide label="Total dû en cours" value={fmt(totalDu)} unit="F" tone="danger" icon="loan" hint={`Capital restant ${fmt(totalCapital)} F + pénalités ${fmt(totalPen)} F`}/>
        <Stat label="En retard" value={nb.retard} tone={nb.retard?'danger':''} icon="alert"/>
        <Stat label="Dans les délais" value={nb.encours} tone="brand" icon="clock"/>
      </div>
      {reportsTotal>0&&<Alert type="warn">Impayés 2025 non apurés : <b>{fmt(reportsTotal)} F</b>, suivis dans l’écran Impayés.</Alert>}
      {legacyRemboursements>0&&<Alert type="warn">Historique antérieur non ventilé : {fmt(legacyRemboursements)} F dans les anciennes saisies AG. Ces montants restent dans les comptes historiques et ne sont affectés à aucun prêt.</Alert>}
      <div className="segmented full" role="tablist" style={{marginBottom:14}}>
        {[['actifs','En cours',nb.retard+nb.encours],nb.encours>0&&nb.retard>0&&['retard','En retard',nb.retard],['solde','Soldés',nb.solde],nb.annule>0&&['annule','Annulés',nb.annule],['tous','Tous',liste.length]].filter(Boolean).map(([k,l,c])=>(
          <button key={k} className={filtre===k?'on':''} onClick={()=>setFiltre(k)} role="tab" aria-selected={filtre===k}>{l}<span className="cnt">{c}</span></button>
        ))}
      </div>
      {vus.length===0&&<Empty icon="check" title="Rien à afficher" text="Aucun prêt dans cette catégorie."/>}
      {pretMsg&&<div style={{marginBottom:12}}><Alert type={/non enregistré|refusée|impossible|dépasse/i.test(pretMsg)?'danger':'success'}>{pretMsg}</Alert></div>}
      <div className="loans">
      {vus.map((p,i)=>{const cle=p.p.id??i,open=ouvert===cle;return(
        <div className={`loan${open?' open':''}`} key={cle} role="button" tabIndex={0} aria-expanded={open} onClick={()=>setOuvert(open?null:cle)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setOuvert(open?null:cle);}}} style={{cursor:'pointer'}}>
          <div className="loan-top">
            <Avatar name={p.membre}/>
            <div className="row-main">
              <div className="row-title">{p.membre}</div>
              <div className="row-sub">Crédit {p.type} · {p.mois_emprunt}{p.limite?` → ${p.limite}`:''}</div>
            </div>
            {p.statut==='annule'?<Chip>Annulé</Chip>:p.statut==='retard'?<Chip tone="danger" icon="alert">Retard</Chip>:p.statut==='solde'?<Chip tone="ok" icon="check">Soldé</Chip>:<Chip tone="warn" icon="clock">En cours</Chip>}
          </div>
          <div className="loan-mid">
            <div className="loan-line" style={{marginBottom:6}}><span>Remboursé <b>{fmt(p.rembourse)} F</b> sur {fmt(p.capital)} F</span><span>{p.capital?Math.min(100,Math.round(p.rembourse/p.capital*100)):0} %</span></div>
            <Progress value={p.rembourse} max={p.capital}/>
          </div>
          {p.statut!=='solde'&&p.statut!=='annule'&&(
            <div className="loan-foot">
              {p.statut==='retard'
                ?<span className="late"><Icon n="alert" size="sm"/><span>{p.mois_retard} mois de retard{p.penalite?<><br/><span style={{fontWeight:500}}>pénalité {fmt(p.penalite)} F</span></>:<><br/><span style={{fontWeight:500}}>pas de pénalité : arrêt des pénalités avant l’échéance</span></>}</span></span>
                :<span className="note">Échéance : {p.limite||'—'}</span>}
              <div style={{textAlign:'right'}}><div className="note">Reste dû</div><Amt v={p.total_du} tone={p.statut==='retard'?'neg':''}/></div>
            </div>
          )}
          {open&&(()=>{const remb=remboursements.filter(r=>Number(r.pret_id)===Number(p.p.id));
                        return <div className="loan-detail">
              <div className="loan-line"><span>Accordé à l’AG du</span><b>{dateJJMM(dateOctroi(p.p))}</b></div>
              <div className="loan-line"><span>Échéance</span><b>{dateJJMM(echeancePret(p.p))}</b></div>
              {p.statut!=='solde'&&<div className="loan-line"><span>Arrêt des pénalités</span><b>{!priseAvantSeptembre(p.p)&&!DATES_AG[12]?'à la cassation de décembre':dateJJMM(new Date(finPenalite(p.p).getTime()-864e5))}</b></div>}
              <div className="loan-line"><span>Capital · remboursé</span><b>{fmt(p.capital)} F · {fmt(p.rembourse)} F</b></div>
              <div className="loan-sep">Journal de ce prêt</div>
              {remb.length?remb.map(r=><div className="loan-line" key={r.id}><span>{fmtDateFR(r.date_paiement)} · AG {MOIS[r.mois]} · capital {fmt(r.capital_rembourse)} F{r.interets?` + intérêts ${fmt(r.interets)} F`:''}{r.annule_le?' · ANNULÉ':''}</span>{!r.annule_le&&peutRembourser&&<button className="btn btn-secondary" disabled={pretBusy} onClick={e=>{e.stopPropagation();annulerRemboursement(r)}}>Annuler</button>}</div>):<div className="note">Aucun remboursement rattaché à ce prêt.</div>}
              {legacy.length>0&&<Alert type="warn">Remboursements historiques non ventilés : {legacy.map(c=>`${MOIS[c.mois]} ${fmt(c.remboursement)} F`).join(' · ')}. Ils ne sont attribués à aucun prêt.</Alert>}
              {peutRembourser&&p.statut!=='annule'&&p.solde>0&&<div onClick={e=>e.stopPropagation()}><button className="btn btn-primary btn-block" onClick={()=>{setFormPret(formPret===p.p.id?null:p.p.id);setCapital('');setInterets('0');setPretMsg('');}}>Enregistrer un remboursement</button>
                {formPret===p.p.id&&<div className="card" style={{marginTop:10}}><div className="form-row"><div className="field"><label>Capital remboursé (F)</label><input type="number" min="1" max={p.solde} value={capital} onChange={e=>setCapital(e.target.value)}/></div><div className="field"><label>Intérêts (F)</label><input type="number" min="0" value={interets} onChange={e=>setInterets(e.target.value)}/></div></div>
                  <div className="form-row"><div className="field"><label>Mois de l’AG</label><select value={moisPaiement} onChange={e=>setMoisPaiement(Number(e.target.value))}>{MOIS.slice(1).map((m,i)=><option key={i} value={i+1}>{m}</option>)}</select></div><div className="field"><label>Date du paiement</label><input type="date" value={datePaiement} onChange={e=>setDatePaiement(e.target.value)}/></div></div>
                  <div className="field"><label>Note facultative</label><input value={notePaiement} onChange={e=>setNotePaiement(e.target.value)} maxLength="300"/></div>
                  <button className="btn btn-primary btn-block" disabled={pretBusy} onClick={()=>enregistrerRemboursement(p.p)}>{pretBusy?'Enregistrement…':'Valider le remboursement'}</button></div>}</div>}
            </div>;})()}
        </div>
      );})}
      </div>
    </div>
  );
}

// ─── RÉUNIONS ─────────────────────────────────────────────────────────────────
function TabReunions({data}){
  const {reunions=[]}=data;
  const liste=bilansAffichage(data);
  const total_e=liste.reduce((s,r)=>s+(r.total_entrees||0),0);
  const total_s=liste.reduce((s,r)=>s+(r.total_sorties||0),0);
  const next=reunions.length?prochaineAG(reunions):0;
  return(
    <div className="tab-content">
      <div className="band">
        <div className="k">Bilan {ANNEE} · {liste.length} AG</div>
        <div className="v">{fmt(total_e-total_s)}<small>F de solde</small></div>
        <div className="band-row">
          <div><div className="l">Entrées</div><div className="n up">+{fmt(total_e)} F</div></div>
          <div><div className="l">Sorties</div><div className="n down">−{fmt(total_s)} F</div></div>
        </div>
      </div>
      <p className="intro">Le Kola est comptabilisé dans les versements collectés et dans les sorties de collation, selon la règle actuelle de l'association. Les dépenses diverses restent enregistrées séparément.</p>
      <div className="list">
        {MOIS.slice(1).map((m,i)=>{
          const r=liste.find(x=>x.mois===i+1);
          const fr=r&&r.date_reunion?r.date_reunion.split('/'):null;
          const j=fr&&fr.length===3?{m:MOIS_COURT[+fr[1]]||'',d:fr[0],court:fr[0]+'/'+fr[1]}:null;
          if(!r)return(
            <div className="row muted" key={i}>
              <div className={`date-block ${i+1===next?'gold':'muted'}`}><div className="m">{MOIS_COURT[i+1]}</div><div className="d">—</div></div>
              <div className="row-main"><div className="row-title">{m}</div><div className="row-sub">{i+1===next?'Prochaine AG':'À venir'}</div></div>
              {i+1===next?<Chip tone="warn" icon="clock">Prochaine</Chip>:<Chip>À venir</Chip>}
            </div>
          );
          return(
            <div className="row" key={i}>
              <div className="date-block"><div className="m">{j?j.m:MOIS_COURT[i+1]}</div><div className="d">{j?j.d:'—'}</div></div>
              <div className="row-main">
                <div className="row-title">{m}</div>
                <div className="row-sub">{j?`AG du ${j.court}`:'AG tenue'}{r.beneficiaire_tontine?<> · Tontine : {r.beneficiaire_tontine}</>:''}</div>
              </div>
              <div className="row-right">
                <Amt v={r.solde_mois} tone={r.solde_mois>=0?'pos':'neg'}/>
                <span className="note">+{fmt(r.total_entrees)} · −{fmt(r.total_sorties)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── DÉTAIL AG ────────────────────────────────────────────────────────────────
const CHAMPS_ENTREES=[['epargne','Épargne'],['tontine_versee','Tontine'],['loto','Loto'],['frais_collation','Kola'],['remboursement','Rembours.'],['interets','Intérêts']];
const CHAMPS_SORTIES=[['emprunt','Emprunt'],['aide','Aide']];
function TabDetailAG({data,onSaved}){
  const {cotisations=[]}=data;
  const [moisSel,setMoisSel]=useState(()=>{const r=data.reunions||[];const n=r.length?prochaineAG(r):new Date().getMonth()+1;return Math.max(1,Math.min(12,n>12?12:n))});
  const [mode,setMode]=useState('voir'); // 'voir' | 'saisir'
  const [saving,setSaving]=useState(false);
  const [saveMsg,setSaveMsg]=useState('');
  const [ouvert,setOuvert]=useState(-1);
  const [filtre,setFiltre]=useState('');

  const MEMBRES_LISTE=(data.membres||[]).map(m=>m.nom).filter(Boolean); // liste lue en base
  const inactif=Object.fromEntries((data.membres||[]).map(m=>[m.nom,String(m.statut||'actif')!=='actif']));
  const [voirInactifs,setVoirInactifs]=useState(false);
  // Rappel de ce que doit le membre (prêts en cours + impayés reportés), même calcul que l'onglet Prêts
  const duDe=(nom)=>{const pr=(data.prets||[]).filter(p=>p.membre_nom===nom).map(detailPret).filter(p=>p.statut!=='solde'&&p.statut!=='annule');
    const rp=(data.reports||[]).filter(r=>r.membre_nom===nom&&(r.reste_a_payer||0)>0);
    return {pret:pr.reduce((s,p)=>s+p.total_du,0),pen:pr.reduce((s,p)=>s+p.penalite,0),retard:pr.some(p=>p.statut==='retard'),report:rp.reduce((s,r)=>s+(r.reste_a_payer||0),0)};};
  const emptyRow=(nom)=>({membre_nom:nom,epargne:0,loto:0,tontine_versee:0,remboursement:0,interets:0,emprunt:0,aide:0,frais_collation:0});
  const [rows,setRows]=useState(MEMBRES_LISTE.map(emptyRow));
  const updateRow=(i,field,val)=>{const r=[...rows];r[i]={...r[i],[field]:Number(val)||0};setRows(r);};
  const totalRow=(r)=>(r.epargne||0)+(r.loto||0)+(r.tontine_versee||0)+(r.remboursement||0)+(r.interets||0)+(r.frais_collation||0);
  const sortiesRow=(r)=>(r.emprunt||0)+(r.aide||0)+(r.frais_collation||0);
  const totalEntrees=rows.reduce((s,r)=>s+totalRow(r),0);
  const totalSorties=rows.reduce((s,r)=>s+sortiesRow(r),0);

  const saveToSupabase=async()=>{
    setSaving(true);setSaveMsg('');
    try{
      const annee=ANNEE;
      // Mise à jour ligne par ligne (jamais de suppression) : clé unique année + mois + membre.
      // Le total est recalculé par la base ; les colonnes absentes du formulaire (inscription, secours, timbres…) sont conservées.
      const idParNom=Object.fromEntries((data.membres||[]).map(m=>[m.nom,m.id]));
      const CHAMPS=['epargne','loto','tontine_versee','remboursement','interets','emprunt','aide','frais_collation'];
      // Lignes déjà en base pour ce mois : on n'envoie que ce qui a réellement changé.
      const existant=Object.fromEntries((data.cotisations||[]).filter(c=>c.mois===moisSel).map(c=>[c.membre_nom,c]));
      const vide=r=>CHAMPS.every(k=>!(Number(r[k])||0));
      const identique=(r,ex)=>CHAMPS.every(k=>(Number(r[k])||0)===(Number(ex[k])||0));
      const aEnregistrer=rows.filter(r=>{const ex=existant[r.membre_nom];return ex?!identique(r,ex):!vide(r);});
      // Garde-fou : un membre déjà saisi dont tous les montants passeraient à 0 (ex. après « Vider »).
      const remisAZero=aEnregistrer.filter(r=>{const ex=existant[r.membre_nom];return ex&&!vide(ex)&&vide(r);}).map(r=>r.membre_nom);
      if(remisAZero.length&&!confirm(`Attention : ${remisAZero.length} membre(s) déjà enregistré(s) pour ${MOIS[moisSel]} passeraient à 0 :\n${remisAZero.join(', ')}\n\nConfirmer la remise à zéro ?`)){
        setSaveMsg('⚠️ Enregistrement annulé : aucun montant modifié.');setSaving(false);return;
      }
      const inconnus=aEnregistrer.filter(r=>!idParNom[r.membre_nom]).map(r=>r.membre_nom);
      if(inconnus.length){setSaveMsg('❌ Membre introuvable en base : '+inconnus.join(', ')+'. Rien n\'a été enregistré.');setSaving(false);return;}
      const payload=aEnregistrer.map(r=>{const o={annee,mois:moisSel,membre_id:idParNom[r.membre_nom]};CHAMPS.forEach(k=>{o[k]=Number(r[k])||0;});return o;});
      if(payload.length===0){setSaveMsg('⚠️ Aucune modification à enregistrer.');setSaving(false);return;}
      await supaFetch('/rest/v1/cotisations?on_conflict=annee,mois,membre_id',{method:'POST',headers:{'Prefer':'resolution=merge-duplicates,return=representation'},body:JSON.stringify(payload)});
      setSaveMsg(`✅ ${payload.length} ligne(s) enregistrée(s).`);
      onSaved&&onSaved();
      setTimeout(()=>setSaveMsg(''),4000);
    }catch(e){
      const m=String(e.message||'');
      setSaveMsg(/row-level security|permission/i.test(m)?'🔒 Enregistrement réservé à la Trésorière et au Secrétaire général.':'❌ Erreur : '+m+' (aucune donnée supprimée)');
    }
    setSaving(false);
  };

  const cotsMonth=cotisations.filter(c=>c.mois===moisSel);
  const reuMois=(data.reunions||[]).find(z=>z.mois===moisSel)||{};
  const tontineMois=(data.tontine||[]).find(z=>Number(z.rang)===moisSel&&z.statut==='Reçu');
  const recDivMois=Number(reuMois.recettes_diverses)||0,depDivMois=Number(reuMois.depenses_diverses)||0;
  const rembsMois=(data.remboursementsPrets||[]).filter(x=>Number(x.mois)===moisSel&&!x.annule_le);
  const entreesMois=cotsMonth.reduce((s,c)=>s+Number(c.total||0),0)+rembsMois.reduce((s,x)=>s+Number(x.capital_rembourse||0)+Number(x.interets||0),0)+recDivMois;
  const sortiesMois=cotsMonth.reduce((s,c)=>s+Number(c.emprunt||0)+Number(c.aide||0)+Number(c.frais_collation||0),0)+(tontineMois?Number(tontineMois.pot||120000):0)+depDivMois;
  const moisAvecMouvement=cotsMonth.length>0||rembsMois.length>0||!!tontineMois||!!(reuMois.date_reunion||recDivMois||depDivMois);

  const passerEnSaisie=()=>{
    const loaded=MEMBRES_LISTE.map(nom=>{
      const ex=cotsMonth.find(c=>c.membre_nom===nom);
      return ex?{membre_nom:nom,epargne:ex.epargne||0,loto:ex.loto||0,tontine_versee:ex.tontine_versee||0,remboursement:ex.remboursement||0,interets:ex.interets||0,emprunt:ex.emprunt||0,aide:ex.aide||0,frais_collation:ex.frais_collation||0}:emptyRow(nom);
    });
    setRows(loaded);setOuvert(-1);setMode('saisir');
  };
  const [xlEnCours,lancerXL]=useExportExcel();
  const exportXL=()=>lancerXL('ag',data,{mois:moisSel});
  const [pdfEnCours,lancerPDF,pdfApercu,fermerPDF]=useExportPDF();
  const exportPDF=()=>lancerPDF(data,[],'Fabama_Rapport_AG_'+MOIS[moisSel]+'_'+ANNEE,false,moisSel);
  const detail=(c)=>CHAMPS_ENTREES.filter(([k])=>c[k]>0).map(([k,l])=>`${l} ${fmt(c[k])}`).join(' · ');

  return(
    <div className="tab-content">
      <div className="toolbar">
        <select className="select" style={{flex:1}} value={moisSel} onChange={e=>{setMoisSel(Number(e.target.value));setMode('voir');setSaveMsg('');}} aria-label="Mois de l'AG">
          {MOIS.slice(1).map((m,i)=><option key={i} value={i+1}>AG {m} {ANNEE}</option>)}
        </select>
        <button className="icon-btn" onClick={exportXL} title="Exporter le récapitulatif en Excel" aria-label="Exporter le récapitulatif de l'AG en Excel" disabled={!moisAvecMouvement||xlEnCours}><Icon n="download"/></button>
        <button className="btn btn-primary btn-sm" onClick={exportPDF} disabled={!moisAvecMouvement||pdfEnCours} title="Prévisualiser le rapport financier PDF de cette AG"><Icon n="file" size="sm"/>{pdfEnCours?'Préparation…':'PDF'}</button>
      </div>
      <div className="segmented full" style={{marginBottom:16}}>
        <button className={mode==='voir'?'on':''} onClick={()=>setMode('voir')}><Icon n="eye" size="sm"/>Consulter</button>
        <button className={mode==='saisir'?'on':''} onClick={()=>{if(mode!=='saisir'&&cotsMonth.length&&agTenue(data.reunions,moisSel)&&!confirm(`L’AG de ${MOIS[moisSel]} est déjà enregistrée. Modifier ses montants ?`))return;passerEnSaisie();}}><Icon n="edit" size="sm"/>{cotsMonth.length?'Modifier':'Saisir'}</button>
      </div>

      {mode==='voir'&&(
        !moisAvecMouvement
          ?<Empty icon="clipboard" title={`Rien pour ${MOIS[moisSel]}`} text="Aucune cotisation ni opération de caisse enregistrée pour ce mois. Utilise « Saisir » pour entrer les montants de l’AG."/>
          :<>
            <div className="stats">
              <Stat label="Entrées" value={fmt(entreesMois)} unit="F" tone="brand" icon="up"/>
              <Stat label="Sorties de caisse" value={fmt(sortiesMois)} unit="F" tone="danger" icon="dn"/>
            </div>
            {(recDivMois>0||depDivMois>0)&&<div className="list" style={{marginBottom:12}}>
              {recDivMois>0&&<div className="row"><div className="row-main"><div className="row-title">{reuMois.libelle_recettes||'Recettes diverses'}</div><div className="row-sub">Entrée hors cotisations</div></div><Amt v={recDivMois} tone="pos"/></div>}
              {depDivMois>0&&<div className="row"><div className="row-main"><div className="row-title">{reuMois.libelle_depenses||'Dépenses diverses'}</div><div className="row-sub">Sortie de caisse</div></div><Amt v={depDivMois} tone="neg"/></div>}
            </div>}
            {(()=>{const versants=new Set(cotsMonth.map(c=>c.membre_nom));const abs=(data.membres||[]).filter(m=>String(m.statut||'actif')==='actif'&&!versants.has(m.nom)).map(m=>m.nom);
              return abs.length?<div className="notice warn" style={{marginBottom:12}}><Icon n="alert" size="sm"/><div><b>{abs.length} actif{abs.length>1?'s':''} sans versement :</b> {abs.join(' · ')}</div></div>:null;})()}
            <div className="list-meta">{cotsMonth.length} membre{cotsMonth.length>1?'s ont':' a'} cotisé · du plus grand au plus petit montant</div>
            <div className="list">
              {[...cotsMonth].sort((a,b)=>(b.total||0)-(a.total||0)).map((c,i)=>(
                <div className="row" key={i}>
                  <Avatar name={c.membre_nom} size={36}/>
                  <div className="row-main">
                    <div className="row-title">{c.membre_nom}</div>
                    <div className="row-sub">{detail(c)||'—'}{c.emprunt>0&&<Chip tone="danger">Emprunt {fmt(c.emprunt)}</Chip>}{c.aide>0&&<Chip tone="danger">Aide {fmt(c.aide)}</Chip>}</div>
                  </div>
                  <Amt v={c.total}/>
                </div>
              ))}
            </div>
          </>
      )}

      {mode==='saisir'&&(
        <>
          <Alert type="warn">Saisie de l’AG de <b>{MOIS[moisSel]} {ANNEE}</b>. Touche un membre pour entrer ses montants, puis enregistre.</Alert>
          <div className="toolbar">
            <label className="search"><Icon n="search" size="sm"/><input placeholder="Trouver un membre" value={filtre} onChange={e=>setFiltre(e.target.value)} aria-label="Trouver un membre"/></label>
          </div>
          {rows.map((r,i)=>{
            if(filtre&&!sansAccent(r.membre_nom).includes(sansAccent(filtre)))return null;
            const open=ouvert===i, te=totalRow(r), ts=sortiesRow(r);
            if(inactif[r.membre_nom]&&!voirInactifs&&!filtre&&!te&&!ts)return null;
            const du=open?duDe(r.membre_nom):null;
            return(
              <div className={`entry${open?' open':''}`} key={r.membre_nom}>
                <button className="row" onClick={()=>setOuvert(open?-1:i)} aria-expanded={open}>
                  <Avatar name={r.membre_nom} size={36}/>
                  <div className="row-main">
                    <div className="row-title">{r.membre_nom}</div>
                    <div className="row-sub">{te||ts?<>{te>0&&<span>Entrées {fmt(te)} F</span>}{ts>0&&<Chip tone="danger">Sorties {fmt(ts)}</Chip>}</>:<span style={{color:'var(--ink3)'}}>Non saisi</span>}</div>
                  </div>
                  <Icon n={open?'down':'chevron'} size="sm"/>
                </button>
                {open&&(
                  <div className="entry-body">
                    {du&&(du.pret>0||du.report>0)&&<div className="entry-sep" style={{gridColumn:'1/-1',textTransform:'none',letterSpacing:0,color:du.retard||du.report?'var(--danger)':'var(--ink2)'}}>
                      {du.pret>0&&<>Prêt à rembourser : {fmt(du.pret)} F{du.pen?` (dont pénalités ${fmt(du.pen)} F)`:''}</>}{du.pret>0&&du.report>0?' · ':''}{du.report>0&&<>Impayé reporté : {fmt(du.report)} F</>}
                    </div>}
                    <div className="entry-sep">Entrées</div>
                    {CHAMPS_ENTREES.map(([f,l])=>(
                      <div key={f}><label htmlFor={`${i}-${f}`}>{l}</label><input id={`${i}-${f}`} type="number" inputMode="numeric" min="0" step="500" value={r[f]||''} placeholder="0" onChange={e=>updateRow(i,f,e.target.value)}/></div>
                    ))}
                    <div className="entry-sep">Sorties</div>
                    {CHAMPS_SORTIES.map(([f,l])=>(
                      <div key={f} className="out"><label htmlFor={`${i}-${f}`}>{l}</label><input id={`${i}-${f}`} type="number" inputMode="numeric" min="0" step="500" value={r[f]||''} placeholder="0" onChange={e=>updateRow(i,f,e.target.value)}/></div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {(()=>{const n=rows.filter(r=>inactif[r.membre_nom]&&!totalRow(r)&&!sortiesRow(r)).length;return n&&!filtre?<button className="btn btn-ghost btn-block" style={{marginTop:4}} onClick={()=>setVoirInactifs(!voirInactifs)}>{voirInactifs?`Masquer les ${n} inactifs`:`Afficher les ${n} membres inactifs`}</button>:null;})()}
          <div className="savebar-space"/>
          {saveMsg&&<div style={{marginTop:12}}><Alert type={saveMsg.startsWith('✅')?'success':saveMsg.startsWith('⚠️')?'warn':'danger'}>{saveMsg.replace(/^(✅|⚠️|❌|🔒)\s*/,'')}</Alert></div>}
          <div className="savebar">
            <div className="tot">Entrées <b>{fmt(totalEntrees)} F</b><br/>Sorties <b style={{color:'var(--danger)'}}>{fmt(totalSorties)} F</b> · {rows.filter(r=>!inactif[r.membre_nom]&&(totalRow(r)>0||sortiesRow(r)>0)).length}/{rows.filter(r=>!inactif[r.membre_nom]).length} actifs saisis</div>
            <button className="btn btn-ghost btn-sm" onClick={()=>{if(confirm('Vider le formulaire ? La base n’est touchée que si vous enregistrez ensuite, et une remise à zéro sera redemandée.'))setRows(MEMBRES_LISTE.map(emptyRow));}} aria-label="Vider le formulaire"><Icon n="trash" size="sm"/></button>
            <button className="btn btn-primary" onClick={saveToSupabase} disabled={saving}><Icon n="save" size="sm"/>{saving?'Envoi…':'Enregistrer'}</button>
          </div>
        </>
      )}
      {pdfApercu&&<ApercuPDF apercu={pdfApercu} onClose={fermerPDF}/>}
    </div>
  );
}

// ─── SYNTHÈSE ─────────────────────────────────────────────────────────────────
function TabSynthese({data}){
  const liste=[...calcSynthese(data)].sort((a,b)=>b.total_cotise-a.total_cotise);
  const totalCotise=liste.reduce((s,m)=>s+(m.total_cotise||0),0);
  const totalEpargne=liste.reduce((s,m)=>s+(m.epargne||0),0);
  const recDiv=(data.reunions||[]).reduce((s,r)=>s+(Number(r.recettes_diverses)||0),0);
  const [xlEnCours,lancerXL]=useExportExcel();
  const exportXL=()=>lancerXL('synthese',data);
  const max=Math.max(1,...liste.map(m=>m.total_cotise||0));
  return(
    <div className="tab-content">
      <div className="stats">
        <Stat label="Total cotisé" value={fmt(totalCotise)} unit="F" tone="brand" icon="up" hint={recDiv?`Versements des membres. Recettes diverses (${fmt(recDiv)} F) en plus dans la caisse.`:'Versements des membres'}/>
        <Stat label="dont épargne" value={fmt(totalEpargne)} unit="F" icon="wallet"/>
      </div>
      <div className="sec"><h2>{liste.length} membres · par total cotisé</h2><button className="section-link" onClick={exportXL} disabled={xlEnCours||!liste.length} title="Synthèse annuelle + synthèse membres + récapitulatif de chaque AG" style={{display:'flex',alignItems:'center',gap:4}}><Icon n="download" size="sm"/>{xlEnCours?'Export…':'Excel'}</button></div>
      {liste.length===0?<Empty icon="chart" title="Pas encore de données" text="La synthèse se calcule à partir des cotisations saisies."/>:
      <div className="list">
        {liste.map((m,i)=>{
          const [pres,tot]=String(m.reunions||'0/0').split('/').map(Number);
          const recu=[m.tontine>0&&`tontine ${fmt(m.tontine)}`,m.emprunts>0&&`emprunts ${fmt(m.emprunts)}`].filter(Boolean);
          return(
            <div className="row" key={i}>
              <div className="rank todo" style={{borderStyle:'solid',borderColor:'var(--line)',width:28,height:28,fontSize:12}}>{i+1}</div>
              <div className="row-main">
                <div className="row-title">{m.membre}</div>
                <div className="row-sub">{m.epargne>0?`dont épargne ${fmt(m.epargne)}`:'—'}</div>
                {recu.length>0&&<div className="row-sub" style={{color:'var(--ink3)'}}>Reçu : {recu.join(' · ')}</div>}
                <div style={{marginTop:6}}><Progress value={m.total_cotise} max={max}/></div>
              </div>
              <div className="row-right">
                <Amt v={m.total_cotise} tone="pos"/>
                <Chip tone={pres>=tot&&tot>0?'ok':'warn'}>{m.reunions} AG</Chip>
              </div>
            </div>
          );
        })}
      </div>}
    </div>
  );
}

// ─── REPORTS (IMPAYÉS) ────────────────────────────────────────────────────────
function TabReports({data={},role,onSaved}){
  const reports=(data.reports||[]).filter(r=>(r.reste_a_payer||0)>0);
  const total=reports.reduce((s,r)=>s+(r.reste_a_payer||0),0);
  const personnes=new Set(reports.map(r=>r.membre_nom)).size;
  const peutPayer=!enArchive()&&(role==='Trésorière'||role==='Secrétaire général');
  const soldes=peutPayer?(data.reports||[]).filter(r=>(r.reste_a_payer||0)<=0&&(r.montant_rembourse||0)>0):[];
  const [ouvert,setOuvert]=useState(null);
  const [montant,setMontant]=useState('');
  const [note,setNote]=useState('');
  const [enCours,setEnCours]=useState(false);
  const [msg,setMsg]=useState(null);
  const [moisPaiement,setMoisPaiement]=useState(()=>new Date().getMonth()+1);
  const ouvrir=(id)=>{setOuvert(ouvert===id?null:id);setMontant('');setNote('');setMsg(null);};
  const enregistrer=async(r)=>{
    const v=Math.round(Number(montant)||0);
    if(v<=0){setMsg({type:'warn',t:'Saisis un montant.'});return;}
    if(v>Number(r.reste_a_payer||0)){setMsg({type:'warn',t:`Le montant dépasse le solde restant (${fmt(r.reste_a_payer)} F).`});return;}
    setEnCours(true);setMsg(null);
    try{
      const x=await supaFetch('/rest/v1/rpc/payer_report',{method:'POST',body:JSON.stringify({p_id:r.id,p_montant:v,p_annee:ANNEE,p_mois:moisPaiement,p_note:note||null})});
      setMontant('');setNote('');
      const actualise=onSaved?await onSaved():true;
      setMsg(actualise===false?{type:'warn',t:`Paiement enregistré (reste ${fmt(x&&x.reste)} F), mais l'actualisation a échoué. Recharge les données avant une nouvelle opération.`}:{type:'success',t:`Paiement enregistré. Reste à payer : ${fmt(x&&x.reste)} F.`});
    }catch(e){setMsg({type:'danger',t:'Non enregistré : '+(e&&e.message||e)});}
    setEnCours(false);
  };
  const annulerPaiement=async(p)=>{
    if(!confirm(`Annuler le paiement de ${fmt(p.montant)} F du ${fmtDateFR(p.created_at)} ? La caisse et le dossier d'impayé seront corrigés ensemble.`))return;
    setEnCours(true);setMsg(null);
    try{
      const x=await supaFetch('/rest/v1/rpc/annuler_paiement_report',{method:'POST',body:JSON.stringify({p_paiement_id:p.id,p_note:'Annulation demandée depuis FABAMA'})});
      const actualise=onSaved?await onSaved():true;
      setMsg(actualise===false?{type:'warn',t:`Annulation effectuée (reste ${fmt(x&&x.reste)} F), mais l'actualisation a échoué. Recharge les données avant une nouvelle opération.`}:{type:'success',t:`Paiement annulé. Reste à payer : ${fmt(x&&x.reste)} F.`});
    }catch(e){setMsg({type:'danger',t:'Annulation refusée : '+(e&&e.message||e)});}
    setEnCours(false);
  };
  if(!reports.length&&!soldes.length)return <div className="tab-content"><Empty icon="check" title="Aucun impayé" text="Tous les reports des années précédentes sont apurés."/></div>;
  return(
    <div className="tab-content">
      {reports.length>0?<div className="band danger">
        <div className="k">Impayés à recouvrer</div>
        <div className="v">{fmt(total)}<small>F</small></div>
        <div className="band-row">
          <div><div className="l">Membres concernés</div><div className="n">{personnes}</div></div>
          <div><div className="l">Dossiers</div><div className="n">{reports.length}</div></div>
        </div>
      </div>:<Alert type="success">Tous les reports sont apurés. L'historique des règlements reste consultable ci-dessous.</Alert>}
      {peutPayer&&<p className="intro">Enregistre ici chaque règlement : il sera automatiquement ajouté aux remboursements de la caisse du mois choisi. Ne le ressaisis pas dans la Saisie AG.</p>}
      <div className="list">
        {[...reports,...soldes].map((r,i)=>(
          <React.Fragment key={r.id||i}>
          <div className="row" role={peutPayer?'button':undefined} tabIndex={peutPayer?0:undefined} style={peutPayer?{cursor:'pointer'}:undefined}
            onClick={peutPayer?()=>ouvrir(r.id):undefined} onKeyDown={peutPayer?(e=>{if(e.key==='Enter')ouvrir(r.id);}):undefined} aria-expanded={peutPayer?ouvert===r.id:undefined}>
            <Avatar name={r.membre_nom}/>
            <div className="row-main">
              <div className="row-title">{r.membre_nom}</div>
              <div className="row-sub"><Chip tone="neutral">{r.type_report} {r.annee_source}</Chip><span>dû {fmt(r.montant_du)}{r.penalite?` + pénalité ${fmt(r.penalite)}`:''}</span></div>
            </div>
            <div className="row-right">{(r.reste_a_payer||0)>0?<Amt v={r.reste_a_payer} tone="neg"/>:<Chip tone="ok">Soldé</Chip>}{r.montant_rembourse>0&&<span className="note">versé {fmt(r.montant_rembourse)}</span>}</div>
          </div>
          {peutPayer&&ouvert===r.id&&(
            <div style={{padding:'12px 14px',borderBottom:'1px solid var(--line2)',background:'var(--line2)'}}>
              <div className="form-row">
                <div className="field" style={{margin:0}}><label htmlFor={`pay-m-${r.id}`}>Montant encaissé (F)</label><input id={`pay-m-${r.id}`} type="number" min="1" max={r.reste_a_payer} inputMode="numeric" value={montant} onChange={e=>{setMontant(e.target.value);setMsg(null);}} placeholder={`max ${fmt(r.reste_a_payer)}`}/></div>
                <div className="field" style={{margin:0}}><label htmlFor={`pay-month-${r.id}`}>Mois d'encaissement</label><select id={`pay-month-${r.id}`} value={moisPaiement} onChange={e=>setMoisPaiement(Number(e.target.value))}>{MOIS.slice(1).map((m,i)=><option key={i+1} value={i+1}>{m}</option>)}</select></div>
              </div>
              <div className="field" style={{marginTop:10}}><label htmlFor={`pay-n-${r.id}`}>Note (facultatif)</label><input id={`pay-n-${r.id}`} value={note} onChange={e=>setNote(e.target.value)} placeholder="ex. règlement à l'AG"/></div>
              <div className="form-row" style={{marginTop:10}}>
                <button className="btn btn-primary" disabled={enCours||!montant||Number(montant)<=0||Number(montant)>Number(r.reste_a_payer||0)} onClick={()=>enregistrer(r)}><Icon n="check" size="sm"/>{enCours?'Enregistrement…':'Enregistrer le paiement'}</button>
              </div>
              {msg&&<div style={{marginTop:10}}><Alert type={msg.type}>{msg.t}</Alert></div>}
              {(data.paiementsReports||[]).filter(p=>p.report_id===r.id&&p.type_operation==='paiement').length>0&&<div style={{marginTop:14}}><div className="row-title">Historique des paiements</div>{(data.paiementsReports||[]).filter(p=>p.report_id===r.id&&p.type_operation==='paiement').map(p=>{const annule=(data.paiementsReports||[]).some(a=>a.type_operation==='annulation'&&a.paiement_origine_id===p.id);return <div key={p.id} className="row" style={{padding:'8px 0'}}><div className="row-main"><div className="row-title">{fmt(p.montant)} F · {MOIS_COURT[p.mois]} {p.annee}</div><div className="row-sub">{p.created_at?new Date(p.created_at).toLocaleDateString('fr-FR'):''} · {p.created_by_nom||'Bureau'}{p.note?' · '+p.note:''}</div></div><div className="row-right">{annule?<Chip>Annulé</Chip>:<button className="btn btn-secondary" disabled={enCours} onClick={()=>annulerPaiement(p)}>Annuler</button>}</div></div>})}</div>}
              {r.notes&&<div style={{marginTop:10,fontSize:12.5,color:'var(--muted)',whiteSpace:'pre-line'}}>{r.notes}</div>}
            </div>)}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

// ─── RÉCEPTION ────────────────────────────────────────────────────────────────
function TabReception({data={}}){
  const {reunions=[]}=data;
  // Statut dérivé de la date de l'AG (enregistrée via le Communiqué) : passée → Tenu
  const next=reunions.length?prochaineAG(reunions):0;
  const cal=MOIS.slice(1).map((mois,i)=>{
    const m=i+1,hote=hoteDe(data,m)||'—',r=reunions.find(x=>x.mois===m);
    const statut=hote==='LIBRE'?'libre':agTenue(reunions,m)?'done':m===next?'next':'';
    return {m,mois,hote,statut,date:r?.date_reunion||'',lieu:lieuDe(data,m)};
  });
  const n=cal.find(c=>c.m===next);
  return(
    <div className="tab-content">
      {n?(
        <div className="next-meeting">
          <div className="next-meeting-badge"><div className="next-meeting-month">{jourAG(n.date)?jourAG(n.date).m:MOIS_COURT[n.m]}</div><div className="next-meeting-day">{jourAG(n.date)?jourAG(n.date).d:'—'}</div></div>
          <div className="next-meeting-info">
            <div className="next-meeting-sub">Prochaine réception</div>
            <div className="next-meeting-title">{n.hote}</div>
            <div className="next-meeting-tag">{n.date?`AG du ${fmtDateFR(n.date)}`:'Date à confirmer'}{n.lieu?` · ${n.lieu}`:''}</div>
          </div>
        </div>
      ):reunions.length?<Alert type="success">Toutes les AG {ANNEE} sont tenues.</Alert>:null}
      <Sec title={`Calendrier ${ANNEE}`}/>
      <div className="list">
        {cal.map(c=>(
          <div className={`row${c.statut===''||c.statut==='libre'?' muted':''}`} key={c.m}>
            <div className={`date-block ${c.statut==='done'?'':c.statut==='next'?'gold':'muted'}`}><div className="m">{c.date&&c.statut==='done'&&jourAG(c.date)?jourAG(c.date).m:MOIS_COURT[c.m]}</div><div className="d">{c.date&&c.statut==='done'&&jourAG(c.date)?jourAG(c.date).d:'—'}</div></div>
            <div className="row-main">
              <div className="row-title">{c.hote==='LIBRE'?'Mois libre':c.hote}</div>
              <div className="row-sub">{c.date?`AG du ${fmtDateFR(c.date)}${c.lieu?' · '+c.lieu:''}`:(c.lieu||`${c.mois} ${ANNEE}`)}</div>
            </div>
            {c.statut==='done'?<Chip tone="ok" icon="check">Tenue</Chip>:c.statut==='next'?<Chip tone="warn" icon="pin">Prochaine</Chip>:c.statut==='libre'?<Chip>Libre</Chip>:<Chip>À venir</Chip>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── COMMUNIQUÉ ───────────────────────────────────────────────────────────────
function TabCommunique({data={},role,onSaved}){
  const {reunions=[]}=data;
  const moisInit=Math.min(prochaineAG(reunions),12);
  const dateDB=(m)=>{const r=reunions.find(x=>x.mois===m);return r&&r.date_reunion?String(r.date_reunion).slice(0,10):'';};
  const [mois,setMois]=useState(moisInit);
  const [hote,setHote]=useState(hoteDe(data,moisInit));
  const [date,setDate]=useState(dateDB(moisInit));
  const [heure,setHeure]=useState('16h00');
  const [lieu,setLieu]=useState(lieuDe(data,moisInit));
  const [reperes,setReperes]=useState('');
  const [texte,setTexte]=useState('');
  const [copied,setCopied]=useState(false);
  const [saveMsg,setSaveMsg]=useState('');

  const changeMois=(m)=>{setMois(m);setHote(hoteDe(data,m));setLieu(lieuDe(data,m));setDate(dateDB(m));setSaveMsg('');};

  // Enregistre la date de l'AG : une fois passée, tontine du rang + réception passent automatiquement à « Reçu / Tenu »
  const saveDate=async()=>{
    const dateChangee=!!date&&date!==dateDB(mois);
    const lieuChange=role==='Secrétaire général'&&lieu!==lieuDe(data,mois);
    if(!dateChangee&&!lieuChange){
      setSaveMsg(date?'📌 Date et lieu déjà enregistrés':'');
      return;
    }
    try{
      await supaFetch('/rest/v1/rpc/modifier_ag_fabama',{method:'POST',body:JSON.stringify({
        p_annee:ANNEE,p_mois:mois,p_date_reunion:dateChangee?date:null,
        p_lieu:lieuChange?lieu:null,p_modifier_lieu:lieuChange
      })});
      setSaveMsg(dateChangee
        ?`✅ Date de l'AG ${MOIS[mois]} enregistrée (${formatDate(date)}).${lieuChange?' Lieu mis à jour.':''} Mise à jour automatique après cette date.`
        :'✅ Lieu de réception mis à jour.');
      onSaved&&await onSaved();
    }catch(e){setSaveMsg('⚠️ Modification non enregistrée : '+(e&&e.message||e));}
  };;


  const formatDate=(d)=>{
    if(!d)return '[Date à confirmer]';
    const dt=new Date(d+'T00:00:00');
    return dt.toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  };

  const generate=()=>{
    const m=MOIS[mois];
    const prochainHote=mois<12&&hoteDe(data,mois+1)?`${hoteDe(data,mois+1)} (${MOIS[mois+1]})`:'À confirmer';
    const dateStr=formatDate(date);
    const num=`N°${String(mois).padStart(2,'0')}/${ANNEE}`;

    const t=
`FAMILLE BAFIA DE MAROUA (FABAMA)
Famille Bafia de l'Extrême-Nord

📢 COMMUNIQUÉ – AG ${m.toUpperCase()} ${ANNEE}

Chers membres, vous êtes invités à notre Assemblée Générale Ordinaire mensuelle, qui se tiendra ce mois-ci chez notre famille hôte du mois : ${hote}.

📅 DATE : ${dateStr}
⏰ HEURE : ${heure} précises
🏠 FAMILLE HÔTE DU MOIS : ${hote}
📍 LOCALISATION : ${lieu}${reperes ? "\n🗺️ REPÈRES : "+reperes : ""}

📋 ORDRE DU JOUR :
1️⃣ Prière d'ouverture
2️⃣ Nouvelles familiales
3️⃣ Inscriptions
4️⃣ Épargnes (Principale & Scolaire)
5️⃣ Gestion de la Loto
6️⃣ Opérations de tontines
7️⃣ Remboursement des dettes
8️⃣ Questions diverses
9️⃣ Collation

🗓️ RAPPEL : Prochaine famille hôte → ${prochainHote}

⚠️ La présence de tous est vivement souhaitée. Merci de respecter strictement l'heure.

Fait à Maroua, le ${date?formatDate(date):new Date().toLocaleDateString('fr-FR')}

✍️ Pour le Bureau
MBASSA MBASSA André Gildas Gabin
Secrétaire Général`;

    setTexte(t);setCopied(false);
    saveDate();
  };

  const copy=()=>{
    navigator.clipboard.writeText(texte).then(()=>{setCopied(true);setTimeout(()=>setCopied(false),3000)});
  };

  return(
    <div className="tab-content">
      <p className="intro">Prépare l’invitation WhatsApp de l’AG. La date saisie ici est enregistrée : une fois l’AG passée, la tontine et la réception se mettent à jour toutes seules.</p>
      <div className="card">
        <div className="form-row">
          <div className="field"><label htmlFor="cq-mois">Mois de l’AG</label>
            <select id="cq-mois" value={mois} onChange={e=>changeMois(Number(e.target.value))}>{MOIS.slice(1).map((m,i)=><option key={i} value={i+1}>{m} {ANNEE}</option>)}</select></div>
          <div className="field"><label htmlFor="cq-date">Date</label><input id="cq-date" type="date" lang="fr" value={date} onChange={e=>setDate(e.target.value)}/></div>
        </div>
        <div className="form-row">
          <div className="field"><label htmlFor="cq-hote">Famille hôte</label><input id="cq-hote" list="cq-familles" value={hote} onChange={e=>setHote(e.target.value)} placeholder="Nom de la famille"/><datalist id="cq-familles">{[...new Set([...(data.membres||[]).filter(m=>String(m.statut||'actif')==='actif').map(m=>m.nom),...(data.calendrier||[]).map(c=>c.famille_nom).filter(Boolean)])].map(n=><option key={n} value={n}/>)}</datalist></div>
          <div className="field"><label htmlFor="cq-heure">Heure</label><input id="cq-heure" value={heure} onChange={e=>setHeure(e.target.value)} placeholder="16h00"/></div>
        </div>
        <div className="field"><label htmlFor="cq-lieu">Lieu {role!=='Secrétaire général'&&<span className="note">(modifiable par le Secrétaire général)</span>}</label><input id="cq-lieu" value={lieu} disabled={role!=='Secrétaire général'} onChange={e=>setLieu(e.target.value)} placeholder="Quartier, adresse"/></div>
        <div className="field" style={{marginBottom:18}}><label htmlFor="cq-rep">Repères / itinéraire</label><input id="cq-rep" value={reperes} onChange={e=>setReperes(e.target.value)} placeholder="Comment trouver le lieu"/></div>
        <button className="btn btn-primary btn-block" onClick={generate}><Icon n="megaphone" size="sm"/>Enregistrer la date et générer</button>
        {saveMsg&&<div style={{marginTop:12,marginBottom:-12}}><Alert type={saveMsg.startsWith('⚠️')?'warn':'success'}>{saveMsg.replace(/^(✅|⚠️|📌)\s*/,'')}</Alert></div>}
      </div>
      {texte&&(
        <>
          <Sec title="Aperçu WhatsApp"/>
          <div className="wa">
            <div className="wa-bubble">{texte}</div>
            <div className="wa-actions">
              <a className="btn btn-wa" style={{flex:1}} href={`https://wa.me/?text=${encodeURIComponent(texte)}`} target="_blank" rel="noopener"><Icon n="whatsapp" size="sm"/>Partager sur WhatsApp</a>
              <button className="btn btn-secondary" onClick={copy} aria-label="Copier le texte" title="Copier le texte"><Icon n={copied?'check':'copy'} size="sm"/>{copied?'Copié':'Copier'}</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ─── APP PRINCIPALE ───────────────────────────────────────────────────────────
// ─── ESPACE MEMBRE (lecture seule) ────────────────────────────────────────────
// Toutes les données viennent de la base filtrée par RLS : un membre actif ne reçoit que SES lignes.
const COTI_VERSE=[['inscription','Inscription'],['secours','Secours'],['timbres','Timbres'],['epargne','Épargne'],['loto','Loto'],
  ['tontine_versee','Tontine'],['remboursement','Remboursement'],['interets','Intérêts'],['frais_collation','Collation']];
const COTI_RECU=[['emprunt','Emprunt reçu'],['aide','Aide reçue']];
const ORDRE_DU_JOUR=["Prière d'ouverture",'Nouvelles familiales','Inscriptions','Épargnes (Principale & Scolaire)','Gestion de la Loto',
  'Opérations de tontines','Remboursement des dettes','Questions diverses','Collation'];
// Règle : pénalité 10 % du solde par mois de retard entamé, dès le lendemain de l'échéance, jusqu'à finPenalite.
const moisRetardPret=(p)=>moisEntames(echeancePret(p),aujourdhui());
const moisPenalite=(p)=>{const t=aujourdhui(),f=finPenalite(p);return moisEntames(echeancePret(p),t<f?t:f);};
const detailPret=(p)=>{
  const statut=statutPret(p),retard=statut==='retard'?moisRetardPret(p):0;
  const solde=statut==='annule'?0:Math.max(0,(p.capital||0)-(p.montant_rembourse||0)),penalite=statut==='retard'?Math.round(solde*0.10*moisPenalite(p)):0;
  return {statut,retard,solde,penalite,total_du:solde+penalite};
};
const dateJour=(iso)=>iso?new Date(String(iso).slice(0,10)+'T00:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'}):'';
const situationMembre=(d)=>{
  const c=d.cotisations||[],S=k=>c.reduce((s,x)=>s+(x[k]||0),0);
  const remboursements=(d.remboursementsPrets||[]).filter(x=>!x.annule_le);
  const remboursementsTotal=remboursements.reduce((s,x)=>s+Number(x.capital_rembourse||0)+Number(x.interets||0),0);
  const prets=(d.prets||[]).map(p=>({...p,...detailPret(p)}));
  const tontine=d.tontine||[];
  return {
    verse:S('total')+remboursementsTotal,remboursements,remboursementsTotal,epargne:S('epargne'),secours:S('secours'),loto:S('loto'),emprunts:S('emprunt'),aides:S('aide'),
    moisPayes:new Set(c.map(x=>x.mois)).size,
    prets,pretsDu:prets.reduce((s,p)=>s+p.total_du,0),
    impayes:(d.reports||[]).reduce((s,r)=>s+(r.reste_a_payer||0),0),
    tontine,tontineRecue:tontine.filter(t=>t.statut==='Reçu').reduce((s,t)=>s+(t.pot||120000),0),
  };
};
const nomFichier=(nom)=>'Fabama_Situation_Membre_'+String(nom||'Membre').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^A-Za-z0-9]+/g,'_').replace(/^_|_$/g,'')+'_'+ANNEE+'';

// Rapport financier PDF d'une AG mensuelle.
const construirePDFAg=(jsPDF,logo,data,mois)=>{
  const doc=new jsPDF({unit:'mm',format:'a4',orientation:'landscape'}),W=297,M=10,V=[46,107,46];
  const cots=(data.cotisations||[]).filter(c=>Number(c.mois)===Number(mois));
  const reunion=(data.reunions||[]).find(r=>Number(r.mois)===Number(mois))||{};
  const tontine=(data.tontine||[]).find(t=>Number(t.rang)===Number(mois)&&t.statut==='Reçu');
  const recettes=Number(reunion.recettes_diverses)||0,depenses=Number(reunion.depenses_diverses)||0;
  const rembs=(data.remboursementsPrets||[]).filter(x=>Number(x.mois)===Number(mois)&&!x.annule_le);
  const entrees=cots.reduce((a,c)=>a+Number(c.total||0),0)+rembs.reduce((a,x)=>a+Number(x.capital_rembourse||0)+Number(x.interets||0),0)+recettes;
  const sorties=cots.reduce((a,c)=>a+Number(c.emprunt||0)+Number(c.aide||0)+Number(c.frais_collation||0),0)+(tontine?Number(tontine.pot||120000):0)+depenses;
  const actifs=(data.membres||[]).filter(m=>String(m.statut||'actif')==='actif'),presents=new Set(cots.map(c=>c.membre_nom));
  const absents=actifs.filter(m=>!presents.has(m.nom)),edite=new Date().toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'});
  const img=logo?'data:image/png;base64,'+logo:null;
  if(img){doc.addImage(img,'PNG',M,6,17,17);doc.addImage(img,'PNG',W-M-17,6,17,17);}
  doc.setFont('helvetica','bold').setFontSize(14).setTextColor(...V).text('FAMILLE BAFIA DE MAROUA (FABAMA)',W/2,12,{align:'center'});
  doc.setFont('helvetica','normal').setFontSize(8).setTextColor(90).text('Plateforme de Gestion des Membres et des Cotisations',W/2,18,{align:'center'});
  doc.setFont('helvetica','bold').setFontSize(12).setTextColor(20).text('RAPPORT FINANCIER — AG DE '+String(MOIS[mois]||'').toUpperCase()+' '+ANNEE,W/2,25,{align:'center'});
  doc.setFont('helvetica','normal').setFontSize(8).setTextColor(90).text((reunion.date_reunion?'Réunion du '+fmtDateFR(reunion.date_reunion)+' · ':'Date non renseignée · ')+'Édité le '+edite,W/2,30,{align:'center'});
  doc.setDrawColor(...V).setLineWidth(.6).line(M,34,W-M,34);
  const head={fillColor:V,textColor:255,fontStyle:'bold',halign:'center'},base={fontSize:7,cellPadding:1.2,lineColor:[200,210,200],lineWidth:.2,textColor:30},R={halign:'right'};
  let y=39;
  doc.autoTable({startY:y,margin:{left:M,right:M},theme:'grid',styles:{...base,fontSize:9},headStyles:head,body:[
    ['Entrées (cotisations + recettes diverses)',pdfF(entrees)+' F'],
    ['Sorties (emprunts, aides, collation, tontine et dépenses)',pdfF(sorties)+' F'],
    ['SOLDE DE L’AG',pdfF(entrees-sorties)+' F'],['Membres actifs',String(actifs.length)],
    ['Membres ayant cotisé',String(presents.size)],['Membres sans versement',String(absents.length)]
  ],columnStyles:{0:{cellWidth:105},1:{...R,cellWidth:38,fontStyle:'bold'}},
  didParseCell:h=>{if(h.section==='body'&&h.row.index===2)h.cell.styles.fillColor=[232,245,232];}});
  y=doc.lastAutoTable.finalY+7;
  doc.setFont('helvetica','bold').setFontSize(10).setTextColor(...V).text('DÉTAIL DES COTISATIONS PAR MEMBRE',M,y);y+=3;
  // Réutilise la liste canonique des rubriques de l'export général :
  // inscription, secours, timbres, épargne, loto, tontine, remboursements,
  // intérêts, collation, emprunts et aides sont tous visibles.
  const cols=COLS_AG;
  const total=k=>cots.reduce((a,c)=>a+Number(c[k]||0),0),ordre=(data.membres||[]).map(m=>m.nom);
  const lignes=[...cots].sort((a,b)=>ordre.indexOf(a.membre_nom)-ordre.indexOf(b.membre_nom));
  doc.autoTable({startY:y,margin:{left:M,right:M},theme:'grid',styles:base,headStyles:head,
    head:[['Membre',...cols.map(c=>c[1]),'Total versé']],
    body:lignes.map(c=>[c.membre_nom,...cols.map(([k])=>c[k]?pdfF(c[k]):'—'),pdfF(c.total||0)]),
    foot:[['TOTAL',...cols.map(([k])=>pdfF(total(k))),pdfF(cots.reduce((a,c)=>a+Number(c.total||0),0))]],
    columnStyles:{0:{cellWidth:54},...Object.fromEntries(Array.from({length:cols.length+1},(_,i)=>[i+1,{halign:'right',cellWidth:18.5}]))},
    footStyles:{fillColor:[232,245,232],textColor:20,fontStyle:'bold'}});
  y=doc.lastAutoTable.finalY+7;
  if(rembs.length){if(y>174){doc.addPage();y=18;}doc.setFont('helvetica','bold').setFontSize(10).setTextColor(...V).text('REMBOURSEMENTS DE PRÊTS — JOURNAL DÉDIÉ',M,y);y+=3;
    doc.autoTable({startY:y,margin:{left:M,right:M},theme:'grid',styles:base,headStyles:head,head:[['Membre','Prêt n°','Date','Capital','Intérêts','Total']],body:rembs.map(x=>{const p=(data.prets||[]).find(z=>Number(z.id)===Number(x.pret_id));return [p?.membre_nom||'Membre',String(x.pret_id),fmtDateFR(x.date_paiement),pdfF(x.capital_rembourse),pdfF(x.interets),pdfF(Number(x.capital_rembourse)+Number(x.interets))];}),foot:[['TOTAL','','',pdfF(rembs.reduce((a,x)=>a+Number(x.capital_rembourse),0)),pdfF(rembs.reduce((a,x)=>a+Number(x.interets),0)),pdfF(rembs.reduce((a,x)=>a+Number(x.capital_rembourse)+Number(x.interets),0))]],columnStyles:{3:R,4:R,5:{...R,fontStyle:'bold'}}});
  }
  y=doc.lastAutoTable.finalY+7;if(y>174){doc.addPage();y=18;}
  doc.setFont('helvetica','bold').setFontSize(10).setTextColor(...V).text('MEMBRES ACTIFS SANS VERSEMENT',M,y);y+=3;
  doc.autoTable({startY:y,margin:{left:M,right:M},theme:'grid',styles:base,headStyles:head,
    head:[['Membre','Statut']],body:absents.length?absents.map(m=>[m.nom,'Aucun versement enregistré']):[['—','Tous les membres actifs ont une ligne de cotisation.']],
    columnStyles:{0:{cellWidth:90}}});
  y=doc.lastAutoTable.finalY+8;if(y>190){doc.addPage();y=20;}
  doc.setFont('helvetica','bold').setFontSize(9).setTextColor(20).text('La Trésorière',M+8,y);
  doc.text('Le Secrétaire Général',W-M-8,y,{align:'right'});
  const nb=r=>((data.membres||[]).find(m=>m.role===r)||{}).nom||'';
  doc.setFont('helvetica','normal').setFontSize(8.5).text(nb('Trésorière'),M+8,y+12);
  doc.text(nb('Secrétaire général'),W-M-8,y+12,{align:'right'});
  const n=doc.getNumberOfPages();for(let p=1;p<=n;p++){doc.setPage(p);doc.setFont('helvetica','normal').setFontSize(7.5).setTextColor(110).text('Document généré depuis FABAMA · Transparence · Suivi · Solidarité — page '+p+'/'+n,W/2,205,{align:'center'});}
  return doc;
};

// ══ PDF DES SITUATIONS (bureau) : téléchargement direct d'un membre ou de tous ══
let _jspdfP=null;
const chargerJsPDF=()=>{
  if(window.jspdf&&window.jspdf.jsPDF&&window.jspdf.jsPDF.API.autoTable)return Promise.resolve(window.jspdf.jsPDF);
  if(!_jspdfP)_jspdfP=new Promise((ok,ko)=>{
    const add=(src)=>new Promise((res,rej)=>{const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=()=>rej(new Error('impossible de charger le module PDF (vérifie la connexion)'));document.head.appendChild(s);});
    add('https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js')
      .then(()=>add('https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.4/dist/jspdf.plugin.autotable.min.js'))
      .then(()=>ok(window.jspdf.jsPDF),e=>{_jspdfP=null;ko(e);});
  });
  return _jspdfP;
};
const pdfF=(n)=>fmt(n).replace(/[\u202f\u00a0]/g,' '); // l'espace fine de toLocaleString n'existe pas dans la police PDF
const donneesMembre=(data,m)=>({
  cotisations:(data.cotisations||[]).filter(c=>c.membre_nom===m.nom).sort((a,b)=>a.mois-b.mois),
  prets:(data.prets||[]).filter(p=>p.membre_nom===m.nom),
  remboursementsPrets:(data.remboursementsPrets||[]).filter(r=>(data.prets||[]).some(p=>Number(p.id)===Number(r.pret_id)&&p.membre_nom===m.nom)), 
  tontine:(data.tontine||[]).filter(t=>t.beneficiaire_nom===m.nom),
  reports:(data.reports||[]).filter(r=>r.membre_nom===m.nom),
});
const aDesMouvements=(data,m)=>{const d=donneesMembre(data,m);return d.cotisations.length+d.prets.length+d.remboursementsPrets.length+d.tontine.length+d.reports.length>0;};
const construirePDFSituations=(jsPDF,logo,data,liste)=>{
  const doc=new jsPDF({unit:'mm',format:'a4'});
  const W=210,M=14,VERT=[46,107,46];
  const nomBureau=(r)=>((data.membres||[]).find(x=>x.role===r)||{}).nom||'';
  const img=logo?'data:image/png;base64,'+logo:null;
  const edite=new Date().toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'});
  const dernierMois=(data.cotisations||[]).reduce((a,x)=>Math.max(a,x.mois||0),0); // dernière AG chargée dans l'app
  let y=0;
  const titre=(t)=>{if(y>255){doc.addPage();y=16;}doc.setFont('helvetica','bold').setFontSize(10).setTextColor(...VERT).text(t,M,y);y+=2;};
  const table=(opts)=>{doc.autoTable({startY:y,margin:{left:M,right:M},theme:'grid',styles:{fontSize:8,cellPadding:1.4,lineColor:[200,210,200],lineWidth:0.2,textColor:30},headStyles:{fillColor:VERT,textColor:255,fontStyle:'bold'},...opts});y=doc.lastAutoTable.finalY+5;};
  liste.forEach((m,i)=>{
    if(i)doc.addPage();
    const d=donneesMembre(data,m),sit=situationMembre(d),c=d.cotisations;
    if(img){doc.addImage(img,'PNG',M,9,20,20);doc.addImage(img,'PNG',W-M-20,9,20,20);}
    doc.setFont('helvetica','bold').setFontSize(14).setTextColor(...VERT).text('FAMILLE BAFIA DE MAROUA (FABAMA)',W/2,15,{align:'center'});
    doc.setFont('helvetica','normal').setFontSize(8).setTextColor(90).text('Plateforme de Gestion des Membres et des Cotisations',W/2,20.5,{align:'center'});
    doc.setFont('helvetica','bold').setFontSize(11).setTextColor(20).text('SITUATION DU MEMBRE — EXERCICE '+ANNEE+'',W/2,27,{align:'center'});
    doc.setDrawColor(...VERT).setLineWidth(0.6).line(M,32,W-M,32);
    y=37;
    const statut=m.statut==='actif'?'Actif':String(m.statut||'').replace(/^./,x=>x.toUpperCase());
    table({theme:'plain',body:[['Membre',m.nom,'ID membre',m.code_membre||'—'],['Fonction',m.role||'Membre','Statut',statut],['Édité le',edite,'Situation arrêtée à','AG de '+(MOIS[dernierMois]||'—')+' '+ANNEE+'']],
      styles:{fontSize:9,cellPadding:1.2},columnStyles:{0:{fontStyle:'bold',cellWidth:24},2:{fontStyle:'bold',cellWidth:38}}});
    const verseTontine=c.reduce((a,x)=>a+(x.tontine_versee||0),0),reste=sit.pretsDu+sit.impayes;
    titre('Récapitulatif');
    table({styles:{fontSize:8,cellPadding:0.9,lineColor:[200,210,200],lineWidth:0.2,textColor:30},body:[['Total versé en '+ANNEE+'',pdfF(sit.verse)+' F'],['dont épargne',pdfF(sit.epargne)+' F'],['dont loto',pdfF(sit.loto)+' F'],['dont mises de tontine',pdfF(verseTontine)+' F'],
      ['Tontine reçue',pdfF(sit.tontineRecue)+' F'],['Emprunts reçus',pdfF(sit.emprunts)+' F'],['Aides reçues',pdfF(sit.aides)+' F'],
      ['Prêts : reste dû (pénalités comprises)',pdfF(sit.pretsDu)+' F'],['Impayés des années précédentes',pdfF(sit.impayes)+' F'],['RESTE À RÉGLER À FABAMA',pdfF(reste)+' F']],
      columnStyles:{1:{halign:'right',cellWidth:42}},
      didParseCell:(h)=>{if(h.section==='body'&&h.row.index===9){h.cell.styles.fontStyle='bold';h.cell.styles.fillColor=reste>0?[253,236,234]:[232,245,232];}}});
    titre('Cotisations par AG');
    if(c.length){
      const cols=COTI_VERSE.map(([k,l])=>[k,({Inscription:'Inscr.',Remboursement:'Rembt',Collation:'Collat.'})[l]||l]);
      table({head:[['Mois',...cols.map(x=>x[1]),'Total']],
        body:c.map(x=>[MOIS[x.mois],...cols.map(([k])=>x[k]?pdfF(x[k]):''),pdfF(x.total)]),
        foot:[['Total',...cols.map(([k])=>pdfF(c.reduce((a,x)=>a+(x[k]||0),0))),pdfF(sit.verse)]],
        tableWidth:'wrap',
        styles:{fontSize:6.5,cellPadding:0.8,overflow:'ellipsize',lineColor:[200,210,200],lineWidth:0.2,textColor:30,halign:'right',minCellWidth:11},
        columnStyles:{
          0:{halign:'left',cellWidth:14},
          1:{cellWidth:15},2:{cellWidth:15},3:{cellWidth:14},4:{cellWidth:15},
          5:{cellWidth:11},6:{cellWidth:14},7:{cellWidth:18},8:{cellWidth:13},
          9:{cellWidth:15},10:{cellWidth:18}
        },
        footStyles:{fillColor:[232,245,232],textColor:20,fontStyle:'bold'}});
    }else{doc.setFont('helvetica','normal').setFontSize(8.5).setTextColor(60).text('Aucune cotisation enregistrée en '+ANNEE+'.',M,y+3);y+=9;}
    titre('Prêts');
    if(sit.prets.length){
      table({head:[['Crédit','Emprunté','Échéance','Capital','Remboursé','Pénalité','Reste dû','Statut']],
        body:sit.prets.map(p=>[p.type_credit,MOIS[p.mois_emprunt]||'',MOIS[p.mois_limite]||'',pdfF(p.capital),pdfF(p.montant_rembourse||0),p.penalite?pdfF(p.penalite):'',pdfF(p.total_du),p.statut==='annule'?'Annulé':p.statut==='solde'?'Soldé':p.statut==='retard'?'En retard':'En cours']),
        columnStyles:{3:{halign:'right'},4:{halign:'right'},5:{halign:'right'},6:{halign:'right'}}});
      if(sit.prets.some(p=>p.penalite)){y-=3;doc.setFont('helvetica','italic').setFontSize(7.5).setTextColor(90).text('Pénalités : 10 % du solde par mois de retard. Prêt de janvier à août : dès 2 mois après le prêt, jusqu\'au 30 septembre. Prêt de septembre à décembre : dès 1 mois après, jusqu\'à la cassation.',M,y);y+=6;}
    }else{doc.setFont('helvetica','normal').setFontSize(8.5).setTextColor(60).text('Aucun prêt en '+ANNEE+'.',M,y+3);y+=9;}
    if(sit.remboursements.length){titre('Journal des remboursements de prêts');table({head:[['Date','Prêt','AG','Capital remboursé','Intérêts','Total']],body:sit.remboursements.map(x=>{const p=d.prets.find(z=>Number(z.id)===Number(x.pret_id));return [fmtDateFR(x.date_paiement),p?.type_credit||('Prêt n°'+x.pret_id),MOIS[x.mois]||'',pdfF(x.capital_rembourse),pdfF(x.interets),pdfF(Number(x.capital_rembourse)+Number(x.interets))];}),columnStyles:{3:{halign:'right'},4:{halign:'right'},5:{halign:'right'}}});}
    titre('Tontine');
    if(sit.tontine.length)table({head:[['Rang','Mois','Statut','Date','Montant']],body:sit.tontine.map(t=>[t.rang,MOIS[t.rang],t.statut,fmtDateFR(t.date_paiement),pdfF(t.pot||120000)+' F']),columnStyles:{4:{halign:'right'}}});
    else{doc.setFont('helvetica','normal').setFontSize(8.5).setTextColor(60).text('Aucun rang de tontine en '+ANNEE+'.',M,y+3);y+=9;}
    if(d.reports.length){
      titre('Impayés des années précédentes');
      table({head:[['Année','Type','Dû','Pénalité','Versé','Reste à payer']],body:d.reports.map(r=>[r.annee_source,r.type_report,pdfF(r.montant_du),pdfF(r.penalite||0),pdfF(r.montant_rembourse||0),pdfF(r.reste_a_payer)]),
        columnStyles:{2:{halign:'right'},3:{halign:'right'},4:{halign:'right'},5:{halign:'right'}}});
    }
    if(y>262){doc.addPage();}
    y=270;doc.setFont('helvetica','bold').setFontSize(9).setTextColor(20);
    doc.text('La Trésorière',M+8,y);doc.text('Le Secrétaire Général',W-M-8,y,{align:'right'});
    doc.setFont('helvetica','normal').setFontSize(8.5).text(nomBureau('Trésorière'),M+8,y+13);doc.text(nomBureau('Secrétaire général'),W-M-8,y+13,{align:'right'});
  });
  const n=doc.getNumberOfPages();
  for(let p=1;p<=n;p++){doc.setPage(p);doc.setFont('helvetica','normal').setFontSize(7.5).setTextColor(110).text(`Document généré depuis la plateforme FABAMA · Transparence · Suivi · Solidarité — page ${p}/${n}`,W/2,291,{align:'center'});}
  return doc;
};
// Export général : un seul PDF (paysage) — synthèse annuelle par membre, puis une section par AG (tous les membres, toutes les colonnes), puis prêts en cours
const COLS_AG=[['inscription','Inscr.'],['secours','Secours'],['timbres','Timbres'],['epargne','Épargne'],['loto','Loto'],['tontine_versee','Tontine'],['remboursement','Rembt'],['interets','Intérêts'],['frais_collation','Collat.'],['emprunt','Emprunt'],['aide','Aide']];
const construirePDFGeneral=(jsPDF,logo,data)=>{
  const doc=new jsPDF({unit:'mm',format:'a4',orientation:'landscape'});
  const W=297,M=10,VERT=[46,107,46];
  const img=logo?'data:image/png;base64,'+logo:null;
  const edite=new Date().toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'});
  const cots=data.cotisations||[];
  const dernierMois=cots.reduce((a,x)=>Math.max(a,x.mois||0),0);
  const lignes=(data.membres||[]).filter(m=>aDesMouvements(data,m)).map(m=>({m,sit:situationMembre(donneesMembre(data,m))}));
  const S=(f)=>lignes.reduce((a,l)=>a+f(l.sit),0);
  const st={fontSize:7.5,cellPadding:1.1,lineColor:[200,210,200],lineWidth:0.2,textColor:30};
  const hd={fillColor:VERT,textColor:255,fontStyle:'bold',halign:'center'};
  const ft={fillColor:[232,245,232],textColor:20,fontStyle:'bold'};
  const R={halign:'right'};
  const tete=(titre,sous)=>{
    if(img){doc.addImage(img,'PNG',M,6,16,16);doc.addImage(img,'PNG',W-M-16,6,16,16);}
    doc.setFont('helvetica','bold').setFontSize(13).setTextColor(...VERT).text('FAMILLE BAFIA DE MAROUA (FABAMA)',W/2,12,{align:'center'});
    doc.setFontSize(10.5).setTextColor(20).text(titre,W/2,18,{align:'center'});
    doc.setFont('helvetica','normal').setFontSize(8).setTextColor(90).text(sous,W/2,22.5,{align:'center'});
    doc.setDrawColor(...VERT).setLineWidth(0.5).line(M,25,W-M,25);
    return 29;
  };
  const tab=(y,o)=>{doc.autoTable({startY:y,margin:{left:M,right:M,top:28},theme:'grid',styles:st,headStyles:hd,footStyles:ft,...o});return doc.lastAutoTable.finalY;};
  // 1) Synthèse annuelle par membre
  let y=tete('SITUATION GÉNÉRALE — EXERCICE '+ANNEE,`Synthèse annuelle par membre · édité le ${edite} · arrêtée à l'AG de ${MOIS[dernierMois]||'—'} ${ANNEE}`);
  tab(y,{head:[['N°','Membre','Total versé','Épargne','Loto','Emprunts reçus','Aides reçues','Prêts dû','Impayés','Reste à régler']],
    body:lignes.map((l,i)=>[i+1,l.m.nom,pdfF(l.sit.verse),pdfF(l.sit.epargne),pdfF(l.sit.loto),pdfF(l.sit.emprunts),pdfF(l.sit.aides),pdfF(l.sit.pretsDu),pdfF(l.sit.impayes),pdfF(l.sit.pretsDu+l.sit.impayes)]),
    foot:[['','TOTAL',pdfF(S(x=>x.verse)),pdfF(S(x=>x.epargne)),pdfF(S(x=>x.loto)),pdfF(S(x=>x.emprunts)),pdfF(S(x=>x.aides)),pdfF(S(x=>x.pretsDu)),pdfF(S(x=>x.impayes)),pdfF(S(x=>x.pretsDu+x.impayes))]],
    columnStyles:{0:{cellWidth:9,halign:'center'},2:R,3:R,4:R,5:R,6:R,7:R,8:R,9:{...R,fontStyle:'bold'}}});
  // 2) Une section par AG : tous les membres, toutes les colonnes
  const bils=calcBilans(data);
  for(const mois of moisAvecActivite(data)){
    const rows=cots.filter(c=>Number(c.mois)===mois);
    const bil=bils.find(b=>b.mois===mois);
    const reu=(data.reunions||[]).find(r=>r.mois===mois);
    doc.addPage();
    y=tete(`AG DE ${(MOIS[mois]||'').toUpperCase()} ${ANNEE}`,`${reu&&reu.date_reunion?'Réunion du '+fmtDateFR(reu.date_reunion):'Date non renseignée'} · ${rows.length} membre${rows.length>1?'s':''} · situation de chaque membre à cette AG`);
    const tot=(k)=>rows.reduce((a,c)=>a+(c[k]||0),0);
    const ordre=(data.membres||[]).map(m=>m.nom);
    rows.sort((a,b)=>ordre.indexOf(a.membre_nom)-ordre.indexOf(b.membre_nom));
    y=tab(y,{head:[['Membre',...COLS_AG.map(c=>c[1]),'Total versé']],
      body:rows.map(c=>[c.membre_nom,...COLS_AG.map(([k])=>c[k]?pdfF(c[k]):''),pdfF(c.total)]),
      foot:[['TOTAL',...COLS_AG.map(([k])=>pdfF(tot(k))),pdfF(tot('total'))]],
      columnStyles:{0:{cellWidth:52},...Object.fromEntries(Array.from({length:COLS_AG.length+1},(_,i)=>[i+1,R]))}});
    if(bil){
      y+=5;if(y>188){doc.addPage();y=tete(`AG DE ${(MOIS[mois]||'').toUpperCase()} ${ANNEE}`,'Bilan de l\'AG');}
      tab(y,{tableWidth:120,head:[['Bilan de l\'AG','Montant']],body:[['Entrées (cotisations + recettes)',pdfF(bil.entrees)+' F'],['Sorties (emprunts, aides, collation, tontine, dépenses)',pdfF(bil.sorties)+' F'],['SOLDE DU MOIS',pdfF(bil.solde)+' F']],
        columnStyles:{0:{cellWidth:88},1:{...R,cellWidth:32,fontStyle:'bold'}}});
    }
  }
  // 3) Prêts en cours + bilan par AG
  doc.addPage();
  y=tete('PRÊTS EN COURS ET BILAN PAR AG','Pénalités : 10 %/mois de retard. Prêt janv.–août : dès 2 mois après, jusqu\'au 30/09. Prêt sept.–déc. : dès 1 mois après, jusqu\'à la cassation');
  const prets=lignes.flatMap(l=>l.sit.prets.filter(p=>p.total_du>0).map(p=>({nom:l.m.nom,...p}))).sort((a,b)=>b.total_du-a.total_du);
  if(prets.length)y=tab(y,{head:[['Membre','Crédit','Emprunté (AG)','Échéance (AG)','Capital','Remboursé','Solde','Pénalité','Total dû','Statut']],
    body:prets.map(p=>[p.nom,p.type_credit,MOIS[p.mois_emprunt]||'',MOIS[p.mois_limite]||'',pdfF(p.capital),pdfF(p.montant_rembourse||0),pdfF(p.solde),p.penalite?pdfF(p.penalite):'',pdfF(p.total_du),p.statut==='retard'?'En retard':'En cours']),
    foot:[['TOTAL','','','','','',pdfF(prets.reduce((a,p)=>a+p.solde,0)),pdfF(prets.reduce((a,p)=>a+p.penalite,0)),pdfF(prets.reduce((a,p)=>a+p.total_du,0)),'']],
    columnStyles:{4:R,5:R,6:R,7:R,8:{...R,fontStyle:'bold'}}});
  else{doc.setFont('helvetica','normal').setFontSize(9).setTextColor(60).text('Aucun prêt en cours.',M,y+4);y+=8;}
  const journalAnnuel=(data.remboursementsPrets||[]).filter(x=>!x.annule_le);
  if(journalAnnuel.length){y+=6;if(y>175){doc.addPage();y=tete('JOURNAL DES REMBOURSEMENTS DE PRÊTS','Opérations actives de l’exercice — capital et intérêts séparés');}
    y=tab(y,{head:[['Membre','Prêt n°','AG','Date','Capital remboursé','Intérêts','Total']],body:journalAnnuel.map(x=>{const p=(data.prets||[]).find(z=>Number(z.id)===Number(x.pret_id));return [p?.membre_nom||'Membre',String(x.pret_id),MOIS[x.mois]||'',fmtDateFR(x.date_paiement),pdfF(x.capital_rembourse),pdfF(x.interets),pdfF(Number(x.capital_rembourse)+Number(x.interets))];}),foot:[['TOTAL','','','',pdfF(journalAnnuel.reduce((a,x)=>a+Number(x.capital_rembourse),0)),pdfF(journalAnnuel.reduce((a,x)=>a+Number(x.interets),0)),pdfF(journalAnnuel.reduce((a,x)=>a+Number(x.capital_rembourse)+Number(x.interets),0))]],columnStyles:{4:R,5:R,6:{...R,fontStyle:'bold'}}});}
  y+=6;
  y=tab(y,{head:[['AG','Date','Entrées','Sorties','Solde du mois']],
    body:bils.map(b=>{const r=(data.reunions||[]).find(x=>x.mois===b.mois);return [MOIS[b.mois],fmtDateFR(r&&r.date_reunion),pdfF(b.entrees),pdfF(b.sorties),pdfF(b.solde)];}),
    foot:[['TOTAL','',pdfF(bils.reduce((a,b)=>a+b.entrees,0)),pdfF(bils.reduce((a,b)=>a+b.sorties,0)),pdfF(bils.reduce((a,b)=>a+b.solde,0))]],
    columnStyles:{2:R,3:R,4:R}});
  y+=10;if(y>178){doc.addPage();y=30;}
  const nb=(r)=>((data.membres||[]).find(x=>x.role===r)||{}).nom||'';
  doc.setFont('helvetica','bold').setFontSize(9).setTextColor(20).text('La Trésorière',M+10,y);doc.text('Le Secrétaire Général',W-M-10,y,{align:'right'});
  doc.setFont('helvetica','normal').setFontSize(8.5).text(nb('Trésorière'),M+10,y+14);doc.text(nb('Secrétaire général'),W-M-10,y+14,{align:'right'});
  const n=doc.getNumberOfPages();
  for(let q=1;q<=n;q++){doc.setPage(q);doc.setFont('helvetica','normal').setFontSize(7.5).setTextColor(110).text(`Document généré depuis la plateforme FABAMA · Transparence · Suivi · Solidarité — page ${q}/${n}`,W/2,205,{align:'center'});}
  return doc;
};
function useExportPDF(){
  const [enCours,setEnCours]=useState(false);
  const [apercu,setApercu]=useState(null);
  useEffect(()=>()=>{if(apercu?.url)URL.revokeObjectURL(apercu.url);},[apercu?.url]);
  const fermer=()=>setApercu(null);
  const lancer=async(data,liste,fichier,general,moisAG)=>{
    if(enCours)return;setEnCours(true);
    try{
      const [jsPDF,logo]=await Promise.all([chargerJsPDF(),chargerLogoB64()]);
      const doc=moisAG?construirePDFAg(jsPDF,logo,data,moisAG):general?construirePDFGeneral(jsPDF,logo,data):construirePDFSituations(jsPDF,logo,data,liste);
      const blob=doc.output('blob'),url=URL.createObjectURL(blob);
      setApercu({url,fichier:fichier+'.pdf',titre:moisAG?'Rapport AG '+MOIS[moisAG]+' '+ANNEE:general?'Situation générale FABAMA':liste.length>1?'Situations des membres FABAMA':'Situation du membre FABAMA'});
    }catch(e){console.error(e);window.alert('Prévisualisation PDF impossible : '+(e&&e.message||e));}
    finally{setEnCours(false);}
  };
  return [enCours,lancer,apercu,fermer];
}
// ══ PDF — fin ══

// Aperçu du PDF réellement généré : la prévisualisation et le fichier téléchargé
// utilisent exactement le même Blob, afin d'éviter les écarts entre aperçu et export.
function ApercuPDF({apercu,onClose}){
  const telecharger=()=>{
    const a=document.createElement('a');
    a.href=apercu.url;a.download=apercu.fichier;
    document.body.appendChild(a);a.click();a.remove();
  };
  useEffect(()=>{
    const k=e=>{if(e.key==='Escape')onClose();};
    window.addEventListener('keydown',k);
    return()=>window.removeEventListener('keydown',k);
  },[onClose]);
  return(
    <div className="pdf-apercu" role="dialog" aria-modal="true" aria-label={apercu.titre}>
      <div className="pdf-apercu-bar">
        <button className="btn btn-secondary" onClick={onClose}><Icon n="left" size="sm"/>Fermer</button>
        <b>{apercu.titre}</b>
        <button className="btn btn-primary" onClick={telecharger}><Icon n="download" size="sm"/>Télécharger PDF</button>
      </div>
      <div className="pdf-apercu-view">
        <iframe src={apercu.url} title={apercu.titre}/>
      </div>
      <div className="pdf-apercu-hint">Document A4 prêt à télécharger ou à imprimer.</div>
    </div>
  );
}

function DocSituation({moi,d,sit}){
  const c=d.cotisations||[];
  return(
    <div className="pdoc">
      <div className="pdoc-head">
        <img src="/assets/logo.webp" alt=""/>
        <div className="pdoc-id">
          <div className="pdoc-org">FAMILLE BAFIA DE MAROUA (FABAMA)</div>
          <div className="pdoc-plat">Plateforme de Gestion des Membres et des Cotisations</div>
          <div className="pdoc-title">SITUATION DU MEMBRE — EXERCICE {ANNEE}</div>
        </div>
        <img src="/assets/logo.webp" alt=""/>
      </div>
      <table className="pdoc-kv"><tbody>
        <tr><th>Membre</th><td>{moi.nom}</td><th>ID membre</th><td>{moi.code_membre}</td></tr>
        <tr><th>Fonction</th><td>{moi.role||'Membre'}</td><th>Statut</th><td>{moi.statut==='actif'?'Actif':moi.statut}</td></tr>
        <tr><th>Édité le</th><td colSpan="3">{new Date().toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'})}</td></tr>
      </tbody></table>
      <h3>Récapitulatif</h3>
      <table className="pdoc-t"><tbody>
        <tr><td>Total versé en {ANNEE}</td><td className="n">{fmt(sit.verse)} F</td></tr>
        <tr><td>dont épargne</td><td className="n">{fmt(sit.epargne)} F</td></tr>
        <tr><td>Tontine reçue</td><td className="n">{fmt(sit.tontineRecue)} F</td></tr>
        <tr><td>Emprunts reçus</td><td className="n">{fmt(sit.emprunts)} F</td></tr>
        <tr><td>Prêts : reste dû (pénalités comprises)</td><td className="n">{fmt(sit.pretsDu)} F</td></tr>
        <tr><td>Impayés des années précédentes</td><td className="n">{fmt(sit.impayes)} F</td></tr>
      </tbody></table>
      <h3>Cotisations par AG</h3>
      {c.length?<div className="pdoc-scroll"><table className="pdoc-t pdoc-grid"><thead><tr><th>Mois</th>{COTI_VERSE.map(([k,l])=><th key={k} className="n">{l}</th>)}<th className="n">Total</th></tr></thead>
        <tbody>{c.map(x=><tr key={x.mois}><td>{MOIS[x.mois]}</td>{COTI_VERSE.map(([k])=><td key={k} className="n">{x[k]?fmt(x[k]):''}</td>)}<td className="n"><b>{fmt(x.total)}</b></td></tr>)}
        <tr className="tot"><td>Total</td>{COTI_VERSE.map(([k])=><td key={k} className="n">{fmt(c.reduce((s,x)=>s+(x[k]||0),0))}</td>)}<td className="n">{fmt(sit.verse)}</td></tr></tbody></table></div>
        :<p>Aucune cotisation enregistrée.</p>}
      <h3>Prêts</h3>
      {sit.prets.length?<div className="pdoc-scroll"><table className="pdoc-t"><thead><tr><th>Crédit</th><th>Mois</th><th>Échéance</th><th className="n">Capital</th><th className="n">Remboursé</th><th className="n">Reste dû</th><th>Statut</th></tr></thead>
        <tbody>{sit.prets.map((p,i)=><tr key={i}><td>{p.type_credit}</td><td>{MOIS[p.mois_emprunt]||''}</td><td>{MOIS[p.mois_limite]||''}</td><td className="n">{fmt(p.capital)}</td><td className="n">{fmt(p.montant_rembourse||0)}</td><td className="n">{fmt(p.total_du)}</td><td>{p.statut==='solde'?'Soldé':p.statut==='retard'?'En retard':'En cours'}</td></tr>)}</tbody></table></div>
        :<p>Aucun prêt en {ANNEE}.</p>}
      <h3>Tontine</h3>
      {sit.tontine.length?<table className="pdoc-t"><thead><tr><th>Rang</th><th>Mois</th><th>Statut</th><th className="n">Montant</th></tr></thead>
        <tbody>{sit.tontine.map(t=><tr key={t.rang}><td>{t.rang}</td><td>{MOIS[t.rang]}</td><td>{t.statut}</td><td className="n">{fmt(t.pot||120000)}</td></tr>)}</tbody></table>
        :<p>Aucun rang de tontine en {ANNEE}.</p>}
      <div className="pdoc-foot">Document personnel généré depuis la plateforme FABAMA · Transparence · Suivi · Solidarité</div>
    </div>
  );
}

function ApercuDoc({titre,fichier,onClose,children}){
  const imprimer=()=>{const t=document.title;document.title=fichier;document.body.classList.add('print-doc');
    const fin=()=>{document.title=t;document.body.classList.remove('print-doc');window.removeEventListener('afterprint',fin);};
    window.addEventListener('afterprint',fin);window.print();setTimeout(fin,1500);};
  useEffect(()=>{const k=e=>e.key==='Escape'&&onClose();window.addEventListener('keydown',k);return()=>window.removeEventListener('keydown',k)},[]);
  return(
    <div className="apercu" role="dialog" aria-modal="true" aria-label={titre}>
      <div className="apercu-bar">
        <button className="btn btn-secondary" onClick={onClose}><Icon n="left" size="sm"/>Fermer</button>
        <b>{titre}</b>
        <button className="btn btn-primary" onClick={imprimer} autoFocus><Icon n="printer" size="sm"/>Imprimer / Exporter PDF</button>
      </div>
      <div className="apercu-page">{children}</div>
    </div>
  );
}

function MotDePasse({moi}){
  const [a,setA]=useState(''),[n1,setN1]=useState(''),[n2,setN2]=useState(''),[msg,setMsg]=useState(null),[busy,setBusy]=useState(false);
  const valider=async(e)=>{
    e.preventDefault();setMsg(null);
    if(n1.length<8)return setMsg({t:'warn',m:'Le nouveau mot de passe doit contenir au moins 8 caractères.'});
    if(n1!==n2)return setMsg({t:'warn',m:'Les deux nouveaux mots de passe ne correspondent pas.'});
    setBusy(true);
    try{await supa.auth.signInWithPassword({email:_userEmail,password:a});}
    catch(ex){setBusy(false);return setMsg({t:'warn',m:'Mot de passe actuel incorrect.'});}
    try{await supaFetch('/auth/v1/user',{method:'PUT',body:JSON.stringify({password:n1})});setA('');setN1('');setN2('');setMsg({t:'success',m:'Mot de passe modifié. Utilisez-le à votre prochaine connexion.'});}
    catch(ex){setMsg({t:'warn',m:'Modification impossible : '+(ex.message||'réessayez plus tard.')});}
    setBusy(false);
  };
  return(
    <form className="card" onSubmit={valider}>
      <div className="field"><label htmlFor="pw-a">Mot de passe actuel</label><input id="pw-a" type="password" autoComplete="current-password" value={a} onChange={e=>setA(e.target.value)}/></div>
      <div className="form-row">
        <div className="field"><label htmlFor="pw-1">Nouveau mot de passe</label><input id="pw-1" type="password" autoComplete="new-password" value={n1} onChange={e=>setN1(e.target.value)}/></div>
        <div className="field"><label htmlFor="pw-2">Confirmer</label><input id="pw-2" type="password" autoComplete="new-password" value={n2} onChange={e=>setN2(e.target.value)}/></div>
      </div>
      <button className="btn btn-primary btn-block" disabled={busy||!a||!n1||!n2}><Icon n="lock" size="sm"/>{busy?'Enregistrement…':'Changer mon mot de passe'}</button>
      {msg&&<div style={{marginTop:12}}><Alert type={msg.t}>{msg.m}</Alert></div>}
    </form>
  );
}

function ContactPhoto({moi,onMoi}){
  const [tel,setTel]=useState(afficheTel(moi.telephone||'')),[tel2,setTel2]=useState(afficheTel(moi.telephone2||'')),[msg,setMsg]=useState(null),[busy,setBusy]=useState(false);
  const [pMsg,setPMsg]=useState(null),[pBusy,setPBusy]=useState(false);
  const archive=enArchive();
  const majMoi=(p)=>{if(onMoi)onMoi(p);};
  const enregistrer=async(e)=>{
    e.preventDefault();setMsg(null);
    const t=normTel(tel),t2=normTel(tel2);
    if(!telValide(t)||!telValide(t2))return setMsg({t:'warn',m:'Numéro trop court ou trop long.'});
    setBusy(true);
    try{const v=await supaFetch('/rest/v1/rpc/maj_telephone',{method:'POST',body:JSON.stringify({p_membre:moi.id,p_telephone:t})});
      const v2=await supaFetch('/rest/v1/rpc/maj_telephone2',{method:'POST',body:JSON.stringify({p_membre:moi.id,p_telephone:t2})});
      majMoi({telephone:v||null,telephone2:v2||null});setTel(afficheTel(v||''));setTel2(afficheTel(v2||''));
      setMsg((v&&!telCameroun(v))||(v2&&!telCameroun(v2))?{t:'warn',m:AVERT_TEL}:{t:'success',m:v||v2?'Contact enregistré.':'Contact retiré.'});}
    catch(ex){setMsg({t:'warn',m:'Enregistrement impossible : '+(ex.message||'réessayez plus tard.')});}
    setBusy(false);
  };
  const choisir=async(e)=>{
    const f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;
    setPMsg(null);setPBusy(true);
    try{
      const b=await compresserPhoto(f);
      await storageFetch(PHOTO_BUCKET+'/'+moi.id+'.jpg',{method:'POST',headers:{'Content-Type':'image/jpeg','x-upsert':'true','cache-control':'no-cache'},body:b});
      const d=await supaFetch('/rest/v1/rpc/maj_photo',{method:'POST',body:JSON.stringify({p_membre:moi.id,p_presente:true})});
      if(d)_photos[moi.id+'@'+d]=Promise.resolve(URL.createObjectURL(b));
      majMoi({photo_maj:d||new Date().toISOString()});setPMsg({t:'success',m:'Photo enregistrée.'});
    }catch(ex){setPMsg({t:'warn',m:'Photo non enregistrée : '+(ex.message||'réessayez plus tard.')});}
    setPBusy(false);
  };
  const retirer=async()=>{
    if(!window.confirm('Retirer votre photo ?'))return;
    setPMsg(null);setPBusy(true);
    try{
      await storageFetch(PHOTO_BUCKET+'/'+moi.id+'.jpg',{method:'DELETE'}).catch(ex=>{if(ex.status!==404&&ex.status!==400)throw ex;});
      await supaFetch('/rest/v1/rpc/maj_photo',{method:'POST',body:JSON.stringify({p_membre:moi.id,p_presente:false})});
      majMoi({photo_maj:null});setPMsg({t:'success',m:'Photo retirée.'});
    }catch(ex){setPMsg({t:'warn',m:'Impossible de retirer la photo : '+(ex.message||'réessayez plus tard.')});}
    setPBusy(false);
  };
  return(
    <div className="card">
      <div className="photo-zone">
        <PhotoAvatar m={moi} size={72}/>
        <div className="photo-btns">
          <label className={`btn btn-secondary btn-sm${pBusy||archive?' disabled':''}`}>
            <Icon n="user" size="sm"/>{pBusy?'Envoi…':moi.photo_maj?'Changer la photo':'Ajouter une photo'}
            <input type="file" accept="image/*" onChange={choisir} disabled={pBusy||archive} style={{display:'none'}}/>
          </label>
          {moi.photo_maj&&<button className="btn btn-secondary btn-sm" onClick={retirer} disabled={pBusy||archive}>Retirer</button>}
        </div>
      </div>
      {pMsg&&<div style={{marginTop:10}}><Alert type={pMsg.t}>{pMsg.m}</Alert></div>}
      <form onSubmit={enregistrer} style={{marginTop:14}}>
        <div className="field"><label htmlFor="mb-tel">Mon contact (téléphone)</label>
          <input id="mb-tel" type="tel" inputMode="tel" autoComplete="tel" placeholder="+237 6XX XX XX XX" value={tel} onChange={e=>setTel(e.target.value)} disabled={archive}/></div>
        <div className="field"><label htmlFor="mb-tel2">Second numéro (facultatif)</label>
          <input id="mb-tel2" type="tel" inputMode="tel" autoComplete="off" placeholder="+237 6XX XX XX XX" value={tel2} onChange={e=>setTel2(e.target.value)} disabled={archive}/></div>
        <button className="btn btn-primary btn-block" disabled={busy||archive}><Icon n="phone" size="sm"/>{busy?'Enregistrement…':'Enregistrer mon contact'}</button>
        {msg&&<div style={{marginTop:12}}><Alert type={msg.t}>{msg.m}</Alert></div>}
      </form>
      <p className="contact-note">Facultatif. Visible seulement par vous et le Bureau, jamais sans connexion. Laissez un champ vide et enregistrez pour retirer ce numéro.</p>
    </div>
  );
}

function EspaceMembre({d,onLogout,onAnnee,onMoi}){
  const moi=d.moi||{};
  const sit=situationMembre(d);
  const [tab,setTab]=useState('situation');
  const [apercu,setApercu]=useState(false);
  const [menu,setMenu]=useState(false);
  const cal=d.calendrier||[];
  const dataCal={calendrier:cal,reunions:cal.map(x=>({mois:x.mois,date_reunion:x.date_reunion}))};
  const next=prochaineAG(dataCal.reunions);
  const ag=cal.find(x=>x.mois===next);
  const TABS=[
    {id:'situation',label:'Situation',icon:'home',titre:'Ma situation'},
    {id:'cotisations',label:'Cotisations',icon:'wallet',titre:'Mes cotisations'},
    {id:'prets',label:'Prêts',icon:'loan',titre:'Mes prêts et impayés'},
    {id:'calendrier',label:'Calendrier',icon:'calendar',titre:'Calendrier et communiqués'},
    {id:'profil',label:'Profil',icon:'user',titre:'Mon profil'},
  ];
  const courant=TABS.find(t=>t.id===tab);
  const aller=(id)=>{setTab(id);setMenu(false);const m=document.querySelector('.app-main');if(m)m.scrollTop=0;};
  const prochaineCarte=ag&&(
    <div className="card mb-communique">
      <div className="mb-cq-k"><Icon n="megaphone" size="sm"/>Communiqué — AG {MOIS[next]} {ANNEE}</div>
      <div className="mb-cq-l"><Icon n="calendar" size="sm"/><span><b>{ag.date_reunion?dateJour(ag.date_reunion):'Date à confirmer par le Bureau'}</b></span></div>
      <div className="mb-cq-l"><Icon n="house" size="sm"/><span>Famille hôte : <b>{ag.famille_nom||'À confirmer'}</b></span></div>
      {ag.lieu&&<div className="mb-cq-l"><Icon n="pin" size="sm"/><span>{ag.lieu}</span></div>}
    </div>
  );
  return(
    <>
    <div className="app-shell mb-shell">
      <BandeauArchive onRetour={onAnnee}/>
      <header className="app-header">
        <div className="hdr-brand">
          <img className="hdr-logo" src="/assets/logo.webp" alt="" width="34" height="34"/>
          <div className="hdr-titles"><div className="hdr-kicker">FABAMA · Espace membre{enArchive()?` · archive ${ANNEE}`:''}</div><div className="hdr-title">{courant.titre}</div></div>
        </div>
        <div className="header-right">
          <ChoixAnnee onChange={onAnnee}/>
          <button className="header-avatar" aria-label="Mon compte" aria-expanded={menu} onClick={()=>setMenu(!menu)}>
            {initialesNom(moi.nom)}
            <div className={`user-dropdown${menu?' open':''}`} onClick={e=>e.stopPropagation()}>
              <p><b>{moi.nom}</b>{moi.code_membre}</p>
              <button onClick={()=>{setMenu(false);onLogout()}}><Icon n="logout" size="sm"/>Déconnexion</button>
            </div>
          </button>
        </div>
      </header>
      <nav className="tabs-nav" aria-label="Navigation de l'espace membre">
        {TABS.map(t=><button key={t.id} className={`tab-btn${tab===t.id?' active':''}`} aria-current={tab===t.id?'page':undefined} onClick={()=>aller(t.id)}><Icon n={t.icon}/>{t.label}</button>)}
      </nav>
      <main className="app-main">
        {tab==='situation'&&(
          <div className="tab-content">
            <div className="mb-hello"><PhotoAvatar m={moi} size={48}/><div><div className="mb-hello-n">{moi.nom}</div><div className="mb-hello-s">{moi.code_membre} · {moi.role||'Membre'} · <span className="chip ok">Actif</span></div></div></div>
            <div className="stats c3">
              <Stat wide label={`Total versé en ${ANNEE}`} value={fmt(sit.verse)} unit="F" tone="brand" icon="wallet" hint={`${sit.moisPayes} AG avec versement`}/>
              <Stat label="Épargne cumulée" value={fmt(sit.epargne)} unit="F" icon="save"/>
              <Stat label="Tontine reçue" value={fmt(sit.tontineRecue)} unit="F" icon="cycle"/>
              <Stat label="Prêts : reste dû" value={fmt(sit.pretsDu)} unit="F" tone={sit.pretsDu?'danger':''} icon="loan"/>
              <Stat label="Impayés antérieurs" value={fmt(sit.impayes)} unit="F" tone={sit.impayes?'danger':''} icon="alert"/>
            </div>
            {sit.tontine.length>0&&<><Sec title="Ma tontine"/><div className="list">{sit.tontine.map(t=>(
              <div className="row" key={t.rang}><div className={`date-block ${t.statut==='Reçu'?'':'gold'}`}><div className="m">Rang</div><div className="d">{t.rang}</div></div>
                <div className="row-main"><div className="row-title">AG de {MOIS[t.rang]} {ANNEE}</div><div className="row-sub">{fmt(t.pot||120000)} F</div></div>
                {t.statut==='Reçu'?<Chip tone="ok" icon="check">Reçu</Chip>:<Chip tone="warn" icon="clock">{t.statut||'À venir'}</Chip>}</div>))}</div></>}
            {prochaineCarte&&<><Sec title="Prochaine AG"/>{prochaineCarte}</>}
            <button className="btn btn-primary btn-block" style={{marginTop:16}} onClick={()=>setApercu(true)}><Icon n="download" size="sm"/>Mon récapitulatif {ANNEE} (PDF)</button>
          </div>
        )}
        {tab==='cotisations'&&(
          <div className="tab-content">
            {(d.cotisations||[]).length===0?<Empty icon="wallet" title="Aucune cotisation" text={`Aucun versement enregistré pour ${ANNEE}.`}/>:
            <div className="list">{(d.cotisations||[]).map(x=>(
              <div className="row mb-coti" key={x.mois}>
                <div className="date-block"><div className="m">{MOIS_COURT[x.mois]}</div><div className="d">AG</div></div>
                <div className="row-main">
                  <div className="row-title">{MOIS[x.mois]} {ANNEE}</div>
                  <div className="row-sub mb-detail">{COTI_VERSE.filter(([k])=>x[k]).map(([k,l])=><span key={k}>{l} {fmt(x[k])}</span>)}
                    {COTI_RECU.filter(([k])=>x[k]).map(([k,l])=><Chip key={k} tone="warn">{l} {fmt(x[k])} F</Chip>)}</div>
                </div>
                <div className="row-right"><Amt v={x.total}/></div>
              </div>))}
              <div className="row mb-total"><div className="row-main"><div className="row-title">Total versé</div></div><div className="row-right"><Amt v={sit.verse}/></div></div>
            </div>}
          </div>
        )}
        {tab==='prets'&&(
          <>
            {sit.prets.length?<TabPrets data={{prets:d.prets,reports:[]}}/>:<div className="tab-content"><Empty icon="check" title="Aucun prêt" text={`Vous n’avez pas de prêt en ${ANNEE}.`}/></div>}
            <div className="tab-content" style={{paddingTop:0}}>
              <Sec title="Impayés des années précédentes"/>
              {(d.reports||[]).filter(r=>(r.reste_a_payer||0)>0).length===0?<Alert type="success">Aucun impayé antérieur.</Alert>:
              <div className="list">{(d.reports||[]).filter(r=>(r.reste_a_payer||0)>0).map((r,i)=>(
                <div className="row" key={i}><div className="row-main"><div className="row-title">{r.type_report} {r.annee_source}</div>
                  <div className="row-sub">dû {fmt(r.montant_du)}{r.penalite?` + pénalité ${fmt(r.penalite)}`:''}{r.montant_rembourse?` · versé ${fmt(r.montant_rembourse)}`:''}</div></div>
                  <div className="row-right"><Amt v={r.reste_a_payer} tone="neg"/></div></div>))}</div>}
            </div>
          </>
        )}
        {tab==='calendrier'&&(
          <>
            {prochaineCarte&&<div className="tab-content" style={{paddingBottom:0}}>{prochaineCarte}
              <div className="card"><div className="mb-cq-k"><Icon n="clipboard" size="sm"/>Ordre du jour</div>
                <ol className="mb-odj">{ORDRE_DU_JOUR.map(o=><li key={o}>{o}</li>)}</ol>
                <p className="note">L’heure et les repères sont précisés dans le communiqué officiel du Bureau.</p></div></div>}
            <TabReception data={dataCal}/>
          </>
        )}
        {tab==='profil'&&(
          <div className="tab-content">
            <div className="card">
              <div className="mb-hello" style={{margin:0}}><PhotoAvatar m={moi} size={48}/><div><div className="mb-hello-n">{moi.nom}</div><div className="mb-hello-s">{moi.role||'Membre'}</div></div></div>
              <dl className="mb-kv"><dt>ID membre</dt><dd>{moi.code_membre}</dd><dt>Statut</dt><dd>Actif</dd><dt>Contact</dt><dd>{[moi.telephone,moi.telephone2].filter(Boolean).map(afficheTel).join(' · ')||'—'}</dd></dl>
              <p className="note">Nom, ID ou statut à corriger ? Signalez-le au Secrétaire général.</p>
            </div>
            <Sec title="Contact et photo"/>
            <ContactPhoto moi={moi} onMoi={onMoi}/>
            <Sec title="Mot de passe"/>
            <MotDePasse moi={moi}/>
            <Sec title="Documents"/>
            <button className="btn btn-secondary btn-block" onClick={()=>setApercu(true)}><Icon n="download" size="sm"/>Situation {ANNEE} — prévisualiser / imprimer</button>
          </div>
        )}
      </main>
      <nav className="bottom-nav" aria-label="Navigation">
        <div className="bottom-nav-items">
          {TABS.map(t=>(
            <button key={t.id} className={`bnav-btn${tab===t.id?' active':''}`} aria-current={tab===t.id?'page':undefined} onClick={()=>aller(t.id)}>
              <span className="bnav-pill"><Icon n={t.icon}/></span><span className="bnav-label">{t.label}</span>
            </button>))}
        </div>
      </nav>
    </div>
      {apercu&&<ApercuDoc titre={`Ma situation ${ANNEE}`} fichier={nomFichier(moi.nom)} onClose={()=>setApercu(false)}><DocSituation moi={moi} d={d} sit={sit}/></ApercuDoc>}
    </>
  );
}

// ─── CLÔTURE DE L'EXERCICE (Secrétaire général) ──────────────────────────────
// Après la dernière AG : archive figée de l'exercice + report des impayés + ouverture du suivant,
// en une seule opération en base (fonction cloturer_exercice). Rien n'est supprimé : l'année clôturée
// reste consultable avec le sélecteur d'année, en lecture seule.
const RESERVES=['FABAMA 1 (Réserve)','FABAMA 2 (Réserve)'];
const vide12=()=>Array.from({length:12},()=>'');
const deMois=(m)=>{const x=String(MOIS[m]||'').toLowerCase();return /^[aeiouéè]/.test(x)?'d’'+x:'de '+x;};
function TabCloture({data,onDone}){
  const {reunions=[],prets=[],membres=[],cotisations=[]}=data;
  const suivant=EXO+1;
  const cle='fabama_cloture_'+EXO;
  const init=()=>{let b=null;try{b=JSON.parse(localStorage.getItem(cle)||'null')}catch(e){}
    return {mise:10000,taux:10,dates:vide12(),rangs:vide12(),accueils:vide12(),exclus:{},penalites:{},...(b||{})};};
  const [f,setF]=useState(init);
  const [etape,setEtape]=useState('form'); // form | confirmer | envoi
  const [msg,setMsg]=useState(null);
  const [xlEnCours,lancerXL]=useExportExcel();
  useEffect(()=>{try{localStorage.setItem(cle,JSON.stringify(f))}catch(e){}},[f]);
  const maj=(k,i,v)=>setF(o=>{const t=[...o[k]];t[i]=v;return {...o,[k]:t};});

  const precedent=EXERCICES.find(x=>x.annee===EXO-1);
  const peutAnnuler=precedent&&precedent.cloture&&!cotisations.length&&!prets.length;
  if(!EXERCICES.length)return <div className="tab-content"><Alert type="warn">La clôture n’est pas encore installée dans la base. Rien à faire de ton côté pour l’instant.</Alert></div>;

  const decTenue=agTenue(reunions,12);
  const sansDate=MOIS.slice(1).filter((m,i)=>!reunions.some(r=>r.mois===i+1&&r.date_reunion));
  const impayes=prets.filter(p=>(p.capital||0)-(p.montant_rembourse||0)>0&&!String(p.statut||'').toLowerCase().startsWith('annul')).map(p=>{
    const solde=(p.capital||0)-(p.montant_rembourse||0);
    const calc=statutPret(p)==='retard'?Math.round(solde*0.10*moisPenalite(p)):0;
    const pen=f.penalites[p.id]!=null&&f.penalites[p.id]!==''?Math.max(0,Number(f.penalites[p.id])||0):calc;
    return {p,solde,calc,pen,garde:!f.exclus[p.id]};
  });
  const reportes=impayes.filter(x=>x.garde);
  const totalReporte=reportes.reduce((s,x)=>s+x.solde+x.pen,0);
  const manquants=[...f.rangs.map((v,i)=>!String(v).trim()?`rang ${i+1}`:null),...f.accueils.map((v,i)=>!String(v).trim()?`accueil de ${MOIS[i+1].toLowerCase()}`:null)].filter(Boolean);
  const pret=decTenue&&!manquants.length&&Number(f.mise)>0;
  const nomsMembres=membres.filter(m=>String(m.statut||'').toLowerCase()==='actif').map(m=>m.nom);

  const telechargerSauvegarde=()=>{
    const blob=new Blob([JSON.stringify({exercice:EXO,exporte_le:new Date().toISOString(),...data},null,1)],{type:'application/json'});
    const u=URL.createObjectURL(blob);const a=document.createElement('a');a.href=u;a.download=`FABAMA_Sauvegarde_${EXO}.json`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),5000);
  };
  const cloturer=async()=>{
    setEtape('envoi');setMsg(null);
    try{
      const r=await supaFetch('/rest/v1/rpc/cloturer_exercice',{method:'POST',body:JSON.stringify({p:{annee:EXO,mise_par_rang:Number(f.mise),taux:Number(f.taux),
        dates:f.dates.map(d=>d||''),rangs:f.rangs.map(v=>String(v).trim()),accueils:f.accueils.map(v=>String(v).trim()),
        reports:reportes.map(x=>({pret_id:x.p.id,penalite:x.pen}))}})});
      try{localStorage.removeItem(cle)}catch(e){}
      window.alert(`Exercice ${r&&r.cloture||EXO} clôturé et archivé. Exercice ${r&&r.ouvert||suivant} ouvert.`);
      onDone&&onDone();
    }catch(e){setMsg({type:'danger',t:'Clôture refusée : '+(e&&e.message||e)+'. Rien n’a été modifié.'});setEtape('form');}
  };
  const annuler=async()=>{
    if(!window.confirm(`Annuler la clôture de ${EXO-1} ? L’exercice ${EXO} (rangs, accueils, dates) sera retiré et ${EXO-1} redeviendra l’exercice ouvert.`))return;
    try{await supaFetch('/rest/v1/rpc/annuler_cloture',{method:'POST',body:'{}'});onDone&&onDone();}
    catch(e){setMsg({type:'danger',t:'Annulation refusée : '+(e&&e.message||e)});}
  };

  return(
    <div className="tab-content">
      <p className="intro">Après la dernière AG de {EXO}, clôture l’exercice : tout {EXO} est archivé tel quel (rien n’est supprimé), les impayés choisis sont reportés, et {suivant} s’ouvre. {EXO} restera consultable avec le sélecteur d’année, en lecture seule.</p>
      {msg&&<Alert type={msg.type}>{msg.t}</Alert>}
      {peutAnnuler&&<div className="card"><b>Clôture de {EXO-1}</b><p style={{fontSize:13,color:'var(--muted)',margin:'6px 0 12px'}}>Tant que rien n’est saisi en {EXO}, tu peux annuler la clôture de {EXO-1}.</p>
        <button className="btn btn-secondary btn-block" onClick={annuler}><Icon n="left" size="sm"/>Annuler la clôture de {EXO-1}</button></div>}

      <Sec title={`1. Vérifications ${EXO}`}/>
      <div className="card">
        {decTenue?<Alert type="success">L’AG de décembre {EXO} est tenue.</Alert>:<Alert type="warn">L’AG de décembre {EXO} n’est pas encore tenue (date à enregistrer dans Communiqué, puis attendre le jour de l’AG). Tu peux déjà remplir ce formulaire : il est gardé sur ce téléphone.</Alert>}
        {sansDate.length>0&&<p style={{fontSize:13,color:'var(--muted)',marginTop:8}}>AG sans date en {EXO} : {sansDate.join(', ')}.</p>}
        <p style={{fontSize:13,margin:'10px 0'}}>Garde une copie sur ton téléphone avant de clôturer :</p>
        <div className="form-row">
          <button className="btn btn-secondary" disabled={xlEnCours} onClick={()=>lancerXL('synthese',data)}><Icon n="download" size="sm"/>{xlEnCours?'Export…':`Synthèse ${EXO} (Excel)`}</button>
          <button className="btn btn-secondary" onClick={telechargerSauvegarde}><Icon n="save" size="sm"/>Sauvegarde complète</button>
        </div>
      </div>

      <Sec title={`2. Impayés ${EXO} à reporter en ${suivant}`}/>
      {impayes.length===0?<Alert type="success">Aucun prêt {EXO} non soldé.</Alert>:
      <div className="list">
        {impayes.map(({p,solde,calc,pen,garde})=>(
          <div className="row" key={p.id} style={{flexWrap:'wrap'}}>
            <input type="checkbox" checked={garde} aria-label={`Reporter le prêt de ${p.membre_nom}`} onChange={e=>setF(o=>({...o,exclus:{...o.exclus,[p.id]:!e.target.checked}}))}/>
            <div className="row-main"><div className="row-title">{p.membre_nom}</div>
              <div className="row-sub">Prêt pris en {String(MOIS[p.mois_emprunt]||'').toLowerCase()} · reste {fmt(solde)} F{calc?` · pénalité calculée ${fmt(calc)} F`:''}</div></div>
            <div className="field" style={{width:120,margin:0}}><label htmlFor={`pen-${p.id}`}>Pénalité</label>
              <input id={`pen-${p.id}`} type="number" min="0" step="50" inputMode="numeric" value={f.penalites[p.id]!=null?f.penalites[p.id]:calc} disabled={!garde} onChange={e=>setF(o=>({...o,penalites:{...o.penalites,[p.id]:e.target.value}}))}/></div>
          </div>))}
      </div>}
      {impayes.length>0&&<p style={{fontSize:13,margin:'8px 2px'}}>{reportes.length} prêt{reportes.length>1?'s':''} reporté{reportes.length>1?'s':''} : <b>{fmt(totalReporte)} F</b> (capital restant + pénalité arrêtée). Les pénalités sont recalculées jusqu’à la cassation ; vérifie-les après l’AG de décembre.</p>}

      <Sec title={`3. Exercice ${suivant}`}/>
      <div className="card">
        <div className="form-row">
          <div className="field"><label htmlFor="cl-mise">Mise par rang (F)</label><input id="cl-mise" type="number" min="1" inputMode="numeric" value={f.mise} onChange={e=>setF(o=>({...o,mise:e.target.value}))}/></div>
          <div className="field"><label htmlFor="cl-taux">Intérêt des prêts (%)</label><input id="cl-taux" type="number" min="0" max="100" inputMode="decimal" value={f.taux} onChange={e=>setF(o=>({...o,taux:e.target.value}))}/></div>
        </div>
        <p style={{fontSize:12.5,color:'var(--muted)',margin:'4px 0 12px'}}>Cagnotte de tontine : {fmt((Number(f.mise)||0)*12)} F par AG. Rang 1 = AG de janvier. Les dates vides se fixeront plus tard dans Communiqué.</p>
        <button className="btn btn-secondary btn-block" style={{marginBottom:12}} onClick={()=>setF(o=>{
          const rangs=o.rangs.map((v,i)=>String(v).trim()?v:(((data.tontine||[]).find(t=>t.rang===i+1)||{}).beneficiaire_nom||''));
          const accueils=o.accueils.map((v,i)=>String(v).trim()?v:hoteDe(data,i+1));
          return {...o,rangs,accueils};})}><Icon n="copy" size="sm"/>Reprendre l’ordre et les accueils de {EXO}</button>
        <p style={{fontSize:12,color:'var(--muted)',margin:'-6px 0 12px'}}>Remplit seulement les cases vides ; tu peux ensuite tout modifier.</p>
        <datalist id="cl-noms">{[...nomsMembres,...RESERVES].map(n=><option key={n} value={n}/>)}</datalist>
        <datalist id="cl-familles">{[...nomsMembres,'LIBRE'].map(n=><option key={n} value={n}/>)}</datalist>
        {MOIS.slice(1).map((m,i)=>(
          <div key={i} style={{borderTop:'1px solid var(--line2)',padding:'10px 0'}}>
            <div style={{fontWeight:600,fontSize:13.5,marginBottom:6}}>AG {deMois(i+1)} {suivant}</div>
            <div className="form-row">
              <div className="field" style={{margin:0}}><label htmlFor={`cl-r${i}`}>Rang {i+1} (bénéficiaire)</label><input id={`cl-r${i}`} list="cl-noms" value={f.rangs[i]} onChange={e=>maj('rangs',i,e.target.value)} placeholder="Nom du membre"/></div>
              <div className="field" style={{margin:0}}><label htmlFor={`cl-a${i}`}>Famille d’accueil</label><input id={`cl-a${i}`} list="cl-familles" value={f.accueils[i]} onChange={e=>maj('accueils',i,e.target.value)} placeholder="Famille ou LIBRE"/></div>
            </div>
            <div className="field" style={{margin:'8px 0 0'}}><label htmlFor={`cl-d${i}`}>Date (facultatif)</label><input id={`cl-d${i}`} type="date" lang="fr" value={f.dates[i]} onChange={e=>maj('dates',i,e.target.value)}/></div>
          </div>))}
      </div>

      <Sec title="4. Clôturer"/>
      <div className="card">
        {manquants.length>0&&<p style={{fontSize:13,color:'var(--muted)',marginBottom:10}}>À remplir : {manquants.slice(0,6).join(', ')}{manquants.length>6?` et ${manquants.length-6} autre(s)`:''}.</p>}
        {etape==='form'&&<button className="btn btn-primary btn-block" disabled={!pret} onClick={()=>setEtape('confirmer')}><Icon n="lock" size="sm"/>Clôturer {EXO} et ouvrir {suivant}</button>}
        {etape!=='form'&&<>
          <Alert type="warn">Tu vas : archiver {EXO} ({cotisations.length} lignes de cotisations, {prets.length} prêts, {reunions.length} AG) ; reporter {reportes.length} impayé{reportes.length>1?'s':''} pour {fmt(totalReporte)} F ; ouvrir {suivant} avec 12 rangs à {fmt(Number(f.mise)||0)} F. Ensuite {EXO} ne se modifie plus depuis l’appli. Tu pourras annuler tant que rien n’est saisi en {suivant}.</Alert>
          <div className="form-row" style={{marginTop:12}}>
            <button className="btn btn-secondary" disabled={etape==='envoi'} onClick={()=>setEtape('form')}>Retour</button>
            <button className="btn btn-danger" disabled={etape==='envoi'} onClick={cloturer}>{etape==='envoi'?'Clôture…':'Confirmer la clôture'}</button>
          </div></>}
      </div>
    </div>
  );
}

function App(){
  const [auth,setAuth]=useState(null);
  const [role,setRole]=useState(null);
  const [profil,setProfil]=useState(null);      // résultat de statut_compte (bureau / membre)
  const [membre,setMembre]=useState(null);      // données personnelles du membre connecté
  const [loginMsg,setLoginMsg]=useState('');
  const [activeTab,setActiveTab]=useState('dashboard');
  const [data,setData]=useState({membres:[],reunions:[],tontine:[],prets:[],cotisations:[],reports:[],paiementsReports:[],calendrier:[],synthese:[]});
  const [loading,setLoading]=useState(true);
  const [offline,setOffline]=useState(!navigator.onLine);
  const [perime,setPerime]=useState(null); // date du dernier chargement réussi quand l'écran montre une copie locale

  useEffect(()=>{
    const on=()=>setOffline(false);const off=()=>setOffline(true);
    window.addEventListener('online',on);window.addEventListener('offline',off);
    return()=>{window.removeEventListener('online',on);window.removeEventListener('offline',off)};
  },[]);

  // Restauration de session : déterminer le profil depuis la base AVANT
  // de charger un espace. Un membre ne doit jamais être aiguillé vers le Bureau
  // au simple motif que le profil React n'a pas encore été restauré.
  useEffect(()=>{
    let actif=true;
    const restaurer=async()=>{
      try{
        const {data:d,error}=await supa.auth.getUser();
        if(error)throw error;
        if(!actif)return;
        if(!d?.user){setLoading(false);return;}

        const p=await statutCompte();
        if(!actif)return;

        if(p?.type==='membre'&&p.statut==='actif'&&!p.mdp_provisoire){
          setAuth(d.user);setProfil(p);
          await loadMembre();
          return;
        }
        if(p?.type==='bureau'&&BUREAU_ROLES.some(x=>x.role===p.role)){
          setAuth(d.user);setProfil(p);
          await loadData(d.user);
          return;
        }

        // Compte inactif, profil inconnu ou mot de passe provisoire :
        // ne pas ouvrir un espace par défaut. Le parcours de connexion
        // reprendra les contrôles et, si nécessaire, le changement de mot de passe.
        await supa.auth.signOut();
        if(!actif)return;
        setAuth(null);setProfil(null);setMembre(null);setRole(null);
        setLoginMsg(p?.type==='membre'&&p.statut!=='actif'?MSG_INACTIF:'Veuillez vous reconnecter pour vérifier votre compte.');
        setLoading(false);
      }catch(ex){
        if(!actif)return;
        console.error('Restauration de session FABAMA impossible:',ex);
        setAuth(null);setProfil(null);setMembre(null);setRole(null);
        setLoginMsg('Vérification de session impossible. Vérifiez votre connexion puis reconnectez-vous.');
        setLoading(false);
      }
    };
    restaurer();
    return()=>{actif=false;};
  },[]);

  const loadData=async(user,{silent=false}={})=>{
    if(!silent)setLoading(true); // rafraîchissement discret après un enregistrement : l'écran reste affiché
    try{
      await chargerExercice();
      const [m,r,t,p,cots,rep,cal,payments,remboursements]=await Promise.all([
        supaFetch('/rest/v1/membres?select=*&order=nom.asc').catch(()=>null),
        supaFetch('/rest/v1/reunions?select=*&annee=eq.'+ANNEE+'&order=mois.asc').catch(()=>null),
        supaFetch('/rest/v1/tontine?select=*&annee=eq.'+ANNEE+'&order=rang.asc').catch(()=>null),
        supaFetch('/rest/v1/prets?select=*&annee=eq.'+ANNEE+'').catch(()=>null),
        supaFetch('/rest/v1/cotisations?select=mois,inscription,secours,timbres,epargne,loto,tontine_versee,remboursement,interets,emprunt,aide,frais_collation,total,membres(nom)&annee=eq.'+ANNEE+'&order=mois.asc').catch(()=>null),
        supaFetch('/rest/v1/reports_impayes?select=*').catch(()=>null),
        supaFetch('/rest/v1/calendrier_reception?select=*&annee=eq.'+ANNEE+'&order=mois.asc').catch(()=>null),
        supaFetch('/rest/v1/paiements_reports?select=*&order=created_at.desc').catch(()=>null),
        supaFetch('/rest/v1/remboursements_prets?select=*&order=date_paiement.desc').catch(()=>null),
      ]);
      // Normaliser cotisations : ajouter membre_nom depuis le join
      const cotsNorm=(cots||[]).map(c=>({...c,membre_nom:c.membres?.nom||''}));
      // get role
      const bureau=await supaFetch(`/rest/v1/bureau?select=role&id=eq.${_userId}`).catch(()=>[]);
      setRole(bureau?.[0]?.role||'membre');
      const fresh={membres:m||[],reunions:r||[],tontine:t||[],prets:p||[],cotisations:cotsNorm,reports:rep||[],paiementsReports:payments||[],remboursementsPrets:remboursements||[],calendrier:cal||[],synthese:[],_maj:new Date().toISOString(),_charge:{prets:Array.isArray(p),reports:Array.isArray(rep),paiementsReports:Array.isArray(payments),remboursementsPrets:Array.isArray(remboursements)}};
      // Repli hors ligne : dernier chargement réussi, gardé sur l'appareil du membre connecté (effacé à la déconnexion)
      const ok=[m,r,t,p,cots,rep,cal,payments,remboursements].every(x=>Array.isArray(x));
      if(ok){try{localStorage.setItem(cacheKey(),JSON.stringify(fresh))}catch(e){}majDatesAG(fresh.reunions);setData(fresh);setPerime(null);}
      else{let c=null;try{c=JSON.parse(localStorage.getItem(cacheKey())||'null')}catch(e){}majDatesAG((c||fresh).reunions);setData(c||fresh);setPerime(c?(c._maj||'inconnue'):'aucune');}
      return ok;
    }catch(e){console.error(e);return false}
    finally{setLoading(false)}
  };

  // Espace membre : uniquement les lignes que la base (RLS) autorise pour ce compte
  const loadMembre=async()=>{
    setLoading(true);
    await chargerExercice();
    const q=(p,o)=>supaFetch(p,o).catch(()=>null);
    const [m,cots,p,rep,t,cal]=await Promise.all([
      q('/rest/v1/membres?select=id,nom,telephone,telephone2,photo_maj,role,statut,code_membre'),
      q('/rest/v1/cotisations?select=mois,inscription,secours,timbres,epargne,loto,tontine_versee,remboursement,interets,emprunt,aide,frais_collation,total&annee=eq.'+ANNEE+'&order=mois.asc'),
      q('/rest/v1/prets?select=*&annee=eq.'+ANNEE+''),
      q('/rest/v1/reports_impayes?select=*'),
      q('/rest/v1/tontine?select=rang,beneficiaire_nom,statut,date_paiement,pot&annee=eq.'+ANNEE+'&order=rang.asc'),
      q('/rest/v1/rpc/membre_calendrier',{method:'POST',body:enArchive()?JSON.stringify({p_annee:ANNEE}):'{}'}),
    ]);
    const moi=(m||[])[0];
    if(!moi||moi.statut!=='actif'){logout(m?MSG_INACTIF:'Connexion impossible. Vérifiez votre accès internet puis réessayez.');setLoading(false);return;}
    majDatesAG(cal);
    setMembre({moi,cotisations:cots||[],prets:p||[],reports:rep||[],tontine:t||[],calendrier:cal||[]});
    setLoading(false);
  };
  const login=(p)=>{supa.auth.getUser().then(({data:d})=>{if(d?.user){setLoginMsg('');setAuth(d.user);setProfil(p||null);if(p&&p.type==='membre')loadMembre();else loadData(d.user);}})};
  const logout=(msg)=>{try{localStorage.removeItem(cacheKey())}catch(e){}ANNEE_VUE=null;setPerime(null);supa.auth.signOut();setAuth(null);setRole(null);setProfil(null);setMembre(null);setActiveTab('dashboard');setLoginMsg(typeof msg==='string'?msg:'')};

  // ── Hooks supplémentaires (avant tout return conditionnel) ──
  const [showUserMenu,setShowUserMenu]=useState(false);
  const [showMore,setShowMore]=useState(false);

  if(!auth)return <Login onLogin={login} message={loginMsg}/>;
  if(profil&&profil.type==='membre')return (loading||!membre)?<Loading/>:<EspaceMembre d={membre} onLogout={logout} onAnnee={loadMembre} onMoi={(p)=>setMembre(x=>x?{...x,moi:{...x.moi,...p}}:x)}/>;

  const impayes167k=(data.reports||[]).some(r=>(r.reste_a_payer||0)>0);

  const TABS=[
    {id:'dashboard',label:'Accueil',icon:'home',titre:'Accueil'},
    {id:'membres',label:'Membres',icon:'users',titre:'Membres'},
    {id:'tontine',label:'Tontine',icon:'cycle',titre:'Tontine'},
    {id:'prets',label:'Prêts',icon:'loan',titre:'Prêts'},
    {id:'reunions',label:'Réunions',icon:'calendar',titre:'Réunions'},
    {id:'detail',label:'Saisie AG',icon:'clipboard',titre:'Saisie AG'},
    {id:'synthese',label:'Synthèse',icon:'chart',titre:'Synthèse'},
    {id:'reports',label:'Impayés',icon:'alert',titre:'Impayés'},
    {id:'reception',label:'Réception',icon:'house',titre:'Réception'},
    {id:'communique',label:'Communiqué',icon:'megaphone',titre:'Communiqué'},
    {id:'cloture',label:'Clôture',icon:'lock',titre:"Clôture de l'exercice"},
  ].filter(t=>enArchive()?!['detail','communique','cloture'].includes(t.id):(t.id!=='cloture'||role==='Secrétaire général'));
  const courant=TABS.find(t=>t.id===activeTab)||TABS[0];
  const changerAnnee=()=>{setActiveTab('dashboard');loadData(auth);};
  const BNAV=enArchive()?['dashboard','membres','prets','reunions']:['dashboard','membres','prets','detail'];
  const MORE_TABS=TABS.filter(t=>!BNAV.includes(t.id));
  const pretsRetard=(data.prets||[]).some(p=>statutPret(p)==='retard');
  const aller=(id)=>{setActiveTab(id);setShowMore(false);setShowUserMenu(false);const m=document.querySelector('.app-main');if(m)m.scrollTop=0;};

  const initiales=(_userEmail||'SG').split('@')[0].slice(0,2).toUpperCase();

  return(
    <>
      <div className="app-shell">
      {offline&&<div className="offline-banner">Hors ligne · dernières données enregistrées</div>}
      <BandeauArchive onRetour={changerAnnee}/>
      {!offline&&perime&&<div className="offline-banner" role="alert">Chiffres non à jour{perime!=='aucune'&&perime!=='inconnue'?` (dernier chargement le ${new Date(perime).toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})})`:''} · <button style={{background:'none',border:'none',color:'inherit',textDecoration:'underline',padding:0,font:'inherit',cursor:'pointer'}} onClick={()=>loadData(auth)}>Recharger</button></div>}

      {/* ── En-tête : identité + titre de l'écran ── */}
      <header className="app-header">
        <div className="hdr-brand">
          <img className="hdr-logo" src="/assets/logo.webp" alt="" width="34" height="34"/>
          <div className="hdr-titles"><div className="hdr-kicker">FABAMA · {ANNEE}{enArchive()?' · archive':''}</div><div className="hdr-title">{courant.titre}</div></div>
        </div>
        <div className="header-right">
          <ChoixAnnee onChange={changerAnnee}/>
          {impayes167k&&<button className="header-icon" title="Impayés à recouvrer" aria-label="Voir les impayés" onClick={()=>aller('reports')}><Icon n="wallet"/><span className="dot"/></button>}
          <button className="header-avatar" aria-label="Mon compte" aria-expanded={showUserMenu} onClick={()=>setShowUserMenu(!showUserMenu)}>
            {initiales}
            <div className={`user-dropdown${showUserMenu?' open':''}`} onClick={e=>e.stopPropagation()}>
              <p><b>{role&&role!=='membre'?role:'Membre'}</b>{_userEmail}</p>
              <button onClick={()=>{setShowUserMenu(false);logout()}}><Icon n="logout" size="sm"/>Déconnexion</button>
            </div>
          </button>
        </div>
      </header>

      {/* ── Navigation latérale (ordinateur) ── */}
      <nav className="tabs-nav" aria-label="Navigation principale">
        {TABS.map((t,i)=>(
          <React.Fragment key={t.id}>
            {i===5&&<div className="nav-group">Gestion</div>}
            <button className={`tab-btn${activeTab===t.id?' active':''}`} aria-current={activeTab===t.id?'page':undefined} onClick={()=>aller(t.id)}><Icon n={t.icon}/>{t.label}</button>
          </React.Fragment>
        ))}
      </nav>

      {/* ── Contenu scrollable ── */}
      <main className="app-main">
      {loading?<Loading/>:(
        <>
          {activeTab==='dashboard'&&<TabDashboard data={data} setActiveTab={setActiveTab}/>}
          {activeTab==='membres'&&<TabMembres data={data} role={role}/>}
          {activeTab==='tontine'&&<TabTontine data={data}/>}
          {activeTab==='prets'&&<TabPrets data={data} role={role} onSaved={()=>loadData(auth,{silent:true})}/> }
          {activeTab==='reunions'&&<TabReunions data={data}/>}
          {activeTab==='cloture'&&<TabCloture data={data} onDone={()=>{ANNEE_VUE=null;setActiveTab('dashboard');loadData(auth);}}/>}
          {activeTab==='detail'&&!enArchive()&&<TabDetailAG data={data} onSaved={()=>loadData(auth,{silent:true})}/>}
          {activeTab==='synthese'&&<TabSynthese data={data}/>}
          {activeTab==='reports'&&<TabReports data={data} role={role} onSaved={()=>loadData(auth,{silent:true})}/>}
          {activeTab==='reception'&&<TabReception data={data}/>}
          {activeTab==='communique'&&!enArchive()&&<TabCommunique data={data} role={role} onSaved={()=>loadData(auth,{silent:true})}/>}
        </>
      )}
      </main>

      {/* ── Navigation bas (mobile) + panneau « Plus » ── */}
      {showMore&&<div className="sheet-overlay" onClick={()=>setShowMore(false)}/>}
      {showMore&&(
        <div className="sheet" role="dialog" aria-label="Autres écrans">
          <div className="sheet-grab"/>
          <div className="sheet-title">Autres écrans</div>
          <div className="sheet-grid">
            {MORE_TABS.map(t=>(
              <button key={t.id} className={`sheet-item${activeTab===t.id?' active':''}`} onClick={()=>aller(t.id)}>
                <span className="sq"><Icon n={t.icon}/></span>{t.label}
              </button>
            ))}
          </div>
        </div>
      )}
      <nav className="bottom-nav" aria-label="Navigation">
        <div className="bottom-nav-items">
          {BNAV.map(id=>{const t=TABS.find(x=>x.id===id);return(
            <button key={id} className={`bnav-btn${activeTab===id&&!showMore?' active':''}`} aria-current={activeTab===id?'page':undefined} onClick={()=>aller(id)}>
              <span className="bnav-pill"><Icon n={t.icon}/></span>
              <span className="bnav-label">{t.label}</span>
              {id==='prets'&&pretsRetard&&<span className="bnav-badge"/>}
            </button>);})}
          <button className={`bnav-btn${showMore||MORE_TABS.some(t=>t.id===activeTab)?' active':''}`} aria-expanded={showMore} onClick={()=>setShowMore(!showMore)}>
            <span className="bnav-pill"><Icon n="more"/></span>
            <span className="bnav-label">Plus</span>
          </button>
        </div>
      </nav>
      </div>
    </>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<App/>);
