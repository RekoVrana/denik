/* ============================================================
   DENÍK STAVEB — Rekonstrukce Vrána s.r.o.
   Ostrá verze v1 (Etapy 1+2+jádro 3 dle MASTER_PLAN_v4 + dodatky #30–37)
   PWA + Firebase (Auth, Firestore offline) + Google Drive přes Apps Script
   ============================================================ */
/* Cislo verze: zvednout pri KAZDEM nasazeni. Ukazuje se v hlavicce
   a na prihlasovaci obrazovce, aby slo na telefonu poznat, jestli uz
   dorazila nova verze — bez toho se to nedalo zjistit vubec. */
const VERZE = '1. 12. 2026 a';   /* MUSI SEDET s obsahem verze.txt — jinak si appka donekonecna hlasi vlastni aktualizaci */

'use strict';
const CFG = window.VRANA_CONFIG;
const CONFIGURED = CFG.firebase.apiKey !== 'VYPLNIT';

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = t => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/>/g, '&gt;');
/* Text vkladany DOVNITR onclick="fn('…')" musi projit JS-escapem, ne esc().
   esc() dela z apostrofu &#39; — prohlizec ho pred spustenim JS dekoduje zpet
   na ' a uzavre retezec: jmeno fotky jako x');alert(1);// pak spusti kod
   u vedeni i u investora na portalu. Tady se apostrof zpetlomitkuje (a NECHA
   jako '), navic se escapuji jen &"<> pro bezpecnost atributu. */
/* Hledani bez ohledu na diakritiku a velikost pismen: nikdo nepise
   "Postolka" s hackem a "Valecko" s carkou, kdyz neco rychle hleda. */
function bezDiakritiky(t) {
  return String(t == null ? '' : t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}
function jsAttr(t) {
  return String(t == null ? '' : t)
    .replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n')
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
const DAYS = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];
const DAYS2 = ['NE', 'PO', 'ÚT', 'ST', 'ČT', 'PÁ', 'SO'];
function isoToday() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function fmtISO(iso) { if (!iso) return '—'; const [y, m, d] = iso.split('-').map(Number); return d + '. ' + m + '. ' + y; }
function fmtISOFull(iso) { if (!iso) return '—'; const [y, m, d] = iso.split('-').map(Number); const dt = new Date(y, m - 1, d); return DAYS[dt.getDay()] + ' ' + d + '. ' + m + '. ' + y; }
function dchipOf(iso) { const [y, m, d] = iso.split('-').map(Number); const dt = new Date(y, m - 1, d); return [DAYS2[dt.getDay()], d + '.' + m + '.']; }
function fmtTs(ts) { if (!ts) return '—'; const d = ts.toDate ? ts.toDate() : new Date(ts); return d.getDate() + '. ' + (d.getMonth() + 1) + '. ' + d.getFullYear() + ' ' + d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); }
/* POZOR: hodina MUSI mit vedouci nulu. Drive se ukladalo "7:31" a razeni
   podle textu pak davalo "16:00" PRED "7:00" (jednicka je pred sedmickou),
   takze kdo prisel pred 10:00 a odesel po 10:00, zustal navzdy "v praci". */
function nowTime() { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
/* Klic pro razeni pichnuti: LOGICKY cas udalosti (datum + cas), ne cas
   zapisu do databaze. Rucne doplneny zaznam (zapomenuty prichod od vedeni)
   ma cas zapisu klidne o den pozdeji nez udalost — razeni podle zapisu pak
   potkalo Odchod pred Prichodem: den vysel na nulu a mobil tvrdil "jsi
   porad v praci". Casy se scitaji jako CISLA, takze stara chyba "16:00"
   pred "7:00" (textove razeni bez vedouci nuly) se vratit nemuze. */
function attKey(a) {
  const t = String((a && a.time) || '0:0').split(':').map(Number);
  const d = new Date((a && a.date) || '1970-01-01');
  return (d.getTime() / 1000) + (t[0] || 0) * 3600 + (t[1] || 0) * 60;
}
/* Cas zapisu — jen ROZHODCI pri shode na stejnou minutu (dve pichnuti ve
   stejne minute). Bez serveroveho casu jde o cerstvy lokalni zapis, ktery
   jeste neprosel serverem — tedy nejnovejsi. */
function attZapsano(a) {
  if (a && a.createdAt && a.createdAt.seconds) return a.createdAt.seconds + (a.createdAt.nanoseconds || 0) / 1e9;
  return Number.MAX_SAFE_INTEGER;
}
function attCmp(a, b) { return (attKey(a) - attKey(b)) || (attZapsano(a) - attZapsano(b)); }
function daysBetween(isoA, isoB) { return Math.round((new Date(isoB) - new Date(isoA)) / 86400000); }
/* Posun data POCITAT CELE V UTC: parsovani 'RRRR-MM-DD' je UTC pulnoc,
   ale setDate() pracoval v mistnim case — pres zmenu letniho casu se tak
   ztratil den a harmonogram kreslil 29. brezen dvakrat. */
function shiftISO(iso, days) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
function kc(n) { return (Math.round(n) || 0).toLocaleString('cs-CZ'); }
function fmtH(h) { const m = Math.round((h || 0) * 60); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0') + ' h'; }
function uid8() { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (let i = 0; i < 22; i++) s += a[Math.floor(Math.random() * a.length)]; return s; }
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2800); }
function ini(u) { return ((u.jmeno || '?')[0] + ((u.prijmeni || '')[0] || '')).toUpperCase(); }
function fullName(u) { return (u.jmeno || '') + ' ' + (u.prijmeni || ''); }
function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000, toR = x => x * Math.PI / 180;
  const dLat = toR(lat2 - lat1), dLon = toR(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toR(lat1)) * Math.cos(toR(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

/* ---------- aktualizace aplikace ----------
   Nainstalovana PWA si drzi starou verzi, dokud service worker nedostane
   novou. Uzivatel by jinak musel mazat ikonu z plochy a pridavat znovu.
   Proto: appka si novou verzi hleda sama (pri otevreni, pri navratu z pozadi
   a jednou za pul hodiny) a nabidne ji pruhem dole. Plus tlacitko ⟳ v hlavicce. */
function updBar() {
  const el = document.getElementById('updbar');
  if (!el) return;
  el.innerHTML = S.updateReady ? `<div class="updbar">
    <span style="font-size:20px">🔄</span>
    <div style="flex:1"><b>Je hotová nová verze</b><small>Aktualizace trvá pár vteřin.</small></div>
    <button class="btn amber sm" onclick="aktualizovatApp()">Aktualizovat</button>
    <button class="btn dark sm" onclick="S.updateReady=false;updBar()">Později</button>
  </div>` : '';
}
/* Po aktualizaci se aplikace nacte znovu a bez tehle pameti by vzdycky
   skocila na nastenku (Marco 25. 9. 2026: „rad bych aby me to aktualizovalo
   jen misto kde se nachazim"). Ulozi se jen to, KDE clovek byl — zadna
   data. Pamet zije v sessionStorage, tedy jen do zavreni karty, a vezme se
   jen pro stejneho prihlaseneho cloveka. */
const MISTO_KLICE = ['view', 'detail', 'projDetailId', 'projDetailTab', 'nastenkaTab', 'osobaId', 'osobaTab',
  'ukolyView', 'harmoTab', 'harmoPosun', 'orgFilter', 'mobTab', 'workerProject', 'subProject', 'prohlizenaStavba', 'denikDen', 'pasekPosun'];
function zapamatujMisto() {
  try {
    const m = { uid: S.authUser ? S.authUser.uid : null, scrollY: window.scrollY || 0 };
    MISTO_KLICE.forEach(k => { m[k] = S[k]; });
    sessionStorage.setItem('vranaMisto', JSON.stringify(m));
  } catch (e) {}
}
function obnovMisto() {
  let m = null;
  try { m = JSON.parse(sessionStorage.getItem('vranaMisto') || 'null'); sessionStorage.removeItem('vranaMisto'); } catch (e) {}
  if (!m || !S.authUser || m.uid !== S.authUser.uid) return;
  MISTO_KLICE.forEach(k => { if (m[k] !== undefined) S[k] = m[k]; });
  setTimeout(() => window.scrollTo(0, m.scrollY || 0), 400);
}
/* Odkaz z upozorneni: most posila ./#ukol=ID (viz most-upozorneni.gs a
   sw.js). Ukoly dorazi az po prihlaseni a nacteni z databaze, proto se id
   jen zapamatuje a okno ukolu se otevre pri prvnim prekresleni, ktere ten
   ukol uz zna (render). Do 27. 10. 2026 tuhle cast nikdo nenapsal — tuknuti
   na upozorneni proto konci na domovske strance (nahlasil Marco). */
function prectiOdkazUkolu() {
  const h = location.hash || '';
  /* z Denniho reportu otevreneho samostatne: #ukol-novy=<json> (hash na server nejde) */
  const q = /#poptavka-nova=([^&]+)/.exec(h);
  if (q) {
    try { S.poptavkaZReportuCeka = JSON.parse(decodeURIComponent(q[1])); } catch (e) { S.poptavkaZReportuCeka = null; }
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    return;
  }
  const n = /#ukol-novy=([^&]+)/.exec(h);
  if (n) {
    try { S.ukolZReportuCeka = JSON.parse(decodeURIComponent(n[1])); } catch (e) { S.ukolZReportuCeka = null; }
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    return;
  }
  const m = /#ukol=([A-Za-z0-9_-]+)/.exec(h);
  if (!m) return;
  S.otevritUkol = m[1];
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
}
window.addEventListener('hashchange', () => { prectiOdkazUkolu(); render(); });
function otevriUkolZOdkazu() {
  if (S.poptavkaZReportuCeka && S.authState === 'in' && S.me && jsemVedeni()) { const d = S.poptavkaZReportuCeka; S.poptavkaZReportuCeka = null; S.view = 'poptavky'; poptavkaZReportu(d); return; }
  if (S.ukolZReportuCeka && S.authState === 'in' && S.me) { const d = S.ukolZReportuCeka; S.ukolZReportuCeka = null; ukolZReportu(d); return; }
  if (!S.otevritUkol || S.authState !== 'in') return;
  const t = S.tasks.find(x => x.id === S.otevritUkol); if (!t) return;
  const id = S.otevritUkol; S.otevritUkol = null;
  ukolModal(id);
}
async function aktualizovatApp() {
  if (S.updating) return;
  S.updating = true; render();
  /* NEJDRIV overit, ze server opravdu odpovida. Na wifi bez internetu se
     drive smazala ulozena aplikace a teprve potom se ji nepodarilo stahnout
     — zustala bila obrazovka a neslo ani pichnout dochazku, dokud se
     nevratil signal. */
  try {
    const zk = await fetch('verze.txt?ts=' + Date.now(), { cache: 'no-store' });
    const txt = (await zk.text()).trim();
    if (!zk.ok || !txt || txt.length > 40 || txt.indexOf('<') >= 0) throw new Error('spatna odpoved');
  } catch (e) {
    S.updating = false; S.updateReady = false; updBar(); render();
    await oznam('Teď to nejde — telefon sice hlásí připojení, ale k serveru se nedovolá.\n\n'
      + 'Aplikaci jsem nechal, jak byla, ať můžeš dál píchat docházku. Zkus to znovu, až budeš mít signál.');
    return;
  }
  try {
    /* Service worker rovnou odhlasit — po nacteni se zaregistruje znovu
       a cerstvy. "Jemna" aktualizace pres reg.update() nechavala na Macu
       bezet stary a aplikace zustavala zamrzla na stare verzi. */
    if (navigator.serviceWorker) {
      const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
      for (const r of regs) await r.unregister().catch(() => {});
    }
    if (window.caches) {
      const klice = await caches.keys();
      await Promise.all(klice.map(k => caches.delete(k)));
    }
  } catch (e) { /* i kdyz se neco nepovede, stejne zkusime nacist znovu */ }
  zapamatujMisto();
  // cache-busting parametr — iOS umi byt hodne tvrdohlave
  const u = new URL(location.href);
  u.searchParams.set('v', String(Date.now()).slice(-8));
  location.replace(u.toString());
}
/* Majak verze: malicky soubor verze.txt se meni s kazdym nasazenim.
   Hlidani pres service worker totiz zabere JEN kdyz se zmeni sw.js —
   a ten se meni vzacne. Zmena samotne aplikace tak drive zadne
   "je nova verze" nevyvolala a telefony zustavaly na stare. */
async function zkontrolujVerzi() {
  if (!navigator.onLine) return;               // offline srovnani nema smysl
  try {
    const r = await fetch('verze.txt?ts=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const v = (await r.text()).trim();
    /* Na wifi bez internetu (nebo kdyz servis vrati stranku misto souboru)
       prisla misto verze cela HTML stranka — appka ji vzala jako "nova verze"
       a nabizela aktualizaci, ktera nemela co stahnout. Bereme jen kratky
       radek bez znacek. */
    if (!v || v.length > 40 || v.indexOf('<') >= 0) return;
    if (v !== VERZE) { S.updateReady = true; updBar(); render(); }
  } catch (e) { /* bez site apod. — zkusi se to znovu za chvili */ }
}

function hlidatAktualizace(reg) {
  S.swReg = reg;
  if (reg.waiting && navigator.serviceWorker.controller) { S.updateReady = true; updBar(); }
  reg.addEventListener('updatefound', () => {
    const novy = reg.installing;
    if (!novy) return;
    novy.addEventListener('statechange', () => {
      if (novy.state === 'installed' && navigator.serviceWorker.controller) { S.updateReady = true; updBar(); }
    });
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { reg.update().catch(() => {}); zkontrolujVerzi(); }
  });
  setInterval(() => { reg.update().catch(() => {}); zkontrolujVerzi(); }, 10 * 60 * 1000);
  zkontrolujVerzi();
}

/* ---------- instalace na plochu ---------- */
const UA = navigator.userAgent || '';
const JE_IOS = /iPad|iPhone|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const JE_IOS_CHROME = JE_IOS && /CriOS|FxiOS|EdgiOS/.test(UA);
const JE_ANDROID = /Android/.test(UA);
function jeNaPlose() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}
/* Android/desktop Chrome nabidne skutecnou instalaci pres tuhle udalost.
   iOS ji neumi — tam musime ukazat postup rucne. */
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installPrompt = e; render(); });
window.addEventListener('appinstalled', () => { S.installPrompt = null; toast('Nainstalováno na plochu ✓'); render(); });

async function pridatNaPlochu() {
  if (S.installPrompt) {                       // Android / desktop Chrome
    S.installPrompt.prompt();
    try { await S.installPrompt.userChoice; } catch (e) {}
    S.installPrompt = null; render(); return;
  }
  if (JE_IOS_CHROME) {
    modal(`<h3>📲 Přidat Deník na plochu</h3>
      <div class="howto">
        <div class="note" style="margin-top:0">V Chromu na iPhonu to spolehlivě nejde. Otevři si Deník
        v <b>Safari</b> — tam to je na dvě ťuknutí a aplikace pak funguje líp (celá obrazovka, vlastní povolení polohy).</div>
        <ol>
          <li>Zkopíruj odkaz tlačítkem níž</li>
          <li>Otevři <b>Safari</b> a vlož ho do adresního řádku</li>
          <li>Ťukni na <span class="k">Sdílet ⬆️</span> dole uprostřed</li>
          <li>Sjeď dolů na <span class="k">Přidat na plochu</span> → <span class="k">Přidat</span></li>
        </ol>
      </div>
      <div class="aprv"><button class="btn amber" onclick="kopirovatOdkaz()">📋 Zkopírovat odkaz</button>
      <button class="btn ghost" onclick="closeModal()">Zavřít</button></div>`);
    return;
  }
  if (JE_IOS) {
    modal(`<h3>📲 Přidat Deník na plochu</h3>
      <div class="howto">Bude z toho ikona jako u normální aplikace — otevře se na celou obrazovku.
        <ol>
          <li>Ťukni na <span class="k">Sdílet ⬆️</span> dole uprostřed obrazovky</li>
          <li>Sjeď v nabídce dolů na <span class="k">Přidat na plochu</span></li>
          <li>Vpravo nahoře <span class="k">Přidat</span></li>
        </ol>
      </div>
      <div class="aprv"><button class="btn amber" onclick="closeModal()">Rozumím</button></div>`);
    return;
  }
  modal(`<h3>📲 Přidat Deník na plochu</h3>
    <div class="howto">
      <ol>
        <li>Otevři nabídku prohlížeče — <span class="k">⋮</span> ${JE_ANDROID ? 'vpravo nahoře' : 'nebo ikona instalace v adresním řádku'}</li>
        <li>Vyber <span class="k">${JE_ANDROID ? 'Přidat na plochu' : 'Nainstalovat aplikaci'}</span></li>
        <li>Potvrď <span class="k">Přidat</span></li>
      </ol>
    </div>
    <div class="aprv"><button class="btn amber" onclick="closeModal()">Rozumím</button></div>`);
}
function kopirovatOdkaz() {
  const url = location.origin + location.pathname;
  if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => toast('Odkaz zkopírován ✓'), () => toast(url));
  else toast(url);
}

/* ---------- firebase init ---------- */
let db = null, auth = null;
if (CONFIGURED) {
  firebase.initializeApp(CFG.firebase);
  db = firebase.firestore();
  db.enablePersistence({ synchronizeTabs: true }).catch(() => {});
  auth = firebase.auth();
}
const FV = () => firebase.firestore.FieldValue.serverTimestamp();

/* ============ PODÍVAT SE OČIMA — pojistka proti zápisu ============
   Vedeni se muze divat na obrazovku kohokoli z lidi (nahledStart). Zustava
   pritom prihlasene samo za sebe, jen appka kresli cizi obrazovku. Kazdy
   zapis by tedy sel pod jmenem vedeni, ale s udaji toho druheho — to nesmi
   nastat. Proto se v tomhle rezimu zablokuje zapis do databaze na jednom
   miste, u knihovny samotne: at uz tlacitko vola set, update, delete, add,
   davku nebo transakci, nic neprojde a clovek dostane hlasku. Je to
   spolehlivejsi nez hlidat kazde tlacitko zvlast. */
let _nahledToastKdy = 0;
function nahledToast() {
  const ted = Date.now(); if (ted - _nahledToastKdy < 1500) return; _nahledToastKdy = ted;
  toast('👁 Jen se díváš — za ' + (S.nahled && S.nahled.cil ? fullName(S.nahled.cil) : 'něj') + ' se nic nezapisuje');
}
function nahledZablokovano() {
  nahledToast();
  const e = new Error('Režim „podívat se očima" — nic se nezapisuje'); e.code = 'nahled';
  return Promise.reject(e);
}
if (CONFIGURED) {
  const f = firebase.firestore;
  const obal = (proto, nazev) => {
    const puv = proto[nazev];
    proto[nazev] = function () { return (typeof S !== 'undefined' && S.nahled) ? nahledZablokovano() : puv.apply(this, arguments); };
  };
  ['set', 'update', 'delete'].forEach(n => obal(f.DocumentReference.prototype, n));
  obal(f.CollectionReference.prototype, 'add');
  obal(f.WriteBatch.prototype, 'commit');
  const puvTx = db.runTransaction.bind(db);
  db.runTransaction = function () { return S.nahled ? nahledZablokovano() : puvTx.apply(db, arguments); };
}

/* ---------- state ---------- */
const S = {
  portalToken: new URLSearchParams(location.search).get('p'),
  authUser: null, meAuth: null, me: null, roster: [], appCfg: null,
  users: [], projects: [], entries: [], tasks: [], attendance: [], poptavky: [], sazby: {}, zadosti: [],
  portal: null, portalFeed: [], portalDocs: [],
  /* Kolik zapisu portal ukazuje. Na pulrocni stavbe jich je pres sto a
     investor otevira portal skoro vzdy v telefonu — nekonecny sloupec
     fotek by zabil i to, kvuli cemu prisel: co je noveho. */
  portalZobrazeno: 10,
  /* admin-only tajnosti (S2/S4/S5): tokeny portalu, kontakty lidi a interni
     poznamky bydli v samostatnych kolekcich, ktere cte jen vedeni */
  portaly: {}, kontakty: {}, entriesInterni: {},
  view: 'nastenka', nastenkaTab: 'prehled', tickety: [], adminFilter: null, detail: null,
  nahled: null,   /* vedeni se diva ocima nekoho jineho: { puvodni: {...}, cil: user } */
  projDetailId: null, projDetailTab: 'info', newUserType: null, editUserId: null, newUserActive: null, newUserHod: null,
  ukolyView: 'seznam', orgFilter: 'vse', taskFormOpen: false, attFormOpen: false,
  /* odpovedi u ukolu (viz sekce ODPOVEDI U UKOLU): vedeni je ma vsechny
     naraz, parta jen pro prave rozbaleny ukol */
  odpovedi: {}, odpSleduji: null, odpUnsub: null, odpEdit: null, odpReagujNa: null, odpHistorie: {},
  ukolFiltrPid: '', ukolFiltrResp: '', ukolPredloha: null, ukolModalId: null, ukolHledat: '', ukolHotoveVse: false,
  ukolSoubory: [], usVyber: null,   // soubory u noveho ukolu; otevreny vyber z podkladu
  zavozy: [], zavozFoto: null, zavozSoubory: [], zavozUkazDovezene: false, zavozFormOpen: false,   // zavozy: co na stavbe chybi (viz sekce ZAVOZY)
  hlaseni: [], subProject: null, subPocet: 1, subOdchodOpen: false, subZaznam: '',
  podkladyStav: null, podkladyCesta: [], podkladyPid: null, poznamky: [], poznamkaEdit: null, entryEdit: null,
  poznamkyProjekt: '', poznamkyHledat: '',
  taskFoto: [],
  klice: [],
  /* karta cloveka (viz sekce KARTA CLOVEKA): kdo je otevreny, ktera zalozka
     a ktery mesic. Vyplacene dny a poznamky k lidem cte jen vedeni. */
  harmoTab: 'stavby', harmoPosun: 0,
  osobaId: null, osobaTab: 'hodiny', osobaMesic: null,
  vyplaty: [], pozOsob: [], pozOsobForm: false, pozOsobEdit: null, uzHledat: '',
  /* galerie fotek (viz sekce GALERIE FOTEK): filtry a kolik dlazdic uz kreslime */
  fgFrom: '', fgTo: '', fgProj: null, fgAutor: '', fgZobrazeno: 60,
  fotkyStavby: [], fsDraft: [], fsPracuje: false,   // fotky ke stavbe bez zapisu
  fsPick: new Set(), fsPickVse: false,                // fotky ke stavbe vybrane do rozepsaneho zapisu
  portalSync: null,        // prubeh srovnavani slozky pro investora
  denikDen: null,          // vybrany den na pasku nad zapisy
  pasekScroll: null,       // null = otevri na dnesku
  pasekPosun: 0,           // o kolik dni zpatky je vysek pasku (0 = konci dneskem)
  pasekNacita: false,
  repWorkers: [], repProjects: [], repLoaded: false, repFrom: isoToday().slice(0, 8) + '01', repTo: isoToday(),
  workerProject: null, draftPhotos: [], draftAtts: [], uploading: 0, signFor: null, tplOpen: false,
  loginMode: 'teren', loginWorker: null, loginHledani: null,
  pushToken: (function () { try { return localStorage.getItem('vranaPush'); } catch (e) { return null; } })(),
  pushPracuje: false, pushChyba: '',
  online: navigator.onLine, unsub: [],
  searchQ: '', geoHits: [], geoLabel: null, loginMsg: null, myPos: null, posAsked: false, checking: null, installPrompt: null, swReg: null, updateReady: false, updating: false,
  frontaPocet: 0, frontaSelhalo: [], frontaPrubeh: null, frontaPozadi: 0, orgZobrazeno: 40, mobTab: 'dnes', mojeMesic: null, prohlizenaStavba: null
};
window.addEventListener('online', () => { S.online = true; render(); });
window.addEventListener('offline', () => { S.online = false; render(); });

/* ---------- pamet rozepsanych formularu ----------
   render() prekresluje celou obrazovku a deje se to pri KAZDE zmene v databazi
   — staci, aby nekdo v terenu pichnul prichod. Bez tohohle by kazdemu, kdo
   prave pise, zmizel rozepsany text: zapis do deniku, zneni pro investora,
   novy ukol. Proto se pred prekreslenim obsah policek schova a po nem vrati,
   vcetne kurzoru. Po uspesnem ulozeni se pamet toho formulare zahodi
   (zapomen...), aby se ulozeny text nevracel do prazdneho formulare. */
const FORMMEM = {};
function pamatovatelne(el) {
  return el && el.id && el.type !== 'file' && el.type !== 'button' && el.type !== 'submit';
}
function schovatFormulare() {
  const root = $('#root'); if (!root) return;
  root.querySelectorAll('input[id],textarea[id],select[id]').forEach(el => {
    if (!pamatovatelne(el)) return;
    FORMMEM[el.id] = (el.type === 'checkbox' || el.type === 'radio') ? el.checked : el.value;
  });
  const a = document.activeElement;
  FORMMEM.__fokus = (a && a.id && root.contains(a) && pamatovatelne(a)) ? a.id : null;
  FORMMEM.__kurzor = null;
  if (a && FORMMEM.__fokus) { try { FORMMEM.__kurzor = [a.selectionStart, a.selectionEnd]; } catch (e) {} }
}
function vratitFormulare() {
  const root = $('#root'); if (!root) return;
  root.querySelectorAll('input[id],textarea[id],select[id]').forEach(el => {
    if (!pamatovatelne(el) || !(el.id in FORMMEM)) return;
    const v = FORMMEM[el.id];
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = !!v;
    else if (el.value !== v) el.value = v;
  });
  const f = FORMMEM.__fokus;
  if (!f) return;
  const el = document.getElementById(f);
  if (!el) return;
  try {
    el.focus({ preventScroll: true });
    if (FORMMEM.__kurzor && el.setSelectionRange) el.setSelectionRange(FORMMEM.__kurzor[0], FORMMEM.__kurzor[1]);
  } catch (e) {}
}
/* Po ulozeni musi zmizet i to, co je jeste v policku na obrazovce — jinak by
   ho hned pri dalsim prekresleni schovatFormulare() zase nacetlo zpatky
   a ulozeny text by se vratil do prazdneho formulare. */
function zapomen(...ids) {
  ids.forEach(i => {
    delete FORMMEM[i];
    const el = document.getElementById(i);
    if (!el || !pamatovatelne(el)) return;
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = el.defaultChecked;
    else if (el.tagName !== 'SELECT') el.value = el.defaultValue || '';
  });
}
function zapomenVse() { Object.keys(FORMMEM).forEach(k => { delete FORMMEM[k]; }); }

/* ---------- data listeners ---------- */
function clearSubs() { S.unsub.forEach(u => { try { u(); } catch (e) {} }); S.unsub = []; if (S.odpUnsub) { try { S.odpUnsub(); } catch (e) {} } S.odpUnsub = null; S.odpSleduji = null; S.odpovedi = {}; }
function listen(col, target, opts) {
  let q = db.collection(col);
  if (opts && opts.where) opts.where.forEach(w => q = q.where(...w));
  S.unsub.push(q.onSnapshot(snap => {
    const zive = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (opts && opts.okno) {
      /* Kolekce s 30dennim oknem (viz OKNO_DNU): snapshot je pravda jen
         UVNITR okna. Kompletni nahrada pole by zahodila rucne dotazene
         starsi zaznamy (report, tisk deniku) — proto se sleva, viz slozOkno(). */
      S.zivyOkno[target] = zive;
      slozOkno(target);
    } else {
      S[target] = zive;
      if (opts && opts.sort) S[target].sort(opts.sort);
    }
    if (opts && opts.pak) opts.pak();
    render();
  }, err => console.warn('listener ' + col, err)));
}
/* Cteni, ktere jednou zopakuje, kdyz ho databaze odmitne proto, ze jeste
   nezna prihlaseneho uzivatele. Jina odmitnuti propousti dal — ta znamenaji
   skutecne chybejici opravneni a nemaji se zamlcovat. */
async function ctiSPokusem(cti, prodleva) {
  try { return await cti(); }
  catch (e) {
    if (e && e.code === 'permission-denied') {
      await new Promise(r => setTimeout(r, prodleva || 700));
      return await cti();
    }
    throw e;
  }
}
const taskSort = (a, b) => (a.term || '').localeCompare(b.term || '');
function listenMojeUkoly() {
  /* POZOR na zavod: profil (S.me) se nacita az PO spusteni posluchacu,
     takze tady jeste nemusi byt. users_auth (S.meAuth) uz nacteny je
     a userDocId nese — jinak ukoly mlcky zustaly prazdne do restartu. */
  const mid = (S.meAuth && S.meAuth.userDocId) || (S.me && S.me.id) || '__nikdo__';
  const casti = { prideleno: [], zadal: [], spolu: [] };
  const slozit = () => {
    const mapa = new Map();
    casti.prideleno.concat(casti.zadal, casti.spolu).forEach(t => mapa.set(t.id, t));
    S.tasks = [...mapa.values()].sort(taskSort);
    render();
  };
  [['respId', 'prideleno'], ['zadalId', 'zadal']].forEach(([pole, kam]) => {
    S.unsub.push(db.collection('tasks').where(pole, '==', mid).onSnapshot(snap => {
      casti[kam] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      slozit();
    }, err => console.warn('ukoly/' + pole, err)));
  });
  /* Ukoly, kde jsem jeden z vice odpovednych (respIds). Treti dotaz, protoze
     Firestore neumi „respId == ja NEBO ja v respIds" v jednom. */
  S.unsub.push(db.collection('tasks').where('respIds', 'array-contains', mid).onSnapshot(snap => {
    casti.spolu = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    slozit();
  }, err => console.warn('ukoly/respIds', err)));
}

/* ---------- kolik dat drzime naživo ----------
   Firestore uctuje kazdy precteny zaznam. Kdyz aplikace pri kazdem otevreni
   stahovala celou historii, rostla cena s kazdym dnem provozu — za rok by
   jedno otevreni stalo pres 4 000 cteni a bezplatny strop 50 000/den by
   doslo po jedenacti otevrenich. Proto zive sledujeme jen posledni mesic.
   Starsi data se dotahuji, az kdyz si o ne nekdo rekne (report za minuly
   mesic). POZOR: bez toho dotahovani by report za starsi obdobi tise
   ukazal nuly — a to je podklad pro vyplaty. */
const OKNO_DNU = 30;
function oknoOd() { return shiftISO(isoToday(), -OKNO_DNU); }

/* ---- slevani ziveho okna s dotazenym archivem ----
   Starsi zaznamy dotazene na pozadani (report, tisk deniku) drive zily
   primo v S.attendance / S.entries — jenze kazdy dalsi snapshot (kdokoli
   pichl prichod, vedeni cokoli schvalilo) pole kompletne nahradil a dotazene
   zaznamy beze stopy zahodil. A protoze si S.dotazeno pamatuje "uz stazeno",
   podruhe se nedotahly → report za minuly mesic ukazal nuly (podklad vyplat).
   Proto dotazene zaznamy ziji ve vlastnim archivu a po kazdem snapshotu se
   k oknu prikladaji znovu. Snapshot zustava pravdou UVNITR okna (smazane
   zmizi, upravene se obnovi), archiv doplnuje jen zaznamy PRED oknem. */
const OKNO_SORT = {
  entries: (a, b) => (b.date || '').localeCompare(a.date || '') || (((b.createdAt && b.createdAt.seconds) || 0) - (((a.createdAt && a.createdAt.seconds) || 0))),
  attendance: (a, b) => attCmp(b, a)
};
S.archiv = S.archiv || { attendance: new Map(), entries: new Map() };
S.zivyOkno = S.zivyOkno || {};        // posledni zivy snapshot kazde okenni kolekce
S.pendingZive = S.pendingZive || [];  // zapisy cekajici na schvaleni, bez ohledu na okno (viz startData)
function slozOkno(target) {
  const okno = S.zivyOkno[target] || [];
  const mam = new Set(okno.map(d => d.id));
  const vysledek = okno.slice();
  const od = oknoOd();
  (S.archiv[target] || new Map()).forEach((d, id) => {
    /* jen zaznamy pred oknem — uvnitr okna je pravdou snapshot,
       smazane se nesmi z archivu krisit */
    if (!mam.has(id) && (d.date || '') < od) { vysledek.push(d); mam.add(id); }
  });
  if (target === 'entries') S.pendingZive.forEach(d => {
    if (!mam.has(d.id)) { vysledek.push(d); mam.add(d.id); }
  });
  S[target] = vysledek;
  if (OKNO_SORT[target]) S[target].sort(OKNO_SORT[target]);
}
/* Dotazene starsi zaznamy jdou do archivu a hned se slejou do S[target].
   Kdyz zivy posluchac jeste nevystrelil (start bez signalu), primichaji se
   postaru primo — archiv je srovna pri prvnim snapshotu. */
function archivujDotazene(target, docs) {
  docs.forEach(d => S.archiv[target].set(d.id, d));
  if (S.zivyOkno[target]) slozOkno(target);
  else {
    const mam = new Set(S[target].map(x => x.id));
    docs.forEach(d => { if (!mam.has(d.id)) S[target].push(d); });
    if (OKNO_SORT[target]) S[target].sort(OKNO_SORT[target]);
  }
}

/* Uz dotazene starsi useky, at se totez nestahuje dvakrat.
   (Dotazene zaznamy drzi archiv vyse, takze "uz stazeno" plati trvale —
   snapshot je uz nezahazuje.) */
S.dotazeno = S.dotazeno || [];
async function dotahniDochazku(from, to) {
  if (!from || !to || from > to) return;
  if (from >= oknoOd()) return;                       // uz to mame naživo
  const klic = from + '..' + to;
  if (S.dotazeno.includes(klic)) return;
  S.dotahuji = true; render();
  try {
    const snap = await db.collection('attendance')
      .where('date', '>=', from).where('date', '<=', to).get();
    archivujDotazene('attendance', snap.docs.map(d => ({ id: d.id, ...d.data() })));
    S.dotazeno.push(klic);
  } catch (e) {
    toast('Starší docházku se nepodařilo načíst: ' + dbErrText(e));
  }
  S.dotahuji = false; render();
}

/* Fotky u ukolu jsou docasne — po vyrizeni nemaji hodnotu a jen by
   plnily databazi. Den po odskrtnuti (dokud jde vraceni, mazat nesmime)
   je vedeni pri startu potichu uklidi. */
async function uklidFotekUkolu() {
  try {
    const snap = await db.collection('tasks').where('stav', '==', 'hotovo').get();
    const dnes = isoToday();
    let uklizeno = 0;
    for (const d of snap.docs) {
      const t = d.data();
      if (!(t.photos || []).length) continue;
      /* Mazat jen s prokazatelne prosslou lhutou: hotovoDne existuje
         a je starsi nez dnes. Ukol bez hotovoDne se NEuklizi — radsi
         fotka navic v databazi nez nevratne smazana. */
      if (!t.hotovoDne || t.hotovoDne >= dnes) continue;    // jeste jde vratit
      for (const f of t.photos) await db.collection('fotonahledy').doc(f.id).delete().catch(() => {});
      await db.collection('tasks').doc(d.id).update({ photos: [] }).catch(() => {});
      if (++uklizeno >= 20) break;                           // po davkach, at start nezdrzi
    }
  } catch (e) { console.warn('uklid fotek ukolu', e); }
}

/* ============ TICKETY ============
   Kdokoli z aplikace nahlasi, ze neco nefunguje, nebo navrhne zlepseni.
   Vedeni tickety vidi vsechny, vyrizuje je (s volitelnou odpovedi,
   kterou autor uvidi) a maze. Zadal Marco 28. 8. 2026. */
function ticketDialog() {
  const moje = S.tickety.filter(t => S.authUser && t.authUid === S.authUser.uid);
  modal(`<h3>💬 Nahlásit / navrhnout</h3>
    <label>O co jde?</label>
    <select id="tic-typ">
      <option value="chyba">🐞 Něco nefunguje</option>
      <option value="napad">💡 Nápad na zlepšení / novou funkci</option>
    </select>
    <label>Popiš to *</label>
    <textarea id="tic-text" placeholder="Co se stalo, kde v aplikaci, co jsi čekal…"></textarea>
    <div class="aprv"><button class="btn amber" onclick="odeslatTicket()">📤 Odeslat</button>
      <button class="btn ghost" onclick="closeModal()">Zavřít</button></div>
    ${moje.length ? `<h4 style="margin-top:14px">Moje hlášení</h4>
      ${moje.map(t => `<div class="urow" style="align-items:flex-start"><span>${t.typ === 'chyba' ? '🐞' : '💡'}</span>
        <div><b>${esc((t.text || '').slice(0, 70))}${(t.text || '').length > 70 ? '…' : ''}</b><br>
          <span class="muted">${fmtISO(t.date)} · </span>${t.stav === 'vyrizeno' ? '<span class="badge b-ok">vyřízeno</span>' : '<span class="badge b-wait">čeká</span>'}
          ${t.odpoved ? `<br><span class="muted">Odpověď: ${esc(t.odpoved)}</span>` : ''}</div></div>`).join('')}` : ''}`);
}
async function odeslatTicket() {
  const text = $('#tic-text').value.trim();
  if (!text) { toast('Popiš, o co jde'); return; }
  try {
    await db.collection('tickety').add({
      typ: $('#tic-typ').value, text, autorId: S.me ? S.me.id : '', autorJmeno: fullName(S.me || {}),
      authUid: S.authUser.uid, stav: 'novy', date: isoToday(), time: nowTime(), createdAt: FV()
    });
    closeModal(); toast('Odesláno — díky! ✓');
  } catch (e) { toast('Nepovedlo se odeslat: ' + dbErrText(e)); }
}
async function ticketVyridit(id) {
  const odpoved = await zeptejSe('Vyřídit ticket', 'Odpověď pro autora je nepovinná — uvidí ji u svého hlášení.', '', true);
  if (odpoved === null) return;
  await db.collection('tickety').doc(id).update({ stav: 'vyrizeno', odpoved: odpoved.trim() })
    .then(() => toast('Vyřízeno ✓')).catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}
/* Vyrizeno omylem, nebo se vada vratila — ticket musi jit otevrit zpatky.
   Odpoved se maze, patrila k minulemu kolu; jinak by autor videl "ceka"
   a pod tim odpoved, ktera uz neplati. */
async function ticketZnovuOtevrit(id) {
  if (!await potvrd('Otevřít ticket znovu?\n\nVrátí se mezi čekající a dosavadní odpověď se smaže.', 'Otevřít znovu')) return;
  await db.collection('tickety').doc(id).update({ stav: 'novy', odpoved: firebase.firestore.FieldValue.delete() })
    .then(() => toast('Ticket je zase mezi čekajícími ✓')).catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}
async function ticketSmazat(id) {
  if (!await potvrd('Smazat ticket?')) return;
  await db.collection('tickety').doc(id).delete().catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}
function nastenkaTickety() {
  /* Vyrizene se sbaluji — jinak seznam jen roste a to, co doopravdy ceka,
     se v nem ztrati. Radek je pro oba stavy stejny, lisi se jen tlacitko. */
  const cekaji = S.tickety.filter(t => t.stav !== 'vyrizeno');
  const hotove = S.tickety.filter(t => t.stav === 'vyrizeno');
  const radek = t => `<div class="urow" style="align-items:flex-start"><span style="font-size:17px">${t.typ === 'chyba' ? '🐞' : '💡'}</span>
      <div><b>${esc(t.text || '')}</b><br>
        <span class="muted">${esc(t.autorJmeno || '')} · ${fmtISO(t.date)} ${t.time || ''}</span>
        ${t.odpoved ? `<br><span class="muted">Odpověď: ${esc(t.odpoved)}</span>` : ''}</div>
      <span style="margin-left:auto;white-space:nowrap">${t.stav === 'vyrizeno'
        ? `<span class="badge b-ok">vyřízeno</span> <button class="btn ghost sm" onclick="ticketZnovuOtevrit('${t.id}')">↩ Otevřít znovu</button>`
        : `<button class="btn ok sm" onclick="ticketVyridit('${t.id}')">✓ Vyřídit</button>`}
        <span class="lnk" style="font-size:12px;margin-left:8px" onclick="ticketSmazat('${t.id}')">✕</span></span>
    </div>`;
  return `<main><div class="card">
    <h3>💬 Tickety od lidí <span class="muted" style="font-weight:400">— chyby a nápady</span></h3>
    ${cekaji.map(radek).join('') || (hotove.length
      ? '<div class="muted">Nic nečeká — všechno je vyřízené.</div>'
      : '<div class="empty">Zatím žádné tickety. Lidi je posílají tlačítkem 💬 v hlavičce.</div>')}
    ${hotove.length ? `<div class="aprv" style="margin-top:10px">
      <button class="btn ghost sm" onclick="S.ticketyHotoveOpen=!S.ticketyHotoveOpen;render()">✓ Vyřízené (${hotove.length}) ${S.ticketyHotoveOpen ? '▲' : '▼'}</button></div>
      ${S.ticketyHotoveOpen ? hotove.map(radek).join('') : ''}` : ''}
  </div></main>`;
}

function startData() {
  const role = S.meAuth.role; // 'admin' | 'worker' | 'sub'
  /* Cerstve prihlaseni = cerstve slozky slevani; jinak by po odhlaseni
     a prihlaseni jineho uctu zustaly slozene zaznamy z minule seance. */
  S.archiv = { attendance: new Map(), entries: new Map() };
  S.zivyOkno = {}; S.pendingZive = [];
  /* admin-only tajnosti zacinaji prazdne — po odhlaseni admina nesmi
     zustat v pameti pro dalsi prihlaseni jine role */
  S.portaly = {}; S.kontakty = {}; S.entriesInterni = {}; S.vyplaty = []; S.pozOsob = [];
  S.dotazeno = []; S.dotazenoZapisy = []; S.dotazenoTisk = []; S.zapisyOd = null;
  listen('projects', 'projects', { sort: (a, b) => (b.active - a.active) || String(a.cn || a.name).localeCompare(String(b.cn || b.name), 'cs') });
  /* razeni okennich kolekci drzi OKNO_SORT, at je stejne pro snapshot i archiv */
  listen('entries', 'entries', { where: [['date', '>=', oknoOd()]], okno: true });
  /* Ukoly: vedeni vidi vsechny, ostatni jen sve. Pravidla databaze dotaz
     bud cele povoli, nebo cely odmitnou — filtrovat za nas neumi. Proto se
     pracovnik pta dvema dotazy (co mam prideleno / co jsem zadal) a vysledky
     se slozi dohromady. */
  /* POZOR: tohle if/else je jeden celek pro UKOLY — nevkladat mezi ne nic.
     Presne tim tu vznikla chyba: vlozeny blok hlaseni si prisvojil "else"
     a subdodavatelum se ukoly prestaly nacitat uplne. */
  if (role === 'admin') listen('tasks', 'tasks', { sort: taskSort, pak: () => { prevedOdpovedi(); prevedStavyUkolu(); } });
  if (role === 'admin') listenOdpovediVse();
  if (role === 'admin') listen('fotky_stavby', 'fotkyStavby', { where: [['date', '>=', oknoOd()]], sort: (a, b) => (b.date || '').localeCompare(a.date || '') || (((b.createdAt && b.createdAt.seconds) || 0) - ((a.createdAt && a.createdAt.seconds) || 0)) });
  else listenMojeUkoly();
  /* Hlaseni subdodavatelu: vedeni vidi vse (v okne), sub jen svoje. */
  const hlasSort = (a, b) => ((b.date || '') + (b.time || '')).localeCompare((a.date || '') + (a.time || ''));
  if (role === 'admin') listen('hlaseni', 'hlaseni', { where: [['date', '>=', oknoOd()]], sort: hlasSort });
  else if (role === 'sub') listen('hlaseni', 'hlaseni', { where: [['authUid', '==', S.authUser.uid]], sort: hlasSort });
  listen('klice', 'klice', {});
  listenZavozy();
  /* Poznamky: vedeni vidi vsechny, ostatni jen ty sve. Filtrovat musi
     uz dotaz — pravidla umi cely dotaz jen povolit, nebo odmitnout.
     Kazdy klic (vsichni / parta / ja) ma vlastni posluchac a vysledky
     se skladaji dohromady, stejne jako u ukolu. */
  const pzSort = (a, b) => (a.nadpis || '').localeCompare(b.nadpis || '', 'cs');
  /* Vyplacene dny a poznamky k lidem: citlive udaje, posloucha je jen vedeni.
     Po odhlaseni admina se pole vyprazdni o kus vys spolu s ostatnimi
     tajnostmi, aby nezustala v pameti pro dalsi prihlaseni jine role. */
  S.poptavky = [];   /* kontakty klientu — po odhlaseni vedeni nesmi zustat v pameti */
  if (role === 'admin') { listen('vyplaty', 'vyplaty', {}); listen('poznamky_osob', 'pozOsob', {}); }
  S.poptavkyNacteno = false; S.dashObsah = null;
  if (role === 'admin') {
    listen('poptavky', 'poptavky', { pak: () => { S.poptavkyNacteno = true; popZReportuAuto(); } });
    /* obsah Denniho reportu — zdroj poptavek z mailu (popZReportuAuto) */
    S.unsub.push(db.collection('dashboard').doc('content').onSnapshot(d => {
      try { S.dashObsah = d.exists ? JSON.parse(d.data().json) : null; } catch (e) { S.dashObsah = null; }
      popZReportuAuto();
    }, () => {}));
  }
  if (role === 'admin') { listen('poznamky', 'poznamky', { sort: pzSort }); prevedStarePoznamky(); uklidRosterAdminy(); prevedTajnosti(); prevedKontaktyInvestoru(); setTimeout(prevedPortalDokumenty, 3000); uklidTypySubu(); prevedSazbyNaHistorii(); setTimeout(dorovnejPortaly, 6000); }
  else {
    const pzMid = (S.meAuth && S.meAuth.userDocId) || '__nikdo__';
    listenPoznamky(role === 'sub' ? ['vsichni', pzMid] : ['vsichni', 'parta', pzMid]);
  }
  /* tajny klic k mostu — bez nej se soubory z Drive oteviraji postaru
     (pres Google), s nim je vydava most primo aplikaci */
  db.collection('config').doc('tajne').get().then(d => { S.tajne = d.exists ? d.data() : null; }).catch(() => {});
  /* Tickety: kazdy vidi sve, vedeni vsechny. */
  const tsort = (a, b) => ((b.date || '') + (b.time || '')).localeCompare((a.date || '') + (a.time || ''));
  if (role === 'admin') listen('tickety', 'tickety', { sort: tsort });
  else listen('tickety', 'tickety', { where: [['authUid', '==', S.authUser.uid]], sort: tsort });
  /* Smazani lide (smazan: true) zustavaji v databazi kvuli dochazce, zapisum
     a vyplatam, ale v aplikaci nejsou nikde videt — S.users je bez nich,
     userById je najde pro historii. Seznam „smazani" je v Lidech. */
  listen('users', 'usersVse', { sort: (a, b) => (a.prijmeni || '').localeCompare(b.prijmeni || '', 'cs'),
    pak: () => { S.users = S.usersVse.filter(u => !u.smazan); } });
  if (role === 'admin') {
    listen('attendance', 'attendance', { where: [['date', '>=', oknoOd()]], okno: true });
    /* Pending zapisy CELE, bez okna: zapis cekajici na schvaleni dele nez
       mesic by jinak vypadl ze schvalovani i z citace na nastence a nikdo
       by nevedel, ze neco visi. Pendingu je vzdy hrstka, cteni skoro nic
       nestoji. Duplicity s oknem resi slozOkno() podle id. */
    S.unsub.push(db.collection('entries').where('status', '==', 'pending').onSnapshot(s => {
      S.pendingZive = s.docs.map(d => ({ id: d.id, ...d.data() }));
      slozOkno('entries');
      render();
    }, err => console.warn('pending entries', err)));
    setTimeout(uklidFotekUkolu, 8000);
    listen('zadosti', 'zadosti', { sort: (a, b) => (b.date || '').localeCompare(a.date || '') });
    S.unsub.push(db.collection('sazby').onSnapshot(s => { S.sazby = {}; s.docs.forEach(d => S.sazby[d.id] = d.data()); render(); }, () => {}));
    /* admin-only tajnosti (S2/S4/S5): presunuta pole z /projects, /users
       a /entries — ctou se jen tady, v admin vetvi */
    S.unsub.push(db.collection('portaly').onSnapshot(s => { S.portaly = {}; s.docs.forEach(d => S.portaly[d.id] = d.data()); render(); }, () => {}));
    S.unsub.push(db.collection('kontakty').onSnapshot(s => { S.kontakty = {}; s.docs.forEach(d => S.kontakty[d.id] = d.data()); render(); }, () => {}));
    S.unsub.push(db.collection('entries_interni').onSnapshot(s => { S.entriesInterni = {}; s.docs.forEach(d => S.entriesInterni[d.id] = d.data()); render(); }, () => {}));
  } else {
    listen('attendance', 'attendance', { where: [['authUid', '==', S.authUser.uid]], sort: (a, b) => attCmp(b, a) });
    listen('zadosti', 'zadosti', { where: [['authUid', '==', S.authUser.uid]], sort: (a, b) => (b.date || '').localeCompare(a.date || '') });
  }
}
function startPortal() {
  const t = S.portalToken;
  S.unsub.push(db.collection('portals').doc(t).onSnapshot(d => { S.portal = d.exists ? { id: d.id, ...d.data() } : false; render(); }, () => { S.portal = false; render(); }));
  S.unsub.push(db.collection('portals').doc(t).collection('feed').onSnapshot(s => { S.portalFeed = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.date || '').localeCompare(a.date || '')); render(); }, () => {}));
  S.unsub.push(db.collection('portals').doc(t).collection('docs').onSnapshot(s => { S.portalDocs = s.docs.map(d => ({ id: d.id, ...d.data() })); render(); }, () => {}));
}

/* ---------- lookups ---------- */
const proj = id => S.projects.find(p => p.id === id);
/* ---- admin-only tajnosti (S2/S4/S5, audit 28. 8.) ----
   Firestore vraci vzdy CELY dokument — citliva pole nejde skryt pravidlem.
   Proto token portalu, kontakty lidi a interni poznamky bydli ve vlastnich
   admin-only kolekcich (/portaly, /kontakty, /entries_interni) a saha se
   k nim jen pres tyto pomocniky. Ne-adminum vraceji prazdno. */
function tokenPortalu(pid) { return ((S.portaly || {})[pid] || {}).token || null; }
async function tokenPortaluAsync(pid) {
  /* Zavod snapshotu: akce muze prijit driv, nez se kolekce /portaly
     nacte — pak se token docte primo z databaze (jen admin ho smi). */
  const t = tokenPortalu(pid); if (t) return t;
  const d = await db.collection('portaly').doc(pid).get().catch(() => null);
  return d && d.exists ? (d.data().token || null) : null;
}
function interniPozn(eid) { return ((S.entriesInterni || {})[eid] || {}).text || ''; }
function kontaktOsoby(udi) { return (S.kontakty || {})[udi] || {}; }
/* Kontakt na INVESTORA (S4b). Byval ulozeny primo na stavbe — jenze /projects
   cte kazdy prihlaseny vcetne externiho subdodavatele a databaze vydava vzdy
   CELY dokument, takze spolu s nazvem stavby chodil subovi do telefonu i mail
   a telefon klienta. Ted bydli v admin-only /kontakty pod klicem
   „projekt_<id>" — u stavby uz ta pole vubec nejsou. */
function kontaktKlicStavby(pid) { return 'projekt_' + pid; }
function kontaktStavby(pid) { return (S.kontakty || {})[kontaktKlicStavby(pid)] || {}; }
/* Ukol si drzi ID osoby (respId). Drive se ukladalo jen jmeno jako text, takze
   po oprave preklepu v prijmeni ukol osirel a cloveku zmizel z mobilu.
   Jmeno se dal uklada taky — kvuli starym ukolum a kvuli exportu. */
/* Vic odpovednych osob (Marco 3. 11. 2026): ukol nese respIds [id, id…];
   respId zustava jako PRVNI z nich (hlavni), aby stare dotazy, pravidla
   i most dal fungovaly. res = jmena, resp = jmena spojena carkou. */
function respIdsOf(t) {
  if (!t) return [];
  if (Array.isArray(t.respIds) && t.respIds.length) return t.respIds;
  return t.respId ? [t.respId] : [];
}
function jeOdpovedny(t, id) { return !!id && respIdsOf(t).includes(id); }
function respName(t) {
  const ids = respIdsOf(t);
  const jmena = ids.map(id => { const u = userById(id); return u ? fullName(u) : ''; }).filter(Boolean);
  if (jmena.length) return jmena.join(', ');
  return (t && t.resp) || '';
}
/* Vyber osob do formulare: hlavni select (id X-r) + rozbalovaci seznam
   zaskrtavacich policek „další osoby" (name X-dalsi). */
function dalsiOsobyHtml(prefix, lide, vybrane) {
  const v = vybrane || [];
  return `<details style="margin-top:4px" ${v.length ? 'open' : ''}><summary class="lnk muted" style="font-size:12.5px;cursor:pointer">➕ další odpovědné osoby${v.length ? ' (' + v.length + ')' : ''}</summary>
    <div style="display:flex;flex-wrap:wrap;gap:4px 14px;padding:6px 2px;max-height:150px;overflow:auto">
      ${lide.map(u => `<label style="display:inline-flex;align-items:center;gap:5px;font-size:13px;text-transform:none;font-weight:400;margin:0"><input type="checkbox" name="${prefix}-dalsi" value="${u.id}" ${v.includes(u.id) ? 'checked' : ''}>${esc(fullName(u))}</label>`).join('')}
    </div></details>`;
}
/* Precte hlavni osobu + zaskrtnute dalsi; vraci {respId, respIds, res, resp} nebo null. */
function prectiOdpovedne(prefix) {
  const sel = $('#' + prefix + '-r'); const respId = sel ? sel.value : '';
  const ru = userById(respId); if (!respId || !ru) return null;
  const dalsi = [...document.querySelectorAll('input[name="' + prefix + '-dalsi"]:checked')].map(x => x.value).filter(id => id !== respId && userById(id));
  const respIds = [respId, ...dalsi];
  const res = respIds.map(id => fullName(userById(id)));
  return { respId, respIds, res, resp: res.join(', ') };
}
/* Naléhavost úkolu se pozná barevným prouzkem, ne cudnou poznamkou —
   na stavbe se na telefon kouka vterinu, ne minutu. */
/* ============ ZAVOZY — CO NA STAVBE CHYBI ============
   Nakupni seznam stavby (Marco 26. 10. 2026): pracovnik zjisti, ze mu neco
   chybi, napise to jednim radkem (volitelne fotka obalu), a pri dalsim
   zavozu se to doveze. Dva stavy: CHYBI -> DOVEZENO (odskrtne kdokoli,
   typicky ten, kdo to na stavbe prevezme). Vedeni vidi vsechny stavby
   pohromade = plan priste cesty. Psat muze parta i sub. Zadne ceny ani
   dodavatele — to je vec kancelare.
   Doklad /zavozy/{id}: pid, text, mnozstvi, foto (nahled ~20 kB | null),
   autorId/autorUid/autorJmeno, date, time, stav, dovezlJmeno, dovezenoDen,
   dovezenoCas, createdAt. */
function listenZavozy() {
  const casti = { chybi: [], dovezeno: [] };
  const slozit = () => {
    const mapa = new Map();
    casti.chybi.concat(casti.dovezeno).forEach(z => mapa.set(z.id, z));
    S.zavozy = [...mapa.values()].sort((a, b) => ((b.date || '') + (b.time || '')).localeCompare((a.date || '') + (a.time || '')));
    render();
  };
  /* dva dotazy misto jednoho slozeneho (stav + datum by chtelo index):
     vsechno, co chybi, a dovezene jen z posledniho okna */
  S.unsub.push(db.collection('zavozy').where('stav', '==', 'chybi').onSnapshot(snap => { casti.chybi = snap.docs.map(d => ({ id: d.id, ...d.data() })); slozit(); }, err => console.warn('zavozy', err)));
  S.unsub.push(db.collection('zavozy').where('dovezenoDen', '>=', oknoOd()).onSnapshot(snap => { casti.dovezeno = snap.docs.map(d => ({ id: d.id, ...d.data() })); slozit(); }, err => console.warn('zavozy/dovezene', err)));
}
function zavozyStavby(pid) { return S.zavozy.filter(z => z.pid === pid); }
async function zavozFotoVybrat(files) {
  const f = files && files[0]; if (!f) return;
  try { const ph = await pripravFotku(f, ''); S.zavozFoto = ph && ph.thumb !== NAHLED_NEDOSTUPNY ? ph.thumb : null; }
  catch (e) { S.zavozFoto = null; }
  render();
}
async function zavozPridat(pid) {
  if (!pid || !proj(pid)) { toast('Vyber stavbu'); return; }
  const inp = $('#zv-text'); const text = inp ? inp.value.trim() : '';
  if (!text) { toast('Napiš, co chybí'); return; }
  const mn = $('#zv-mn') ? $('#zv-mn').value.trim() : '';
  const termin = $('#zv-termin') ? $('#zv-termin').value : '';
  try {
    await db.collection('zavozy').add({
      pid, text, mnozstvi: mn, termin: termin || '', foto: S.zavozFoto || null, soubory: S.zavozSoubory,
      autorId: mojeId(), autorUid: S.authUser.uid, autorJmeno: fullName(S.me || {}),
      date: isoToday(), time: nowTime(), stav: 'chybi', dovezlJmeno: '', dovezenoDen: '', dovezenoCas: '', createdAt: FV()
    });
    inp.value = ''; if ($('#zv-mn')) $('#zv-mn').value = ''; if ($('#zv-termin')) $('#zv-termin').value = ''; zapomen('zv-text', 'zv-mn', 'zv-termin'); S.zavozFoto = null; S.zavozSoubory = [];
    toast('Zapsáno — doveze se při příštím závozu ✓'); render();
  } catch (e) { toast('Nezapsalo se — ' + dbErrText(e)); }
}
async function zavozDovezeno(id) {
  try { await db.collection('zavozy').doc(id).update({ stav: 'dovezeno', dovezlJmeno: fullName(S.me || {}), dovezenoDen: isoToday(), dovezenoCas: nowTime() }); toast('Dovezeno ✓'); }
  catch (e) { toast('Nezměnilo se — ' + dbErrText(e)); }
}
async function zavozVratit(id) {
  try { await db.collection('zavozy').doc(id).update({ stav: 'chybi', dovezlJmeno: '', dovezenoDen: '', dovezenoCas: '' }); }
  catch (e) { toast('Nezměnilo se — ' + dbErrText(e)); }
}
async function zavozSmazat(id) {
  const z = S.zavozy.find(x => x.id === id); if (!z) return;
  if (!await potvrd('Smazat „' + z.text + '" ze seznamu?', '🗑 Smazat')) return;
  try { await db.collection('zavozy').doc(id).delete(); } catch (e) { toast('Nesmazalo se — ' + dbErrText(e)); }
}
/* Soubory u zavozu (Marco 29. 10. 2026: „k zavozu SIKO chci nahrat PDF
   objednavku"). Stejny mechanismus jako u ukolu: soubor jde pres most na
   Disk do 09_Denik_staveb/Zavozy (druh 'zavoz'), u polozky zustane jen
   odkaz {name, driveId, mime}. Prikladat a odebirat smi vedeni a autor
   polozky, otevrit kazdy, kdo zavoz vidi. */
async function zavozSouborNahrat(pid, files) {
  const p = proj(pid); if (!p) { toast('Nejdřív vyber stavbu'); return []; }
  const out = [];
  for (const f of [...files]) {
    S.uploading++; updBadge(); toast('Nahrávám ' + f.name + '…');
    try { out.push(await nahrajDoPodkladu(p, f, 'zavoz')); }
    catch (e) { console.warn('soubor zavozu', e); toast('⚠ ' + (e.message || 'Nenahrálo se')); }
    finally { S.uploading--; }
  }
  return out;
}
/* do rozepsane polozky (formular party i vedeni) */
async function zavozSouborDoFormulare(pidNeboSelect, files) {
  const pid = pidNeboSelect && pidNeboSelect.startsWith('#') ? ($(pidNeboSelect) && $(pidNeboSelect).value) : pidNeboSelect;
  const nove = await zavozSouborNahrat(pid, files);
  S.zavozSoubory = [...S.zavozSoubory, ...nove]; render();
}
/* k uz existujici polozce (typicky: parta napise „chybi dlazba", vedeni objedna a priloz objednavku) */
async function zavozSouborPridat(id, files) {
  const z = S.zavozy.find(x => x.id === id); if (!z) return;
  const nove = await zavozSouborNahrat(z.pid, files);
  if (!nove.length) return;
  const soubory = [...(z.soubory || [])];
  nove.forEach(n => { if (!soubory.some(d => d.driveId === n.driveId)) soubory.push(n); });
  try { await db.collection('zavozy').doc(id).update({ soubory }); toast('Soubor připojen ✓'); }
  catch (e) { toast('Nepřipojilo se — ' + dbErrText(e)); }
}
async function zavozSouborOdeber(id, i) {
  const z = S.zavozy.find(x => x.id === id); if (!z) return;
  const soubory = (z.soubory || []).slice(); const od = soubory.splice(i, 1)[0];
  if (!await potvrd('Odebrat soubor „' + (od ? od.name : '') + '" od závozu?\n\nNa Disku ve složce Závozy zůstane.', 'Odebrat')) return;
  try { await db.collection('zavozy').doc(id).update({ soubory }); }
  catch (e) { toast('Neodebralo se — ' + dbErrText(e)); }
}
function zavozSouboryHtml(z, smi) {
  const s = z.soubory || []; if (!s.length) return '';
  return `<div style="display:flex;flex-wrap:wrap;gap:3px 12px;margin-top:3px">${s.map((d, i) => `<span style="font-size:12.5px;display:inline-flex;align-items:center;gap:4px"><span class="lnk" onclick="openDriveDoc('${d.driveId}','${jsAttr(d.name)}')">${ikonaSouboru(d.mime, d.name)} ${esc(d.name)}</span>${smi ? `<span class="lnk muted" title="Odebrat od závozu" onclick="zavozSouborOdeber('${z.id}',${i})">✕</span>` : ''}</span>`).join('')}</div>`;
}
/* rozepsane soubory ve formulari (pred zapsanim polozky) */
function zavozSouboryFormHtml() {
  if (!S.zavozSoubory.length) return '';
  return `<div style="display:flex;flex-wrap:wrap;gap:3px 12px;margin-top:6px">${S.zavozSoubory.map((d, i) => `<span style="font-size:12.5px;display:inline-flex;align-items:center;gap:4px">${ikonaSouboru(d.mime, d.name)} ${esc(d.name)} <span class="lnk muted" onclick="S.zavozSoubory.splice(${i},1);render()">✕</span></span>`).join('')}</div>`;
}
/* Termin „potrebuju do" (Marco 29. 10. 2026) — nepovinny den, do kdy ma vec
   byt na stavbe. Po terminu cervene, dnes oranzove. Zmenit smi vedeni a autor. */
function zavozTerminHtml(z) {
  if (!z.termin || z.stav === 'dovezeno') return z.termin ? ` · do ${fmtISO(z.termin)}` : '';
  const d = isoToday();
  if (z.termin < d) { const n = daysBetween(z.termin, d); return ` · <b style="color:var(--red)">⏰ mělo být do ${fmtISO(z.termin)} (${n === 1 ? 'včera' : n + ' dní zpět'})</b>`; }
  if (z.termin === d) return ` · <b style="color:var(--wait)">⏰ do dneška</b>`;
  return ` · <b>do ${fmtISO(z.termin)}</b>`;
}
async function zavozTerminNastav(id, termin) {
  try { await db.collection('zavozy').doc(id).update({ termin: termin || '' }); toast(termin ? 'Termín nastaven ✓' : 'Termín zrušen'); }
  catch (e) { toast('Nezměnilo se — ' + dbErrText(e)); }
}
/* Radit: po terminu a nejblizsi terminy nahoru, bez terminu dolu, pak podle zapsani. */
function zavozRazeni(a, b) {
  const ta = a.termin || '9999', tb = b.termin || '9999';
  if (ta !== tb) return ta < tb ? -1 : 1;
  return ((b.createdAt && b.createdAt.seconds) || 0) - ((a.createdAt && a.createdAt.seconds) || 0);
}
function zavozRadek(z, admin) {
  const moje = z.autorUid && S.authUser && z.autorUid === S.authUser.uid;
  const hot = z.stav === 'dovezeno';
  return `<div class="urow" style="align-items:flex-start;${hot ? 'opacity:.6' : ''}">
    ${z.foto ? `<img src="${z.foto}" style="width:44px;height:44px;object-fit:cover;border-radius:8px;border:1px solid var(--line);cursor:pointer;flex:none" onclick="zavozFotoUkaz('${z.id}')">` : '<span style="font-size:19px">🧱</span>'}
    <div style="min-width:0;flex:1">
      <b style="${hot ? 'text-decoration:line-through;text-decoration-color:#9aa7b5' : ''}">${esc(z.text)}</b>${z.mnozstvi ? ` <span class="badge b-int">${esc(z.mnozstvi)}</span>` : ''}<br>
      <span class="muted" style="font-size:12px">${esc(z.autorJmeno || '')} · ${fmtISO(z.date)} ${z.time || ''}${zavozTerminHtml(z)}${hot ? ` · <b>dovezeno</b> ${fmtISO(z.dovezenoDen)}${z.dovezlJmeno ? ' (' + esc(z.dovezlJmeno) + ')' : ''}` : ''}</span>
      ${(moje || admin) && !hot ? `<label class="muted" style="font-size:11.5px;display:inline-flex;align-items:center;gap:4px;margin-top:2px">📅 potřebuju do <input type="date" value="${z.termin || ''}" style="font-size:12px;padding:2px 4px;width:auto" onchange="zavozTerminNastav('${z.id}',this.value)"></label>` : ''}
      ${zavozSouboryHtml(z, moje || admin)}
    </div>
    <span style="display:flex;gap:6px;flex:none;align-items:center">
      ${hot ? `<span class="lnk muted" style="font-size:12px" title="Vrátit mezi chybějící" onclick="zavozVratit('${z.id}')">↩</span>`
            : `<button class="btn ok sm" title="Je na stavbě" onclick="zavozDovezeno('${z.id}')">✓ Dovezeno</button>`}
      ${(moje || admin) ? `<label class="lnk muted" title="Přiložit soubor — objednávku, PDF" style="cursor:pointer">📎<input type="file" multiple hidden onchange="zavozSouborPridat('${z.id}',this.files);this.value=''"></label>` : ''}
      ${(moje || admin) ? `<span class="lnk muted" title="Smazat" onclick="zavozSmazat('${z.id}')">🗑</span>` : ''}
    </span>
  </div>`;
}
function zavozFotoUkaz(id) {
  const z = S.zavozy.find(x => x.id === id); if (!z || !z.foto) return;
  $('#viewer').innerHTML = `<div class="viewer" onclick="if(event.target===this)closeDoc()"><div class="vwrap">
    <div class="vhead"><b style="flex:1;min-width:120px">${esc(z.text)}</b><button class="btn dark sm" onclick="closeDoc()">✕ Zavřít</button></div>
    <div class="vbody" style="padding:0;align-items:center"><img src="${z.foto}" style="width:100%;max-height:80vh;object-fit:contain"></div></div></div>`;
}
/* Karta v zalozce Stavba (parta i sub). */
function kartaZavoz(p) {
  if (!p) return '';
  const vse = zavozyStavby(p.id);
  const chybi = vse.filter(z => z.stav === 'chybi').sort(zavozRazeni);
  const dovezene = vse.filter(z => z.stav === 'dovezeno').slice(0, 15);
  return `<div class="card">
    <h3>🚚 Závoz — co chybí <span class="muted" style="font-weight:400">${chybi.length ? `· ${chybi.length} ${chybi.length === 1 ? 'věc' : chybi.length < 5 ? 'věci' : 'věcí'}` : '· nic nechybí'}</span></h3>
    <div style="display:flex;gap:6px;align-items:flex-start;flex-wrap:wrap">
      <input type="text" id="zv-text" placeholder="Co chybí — třeba „lepidlo na obklady“" style="flex:1 1 180px;min-width:0" onkeydown="if(event.key==='Enter')zavozPridat('${p.id}')">
      <input type="text" id="zv-mn" placeholder="kolik" style="width:84px;flex:none">
      <input type="date" id="zv-termin" title="Do kdy to potřebuješ na stavbě (nepovinné)" style="flex:none;width:auto">
      <label class="btn ghost sm" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;flex:none" title="Fotka obalu řekne víc než název">📸${S.zavozFoto ? ' ✓' : ''}<input type="file" accept="image/*" capture="environment" hidden onchange="zavozFotoVybrat(this.files);this.value=''"></label>
      <label class="btn ghost sm" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;flex:none" title="Přiložit soubor — objednávku, PDF">📎${S.zavozSoubory.length ? ' ' + S.zavozSoubory.length : ''}<input type="file" multiple hidden onchange="zavozSouborDoFormulare('${p.id}',this.files);this.value=''"></label>
      <button class="btn amber sm" style="flex:none" onclick="zavozPridat('${p.id}')">➕ Přidat</button>
    </div>
    ${zavozSouboryFormHtml()}
    ${S.zavozFoto ? `<div style="margin-top:6px;display:flex;gap:8px;align-items:center"><img src="${S.zavozFoto}" style="width:44px;height:44px;object-fit:cover;border-radius:8px"><span class="lnk muted" style="font-size:12px" onclick="S.zavozFoto=null;render()">✕ bez fotky</span></div>` : ''}
    <div style="margin-top:8px">${chybi.map(z => zavozRadek(z, false)).join('') || '<div class="muted" style="font-size:13px;padding:4px 0">Zatím nic. Když ti něco chybí, napiš to sem — doveze se při příštím závozu.</div>'}</div>
    ${dovezene.length ? `<div style="margin-top:6px"><span class="lnk muted" style="font-size:12px" onclick="S.zavozUkazDovezene=!S.zavozUkazDovezene;render()">${S.zavozUkazDovezene ? '▴ skrýt dovezené' : `▾ dovezené (${dovezene.length})`}</span>
      ${S.zavozUkazDovezene ? dovezene.map(z => zavozRadek(z, false)).join('') : ''}</div>` : ''}
  </div>`;
}
/* Stranka vedeni: vsechny stavby pohromade = plan priste cesty. */
function pgZavozy() {
  const chybi = S.zavozy.filter(z => z.stav === 'chybi');
  const dovezene = S.zavozy.filter(z => z.stav === 'dovezeno');
  const poStavbach = {};
  chybi.slice().sort(zavozRazeni).forEach(z => (poStavbach[z.pid] = poStavbach[z.pid] || []).push(z));
  const pids = Object.keys(poStavbach).sort((a, b) => ((proj(a) || {}).name || '').localeCompare((proj(b) || {}).name || '', 'cs'));
  const stavby = S.projects.filter(x => x.active);
  return `
  <div class="strip"><h1>Závozy</h1><span class="sp"></span><span class="muted">${chybi.length ? `${chybi.length} ${chybi.length === 1 ? 'věc' : chybi.length < 5 ? 'věci' : 'věcí'} na ${pids.length} ${pids.length === 1 ? 'stavbě' : 'stavbách'}` : 'nic nechybí'}</span>
    <button class="btn amber" onclick="S.zavozFormOpen=!S.zavozFormOpen;render()">${S.zavozFormOpen ? '✕ Zavřít' : '➕ PŘIDAT'}</button></div>
  <main>
    ${S.zavozFormOpen ? `<div class="card">
      <h3>➕ Co chybí na stavbě</h3>
      <div class="frow">
        <div><label>Stavba</label><select id="zv-pid">${stavby.map(x => `<option value="${x.id}" ${S.ukolFiltrPid === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
        <div><label>Kolik <span class="muted" style="text-transform:none;font-weight:400">— nepovinné</span></label><input type="text" id="zv-mn" placeholder="2 pytle"></div>
        <div><label>Potřebují do <span class="muted" style="text-transform:none;font-weight:400">— nepovinné</span></label><input type="date" id="zv-termin"></div>
      </div>
      <label>Co chybí *</label><input type="text" id="zv-text" placeholder="lepidlo na obklady" onkeydown="if(event.key==='Enter')zavozPridat($('#zv-pid').value)">
      <div class="aprv" style="align-items:center">
        <label class="btn ghost sm" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">📸 Fotka${S.zavozFoto ? ' ✓' : ''}<input type="file" accept="image/*" hidden onchange="zavozFotoVybrat(this.files);this.value=''"></label>
        ${S.zavozFoto ? `<img src="${S.zavozFoto}" style="width:36px;height:36px;object-fit:cover;border-radius:7px"><span class="lnk muted" style="font-size:12px" onclick="S.zavozFoto=null;render()">✕</span>` : ''}
        <label class="btn ghost sm" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer" title="Objednávka, PDF — uloží se na Disk do složky Závozy">📎 Soubor${S.zavozSoubory.length ? ' (' + S.zavozSoubory.length + ')' : ''}<input type="file" multiple hidden onchange="zavozSouborDoFormulare('#zv-pid',this.files);this.value=''"></label>
        <button class="btn amber" onclick="zavozPridat($('#zv-pid').value)">💾 Zapsat</button>
      </div>
      ${zavozSouboryFormHtml()}
    </div>` : ''}
    ${pids.map(pid => `<div class="card">
      <h3>🛠 ${esc((proj(pid) || {}).name || '—')} <span class="muted" style="font-weight:400">· ${poStavbach[pid].length}</span></h3>
      ${poStavbach[pid].map(z => zavozRadek(z, true)).join('')}
    </div>`).join('') || '<div class="card"><div class="empty">🎉 Na stavbách nic nechybí.</div></div>'}
    ${dovezene.length ? `<div class="card">
      <h3>✅ Dovezeno za posledních ${OKNO_DNU} dní <span class="muted" style="font-weight:400">· ${dovezene.length}</span></h3>
      ${(S.zavozUkazDovezene ? dovezene : dovezene.slice(0, 5)).map(z => `<div style="display:flex;gap:8px;align-items:baseline"><span class="muted" style="font-size:12px;flex:none">${esc((proj(z.pid) || {}).name || '')}</span>${zavozRadek(z, true)}</div>`).join('')}
      ${dovezene.length > 5 ? `<span class="lnk muted" style="font-size:12px" onclick="S.zavozUkazDovezene=!S.zavozUkazDovezene;render()">${S.zavozUkazDovezene ? '▴ sbalit' : `▾ zobrazit všech ${dovezene.length}`}</span>` : ''}
    </div>` : ''}
    <div class="note">Parta píše, co jí na stavbě chybí, v záložce Stavba. Kdo věc na stavbu přiveze nebo převezme, ťukne ✓ Dovezeno. Žádné ceny ani objednávky — to patří kanceláři.</div>
  </main>`;
}
/* ============ SOUBORY U UKOLU ============
   K ukolu jde pripojit soubor (vykres, nabidka, foto detailu) — bud
   z pocitace/telefonu, nebo vyberem z podkladu stavby. Soubor z pocitace
   se ULOZI NA DISK STAVBY do slozky 09_Denik_staveb/Ukoly (do 29. 10. 2026
   do Podkladu — Marco chtel vlastni slozku, at v Podkladech neni neporadek),
   takze u stavby zustane i po vyrizeni ukolu; ukol si drzi jen odkaz. Zadal
   Marco 26. 10. 2026. Pole ukolu: soubory [{name, driveId, mime}]. */
const SOUBOR_MAX = 15 * 1024 * 1024;
function ikonaSouboru(mime, name) {
  const m = (mime || '').toLowerCase(), n = (name || '').toLowerCase();
  if (m.includes('pdf') || n.endsWith('.pdf')) return '📄';
  if (m.indexOf('image/') === 0 || /\.(jpe?g|png|heic|webp|gif)$/.test(n)) return '🖼';
  if (/sheet|excel|csv/.test(m) || /\.(xlsx?|csv)$/.test(n)) return '📊';
  return '📎';
}
function ctiSouborBase64(f) {
  return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => no(r.error); r.readAsDataURL(f); });
}
/* Nahrani souboru na Disk stavby s klicem proti duplikatum: kdyz Google
   odpoved ztrati, soubor se dohleda podle klice misto druheho nahrani.
   druh urcuje podslozku v 09_Denik_staveb (tabulka KATEGORIE v mostu):
   'podklad' -> Podklady, 'ukol' -> Ukoly, 'zavoz' -> Zavozy. Oddelene
   slozky pro ukoly a zavozy zadal Marco 29. 10. 2026 („ne jen v Podkladech,
   byl by v tom neporadek"). POZOR: most pred verzi 17 druhy ukol/zavoz
   nezna a dal by soubor do Fotodokumentace — nasadit most driv nez appku. */
async function nahrajDoPodkladu(p, f, druh) {
  druh = druh || 'podklad';
  if (f.size > SOUBOR_MAX) throw new Error('Moc velký soubor (max 15 MB): ' + f.name);
  const slozka = await slozkaProUpload(p.cn, p.id);
  if (!slozka) throw new Error('Stavba nemá na Disku složku — napoj ji u zakázky');
  const klic = frontaKlic();
  const data = await ctiSouborBase64(f);
  const telo = { action: 'upload', folderId: slozka, rootId: CFG.driveRootFolderId, cn: p.cn, client: p.client, date: isoToday(), name: f.name, druh, klic, data, mime: f.type || 'application/octet-stream' };
  let fileId = '';
  try { fileId = (await driveCall(telo)).fileId || ''; }
  catch (e) { if (!(e && e.docasne)) throw e; fileId = await frontaNajdiPodleKlice(slozka, klic); if (!fileId) throw e; }
  if (!fileId) throw new Error('Most soubor nezaložil');
  const zaznam = { name: f.name, driveId: fileId, mime: f.type || '' };
  /* Vedeni ma u stavby i rucni seznam podkladu — doplnit, at je soubor
     videt hned, nejen ve vypisu z Drive. Parta do /projects psat nesmi,
     u ni staci, ze soubor lezi ve slozce Podklady. */
  if (druh === 'podklad' && jsemVedeni()) {
    const cur = (proj(p.id) || {}).stavbaDocs || [];
    if (!cur.some(d => d.driveId === fileId)) await db.collection('projects').doc(p.id).update({ stavbaDocs: [...cur, zaznam] }).catch(() => {});
  }
  return zaznam;
}
/* Pripojeni souboru k ukolu: tid = existujici ukol (zapise se do databaze),
   bez tid = rozepsany novy ukol (drzi se v S.ukolSoubory do ulozeni). */
async function ukolSouborPridej(tid, zaznam) {
  if (!tid) { S.ukolSoubory = [...S.ukolSoubory, zaznam]; render(); return; }
  const t = S.tasks.find(x => x.id === tid); if (!t) return;
  if ((t.soubory || []).some(d => d.driveId === zaznam.driveId)) { toast('Tenhle soubor u úkolu už je'); return; }
  await db.collection('tasks').doc(tid).update({ soubory: [...(t.soubory || []), zaznam] });
  toast('Soubor připojen ✓');
}
async function ukolSouborOdeber(tid, i) {
  if (!tid) { S.ukolSoubory.splice(i, 1); render(); return; }
  const t = S.tasks.find(x => x.id === tid); if (!t) return;
  const soubory = (t.soubory || []).slice(); const odebrany = soubory.splice(i, 1)[0];
  const bylModal = ukolModalOtevren(tid);
  if (!await potvrd('Odebrat soubor „' + (odebrany ? odebrany.name : '') + '" od úkolu?\n\nNa Disku ve složce Úkoly zůstane.', 'Odebrat')) { if (bylModal) ukolModal(tid); return; }
  try { await db.collection('tasks').doc(tid).update({ soubory }); if (bylModal) ukolModal(tid); else render(); }
  catch (e) { toast('Neodebralo se — ' + dbErrText(e)); if (bylModal) ukolModal(tid); }
}
/* Z pocitace / telefonu. pidZ = odkud vzit stavbu (id selectu u noveho ukolu). */
async function ukolSouborZPocitace(tid, pidNeboSelect, files) {
  const pid = pidNeboSelect && pidNeboSelect.startsWith('#') ? ($(pidNeboSelect) && $(pidNeboSelect).value) : pidNeboSelect;
  const p = proj(pid);
  if (!p) { toast('Nejdřív vyber stavbu'); return; }
  for (const f of [...files]) {
    S.uploading++; updBadge(); toast('Nahrávám ' + f.name + '…');
    try { const z = await nahrajDoPodkladu(p, f, 'ukol'); await ukolSouborPridej(tid, z); }
    catch (e) { console.warn('soubor ukolu', e); toast('⚠ ' + (e.message || 'Nenahrálo se')); }
    finally { S.uploading--; }
  }
  prekresliUkol(tid);
}
/* Vyber z podkladu stavby: rucni seznam u zakazky + zivy vypis slozky
   Podklady z Drive (s podslozkami). Otevira se pres okno; po vyberu se
   vrati okno ukolu, nebo se prekresli formular. */
async function ukolSouborZPodkladu(tid, pidNeboSelect, folderId) {
  const pid = pidNeboSelect && pidNeboSelect.startsWith('#') ? ($(pidNeboSelect) && $(pidNeboSelect).value) : pidNeboSelect;
  const p = proj(pid);
  if (!p) { toast('Nejdřív vyber stavbu'); return; }
  if (!S.usVyber || S.usVyber.pid !== pid || S.usVyber.tid !== tid) S.usVyber = { tid, pid, cesta: [], stav: null, zOkna: ukolModalOtevren(tid) };
  const v = S.usVyber;
  v.stav = { nacita: true }; kresliVyberPodkladu();
  const klic = S.tajne && S.tajne.mostKlic;
  try {
    if (!klic || !CFG.scriptUrl) throw new Error('Most není nastavený');
    const primo = folderId || p.podkladyFolderId || '';
    const j = await driveCallOpakuj(primo
      ? { action: 'listPodklady', folderId: primo, klic }
      : { action: 'listPodklady', projektId: p.driveFolderId || '', cn: p.cn || '', client: p.client || '', rootId: CFG.driveRootFolderId, klic });
    v.stav = j.ok ? { id: j.id, folders: j.folders || [], files: j.files || [] } : { chyba: j.error || 'Nepovedlo se' };
  } catch (e) { v.stav = { chyba: e.message || 'Nepovedlo se' }; }
  kresliVyberPodkladu();
}
function kresliVyberPodkladu() {
  const v = S.usVyber; if (!v) return;
  const p = proj(v.pid) || {};
  const st = v.stav || {};
  const uz = v.tid ? ((S.tasks.find(x => x.id === v.tid) || {}).soubory || []) : S.ukolSoubory;
  const jeUz = id => uz.some(d => d.driveId === id);
  const radek = (id, name, mime, size) => `<div class="urow" style="cursor:pointer;${jeUz(id) ? 'opacity:.5' : ''}" onclick="vyberPodkladHotovo('${id}','${jsAttr(name)}','${jsAttr(mime || '')}')">
      <span>${ikonaSouboru(mime, name)}</span><b>${esc(name)}</b><span class="muted" style="margin-left:auto">${jeUz(id) ? 'už u úkolu' : (size ? Math.round(size / 1024) + ' kB' : 'vybrat')}</span></div>`;
  modal(`<h3>📐 Vybrat z podkladů — ${esc(p.name || '')}</h3>
    ${(p.stavbaDocs || []).length && !v.cesta.length ? `<div class="muted" style="font-size:12px;margin:4px 0">Dokumenty stavby</div>${p.stavbaDocs.map(d => radek(d.driveId, d.name, d.mime)).join('')}` : ''}
    <div class="muted" style="font-size:12px;margin:8px 0 4px">Složka Podklady na Disku${v.cesta.length ? ' / ' + esc(v.cesta.map(c => c.nazev).join(' / ')) : ''}</div>
    ${v.cesta.length ? `<div class="urow" style="cursor:pointer" onclick="vyberPodkladZpet()"><span>⬅</span><b>zpět</b></div>` : ''}
    ${st.nacita ? '<div class="loading"><span class="spin"></span>Načítám z Drive…</div>'
      : st.chyba ? `<div class="note">${esc(st.chyba)}</div>`
      : `${(st.folders || []).map(f => `<div class="urow" style="cursor:pointer" onclick="vyberPodkladDo('${f.id}','${jsAttr(f.name)}')"><span>📁</span><b>${esc(f.name)}</b><span class="muted" style="margin-left:auto">otevřít</span></div>`).join('')}
         ${(st.files || []).map(f => radek(f.id, f.name, f.mime, f.size)).join('')}
         ${!(st.folders || []).length && !(st.files || []).length ? '<div class="empty">Tady zatím nic není.</div>' : ''}`}
    <div class="aprv"><button class="btn ghost" onclick="vyberPodkladZavrit()">Zavřít</button></div>`);
}
function vyberPodkladDo(id, nazev) { S.usVyber.cesta.push({ id, nazev }); ukolSouborZPodkladu(S.usVyber.tid, S.usVyber.pid, id); }
function vyberPodkladZpet() { const v = S.usVyber; v.cesta.pop(); const posl = v.cesta[v.cesta.length - 1]; ukolSouborZPodkladu(v.tid, v.pid, posl ? posl.id : ''); }
function vyberPodkladZavrit() { const v = S.usVyber; S.usVyber = null; closeModal(); if (v && v.tid && v.zOkna) ukolModal(v.tid); else render(); }
async function vyberPodkladHotovo(id, name, mime) {
  const v = S.usVyber; if (!v) return;
  try { await ukolSouborPridej(v.tid, { name, driveId: id, mime: mime || '' }); } catch (e) { toast('Nepřipojilo se — ' + dbErrText(e)); return; }
  vyberPodkladZavrit();
}
/* Blok „Soubory" — v okne ukolu, v rozbalenem ukolu party i ve formulari
   noveho ukolu (tid = null, pidSelect = '#tk-p' / '#wtk-p'). */
function ukolSouboryHtml(t, pidSelect) {
  const tid = t ? t.id : null;
  const seznam = t ? (t.soubory || []) : S.ukolSoubory;
  const smi = !t || jsemVedeni() || t.zadalId === mojeId() || t.respId === mojeId();
  const pidArg = t ? t.pid : pidSelect;
  return `<div style="margin-top:8px" onclick="event.stopPropagation()">
    ${seznam.length ? `<div class="muted" style="font-size:11.5px;text-transform:uppercase;letter-spacing:.4px;margin-bottom:3px">📎 Soubory</div>` : ''}
    ${seznam.map((d, i) => `<div class="urow" style="padding:4px 0"><span style="cursor:pointer" onclick="openDriveDoc('${d.driveId}','${jsAttr(d.name)}')">${ikonaSouboru(d.mime, d.name)}</span>
      <b class="lnk" style="color:inherit;min-width:0;overflow:hidden;text-overflow:ellipsis" onclick="openDriveDoc('${d.driveId}','${jsAttr(d.name)}')">${esc(d.name)}</b>
      ${smi ? `<span class="lnk muted" style="margin-left:auto;font-size:12px" title="Odebrat od úkolu" onclick="ukolSouborOdeber(${tid ? `'${tid}'` : 'null'},${i})">✕</span>` : ''}</div>`).join('')}
    ${smi ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px">
      <label class="btn ghost sm" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">⬆ Soubor z počítače<input type="file" multiple hidden onchange="ukolSouborZPocitace(${tid ? `'${tid}'` : 'null'},'${pidArg}',this.files);this.value=''"></label>
      <button class="btn ghost sm" onclick="ukolSouborZPodkladu(${tid ? `'${tid}'` : 'null'},'${pidArg}')">📐 Z podkladů stavby</button>
    </div>` : ''}
  </div>`;
}
/* ============ ODPOVEDI U UKOLU ============
   Kratka konverzace primo pod ukolem ("hotovo, ale chybelo lepidlo").
   Od 23. 10. 2026 (zadani Marca) bydli kazda odpoved jako vlastni doklad
   v /tasks/{ukol}/odpovedi, ne v poli uvnitr ukolu — jen tak jdou hlidat
   pravidla "upravit smi jen autor, smazat autor nebo vedeni":
   - upravit: jen autor; puvodni zneni zustava v historii (upraveno[]),
   - smazat: autor nebo vedeni; odpoved se NEVYMAZE, jen oznaci (smazano),
     aby reakce pod ni nezustaly viset ve vzduchu a slo dohledat, co tam bylo,
   - reagovat: jedna uroven podvlaken (naId = na kterou odpoved),
   - z odpovedi jde jednim tuknutim zalozit novy ukol.
   Vedeni poslouchá vsechny odpovedi naraz (collectionGroup), parta jen ty
   u prave rozbaleneho ukolu — pravidla totiz cizi ukoly nepusti a jeden
   dotaz pres vsechny by cely spadl. Stare odpovedi (pole v ukolu) se
   prevedou jednou, kdyz se prihlasi vedeni (prevedOdpovedi). */
function jsemVedeni() { return !!(S.meAuth && S.meAuth.role === 'admin'); }
function mojeId() { return (S.meAuth && S.meAuth.userDocId) || (S.me && S.me.id) || ''; }
function listenOdpovediVse() {
  S.unsub.push(db.collectionGroup('odpovedi').onSnapshot(snap => {
    const mapa = {};
    snap.docs.forEach(d => { const o = { id: d.id, ...d.data() }; (mapa[o.taskId] = mapa[o.taskId] || []).push(o); });
    S.odpovedi = mapa; render();
  }, err => console.warn('odpovedi', err)));
}
/* Parta: posluchac jen pro jeden (rozbaleny) ukol. Predchozi se odhlasi. */
function odpovediSleduj(tid) {
  if (S.odpSleduji === tid) return;
  if (S.odpUnsub) { try { S.odpUnsub(); } catch (e) {} }
  S.odpSleduji = tid; S.odpUnsub = null;
  if (!tid) return;
  S.odpUnsub = db.collection('tasks').doc(tid).collection('odpovedi').onSnapshot(snap => {
    S.odpovedi[tid] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    render();
  }, err => console.warn('odpovedi/' + tid, err));
}
function odpRazeni(a, b) {
  const ka = (a.date || '') + (a.time || '') + (a.createdAt && a.createdAt.seconds || 0);
  const kb = (b.date || '') + (b.time || '') + (b.createdAt && b.createdAt.seconds || 0);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}
/* Vsechny odpovedi ukolu: nove doklady + pripadne jeste neprevedene stare
   pole (parta je vidi, dokud se neprihlasi vedeni a neprevede je). */
function odpovediUkolu(t) {
  const stare = (t.odpovedi || []).map((o, i) => ({ id: 'stare-' + i, stare: true, naId: null, upraveno: [], smazano: null, ...o }));
  return stare.concat(S.odpovedi[t.id] || []).sort(odpRazeni);
}
function pocetOdpovedi(t) {
  if (S.odpovedi[t.id]) return S.odpovedi[t.id].filter(o => !o.smazano).length + (t.odpovedi || []).length;
  if (typeof t.odpPocet === 'number') return t.odpPocet + (t.odpovedi || []).length;
  return (t.odpovedi || []).length;
}
/* Razitko posledni zmeny na ukolu. Most (most-upozorneni.gs) podle nej
   posle upozorneni zadavateli i prideleneho — krome toho, kdo zmenu udelal.
   Zadal Marco 27. 10. 2026 („upozorneni i pri komentari nebo zmene stavu"). */
function zmenaUkolu(typ, text) {
  return { zmenaTs: FV(), zmenaTyp: typ, zmenaKdoId: mojeId(), zmenaKdo: fullName(S.me || {}), zmenaText: String(text || '').slice(0, 160) };
}
async function ukolOdpovedet(id, naId) {
  const inp = $('#up-' + id + (naId ? '-' + naId : '')); if (!inp) return;
  const text = inp.value.trim(); if (!text) { toast('Napiš odpověď'); return; }
  try {
    await db.collection('tasks').doc(id).collection('odpovedi').add({
      taskId: id, autorId: mojeId(), autorUid: S.authUser.uid, autorJmeno: fullName(S.me || {}),
      text, date: isoToday(), time: nowTime(), naId: naId || null, upraveno: [], smazano: null, createdAt: FV()
    });
    /* pocitadlo na ukolu — podle nej parta vidi "💬 3" i bez nacteni odpovedi */
    db.collection('tasks').doc(id).update({ odpPocet: firebase.firestore.FieldValue.increment(1), ...zmenaUkolu('odpoved', text) }).catch(() => {});
    inp.value = ''; zapomen(inp.id); S.odpReagujNa = null; toast('Odpověď přidána ✓');
    render();
  } catch (e) { toast('Nepřidalo se — ' + dbErrText(e)); }
}
async function odpUpravitUlozit(tid, oid) {
  const o = (S.odpovedi[tid] || []).find(x => x.id === oid); if (!o) return;
  const inp = $('#oe-' + oid); if (!inp) return;
  const text = inp.value.trim(); if (!text) { toast('Odpověď nemůže být prázdná'); return; }
  if (text === o.text) { S.odpEdit = null; zapomen(inp.id); render(); return; }
  try {
    await db.collection('tasks').doc(tid).collection('odpovedi').doc(oid).update({
      text, upraveno: firebase.firestore.FieldValue.arrayUnion({ text: o.text, date: isoToday(), time: nowTime() })
    });
    S.odpEdit = null; zapomen(inp.id); toast('Odpověď upravena ✓'); render();
  } catch (e) { toast('Neupravilo se — ' + dbErrText(e)); }
}
async function odpSmazat(tid, oid) {
  const o = (S.odpovedi[tid] || []).find(x => x.id === oid); if (!o) return;
  const bylModal = ukolModalOtevren(tid);
  if (!await potvrd('Smazat tuhle odpověď?\n\n„' + o.text.slice(0, 120) + (o.text.length > 120 ? '…' : '') + '"\n\nZůstane po ní jen stopa, kdo a kdy ji smazal.', '🗑 Smazat')) { if (bylModal) ukolModal(tid); return; }
  try {
    await db.collection('tasks').doc(tid).collection('odpovedi').doc(oid).update({
      smazano: { kdoId: mojeId(), kdoJmeno: fullName(S.me || {}), date: isoToday(), time: nowTime() }
    });
    db.collection('tasks').doc(tid).update({ odpPocet: firebase.firestore.FieldValue.increment(-1) }).catch(() => {});
    toast('Odpověď smazána'); if (bylModal) ukolModal(tid); else render();
  } catch (e) { toast('Nesmazalo se — ' + dbErrText(e)); if (bylModal) ukolModal(tid); }
}
/* Vedeni maze odpoved UPLNE — doklad zmizi i s reakcemi pod ni a bez stopy.
   Zmena rozhodnuti Marca 27. 10. 2026 („vedeni muze mazat komentare
   kompletne"); autor sam dal maze jen oznacenim (odpSmazat). */
async function odpSmazatUplne(tid, oid) {
  if (!jsemVedeni()) return;
  const t = S.tasks.find(x => x.id === tid) || { id: tid };
  const vse = odpovediUkolu(t);
  const o = vse.find(x => x.id === oid); if (!o || o.stare) return;
  const deti = vse.filter(x => x.naId === oid && !x.stare);
  const bylModal = ukolModalOtevren(tid);
  const text = (o.text || '').slice(0, 120) + ((o.text || '').length > 120 ? '…' : '');
  if (!await potvrd('Smazat tuhle odpověď úplně?\n\n„' + text + '"'
      + (deti.length ? '\n\nSmažou se s ní i ' + deti.length + (deti.length === 1 ? ' reakce' : deti.length < 5 ? ' reakce' : ' reakcí') + ' pod ní.' : '')
      + '\n\nNezůstane po ní žádná stopa, tohle nejde vrátit.', '🗑 Smazat úplně')) { if (bylModal) ukolModal(tid); return; }
  try {
    const kol = db.collection('tasks').doc(tid).collection('odpovedi');
    const davka = db.batch();
    let zivych = 0;
    [o, ...deti].forEach(x => { davka.delete(kol.doc(x.id)); if (!x.smazano) zivych++; });
    await davka.commit();
    if (zivych) db.collection('tasks').doc(tid).update({ odpPocet: firebase.firestore.FieldValue.increment(-zivych) }).catch(() => {});
    toast('Odpověď smazána'); if (bylModal) ukolModal(tid); else render();
  } catch (e) { toast('Nesmazalo se — ' + dbErrText(e)); if (bylModal) ukolModal(tid); }
}
/* Z odpovedi novy ukol: predvyplni formular (nadpis = zacatek odpovedi,
   popis = cela odpoved s odkazem, odkud je, stavba = stavba ukolu). */
function odpNovyUkol(tid, oid) {
  const t = S.tasks.find(x => x.id === tid); const o = odpovediUkolu(t || { id: tid }).find(x => x.id === oid);
  if (!t || !o) return;
  const prvni = o.text.split('\n')[0].trim();
  S.ukolPredloha = { title: prvni.length > 80 ? prvni.slice(0, 77) + '…' : prvni, popis: o.text + '\n\n(z odpovědi ' + (o.autorJmeno || '') + ' u úkolu „' + t.title + '")', pid: t.pid };
  closeModal(); S.odpReagujNa = null;
  if (jsemVedeni()) { zapomen('tk-t', 'tk-popis', 'tk-p'); S.taskFormOpen = true; goPage('ukoly'); }
  else { zapomen('wtk-t', 'wtk-popis', 'wtk-p'); S.wtaskOpen = true; S.ukolDetail = null; if (typeof mobTab === 'function') mobTab('ukoly'); else render(); }
  toast('Formulář předvyplněn — doplň, komu a dokdy');
}
function odpHtml(t, o, hloubka) {
  const moje = !o.stare && o.autorUid && S.authUser && o.autorUid === S.authUser.uid;
  const hist = (o.upraveno || []);
  const ukazHist = !!S.odpHistorie[o.id];
  const kdy = fmtISO(o.date) + ' ' + (o.time || '');
  let telo;
  if (o.smazano) {
    telo = `<span class="muted">🗑 smazáno — ${esc(o.smazano.kdoJmeno || '')} ${fmtISO(o.smazano.date)} ${o.smazano.time || ''}</span>`;
  } else if (S.odpEdit === o.id) {
    telo = `<textarea id="oe-${o.id}" style="min-height:54px;margin-top:4px" onclick="event.stopPropagation()" onkeydown="event.stopPropagation()">${esc(o.text || '')}</textarea>
      <div style="display:flex;gap:6px;margin-top:4px"><button class="btn amber sm" onclick="event.stopPropagation();odpUpravitUlozit('${t.id}','${o.id}')">💾 Uložit</button>
      <button class="btn ghost sm" onclick="event.stopPropagation();S.odpEdit=null;zapomen('oe-${o.id}');prekresliUkol('${t.id}')">Zrušit</button></div>`;
  } else {
    telo = `<span style="white-space:pre-line">${esc(o.text || '')}</span>`;
  }
  const akce = [];
  if (!o.smazano && !o.stare && hloubka === 0) akce.push(`<span class="lnk" onclick="event.stopPropagation();S.odpReagujNa=S.odpReagujNa==='${o.id}'?null:'${o.id}';S.odpEdit=null;prekresliUkol('${t.id}')">↩ reagovat</span>`);
  if (moje && !o.smazano && S.odpEdit !== o.id) akce.push(`<span class="lnk" onclick="event.stopPropagation();S.odpEdit='${o.id}';S.odpReagujNa=null;prekresliUkol('${t.id}')">✏️ upravit</span>`);
  if (moje && !o.smazano && !o.stare) akce.push(`<span class="lnk" onclick="event.stopPropagation();odpSmazat('${t.id}','${o.id}')">🗑 smazat</span>`);
  /* vedeni maze bez stopy — i uz oznacenou (smazanou) odpoved, aby po ni nezustal zbytek */
  if (jsemVedeni() && !o.stare) akce.push(`<span class="lnk" style="color:#b23b3b" onclick="event.stopPropagation();odpSmazatUplne('${t.id}','${o.id}')">${o.smazano ? '🗑 odstranit stopu' : '🗑 smazat úplně'}</span>`);
  if (!o.smazano && !o.stare) akce.push(`<span class="lnk" onclick="event.stopPropagation();odpNovyUkol('${t.id}','${o.id}')">➕ úkol z toho</span>`);
  const deti = hloubka === 0 ? odpovediUkolu(t).filter(x => x.naId === o.id) : [];
  return `<div style="background:${hloubka ? '#eef1f5' : '#f4f6f9'};border-radius:8px;padding:6px 10px;font-size:13px${hloubka ? ';margin-left:18px;border-left:3px solid #cbd4dd' : ''}">
      <b>${esc(o.autorJmeno || '')}</b> <span class="muted">${kdy}</span>
      ${hist.length ? ` <span class="lnk muted" style="font-size:11.5px" title="Ukázat předchozí znění" onclick="event.stopPropagation();S.odpHistorie['${o.id}']=!S.odpHistorie['${o.id}'];prekresliUkol('${t.id}')">· upraveno ${hist.length}× ${ukazHist ? '▴' : '▾'}</span>` : ''}
      <br>${telo}
      ${ukazHist && (hist.length || o.smazano) ? `<div style="margin-top:5px;padding:5px 8px;background:#fff;border-radius:6px;font-size:12px">
        ${o.smazano ? `<div><span class="muted">poslední znění:</span> <span style="white-space:pre-line">${esc(o.text || '')}</span></div>` : ''}
        ${hist.slice().reverse().map(h => `<div><span class="muted">do ${fmtISO(h.date)} ${h.time || ''}:</span> <span style="white-space:pre-line">${esc(h.text || '')}</span></div>`).join('')}
      </div>` : ''}
      ${o.smazano && hist.length === 0 ? `<span class="lnk muted" style="font-size:11.5px" onclick="event.stopPropagation();S.odpHistorie['${o.id}']=!S.odpHistorie['${o.id}'];prekresliUkol('${t.id}')">${ukazHist ? '▴ skrýt' : '▾ co tam bylo'}</span>` : ''}
      ${akce.length ? `<div style="display:flex;gap:10px;margin-top:4px;font-size:11.5px;flex-wrap:wrap">${akce.join('')}</div>` : ''}
    </div>
    ${deti.map(d => odpHtml(t, d, 1)).join('')}
    ${S.odpReagujNa === o.id ? `<div style="display:flex;gap:7px;margin-left:18px">
      <input type="text" id="up-${t.id}-${o.id}" placeholder="Reagovat na ${esc((o.autorJmeno || '').split(' ')[0])}…" style="flex:1;min-width:0"
             onclick="event.stopPropagation()" onkeydown="event.stopPropagation();if(event.key==='Enter')ukolOdpovedet('${t.id}','${o.id}')">
      <button class="btn dark sm" style="flex:none" onclick="event.stopPropagation();ukolOdpovedet('${t.id}','${o.id}')">Odeslat</button></div>` : ''}`;
}
function ukolDetailHtml(t) {
  if (!jsemVedeni()) odpovediSleduj(t.id);
  const vse = odpovediUkolu(t);
  const koreny = vse.filter(o => !o.naId || !vse.some(x => x.id === o.naId));
  const nacita = !jsemVedeni() && !S.odpovedi[t.id];
  return `
    ${t.popis ? `<div class="muted" style="font-size:13.5px;margin-top:4px;white-space:pre-line">${esc(t.popis)}</div>` : ''}
    ${ukolSouboryHtml(t)}
    ${koreny.length ? `<div style="margin-top:8px;display:flex;flex-direction:column;gap:5px" onclick="event.stopPropagation()">
      ${koreny.map(o => odpHtml(t, o, 0)).join('')}
    </div>` : (nacita ? '<div class="muted" style="font-size:12px;margin-top:6px">načítám odpovědi…</div>' : '')}
    <div style="display:flex;gap:7px;margin-top:8px">
      <input type="text" id="up-${t.id}" placeholder="Napsat odpověď…" style="flex:1;min-width:0"
             onclick="event.stopPropagation()" onkeydown="event.stopPropagation();if(event.key==='Enter')ukolOdpovedet('${t.id}')">
      <button class="btn dark sm" style="flex:none" onclick="event.stopPropagation();ukolOdpovedet('${t.id}')">Odpovědět</button>
    </div>`;
}
/* Jednorazovy prevod: stare odpovedi (pole v ukolu) -> doklady. Bezi jen
   u vedeni, po nacteni ukolu, a kazdy ukol zpracuje jednou. Autor stare
   odpovedi nema autorUid, takze ji uz nikdo neupravi — jen vedeni smaze. */
/* Stav 'probiha' uz neexistuje (26. 10. 2026) — vedeni ho pri prihlaseni
   prevede na 'nove'. Kazdy ukol jednou. */
let _prevodStavuBezi = false;
async function prevedStavyUkolu() {
  if (_prevodStavuBezi || !jsemVedeni()) return;
  const k = S.tasks.filter(t => t.stav === 'probiha');
  if (!k.length) return;
  _prevodStavuBezi = true;
  try { for (const t of k) await db.collection('tasks').doc(t.id).update({ stav: 'nove' }); }
  catch (e) { console.warn('prevod stavu ukolu', e); }
  _prevodStavuBezi = false;
}
let _prevodOdpovediBezi = false;
async function prevedOdpovedi() {
  if (_prevodOdpovediBezi || !jsemVedeni()) return;
  const kandidati = S.tasks.filter(t => Array.isArray(t.odpovedi) && t.odpovedi.length);
  if (!kandidati.length) return;
  _prevodOdpovediBezi = true;
  try {
    for (const t of kandidati) {
      const ref = db.collection('tasks').doc(t.id);
      const zije = await ref.collection('odpovedi').where('prevedeno', '==', true).limit(1).get();
      if (zije.empty) {
        for (const o of t.odpovedi) {
          await ref.collection('odpovedi').add({
            taskId: t.id, autorId: o.autorId || '', autorUid: '', autorJmeno: o.autorJmeno || '',
            text: o.text || '', date: o.date || '', time: o.time || '', naId: null, upraveno: [], smazano: null,
            prevedeno: true, createdAt: FV()
          });
        }
      }
      await ref.update({ odpovedi: firebase.firestore.FieldValue.delete(), odpPocet: firebase.firestore.FieldValue.increment(t.odpovedi.length) });
    }
    console.info('odpovedi prevedeny: ' + kandidati.length + ' ukolu');
  } catch (e) { console.warn('prevod odpovedi', e); }
  _prevodOdpovediBezi = false;
}
function fotkyUkolu(t) {
  if (!(t.photos || []).length) return '';
  return `<div style="display:flex;gap:6px;margin-top:6px;flex-wrap:wrap">${t.photos.map(f =>
    `<span onclick="event.stopPropagation();otevritFoto('${f.id}','','${jsAttr(t.title)}',this)" style="cursor:pointer"><img src="${f.thumb}" style="width:46px;height:46px;object-fit:cover;border-radius:8px;border:1px solid var(--line)"></span>`).join('')}</div>`;
}
/* Okno ukolu se musi umet prekreslit samo: odpovedi chodi zive z databaze
   a odkazy „reagovat / upravit / historie" meni jen stav. render() kresli
   jen #root, okno by zustalo stare (Marco 26. 10. 2026: „nejde mi reagovat").
   Pri obnove se zachova rozepsany text, kurzor i posun okna. */
function ukolModalOtevren(id) {
  const el = document.querySelector('#modal [data-ukol]');
  return !!el && (!id || el.getAttribute('data-ukol') === id);
}
function ukolModalObnov() {
  const id = S.ukolModalId;
  if (!id || !ukolModalOtevren(id)) return;
  const box = document.querySelector('#modal .mbox');
  const pamet = {}; const akt = document.activeElement; const fokus = akt && akt.id; let kurzor = null;
  box.querySelectorAll('input[id],textarea[id]').forEach(el => { if (el.type !== 'file') pamet[el.id] = el.value; });
  try { if (akt && akt.id && akt.selectionStart != null) kurzor = akt.selectionStart; } catch (e) {}
  const posun = box.scrollTop;
  ukolModal(id);
  Object.keys(pamet).forEach(k => { const el = document.getElementById(k); if (el) el.value = pamet[k]; });
  if (fokus) { const el = document.getElementById(fokus); if (el) { el.focus(); if (kurzor != null) { try { el.setSelectionRange(kurzor, kurzor); } catch (e) {} } } }
  const box2 = document.querySelector('#modal .mbox'); if (box2) box2.scrollTop = posun;
}
function prekresliUkol(id) { if (ukolModalOtevren(id)) ukolModalObnov(); else render(); }
function ukolModal(id) {
  if (id === 'novy') { S.ukolModalId = id; modal(novyUkolModalHtml()); return; }
  if (id === 'sablony') { S.ukolModalId = id; modal(sablonyModalHtml()); return; }
  const t = S.tasks.find(x => x.id === id); if (!t) return;
  S.ukolModalId = id;
  modal(`<h3 data-ukol="${id}">📌 ${esc(t.title)}</h3>
    <div class="muted" style="font-size:13px">🏗 ${esc((proj(t.pid) || {}).name || '')} · zadal <b>${esc(t.zadal || '?')}</b> ➜ <b>${esc(t.resp || 'nikomu')}</b> · ${terminChip(t)} ${(t.photos || []).length ? '📷' + t.photos.length : ''}</div>
    ${fotkyUkolu(t)}
    ${ukolDetailHtml(t)}
    <div class="aprv">${(jsemVedeni() || t.zadalId === mojeId()) ? `<button class="btn ghost" onclick="closeModal();ukolUpravit('${t.id}')">✏️ Upravit úkol</button>` : ''}<button class="btn dark" onclick="closeModal()">Zavřít</button></div>`);
}
function ukolNaleh(t) {
  const d = isoToday();
  if (!t.term) return '';
  return t.term < d ? 'po' : t.term === d ? 'dnes' : '';
}
/* Cas u terminu (Marco 3. 11. 2026): nepovinne termCas 'HH:MM'. Po terminu
   je ukol i dnes, kdyz uz cas prosel. */
function casTerminu(t) { return t && t.termCas ? ' ' + t.termCas : ''; }
function casProsel(t) { return !!(t && t.term === isoToday() && t.termCas && t.termCas < nowTime()); }
function terminChip(t) {
  const d = isoToday();
  if (!t.term) return '';
  if (t.term < d || casProsel(t)) return '<span class="badge b-red">❗ po termínu' + (t.term === d ? ' (' + t.termCas + ')' : '') + '</span>';
  if (t.term === d) return '<span class="badge b-wait">📅 dnes' + casTerminu(t) + '</span>';
  return '<span class="badge b-int">📅 do ' + fmtISO(t.term) + casTerminu(t) + '</span>';
}

function jeMuj(t) {
  if (!S.me) return false;
  if (respIdsOf(t).length) return jeOdpovedny(t, S.me.id);
  return t.resp === fullName(S.me) || (t.res || []).includes(fullName(S.me));
}
const userById = id => S.users.find(u => u.id === id) || (S.usersVse || []).find(u => u.id === id);
/* Komu se da zadat ukol (a predat klic): jen lide z firmy — kancelar,
   parta a subdodavatele (ti maji vlastni vchod, viewSub). Investor je
   klient — ukol mu nikdo zadavat nema. */
function lideProUkoly() {
  return S.users.filter(u => u.active !== false && u.typ && (u.typ.kanc || u.typ.teren || u.typ.sub) && !u.typ.inv)
    .sort((a, b) => (a.prijmeni || '').localeCompare(b.prijmeni || '', 'cs'));
}
function entriesOf(pid) { return S.entries.filter(e => e.pid === pid); }
function pendingEntries() { return S.entries.filter(e => e.status === 'pending'); }
function isOverdue(t) { return jeOtevreny(t) && !!t.term && (t.term < isoToday() || casProsel(t)); }
/* Tri stavy (Marco 26. 10. 2026, varianta 2): K udelani -> (parta odskrtne)
   Ke kontrole -> (vedeni potvrdi) Hotovo. Kdyz odskrtne vedeni, je hotovo
   rovnou. 'probiha' je starsi stav — vedeni ho pri prihlaseni prevede na
   'nove', do te doby se ukazuje jako K udelani. */
const STAVY = { nove: 'K udělání', probiha: 'K udělání', kontrola: 'Ke kontrole', hotovo: 'Hotovo' };
const STAVCOLOR = { nove: 'b-int', probiha: 'b-int', kontrola: 'b-wait', hotovo: 'b-ok' };
/* otevreny = jeste je co delat (ne hotovo, ne ke kontrole, ne sablona) */
function jeOtevreny(t) { return t.stav !== 'hotovo' && t.stav !== 'kontrola' && t.stav !== 'sablona'; }
function sBadge(s) { return s === 'approved' ? '<span class="badge b-ok">✓ schváleno</span>' : s === 'pending' ? '<span class="badge b-wait">⏳ čeká</span>' : '<span class="badge b-int">🔒 interní</span>'; }

/* ---------- mapy (Leaflet + OpenStreetMap, bez klíče a zdarma) ---------- */
const MAPS = {};
function mountMaps() {
  if (typeof L === 'undefined') return;
  document.querySelectorAll('[data-map]').forEach(el => {
    const lat = parseFloat(el.dataset.lat), lng = parseFloat(el.dataset.lng);
    if (el._map || !isFinite(lat) || !isFinite(lng)) return;
    const drag = el.dataset.drag === '1';
    const map = L.map(el, { scrollWheelZoom: false }).setView([lat, lng], 18);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    const marker = L.marker([lat, lng], { draggable: drag }).addTo(map);
    if (drag) marker.on('dragend', () => {
      const c = marker.getLatLng();
      const a = $('#pf-lat'), b = $('#pf-lng');
      if (a) a.value = c.lat.toFixed(7);
      if (b) b.value = c.lng.toFixed(7);
      /* Popisek platil pro adresu z vyhledavani. Po pretazeni uz spendlik
         nikde nesedi — lepsi zadny popisek nez lzivy. */
      S.geoLabel = '';
      const info = $('#pf-geoinfo');
      if (info) { info.style.display = 'none'; info.innerHTML = ''; }
    });
    el._map = map;
    MAPS[el.dataset.map] = { map, marker };
    setTimeout(() => map.invalidateSize(), 60);
  });
}
function showFormMap(lat, lng) {
  const el = $('#pf-mapwrap'), hint = $('#pf-maphint');
  if (!el) return;
  el.style.display = ''; if (hint) hint.style.display = '';
  el.dataset.lat = lat; el.dataset.lng = lng;
  if (el._map && MAPS.form) {
    MAPS.form.map.setView([lat, lng], 18);
    MAPS.form.marker.setLatLng([lat, lng]);
    setTimeout(() => MAPS.form.map.invalidateSize(), 60);
  } else mountMaps();
}
/* Souradnice z formulare. Cesky telefon i cesky clovek pisou desetinnou
   CARKU — parseFloat zna jen tecku a z „50,0236914" udelal rovnych 50,
   coz je stavba o padesat kilometru vedle a check-in nikomu nesedne. */
function gpsCislo(v) {
  const n = parseFloat(String(v == null ? '' : v).trim().replace(',', '.'));
  return isFinite(n) ? n : NaN;
}
/* Hrube hranice Ceska — nechceme presnost na metr, chceme chytit preklep,
   prohozene lat/lng a nulu uprostred Atlantiku. */
function gpsVCesku(lat, lng) {
  return isFinite(lat) && isFinite(lng) && lat >= 48 && lat <= 52 && lng >= 12 && lng <= 19;
}
function mapFromInputs() {
  const lat = gpsCislo($('#pf-lat').value), lng = gpsCislo($('#pf-lng').value);
  /* Rucne prepsana souradnice uz neodpovida nalezene adrese — popisek
     „Spendlik nastaven podle: …" by lhal, tak ho zahazujeme. Prazdny
     retezec (ne null) = uzivatel ho vedome zrusil. */
  S.geoLabel = '';
  const info = $('#pf-geoinfo');
  if (info) { info.style.display = 'none'; info.innerHTML = ''; }
  if (gpsVCesku(lat, lng)) showFormMap(lat, lng);
}
/* adresa -> souradnice pres Nominatim (OpenStreetMap)
   POZOR: nikdy nebrat mlcky prvni vysledek. "Nadrazni 15, Brno" vraci jako
   prvni Bedrichovice u Slapanic. Uzivatel musi vzdy videt, co dostal. */
async function geocodeAddress() {
  const q = ($('#pf-addr').value || '').trim();
  const box = $('#pf-geohits'), info = $('#pf-geoinfo');
  if (box) { box.style.display = 'none'; box.innerHTML = ''; }
  if (info) info.style.display = 'none';
  if (!q) { toast('Nejdřív vyplň adresu'); return; }
  if (!S.online) { toast('Hledání adresy potřebuje internet'); return; }
  toast('Hledám adresu…');
  try {
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=cz&q=' + encodeURIComponent(q);
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    const j = await res.json();
    if (!j || !j.length) { toast('Adresu se nepodařilo najít — zkus ji napsat jinak'); return; }
    S.geoHits = j;
    if (j.length === 1) { pickGeo(0); return; }
    if (!box) return;
    box.style.display = '';
    box.innerHTML = `<div class="inote"><b>Našel jsem ${j.length} možností.</b> Vyber tu správnou —
      dokud nevybereš, GPS se nenastaví. (Stejná ulice bývá v desítkách měst.)</div>` +
      j.map((d, i) => `<div class="urow" style="cursor:pointer;border-radius:8px;padding:9px 8px;align-items:flex-start"
        onclick="pickGeo(${i})"><span class="uav" style="margin-top:1px">${i + 1}</span>
        <span style="line-height:1.4">${esc(d.display_name)}</span></div>`).join('');
  } catch (e) { toast('Hledání se nepovedlo — zkus to znovu'); }
}
function pickGeo(i) {
  const d = (S.geoHits || [])[i]; if (!d) return;
  const lat = +parseFloat(d.lat).toFixed(7), lng = +parseFloat(d.lon).toFixed(7);
  $('#pf-lat').value = lat; $('#pf-lng').value = lng;
  S.geoLabel = d.display_name;
  const box = $('#pf-geohits');
  if (box) { box.style.display = 'none'; box.innerHTML = ''; }
  const info = $('#pf-geoinfo');
  if (info) { info.style.display = ''; info.innerHTML = '📍 <b>Nastaveno podle:</b> ' + esc(d.display_name); }
  showFormMap(lat, lng);
  toast('GPS nastavena ✓ Zkontroluj špendlík na mapě');
}

/* ---------- Drive most (Apps Script) ---------- */
/* Akce, ktere jen CTOU — u nich je bezpecne poslat dotaz znovu, kdyz
   odpoved nedorazi. Zapisujici akce (upload, createFolder, notify) tady
   ZAMERNE nejsou: kdyby soubor doopravdy nahrany byl a ztratila se jen
   odpoved, druhy pokus by ho nahral podruhe. */
const DRIVE_OPAKOVATELNE = ['listPodklady', 'getFile', 'getPhoto', 'readProject', 'findFolder', 'findByKey'];
/* Zjisteno 2. 9. 2026: zhruba kazdy druhy dotaz na most se vratil jako
   404, a to i kdyz o chvili pozdeji stejny dotaz prosel. Ve vypisu spusteni
   Apps Scriptu po tech neuspesnych neni ANI JEDEN zaznam — pozadavek se
   tedy ke skriptu vubec nedostal a nejde o chybu v jeho kodu, ale o cestu
   k nemu (Google presmerovava /exec na googleusercontent.com a to obcas
   selze). Fronta fotek si s tim uz poradit umela, ale vypis podkladu ani
   srovnani slozky pro investora ne — tam to clovek videl jako chybu.
   Dva tiche pokusy navic to schovaji. */
async function driveCall(payload, pokus) {
  if (S.nahled) return nahledZablokovano();   /* ani na Drive se v rezimu ocima nic neposila */
  if (!CFG.scriptUrl) throw new Error('Drive most není nastaven (config.js → scriptUrl)');
  const res = await fetch(CFG.scriptUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload) });
  /* Kdyz Google zrovna nestiha nebo se prihlaseni presmeruje, most vrati
     HTML stranku misto odpovedi. Driv na tom spadlo res.json() a fronta to
     pocitala jako VADU SOUBORU — pet takovych vypadku (klidne rozlozenych
     do dnu) a originalni fotka se z telefonu smazala navzdy. Takova chyba
     je pritom docasna: oznacime ji, at ji fronta pozna a nepocita. */
  const txt = await res.text();
  let j;
  try { j = JSON.parse(txt); }
  catch (e) {
    const err = new Error('most neodpovedel daty (' + res.status + ')');
    err.docasne = true;
    throw err;
  }
  if (!res.ok) { const err = new Error('most vratil chybu ' + res.status); err.docasne = true; throw err; }
  if (j.error) throw new Error(j.error);
  return j;
}
/* Obal kolem driveCall: docasny vypadek zkusi jeste dvakrat, mezi pokusy
   chvili poceka. Trvalou chybu (most rekl "nemas pravo") vrati hned —
   opakovat ji nema smysl a jen by to zdrzelo. */
async function driveCallOpakuj(payload) {
  const lze = DRIVE_OPAKOVATELNE.indexOf(payload && payload.action) >= 0;
  let posledni;
  for (let i = 0; i < (lze ? 3 : 1); i++) {
    try { return await driveCall(payload); }
    catch (e) {
      posledni = e;
      if (!e.docasne || i === 2) throw e;
      console.warn('most nedorazil (' + e.message + '), pokus ' + (i + 2) + ' ze 3');
      await new Promise(r => setTimeout(r, 700 * (i + 1)));
    }
  }
  throw posledni;
}
function driveViewUrl(id) { return 'https://drive.google.com/file/d/' + id + '/view'; }
/* Nazev pro ulozeni souboru z mostu. Odkaz na blob: nejde otevrit do noveho
   okna (prohlizece to blokuji a v aplikaci na plose telefonu to nefunguje
   vubec) — musi mit priznak download, a k nemu rozumne jmeno s priponou. */
function nazevKeStazeni(titulek, mime) {
  const pripony = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/webp': 'webp', 'application/pdf': 'pdf' };
  const zaklad = String(titulek || 'soubor').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60) || 'soubor';
  const pripona = pripony[mime] || (String(mime || '').split('/')[1] || '').replace(/[^a-z0-9]/gi, '').slice(0, 5);
  return /\.[a-z0-9]{2,5}$/i.test(zaklad) || !pripona ? zaklad : zaklad + '.' + pripona;
}

/* ---------- fronta na Drive ----------
   Drive se puvodne fotka v plne kvalite zahodila, kdyz byl telefon offline —
   v zaznamu zustal jen maly nahled a original uz nikde nebyl. Presne v suterenu
   a v jadru, kde neni signal, se ale foti to nejdulezitejsi.
   Ted se plna verze ulozi do telefonu (IndexedDB, na rozdil od localStorage
   uveze i stovky MB) a odesle se sama, jakmile je signal. Zaznam v deniku
   vznikne hned, driveId se do nej doplni pozdeji. */
const FRONTA = { db: 'vrana-fronta', store: 'soubory' };
let _frontaBezi = false;
function frontaOpen() {
  return new Promise((ok, no) => {
    if (!window.indexedDB) return no(new Error('bez IndexedDB'));
    const r = indexedDB.open(FRONTA.db, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(FRONTA.store)) r.result.createObjectStore(FRONTA.store, { keyPath: 'id', autoIncrement: true }); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
function frontaTx(mode, fn) {
  return frontaOpen().then(d => new Promise((ok, no) => {
    const t = d.transaction(FRONTA.store, mode), st = t.objectStore(FRONTA.store);
    let vysledek; try { vysledek = fn(st); } catch (e) { return no(e); }
    t.oncomplete = () => ok(vysledek && vysledek.result !== undefined ? vysledek.result : vysledek);
    t.onerror = () => no(t.error);
  }));
}
/* Kazda polozka dostane vlastni klic. Most si ho ulozi k souboru na Disku,
   a kdyz se odpoved po ceste ztrati (Google obcas misto odpovedi vrati
   stranku „nenalezeno"), appka se uz na tutez fotku neposila znovu —
   zepta se mostu podle klice, jestli uz tam neni. Bez toho se jedna fotka
   objevila na Disku i trikrat a v appce porad „cekala" (Falat, 6.–7. 10. 2026). */
function frontaKlic() {
  const b = new Uint8Array(12); crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}
async function frontaPridat(polozka) {
  if (S.nahled) return nahledZablokovano();   /* fotka by se jinak odeslala pozdeji pod cizim jmenem */
  if (!polozka.klic) polozka.klic = frontaKlic();
  await frontaTx('readwrite', st => st.add(polozka));
  await frontaSpocitat();
}
async function frontaVse() {
  try { return await frontaTx('readonly', st => st.getAll()) || []; } catch (e) { return []; }
}
async function frontaSmazat(id) { try { await frontaTx('readwrite', st => st.delete(id)); } catch (e) {} }
async function frontaSpocitat() {
  try {
    const v = await frontaVse();
    S.frontaPocet = v.filter(x => !x.selhalo).length;
    S.frontaSelhalo = v.filter(x => x.selhalo);
  } catch (e) { S.frontaPocet = 0; S.frontaSelhalo = []; }
  render();
}
/* Zkusit selhale polozky znovu — rucne, tlacitkem. Pocitadlo pokusu se
   vynuluje, at maji cistych pet pokusu. */
async function frontaZkusitZnovu() {
  const v = (await frontaVse()).filter(x => x.selhalo);
  for (const it of v) {
    it.selhalo = false; it.pokusy = 0; delete it.chyba;
    try { await frontaTx('readwrite', st => st.put(it)); } catch (e) {}
  }
  await frontaSpocitat();
  toast(v.length + (v.length === 1 ? ' soubor se zkusí odeslat znovu' : ' souborů se zkusí odeslat znovu'));
  frontaOdeslat();
}
/* Trvale zahodit — az kdyz clovek rekne, ze o soubor nestoji. */
async function frontaZahodit() {
  const v = (await frontaVse()).filter(x => x.selhalo);
  if (!v.length) return;
  if (!await potvrd('Opravdu zahodit ' + v.length + ' ' + (v.length === 1 ? 'soubor' : 'souborů') + ', které se nepodařilo odeslat?\n\n'
    + 'Fotky se tím ztratí nadobro — na Disk se nikdy nedostaly.', '🗑 Zahodit')) return;
  for (const it of v) await frontaSmazat(it.id);
  await frontaSpocitat();
  toast('Zahozeno');
}
/* Technicka chyba -> lidska veta. Co clovek s tim ma udelat, ne kde to padlo. */
function frontaChybaText(e) {
  const kod = (e && e.code) || '', txt = String((e && e.message) || e || '');
  if (kod === 'not-found' || /No document to update/i.test(txt)) return 'Záznam, ke kterému fotka patřila, už neexistuje — smaž ji tlačítkem Zahodit';
  if (kod === 'permission-denied') return 'Do záznamu už nejde zapsat (vedení ho mezitím uzavřelo)';
  if (/most vratil chybu|most neodpovedel|nenalezen/i.test(txt)) return 'Disk neodpověděl — zkus to znovu';
  if (/moc velk|too large|exceeds/i.test(txt)) return 'Soubor je moc velký';
  if (/slo[žz]k/i.test(txt)) return txt.slice(0, 120);
  return 'Nepovedlo se (' + txt.slice(0, 80) + ')';
}
/* Co je ta polozka: druh + stavba + den — jen „Falat.jpg" nikomu nic nerekne. */
function frontaPolozkaPopis(x) {
  const druh = x.druh === 'selfie' ? '🤳 ověřovací fotka' : x.druh === 'priloha' ? '📄 příloha' : x.druh === 'nahled' ? '🖼 fotka' : x.original ? '🖼 fotka (plná)' : '📎 soubor';
  const kam = x.fotkaStavbyId ? 'ke stavbě' : x.entryId ? 'k zápisu' : x.attendanceId ? 'k docházce' : '';
  const p = proj(x.pid) || {};
  return `<b>${druh}</b>${kam ? ' ' + kam : ''}${p.name ? ` · 🏗 ${esc(p.name)}` : ''}${x.date ? ` · 📅 ${fmtISO(x.date)}` : ''}`;
}
/* Karta na nastence: co se nepodarilo odeslat. Driv se to reklo jen bublinou
   na tri vteriny — a fotka se pritom mazala. */
function kartaFrontaSelhala() {
  const v = S.frontaSelhalo || [];
  if (!v.length) return '';
  return `<div class="card" style="border-color:var(--red)">
    <h3>⚠ Nepodařilo se odeslat na Disk (${v.length})</h3>
    <div class="note" style="margin-top:0">Soubory zůstaly v telefonu, nic se neztratilo.
      Nejčastěji za to může výpadek Disku — zkus je poslat znovu. Když u položky stojí, že záznam už neexistuje, dej Zahodit.</div>
    ${v.slice(0, 8).map(x => `<div class="urow" style="align-items:flex-start">${x.thumb ? `<img src="${x.thumb}" style="width:40px;height:40px;object-fit:cover;border-radius:7px;flex:none">` : '<span>📎</span>'}
      <div style="min-width:0;flex:1"><div style="font-size:13px">${frontaPolozkaPopis(x)}</div>
      <div style="font-size:12px;color:var(--red);margin-top:2px">${esc(x.chyba || 'Nepovedlo se')}</div></div></div>`).join('')}
    ${v.length > 8 ? `<div class="muted" style="font-size:12px">… a další ${v.length - 8}</div>` : ''}
    <div class="aprv"><button class="btn amber sm" onclick="frontaZkusitZnovu()">↻ Zkusit znovu</button>
      <button class="btn ghost sm" onclick="frontaZahodit()">🗑 Zahodit</button></div>
  </div>`;
}
/* Odesle vsechno, co ceka. Bezi po jedne polozce, aby se dva zapisy do stejneho
   deniku neprepsaly navzajem. Co se nepovede, zustane ve fronte na priste. */
/* Dochazka se kresli po strankach. Kazdy radek nese overovaci selfie primo
   v dokumentu (base64), takze 350 radku znamenalo devet megabajtu HTML —
   a to se prekreslovalo pri KAZDEM pichnuti kohokoli z party. Rano mezi
   sedmou a osmou to byly desitky takovych prekresleni za sebou. */
const ORG_STRANKA = 40;
const FRONTA_POKUSU = 5;   // po kolika marnych pokusech (mimo vypadku site) polozku vzdame
/* Vypadek site vypada jinak nez odmitnuti mostem: fetch spadne na TypeError
   („Failed to fetch" / „Load failed"), zadna odpoved nedorazi. Takovy pokus
   se nesmi pocitat, jinak by pulden bez signalu smazal partě fotky. */
function jeVypadekSite(e) {
  if (e && e.docasne) return true;            /* most odpovedel HTML nebo chybou serveru */
  if (!navigator.onLine || !S.online) return true;
  if (e instanceof TypeError) return true;
  return /failed to fetch|load failed|network|timed? ?out/i.test(String((e && e.message) || ''));
}
/* Bez znamé složky na Disku se NENAHRÁVÁ.
   Most si pro zakázku bez vyplněné složky založí náhradní „<CN>_<klient>_SYSTEM"
   vedle té správné a soubory se rozutečou do dvou míst. Takhle vzniklo těch
   sedm složek, co teď leží na Disku. Zadání Marca 2. 9. 2026: složky se
   zakládají podle master planu, ne samy od sebe.

   Devět z deseti nových zakázek má složku na Disku dávno hotovou, takže ji
   stačí najít podle čísla CN a zapamatovat u stavby — příště se nehledá.
   Když se nenajde, řekne se to nahlas a soubor počká ve frontě. Neztratí se. */
async function slozkaProUpload(cn, pid) {
  const p = pid ? proj(pid) : (S.projects || []).find(x => (x.cn || '') === cn);
  if (p && p.driveFolderId) return p.driveFolderId;
  if (!cn) return '';
  let nalezene = [];
  try {
    const j = await driveCallOpakuj({ action: 'findFolder', cn, rootId: CFG.driveRootFolderId });
    /* Náhradní složky se ZÁMĚRNĚ přeskakují — jinak bychom se na jednu z nich
       napojili natrvalo a nepořádek by se tím posvětil. */
    nalezene = (j.folders || []).filter(f => !/_SYSTEM$/i.test(f.name || ''));
  } catch (e) { return ''; }
  if (nalezene.length !== 1) return '';
  if (p && !p.driveFolderId) {
    await db.collection('projects').doc(p.id).update({ driveFolderId: nalezene[0].id }).catch(() => {});
  }
  return nalezene[0].id;
}
/* Zepta se mostu, jestli uz soubor s timhle klicem ve slozce je. Vraci
   fileId nebo '' — nikdy nehazi, aby se fronta chovala stejne jako driv,
   kdyz most tuhle akci (zatim) nezna. */
async function frontaNajdiPodleKlice(folderId, klic) {
  if (!klic) return '';
  try {
    const j = await driveCallOpakuj({ action: 'findByKey', folderId, klic, rootId: CFG.driveRootFolderId });
    return (j && j.fileId) || '';
  } catch (e) { console.warn('fronta: hledani podle klice', e); return ''; }
}
/* Dokud se odesila, displej nezhasne (Wake Lock). Zhasnuty telefon
   odesilani zastavi a parta pak vidi „ceka na odeslani" cely den. Kde to
   prohlizec neumi, nic se nedeje. */
let _zamekObrazovky = null;
async function obrazovkuDrzet() {
  try { if (navigator.wakeLock && !_zamekObrazovky) _zamekObrazovky = await navigator.wakeLock.request('screen'); } catch (e) {}
}
function obrazovkuPustit() {
  try { if (_zamekObrazovky) _zamekObrazovky.release(); } catch (e) {}
  _zamekObrazovky = null;
}
/* Odznak v hlavicce se meni po kazde polozce — prekreslit jen jeho, ne celou
   obrazovku (render() by clovekovi utekl pod rukama). */
function updBadge() {
  const el = document.getElementById('frontabadge');
  if (el) el.outerHTML = frontaBadgeHtml();
}
function frontaBadgeHtml() {
  if (S.frontaPrubeh && S.frontaPrubeh.celkem) {
    return `<span id="frontabadge" class="badge b-wait" title="Odesílám fotky na Disk — nech appku otevřenou, dokud to nedoběhne.">⬆ odesílám ${S.frontaPrubeh.hotovo + 1 > S.frontaPrubeh.celkem ? S.frontaPrubeh.celkem : S.frontaPrubeh.hotovo + 1}/${S.frontaPrubeh.celkem}</span>`;
  }
  if (S.frontaPocet && S.frontaPozadi) {
    return `<span id="frontabadge" class="badge b-wait" title="Telefon nahrává fotky na Disk sám — i když appku zavřeš. Průběh vidíš v oznámeních.">⬆ ${S.frontaPozadi} nahrává telefon na pozadí</span>`;
  }
  if (S.frontaPocet) {
    return `<span id="frontabadge" class="badge ${S.online ? 'b-wait' : 'b-int'}" title="${S.online ? 'Fotky čekají na odeslání — odešlou se, jakmile bude appka chvíli otevřená.' : 'Fotky a přílohy čekají, až bude signál. Neztratí se — appka je odešle sama.'}">🕓 ${S.frontaPocet} čeká na odeslání</span>`;
  }
  return '<span id="frontabadge"></span>';
}
/* Background Fetch: jen kde ho prohlížeč umí (Android Chrome; iPhone ne)
   a service worker už běží. */
/* POZOR na poradi pri startu: fronta se spousti hned po nacteni, ale
   service worker je pripraveny az o chvili pozdeji. Bez cekani se prvni
   pruchod rozjel postaru na popredi, drzel zamek celou dobu, co byla appka
   otevrena, a telefon nedostal nic k predani (David, 26. 10. 2026). */
async function frontaPozadiManager() {
  try {
    if (!('BackgroundFetchManager' in window) || !navigator.serviceWorker) return null;
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 4000))]);
    if (reg) S.swReg = reg;
    return (reg && reg.active && reg.backgroundFetch) ? reg.backgroundFetch : null;
  } catch (e) { return null; }
}
function frontaZnackaPozadi(it) { return 'fronta-' + it.id + '-' + it.klic; }
async function frontaPredatPozadi(pozadi, it, slozka) {
  const telo = JSON.stringify({
    action: 'upload', folderId: slozka, rootId: CFG.driveRootFolderId,
    cn: it.cn, client: it.client, folderName: it.folderName || '', date: it.date, name: it.name,
    druh: it.druh || 'foto', klic: it.klic,
    data: String(it.data).split(',')[1], mime: it.mime || 'application/octet-stream'
  });
  const popis = it.druh === 'selfie' ? 'fotka z docházky' : it.druh === 'priloha' ? 'příloha' : it.original ? 'fotka (plná)' : 'fotka';
  await pozadi.fetch(frontaZnackaPozadi(it),
    [new Request(CFG.scriptUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: telo })],
    { title: 'Deník staveb — ' + popis + ' na Disk', icons: [{ src: './icon-192.png', sizes: '192x192', type: 'image/png' }], uploadTotal: telo.length });
}
async function frontaOdeslat() {
  if (_frontaBezi || !S.online || !CFG.scriptUrl) return;
  /* Zamek MUSI byt driv nez prvni await — jinak dve soucasna volani
     (navrat signalu, casovac po 90 s, odeslani zapisu) projdou obe
     a tataz fotka se na Drive nahraje dvakrat. */
  _frontaBezi = true;
  /* Polozky oznacene jako selhale se uz samy nezkousi — cekaji, az je nekdo
     posle znovu tlacitkem. Frontu neblokuji. */
  const cekaji = (await frontaVse()).filter(x => !x.selhalo);
  if (!cekaji.length) { _frontaBezi = false; return; }
  /* Nejdriv to male a dulezite: selfie z dochazky, prohlizeci kopie fotek
     (z nich cte denik, galerie i portal) a prilohy. Originaly o 3 MB jdou
     az nakonec — kdyz clovek appku zavre v pulce, ma uz aspon vsechny
     fotky videt. Falat mel 68 polozek a prochazely po paru za navstevu. */
  const PORADI = { selfie: 0, nahled: 1, priloha: 2, foto: 3 };
  cekaji.sort((a, b) => ((a.druh in PORADI ? PORADI[a.druh] : 2) - (b.druh in PORADI ? PORADI[b.druh] : 2)) || ((a.id || 0) - (b.id || 0)));
  S.uploading++; S.frontaPrubeh = { hotovo: 0, celkem: cekaji.length }; render();
  obrazovkuDrzet();
  let zmeskano = 0, docasnych = 0, pozadiBezi = 0;
  const pozadi = await frontaPozadiManager();   // jednou za pruchod, az je service worker pripraveny
  try {
    for (const it of cekaji) {
      if (!S.online) break;
      S.frontaPrubeh = { hotovo: S.frontaPrubeh.hotovo, celkem: cekaji.length }; updBadge();
      try {
        let fileId = it.fileId;
        if (!fileId) {
          const slozka = await slozkaProUpload(it.cn, it.pid);
          if (!slozka) {
            /* Radši ať soubor počká, než aby skončil v náhradní složce.
               Vedení to uvidí v kartě „čeká na odeslání" a po napojení
               složky ho pošle tlačítkem znovu. */
            it.selhalo = true;
            it.chyba = 'Stavba nemá na Disku složku — napoj ji u zakázky a pošli znovu';
            try { await frontaTx('readwrite', st => st.put(it)); } catch (e2) {}
            console.warn('fronta: stavba bez slozky na Disku, nenahravam', it.cn || '');
            zmeskano++;
            continue;
          }
          /* Stare polozky (pred zavedenim klice) ho dostanou ted, at se
             i u nich pozna, co uz na Disku je. */
          if (!it.klic) { it.klic = frontaKlic(); try { await frontaTx('readwrite', st => st.put(it)); } catch (e2) {} }
          /* Uz jsme to jednou poslali a odpoved se ztratila? Nejdriv se
             zeptat podle klice — je to par bajtu misto dalsich 3 MB
             a hlavne zadny duplikat. */
          /* NA POZADÍ (Android Chrome): nahrání se předá systému a dokončí
             se i po zavření appky nebo zhasnutí displeje. Výsledek zapíše
             service worker k položce (fileId), tady už jen hlídáme, co běží. */
          if (pozadi) {
            const znacka = frontaZnackaPozadi(it);
            const bezi = await pozadi.get(znacka).catch(() => null);
            if (bezi && !bezi.result) { pozadiBezi++; continue; }      // telefon na tom pracuje
          }
          if (it.odeslano) fileId = await frontaNajdiPodleKlice(slozka, it.klic);
          if (!fileId && pozadi) {
            it.odeslano = true; it.pozadi = true; it.most = CFG.scriptUrl;
            try { await frontaTx('readwrite', st => st.put(it)); } catch (e2) {}
            try {
              await frontaPredatPozadi(pozadi, it, slozka);
              pozadiBezi++;
              continue;                                   // dokončí telefon, výsledek zapíše service worker
            } catch (e2) {
              /* Systém to nevzal (třeba plná paměť telefonu) — pošleme to
                 po staru, při otevřené appce. */
              console.warn('fronta: pozadi nevzalo, posilam rovnou', e2);
              it.pozadi = false;
            }
          }
          if (!fileId) {
            it.odeslano = true;
            try { await frontaTx('readwrite', st => st.put(it)); } catch (e2) {}
            let j;
            try {
              j = await driveCall({
                action: 'upload', folderId: slozka, rootId: CFG.driveRootFolderId,
                cn: it.cn, client: it.client, folderName: it.folderName || '', date: it.date, name: it.name,
                druh: it.druh || 'foto',          // most podle toho vybere podsložku v 09_Denik_staveb
                klic: it.klic,
                data: String(it.data).split(',')[1], mime: it.mime || 'application/octet-stream'
              });
            } catch (e) {
              /* Pozadavek odesel, jen odpoved nedorazila: soubor na Disku
                 nejspis uz je. Zeptat se podle klice driv, nez to vzdame. */
              if (!(e && e.docasne)) throw e;
              const nalezeno = await frontaNajdiPodleKlice(slozka, it.klic);
              if (!nalezeno) throw e;
              j = { fileId: nalezeno };
            }
            fileId = j.fileId;
          }
          /* Most odpovedel, ale soubor nezalozil. Opakovani nepomuze a zapis
             `undefined` by Firestore odmitl — polozku proto rovnou vzdame,
             at nedrzi frontu (za ni cekaji dalsi fotky i selfie z dochazky). */
          if (!fileId) {
            console.warn('fronta: most nevratil fileId — polozka vyrazena', it.name || '');
            await frontaSmazat(it.id);
            zmeskano++;
            continue;
          }
          /* fileId si ulozime do polozky HNED: kdyz zapis do zaznamu nevyjde,
             pristi pokus uz fotku NEnahrava na Drive znovu (zadne duplikaty),
             jen dopise driveId. Data fotky uz nejsou potreba. */
          it.fileId = fileId; delete it.data;
          try { await frontaTx('readwrite', st => st.put(it)); } catch (e2) { console.warn('fronta put', e2); }
        }
        await frontaZapsatDoZaznamu(it, fileId);
        await frontaSmazat(it.id);
        S.frontaPrubeh.hotovo++; S.frontaPocet = Math.max(0, S.frontaPocet - 1); updBadge();
      } catch (e) {
        /* permission-denied = TRVALA chyba: zaznam mezitim opustil stav
           pending (vedeni ho schvalilo / dalo jen interni / smazalo) a autor
           uz do nej zapsat nesmi. Polozku vyradime — jinak by navzdy
           blokovala celou frontu (selfie z dochazky, dalsi fotky). */
        if (e && (e.code === 'permission-denied' || e.code === 'not-found')) {
          console.warn('fronta: polozka vyrazena — do zaznamu uz nejde zapsat (' + e.code + ')', it.entryId || it.attendanceId || it.fotkaStavbyId || '', e);
          await frontaSmazat(it.id);
          continue;
        }
        /* Vypadl signal? Nic nepocitame a zkusime priste — parta foti
           v suterenech, kde je bez signalu klidne cely den. */
        if (jeVypadekSite(e)) {
          /* Opravdu bez signalu — konec, zkusime priste. Ale kdyz telefon
             signal ma a jen Google vratil misto odpovedi stranku
             „nenalezeno" (stava se zhruba kazde treti volani), jedeme dal
             na dalsi polozku; tahle prijde na radu znovu za chvili. */
          if (!navigator.onLine || !S.online || !(e && e.docasne)) { console.warn('fronta: bez signalu, zkusim priste', e); break; }
          docasnych++; console.warn('fronta: most neodpovedel, jdu na dalsi', e.message);
          continue;
        }
        /* Most odpovedel, ale polozku odmitl (moc velky soubor, chyba v
           zaznamu). Opakovani nejspis nepomuze — po par pokusech ji vzdame,
           jinak by zablokovala celou frontu navzdy a za ni by uz neproslo
           nic: dalsi fotky, prilohy ani selfie z dochazky. */
        it.pokusy = (it.pokusy || 0) + 1;
        if (it.pokusy >= FRONTA_POKUSU) {
          /* Polozku uz nezkousime, ale ANI NEMAZEME. Driv se smazala a s ni
             i jedina plna verze fotky, kterou clovek vyfotil — nenavratne.
             Ted zustane oznacena jako selhala: frontu neblokuje (preskakuje
             se), z pocitadla vypadne, a vedeni ji vidi v nastenkove karte
             a muze ji poslat znovu. */
          console.warn('fronta: polozka vzdana po ' + it.pokusy + ' pokusech', it.name || '', e);
          it.selhalo = true;
          it.chyba = frontaChybaText(e);
          try { await frontaTx('readwrite', st => st.put(it)); } catch (e3) {}
          zmeskano++;
          continue;
        }
        try { await frontaTx('readwrite', st => st.put(it)); } catch (e3) {}
        console.warn('fronta', e);
        continue;   /* dalsi polozky nedrzime — jedna vadna nesmi zastavit vsechny */
      }
    }
  } finally {
    _frontaBezi = false; S.uploading--; S.frontaPrubeh = null; S.frontaPozadi = pozadiBezi;
    obrazovkuPustit();
    if (zmeskano) toast('⚠ ' + zmeskano + (zmeskano === 1 ? ' soubor se nepodařilo odeslat' : ' souborů se nepodařilo odeslat') + ' — zůstaly v telefonu, pošleš je znovu z nástěnky.');
    await frontaSpocitat();
    /* Zbyva-li co poslat a signal je, nejdeme spat na 90 s — pokracujeme
       za par vterin. Pri otevrene appce tak fronta jede v kuse. */
    if (S.frontaPocet && S.online && docasnych) setTimeout(frontaOdeslat, 4000);
  }
}
async function frontaZapsatDoZaznamu(it, fileId) {
  /* Fotka ke stavbe (bez zapisu) ma vlastni doklad — zapisuje se tam, ne do
     zapisu. Stejne dve pole jako u fotky v zapisu. */
  if (it.fotkaStavbyId) {
    const pole = (it.druh === 'foto' && it.original) ? 'origId' : 'driveId';
    const ref = db.collection('fotky_stavby').doc(it.fotkaStavbyId);
    /* Fotku mezitim nekdo smazal nebo nahrani zahodil — neni kam odkaz
       dopsat. Driv to padalo petkrat na „No document to update" a viselo
       v „Nepodarilo se odeslat" (Falat, 27. 10. 2026). Soubor na Disku
       zustava, polozka se povazuje za vyrizenou. */
    const snap = await ref.get();
    if (!snap.exists) { console.warn('fronta: fotka ke stavbe uz neexistuje, polozka vyrazena', it.fotkaStavbyId); return; }
    await ref.update({ [pole]: fileId });
    /* fotku už mohl převzít zápis — ten potřebuje odkaz taky, jinak by měl navždy jen dlaždici */
    for (const e of (S.entries || []).filter(x => (x.photos || []).some(ph => ph.fotkaStavbyId === it.fotkaStavbyId))) {
      try { const fresh = await cerstveFotky(e.id, e.photos); await db.collection('entries').doc(e.id).update({ photos: fresh.map(ph => ph.fotkaStavbyId === it.fotkaStavbyId ? { ...ph, [pole]: fileId } : ph) }); }
      catch (err) { console.warn('odkaz do zapisu z fotky ke stavbe', err); }
    }
    return;
  }
  if (it.druh === 'selfie') {
    if (!it.attendanceId) return;
    await db.collection('attendance').doc(it.attendanceId).update({ selfieDriveId: fileId }).catch(() => {});
    return;
  }
  if (!it.entryId) return;
  const ref = db.collection('entries').doc(it.entryId);
  const snap = await ref.get();
  if (!snap.exists) return;
  const e = snap.data();
  if (it.druh === 'foto' || it.druh === 'nahled') {
    /* Na fotku ted jdou na Drive DVA soubory a kazdy ma v zaznamu sve pole:
       - 'nahled' (prohlizeci kopie 1600 px) -> driveId — z nej cte prohlizeni,
         galerie i portal, presne jako driv;
       - 'foto' s priznakem original -> origId — puvodni soubor z telefonu
         i s metadaty (datum, GPS), otevira ho „Plné rozlišení".
       Polozka 'foto' BEZ priznaku je jeste ze stare fronty (pred touto
       zmenou) — byla to prohlizeci kopie, patri tedy dal do driveId. */
    const pole = (it.druh === 'foto' && it.original) ? 'origId' : 'driveId';
    const photos = (e.photos || []).map(ph => ph.id === it.photoId ? { ...ph, [pole]: fileId } : ph);
    await ref.update({ photos });
    /* Zrcadleni na portal smi jen admin — u pracovnika by spadlo i po
       uspesnem zapisu fotek a polozka by se vracela do fronty. Portal se
       stejne prekresli, kdyz vedeni zaznam schvali nebo prepne fotku. */
    if (e.status === 'approved' && S.meAuth && S.meAuth.role === 'admin') {
      try { await mirrorEntry({ ...e, id: it.entryId, photos }); } catch (err) { console.warn('zrcadleni po fronte', err); }
    }
  } else {
    const attachments = [...(e.attachments || []), { name: it.name, driveId: fileId, mime: it.mime || '' }];
    await ref.update({ attachments });
  }
}
window.addEventListener('online', () => setTimeout(frontaOdeslat, 1500));
/* Po návratu do appky service worker mezitím mohl dopsat fileId k položkám
   nahraným na pozadí — rovnou je dopíšeme do záznamů. */
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(frontaOdeslat, 800); });
setInterval(() => { if (S.online) frontaOdeslat(); }, 90000);

/* ---------- image pipeline ---------- */
function fileToImage(file) {
  return new Promise((ok, no) => { const img = new Image(); img.onload = () => ok(img); img.onerror = no; img.src = URL.createObjectURL(file); });
}
function scaleJpeg(img, maxPx, q) {
  const r = Math.min(1, maxPx / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
/* Zmensi hotovou data-URL fotku v prohlizeci. Most vraci rovnou 1600px
   verzi (Google zmensovani na serveru odmita) — na portal ale staci
   1100 px jako driv, at ma dokument ~220 kB a ne pres pul mega.
   Kdyz se zmenseni nepovede, vrati se original — je pod limitem 1 MB,
   takze fotku neni duvod zahazovat. */
function zmensitDataUrl(dataUrl, maxPx, q) {
  return new Promise(ok => {
    const img = new Image();
    img.onload = () => { try { ok(scaleJpeg(img, maxPx, q)); } catch (e) { ok(dataUrl); } };
    img.onerror = () => ok(dataUrl);
    img.src = dataUrl;
  });
}
/* Strop poctu fotek na jeden zaznam: dokument ma limit 1 MB. Od 13. 10. 2026
   (Marco) az 20 fotek — proto je nahled do databaze mensi (320 px, ~15–35 kB)
   a vedle poctu se hlida i SOUCET bajtu nahledu (FOTKY_BAJTU_MAX), aby se
   zaznam s hodne „tezkymi" nahledy nikdy tise neulozil. */
const MAX_FOTEK_ZAZNAMU = 20;
const FOTKY_BAJTU_MAX = 820000;   // nahledy dohromady; zbytek dokumentu (text, prilohy, pocasi) je male
const fotkyBajtu = photos => (photos || []).reduce((a, ph) => a + ((ph && ph.thumb) ? ph.thumb.length : 0), 0);
/* Vejde se dalsi fotka? Pocet i bajty. Vraci text duvodu, nebo ''. */
function fotkaSeNevejde(photos, dalsiThumb) {
  if ((photos || []).length >= MAX_FOTEK_ZAZNAMU) return 'Do jednoho zápisu jde nejvíc ' + MAX_FOTEK_ZAZNAMU + ' fotek — další dej do nového zápisu.';
  if (fotkyBajtu(photos) + ((dalsiThumb && dalsiThumb.length) || 0) > FOTKY_BAJTU_MAX) return 'Víc fotek se do tohoto zápisu nevejde (náhledy by přesáhly velikost záznamu) — další dej do nového zápisu.';
  return '';
}
/* Nahradni dlazdice pro fotku, ktere prohlizec neumi vyrobit nahled
   (typicky HEIC mimo iPhone) — bez ni by v mrizce strasil rozbity obrazek. */
const NAHLED_NEDOSTUPNY = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#d8dde3"/><text x="60" y="58" font-size="34" text-anchor="middle">📷</text><text x="60" y="88" font-size="12" text-anchor="middle" fill="#556">bez náhledu</text></svg>');
/* Strop pro original: most (Apps Script) ma limit na velikost pozadavku
   a prilohy uz dnes jedou s 15 MB — vetsi soubor by pri odesilani stejne
   spadl a donekonecna blokoval frontu. Bezna fotka z iPhonu ma 3-5 MB. */
const MAX_ORIGINAL_MB = 15;
/* Z jednoho souboru udela vsechno, co fotka potrebuje: nahled do databaze,
   prohlizeci kopii a original na Drive. Spolecne pro zapis i pro fotky ke
   stavbe, at se to nerozjede. Vraci null, kdyz se fotka neda pouzit. */
async function pripravFotku(f, label) {
  /* ORIGINAL: bajty presne tak, jak prisly z telefonu. Prekresleni pres
     platno (scaleJpeg) zahodi datum porizeni, GPS a dalsi metadata — pro
     denik, ktery muze slouzit jako doklad, se proto original uklada
     vedle zmensenin a nahraje se na Drive netknuty. */
  let orig = null;
  if (f.size > MAX_ORIGINAL_MB * 1024 * 1024) {
    toast('⚠ ' + (f.name || 'Soubor') + ' má přes ' + MAX_ORIGINAL_MB + ' MB — na Drive půjde jen zmenšená kopie (bez metadat).');
  } else {
    try {
      const data = await new Promise((ok, ne) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ne(r.error); r.readAsDataURL(f); });
      orig = { data, mime: f.type || 'application/octet-stream', name: f.name || '' };
    } catch (e) { console.warn('original fotky se nepodarilo precist', e); }
  }
  const nazev = label || (f.name || '').replace(/\.[^.]+$/, '');
  try {
    const img = await fileToImage(f);
    let thumb = scaleJpeg(img, 320, 0.6); if (thumb.length > 45000) thumb = scaleJpeg(img, 320, 0.45);   // 20 fotek × ~30 kB se do dokumentu vejde
    /* Stredni verze (1100 px) se nikam neuklada — do databaze nejde
       (~220 kB na fotku by pri tisicich fotek vycerpalo 1GB limit) a na
       Drive jde verze 1600 px. Fotky UKOLU maji svou vlastni cestu. */
    const full = scaleJpeg(img, 1600, 0.82);
    URL.revokeObjectURL(img.src);
    return { tmp: uid8(), thumb, full, orig, label: nazev, status: 'pending', driveId: null };
  } catch (e) {
    /* Prohlizec fotku nedokazal dekodovat (napr. HEIC na pocitaci).
       Kdyz mame aspon original, fotka NESMI propadnout: nahraje se on,
       jen dlazdice zustane bez nahledu a clovek dostane hlasku. */
    if (orig) {
      toast('⚠ Náhled fotky ' + (f.name || '') + ' se nepodařilo vyrobit — originál se ale na Drive nahraje.');
      return { tmp: uid8(), thumb: NAHLED_NEDOSTUPNY, full: null, orig, label: nazev, status: 'pending', driveId: null };
    }
    toast('Fotku se nepodařilo načíst: ' + f.name);
    return null;
  }
}
async function processPhotos(files, label) {
  for (const f of files) {
    const ph = await pripravFotku(f, label);
    if (!ph) continue;
    const vybraneThumby = [...S.fsPick].map(id => (S.fotkyStavby || []).find(x => x.id === id)).filter(Boolean);
    const duvod = fotkaSeNevejde([...S.draftPhotos, ...vybraneThumby], ph.thumb);
    if (duvod) { oznam(duvod); break; }
    S.draftPhotos.push(ph);
  }
  render();
}
/* Fotky uz se nenahravaji pred ulozenim zaznamu. Zaznam vznikne hned (i bez
   signalu) a plne verze se postavi do fronty — odeslou se samy. */
/* Pripona pro original na Drive: z puvodniho jmena souboru, jinak podle
   mime — HEIC z iPhonu nesmi skoncit s priponou .jpg, to by mátlo. */
function priponaSouboru(name, mime) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name || '');
  if (m) return '.' + m[1].toLowerCase();
  const mapa = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif', 'image/gif': '.gif', 'image/tiff': '.tif' };
  return mapa[(mime || '').toLowerCase()] || '.bin';
}
/* Nazev slozky zakazky na Disku — tvar z master planu:
   CN<cislo>_<Prijmeni>_<Lokalita>, bez diakritiky (tu sundava most).
   Nazev stavby uz ten tvar nese obracene ("Machuldova - Sasek"), takze
   staci prohodit; kdyz chybi, poskladame ho z klienta a adresy.
   Posila se mostu, aby si slozku nepojmenovaval po svem — driv z toho
   vznikaly duplikaty typu "CN..._Josef_Sasek_a_Miloslava_Saskova_SYSTEM",
   ktere pak stinily tu pravou pri cteni nabidky. */
function nazevSlozkyZakazky(p) {
  if (!p) return '';
  /* Nazev stavby uz ten tvar nese obracene („Machuldova - Sasek"), takze
     staci prohodit. Delitko muze byt spojovnik i pomlcka. Kdyz se nazev
     nerozpadne (treba „TEST — zkusebni stavba"), poskladame nazev
     z adresy a klienta — jinak by v nem skoncil cely nazev stavby. */
  const casti = String(p.name || '').split(/\s+[-–—]\s+/);
  const zAdresy = String(p.address || '').split(/[\s,]/).filter(Boolean)[0] || '';
  const zKlienta = String(p.client || '').split(' a ')[0].trim().split(/\s+/).pop() || '';
  const lokalita = (casti.length > 1 ? casti[0] : zAdresy).trim();
  const prijmeni = (casti.length > 1 ? casti[1] : zKlienta).trim();
  return [String(p.cn || '').trim(), prijmeni, lokalita].filter(Boolean).join('_');
}
/* ============ FOTKY KE STAVBĚ (bez zápisu) ============
   Zadání Marca 25. 9. 2026: stavbyvedoucí nafotí přes týden a nahraje
   naráz, „třeba za 3 dny zpětně", NE v rámci zápisu. Fotky žijí u stavby
   a dne samy o sobě; zápis si je jen VEZME, když je chce („nechci, aby se
   automaticky přidělovaly k zápisu, jen ať mi jsou nabízeny").
   Na portál investora jdou až přes zápis — investor nemá vidět nic, co
   vedení neschválilo. */

/* Datum pořízení přímo ze souboru (EXIF, značka DateTimeOriginal). Čte se
   jen začátek souboru, ne celé 4 MB. Když značka není (WhatsApp a maily ji
   mažou), zkusí se čas změny souboru — z galerie telefonu to bývá datum
   focení — ale jen když není „teď": fotka právě vyfocená v aplikaci má čas
   změny = teď a tam by to nic neřeklo. Když nic nesedí, vrátí null a
   člověk den vybere sám. Radši se zeptat než zařadit špatně. */
async function datumZFotky(f) {
  try {
    const buf = await f.slice(0, 256 * 1024).arrayBuffer();
    const v = new DataView(buf);
    if (v.byteLength > 4 && v.getUint16(0) === 0xFFD8) {
      let o = 2;
      while (o + 4 <= v.byteLength) {
        const marker = v.getUint16(o), len = v.getUint16(o + 2);
        if (marker === 0xFFDA) break;
        if (marker === 0xFFE1 && o + 10 < v.byteLength && v.getUint32(o + 4) === 0x45786966) {
          const t = o + 10;
          const le = v.getUint16(t) === 0x4949;
          const g16 = x => v.getUint16(x, le), g32 = x => v.getUint32(x, le);
          const ifd0 = t + g32(t + 4);
          if (ifd0 + 2 <= v.byteLength) {
            const n = g16(ifd0); let exifIfd = 0;
            for (let i = 0; i < n && ifd0 + 2 + i * 12 + 12 <= v.byteLength; i++) {
              const e = ifd0 + 2 + i * 12; if (g16(e) === 0x8769) exifIfd = t + g32(e + 8);
            }
            if (exifIfd && exifIfd + 2 <= v.byteLength) {
              const m = g16(exifIfd);
              for (let i = 0; i < m && exifIfd + 2 + i * 12 + 12 <= v.byteLength; i++) {
                const e = exifIfd + 2 + i * 12, tag = g16(e);
                if (tag === 0x9003 || tag === 0x9004 || tag === 0x0132) {
                  const cnt = g32(e + 4), off = cnt > 4 ? t + g32(e + 8) : e + 8;
                  let str = ''; for (let k = 0; k < Math.min(cnt, 19) && off + k < v.byteLength; k++) str += String.fromCharCode(v.getUint8(off + k));
                  const mm = str.match(/^(\d{4}):(\d{2}):(\d{2})/);
                  if (mm && tag !== 0x0132) return mm[1] + '-' + mm[2] + '-' + mm[3];
                }
              }
            }
          }
        }
        o += 2 + len;
      }
    }
  } catch (e) { /* neni JPEG nebo je poskozeny — jdeme na zalozni cestu */ }
  if (f.lastModified && Date.now() - f.lastModified > 3600 * 1000) {
    const d = new Date(f.lastModified);
    const den = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    if (den <= isoToday()) return den;
  }
  return null;
}
const MAX_FOTEK_STAVBY_NARAZ = 40;
async function fotkyStavbyVybrat(pid, files) {
  const seznam = [...files];
  if (S.fsDraft.length + seznam.length > MAX_FOTEK_STAVBY_NARAZ) {
    oznam('Naráz jde nahrát nejvíc ' + MAX_FOTEK_STAVBY_NARAZ + ' fotek. Ulož tuhle dávku a pak přidej další.'); return;
  }
  S.fsPracuje = true; render();
  for (const f of seznam) {
    const ph = await pripravFotku(f);
    if (!ph) continue;
    ph.den = await datumZFotky(f);
    /* Fotka bez data v EXIF (typicky HEIC z galerie iPhonu — appka čte jen
       JPEG): vezme se čas souboru, ten u fotek z telefonu odpovídá pořízení.
       Označí se jako odhad, ať si ho člověk zkontroluje — dřív tu bez data
       uložení vůbec neprošlo a vypadalo to, že „fotky nejdou nahrát". */
    ph.denOdhad = false;
    if (!ph.den && f.lastModified) { const d = new Date(f.lastModified); if (!isNaN(d) && d.getTime() < Date.now() + 864e5 && d.getFullYear() > 2015) { ph.den = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); ph.denOdhad = true; } }
    ph.bezData = !ph.den;
    S.fsDraft.push(ph);
    render();   // at clovek vidi, jak pribyvaji — tricet fotek chvili trva
  }
  S.fsPracuje = false; render();
}
function fsNastavDen(tmp, den) { const ph = S.fsDraft.find(x => x.tmp === tmp); if (ph) { ph.den = den || null; } }
function fsNastavDenSkupine(puvodni, den) {
  S.fsDraft.forEach(ph => { if ((ph.den || '') === (puvodni || '')) ph.den = den || null; });
  render();
}
function fsOdebrat(tmp) { S.fsDraft = S.fsDraft.filter(x => x.tmp !== tmp); render(); }
function fsZahodit() { S.fsDraft = []; render(); }
/* Ulozi kazdou fotku jako vlastni doklad u stavby a zaradi soubory do
   fronty. ZADNY zapis nevznika — to je cely smysl. */
async function fotkyStavbyUlozit(pid) {
  const p = proj(pid); if (!p) return;
  const bezDne = S.fsDraft.filter(ph => !ph.den);
  if (bezDne.length) { toast((bezDne.length === 1 ? 'U jedné fotky' : 'U ' + bezDne.length + (bezDne.length < 5 ? ' fotek' : ' fotek')) + ' chybí den — vyber ho, jinak by se založily špatně.'); return; }
  if (!S.fsDraft.length) return;
  S.fsPracuje = true; render();
  let ulozeno = 0;
  try {
    for (const ph of S.fsDraft) {
      const ref = await db.collection('fotky_stavby').add({
        pid, date: ph.den, thumb: ph.thumb, label: ph.label || '', driveId: null, origId: null,
        autorUid: S.authUser.uid, autor: fullName(S.me || {}), entryId: null, createdAt: FV()
      });
      await zaraditFotkuStavby(p, ph, ref.id, ph.den);
      ulozeno++;
    }
    S.fsDraft = [];
    toast(ulozeno + (ulozeno === 1 ? ' fotka uložena' : ulozeno < 5 ? ' fotky uloženy' : ' fotek uloženo') + ' ✓ — na Disk se nahrají na pozadí');
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
  S.fsPracuje = false; render();
  frontaOdeslat();
}
/* Stejne dve polozky jako u fotky v zapisu (prohlizeci kopie + original),
   jen ciluji na doklad ve /fotky_stavby misto na zapis. */
async function zaraditFotkuStavby(p, ph, docId, den) {
  const jmeno = (S.me && S.me.prijmeni) || fullName(S.me || {}) || 'foto';
  const spol = { fotkaStavbyId: docId, folderId: (p && p.driveFolderId) || '', pid: (p && p.id) || '', cn: (p && p.cn) || '', client: (p && p.client) || '', folderName: nazevSlozkyZakazky(p), date: den, thumb: ph.thumb || null };
  let mamNahled = false;
  try { if (ph.full) { await frontaPridat({ druh: 'nahled', name: jmeno + '.jpg', mime: 'image/jpeg', data: ph.full, ...spol }); mamNahled = true; } } catch (e) { console.warn('fronta nahled', e); }
  try { if (ph.orig) await frontaPridat({ druh: 'foto', original: true, name: jmeno + priponaSouboru(ph.orig.name, ph.orig.mime), mime: ph.orig.mime, data: ph.orig.data, ...spol }); }
  catch (e) { console.warn('fronta original', e); if (!mamNahled) toast('⚠ Fotku se nepodařilo uložit do fronty — zkus ji přidat znovu.'); }
}
async function fotkaStavbySmazat(id) {
  const f = S.fotkyStavby.find(x => x.id === id); if (!f) return;
  if (!await potvrd('Smazat fotku' + (fsPripojene().has(f.id) ? ' — je připojená k zápisu, tam zůstane' : '') + '?\n\nSoubor na Disku zůstane, jen zmizí odsud.', 'Smazat')) return;
  try { await db.collection('fotky_stavby').doc(id).delete(); toast('Smazáno'); } catch (e) { toast('Nesmazalo se — ' + dbErrText(e)); }
}
function fotkyStavbyPodleDnu(pid) {
  const mapa = {};
  S.fotkyStavby.filter(f => f.pid === pid).forEach(f => { (mapa[f.date] = mapa[f.date] || []).push(f); });
  return Object.keys(mapa).sort().reverse().map(d => ({ den: d, fotky: mapa[d] }));
}
function pgFotkyStavby(p) {
  const skupiny = {};
  S.fsDraft.forEach(ph => { const k = ph.den || ''; (skupiny[k] = skupiny[k] || []).push(ph); });
  const kliceSkupin = Object.keys(skupiny).sort((a, b) => (a === '' ? 1 : b === '' ? -1 : b.localeCompare(a)));
  return `<main>
    <div class="card">
      <h3>📷 Nahrát fotky ke stavbě <span class="muted" style="font-weight:400">— bez zápisu, po dnech · všechny fotky stavby jsou níž</span></h3>
      <div class="note" style="margin-top:0">Vyber fotky klidně za víc dní naráz. Den se přečte přímo z fotky; kde v ní není (např. HEIC z iPhonu), vezme se čas souboru a skupina je označená „zkontroluj den".
        Fotky tu zůstanou u stavby a dne — <b>do zápisu se nepřidají samy</b>, jen se v něm nabídnou. V přehledu níž je u nich štítek <b>＋ do zápisu</b>, kterým je do zápisu toho dne dáš rovnou.</div>
      <label class="btn amber" style="display:inline-flex;align-items:center;gap:7px;cursor:pointer;margin-top:8px">📷 Vybrat fotky<input type="file" accept="image/*" multiple hidden onchange="fotkyStavbyVybrat('${p.id}', this.files); this.value=''"></label>
      ${S.fsPracuje ? '<span class="muted" style="margin-left:10px"><span class="updspin"></span> zpracovávám…</span>' : ''}
      ${S.fsDraft.length ? `
        <div style="margin-top:14px">
          ${kliceSkupin.map(k => `
          <div style="border:1px solid var(--line);border-radius:9px;padding:10px 12px;margin-bottom:10px${k === '' ? ';border-color:var(--red)' : ''}">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
              <b>${k ? fmtISOFull(k) : '⚠ Bez data — vyber den'}</b>
              <span class="muted">${skupiny[k].length} ${skupiny[k].length === 1 ? 'fotka' : skupiny[k].length < 5 ? 'fotky' : 'fotek'}</span>
              ${k && skupiny[k].some(ph => ph.denOdhad) ? '<span class="badge b-wait" title="Fotka nemá datum pořízení, den je z času souboru">den z času souboru — zkontroluj</span>' : ''}
              <input type="date" value="${k}" max="${isoToday()}" style="margin-left:auto;width:auto" title="Přesunout celou skupinu na jiný den" onchange="fsNastavDenSkupine('${k}', this.value)">
            </div>
            <div class="photos">${skupiny[k].map(ph => `<div class="ph"><img src="${ph.thumb}"><span class="del" onclick="fsOdebrat('${ph.tmp}')">✕</span><small>${esc(ph.label)}</small></div>`).join('')}</div>
          </div>`).join('')}
          <div class="aprv">
            <button class="btn amber" ${S.fsPracuje ? 'disabled' : ''} onclick="fotkyStavbyUlozit('${p.id}')">💾 Uložit ${S.fsDraft.length} ${S.fsDraft.length === 1 ? 'fotku' : S.fsDraft.length < 5 ? 'fotky' : 'fotek'}</button>
            <button class="btn ghost" onclick="fsZahodit()">Zahodit</button>
          </div>
        </div>` : ''}
    </div>
    ${fgTelo(p.id)}
  </main>`;
}
async function zaraditFotky(p, entryId, den, seznam = S.draftPhotos) {
  const out = [];
  for (const ph of seznam) {
    const id = uid8();
    /* driveId = prohlizeci kopie (jako dosud), origId = puvodni soubor
       s metadaty — obe doplni fronta, az se soubory nahraji na Drive. */
    out.push({ id, thumb: ph.thumb, label: ph.label, status: 'pending', driveId: null, origId: null });
    /* Stredni verze se do /fotonahledy UZ NEUKLADA: velka verze lezi na
       Drive a most ji umi vydat (getPhoto), takze by tu jen zabirala
       ~220 kB na fotku a tisice fotek by vycerpaly 1GB limit databaze.
       Stare fotky svuj nahled v /fotonahledy maji dal — slouzi jako zaloha. */
    /* nazev souboru = prijmeni nahravajiciho — iPhone posila "image",
       coz na Drive nic nerika; datum a cas prida most na zacatek */
    const jmeno = (S.me && S.me.prijmeni) || fullName(S.me || {}) || 'foto';
    /* Datum patri ZAPISU, ne dnesku — u zpetne psaneho zapisu se jinak
       fotky na Disku pojmenovaly podle dne odeslani a pri dohledavani
       "co bylo v patek" nesedely. Totez plati pro prilohy. */
    const spol = { entryId, photoId: id, folderId: (p && p.driveFolderId) || '', pid: (p && p.id) || '', cn: (p && p.cn) || '', client: (p && p.client) || '', folderName: nazevSlozkyZakazky(p), date: den || isoToday(), thumb: ph.thumb || null };
    /* Kazda polozka ma svuj try. Kdyby byly spolecne a selhala prvni
       (typicky plna pamet telefonu), druha by se uz ani nezkusila. */
    let mamNahled = false;
    try {
      /* PROHLIZECI KOPIE (1600 px JPEG) — druh 'nahled', at ji most odlisi
         od originalu. Jeji fileId se zapise do driveId, takze prohlizeni,
         galerie i portal jedou beze zmeny. */
      if (ph.full) { await frontaPridat({ druh: 'nahled', name: jmeno + '.jpg', mime: 'image/jpeg', data: ph.full, ...spol }); mamNahled = true; }
    } catch (e) { console.warn('fronta nahled', e); }
    try {
      /* ORIGINAL tak, jak prisel z telefonu — vcetne data porizeni a GPS.
         Skutecny mime i pripona (klidne HEIC); priznak original rika
         fronte, ze jeho fileId patri do origId, ne do driveId. */
      if (ph.orig) await frontaPridat({ druh: 'foto', original: true, name: jmeno + priponaSouboru(ph.orig.name, ph.orig.mime), mime: ph.orig.mime, data: ph.orig.data, ...spol });
    } catch (e) {
      /* Original se nevesel, ale prohlizeci kopie ano — to je porad dobra
         fotka, jen bez data a GPS. Hlasit se musi jen skutecny problem. */
      console.warn('fronta original', e);
      if (!mamNahled) toast('⚠ Fotku se nepodařilo uložit do fronty — zkus ji přidat znovu.');
      else toast('⚠ Fotka se uloží, ale bez původních dat (datum, poloha) — v telefonu došlo místo.');
    }
    if (!mamNahled && !ph.orig) toast('⚠ Fotku se nepodařilo uložit do fronty — zkus ji přidat znovu.');
  }
  if (seznam === S.draftPhotos) S.draftPhotos = [];
  return out;
}
/* ============ FOTKY KE STAVBĚ → ZÁPIS (12. 10. 2026) ============
   Fotka ke stavbě se do zápisu PŘEVEZME: zápis dostane svou položku
   s odkazy na Drive (soubory se znovu nenahrávají) a fotka u stavby
   dostane entryId. Odkaz drží i položka zápisu (fotkaStavbyId), takže
   „v zápisu" se pozná, i kdyby zápis entryId zapsat nesměl. */
function fsPripojene() {
  const out = new Set();
  (S.fotkyStavby || []).forEach(f => { if (f.entryId) out.add(f.id); });
  (S.entries || []).forEach(e => (e.photos || []).forEach(ph => { if (ph.fotkaStavbyId) out.add(ph.fotkaStavbyId); }));
  return out;
}
function fsVolne(pid) { const pr = fsPripojene(); return (S.fotkyStavby || []).filter(f => f.pid === pid && f.thumb && !pr.has(f.id)).sort((a, b) => (b.date || '').localeCompare(a.date || '')); }
function fsToggle(id, strop) {
  if (S.fsPick.has(id)) S.fsPick.delete(id);
  else { if ((strop || 0) + S.fsPick.size >= MAX_FOTEK_ZAZNAMU) { oznam('Do jednoho zápisu jde nejvíc ' + MAX_FOTEK_ZAZNAMU + ' fotek — víc by se nevešlo a záznam by se neuložil.'); return; } S.fsPick.add(id); }
  render();
}
/* Nabídka fotek ke stavbě bez zápisu: fotky z toho dne hned, ostatní dny po rozkliknutí. */
function fsNabidkaHtml(pid, den, strop) {
  if (!pid) return '';
  const volne = fsVolne(pid); if (!volne.length) return '';
  const dnes = volne.filter(f => f.date === den), jine = volne.filter(f => f.date !== den);
  const ukaz = S.fsPickVse ? volne : dnes;
  const dlazdice = f => `<div class="ph ${S.fsPick.has(f.id) ? 'picked' : ''}" onclick="fsToggle('${f.id}', ${strop || 0})" title="${S.fsPick.has(f.id) ? 'Odebrat ze zápisu' : 'Přidat do zápisu'}"><img src="${f.thumb}"><span class="st">${S.fsPick.has(f.id) ? '✓' : '＋'}</span><small>${esc(f.label || '')}${f.date !== den ? ' · ' + fmtISO(f.date) : ''}</small></div>`;
  return `<div class="fsnab" style="margin-top:10px;padding:10px 12px;border:1px dashed var(--line);border-radius:9px">
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b>📷 Fotky ke stavbě bez zápisu</b>
      <span class="muted">${dnes.length ? dnes.length + ' z tohoto dne' : 'z tohoto dne žádné'}${jine.length ? ' · ' + jine.length + ' z jiných dnů' : ''}</span>
      ${jine.length ? `<span class="lnk" style="margin-left:auto;cursor:pointer;color:var(--amber)" onclick="S.fsPickVse=!S.fsPickVse;render()">${S.fsPickVse ? 'jen tento den' : 'ukázat i jiné dny'}</span>` : ''}</div>
    <div class="note" style="margin:6px 0 0">Ťukni na fotku a přidá se do zápisu (soubory jsou už na Disku, nic se nenahrává znovu). Vybráno: <b>${S.fsPick.size}</b>.</div>
    ${ukaz.length ? `<div class="photos" style="margin-top:8px">${ukaz.map(dlazdice).join('')}</div>` : ''}
  </div>`;
}
/* Vybrané fotky ke stavbě jako položky zápisu (stejný tvar jako u fotky nahrané do zápisu). */
function fsVybraneDoZapisu(pid, status) {
  return [...S.fsPick].map(id => (S.fotkyStavby || []).find(f => f.id === id)).filter(f => f && f.pid === pid)
    .map(f => ({ id: uid8(), thumb: f.thumb, label: f.label || '', status: status || 'pending', driveId: f.driveId || null, origId: f.origId || null, fotkaStavbyId: f.id }));
}
/* entryId smí zapsat vedení a autor fotky (pravidla); jinému se to tiše
   nepovede — „v zápisu" se i tak pozná z odkazu v zápisu (fsPripojene). */
async function fsOznacPripojene(ids, entryId) {
  for (const id of ids) { try { await db.collection('fotky_stavby').doc(id).update({ entryId }); } catch (e) { console.warn('fotka ke stavbě: entryId', e); } }
}
/* ---- Dodatečné fotky k hotovému zápisu (foťák / galerie / fotky ke stavbě) ---- */
async function addPhotosToEntry(eid, files) {
  const list = [...files]; if (!list.length) return;
  const e = S.entries.find(x => x.id === eid); if (!e) return;
  const p = proj(e.pid) || {};
  const fresh = await cerstveFotky(eid, e.photos);
  const pripravene = [];
  for (const f of list) {
    const ph = await pripravFotku(f); if (!ph) continue;
    const duvod = fotkaSeNevejde([...fresh, ...pripravene], ph.thumb); if (duvod) { oznam(duvod); break; }
    pripravene.push(ph);
  }
  if (!pripravene.length) return;
  const nove = await zaraditFotky(p, eid, e.date, pripravene);
  const jsemVedeni = !!(S.meAuth && S.meAuth.role === 'admin');
  const photos = [...fresh, ...nove.map(ph => jsemVedeni && e.status === 'approved' ? { ...ph, status: 'approved' } : ph)];
  try { await db.collection('entries').doc(eid).update({ photos }); } catch (err) { toast('Fotky se nepodařilo přidat — ' + dbErrText(err)); return; }
  toast(nove.length + (nove.length === 1 ? ' fotka přidána' : nove.length < 5 ? ' fotky přidány' : ' fotek přidáno') + ' ✓' + (S.online ? ' — nahrávám na Drive' : ' — na Drive půjdou, až bude signál'));
  if (e.status === 'approved') { try { await mirrorEntry({ ...e, photos }); } catch (err) { console.warn('zrcadleni po pridani fotek', err); } }
  frontaOdeslat();
}
async function fsPripojitKZapisu(eid) {
  const e = S.entries.find(x => x.id === eid); if (!e) return;
  const jsemVedeni = !!(S.meAuth && S.meAuth.role === 'admin');
  const nove = fsVybraneDoZapisu(e.pid, jsemVedeni && e.status === 'approved' ? 'approved' : 'pending');
  if (!nove.length) { toast('Nejdřív ťukni na fotky, které chceš přidat'); return; }
  const fresh = await cerstveFotky(eid, e.photos);
  if (fresh.length + nove.length > MAX_FOTEK_ZAZNAMU) { oznam('Do jednoho zápisu jde nejvíc ' + MAX_FOTEK_ZAZNAMU + ' fotek (teď ' + fresh.length + ').'); return; }
  if (fotkyBajtu([...fresh, ...nove]) > FOTKY_BAJTU_MAX) { oznam('Tolik fotek se do tohoto zápisu nevejde (náhledy by přesáhly velikost záznamu) — vyber jich méně nebo založ další zápis.'); return; }
  const photos = [...fresh, ...nove];
  try { await db.collection('entries').doc(eid).update({ photos }); } catch (err) { toast('Fotky se nepodařilo přidat — ' + dbErrText(err)); return; }
  S.fsPick = new Set();
  await fsOznacPripojene(nove.map(x => x.fotkaStavbyId), eid);
  toast(nove.length + (nove.length === 1 ? ' fotka přidána' : nove.length < 5 ? ' fotky přidány' : ' fotek přidáno') + ' ✓');
  if (e.status === 'approved') { try { await mirrorEntry({ ...e, photos }); } catch (err) { console.warn('zrcadleni po pridani fotek ke stavbe', err); } }
  render();
}
/* Blok „Přidat fotky" v detailu zápisu — foťák, galerie a fotky ke stavbě. */
function pridatFotkyHtml(e) {
  const n = (e.photos || []).length;
  if (n >= MAX_FOTEK_ZAZNAMU) return `<div class="note" style="margin-top:8px">Zápis má plný počet fotek (${MAX_FOTEK_ZAZNAMU}). Další fotky dej do nového zápisu.</div>`;
  return `<div style="margin-top:10px">
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <label class="btn dark sm" style="display:inline-flex;align-items:center;gap:7px;cursor:pointer">📸 Vyfotit<input type="file" accept="image/*" capture="environment" hidden onchange="addPhotosToEntry('${e.id}', this.files); this.value=''"></label>
      <label class="btn dark sm" style="display:inline-flex;align-items:center;gap:7px;cursor:pointer">🖼 Z galerie<input type="file" accept="image/*" multiple hidden onchange="addPhotosToEntry('${e.id}', this.files); this.value=''"></label>
      <span class="muted" style="align-self:center">${n} z ${MAX_FOTEK_ZAZNAMU}${e.status === 'approved' ? ' · u schváleného zápisu jde nová fotka investorovi ' + ((S.meAuth && S.meAuth.role === 'admin') ? 'hned' : 'po schválení (⏳ → ✓)') : ''}</span>
    </div>
    ${fsNabidkaHtml(e.pid, e.date, n)}
    ${S.fsPick.size ? `<div class="aprv"><button class="btn amber sm" onclick="fsPripojitKZapisu('${e.id}')">➕ Přidat vybrané fotky ke stavbě (${S.fsPick.size})</button></div>` : ''}
  </div>`;
}
/* Zruseni rozepsaneho zapisu. Fotky se musi zahodit spolu s textem —
   kdyby zustaly v pameti, splnily by o den pozdeji podminku „aspon jedna
   fotka" a pripnuly by se k uplne jinemu zapisu, klidne na jine stavbe. */
function zrusitRozepsanyZapis() {
  S.subOdchodOpen = false; S.subZaznam = '';
  S.draftPhotos = []; S.draftAtts = []; S.fsPick = new Set();
  render();
}
async function zaraditPrilohy(p, entryId) {
  for (const at of (S.draftAtts || [])) {
    try {
      await frontaPridat({
        druh: 'priloha', entryId, name: at.name, mime: at.mime || 'application/octet-stream',
        data: at.data, folderId: (p && p.driveFolderId) || '', pid: (p && p.id) || '', cn: (p && p.cn) || '', client: (p && p.client) || '', folderName: nazevSlozkyZakazky(p), date: isoToday()
      });
    } catch (e) { console.warn('fronta priloha', e); toast('⚠ Přílohu ' + at.name + ' se nepodařilo uložit do fronty'); }
  }
  S.draftAtts = [];
}

/* ---------- přílohy záznamu ---------- */
function processAtts(files) {
  [...files].forEach(f => {
    if (f.size > 15 * 1024 * 1024) { toast('Příloha ' + f.name + ' je moc velká (max 15 MB)'); return; }
    const rd = new FileReader();
    rd.onload = () => { (S.draftAtts = S.draftAtts || []).push({ name: f.name, mime: f.type || '', data: rd.result }); render(); };
    rd.readAsDataURL(f);
  });
}
async function addAttsToEntry(eid, files) {
  const list = [...files]; if (!list.length) return;
  const e = S.entries.find(x => x.id === eid); if (!e) return;
  const p = proj(e.pid) || {};
  for (const f of list) {
    if (f.size > 15 * 1024 * 1024) { toast('Moc velké (max 15 MB): ' + f.name); continue; }
    const data = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(f); });
    try {
      await frontaPridat({ druh: 'priloha', entryId: eid, name: f.name, mime: f.type || 'application/octet-stream',
        data, folderId: p.driveFolderId || '', pid: p.id || '', cn: p.cn || '', client: p.client || '', folderName: nazevSlozkyZakazky(p), date: e.date });
    } catch (err) { console.warn(err); toast('⚠ ' + f.name + ' se nepodařilo uložit do fronty'); }
  }
  toast(S.online ? 'Nahrávám na Drive…' : 'Uloženo — odešle se, až bude signál ✓');
  frontaOdeslat();
}

/* ---------- počasí (Open-Meteo, dle GPS projektu) ---------- */
const WMO = { 0: 'jasno ☀️', 1: 'převážně jasno 🌤', 2: 'polojasno ⛅', 3: 'zataženo ☁️', 45: 'mlha 🌫', 48: 'mlha 🌫', 51: 'mrholení 🌦', 53: 'mrholení 🌦', 55: 'mrholení 🌧', 61: 'slabý déšť 🌦', 63: 'déšť 🌧', 65: 'silný déšť 🌧', 66: 'mrznoucí déšť 🌧', 67: 'mrznoucí déšť 🌧', 71: 'slabé sněžení 🌨', 73: 'sněžení 🌨', 75: 'silné sněžení ❄️', 77: 'sněhová zrna 🌨', 80: 'přeháňky 🌦', 81: 'přeháňky 🌧', 82: 'silné přeháňky ⛈', 85: 'sněhové přeháňky 🌨', 86: 'sněhové přeháňky ❄️', 95: 'bouřky ⛈', 96: 'bouřky s kroupami ⛈', 99: 'bouřky s kroupami ⛈' };
async function fetchWeather(p, date) {
  if (!p || !p.gps || !p.gps.lat || !S.online) return null;
  try {
    /* Vitr a vlhkost pribyly 30. 8. — stavebni denik ma ze zakona popisovat
       pocasi natolik, aby slo pozdeji dolozit, proc se ten den nedelalo.
       "Zatazeno 12 az 18 °C" na to nestaci: fasadu zastavi vitr, sterky
       a lepidla vlhkost. Vlhkost je v hodinovych datech, ne v dennich —
       bere se hodnota v poledne, kdy se nejcasteji rozhoduje o praci. */
    const u = 'https://api.open-meteo.com/v1/forecast?latitude=' + p.gps.lat + '&longitude=' + p.gps.lng
      + '&daily=weather_code,temperature_2m_min,temperature_2m_max,precipitation_sum,wind_speed_10m_max'
      + '&hourly=relative_humidity_2m&timezone=Europe%2FPrague&start_date=' + date + '&end_date=' + date;
    const r = await fetch(u); const j = await r.json(); const d = j.daily;
    if (!d || !d.time || !d.time.length) return null;
    const srz = d.precipitation_sum[0];
    const vitr = d.wind_speed_10m_max ? d.wind_speed_10m_max[0] : null;
    /* Poledni vlhkost. Kdyz hodinova data nedorazi (starsi odpoved serveru),
       radek se jen zkrati — zapis se kvuli tomu neuklada bez pocasi. */
    let vlh = null;
    try {
      const h = j.hourly, i = h.time.indexOf(date + 'T12:00');
      if (i >= 0) vlh = h.relative_humidity_2m[i];
    } catch (e) {}
    return ((WMO[d.weather_code[0]] || '') + ' · ' + Math.round(d.temperature_2m_min[0]) + ' až ' + Math.round(d.temperature_2m_max[0]) + ' °C'
      + (srz ? ' · srážky ' + srz + ' mm' : '')
      + (vitr != null ? ' · vítr ' + Math.round(vitr) + ' km/h' : '')
      + (vlh != null ? ' · vlhkost ' + Math.round(vlh) + ' %' : '')).trim();
  } catch (e) { return null; }
}

/* ---------- osoby na staveništi (z docházky) ---------- */
function attOn(pid, date) {
  const per = {};
  /* Jen prichod a odchod — pauza ma vlastni zaznamy a bez tohohle filtru
     by se zapnuta pauza pocitala jako odchod ze stavby. */
  S.attendance.filter(a => a.pid === pid && a.date === date
    && (a.akce === 'Příchod' || a.akce === 'Odchod')).forEach(a => {
    const k = a.userDocId || a.userName;
    per[k] = per[k] || { name: a.userName || fullName(userById(a.userDocId) || {}) || '?', prichod: '', odchod: '' };
    if (a.akce === 'Příchod') { if (!per[k].prichod || a.time < per[k].prichod) per[k].prichod = a.time; }
    else { if (!per[k].odchod || a.time > per[k].odchod) per[k].odchod = a.time; }
  });
  return Object.values(per).sort((a, b) => a.name.localeCompare(b.name, 'cs'));
}

/* ---------- záznamy: workflow ---------- */
/* Rozdeleni textu na jednotlive prace: kazdy radek je polozka a dlouhy
   odstavec se rozpadne na vety (tecka/vykricnik/otaznik + mezera + velke
   pismeno). Odrazky na zacatku radku se orezou.
   POZOR (S19): drive se to delalo regularnim vyrazem s lookbehind
   "(?<=[.!?])". Ten iPhony starsi nez iOS 16.4 neumi a spadly uz pri
   nacitani celeho app.js — pracovnik videl bilou obrazovku a vubec se
   neprihlasil. Proto stejny vysledek jinak: pred zacatek nove vety
   vlozime radkovy zlom a delime uz jen podle radku. */
function rozdelNaVety(txt) {
  return String(txt == null ? '' : txt)
    .replace(/([.!?])\s+([A-ZÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ])/g, '$1\n$2')
    .split(/\n+/)
    .map(s => s.trim().replace(/^[-•]\s*/, ''))
    .filter(Boolean);
}
/* Zaznam se zaklada s ID vyrobenym v telefonu, ne az po odpovedi serveru —
   diky tomu funguje zapis i bez signalu a fotky uz vedi, kam patri. */
async function addEntry(pid, author, txt, persons, date) {
  const p = proj(pid);
  const works = txt ? rozdelNaVety(txt) : [];
  const d = date || isoToday();
  const ref = db.collection('entries').doc();
  const photos = await zaraditFotky(p, ref.id, d);
  const zeStavby = fsVybraneDoZapisu(pid); photos.push(...zeStavby); S.fsPick = new Set(); S.fsPickVse = false;
  await zaraditPrilohy(p, ref.id);
  ref.set({
    pid, date: d, createdAt: FV(), author, authorUid: S.authUser.uid,
    /* Pocet osob se NEVYMYSLI: kdyz neni znamy (zapis od party), zustane
       null a zobrazeni ho bere z dochazky. Drive tu bylo "|| 1" a kazdy
       zapis pracovnika pak v deniku i PDF lhal "1 os." (zadani 25. 8.). */
    persons: persons || null, works: works.length ? works : ['(jen fotodokumentace)'],
    /* interni poznamka uz na zapisu nebydli — zapisy ctou vsechny role,
       poznamka vedeni je v admin-only /entries_interni (S5) */
    client: txt || 'Fotodokumentace z průběhu prací.', status: 'pending', photos
  }).catch(e => {
    console.warn('zapis zaznamu', e);
    /* Online chyba znamena, ze zaznam OPRAVDU nevznikl (napr. prekroceny
       limit dokumentu) — bez hlasky by uzivatel videl "ulozeno ✓" a zapis
       by tise zmizel. Offline se nehlasi nic: Firestore si zapis podrzi
       a odesle sam, az bude signal. */
    if (S.online) oznam('⚠ Záznam se NEPODAŘILO uložit (' + (e.code || e.message || e) + ').\nZkus to prosím znovu, případně s méně fotkami.');
  });
  if (zeStavby.length) fsOznacPripojene(zeStavby.map(x => x.fotkaStavbyId), ref.id);
  frontaOdeslat();
  fetchWeather(p, d).then(w => { if (w) ref.update({ weather: w }).catch(() => {}); });
}
/* Fotky v zaznamu dopisuje i fronta na telefonu (driveId, origId), a to
   kdykoli — treba prave ted. Kdo mení stav fotek, musi proto vyjit z CERSTVE
   verze dokumentu, ne z kopie z posluchace; jinak by odkazy na Drive prepsal
   starsi verzi a fotka by uz navzdy zustala jen jako mala dlazdice.
   Kdyz se cerstva verze precist neda (offline), pouzije se kopie — to je
   porad lepsi nez akci vedeni odmitnout. */
async function cerstveFotky(id, zaloha) {
  try {
    const snap = await db.collection('entries').doc(id).get();
    if (snap.exists && Array.isArray(snap.data().photos)) return snap.data().photos;
  } catch (e) { console.warn('cerstve fotky', e); }
  return zaloha || [];
}
async function approveEntry(id) {
  const e = S.entries.find(x => x.id === id); if (!e) return;
  const ta = document.getElementById('ct-' + id);
  const clientTxt = ta ? (ta.value.trim() || e.client) : e.client;
  /* Bez osetreni se pri vypadku site nestalo NIC — zadna hlaska, zadna
     fajfka — a vedeni si myslelo, ze schvalilo. Vzor je v delEntry. */
  let photos;
  try {
    photos = (await cerstveFotky(id, e.photos)).map(ph => ph.status === 'pending' ? { ...ph, status: 'approved' } : ph);
    await db.collection('entries').doc(id).update({ status: 'approved', client: clientTxt, photos, approvedAt: FV(), approvedBy: fullName(S.me || {}) });
  } catch (err) { toast('Nepovedlo se schválit: ' + dbErrText(err)); return; }
  zapomen('ct-' + id);
  /* Zrcadleni na portal smi selhat samo o sobe — zapis uz schvaleny je
     a dorovnejPortaly() ho pri pristim prihlaseni vedeni dozene. */
  let zrcadleno = true;
  try { await mirrorEntry({ ...e, status: 'approved', client: clientTxt, photos }); }
  catch (err) { zrcadleno = false; console.warn('zrcadleni po schvaleni', err); }
  notifyMail('entry', e.pid, clientTxt);
  toast(zrcadleno ? 'Schváleno — investor teď záznam uvidí ✓' : 'Schváleno ✓ — portál se srovná, až bude signál');
}
async function keepInternalEntry(id) {
  const e = S.entries.find(x => x.id === id); if (!e) return;
  try {
    const photos = (await cerstveFotky(id, e.photos)).map(ph => ({ ...ph, status: 'internal' }));
    await db.collection('entries').doc(id).update({ status: 'internal', photos });
  } catch (err) { toast('Nepovedlo se označit jako interní: ' + dbErrText(err)); return; }
  /* token portalu uz neni na projektu, ale v admin-only /portaly (S2) */
  const tok = await tokenPortaluAsync(e.pid).catch(() => null);
  if (tok) {
    await db.collection('portals').doc(tok).collection('feed').doc(id).delete().catch(() => {});
    /* velke fotky zapisu pryc z portalu — interni zapis tam nema co nechat */
    for (const ph of (e.photos || [])) if (ph.id) db.collection('portals').doc(tok).collection('fotky').doc(ph.id).delete().catch(() => {});
  }
  toast('Označeno jako interní — investor neuvidí');
}
/* Cesta zpet od schvaleneho zapisu: kdyz se do zneni pro investora vloudi
   chyba, musi jit zapis z portalu stahnout. Dela presne totez co "jen
   interni" (feed i velke fotky mizi z portalu), jen se na to napred pta —
   tenhle zapis uz investor videl. */
async function stahnoutZPortalu(id) {
  const e = S.entries.find(x => x.id === id); if (!e) return;
  if (!await potvrd('Stáhnout záznam z portálu investora?\n\n' + fmtISOFull(e.date) +
    '\n\nInvestor ho přestane vidět a stane se z něj interní záznam. Vrátit ho ke schválení jde kdykoli potom.', 'Stáhnout')) return;
  await keepInternalEntry(id);
}
/* Zapis v urednim deniku slo drive napsat jen jednou. Preklep ve vete, ktera
   jde do PDF a na portal investora, se nedal spravit vubec — pole works se
   nikde needitovalo a "Zneni pro investora" bylo k mani jen u zapisu, ktery
   cekal na schvaleni. Opravit ho smi vedeni; po ulozeni se portal srovna. */
function zapisEditHtml(e) {
  if (S.entryEdit !== e.id) {
    return `<ul class="worklist">${(e.works || []).map(w => `<li>${esc(w)}</li>`).join('')}</ul>
      <div class="aprv"><button class="btn ghost sm" onclick="otevriZapis('${e.id}')">✏️ Opravit zápis</button></div>`;
  }
  return `<label>Provedené práce <span class="muted" style="text-transform:none;font-weight:400">— jedna odrážka na řádek</span></label>
    <textarea id="ze-w-${e.id}" style="min-height:96px">${esc((e.works || []).join('\n'))}</textarea>
    ${e.status !== 'pending' ? `<label>Znění pro investora</label>
    <textarea id="ze-c-${e.id}" style="min-height:70px">${esc(e.client || '')}</textarea>` : ''}
    <div class="aprv"><button class="btn amber sm" onclick="ulozZapis('${e.id}')">💾 Uložit opravu</button>
      <button class="btn ghost sm" onclick="zrusZapisEdit('${e.id}')">Zrušit</button></div>
    <div class="note">${e.status === 'pending'
      ? 'Znění pro investora se upravuje vedle, v kartě „Znění pro investora".'
      : 'U schváleného záznamu se oprava hned promítne i na portál investora.'}</div>`;
}
function otevriZapis(id) { S.entryEdit = id; render(); }
function zrusZapisEdit(id) { zapomen('ze-w-' + id, 'ze-c-' + id); S.entryEdit = null; render(); }
async function ulozZapis(id) {
  const e = S.entries.find(x => x.id === id); if (!e) return;
  const works = ($('#ze-w-' + id).value || '').split('\n').map(r => r.trim()).filter(Boolean);
  if (!works.length) { toast('Zápis nesmí zůstat prázdný'); return; }
  const ct = $('#ze-c-' + id);
  const client = ct ? (ct.value || '').trim() : (e.client || '');
  try {
    await db.collection('entries').doc(id).update({ works, client,
      upravenoKym: fullName(S.me || {}), upravenoAt: FV() });
  } catch (err) { toast('Neuložilo se — ' + dbErrText(err)); return; }
  S.entryEdit = null;
  /* Schvaleny zapis uz na portale je — po oprave se tam musi poslat znovu,
     jinak by investor cetl porad tu starou verzi. */
  let zrcadleno = true;
  if (e.status === 'approved') {
    try { await mirrorEntry({ ...e, works, client }); }
    catch (err) { zrcadleno = false; console.warn('zrcadleni po oprave zapisu', err); }
  }
  toast(zrcadleno ? 'Zápis opraven ✓' : 'Opraveno ✓ — portál se srovná, až bude signál');
  render();
  /* Az po prekresleni — stejny duvod jako u poznamky: zapomen() vrati
     policka na zneni PRED opravou a render() by si je stihl nacist zpatky. */
  zapomen('ze-w-' + id, 'ze-c-' + id);
}
async function vratKeSchvaleni(id) {
  try {
    await db.collection('entries').doc(id).update({ status: 'pending' });
    toast('Vráceno ke schválení ✓'); render();
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function mirrorEntry(e) {
  // STRUKTURÁLNÍ ZÁRUKA #31: na portál se fyzicky kopíruje JEN klientský text a schválené fotky.
  const tok = await tokenPortaluAsync(e.pid); // token bydli v admin-only /portaly (S2)
  /* Stavba bez portalu je bezny stav (investor ho nemusi mit) — mlcet je
     tu spravne. Ale kdyz portal existuje a zrcadleni presto selze, nesmi
     to zapadnout: investor by zapis nevidel a vedeni by o tom nevedelo.
     Proto se pripadna chyba hlasi a dorovnaPortaly() to pak dozene. */
  if (!tok) return;
  const feedRef = db.collection('portals').doc(tok).collection('feed').doc(e.id);
  /* Velka fotka pro investora se kopiruje do /portals/{token}/fotky/{id} —
     investor neni prihlaseny, takze na most (potrebuje klic) ani na Drive
     (soukromy) nedosahne, a svoji verejnou kopii proto POTREBUJE. Zdroj:
     nove fotky uz stredni verzi v /fotonahledy nemaji, takze se velka verze
     bere z mostu (getPhoto z Drive — zrcadli vedeni, to je prihlasene a klic
     ma) a v prohlizeci se zmensi na 1100 px jako driv; /fotonahledy zustava
     jako zaloha pro stare fotky. KAZDA fotka ma VLASTNI dokument (~200 kB,
     limit dokumentu je 1 MB). Co uz je zkopirovane, se pozna z markeru
     fotoId v minulem feed dokumentu — NE vypisem /fotky, ten by stahoval
     vsechny velke dokumenty najednou.
     fotoId: id = velka verze na portalu je; '' = zadny zdroj neexistuje
     a uz ani nevznikne (stara fotka bez nahledu i bez Drive) — znovu se
     nezkousi; null = kopie se zatim nepovedla (napr. fotka jeste ceka ve
     fronte na Drive), dorovnejPortaly() ji zkusi znovu. */
  const stary = await feedRef.get().catch(() => null);
  const uzMa = {};
  if (stary && stary.exists) for (const ph of (stary.data().photos || [])) {
    if (ph.id && ph.fotoId !== undefined) uzMa[ph.id] = ph.fotoId;
  }
  const photos = [];
  for (const ph of (e.photos || []).filter(x => x.status === 'approved')) {
    let fotoId = (ph.id && uzMa[ph.id] != null) ? uzMa[ph.id] : null;
    if (fotoId === null && ph.id) {
      try {
        let data = null;
        /* (a) most: velka verze z Drive — jediny zdroj pro nove fotky */
        const klic = S.tajne && S.tajne.mostKlic;
        if (ph.driveId && klic && CFG.scriptUrl && S.online) {
          try {
            const j = await driveCallOpakuj({ action: 'getPhoto', fileId: ph.driveId, sirka: 1100, klic });
            if (j.ok && j.data) data = await zmensitDataUrl('data:' + (j.mime || 'image/jpeg') + ';base64,' + j.data, 1100, 0.72);
            else console.warn('most getPhoto pro portal', j.error);
          } catch (err2) { console.warn('most getPhoto pro portal', err2); }
        }
        /* (b) zaloha: stredni verze z /fotonahledy — stare fotky ji tam maji */
        if (!data) {
          const d = await db.collection('fotonahledy').doc(ph.id).get();
          if (d.exists && d.data().data) data = d.data().data;
        }
        if (data) {
          await db.collection('portals').doc(tok).collection('fotky').doc(ph.id).set({ data, entryId: e.id, date: e.date || '' });
          fotoId = ph.id;
        }
        /* zadny zdroj: kdyz fotka NEMA driveId, mohla by ho jeste dostat
           z fronty — fotoId zustava null a dorovnejPortaly to dozene.
           '' (definitivne vzdat) se uz nastavovat nesmi, protoze by nove
           fotce cekajici ve fronte navzdy uprel velkou verzi na portalu. */
      } catch (err) { console.warn('kopie velke fotky na portal', err); }  // fotoId zustava null → dorovna se
    }
    photos.push({ id: ph.id || '', thumb: ph.thumb, driveId: ph.driveId || null, label: ph.label || '', fotoId: ph.id ? fotoId : '' });
  }
  /* fotka uz neni schvalena (prepnuta na interni / smazana) → jeji velka
     verze nesmi na portalu zustat */
  const aktualni = new Set(photos.map(ph => ph.id));
  for (const id of Object.keys(uzMa)) {
    if (uzMa[id] && !aktualni.has(id)) db.collection('portals').doc(tok).collection('fotky').doc(id).delete().catch(() => {});
  }
  await feedRef.set({ date: e.date, client: e.client, photos })
    .catch(e2 => { console.warn('zrcadleni na portal selhalo', e2); throw e2; });
}

/* Portal investora se sam dorovna (29. 8.).
   Zrcadleni na portal bezi ve chvili schvaleni zapisu. Kdyz se to tehdy
   nepovede — vypadek site, nebo aplikace jeste s ulozenou starsi verzi —
   zapis uz na portal nikdy nedorazi a nikdo to nepozna: investor jen nic
   nevidi. Vedeni proto pri prihlaseni srovna kazdy portal se schvalenymi
   zapisy a doplni, co chybi. Cte se jen seznam ID, takze to skoro nic
   nestoji, a opakovany beh nic nezkazi. */
async function dorovnejPortaly() {
  for (const pid of Object.keys(S.portaly || {})) {
    const tok = tokenPortalu(pid); if (!tok) continue;
    /* Dokumenty pro investora, ktere maji jen odkaz na Disk a ne kopii —
       ty si investor neotevre (Disk po nem chce prihlaseni ke Googlu).
       Doplni se pri prihlaseni vedeni, ktere jako jedine ma klic k mostu. */
    const dk = await db.collection('portals').doc(tok).collection('docs').get().catch(() => null);
    if (dk) for (const d of dk.docs) {
      if (d.data().pripraveno || !d.data().driveId) continue;
      await kopieDokNaPortal(tok, d.id, d.data().driveId).catch(() => {});
    }
    const schvalene = S.entries.filter(e => e.pid === pid && e.status === 'approved');
    if (!schvalene.length) continue;
    const feed = await db.collection('portals').doc(tok).collection('feed').get().catch(() => null);
    if (!feed) continue;
    const uzTam = new Set(feed.docs.map(d => d.id));
    const chybi = schvalene.filter(e => !uzTam.has(e.id));
    for (const e of chybi) await mirrorEntry(e).catch(() => {});
    /* Dorovnat i velke fotky: feed dokument s fotkou bez markeru fotoId
       (zrcadleny starsi verzi aplikace, nebo se kopie tehdy nepovedla)
       se zrcadli znovu — mirrorEntry doplni jen to, co chybi.
       Porovnani == null schvalne: pokryva undefined i null. */
    const bezFotek = schvalene.filter(e => {
      const fd = feed.docs.find(d => d.id === e.id);
      return fd && (fd.data().photos || []).some(ph => ph.fotoId == null);
    });
    for (const e of bezFotek) await mirrorEntry(e).catch(() => {});
    if (chybi.length || bezFotek.length) console.log('portal ' + ((proj(pid) || {}).name || pid) + ': doplneno ' + chybi.length + ' zaznamu, ' + bezFotek.length + ' zaznamu s fotkami');
  }
}
async function cyclePhoto(eid, phid) {
  const e = S.entries.find(x => x.id === eid); if (!e) return;
  let photos;
  try {
    photos = (await cerstveFotky(eid, e.photos)).map(ph => ph.id === phid ? { ...ph, status: ph.status === 'pending' ? 'approved' : ph.status === 'approved' ? 'internal' : 'pending' } : ph);
    await db.collection('entries').doc(eid).update({ photos });
  } catch (err) { toast('Nepovedlo se přepnout fotku: ' + dbErrText(err)); return; }
  if (e.status === 'approved') {
    try { await mirrorEntry({ ...e, photos }); }
    catch (err) { console.warn('zrcadleni po prepnuti fotky', err); toast('Fotka přepnuta ✓ — portál se srovná, až bude signál'); }
  }
}

/* ---------- e-mail notifikace: VYPNUTO (Marco 13. 10. 2026) ----------
   Aplikace investorům nic neposílá. Dřív odcházel e-mail přes most při
   schválení zápisu a při nacenění vícepráce; Marco to nikdy nezadal a
   nechce, aby odcházelo cokoliv. Funkce zůstává jako prázdná, ať volání
   v kódu nepadají — zapnout by šlo jen jeho výslovným rozhodnutím. */
const EMAILY_VYPNUTY = true;
function notifyMail(kind, pid, text) {
  if (EMAILY_VYPNUTY) return;
  if (!CFG.scriptUrl) return;
  const p = proj(pid); if (!p) return;
  const mail = kontaktStavby(pid).email || '';   // S4b: kontakt uz neni na stavbe
  if (!mail) return;
  const tok = tokenPortalu(pid); // token bydli v admin-only /portaly (S2); posila jen vedeni, ma ho nactene
  driveCall({ action: 'notify', to: mail, kind, project: p.name, client: p.client, text: (text || '').slice(0, 500), portalUrl: tok ? location.origin + location.pathname + '?p=' + tok : '' }).catch(() => {});
}

/* ---------- portal akce (schválení vícepráce investorem) ---------- */
/* ============ RENDER ROOT ============ */
function render() {
  const root = $('#root');
  if (S.authState === 'loading' && CONFIGURED && !S.portalToken) return;
  // rozepsany text se schova pred prekreslenim a hned potom vrati zpatky
  schovatFormulare();
  if (!CONFIGURED) root.innerHTML = viewNotConfigured();
  else if (S.portalToken) root.innerHTML = viewPortal();
  else if (!S.authUser || !S.meAuth) root.innerHTML = viewLogin();
  else root.innerHTML = (S.meAuth.role === 'admin') ? ((S.view === 'mojesmena' && !S.detail) ? viewWorker() : viewAdmin()) : (S.meAuth.role === 'sub' ? viewSub() : viewWorker());
  root.classList.toggle('root-nahled', !!(S.nahled && S.authUser && S.meAuth));
  if (S.nahled && S.authUser && S.meAuth) root.insertAdjacentHTML('afterbegin', nahledPruhHtml());
  dashSync();
  vratitFormulare();
  if (S.ukolModalId) ukolModalObnov();   /* otevrene okno ukolu zije z tehoz stavu */
  otevriUkolZOdkazu();
  setTimeout(srovnejLepeni, 0);      /* kam se ma prilepit hlavicka tabulky */
  setTimeout(hlidejPrilepeni, 0);
  etapaBublinaPryc();                /* bublina u cihlicky nesmi prezit prekresleni */
  if (S.signFor) setTimeout(sigInit, 0);
  setTimeout(mountMaps, 0);
  if (typeof zkontrolovatPauzu === 'function') setTimeout(zkontrolovatPauzu, 0);
  updBar();
}
function viewNotConfigured() {
  return `<div class="login"><div class="lbox"><div class="lg">🏗 REKONSTRUKCE <em>VRÁNA</em></div>
  <div class="ls">Deník staveb — systém není nakonfigurován</div>
  <div class="note">Chybí Firebase konfigurace v <b>config.js</b>. Postup najdeš v SETUP.md — nebo požádej Clauda, ať setup dokončí.</div></div></div>`;
}

/* ============ AUTH ============ */
function initAuth() {
  S.authState = 'loading';
  auth.onAuthStateChanged(async u => {
    if (S.bootstrapping) return; // založení systému právě probíhá — nechat doSetup doběhnout
    clearSubs(); zapomenVse();
    S.authUser = u; S.meAuth = null; S.me = null;
    if (u) {
      try {
        /* POZOR na zavod pri prvnim prihlaseni: Firebase nejdriv overi heslo
           a teprve potom preda databazi totoznost prihlaseneho. Kdyz se
           zeptame driv, pravidla nas vidi jako neprihlaseneho a odmitnou nas
           s "permission-denied" — projevovalo se to tak, ze prvni pokus vzdy
           selhal a druhy uz prosel. Vynutime token a pripadne zopakujeme. */
        try { await u.getIdToken(); } catch (e) {}
        let d = await ctiSPokusem(() => db.collection('users_auth').doc(u.uid).get());
        if (!d.exists) { // krátké čekání — zápis role mohl ještě probíhat
          await new Promise(r => setTimeout(r, 1500));
          d = await ctiSPokusem(() => db.collection('users_auth').doc(u.uid).get());
        }
        if (d.exists) {
          S.meAuth = d.data();
          const me = await ctiSPokusem(() => db.collection('users').doc(S.meAuth.userDocId).get());
          S.me = me.exists ? { id: me.id, ...me.data() } : null;
          /* Vedeni si prepnulo prihlasovaci e-mail (zmenitPrihlasovaciEmail): Firebase
             uz ho zna, karta v /users jeste ne — dorovnat, at tabulka a obnova hesla sedi. */
          if (S.me && S.meAuth.role === 'admin' && u.email && S.me.authEmail !== u.email && !/@denik\.rekovrana\.cz$/.test(u.email)) {
            db.collection('users').doc(S.me.id).update({ authEmail: u.email }).then(() => { S.me.authEmail = u.email; }).catch(() => {});
          }
          S.authState = 'in'; prectiOdkazUkolu(); obnovMisto(); startData(); render();
          /* Adresa zarizeni se casem sama meni. Bez tichého obnoveni pri
             kazdem spusteni by upozorneni jednoho dne prestala chodit
             a nikdo by se to nedozvedel. */
          pushRegistruj(false).catch(e => console.warn('push', e));
          return;
        } else {
          await auth.signOut();
          S.loginMsg = 'Heslo bylo správně, ale účet nemá přidělená práva. Ať ho vedení otevře v sekci Uživatelé a uloží — práva se tím srovnají.';
        }
      } catch (e) {
        console.warn(e);
        S.loginMsg = 'Přihlášení se nedokončilo: ' + dbErrText(e);
        await auth.signOut();
      }
    }
    S.authState = 'out';
    loadRoster(); render();
  });
}
async function loadRoster() {
  try {
    const s = await db.collection('roster').get();
    S.roster = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.prijmeni || '').localeCompare(b.prijmeni || '', 'cs'));
    const c = await db.collection('config').doc('app').get();
    S.appCfg = c.exists ? c.data() : null;
  } catch (e) { console.warn(e); }
  render();
}
/* Zarizeni si pamatuje sve lidi — na prihlasovaci obrazovce se neukazuje
   cela parta (soukromi + prehlednost). Prvni pouziti: najdes se hledanim
   podle prijmeni a zarizeni si te zapamatuje. */
function mojiLide() {
  try { return JSON.parse(localStorage.getItem('denik_lide') || '[]'); } catch (e) { return []; }
}
function zapamatujCloveka(id) {
  try {
    const l = mojiLide();
    if (!l.includes(id)) { l.push(id); localStorage.setItem('denik_lide', JSON.stringify(l)); }
  } catch (e) {}
}
function zapomenCloveka(id) {
  try { localStorage.setItem('denik_lide', JSON.stringify(mojiLide().filter(x => x !== id))); } catch (e) {}
  render();
}
function vyberCloveka(id) {
  const r = S.roster.find(x => x.id === id); if (!r) return;
  zapamatujCloveka(id);
  S.loginHledani = null;
  S.loginWorker = { id: r.id, jmeno: r.jmeno, prijmeni: r.prijmeni, authEmail: r.authEmail };
  render();
}
function viewLogin() {
  const m = S.loginMode;
  const teren = S.roster.filter(r => r.role !== 'admin');
  const needsSetup = S.appCfg === null && S.roster.length === 0;
  return `<div class="login"><div class="lbox">
    <div class="lg">🏗 REKONSTRUKCE <em>VRÁNA</em></div>
    <div class="ls">Deník staveb</div>
    ${needsSetup ? `
      <div class="note" style="margin-bottom:10px">👋 <b>První spuštění.</b> Založ účet vedení (Zdeno / Marco):</div>
      <label>Jméno a příjmení</label><input type="text" id="su-name" placeholder="Zdeno Balúch">
      <label>E-mail</label><input type="email" id="su-email" placeholder="zdeno@rekovrana.cz">
      <label>Heslo (min. 6 znaků)</label><input type="password" id="su-pass">
      <div class="aprv"><button class="btn amber" style="width:100%;justify-content:center" onclick="doSetup()">🚀 Založit systém</button></div>
    ` : `
      <div class="chipselect" style="justify-content:center;margin-bottom:14px">
        <button class="${m === 'teren' ? 'active' : ''}" onclick="S.loginMode='teren';render()">👷 Pracovníci</button>
        <button class="${m === 'kanc' ? 'active' : ''}" onclick="S.loginMode='kanc';render()">🗂 Vedení / kancelář</button>
      </div>
      ${m === 'kanc' ? `
        <label>E-mail</label><input type="email" id="li-email" autocomplete="username">
        <label>Heslo</label><input type="password" id="li-pass" autocomplete="current-password" onkeydown="if(event.key==='Enter')doLogin()">
        <div class="aprv"><button class="btn amber" style="width:100%;justify-content:center" onclick="doLogin()">Přihlásit</button></div>
        <div class="ls" style="margin-top:8px"><span class="lnk" onclick="zapomenuteHeslo()">Zapomenuté heslo</span></div>
      ` : S.loginWorker ? `
        <div class="urow" style="border:none"><span class="uav">${ini(S.loginWorker)}</span><b>${esc(fullName(S.loginWorker))}</b>
          <span class="lnk" style="margin-left:auto;font-size:12px" onclick="S.loginWorker=null;render()">změnit</span></div>
        <label>PIN</label><input type="password" id="li-pin" inputmode="numeric" placeholder="6 číslic" onkeydown="if(event.key==='Enter')doWorkerLogin()">
        <div class="aprv"><button class="btn amber" style="width:100%;justify-content:center" onclick="doWorkerLogin()">Přihlásit</button></div>
      ` : `
        ${(() => {
          const ulozeni = mojiLide().map(id => teren.find(r => r.id === id)).filter(Boolean);
          if (S.loginHledani === null || S.loginHledani === undefined) {
            if (!ulozeni.length && teren.length) { /* prvni pouziti zarizeni -> rovnou hledani */ }
            else if (ulozeni.length) return `
              <label>Kdo jsi?</label>
              <div class="rosterlist">${ulozeni.map(r => `
                <div class="urow" onclick="vyberCloveka('${r.id}')">
                  <span class="uav">${ini(r)}</span><b>${esc(fullName(r))}</b>
                  <span class="lnk" style="margin-left:auto;font-size:12px" onclick="event.stopPropagation();zapomenCloveka('${r.id}')" title="Odebrat z tohoto zařízení">✕</span></div>`).join('')}</div>
              <div class="aprv"><button class="btn ghost sm" onclick="S.loginHledani='';render()">➕ Přidat další osobu</button></div>`;
          }
          const q = (S.loginHledani || '').trim().toLowerCase();
          const shoda = q.length >= 2 ? teren.filter(r => ((r.prijmeni || '') + ' ' + (r.jmeno || '')).toLowerCase().includes(q)).slice(0, 6) : [];
          return `
            <label>Najdi se podle příjmení</label>
            <input type="text" id="li-hledat" placeholder="např. Novák" value="${esc(S.loginHledani || '')}"
                   oninput="S.loginHledani=this.value;render();setTimeout(()=>{const e=document.querySelector('#li-hledat');if(e){e.focus();e.setSelectionRange(e.value.length,e.value.length)}},0)">
            <div class="rosterlist">${shoda.map(r => `
              <div class="urow" onclick="vyberCloveka('${r.id}')">
                <span class="uav">${ini(r)}</span><b>${esc(fullName(r))}</b><span class="muted" style="margin-left:auto">${esc(r.popis || '')}</span></div>`).join('')
              || (q.length >= 2 ? '<div class="empty">Nikdo takový tu není.<br><span class="muted">Zkontroluj překlep, nebo ať tě vedení založí v sekci Uživatelé.</span></div>'
                                : '<div class="empty muted">Napiš aspoň 2 písmena.</div>')}</div>
            ${mojiLide().length ? `<div class="aprv"><button class="btn ghost sm" onclick="S.loginHledani=null;render()">← Zpět</button></div>` : ''}`;
        })()}
      `}
    `}
    ${S.loginMsg ? `<div class="lerr" style="display:block">${esc(S.loginMsg)}</div>` : ''}
    <div class="lerr" id="lerr"></div>
    ${jeNaPlose() ? '' : `<button class="instbox" onclick="pridatNaPlochu()">
      <span class="ic">📲</span>
      <span><b>Přidat Deník na plochu</b>
      <span>${S.installPrompt ? 'Jedno ťuknutí a máš ho jako aplikaci — bez hledání odkazu.'
        : JE_IOS ? 'Vznikne ikona jako u běžné aplikace. Ukážu ti jak.'
        : 'Ať ho nemusíš pokaždé hledat. Ukážu ti jak.'}</span></span>
    </button>`}
    <div class="ls" style="margin-top:14px;margin-bottom:0">${CFG.firmName} · verze ${VERZE}${S.online ? '' : ' · ⚠ offline'}</div>
    <div class="ls" style="margin-top:6px;margin-bottom:0"><span class="lnk" onclick="aktualizovatApp()">${S.updating ? '⏳ stahuji novou verzi…' : '⟳ Zkontrolovat aktualizaci'}</span></div>
  </div></div>`;
}
/* Firebase vraci kody; uzivateli je musime prelozit. Drive se vsechny chyby
   ukazovaly jako "Nesprávný PIN", takze nikdo nepoznal chybejici ucet od
   preklepu ani od vypadku site. */
function authErrText(e) {
  const c = (e && e.code) || '';
  if (c === 'auth/invalid-credential' || c === 'auth/wrong-password' || c === 'auth/user-not-found')
    return 'Nesedí heslo/PIN — nebo účet ještě není dokončený. Ať ti vedení zkusí PIN nastavit znovu.';
  if (c === 'auth/too-many-requests') return 'Moc pokusů po sobě. Zkus to za pár minut, nebo si nech nastavit nový PIN.';
  if (c === 'auth/network-request-failed') return 'Nejsi připojený k internetu.';
  if (c === 'auth/user-disabled') return 'Účet je zablokovaný — ozvi se vedení.';
  if (c === 'auth/invalid-email') return 'Účet je poškozený (chybná adresa). Ať ti ho vedení založí znovu.';
  return 'Přihlášení se nepodařilo (' + (c || 'neznámá chyba') + ').';
}
/* Kody z Firebase videla parta anglicky: "permission-denied", "unavailable".
   Clovek na strese nema sanci poznat, jestli si ma pockat na signal, nebo
   volat vedeni. Prekladame do lidske vety, ktera rovnou rika, CO TED delat.
   Kod zustava drobne v zavorce — z fotky obrazovky se pak da poznat, co se
   opravdu stalo. Vzor: authErrText o kus vys. */
function dbErrText(e) {
  const c = (e && (e.code || e.name)) || '';
  if (c === 'nahled') return 'jen se díváš očima někoho jiného, nic se nezapisuje.';
  const k = ' (' + (c || 'neznámá chyba') + ')';
  if (c === 'permission-denied') return 'K tomuhle nemáš oprávnění. Odhlas se a přihlas znovu — když to nepomůže, ozvi se vedení.' + k;
  if (c === 'unauthenticated') return 'Jsi odhlášený. Přihlas se znovu.' + k;
  if (c === 'unavailable' || c === 'deadline-exceeded' || c === 'network-request-failed')
    return 'Nejde se spojit se serverem. Zkontroluj internet a zkus to znovu.' + k;
  if (c === 'not-found') return 'Tenhle záznam už neexistuje — někdo ho mezitím smazal.' + k;
  if (c === 'already-exists') return 'Tohle už je uložené — načti stránku znovu.' + k;
  if (c === 'resource-exhausted') return 'Server toho má teď moc. Zkus to za pár minut.' + k;
  if (c === 'failed-precondition') return 'Teď to nejde uložit. Zkus to za chvíli — když to trvá, ozvi se vedení.' + k;
  if (c === 'invalid-argument') return 'Něco v tom, co se ukládá, nesedí. Ozvi se vedení.' + k;
  return 'Nepovedlo se to. Zkus to znovu, případně to nahlas tlačítkem 💬.' + k;
}
function lerr(msg) { S.loginMsg = null; const e = $('#lerr'); if (e) { e.textContent = msg; e.style.display = 'block'; } }
async function doLogin() {
  try { await auth.signInWithEmailAndPassword($('#li-email').value.trim(), $('#li-pass').value); }
  catch (e) { lerr(authErrText(e)); }
}
async function doWorkerLogin() {
  const pin = $('#li-pin').value.trim();
  if (pin.length < 6) { lerr('PIN má aspoň 6 znaků.'); return; }
  if (!S.loginWorker.authEmail) { lerr('Účet nemá přihlašovací adresu — ať ti vedení vytvoří přihlášení znovu.'); return; }
  try { await auth.signInWithEmailAndPassword(S.loginWorker.authEmail, pin); }
  catch (e) { lerr(authErrText(e)); }
}
async function doSetup() {
  const name = $('#su-name').value.trim(), email = $('#su-email').value.trim(), pass = $('#su-pass').value;
  if (!name || !email || pass.length < 6) { lerr('Vyplň jméno, e-mail a heslo (min. 6 znaků).'); return; }
  S.bootstrapping = true;
  try {
    let cred;
    try {
      cred = await auth.createUserWithEmailAndPassword(email, pass);
    } catch (e) {
      if (e.code === 'auth/email-already-in-use') {
        // účet už existuje (např. z předchozího pokusu) — přihlásíme se a dokončíme založení
        cred = await auth.signInWithEmailAndPassword(email, pass);
      } else throw e;
    }
    const [jmeno, ...rest] = name.split(' ');
    // znovupoužij případný users doc z dřívějšího pokusu (a ukliď duplicity)
    // hleda se podle authEmail — kontaktni email uz v /users neni (S4)
    const dup = await db.collection('users').where('authEmail', '==', email).get();
    let udocId;
    if (dup.docs.length) {
      udocId = dup.docs[0].id;
      await db.collection('users').doc(udocId).update({ jmeno, prijmeni: rest.join(' '), authEmail: email, uid: cred.user.uid, active: true });
      for (const d of dup.docs.slice(1)) await d.ref.delete().catch(() => {});
    } else {
      const udoc = await db.collection('users').add({ jmeno, prijmeni: rest.join(' '), kod: '001', typ: { kanc: 1, teren: 1, inv: 0, sub: 0 }, role: 'Admin · vedení', active: true, authEmail: email, uid: cred.user.uid });
      udocId = udoc.id;
    }
    await db.collection('users_auth').doc(cred.user.uid).set({ role: 'admin', userDocId: udocId, name });
    /* Kontaktni e-mail patri do admin-only /kontakty (S4) — /users ctou
       vsechny role. Zapis az PO users_auth, aby uz platilo isAdmin(). */
    await db.collection('kontakty').doc(udocId).set({ email, tel: '' }).catch(() => {});
    /* Vedeni se do /roster NEZAPISUJE (B6). Roster je verejne citelny —
       potrebuje ho prihlasovaci obrazovka party — a nesl by tak
       prihlasovaci e-mail vedeni i priznak, ktery ucet je admin.
       Vedeni se prihlasuje e-mailem a heslem, ktere zada rucne,
       a prihlasovaci obrazovka adminy z rosteru stejne filtruje pryc. */
    await db.collection('config').doc('app').set({ setupDone: true, createdAt: FV(), version: 1 });
    toast('Systém založen ✓ Vítej!');
    S.bootstrapping = false;
    location.reload();
  } catch (e) {
    S.bootstrapping = false;
    lerr(e.code === 'auth/wrong-password' || e.code === 'auth/invalid-credential'
      ? 'Účet s tímto e-mailem už existuje, ale heslo nesedí. Zadej stejné heslo jako při prvním pokusu.'
      : 'Chyba: ' + e.message);
  }
}
async function odhlasitDotaz() {
  if (S.nahled) { nahledMenu(); return; }
  if (jsemVedeni()) { avatarMenu(); return; }
  if (await potvrd('Odhlásit se?', 'Odhlásit')) doLogout();
}
/* Kolecko s inicialy u vedeni: krome odhlaseni i „podivat se ocima". */
function avatarMenu() {
  modal(`<h3>${ini(S.me || {})} ${esc(fullName(S.me || {}))}</h3>
    <div class="aprv" style="flex-direction:column;align-items:stretch">
      <button class="btn dark" onclick="closeModal();nahledVyber()">👁 Podívat se očima někoho jiného</button>
      <button class="btn ghost" onclick="closeModal();doLogout()">Odhlásit se</button>
      <button class="btn ghost" onclick="closeModal()">Zavřít</button>
    </div>`);
}

/* ============ PODÍVAT SE OČIMA ============
   Vedeni si vybere cloveka a appka mu ukaze presne jeho obrazovku — jeho
   ukoly, hodiny, stavby, zalozky jako na jeho telefonu. Prihlaseni se
   NEMENI: vedeni zustava samo sebou, jen se vymeni, za koho se kresli
   (S.me, S.meAuth, S.authUser) a znovu se pusti posluchace dat pro jeho
   roli. Pravidla databaze vedeni cist vsechno dovoli, takze cizi dotazy
   projdou. Zapisy blokuje pojistka u knihovny (nahore u firebase init).
   K cemu to je: „nevidim ukol", „mam cerveny den" — misto hadani se vedeni
   podiva, co clovek opravdu vidi. */
function nahledVyber() {
  const ja = mojeId();
  const lide = S.users.filter(u => u.active !== false && u.id !== ja && typeKeyOfUser(u) !== 'inv');
  const skupiny = [['teren', '👷 Parta'], ['sub', '🔧 Subdodavatelé'], ['kanc', '🗂 Vedení']];
  const html = skupiny.map(([k, nadpis]) => {
    const l = lide.filter(u => typeKeyOfUser(u) === k).sort((a, b) => fullName(a).localeCompare(fullName(b), 'cs'));
    if (!l.length) return '';
    return `<div class="muted" style="margin:10px 0 4px;font-size:12px;font-weight:700">${nadpis}</div>
      ${l.map(u => `<div class="urow lnk" style="cursor:pointer" onclick="nahledStart('${u.id}')">
        <span class="avatar" style="width:28px;height:28px;font-size:11px;flex:none">${ini(u)}</span>
        <b>${esc(fullName(u))}</b>${u.uid ? '' : '<span class="muted" style="margin-left:auto;font-size:11px">bez účtu</span>'}</div>`).join('')}`;
  }).join('');
  modal(`<h3>👁 Podívat se očima…</h3>
    <div class="note" style="margin-top:0">Uvidíš obrazovku přesně tak, jak ji má ten člověk v telefonu. Zůstáváš přihlášený jako ty —
      <b>nic se za něj nezapisuje</b>, tlačítka jen ukážou hlášku. Zpátky k sobě se vrátíš pruhem nahoře.</div>
    ${html || '<div class="empty">Nikdo další tu není.</div>'}
    <div class="aprv"><button class="btn ghost" onclick="closeModal()">Zavřít</button></div>`);
}
function nahledStart(udi) {
  const u = userById(udi); if (!u) return;
  if (!S.nahled && !jsemVedeni()) return;
  if (!S.nahled) S.nahled = { puvodni: { me: S.me, meAuth: S.meAuth, authUser: S.authUser, view: S.view, detail: S.detail, mobTab: S.mobTab, nastenkaTab: S.nastenkaTab } };
  S.nahled.cil = u;
  const role = roleOfTypeKey(typeKeyOfUser(u));
  closeModal(); clearSubs(); zapomenVse();
  S.me = { ...u };
  S.meAuth = { role, userDocId: u.id, nahled: true };
  /* posluchace party a subu filtruji podle authUid — bez uctu se nic nenajde, ale ani nespadne */
  S.authUser = { uid: u.uid || ('nahled-' + u.id), email: u.authEmail || '', nahled: true };
  S.view = 'nastenka'; S.detail = null; S.mobTab = 'dnes'; S.subProject = null;
  startData(); render();
  window.scrollTo(0, 0);
}
function nahledKonec() {
  const p = S.nahled && S.nahled.puvodni; if (!p) return;
  S.nahled = null; closeModal(); clearSubs(); zapomenVse();
  S.me = p.me; S.meAuth = p.meAuth; S.authUser = p.authUser;
  S.view = p.view; S.detail = p.detail; S.mobTab = p.mobTab; S.nastenkaTab = p.nastenkaTab;
  startData(); render();
  toast('Zpátky u sebe ✓');
}
function nahledMenu() {
  const c = S.nahled.cil;
  modal(`<h3>👁 Díváš se očima: ${esc(fullName(c))}</h3>
    <div class="note" style="margin-top:0">Přihlášený jsi pořád ty (${esc(fullName(S.nahled.puvodni.me || {}))}). Nic se za ${esc(fullName(c))} nezapisuje.</div>
    <div class="aprv" style="flex-direction:column;align-items:stretch">
      <button class="btn amber" onclick="nahledKonec()">← Zpátky k sobě</button>
      <button class="btn ghost" onclick="closeModal();nahledVyber()">👁 Jiný člověk</button>
      <button class="btn ghost" onclick="closeModal()">Zavřít</button>
    </div>`);
}
function nahledPruhHtml() {
  const c = S.nahled.cil;
  return `<div class="nahledpruh" onclick="nahledMenu()">
    <span>👁 Díváš se očima <b>${esc(fullName(c))}</b> (${typUzivateleText(c)}) · jen na koukání, nic se nezapisuje</span>
    <button class="btn sm" onclick="event.stopPropagation();nahledKonec()">← Zpátky k sobě</button>
  </div>`;
}
/* Adresu zarizeni smazat JESTE PRED odhlasenim — potom uz na to clovek nema
   pravo a doklad by v databazi zustal viset. Na sdilenem telefonu by pak
   upozorneni pro predchoziho chodila tomu dalsimu. */
async function doLogout() {
  if (S.nahled) { nahledKonec(); return; }   /* v rezimu ocima „odhlasit" znamena vratit se k sobe */
  try { await pushZrus(); } catch (e) {}
  auth.signOut();
}

/* ============ UPOZORNĚNÍ DO TELEFONU ============
   Deník je statická stránka — sám nic odeslat neumí. Upozornění posílá most
   (Apps Script) přes Firebase Cloud Messaging. Tady je jen ta část, co si
   o ně řekne a uloží adresu TOHOTO zařízení; zobrazení už dělá service
   worker (viz sw.js), protože ten běží i se zavřenou aplikací.

   Posílají se JEN tři věci — vědomé rozhodnutí Marca 1. 9. 2026,
   rozšířené 27. 10. 2026 o dění u úkolu:
     1) nový úkol pro mě
     2) odpověď nebo změna stavu u úkolu, který jsem zadal nebo mám přidělený
     3) večerní připomenutí, že jsem pořád píchnutý na stavbě
   Víc upozornění znamená, že si je lidi vypnou — a pak jim nedorazí ani to
   jedno důležité. Přidávat jde kdykoli, couvat z toho špatně.

   Dokud vedení nevyplní vapidKey v config.js, cela funkce se NEUKAZUJE.
   Radeji neviditelna nez tlacitko, ktere po ťuknutí jen zahlásí chybu. */
const PUSH_JDE = typeof Notification !== 'undefined'
  && 'serviceWorker' in navigator && 'PushManager' in window;

/* Stav se POKAZDE DOPOCITA z prohlizece, nedrzi se ulozeny — clovek muze
   upozorneni zakazat v nastaveni telefonu, aniz by o tom appka vedela. */
function pushStav() {
  if (!CFG.vapidKey || !S.me) return 'nenastaveno';
  /* Apple upozorneni v obycejnem Safari nedovoli vubec. Musi to byt pridane
     na plochu — a to je jedina vec, kterou s tim clovek muze udelat. */
  if (JE_IOS && !jeNaPlose()) return 'ios-plocha';
  if (!PUSH_JDE) return 'nejde';
  if (Notification.permission === 'denied') return 'zamitnuto';
  if (Notification.permission === 'granted') return S.pushToken ? 'zapnuto' : 'nedokoncene';
  return 'vypnuto';
}
function pushPopisZarizeni() {
  if (JE_IOS) return 'iPhone / iPad';
  if (JE_ANDROID) return 'Android';
  return 'počítač';
}
/* Kus Firebase pro upozorneni se stahuje AZ VE CHVILI, kdy je potreba.
   Je to 37 kB navic a nastavuje se jednou za zivot telefonu — nema smysl
   tim brzdit rano prichod na stavbe, kde byva jedna carka signalu. */
let _pushSdk = null;
function pushSDK() {
  if (_pushSdk) return _pushSdk;
  _pushSdk = new Promise((hotovo, chyba) => {
    if (window.firebase && firebase.messaging) { hotovo(); return; }
    const sc = document.createElement('script');
    sc.src = 'https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js';
    sc.integrity = 'sha384-HY9kcCUNf5iP55Q7dt4qtyKGMq0L6BbtAwNb4LYA6MXDWUL8DRlsj1xhtwKBZ2BL';
    sc.crossOrigin = 'anonymous';
    sc.onload = () => hotovo();
    /* Pri chybe se slib zahodi, aby sel dalsi pokus — jinak by uz jednou
       nepovedene stazeni (treba ve vytahu) zablokovalo zapnuti navzdy. */
    sc.onerror = () => { _pushSdk = null; chyba(new Error('nešlo stáhnout část pro upozornění')); };
    document.head.appendChild(sc);
  });
  return _pushSdk;
}
/* Zapise adresu tohoto zarizeni k prihlasenemu cloveku. Vola se i tise pri
   kazdem spusteni — adresa se casem sama meni a bez obnovy by upozorneni
   jednoho dne prestala chodit, aniz by se to jakkoli projevilo. */
async function pushRegistruj(hlasit) {
  if (!CFG.vapidKey || !S.me || !PUSH_JDE) return null;
  if (Notification.permission !== 'granted') return null;
  await pushSDK();
  const reg = await navigator.serviceWorker.ready;
  const token = await firebase.messaging().getToken({ vapidKey: CFG.vapidKey, serviceWorkerRegistration: reg });
  if (!token) throw new Error('zařízení nevrátilo svoji adresu');
  /* Doklad ma za id primo tu adresu: jedno zarizeni tak nikdy nevznikne
     dvakrat a prehlaseni na stejnem telefonu jen prepise, komu upozorneni
     patri — druhy clovek nezdedi upozorneni prvniho. */
  await db.collection('pushtokeny').doc(token).set({
    userDocId: S.me.id, jmeno: fullName(S.me),
    zarizeni: pushPopisZarizeni(), verze: VERZE, kdy: FV()
  }, { merge: true });
  S.pushToken = token;
  try { localStorage.setItem('vranaPush', token); } catch (e) {}
  if (hlasit) toast('Upozornění zapnuta ✓');
  return token;
}
async function pushZapni() {
  if (S.pushPracuje) return;
  if (pushStav() === 'ios-plocha') { pridatNaPlochu(); return; }
  S.pushPracuje = true; S.pushChyba = ''; render();
  try {
    /* O povoleni se MUSI rict primo z ťuknuti — prohlizec zadost mimo
       gesto uzivatele zahodi bez ptani. */
    const odpoved = await Notification.requestPermission();
    if (odpoved !== 'granted') {
      toast(odpoved === 'denied'
        ? 'Zakázal jsi je. Vrátit to jde v nastavení prohlížeče u téhle stránky.'
        : 'Bez povolení to nepůjde.');
      return;
    }
    await pushRegistruj(true);
  } catch (e) {
    S.pushChyba = e.message || String(e);
    toast('Nepovedlo se zapnout — ' + S.pushChyba);
  } finally { S.pushPracuje = false; render(); }
}
/* Uklid adresy. Nesmi spadnout na chybe — vola se i pri odhlaseni, kde je
   dulezitejsi dokoncit odhlaseni nez uklidit doklad. */
async function pushZrus() {
  let t = S.pushToken;
  if (!t) { try { t = localStorage.getItem('vranaPush'); } catch (e) {} }
  if (t) { try { await db.collection('pushtokeny').doc(t).delete(); } catch (e) {} }
  /* SDK se kvuli tomuhle NESTAHUJE. Odhlaseni nesmi cekat na 37 kB ze site
     — a kdyz uz doklad v databazi neni, most na to zarizeni stejne neposle. */
  try { if (window.firebase && firebase.messaging) await firebase.messaging().deleteToken(); } catch (e) {}
  S.pushToken = null;
  try { localStorage.removeItem('vranaPush'); } catch (e) {}
}
async function pushVypni() {
  if (!await potvrd('Vypnout upozornění na tomhle zařízení?\n\n'
    + 'Nové úkoly ani večerní připomenutí odchodu ti sem už nedorazí.\n\n'
    + 'Zapnout to jde kdykoli zpátky.', 'Vypnout')) return;
  S.pushPracuje = true; render();
  try { await pushZrus(); toast('Upozornění vypnuta'); }
  finally { S.pushPracuje = false; render(); }
}
function kartaUpozorneni() {
  const st = pushStav();
  if (st === 'nenastaveno') return '';
  if (st === 'nejde') return '<div class="note" style="margin-top:14px">🔕 Tenhle prohlížeč upozornění neumí — nové úkoly uvidíš, až Deník otevřeš.</div>';
  if (st === 'zapnuto') return `<div class="note" style="margin-top:14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
    <span>🔔 <b>Upozornění zapnutá</b> na tomhle zařízení (${esc(pushPopisZarizeni())}).</span>
    <span class="lnk" style="margin-left:auto" onclick="pushVypni()">vypnout</span></div>`;
  if (st === 'zamitnuto') return `<div class="note" style="margin-top:14px">
    🔕 <b>Upozornění máš zakázaná.</b> Zapnout se dají už jen v nastavení prohlížeče
    ${JE_IOS ? '(Nastavení → Deník staveb → Oznámení)' : '(ťukni na zámeček u adresy stránky)'} — z aplikace se na to znovu zeptat nesmím.</div>`;
  const cekam = S.pushPracuje;
  return `<button class="instbox" style="margin-top:14px" onclick="pushZapni()" ${cekam ? 'disabled' : ''}>
    <span class="ic">${cekam ? '⏳' : '🔔'}</span>
    <span><b>${cekam ? 'Zapínám…' : 'Zapnout upozornění'}</b>
    <span>${st === 'ios-plocha'
      ? 'Nejdřív si musíš Deník přidat na plochu — v Safari to Apple nedovolí. Ukážu ti jak.'
      : st === 'nedokoncene'
        ? (S.pushChyba ? 'Nepovedlo se: ' + esc(S.pushChyba) + ' Ťukni a zkus to znovu.'
                       : 'Ještě to není dokončené — ťukni a dokonči to.')
        : 'Dám ti vědět o novém úkolu a večer připomenu, kdyby ses zapomněl odepsat ze stavby.'}</span></span>
  </button>`;
}

/* ============ ADMIN (Vedení) ============ */
function topbar() {
  return `<div class="topbar">
    <span class="logo">🏗 REKONSTRUKCE <em>VRÁNA</em> <span style="color:#8b98a5;font-weight:500">· Deník staveb</span></span>
    <span class="sp"></span>
    <span class="offdot ${S.online ? '' : 'off'}">${S.online ? '' : '⚠ OFFLINE — změny se uloží po připojení'}</span>
    ${S.uploading ? '<span class="badge b-wait">📤 nahrávám na Drive…</span>' : ''}
    ${frontaBadgeHtml()}
    <button class="btn ghost sm" style="padding:6px 10px" title="Nahlásit chybu nebo navrhnout zlepšení" onclick="ticketDialog()">💬</button>
    <span class="muted" style="font-size:10.5px;white-space:nowrap" title="Verze aplikace">${VERZE}</span>
    <button class="btn ghost sm" title="Zkontrolovat a stáhnout novou verzi" onclick="aktualizovatApp()" style="padding:6px 10px">${S.updating ? '<span class="updspin"></span>' : '⟳'}</button>
    <div class="avatar" title="${S.nahled ? 'Díváš se očima někoho jiného' : (jsemVedeni() ? 'Účet · podívat se očima · odhlásit' : 'Odhlásit')}" onclick="odhlasitDotaz()">${S.me ? ini(S.me) : '?'}</div>
  </div>`;
}
function sidebar() {
  const n = pendingEntries().length;
  const gpsBad = S.attendance.filter(gpsPodezrela).length;
  const items = [
    { k: 'nastenka', ic: '📊', t: 'Nástěnka' },
    { k: 'dashboard', ic: '🧭', t: 'Denní report' },   /* samostatna appka vlozena do stranky (pgDashboard) */
    { k: 'poptavky', ic: '📥', t: 'Poptávky', bdg: popKVyrizeni() || '' },
    { k: 'projekty', ic: '🛠️', t: 'Stavby' },
    { k: 'harmonogram', ic: '📅', t: 'Harmonogram', bdg: etapyVeSkluzu().length || '' },
    { k: 'denik', ic: '📓', t: 'Stavební deník' },
    { k: 'fotky', ic: '🖼', t: 'Fotky' },
    { k: 'schvaleni', ic: '✅', t: 'Schvalování', bdg: n || '' },
    { k: 'uzivatele', ic: '👥', t: 'Uživatelé' },
    { k: 'organizace', ic: '🏢', t: 'Organizace', bdg: gpsBad || '' },
    { k: 'ukoly', ic: '📌', t: 'Úkoly', bdg: S.tasks.filter(isOverdue).length || '' },
    { k: 'zavozy', ic: '🚚', t: 'Závozy', bdg: S.zavozy.filter(z => z.stav === 'chybi').length || '' },
    /* vedeni na hodiny (Katka): vlastni pichacka = obrazovka party */
    ...(S.me && S.me.naHodiny ? [{ k: 'mojesmena', ic: '⏱', t: 'Moje směna', bdg: mojeSmena().vPraci ? '●' : '' }] : []),
    { k: 'poznamky', ic: '📝', t: 'Poznámky' },
    { k: 'reporty', ic: '📈', t: 'Reporty' },
  ];
  const map = { projdetail: 'projekty', newuser: 'uzivatele', novy: 'denik' };
  const active = S.detail ? 'denik' : (map[S.view] || S.view);
  return `<div class="side">${items.map(i => `
    <div class="it ${active === i.k ? 'active' : ''}" onclick="goPage('${i.k}')">
      <span class="ic">${i.ic}</span>${i.t}${i.bdg ? `<span class="bdg">${i.bdg}</span>` : ''}
    </div>`).join('')}</div>`;
}
function goPage(k) { S.view = k; S.detail = null; render(); }
function viewAdmin() {
  let body = '';
  if (S.detail) body = pgDetail();
  else if (S.view === 'nastenka') body = pgNastenka();
  else if (S.view === 'projekty') body = pgProjekty();
  else if (S.view === 'projdetail') body = pgProjDetail();
  else if (S.view === 'fotky') body = pgFotky();
  else if (S.view === 'schvaleni') body = pgSchvaleni();
  else if (S.view === 'novy') body = pgNovy();
  else if (S.view === 'uzivatele') body = pgUzivatele();
  else if (S.view === 'osoba') body = pgOsoba();
  else if (S.view === 'harmonogram') body = pgHarmonogram();
  else if (S.view === 'newuser') body = pgNewUser();
  else if (S.view === 'organizace') body = pgOrganizace();
  else if (S.view === 'ukoly') body = pgUkoly();
  else if (S.view === 'poznamky') body = pgPoznamky();
  else if (S.view === 'reporty') body = pgReporty();
  else if (S.view === 'zavozy') body = pgZavozy();
  else if (S.view === 'dashboard') body = pgDashboard();
  else if (S.view === 'poptavky') body = pgPoptavky();
  else body = pgDenik();
  return topbar() + `<div class="shell">${sidebar()}<div class="content">${body}</div></div>`;
}

/* ============ DENNÍ REPORT (vrana-dashboard) UVNITŘ DENÍKU ============
   Samostatna aplikace vlozena do stranky. Ram NESMI byt soucasti
   prekreslovaneho #root: render() bezi pri kazde zmene dat a kazde
   prekresleni by report nacetlo znovu (ram se pri presunu v DOMu vzdy
   restartuje). Proto zije jeden ram trvale vedle #root, pevne na obrazovce,
   a render() ho jen ukazuje/schovava a usazuje presne na misto, ktere mu
   stranka vyhradi (#dash-misto). Nacte se jednou, pri prvnim otevreni. */
const DASH_URL = 'https://rekovrana.github.io/vrana-dashboard/';
function pgDashboard() {
  return `<div class="strip"><h1>🧭 Denní report</h1><span class="sp"></span>
      <a class="btn ghost sm" href="${DASH_URL}" target="_blank" rel="noopener" title="Kdyby se tu nezobrazil správně">↗ v nové záložce</a></div>
    <div id="dash-misto" style="height:calc(100vh - 54px - var(--sat) - 46px)"></div>`;
}
function dashRam() {
  let f = document.getElementById('dashframe');
  if (!f) {
    f = document.createElement('iframe'); f.id = 'dashframe'; f.title = 'Denní report';
    f.style.cssText = 'position:fixed;border:0;background:#fff;z-index:40;display:none';
    f.setAttribute('allow', 'clipboard-write');
    document.body.appendChild(f);
  }
  return f;
}
function dashUsadit() {
  const f = document.getElementById('dashframe'); if (!f || f.style.display === 'none') return;
  const m = document.getElementById('dash-misto'); if (!m) { f.style.display = 'none'; return; }
  const r = m.getBoundingClientRect();
  const side = document.querySelector('.side');
  /* na telefonu je menu pevne dole — ram nesmi lezt pod nej */
  const dole = side && getComputedStyle(side).position === 'fixed' ? Math.max(0, window.innerHeight - side.getBoundingClientRect().top) : 0;
  const top = Math.max(0, r.top);
  f.style.left = r.left + 'px'; f.style.top = top + 'px'; f.style.width = r.width + 'px';
  f.style.height = Math.max(120, window.innerHeight - top - dole) + 'px';
}
function dashSync() {
  const chci = !!(S.authUser && S.meAuth && S.meAuth.role === 'admin' && S.view === 'dashboard' && !S.detail && !S.nahled);
  const f = document.getElementById('dashframe');
  if (!chci) { if (f) f.style.display = 'none'; return; }
  const ram = dashRam();
  /* GitHub Pages dovoli prohlizeci drzet stranku 10 minut v mezipameti a
     u vlozene stranky ji prohlizec rad drzi i dele — po vydani nove verze
     reportu se v Deniku porad ukazovala stara. Casove razitko v adrese
     mezipamet obejde; report si z adresy nic necte, takze mu to nevadi. */
  if (!ram.src) ram.src = DASH_URL + '?t=' + Date.now();
  ram.style.display = 'block';
  dashUsadit();
}
window.addEventListener('resize', dashUsadit);
window.addEventListener('scroll', dashUsadit, { passive: true });

/* ---- Úkol z Denního reportu ----
   Report u kazde karty (e-mailu) a priority nabizi „📌 Udelat ukol". Kdyz
   bezi uvnitr Deniku, posle zpravu (postMessage) a Denik otevre SVUJ bezny
   formular noveho ukolu, predvyplneny nadpisem a popisem — stavbu, lidi
   a termin vybere vedeni jako u kazdeho ukolu. Logika ukolu tak zustava
   na jednom miste. Ukol si nese reportKlic, podle ktereho report ukaze
   „ukol zalozen" a umi ho otevrit (zprava otevriUkol, nebo #ukol=ID). */
const DASH_ORIGIN = new URL(DASH_URL).origin;
window.addEventListener('message', ev => {
  const f = document.getElementById('dashframe');
  if (!f || ev.source !== f.contentWindow || ev.origin !== DASH_ORIGIN) return;
  const d = ev.data || {};
  if (d.typ === 'novyUkol') ukolZReportu(d);
  else if (d.typ === 'novaPoptavka') poptavkaZReportu(d);
  else if (d.typ === 'otevriUkol' && d.id) {
    if (S.tasks.find(t => t.id === d.id)) ukolModal(String(d.id)); else toast('Tenhle úkol už v Deníku není');
  }
});
function ukolZReportu(d) {
  if (!jsemVedeni() || S.nahled) { toast('Úkoly z reportu zakládá vedení'); return; }
  S.ukolPredloha = {
    title: String(d.title || '').slice(0, 200),
    popis: String(d.popis || '').slice(0, 2000),
    reportKlic: String(d.klic || '').slice(0, 120)
  };
  ukolModal('novy');
}
function dashOznam(zprava) {
  const f = document.getElementById('dashframe');
  if (f && f.contentWindow && f.src) { try { f.contentWindow.postMessage(zprava, DASH_ORIGIN); } catch (e) {} }
}

/* ---- Nástěnka ---- */
function pgNastenka() {
  const nt = S.nastenkaTab;
  let body = nt === 'dochazka' ? nastenkaDochazka() : nt === 'ukoly' ? nastenkaUkoly() : nt === 'tickety' ? nastenkaTickety() : nastenkaPrehled();
  /* Vedeni upozorneni potrebuje taky — ukoly dostava jako kazdy jiny.
     Na prehledu, at to nekouka do cesty pri praci s dochazkou. */
  if (nt === 'prehled') body = kartaUpozorneni() + body;
  return `
  <div class="strip"><h1>Nástěnka</h1><span class="sp"></span><span class="muted">${fmtISOFull(isoToday())}</span></div>
  <div class="sectabs">
    <div class="t ${nt === 'prehled' ? 'active' : ''}" onclick="S.nastenkaTab='prehled';render()">📊 Přehled</div>
    <div class="t ${nt === 'dochazka' ? 'active' : ''}" onclick="S.nastenkaTab='dochazka';render()">⏱ Docházka</div>
    <div class="t ${nt === 'ukoly' ? 'active' : ''}" onclick="S.nastenkaTab='ukoly';render()">📌 Úkoly ${S.tasks.filter(isOverdue).length ? `<span class="badge b-red">${S.tasks.filter(isOverdue).length}</span>` : ''}</div>
    <div class="t ${nt === 'tickety' ? 'active' : ''}" onclick="S.nastenkaTab='tickety';render()">💬 Tickety ${S.tickety.filter(t => t.stav !== 'vyrizeno').length ? `<span class="badge b-red">${S.tickety.filter(t => t.stav !== 'vyrizeno').length}</span>` : ''}</div>
  </div>${body}`;
}
function nastenkaPrehled() {
  const n = pendingEntries().length;
  const act = S.projects.filter(p => p.active);
  const noToday = act.filter(p => !entriesOf(p.id).some(e => e.date === isoToday()));
  const lastPhotos = S.entries.flatMap(e => (e.photos || []).map(ph => ({ ...ph, pn: (proj(e.pid) || {}).name }))).slice(0, 6);
  return `<main>
    ${kartaFrontaSelhala()}
    ${kartaKlice()}
    <div class="stats">
      <div class="stat" onclick="goPage('schvaleni')"><span class="sic">⏳</span><span class="st2">Čeká na schválení</span><span class="sn ${n ? 'warn' : ''}">${n}</span></div>
      <div class="stat" onclick="goPage('denik')"><span class="sic">📓</span><span class="st2">Zápisy v deníku za 30 dní</span><span class="sn">${S.entries.length}</span></div>
      <div class="stat" onclick="goPage('poptavky')"><span class="sic">📥</span><span class="st2">Poptávky k vyřízení</span><span class="sn ${popKVyrizeni() ? 'warn' : ''}">${popKVyrizeni()}</span></div>
      <div class="stat" onclick="goPage('projekty')"><span class="sic">🛠️</span><span class="st2">Aktivní stavby</span><span class="sn">${act.length}</span></div>
      <div class="stat"><span class="sic">⚠️</span><span class="st2">Dnes bez zápisu</span><span class="sn ${noToday.length ? 'warn' : ''}">${noToday.length}</span></div>
      <div class="stat" onclick="goPage('zavozy')"><span class="sic">🚚</span><span class="st2">Chybí na stavbách</span><span class="sn ${S.zavozy.filter(z => z.stav === 'chybi').length ? 'warn' : ''}">${S.zavozy.filter(z => z.stav === 'chybi').length}</span></div>
    </div>
    <div class="grid2">
      <div class="card">
        <h3>⚠️ Kontrola — aktivní stavby bez dnešního zápisu</h3>
        ${noToday.length ? noToday.map(p => `
          <div class="urow" style="cursor:pointer" onclick="S.adminFilter='${p.id}';goPage('denik')">
            <span style="color:var(--red)">🏗</span><b>${esc(p.name)}</b>
            <span class="muted" style="margin-left:auto">poslední: ${entriesOf(p.id)[0] ? fmtISO(entriesOf(p.id)[0].date) : '—'}</span>
          </div>`).join('') : '<div class="empty">Všechny stavby mají dnešní zápis ✓</div>'}
      </div>
      <div class="card">
        <h3>📷 Poslední média ze staveb</h3>
        ${lastPhotos.length ? `<div class="photos">${lastPhotos.map(ph => phTile(ph, false)).join('')}</div>` : '<div class="empty">Zatím žádné fotky.</div>'}
      </div>
    </div>
    <div class="card">
      <h3>📓 Poslední zápisy</h3>
      ${S.entries.slice(0, 5).map(e => { const p = proj(e.pid) || {}; return `
        <div class="urow" style="cursor:pointer" onclick="openDetail('${e.id}')">
          <span class="uav">${(e.author || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}</span>
          <div><b>${esc(p.name || '')}</b> — ${fmtISOFull(e.date)}<br><span class="muted">${esc(e.author)} · ${(e.works || []).length} položek</span></div>
          <span style="margin-left:auto">${sBadge(e.status)}</span>
        </div>`; }).join('') || '<div class="empty">Zatím žádné zápisy.</div>'}
    </div>
  </main>`;
}
function nastenkaDochazka() {
  const TOL = CFG.gpsTolerance || 100;
  const last = {};
  /* Jen prichod a odchod — pauza ma vlastni zaznamy a bez tohohle filtru
     by nastenka hlasila obedvajiciho jako "nepritomen" (stejny filtr
     pouziva mojeSmena i attOn). */
  S.attendance.filter(a => a.akce === 'Příchod' || a.akce === 'Odchod')
    .sort(attCmp).forEach(a => last[a.userDocId] = a);
  const inWork = Object.values(last).filter(a => a.akce === 'Příchod' && a.date === isoToday());
  const susp = S.attendance.filter(gpsPodezrela);
  const teren = S.users.filter(u => delaNaHodiny(u) && u.active !== false);
  /* "Nepritomni" se drive pocitali odectenim dvou ruznych mnozin: pocet
     terennich minus pocet VSECH, kdo maji otevreny prichod (tedy i lidi,
     kteri v seznamu terennich vubec nejsou). Ted je to poctivy vycet:
     terenni minus ti, kdo jsou dnes v praci, minus ti, kterym visi smena
     z minuleho dne — ta ma vlastni stav, protoze to neni nepritomnost,
     ale zapomenuty odchod. */
  const dnesVPraci = new Set(inWork.map(a => a.userDocId));
  const visiIds = new Set(Object.values(last).filter(a => a.akce === 'Příchod' && a.date < isoToday()).map(a => a.userDocId));
  const visi = teren.filter(u => visiIds.has(u.id));
  const nepritomni = teren.filter(u => !dnesVPraci.has(u.id) && !visiIds.has(u.id));
  return `<main>
    <div class="stats">
      <div class="stat" style="cursor:default" title="Seznam je hned pod dlaždicemi."><span class="sic">💼</span><span class="st2">V práci teď</span><span class="sn">${inWork.length}</span></div>
      <div class="stat" style="cursor:default" title="Terénní pracovníci, kteří si dnes nepíchli příchod. Seznam je hned pod dlaždicemi."><span class="sic">🏠</span><span class="st2">Nepřítomní</span><span class="sn">${nepritomni.length}</span></div>
      <div class="stat" onclick="S.orgFilter='vse';goPage('organizace')" title="Někdo si píchnul příchod a už nepíchnul odchod. Do hodin se ten den nezapočítá."><span class="sic">🕗</span><span class="st2">Neuzavřená směna</span><span class="sn ${visi.length ? 'warn' : ''}">${visi.length}</span></div>
      <div class="stat" onclick="S.orgFilter='zadosti';goPage('organizace')"><span class="sic">⏳</span><span class="st2">Žádosti o doplnění</span><span class="sn ${cekajiciZadosti().length ? 'warn' : ''}">${cekajiciZadosti().length}</span></div>
      <div class="stat" onclick="S.orgFilter='gps';goPage('organizace')"><span class="sic">📍</span><span class="st2">Podezřelá GPS (&gt;${TOL} m)</span><span class="sn ${susp.length ? 'warn' : ''}">${susp.length}</span></div>
      <div class="stat" onclick="S.orgFilter='vse';goPage('organizace')"><span class="sic">🗂</span><span class="st2">Záznamů docházky</span><span class="sn">${S.attendance.length}</span></div>
    </div>
    <div class="card">
      <h3>💼 Stavy pracovníků — kdo je kde</h3>
      ${teren.map(u => { const a = last[u.id]; const ap = a ? proj(a.pid) : null;
        const on = !!a && a.akce === 'Příchod' && a.date === isoToday();
        const visiTomu = !!a && a.akce === 'Příchod' && a.date < isoToday(); return `
        <div class="urow"><span class="uav">${ini(u)}</span><b>${jmenoOdkaz(u)}</b>
        ${on ? `<span class="badge b-ok">✓ v práci — ${esc((ap || {}).name || '')} (od ${a.time})</span>`
          : visiTomu ? `<span class="badge b-wait" title="Píchnul příchod a nepíchnul odchod. Den se do hodin nezapočítá, dokud se to nedoplní.">🕗 neuzavřená směna od ${fmtISO(a.date)} ${a.time}</span>`
          : `<span class="badge b-int">nepřítomen</span>`}
        <span class="muted" style="margin-left:auto">${a ? `poslední: ${a.akce} ${fmtISO(a.date)} ${a.time}${gpsPodezrela(a) ? ' <b style="color:var(--red)">⚠ GPS ' + Math.round(a.gps).toLocaleString('cs') + ' m</b>' : ''}` : 'žádný záznam'}</span></div>`; }).join('') || '<div class="empty">Žádní terénní pracovníci.</div>'}
      <div class="note">Podezřelé GPS odchylky (nad ${TOL} m) se hlásí rovnou tady — odbavit je jde v Organizaci tlačítkem ✓ Prověřeno. „Neuzavřená směna" znamená zapomenutý odchod, ne nepřítomnost.</div>
    </div>
  </main>`;
}
function nastenkaUkoly() {
  const od = S.tasks.filter(isOverdue);
  const ke = S.tasks.filter(t => t.stav === 'kontrola');
  return `<main>
    <div class="stats">
      <div class="stat" onclick="goPage('ukoly')"><span class="sic">📌</span><span class="st2">Všechny úkoly</span><span class="sn">${S.tasks.filter(t => t.stav !== 'sablona').length}</span></div>
      <div class="stat"><span class="sic">⏰</span><span class="st2">Po termínu</span><span class="sn ${od.length ? 'warn' : ''}">${od.length}</span></div>
      <div class="stat"><span class="sic">🔍</span><span class="st2">Ke kontrole</span><span class="sn">${ke.length}</span></div>
      <div class="stat"><span class="sic">✅</span><span class="st2">Hotovo</span><span class="sn">${S.tasks.filter(t => t.stav === 'hotovo').length}</span></div>
    </div>
    <div class="card">
      <h3>⏰ Úkoly po termínu — vyřešit hned</h3>
      ${od.length ? od.map(t => `
        <div class="urow"><span style="color:var(--red)">❗</span><div><b>${esc(t.title)}</b><br><span class="muted">${esc((proj(t.pid) || {}).name || '')} · ${esc(respName(t))} · termín ${fmtISO(t.term)} <b style="color:var(--red)">(${daysBetween(t.term, isoToday())} dní po termínu)</b></span></div>
        <span style="margin-left:auto;display:flex;gap:6px"><button class="btn ok sm" onclick="taskDone('${t.id}')">✓ Hotovo</button><button class="btn ghost sm" onclick="taskShift('${t.id}')">+3 dny</button></span></div>`).join('')
      : '<div class="empty">🎉 Žádné úkoly po termínu.</div>'}
    </div>
    ${ke.length ? `<div class="card">
      <h3>🔍 Parta hlásí hotovo — potvrdit</h3>
      ${ke.map(t => `
        <div class="urow"><span>🔍</span><div><b class="lnk" style="color:inherit" onclick="ukolModal('${t.id}')">${esc(t.title)}</b><br><span class="muted">${esc((proj(t.pid) || {}).name || '')} · ${esc(respName(t))} · odškrtnuto ${fmtISO(t.hotovoDne)}</span></div>
        <span style="margin-left:auto;display:flex;gap:6px"><button class="btn ok sm" onclick="nastavStavUkolu('${t.id}','hotovo')">✓ Potvrdit</button><button class="btn ghost sm" onclick="nastavStavUkolu('${t.id}','nove')">↩ Vrátit</button></span></div>`).join('')}
    </div>` : ''}
    <div class="card">
      <h3>🔍 Ke kontrole</h3>
      ${ke.length ? ke.map(t => `<div class="urow"><span>🔍</span><div><b>${esc(t.title)}</b><br><span class="muted">${esc((proj(t.pid) || {}).name || '')} · řeší ${esc((t.res || []).join(', '))}</span></div>
        <span style="margin-left:auto"><button class="btn ok sm" onclick="taskDone('${t.id}')">✓ Schválit hotové</button></span></div>`).join('') : '<div class="empty">Nic ke kontrole.</div>'}
    </div>
  </main>`;
}

/* ---- Projekty ---- */
function pgProjekty() {
  return `
  <div class="strip"><h1>Stavby</h1><span class="sp"></span><button class="btn amber" onclick="projectForm()">➕ PŘIDAT</button></div>
  <main>
    <div class="tablecard">
      <div style="overflow-x:auto"><table>
        <tr><th>Název stavby</th><th>Zodpovědný</th><th>Vidí parta</th><th>Stav</th><th>Zakázka</th><th>Investor</th><th>Adresa</th><th>Deník</th><th>Průběh</th></tr>
        ${S.projects.map(p => `
        <tr class="click" onclick="openProj('${p.id}')">
          <td><span class="lnk">${esc(p.name)}</span></td>
          <td class="muted">${esc(p.resp || '')}</td>
          <td onclick="event.stopPropagation();toggleActive('${p.id}')" title="Zapnuto = stavba je v seznamu, kde si parta píchá docházku"><span class="toggle ${p.active ? 'on' : ''}"><i></i></span></td>
          <td>${esc(p.stav || '')}</td>
          <td>${esc((p.cn || '').replace('CN', ''))}</td>
          <td>${esc(p.client || '')}</td>
          <td class="muted">${esc(p.address || '')}</td>
          <td onclick="event.stopPropagation();S.adminFilter='${p.id}';goPage('denik')"><span class="lnk">📓 otevřít</span></td>
          ${/* Prubeh se pocita z harmonogramu (projProgress). Bez harmonogramu ho nezname
              — ukazujeme „—", ne lzive 0 %. A tecka za procenty jen kdyz je i faze. */''}
          <td style="min-width:110px">${projProgress(p) != null ? `<div class="prog"><i style="width:${projProgress(p)}%"></i></div>` : ''}<span class="muted" style="font-size:11px">${projProgress(p) != null ? projProgress(p) + ' %' : '—'}${projPhase(p) ? ' · ' + esc(projPhase(p)) : ''}</span></td>
        </tr>`).join('')}
      </table></div>
      <div class="pagefoot"><span>${S.projects.length} staveb</span></div>
    </div>
  </main>`;
}
async function toggleActive(pid) { const p = proj(pid); await db.collection('projects').doc(pid).update({ active: !p.active }); }
function openProj(id) { S.projDetailId = id; S.projDetailTab = 'info'; S.view = 'projdetail'; render(); }
function projectForm(id) {
  const p = id ? proj(id) : {};
  S.geoHits = []; S.geoLabel = null;
  modal(`<h3>${id ? '✏️ Upravit stavbu' : '➕ Nová stavba'}</h3>
      <div><label>Číslo zakázky (CN)</label>
      <div style="display:flex;gap:8px;align-items:stretch">
        <input type="text" id="pf-cn" value="${esc(p.cn || '')}" placeholder="CN20260055"
               onkeydown="if(event.key==='Enter'){event.preventDefault();nacistZakazku();}">
        <button class="btn dark" style="flex:none;white-space:nowrap" onclick="nacistZakazku()">🔎 Načíst z disku</button>
      </div>
      <div class="note" id="pf-cnstav" style="display:none"></div></div>
    <label>Název stavby *</label><input type="text" id="pf-name" value="${esc(p.name || '')}" placeholder="Novodvorská - Pecka">
    <label>Investor</label><input type="text" id="pf-client" value="${esc(p.client || '')}">
    <div class="frow">
      ${/* S4b: kontakty klienta se ctou z admin-only /kontakty, ne ze stavby */''}
      <div><label>E-mail investora</label><input type="email" id="pf-cmail" value="${esc(kontaktStavby(p.id || '').email || '')}"></div>
      <div><label>Telefon investora</label><input type="tel" id="pf-cphone" value="${esc(kontaktStavby(p.id || '').tel || '')}" placeholder="602 285 581"></div>
    </div>
    <label>Adresa realizace</label>
    <div style="display:flex;gap:8px;align-items:stretch">
      <input type="text" id="pf-addr" value="${esc(p.address || '')}" placeholder="Novodvorská 413/135, Praha 4"
             onkeydown="if(event.key==='Enter'){event.preventDefault();geocodeAddress();}">
      <button class="btn dark" style="flex:none" onclick="geocodeAddress()">📍 Najít</button>
    </div>
    <div id="pf-geohits" style="display:none"></div>
    <div class="note" id="pf-geoinfo" style="display:none"></div>
    <label>Typ stavby</label><input type="text" id="pf-type" value="${esc(p.type || '')}" placeholder="Kompletní rekonstrukce · 3+kk panelák">
    <div class="frow">
      <div><label>Zodpovědný</label><input type="text" id="pf-resp" value="${esc(p.resp || 'Zdeno Balúch')}"></div>
      <div><label>Stav stavby</label><select id="pf-stav">${
        /* "Nabidka" tu byla, ale zakazka ve fazi nabidky jeste neni stavba a do
           deniku nepatri. Kdyby ji nekterá stará zakázka mela zapsanou, necháme
           ji ve výběru — jinak by se pri ulozeni tise prepsala na "Realizace". */
        ['Realizace', 'Příprava', 'Dokončeno'].concat(
          p.stav && ['Realizace', 'Příprava', 'Dokončeno'].indexOf(p.stav) < 0 ? [p.stav] : []
        ).map(s => `<option ${p.stav === s ? 'selected' : ''}>${esc(s)}</option>`).join('')
      }</select></div>
    </div>
    ${/* Rucni pole „Prubeh (%)" je pryc — mely jsme dva zdroje pravdy (rucni cislo
        vs. vypocet z milniku) a prepisovaly se navzajem. Ted plati jen harmonogram.
        Faze jde rucne jen dokud stavba nema milniky; pak ji urcuje harmonogram. */''}
    ${id ? `<div class="frow">
      <div><label>Fáze</label><input type="text" id="pf-phase" value="${esc(p.phase || '')}" placeholder="Hrubé rozvody"${(p.milestones || []).length ? ' disabled' : ''}></div>
    </div>
    <div class="note">Průběh (%) se počítá automaticky z harmonogramu — postup nastavíš u etap v detailu stavby.${(p.milestones || []).length ? ' Fázi teď určuje harmonogram (první nedokončená etapa).' : ''}</div>` : ''}
    <div class="frow">
      <div><label>GPS lat</label><input type="text" id="pf-lat" value="${p.gps ? p.gps.lat : ''}" placeholder="50.0236914" oninput="mapFromInputs()"></div>
      <div><label>GPS lng</label><input type="text" id="pf-lng" value="${p.gps ? p.gps.lng : ''}" placeholder="14.4368684" oninput="mapFromInputs()"></div>
    </div>
    <div class="mapreal" id="pf-mapwrap" data-map="form" data-drag="1"
         data-lat="${p.gps ? p.gps.lat : ''}" data-lng="${p.gps ? p.gps.lng : ''}"
         style="${p.gps ? '' : 'display:none'}"></div>
    <div class="note" id="pf-maphint" style="${p.gps ? '' : 'display:none'}">
      Špendlík přetáhni přesně tam, kde se parta hlásí. Proti tomuhle bodu se ověřuje check-in (povolená odchylka ${CFG.gpsTolerance || 100} m).
    </div>
    <label>Složka zakázky na Drive</label>
    <div style="display:flex;gap:8px;align-items:stretch">
      <input type="text" id="pf-drive" value="${esc(p.driveFolderId || '')}" placeholder="najdi tlačítkem podle čísla zakázky">
      <button class="btn dark" style="flex:none" onclick="najdiDriveSlozku()">🔍 Najít</button>
    </div>
    <div class="note" id="pf-drivestav" style="display:none"></div>
    <div class="muted" style="font-size:11.5px;margin-top:4px">Sem chodí fotky, přílohy i docházka — do podsložky <b>09_Denik_staveb</b>. Když zůstane prázdné, most si založí vlastní složku vedle té tvojí.</div>
    <label>Plán předání</label><input type="text" id="pf-hand" value="${esc(p.handover || '')}" placeholder="plán předání 24. 7. 2026">
    <div class="aprv"><button class="btn amber" onclick="saveProject('${id || ''}')">💾 Uložit</button><button class="btn ghost" onclick="closeModal()">Zrušit</button></div>`);
}
/* Slozka zakazky na Drive se hleda podle CN — nazvy slozek zacinaji cislem
   zakazky (CN20260053_Sasek_Machuldova), takze staci porovnat zacatek.
   Dokud je pole prazdne, most si zaklada vlastni slozku "..._SYSTEM" vedle
   te skutecne, coz je presne to, cemu se chceme vyhnout. */
function driveStav(text, barva) {
  const el = $('#pf-drivestav');
  if (el) { el.innerHTML = text; el.style.display = text ? '' : 'none'; el.style.color = barva || ''; }
}
async function najdiDriveSlozku(tiche) {
  const cn = ($('#pf-cn') ? $('#pf-cn').value : '').trim();
  if (!cn) { if (!tiche) toast('Nejdřív vyplň číslo zakázky (CN)'); return false; }
  if (!CFG.scriptUrl) { if (!tiche) toast('Drive most není nastavený'); return false; }
  if (!S.online) { if (!tiche) toast('Hledání potřebuje internet'); return false; }
  driveStav('<span class="spin"></span> Hledám složku na Drive…');
  try {
    const j = await driveCallOpakuj({ action: 'findFolder', cn, rootId: CFG.driveRootFolderId });
    const nalezene = j.folders || [];
    if (nalezene.length === 1) {
      $('#pf-drive').value = nalezene[0].id;
      driveStav('✅ Nalezeno: <b>' + esc(nalezene[0].name) + '</b>', 'var(--ok)');
      return true;
    }
    if (nalezene.length === 0) {
      if (tiche) { driveStav('⚠ Složka pro ' + esc(cn) + ' na Drive není — soubory půjdou do náhradní složky.', 'var(--wait)'); return false; }
      const navrh = cn + '_' + (($('#pf-client').value || '').trim().split(/\s+/).pop() || 'zakazka');
      const jmeno = await zeptejSe('Založit složku na Drive', 'Složka pro ' + cn + ' na Drive neexistuje. Uprav název, nebo zruš.', navrh);
      if (!jmeno) { driveStav('Složka nenalezena — pole zůstalo prázdné.', 'var(--wait)'); return false; }
      const k = await driveCall({ action: 'createFolder', name: jmeno, rootId: CFG.driveRootFolderId });
      if (k.id) { $('#pf-drive').value = k.id; driveStav('✅ Založeno: <b>' + esc(k.name) + '</b>', 'var(--ok)'); return true; }
      driveStav('Založení se nepovedlo: ' + esc(k.error || '?'), 'var(--red)'); return false;
    }
    // vic shod -> at vybere clovek
    driveStav('Našel jsem ' + nalezene.length + ' složek — vyber:', '');
    modal(`<h3>📁 Která složka to je?</h3>
      <div class="note" style="margin-top:0">Číslu <b>${esc(cn)}</b> odpovídá víc složek.</div>
      <div class="rosterlist">${nalezene.map(f => `
        <div class="urow" onclick="vyberDriveSlozku('${f.id}','${jsAttr(f.name)}')">
          <span>📁</span><b>${esc(f.name)}</b></div>`).join('')}</div>
      <div class="aprv"><button class="btn ghost" onclick="closeModal()">Zrušit</button></div>`);
    return false;
  } catch (e) {
    driveStav('Hledání se nepovedlo: ' + esc(e.message || ''), 'var(--red)');
    return false;
  }
}
function vyberDriveSlozku(id, jmeno) {
  closeModal();
  if ($('#pf-drive')) $('#pf-drive').value = id;
  driveStav('✅ Vybráno: <b>' + esc(jmeno) + '</b>', 'var(--ok)');
}

/* Precte, co jde, ze slozky zakazky na Drive — hlavne ze smlouvy.
   Zamerne prepisuje jen PRAZDNA policka: co uzivatel napsal rukou, ma prednost.
   Co se nenajde, zustane prazdne; zalozeni zakazky to nikdy nezablokuje. */
async function nacistZakazku() {
  const cn = ($('#pf-cn') ? $('#pf-cn').value : '').trim();
  const st = $('#pf-cnstav');
  const hlas = (html, barva) => { if (st) { st.innerHTML = html; st.style.display = ''; st.style.color = barva || ''; } };
  if (!cn) { toast('Nejdřív vyplň číslo zakázky (CN)'); return; }
  if (!CFG.scriptUrl) { toast('Drive most není nastavený'); return; }
  if (!S.online) { toast('Načítání potřebuje internet'); return; }

  /* Kdyz uz stavba svou slozku zna, ctem PRIMO z ni a nehledame podle cisla
     zakazky. Hledani podle cisla je krehke: staci, aby v 01_Aktivni_zakazky
     lezely dve slozky zacinajici stejnym CN (treba prazdny duplikat), a most
     sahne po te spatne — vratil by „nalezeno", ale bez jedineho dokumentu. */
  const znamaSlozka = ($('#pf-drive') ? $('#pf-drive').value : '').trim();
  hlas('<span class="spin"></span> ' + (znamaSlozka ? 'Čtu složku zakázky…' : 'Hledám na Disku…'));
  let j;
  try { j = await driveCallOpakuj({ action: 'readProject', cn, folderId: znamaSlozka, rootId: CFG.driveRootFolderId }); }
  catch (e) { hlas('Načtení se nepovedlo: ' + esc(e.message || ''), 'var(--red)'); return; }

  if (!j.nalezeno) { hlas('⚠ ' + esc(j.duvod || 'Složka nenalezena.'), 'var(--wait)'); return; }

  const mapa = [
    ['#pf-drive',  j.folderId,  'složka na Drive'],
    ['#pf-client', j.klient,    'investor'],
    ['#pf-cmail',  j.email,     'e-mail investora'],
    ['#pf-cphone', j.telefon,   'telefon investora'],
    ['#pf-addr',   j.adresa,    'adresa realizace'],
    ['#pf-type',   j.typ,       'typ stavby'],
    ['#pf-hand',   j.dokonceni, 'plán předání']
  ];
  const doplneno = [], preskoceno = [];
  mapa.forEach(([sel, hodnota, popis]) => {
    const el = $(sel);
    if (!el || !hodnota) return;
    if (el.value.trim()) { if (el.value.trim() !== String(hodnota)) preskoceno.push(popis); return; }
    el.value = hodnota; doplneno.push(popis);
  });

  // nazev stavby poskladame z ulice a prijmeni — stejny tvar jako u ostatnich staveb
  const nm = $('#pf-name');
  if (nm && !nm.value.trim() && j.adresa && j.klient) {
    const ulice = String(j.adresa).split(/[\s,]/)[0];
    const prijmeni = String(j.klient).split(' a ')[0].trim().split(/\s+/).pop();
    if (ulice && prijmeni) { nm.value = ulice + ' - ' + prijmeni; doplneno.push('název stavby'); }
  }

  const chybi = [
    !j.klient && 'investor', !j.email && 'e-mail investora',
    !j.adresa && 'adresa', !j.dokonceni && 'termín dokončení'
  ].filter(Boolean);

  let zprava = '✅ Načteno z: <b>' + esc((j.zdroje || []).join(' + ') || 'složky') + '</b>';
  if (doplneno.length) zprava += '<br>Doplněno: ' + esc(doplneno.join(', '));
  if (preskoceno.length) zprava += '<br><span style="color:var(--wait)">Nepřepsáno (máš tam své): ' + esc(preskoceno.join(', ')) + '</span>';
  if (chybi.length) zprava += '<br><span style="color:var(--wait)">Nenašel jsem: ' + esc(chybi.join(', ')) + ' — doplň ručně</span>';
  if (j.cena) zprava += '<br><span class="muted">Cena díla dle smlouvy: ' + esc(j.cena) + '</span>';
  if (j.zahajeni) zprava += '<br><span class="muted">Předání staveniště: ' + esc(j.zahajeni) + '</span>';
  hlas(zprava, 'var(--ok)');

  if ($('#pf-addr') && $('#pf-addr').value.trim() && !$('#pf-lat').value.trim()) geocodeAddress();
}
async function saveProject(id) {
  const name = $('#pf-name').value.trim();
  if (!name) { toast('Vyplň název stavby'); return; }
  // novy projekt bez slozky -> zkusit ji najit potichu, at to uzivatel nemusi resit
  if (!id && !$('#pf-drive').value.trim() && ($('#pf-cn').value || '').trim()) {
    await najdiDriveSlozku(true);
  }
  const lat = gpsCislo($('#pf-lat').value), lng = gpsCislo($('#pf-lng').value);
  const prevGps = id ? ((proj(id) || {}).gps || null) : null;
  /* Prazdna GPS je v poradku (stavba bez check-inu). Vyplnena, ale mimo
     Cesko, uz ne — to je vzdycky preklep nebo prohozene pole. */
  const gpsVyplnena = ($('#pf-lat').value || '').trim() !== '' || ($('#pf-lng').value || '').trim() !== '';
  if (gpsVyplnena && !gpsVCesku(lat, lng)) {
    toast('GPS je mimo Česko — zkontroluj souřadnice (šířka 48–52, délka 12–19)');
    return;
  }
  const data = {
    name, cn: $('#pf-cn').value.trim(), client: $('#pf-client').value.trim(),
    address: $('#pf-addr').value.trim(), type: $('#pf-type').value.trim(),
    resp: $('#pf-resp').value.trim(), stav: $('#pf-stav').value,
    /* Faze se pri zalozeni nezadava — u stavby, ktera jeste nezacala, nema co
       rikat. Prubeh (%) se rucne neuklada vubec: pocita se vyhradne
       z harmonogramu (msRecalc) a zapisuji ho jen funkce milniku. */
    phase: $('#pf-phase') ? $('#pf-phase').value.trim() : '',
    /* Popisek: S.geoLabel === '' znamena „uzivatel spendlik pretahl nebo
       souradnice prepsal rucne" — starou adresu tam nechat NESMIME, lhala by.
       null znamena „v tomhle formulari se s GPS nehnulo" -> drzime puvodni. */
    gps: gpsVCesku(lat, lng) ? { lat, lng, tol: CFG.gpsTolerance || 100, label: (S.geoLabel != null ? S.geoLabel : ((prevGps && prevGps.label) || '')) } : null,
    driveFolderId: $('#pf-drive').value.trim(), handover: $('#pf-hand').value.trim()
  };
  // Kdyz uz stavba ma harmonogram, fazi urcuje on — rucni text z formulare
  // by se pri pristi zmene milniku stejne prepsal, tak at nemate uzivatele.
  if (id) {
    const prev = proj(id) || {};
    if ((prev.milestones || []).length) data.phase = msRecalc(prev.milestones, prev).phase;
  }
  /* S4b: kontakt na klienta se cte z formulare DRIV nez se ulozi stavba —
     zapis spusti posluchace a ten formular prekresli, takze by se hodnoty
     ztratily. (Stejna past uz jednou sebrala sazby v karte uzivatele.) */
  const kMail = ($('#pf-cmail') ? $('#pf-cmail').value : '').trim();
  const kTel = ($('#pf-cphone') ? $('#pf-cphone').value : '').trim();

  /* Stav stavby a prepinac „Vidi parta" doted zily kazdy zvlast: stavbu slo
     oznacit za dokoncenou a parta si na ni pichala dal. Ptame se az po
     zapisu, takze puvodni hodnoty si musime sebrat TED. */
  const drivStav = id ? ((proj(id) || {}).stav || '') : '';
  const drivVidi = id ? !!(proj(id) || {}).active : false;

  let pid = id;
  if (id) await db.collection('projects').doc(id).update(data);
  else { const ref = await db.collection('projects').add({ ...data, active: true, milestones: [], createdAt: FV() }); pid = ref.id; }

  /* Kontakt na klienta NEPATRI na stavbu — /projects cte cela parta i externi
     subdodavatele a databaze vydava vzdy cely dokument. Uklada se proto do
     admin-only /kontakty; prazdny formular zaznam uklidi. */
  if (pid) {
    if (kMail || kTel) await db.collection('kontakty').doc(kontaktKlicStavby(pid)).set({ email: kMail, tel: kTel }).catch(() => {});
    else await db.collection('kontakty').doc(kontaktKlicStavby(pid)).delete().catch(() => {});
  }
  /* Portal investora dorovnat HNED. Casovac to jinak stihne az za minutu
     a jen dokud ma vedeni appku otevrenou — adresa, jmeno investora, typ
     a plan predani by se k nemu jinak dostaly klidne az druhy den. */
  if (pid) syncPortalHeader({ ...(proj(pid) || {}), ...data, id: pid }).catch(() => {});
  /* Dokonceno + „Vidi parta" uz nezijou kazdy zvlast. Nic se nerusi
     natvrdo — jen se zeptame. */
  if (id && data.stav === 'Dokončeno' && drivStav !== 'Dokončeno' && drivVidi) {
    if (await potvrd('Stavba „' + name + '" je teď označená jako Dokončeno.\n\n' +
      'Má ji parta přestat vidět? Zmizí ze seznamu, kde si píchá docházku a zakládá zápisy — hotové záznamy a deník zůstanou.\n\n' +
      'Kdykoli ji vrátíš přepínačem „Vidí parta" v seznamu Stavby.', 'Ano, schovat partě')) {
      await db.collection('projects').doc(id).update({ active: false }).catch(() => {});
    }
  }
  closeModal(); toast('Stavba uložena ✓');
}

/* ---- Detail projektu ---- */
function pgProjDetail() {
  const p = proj(S.projDetailId);
  if (!p) return '<main><div class="empty">Stavba nenalezena.</div></main>';
  const t = S.projDetailTab;
  let body = '';
  if (t === 'info') {
    const _tok = tokenPortalu(p.id); // token bydli v admin-only /portaly (S2)
    const portalUrl = _tok ? location.origin + location.pathname + '?p=' + _tok : null;
    body = `<main><div class="grid2">
      <div class="card">
        <h3>ℹ️ Základní informace</h3>
        <div class="kv"><span>Název</span><b>${esc(p.name)}</b></div>
        <div class="kv"><span>Zakázka</span><b>${esc(p.cn)}</b></div>
        ${(() => { const k = kontaktStavby(p.id); return `
        <div class="kv"><span>Investor</span><span>${esc(p.client)}${k.email ? ' · ' + esc(k.email) : ''}${k.tel ? ' · <a href="tel:' + esc(String(k.tel).replace(/\s/g, '')) + '">' + esc(k.tel) + '</a>' : ''}</span></div>`; })()}
        <div class="kv"><span>Adresa</span><span>${esc(p.address)}</span></div>
        <div class="kv"><span>Typ</span><span>${esc(p.type || '—')}</span></div>
        <div class="kv"><span>Stav</span><span>${esc(p.stav)}${projPhase(p) ? ' · ' + esc(projPhase(p)) : ''} · ${projProgress(p) != null ? projProgress(p) + ' %' : 'harmonogram nezadán'}</span></div>
        <div class="kv"><span>Drive složka</span><span>${p.driveFolderId ? `<a href="https://drive.google.com/drive/folders/${p.driveFolderId}" target="_blank">📁 otevřít</a>` : '<span class="muted">vytvoří se s první fotkou</span>'}</span></div>
        <div class="aprv"><button class="btn amber" onclick="projectForm('${p.id}')">✏️ Upravit</button>
          <button class="btn ghost" onclick="delProject('${p.id}')">🗑 Smazat stavbu</button></div>
      </div>
      ${sekceKliceProjektu(p)}
      ${kartaPodklady(p)}
      <div class="card">
        <h3>📍 Poloha stavby (GPS check-in)</h3>
        ${p.gps ? `
          <div class="mapreal" data-map="det" data-drag="0" data-lat="${p.gps.lat}" data-lng="${p.gps.lng}"></div>
          <div class="kv" style="margin-top:10px"><span>${esc(p.address || '—')}</span>
            <span class="muted">${p.gps.lat}, ${p.gps.lng} · ±${p.gps.tol || 100} m</span></div>
          ${p.gps.label ? `<div class="note" style="margin-top:4px">📍 Špendlík nastaven podle: ${esc(p.gps.label)}</div>` : ''}
          <div class="aprv">
            <a class="btn ghost sm" target="_blank" href="https://mapy.cz/zakladni?q=${p.gps.lat}%2C${p.gps.lng}">🗺 Mapy.cz</a>
            <a class="btn ghost sm" target="_blank" href="https://www.google.com/maps?q=${p.gps.lat},${p.gps.lng}">🗺 Google Maps</a>
            <button class="btn ghost sm" onclick="gpsFromHere('${p.id}')">◎ Nastavit podle mojí polohy</button>
          </div>`
        : `<div class="mapbox"><span class="pin">📍</span><b>${esc(p.address || 'bez adresy')}</b>
             <span>⚠ GPS není nastavena — check-in nebude ověřovat polohu</span></div>
           <div class="aprv">
             <button class="btn amber sm" onclick="projectForm('${p.id}')">✏️ Doplnit adresu a najít na mapě</button>
             <button class="btn ghost sm" onclick="gpsFromHere('${p.id}')">◎ Nastavit podle mojí polohy</button>
           </div>`}
      </div>
      <div class="card">
        <h3>🏠 Portál investora</h3>
        ${portalUrl ? `
          <div class="note" style="word-break:break-all">🔗 <b>${portalUrl}</b></div>
          <div class="aprv">
            <button class="btn amber sm" onclick="navigator.clipboard.writeText('${portalUrl}').then(()=>toast('Odkaz zkopírován ✓'))">📋 Kopírovat odkaz</button>
            <button class="btn ghost sm" onclick="window.open('${portalUrl}','_blank')">👁 Náhled portálu</button>
          </div>
          <div class="note">Investor vidí jen schválené zápisy a fotky. Odkaz mu pošli e-mailem — bez instalace a hesla.</div>
          <div class="aprv">
            <button class="btn ghost sm" onclick="novyPortal('${p.id}')">🔄 Vydat nový odkaz</button>
            <button class="btn ghost sm" onclick="zrusPortal('${p.id}')">🗑 Zrušit portál</button>
          </div>
          <div class="note">Zrušením odkaz okamžitě přestane fungovat — na to sáhni, když se s investorem rozejdete. Nový odkaz starý zneplatní.</div>`
        : `<div class="empty">Portál zatím není vytvořen.</div>
          <div class="aprv"><button class="btn amber" onclick="createPortal('${p.id}')">🔗 Vytvořit portál investora</button></div>`}
      </div>
      <div class="card">
        <h3>📅 Harmonogram — etapy</h3>
        ${/* Etapa se nastavuje V JEDINEM okne (etapaPanel) — odsud i z harmonogramu.
            Driv tu byla vlastni tlacitka 0/25/50/75/100 a ta neumela ukazat, co
            posuvnik v harmonogramu vytvori: pri 40 % se nerozsvitilo zadne,
            takze to vypadalo jako nenastavene, a tuknuti na nejblizsi skocilo
            na 50 a puvodni hodnotu prepsalo. Dve obrazovky na tutez vec, jedna
            z nich slabsi. Ted je tu misto nich prouzek, ktery ukaze i 40 %,
            a tuknuti otevre to sprave okno.
            Kolecko zustava: jedno tuknuti = hotovo / zpatky na nulu. */''}
        ${etapySerazene(p.milestones || []).map(m => { const i = (p.milestones || []).indexOf(m); const pct = milePct(m); const cls = pct === 100 ? 'done' : pct > 0 ? 'now' : 'next'; return `
          <div class="mile ${cls}"><div class="dot" style="cursor:pointer" title="Odškrtnout hotovo / vrátit" onclick="setMilePct('${p.id}',${i},${pct === 100 ? 0 : 100})">${pct === 100 ? '✓' : pct > 0 ? '●' : ''}</div>
          <div style="flex:1">
            <div style="cursor:pointer" title="Ťukni pro nastavení etapy — postup, termín, lidi i popis" onclick="etapaPanel('${p.id}',${i})">
              <div>${cls === 'now' ? '<b>' + esc(m.t) + ' — probíhá</b>' : esc(m.t)}${m.dur ? ' <span class="muted" style="font-size:11px">(' + esc(m.dur) + ')</span>' : ''}</div>
              <div style="display:flex;gap:8px;align-items:center;margin-top:5px">
                <span class="mibar"><span style="width:${pct}%"></span></span>
                <span class="muted" style="font-size:11px;min-width:34px">${pct} %</span>
              </div>
            </div>
            <div style="margin-top:5px">${mileTerminRadek(p, m, i)}</div>
          </div>
          <span class="lnk" style="font-size:11px" onclick="delMile('${p.id}',${i})">✕</span></div>`; }).join('') || '<div class="empty">Zatím žádné etapy.</div>'}
        <div class="aprv"><input type="text" id="mile-t" placeholder="Nová etapa…" style="max-width:260px"><button class="btn ghost sm" onclick="addMile('${p.id}')">➕ Přidat</button></div>
        <div class="note">Ťukni na etapu a otevře se její nastavení — postup posuvníkem, termín, kdo na ní bude a popis. Kolečkem vlevo ji rovnou odškrtneš jako hotovou. Průběh stavby (%) se počítá z etap sám a fáze = první nedokončená etapa. Název i postup vidí investor na portálu.<br>Dokud etapa nemá termín, nenakreslí se v sekci <b>Harmonogram</b> — doplníš ho ve stejném okně.</div>
      </div>
    </div></main>`;
  } else if (t === 'fotky' || t === 'media' || t === 'fotkystavby') {
    /* 13. 10. 2026: Galerie stavby a Fotky ke stavbě sloučené do jedné záložky
       „Fotky" — nahoře nahrávání bez zápisu, pod tím všechny fotky stavby po
       dnech (ze zápisů i bez zápisu) s filtry a s možností dát fotku bez
       zápisu do zápisu toho dne. Staré názvy záložek vedou sem. */
    body = pgFotkyStavby(p);
  } else if (t === 'podklady') {
    const docs = p.stavbaDocs || [];
    body = `<main><div class="card">
      <h3>📐 Podklady stavby <span class="muted" style="font-weight:400">— půdorysy, vizualizace, výkresy · vidí je i parta v mobilu</span></h3>
      ${docs.map((d, i) => `<div class="urow" style="cursor:pointer" onclick="openDriveDoc('${d.driveId}','${jsAttr(d.name)}')"><span>${(d.mime || '').includes('pdf') ? '📄' : '🖼'}</span><b>${esc(d.name)}</b><span class="muted" style="margin-left:auto">zobrazit</span><span class="lnk" style="font-size:11px;margin-left:10px" onclick="event.stopPropagation();delStavbaDoc('${p.id}',${i})">✕</span></div>`).join('') || '<div class="empty">Zatím žádné podklady.</div>'}
      <div class="formsec"><h4>➕ Nahrát soubor (PDF půdorys, vizualizace…)</h4>
        <input type="file" id="sd-file" accept=".pdf,.png,.jpg,.jpeg,.webp" multiple onchange="uploadStavbaDocs('${p.id}',this.files)">
        <div class="note">${S.uploading ? '<b>Nahrávám…</b> ' : ''}Soubor se uloží do složky zakázky na Drive. Partě se zobrazí přímo v apce ve vestavěném prohlížeči — listování a zoom, bez stahování, i na telefonu.</div>
      </div>
      <div class="formsec"><h4>Nebo přidej soubor, který už na Drive je</h4>
        <div class="frow">
          <div><label>Název</label><input type="text" id="sd-title" placeholder="Půdorys 1. NP"></div>
          <div><label>Drive ID nebo odkaz</label><input type="text" id="sd-id" placeholder="https://drive.google.com/file/d/…"></div>
        </div>
        <div class="aprv"><button class="btn amber sm" onclick="addStavbaDocLink('${p.id}')">💾 Přidat</button></div>
      </div>
    </div></main>`;
  } else if (t === 'ukoly') {
    const tk = S.tasks.filter(x => x.pid === p.id && x.stav !== 'sablona');
    body = `<main><div class="card">
      <h3>📌 Úkoly na stavbě (${tk.length})</h3>
      ${tk.map(x => `<div class="urow" style="cursor:pointer" title="Otevřít úkol" onclick="ukolModal('${x.id}')"><span>${x.stav === 'hotovo' ? '✅' : isOverdue(x) ? '❗' : '📌'}</span><div><b>${esc(x.title)}</b>${pocetOdpovedi(x) ? ` <span class="muted">💬${pocetOdpovedi(x)}</span>` : ''}<br><span class="muted">${esc(respName(x))} · termín ${fmtISO(x.term)}</span></div>
        <span style="margin-left:auto"><span class="badge ${STAVCOLOR[x.stav]}">${STAVY[x.stav]}</span></span></div>`).join('') || '<div class="empty">Žádné úkoly.</div>'}
      <div class="aprv"><button class="btn amber sm" onclick="S.taskFormOpen=true;goPage('ukoly')">➕ Přidat úkol</button></div>
    </div></main>`;
  } else if (t === 'poznamky') {
    body = `<main>${kartaPoznamky(p)}</main>`;
  } else if (t === 'dokumenty') {
    body = pgProjDocs(p);
  }
  return `
  <div class="strip"><span class="back" onclick="goPage('projekty')">←</span><h1>${esc(p.name)}</h1><span class="sp"></span></div>
  <div class="sectabs">
    <div class="t ${t === 'info' ? 'active' : ''}" onclick="S.projDetailTab='info';render()">ℹ️ Základní informace</div>
    <div class="t ${t === 'fotky' ? 'active' : ''}" onclick="S.projDetailTab='fotky';render()">📷 Fotky${fsVolne(p.id).length ? ` <span class="badge b-wait" title="fotek bez zápisu">${fsVolne(p.id).length}</span>` : ''}</div>
    <div class="t ${t === 'podklady' ? 'active' : ''}" onclick="S.projDetailTab='podklady';render()">📐 Podklady stavby (${(p.stavbaDocs || []).length})</div>
    <div class="t ${t === 'dokumenty' ? 'active' : ''}" onclick="S.projDetailTab='dokumenty';render()">📁 Dokumenty pro investora</div>
    <div class="t ${t === 'ukoly' ? 'active' : ''}" onclick="S.projDetailTab='ukoly';render()">📌 Úkoly (${S.tasks.filter(x => x.pid === p.id && x.stav !== 'hotovo' && x.stav !== 'sablona').length})</div>
    <div class="t ${t === 'poznamky' ? 'active' : ''}" onclick="S.projDetailTab='poznamky';render()">📝 Poznámky (${S.poznamky.filter(z => z.pid === p.id).length})</div>
    <div class="t" onclick="S.adminFilter='${p.id}';goPage('denik')">📓 Stavební deník</div>
  </div>${body}`;
}
/* ---- DOKUMENTY PRO INVESTORA BYDLÍ V ADMIN-ONLY /portaly ----
   NESMÍ být na /projects. Stavby čte celá parta i externí subdodavatelé
   a Firestore vydává vždy CELÝ dokument — takže spolu s názvem stavby
   chodily subovi do telefonu i Drive ID smlouvy a klientské nabídky.
   A protože klíč k mostu má z databáze každý přihlášený (parta ho
   potřebuje, aby jí most vydal fotky), stačilo to ID mostu podstrčit
   a soubor si vyzvednout. Sub by tak viděl, za kolik se prodává jeho
   vlastní práce.

   Je to přesně stejná chyba, jaká se tu už dvakrát opravovala —
   portalToken (S2) a kontakty investora (S4b). Nalezeno 2. 9. 2026 při
   napojování složky Portal_investora. */
function portalMeta(pid) { return (S.portaly && S.portaly[pid]) || {}; }
function portalDokumenty(pid) { return portalMeta(pid).docs || []; }
function portalSlozka(pid) { return portalMeta(pid).folderId || ''; }
async function ulozPortalMeta(pid, data) {
  await db.collection('portaly').doc(pid).set(data, { merge: true });
}
/* Jednorázový převod (2. 9. 2026), stejným postupem jako prevedTajnosti:
   nejdřív se zapíše nové místo, teprve po úspěchu se maže staré pole —
   při výpadku sítě se nic neztratí a příští přihlášení převod dokončí. */
async function prevedPortalDokumenty() {
  const FVD = firebase.firestore.FieldValue;
  let hotovo = 0;
  for (const pr of (S.projects || [])) {
    const stare = pr.portalDocs;
    if (!stare || !stare.length) continue;
    try {
      const cil = await db.collection('portaly').doc(pr.id).get();
      /* Nepřepisovat, co už je převedené — dva admini najednou ani
         opakovaný běh nesmí nic zahodit. */
      if (!cil.exists || !(cil.data().docs || []).length) {
        await db.collection('portaly').doc(pr.id).set({ docs: stare }, { merge: true });
      }
      await db.collection('projects').doc(pr.id).update({ portalDocs: FVD.delete() });
      hotovo++;
    } catch (e) { console.warn('prevod dokumentu pro investora, stavba ' + pr.id, e); }
  }
  if (hotovo) console.log('dokumenty pro investora presunuty do /portaly: ' + hotovo + ' staveb');
}

/* ---- SLOŽKA PRO INVESTORA NA DISKU ----
   Zadání Marca 2. 9. 2026: „chci, aby se podklady pro investora automaticky
   spárovaly se složkou na Disku." Složka se jmenuje Portal_investora a leží
   v 09_Denik_staveb té zakázky. Co je v ní, vidí investor. Co není, nevidí.

   PROČ VLASTNÍ SLOŽKA A NE PODKLADY: do Podkladů vidí přes aplikaci celá
   parta i subdodavatelé. Kdyby tam ležela smlouva a klientská nabídka,
   viděl by sub, za kolik se prodává jeho vlastní práce. Portal_investora
   je vedle nich a aplikace se na ni ptá JEN u vedení — parta na Disk nemá
   přístup vůbec (nemá účty Google, všechno jim vydává most).

   ÚPRAVA MOSTU NEBYLA POTŘEBA: most vydá kteroukoli složku uvnitř
   09_Denik_staveb, ověřeno 2. 9. 2026 na složce Dochazka. Do mostu, na
   kterém visí fotodokumentace, se tedy vůbec nesahalo. */
function nazevProKlienta(jmeno) {
  return String(jmeno || '').replace(/\.[a-zA-Z0-9]{1,5}$/, '').trim() || 'Dokument';
}
async function napojPortalSlozku(pid) {
  const p = proj(pid); if (!p) return;
  const vstup = await zeptejSe('Napojit složku pro investora',
    'Na Disku otevři u téhle zakázky složku 09_Denik_staveb a v ní Portal_investora '
    + '(když tam není, založ ji). Pak sem zkopíruj odkaz z adresního řádku.', '');
  if (!vstup) return;
  const m = String(vstup).match(/[-\w]{25,}/);
  if (!m) { toast('V odkazu nevidím ID složky'); return; }
  try {
    await ulozPortalMeta(pid, { folderId: m[0] });
    toast('Složka napojena ✓ — synchronizuji');
    synchronizujPortalSlozku(pid);
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function odpojPortalSlozku(pid) {
  if (!await potvrd('Odpojit složku?\n\nSeznam dokumentů zůstane, jak je — jen se přestane řídit Diskem '
    + 'a budeš ho spravovat ručně.', 'Odpojit')) return;
  await ulozPortalMeta(pid, { folderId: '' })
    .then(() => { toast('Složka odpojena'); render(); })
    .catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}
/* Srovná seznam pro investora s tím, co je na Disku. Přibylo → přidá,
   ubylo → smaže i s kopií (rozhodnutí Marca: „když smažu na Disku, zmizí
   i z portálu" — jinak by klientovi visela stará verze smlouvy).

   Nejdřív se srovná SEZNAM (jedno volání mostu, rychlé) a teprve pak se
   kopírují obsahy nových souborů jeden po druhém. Most odpovídá klidně
   dvacet vteřin, takže deset souborů naráz by vypadalo jako zamrznutí. */
async function synchronizujPortalSlozku(pid, tiche) {
  const p = proj(pid);
  if (!p) return;
  const klic = S.tajne && S.tajne.mostKlic;
  if (!klic || !CFG.scriptUrl) { if (!tiche) toast('Most na Disk není nastavený'); return; }
  if (!S.online) { if (!tiche) toast('Jsi offline — zkus to, až bude signál'); return; }
  if (S.portalSync && S.portalSync.bezi) return;      // dvojklik nebo dva renderu za sebou
  S.portalSync = { pid, bezi: true, text: 'čtu složku na Disku…' }; render();
  try {
    /* Most si slozku Portal_investora najde v 09_Denik_staveb sam a kdyz
       jeste neni, zalozi ji (Verze 15 mostu, 2. 9. 2026). Zapamatovane id
       se pouzije, kdyz uz ho mame — usetri to hledani. */
    const ulozene = portalSlozka(pid);
    const j = await driveCallOpakuj(ulozene
      ? { action: 'listPodklady', folderId: ulozene, klic }
      : { action: 'listPodklady', projektId: p.driveFolderId || '', cn: p.cn || '', client: p.client || '',
          rootId: CFG.driveRootFolderId, podslozka: 'Portal_investora', klic });
    if (!j.ok) throw new Error(j.error || 'Disk složku nevydal');
    if (j.prazdne || !j.id) throw new Error('Stavba nemá na Disku složku zakázky — nejdřív ji vyplň v nastavení stavby');
    /* Napojeni je tim hotove — priste uz se nehleda. */
    if (!ulozene) await ulozPortalMeta(pid, { folderId: j.id });
    const naDisku = (j.files || []).slice(0, 40);     // strop, ať se most neupíše k smrti
    const stare = portalDokumenty(pid);
    const naDiskuId = new Set(naDisku.map(f => f.id));
    /* Nový seznam je PŘESNĚ to, co leží na Disku. Ručně přejmenovaný titulek
       se zachová — jinak by se každou synchronizací přepsal zpátky. */
    const novy = naDisku.map(f => {
      const uz = stare.find(d => d.driveId === f.id);
      return { title: (uz && uz.title) || nazevProKlienta(f.name), driveId: f.id, mime: f.mime || '' };
    });
    const ubylo = stare.filter(d => !naDiskuId.has(d.driveId));
    await ulozPortalMeta(pid, { docs: novy });

    const tok = await tokenPortaluAsync(pid);
    if (!tok) {
      S.portalSync = null;
      if (!tiche) toast('Seznam srovnán ✓ — stavba ale nemá portál, investor to zatím neuvidí');
      render(); return;
    }
    /* Co zmizelo z Disku, zmizí i investorovi — i s kopií obsahu vedle. */
    for (const d of ubylo) {
      await db.collection('portals').doc(tok).collection('soubory').doc(d.driveId).delete().catch(() => {});
      await db.collection('portals').doc(tok).collection('docs').doc(d.driveId).delete().catch(() => {});
      /* Staré ručně přidané dokumenty mají náhodné id, ne id z Disku —
         ty se musí dohledat podle driveId, jinak by na portálu zůstaly. */
      const s = await db.collection('portals').doc(tok).collection('docs').where('driveId', '==', d.driveId).get().catch(() => null);
      if (s) for (const x of s.docs) {
        await db.collection('portals').doc(tok).collection('soubory').doc(x.id).delete().catch(() => {});
        await x.ref.delete().catch(() => {});
      }
    }
    /* Zjistit, co se ještě nezkopírovalo. Id dokumentu na portálu = id
       souboru na Disku, takže se to pozná jedním čtením a kopírování se
       při druhém spuštění neopakuje. */
    const chybi = [];
    for (const d of novy) {
      const ex = await db.collection('portals').doc(tok).collection('docs').doc(d.driveId).get().catch(() => null);
      if (!ex || !ex.exists || !ex.data().pripraveno) chybi.push(d);
    }
    let hotovo = 0, velke = 0;
    for (const d of chybi) {
      S.portalSync = { pid, bezi: true, text: 'kopíruji ' + (hotovo + 1) + ' z ' + chybi.length + ' — ' + d.title };
      render();
      await db.collection('portals').doc(tok).collection('docs').doc(d.driveId)
        .set({ title: d.title, driveId: d.driveId }, { merge: true });
      const k = await kopieDokNaPortal(tok, d.driveId, d.driveId);
      if (!k.ok && k.duvod === 'velky') velke++;
      hotovo++;
    }
    S.portalSync = null;
    if (!tiche) toast(velke
      ? 'Srovnáno ✓ — ale ' + velke + ' souborů je moc velkých, ty investor neotevře'
      : 'Srovnáno s Diskem ✓');
  } catch (e) {
    S.portalSync = { pid, bezi: false, chyba: e.message || String(e) };
    if (!tiche) toast('Nepovedlo se — ' + (e.message || e));
  }
  render();
}
function pgProjDocs(p) {
  const docs = portalDokumenty(p.id);
  const slozka = portalSlozka(p.id);
  const napojeno = !!slozka;
  const sync = (S.portalSync && S.portalSync.pid === p.id) ? S.portalSync : null;
  return `<main><div class="card">
    <h3>📁 Dokumenty viditelné investorovi na portálu</h3>

    ${napojeno ? `
      <div class="urow" style="background:var(--ok-soft);border-radius:9px;padding:9px 11px">
        <span>🔗</span>
        <div style="flex:1"><b>Řídí se složkou na Disku</b><br>
          <span class="muted" style="font-size:11.5px">09_Denik_staveb / <b>Portal_investora</b> — co do ní dáš, investor uvidí. Co odtud smažeš, zmizí i jemu.</span></div>
        <a class="btn ghost sm" href="https://drive.google.com/drive/folders/${esc(slozka)}" target="_blank">📂 otevřít</a>
      </div>
      <div class="aprv">
        <button class="btn dark sm" ${sync && sync.bezi ? 'disabled' : ''} onclick="synchronizujPortalSlozku('${p.id}')">
          ${sync && sync.bezi ? '<span class="updspin"></span> ' + esc(sync.text || 'pracuji…') : '⟳ Srovnat s Diskem'}</button>
        <span class="lnk" style="font-size:11.5px;margin-left:auto" onclick="odpojPortalSlozku('${p.id}')">odpojit složku</span>
      </div>
      ${sync && sync.chyba ? `<div class="note" style="border-left:3px solid var(--red)">Nepovedlo se: ${esc(sync.chyba)}</div>` : ''}
    ` : ''}

    ${docs.map((d, i) => `<div class="urow"><span>${d.mime && d.mime.includes('image') ? '🖼' : '📄'}</span><b>${esc(d.title)}</b>
      <span class="muted" style="margin-left:auto">${napojeno ? 'z Disku' : 'Drive'}</span>
      ${napojeno ? '' : `<span class="lnk" style="font-size:11px" onclick="delPortalDoc('${p.id}',${i})">✕ odebrat</span>`}</div>`).join('')
      || `<div class="empty">${napojeno ? 'Ve složce zatím nic není.' : 'Zatím žádné dokumenty na portálu.'}</div>`}

    ${napojeno ? `<div class="note">Odebírá se to tak, že soubor smažeš ve složce na Disku a dáš <b>⟳ Srovnat s Diskem</b>. Přejmenovat dokument pro klienta tady zatím nejde — jméno se bere ze souboru.</div>`
    : `<div class="formsec"><h4>📁 Složka na Disku <span class="muted" style="font-weight:400">— založí se sama</span></h4>
      <div class="note" style="margin-top:0">Ťukni na <b>⟳ Srovnat s Diskem</b> a u zakázky vznikne složka
        <b>09_Denik_staveb / Portal_investora</b>. Co do ní pak dáš, investor uvidí; co odtud smažeš, zmizí i jemu.<br>
        <b>Do Podkladů dokumenty pro klienta nedávej</b> — do těch vidí přes aplikaci celá parta i subdodavatelé, takže by jim smlouva a nabídka byly na očích.</div>
      <div class="aprv"><button class="btn amber sm" ${sync && sync.bezi ? 'disabled' : ''} onclick="synchronizujPortalSlozku('${p.id}')">
        ${sync && sync.bezi ? '<span class="updspin"></span> ' + esc(sync.text || 'pracuji…') : '⟳ Srovnat s Diskem'}</button></div>
      ${sync && sync.chyba ? `<div class="note" style="border-left:3px solid var(--red)">Nepovedlo se: ${esc(sync.chyba)}</div>` : ''}
    </div>
    <div class="formsec"><h4>➕ Nebo přidat jeden dokument ručně</h4>
      <label>Název pro investora</label><input type="text" id="pd-title" placeholder="Smlouva o dílo">
      <label>Drive ID souboru nebo odkaz</label><input type="text" id="pd-id" placeholder="https://drive.google.com/file/d/…">
      <div class="aprv"><button class="btn ghost sm" onclick="addPortalDoc('${p.id}')">💾 Přidat na portál</button></div>
      <div class="note">Soubor zůstává na Drive, portál si drží vlastní kopii — investor na váš Disk nevidí.</div>
    </div>`}
  </div></main>`;
}
async function uploadStavbaDocs(pid, files) {
  const p = proj(pid); if (!p) return;
  for (const f of [...files]) {
    if (f.size > 15 * 1024 * 1024) { toast('Moc velké (max 15 MB): ' + f.name); continue; }
    const data = await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(f); });
    try {
      S.uploading++; render();
      const slozka = await slozkaProUpload(p.cn, pid);
      if (!slozka) { toast('⚠ Stavba nemá na Disku složku — napoj ji v Nastavení stavby, jinak by se soubory rozutekly'); continue; }
      const j = await driveCall({ action: 'upload', folderId: slozka, rootId: CFG.driveRootFolderId, cn: p.cn, client: p.client, date: isoToday(), name: f.name, druh: 'podklad', data: data.split(',')[1], mime: f.type || 'application/octet-stream' });
      const cur = (proj(pid).stavbaDocs) || [];
      await db.collection('projects').doc(pid).update({ stavbaDocs: [...cur, { name: f.name, driveId: j.fileId, mime: f.type || '' }] });
    } catch (e) { console.warn(e); toast('⚠ ' + f.name + ' se nenahrál (Drive most)'); }
    finally { S.uploading--; render(); }
  }
  toast('Podklady nahrány ✓');
}
async function addStavbaDocLink(pid) {
  const title = $('#sd-title').value.trim(); const raw = $('#sd-id').value.trim();
  if (!title || !raw) { toast('Vyplň název i Drive odkaz'); return; }
  const m = raw.match(/[-\w]{25,}/); if (!m) { toast('Nepoznávám Drive ID/odkaz'); return; }
  const p = proj(pid);
  await db.collection('projects').doc(pid).update({ stavbaDocs: [...(p.stavbaDocs || []), { name: title, driveId: m[0], mime: raw.toLowerCase().includes('pdf') ? 'application/pdf' : '' }] });
  $('#sd-title').value = ''; $('#sd-id').value = ''; zapomen('sd-title', 'sd-id');
  toast('Podklad přidán ✓');
}
async function delStavbaDoc(pid, i) {
  const p = proj(pid); const docs = (p.stavbaDocs || []).slice(); docs.splice(i, 1);
  await db.collection('projects').doc(pid).update({ stavbaDocs: docs });
}
/* Strop kopie dokumentu na portal. Jeden zaznam v databazi uvezme 1 MB
   i s hlavickou, takze base64 (o tretinu delsi nez soubor) musi zustat pod
   tim. 650 kB souboru je bezna smlouva i vetsi pudorys. */
const MAX_PORTAL_DOK_KB = 650;
/* Investorovi nestaci ODKAZ na Disk: soubor vydava most a ten chce tajny
   klic, ktery ma jen prihlaseny clovek. Investor prihlaseny neni, takze
   dostal prihlasovaci stranku Googlu — a vedeni o tom nevedelo, protoze
   jemu se soubor otevrel normalne. Kopie se proto uklada primo k portalu,
   uplne stejne jako velke fotky. */
/* Investor si dokument otevre z kopie ulozene u portalu — na Disk se
   nesaha vubec, takze ho Google o nic nezada. */
async function portalDok(id) {
  const d = (S.portalDocs || []).find(x => x.id === id);
  /* Titulek si dohledame sami — driv se predaval v onclick a apostrof
     v nazvu souboru cely klik rozbil (esc() dela z ' entitu, kterou
     prohlizec dekoduje driv, nez to dostane JS). */
  const titulek = (d && d.title) || 'Dokument';
  if (!d || !d.pripraveno) { oznam('Dokument se ještě připravuje. Zkuste to prosím za chvíli.'); return; }
  let url;
  try {
    /* Obsah az ted, jednim dotazem — v seznamu, ktery se poslouchá naživo,
       by se stahoval porad dokola. */
    const sn = await db.collection('portals').doc(S.portalToken).collection('soubory').doc(id).get();
    const data = sn.exists ? sn.data().data : null;
    if (!data) { oznam('Dokument se nepodařilo načíst. Zkuste to prosím znovu.'); return; }
    const bajty = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    url = URL.createObjectURL(new Blob([bajty], { type: d.mime || 'application/octet-stream' }));
  } catch (e) { oznam('Dokument se nepodařilo otevřít.'); return; }
  const jePdf = (d.mime || '').indexOf('pdf') >= 0;
  const jeObrazek = (d.mime || '').indexOf('image/') === 0;
  $('#viewer').innerHTML = `<div class="viewer" onclick="if(event.target===this)closeDoc()"><div class="vwrap">
    <div class="vhead"><b style="flex:1;min-width:120px">${esc(titulek)}</b>
      <a class="btn amber sm" href="${url}" download="${esc(nazevKeStazeni(titulek, d.mime))}">⬇ Uložit</a>
      <button class="btn dark sm" onclick="closeDoc()">✕ Zavřít</button></div>
    <div class="vbody">${jeObrazek ? `<img src="${url}" style="max-width:100%;display:block;margin:0 auto">`
      : jePdf ? `<iframe src="${url}" style="width:100%;height:78vh;border:0"></iframe>`
      : `<div class="note">Tenhle typ souboru se v prohlížeči neukáže — stáhněte si ho tlačítkem ⬇ Uložit nahoře.</div>`}</div>
  </div></div>`;
}
async function kopieDokNaPortal(tok, docId, driveId) {
  const klic = S.tajne && S.tajne.mostKlic;
  if (!tok || !klic || !CFG.scriptUrl || !S.online) return { ok: false, duvod: 'offline' };
  try {
    const j = await driveCallOpakuj({ action: 'getFile', fileId: driveId, klic });
    if (!j.ok || !j.data) return { ok: false, duvod: j.error || 'Disk soubor nevydal' };
    const kb = Math.round(j.data.length * 3 / 4 / 1024);
    if (kb > MAX_PORTAL_DOK_KB) return { ok: false, duvod: 'velky', kb };
    /* Obsah souboru bydli VEDLE seznamu, ne v nem. Seznam dokumentu portal
       poslouchá naživo, takze by investor stahoval megabajty pokazde, kdyz
       portal jen otevre — a to typicky na mobilnich datech. */
    await db.collection('portals').doc(tok).collection('soubory').doc(docId).set({ data: j.data, mime: j.mime || '' });
    await db.collection('portals').doc(tok).collection('docs').doc(docId).set({ mime: j.mime || '', pripraveno: true }, { merge: true });
    return { ok: true, kb };
  } catch (e) { return { ok: false, duvod: e.message || 'nepovedlo se' }; }
}
async function addPortalDoc(pid) {
  const p = proj(pid);
  const title = $('#pd-title').value.trim();
  let raw = $('#pd-id').value.trim();
  const m = raw.match(/[-\w]{25,}/);
  if (!title || !m) { toast('Vyplň název a Drive ID/odkaz'); return; }
  const docs = [...portalDokumenty(pid), { title, driveId: m[0], mime: '' }];
  await ulozPortalMeta(pid, { docs });
  const tok = await tokenPortaluAsync(pid); // token je v admin-only /portaly (S2)
  let hlaska = 'Dokument přidán na portál ✓';
  if (tok) {
    const ref = await db.collection('portals').doc(tok).collection('docs').add({ title, driveId: m[0] });
    const k = await kopieDokNaPortal(tok, ref.id, m[0]);
    if (!k.ok) hlaska = k.duvod === 'velky'
      ? '⚠ Dokument je moc velký (' + k.kb + ' kB) — investor si ho na portálu neotevře. Pošli mu ho radši mailem.'
      : '⚠ Dokument se na portál nepodařilo zkopírovat — investor si ho zatím neotevře. Zkus to znovu.';
  }
  $('#pd-title').value = ''; $('#pd-id').value = ''; zapomen('pd-title', 'pd-id');
  toast(hlaska);
}
async function delPortalDoc(pid, i) {
  const p = proj(pid);
  const docs = portalDokumenty(pid).slice(); const rm = docs.splice(i, 1)[0];
  await ulozPortalMeta(pid, { docs });
  const tok = await tokenPortaluAsync(pid); // token je v admin-only /portaly (S2)
  if (tok && rm) {
    const s = await db.collection('portals').doc(tok).collection('docs').where('driveId', '==', rm.driveId).get();
    for (const d of s.docs) {
      /* obsah lezi vedle v /soubory — bez uklidu by tam zustal jako sirotek */
      await db.collection('portals').doc(tok).collection('soubory').doc(d.id).delete().catch(() => {});
      await d.ref.delete().catch(() => {});
    }
  }
}
/* Smaze cely portal investora — dokument i vsechny podkolekce. Odkaz tim
   okamzite prestane fungovat. Bez ptani: ptaji se volajici. */
async function smazPortalData(pid) {
  const tok = await tokenPortaluAsync(pid); // token je v admin-only /portaly (S2)
  if (tok) {
    /* 'fotky' = velke kopie fotek pro investora, 'actions' = jeho schvaleni
       viceprace. Bez uklidu by v databazi zustali sirotci bez portalu. */
    for (const kol of ['feed', 'vp', 'docs', 'soubory', 'fotky', 'actions']) {
      const sn = await db.collection('portals').doc(tok).collection(kol).get().catch(() => null);
      if (sn) for (const d of sn.docs) await d.ref.delete().catch(() => {});
    }
    await db.collection('portals').doc(tok).delete().catch(() => {});
  }
  await db.collection('portaly').doc(pid).delete().catch(() => {});
  /* Pamet dorovnat HNED: tokenPortalu() cte z S.portaly a posluchac dorazi
     az za chvili — jinak by createPortal videl stary token a novy portal
     odmitl zalozit. */
  if (S.portaly) delete S.portaly[pid];
  return tok;
}
async function zrusPortal(pid) {
  const p = proj(pid); if (!p) return;
  if (!await potvrd('Zrušit portál investora u stavby „' + p.name + '"?\n\n' +
    'Odkaz, který investor má, okamžitě přestane fungovat. Smažou se i zápisy, fotky, vícepráce a dokumenty, které se na portál kopírovaly.\n\n' +
    'V Deníku nic nezmizí — jde jen o kopii pro investora. Portál se dá kdykoli vytvořit znovu, ale bude mít jiný odkaz.', 'Ano, zrušit portál')) return;
  try {
    await smazPortalData(pid);
    toast('Portál zrušen ✓ — odkaz už nefunguje');
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
  render();
}
async function novyPortal(pid) {
  const p = proj(pid); if (!p) return;
  if (!await potvrd('Vydat nový odkaz na portál u stavby „' + p.name + '"?\n\n' +
    'Starý odkaz okamžitě přestane fungovat — kdo ho má, ten se dovnitř už nedostane. Nový odkaz musíš investorovi poslat znovu.\n\n' +
    'Schválené zápisy a fotky se na nový portál nakopírují samy.', 'Ano, vydat nový')) return;
  try {
    await smazPortalData(pid);
    await createPortal(pid);
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
  render();
}
async function createPortal(pid) {
  const p = proj(pid);
  /* Dvojklik / druhy admin: novy token by investorovi zneplatnil uz
     poslany odkaz. Kdyz portal existuje, nic se nezaklada. */
  if (await tokenPortaluAsync(pid)) { toast('Portál už existuje — odkaz je v detailu stavby'); render(); return; }
  const token = uid8() + uid8().slice(0, 10);
  await db.collection('portals').doc(token).set({ pid, client: p.client || '', name: p.name, createdAt: FV() });
  /* Token bydli v admin-only /portaly, NE na projektu (S2) — projekt ctou
     vsechny role vcetne externiho suba a kdo zna token, umi podvrhnout
     schvaleni viceprace investorem. */
  await db.collection('portaly').doc(pid).set({ token });
  /* zrcadli už schválené záznamy — přes mirrorEntry, ať se s nimi zkopírují
     i velké verze fotek do /fotky (dřív tu byla kopie kódu bez fotek) */
  for (const e of entriesOf(pid).filter(x => x.status === 'approved')) {
    await mirrorEntry(e).catch(err => console.warn('zrcadleni pri zalozeni portalu', err));
  }
  for (const d of portalDokumenty(pid)) {
    const ref = await db.collection('portals').doc(token).collection('docs').add({ title: d.title, driveId: d.driveId });
    /* kopie souboru rovnou s sebou — bez ni si ji investor neotevre */
    await kopieDokNaPortal(token, ref.id, d.driveId);
  }
  /* Hlavicka portalu (adresa, typ, plan predani, milniky) — bez tohohle by
     investor do minuty videl jen jmeno stavby a jmeno sebe sama. */
  await syncPortalHeader(p, token).catch(() => {});
  toast('Portál vytvořen ✓ — odkaz najdeš v detailu stavby');
}
function gpsFromHere(pid) {
  if (!navigator.geolocation) { toast('Zařízení nedává polohu'); return; }
  navigator.geolocation.getCurrentPosition(async pos => {
    const lat = +pos.coords.latitude.toFixed(7), lng = +pos.coords.longitude.toFixed(7);
    /* Telefon obcas vrati nesmysl (nula uprostred oceanu, poloha z jine site).
       Radeji nic nez spendlik, proti kteremu se pak nikdo neprihlasi. */
    if (!gpsVCesku(lat, lng)) { toast('Poloha vyšla mimo Česko — zkus to venku nebo zadej souřadnice ručně'); return; }
    /* Popisek se ZAHAZUJE: „Nastaveno podle: Novodvorska 413/135" platilo
       pro nalezenou adresu, ne pro misto, kde zrovna stojim. */
    await db.collection('projects').doc(pid).update({ gps: { lat, lng, tol: CFG.gpsTolerance || 100, label: '' } });
    toast('GPS nastavena podle aktuální polohy ✓');
  }, () => toast('Polohu se nepodařilo zjistit'), { enableHighAccuracy: true, timeout: 10000 });
}
// Prubeh stavby ma JEDEN zdroj pravdy: harmonogram (milniky). Rucni pole je pryc —
// dva zdroje se prepisovaly navzajem a portal pak ukazoval nesmysly („0 % · Dokončeno").
// Milnik: { t: text, p: postup 0–100, s: 'next'|'now'|'done' (odvozene, drzime kvuli
// starym datum a portalum), volitelne dur: odhad doby („2–3 týdny"). Stary milnik bez
// „p" se bere: hotovy = 100 %, jinak 0 %.
function milePct(m) {
  const v = typeof m.p === 'number' ? m.p : (m.s === 'done' ? 100 : 0);
  return Math.min(100, Math.max(0, Math.round(v)));
}
// Prubeh = prumer postupu vsech milniku, cela procenta. Faze = prvni rozdelany
// milnik (0<p<100), jinak prvni nedokonceny; vse hotovo → „Dokončeno".
// Bez milniku prubeh NEZNAME → progress: null (zobrazuje se „—", ne 0 %).
/* Pořadí etap: podle data zahájení (pak ukončení); etapy bez termínu až za
   nimi v pořadí, jak byly zapsané. Řazení je stabilní a vrací NOVÉ pole se
   stejnými objekty, takže původní index zůstává dohledatelný přes indexOf.
   Dřív se etapy ukazovaly v pořadí zapsání — kdo přidal etapu dodatečně
   (Martinec, 13. 10. 2026), měl ji v záložce stavby na konci bez ohledu
   na datum, zatímco harmonogram ji kreslil správně. */
function etapySerazene(ms) {
  const vse = (ms || []).map((m, i) => ({ m, i }));
  const klic = x => etapaNaplanovana(x.m) ? [0, x.m.od, x.m.do || '', x.i] : [1, '', '', x.i];
  return vse.sort((a, b) => { const ka = klic(a), kb = klic(b); for (let k = 0; k < 4; k++) { if (ka[k] < kb[k]) return -1; if (ka[k] > kb[k]) return 1; } return 0; }).map(x => x.m);
}
function msRecalc(ms, p) {
  ms = etapySerazene(ms);   // fáze = první nedokončená etapa PODLE DATA, ne podle pořadí zapsání
  if (!ms || !ms.length) return { progress: null, phase: (p && p.phase) || '' };
  const progress = Math.round(ms.reduce((a, m) => a + milePct(m), 0) / ms.length);
  const run = ms.find(m => { const v = milePct(m); return v > 0 && v < 100; });
  const open = ms.find(m => milePct(m) < 100);
  return { progress, phase: run ? run.t : (open ? open.t : 'Dokončeno') };
}
// Prubeh pro zobrazeni — pocita se zivy z milniku, aby stary rucne zapsany
// progress v databazi nemohl lhat. null = harmonogram nezadan.
function projProgress(p) { return msRecalc((p && p.milestones) || [], p || {}).progress; }
/* Faze se odvozuje ZIVE z harmonogramu, stejne jako prubeh. Ulozene pole
   phase je jen posledni znamy stav — kdyz se milnik zmenil jinde (nebo
   zustalo z doby rucniho zadavani), ukazovalo to nesmysl typu
   "0 % · Dokonceno". Bez harmonogramu plati rucne zadana faze. */
function projPhase(p) {
  const ms = (p && p.milestones) || [];
  return ms.length ? msRecalc(ms, p || {}).phase : ((p && p.phase) || '');
}
// Spolecny zapis: milniky vzdy, progress/phase jen kdyz se opravdu zmenily
// (zadne zbytecne zapisy, zadne prekreslovaci smycky).
async function ulozMilniky(pid, ms) {
  ms = etapySerazene(ms);   // ukládá se už seřazené podle data — záložka stavby, harmonogram i portál pak sedí
  const p = proj(pid); const r = msRecalc(ms, p);
  const upd = { milestones: ms };
  if (r.progress !== (typeof p.progress === 'number' ? p.progress : null)) upd.progress = r.progress;
  if (r.phase !== (p.phase || '')) upd.phase = r.phase;
  await db.collection('projects').doc(pid).update(upd);
  /* Portal investora dorovnat HNED. Casovac to jinak stihne az za minutu
     a jen dokud ma vedeni appku otevrenou — kdo posune milnik a zavre ji,
     nechal by investora koukat na stare procento klidne do dalsiho dne. */
  syncPortalHeader({ ...p, milestones: ms, progress: r.progress, phase: r.phase }).catch(() => {});
}
// Nastavi postup milniku (tlacitka 0/25/75/… i odskrtnuti kolecka = 100 %).
async function setMilePct(pid, i, pct) {
  const p = proj(pid); const ms = (p.milestones || []).map(m => ({ ...m }));
  if (!ms[i]) return;
  ms[i].p = Math.min(100, Math.max(0, Math.round(pct) || 0));
  ms[i].s = ms[i].p === 100 ? 'done' : ms[i].p > 0 ? 'now' : 'next';
  await ulozMilniky(pid, ms);
}
async function addMile(pid) {
  const t = $('#mile-t').value.trim(); if (!t) return;
  const p = proj(pid); const ms = [...(p.milestones || []), { t, s: 'next', p: 0 }];
  $('#mile-t').value = ''; zapomen('mile-t');
  await ulozMilniky(pid, ms);
}
async function delMile(pid, i) {
  const p = proj(pid); const ms = (p.milestones || []).slice();
  if (!ms[i]) return;
  /* Doted stacilo jedno tuknuti na krizek — a zmena se hned propsala
     investorovi na portal. Vratit to nejde. */
  if (!await potvrd('Smazat etapu „' + (ms[i].t || '') + '"?\n\n' +
    'Zmizí i investorovi na portálu a přepočítá se průběh stavby. Vrátit to nejde — jen napsat etapu znovu.', 'Ano, smazat')) return;
  ms.splice(i, 1);
  await ulozMilniky(pid, ms);
}
/* Preklep v nazvu sel opravit jen tak, ze se milnik smazal a napsal znovu
   — a tim se ztratil i jeho postup. Ted staci klepnout na text. */


/* ================= HARMONOGRAM =================
   Milnik dostal termin (od, do) a lidi (kdo) — a tim se z nej stala ETAPA,
   kterou jde nakreslit na casovou osu. Data jsou jedna, pohledy dva:

   · PODLE STAVEB — radek je stavba, pruhy jsou jeji etapy.
     Odpovida klientovi na "kdy to bude hotove".
   · PODLE LIDI — radek je clovek, pruhy jsou etapy, na kterych ma byt.
     Odpovida na "kam v pondeli koho poslu" a hlavne ZAKRICI, kdyz je nekdo
     naplanovany na dve stavby naraz. To je duvod, proc to vzniklo.

   Rozhodnuti Marca 30. 8.: planuje se na JEDNOTLIVE LIDI, ne na party.
   Jedna etapa proto nese pole lidi — omitky u Saska = Ruslan + dva jeho.
   Sablony etap zatim nedelame, zacina se rucnim naklikanim.

   Milniky bez terminu se chovaji presne jako driv a v harmonogramu se
   nekresli — stara data nikde nespadnou a nic se nemusi doplnovat naraz. */

/* ---- prace s datem ---- */
/* 'RRRR-MM-DD' se parsuje jako UTC pulnoc, takze rozdil je vzdy presny
   nasobek dne — letni cas do toho nemluvi. */
function denCislo(iso) { return Math.round(new Date(iso + 'T00:00:00Z').getTime() / 86400000); }
function pocetDnu(od, doo) { return denCislo(doo) - denCislo(od) + 1; }
/* Pondeli daneho tydne. */
function pondeli(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  const posun = (d.getUTCDay() + 6) % 7;          /* pondeli = 0 */
  return shiftISO(iso, -posun);
}

/* ---- etapa ---- */
function etapaNaplanovana(m) { return !!(m && m.od && m.do && m.od <= m.do); }
function etapaLide(m) { return Array.isArray(m && m.kdo) ? m.kdo : []; }
/* Stav etapy pro barvu pruhu. Skluz se pozna sam: termin je pryc a neni
   sto procent — nikdo to nemusi hlasit. */
function etapaStav(m) {
  const pct = milePct(m);
  if (pct === 100) return 'done';
  if (m.do && m.do < isoToday()) return 'late';
  if (pct > 0 || (m.od && m.od <= isoToday())) return 'now';
  return 'next';
}
/* Vsechny naplanovane etapy napric stavbami, kazda vi, odkud je. */
function vsechnyEtapy() {
  const out = [];
  S.projects.forEach(p => (p.milestones || []).forEach((m, i) => {
    if (etapaNaplanovana(m)) out.push({ ...m, i, pid: p.id, projekt: p.name || '', cn: p.cn || '' });
  }));
  return out.sort((a, b) => a.od < b.od ? -1 : a.od > b.od ? 1 : 0);
}
/* Etapy po terminu, ktere nejsou hotove — pro dlazdici na nastence. */
function etapyVeSkluzu() {
  return vsechnyEtapy().filter(e => etapaStav(e) === 'late');
}

/* ---- okno časové osy ----
   Osa je PO DNECH a je sirsi nez obrazovka — jezdi se po ni do stran.
   Tydenni mrizka natlacena na sirku okna byla necitelna: tridenni etapa
   merila deset pixelu a nazev se do ni nevesel.
   Okno: 16 tydnu (dva zpet, ctrnact dopredu), sipky posouvaji po ctyrech. */
const HARMO_DNU = 112;
const HARMO_DEN = 34;          /* sirka jednoho dne v px */
const HARMO_LAB = 186;         /* sirka sloupce se jmenem */
function harmoZacatek() { return pondeli(shiftISO(isoToday(), -14 + 7 * (S.harmoPosun || 0))); }
function harmoKonec() { return shiftISO(harmoZacatek(), HARMO_DNU - 1); }
function harmoSirka() { return HARMO_DNU * HARMO_DEN; }
/* Umisteni pruhu v pixelech; null = etapa je uplne mimo okno. */
function harmoPruh(od, doo) {
  const z = denCislo(harmoZacatek()), k = z + HARMO_DNU;
  const a = Math.max(denCislo(od), z), b = Math.min(denCislo(doo) + 1, k);
  if (b <= a) return null;
  return { left: (a - z) * HARMO_DEN, width: (b - a) * HARMO_DEN };
}
function harmoDny() {
  const out = [];
  for (let i = 0; i < HARMO_DNU; i++) {
    const iso = shiftISO(harmoZacatek(), i);
    const dow = new Date(iso + 'T00:00:00Z').getUTCDay();
    out.push({ iso, den: Number(iso.slice(8)), dow: DAYS2[dow], vikend: dow === 0 || dow === 6 });
  }
  return out;
}
/* Pruh s nazvy mesicu nad dny — bez nej clovek pri jizde do strany ztrati
   pojem, ve kterem je mesici. */
function harmoMesice() {
  const useky = [];
  harmoDny().forEach((d, i) => {
    const klic = d.iso.slice(0, 7);
    const posl = useky[useky.length - 1];
    if (posl && posl.klic === klic) posl.dnu++;
    else useky.push({ klic, dnu: 1, od: i });
  });
  return useky.map(u => ({ popis: mesicNazev(u.klic), left: u.od * HARMO_DEN, width: u.dnu * HARMO_DEN }));
}
function harmoDnesLeft() {
  const p = harmoPruh(isoToday(), isoToday());
  return p ? p.left : null;
}
/* Prekresleni (render) zahodi DOM a s nim i to, kam byl clovek odjety.
   Pozice se proto pamatuje a po prekresleni vraci. Kdyz jeste nikam
   nejel, osa se sama nastavi na dnesek. */
/* Hlavicka tabulky se lepi POD lepici lastu se jmenem obrazovky. Ta ma ale
   promenlivou vysku (na uzke obrazovce se zalomi do dvou az tri radku),
   takze pevne cislo v CSS by sedelo jen na jedne sirce okna. Zmerime ji
   po kazdem prekresleni a predame do CSS jako promennou. */
/* Hlida, jestli je lista prave prilepena nahore. Na telefonu si v tu chvili
   musi pripocist bezpecnou zonu, jinak jeji obsah leze pod stavovy radek
   iPhonu. CSS to samo nepozna, sticky zadny stav nenabizi. */
function hlidejPrilepeni() {
  const st = document.querySelector('.strip');
  const tb = document.querySelector('.topbar');
  if (!st) return;
  const mobil = window.matchMedia('(max-width:700px)').matches;
  const mez = mobil ? (tb ? tb.offsetHeight : 0) : 0;
  st.classList.toggle('prilepeno', mobil && window.scrollY >= mez - 1);
}
if (typeof window !== 'undefined') {
  window.addEventListener('scroll', hlidejPrilepeni, { passive: true });
  window.addEventListener('resize', hlidejPrilepeni);
}
function srovnejLepeni() {
  const st = document.querySelector('.strip');
  const tb = document.querySelector('.topbar');
  const mobil = window.matchMedia('(max-width:700px)').matches;
  const vrch = (mobil ? 0 : (tb ? tb.offsetHeight : 53)) + (st ? st.offsetHeight : 0);
  document.documentElement.style.setProperty('--lepeni', vrch + 'px');
}
function harmoScrollObnov() {
  const el = document.getElementById('harmo-scroll'); if (!el) return;
  if (S.harmoScroll == null) {
    const d = harmoDnesLeft();
    el.scrollLeft = d == null ? 0 : Math.max(0, d - 3 * HARMO_DEN);
  } else el.scrollLeft = S.harmoScroll;
}

/* ---- kolize: jeden clovek na dvou stavbach naraz ----
   Poctive se to musi pocitat pres VSECHNY etapy, ne jen pres ty v okne —
   jinak by kolize zmizela, jakmile uzivatel posune osu.
   Prekryv v ramci JEDNE stavby se nehlasi: tam lidi bezne delaji dve veci
   naraz (dodelava omitky a uz zacina malovat) a hlaska by jen otravovala. */
function kolizeCloveka(udi) {
  const moje = vsechnyEtapy().filter(e => etapaLide(e).indexOf(udi) >= 0);
  const kolidujici = new Set();
  for (let a = 0; a < moje.length; a++) {
    for (let b = a + 1; b < moje.length; b++) {
      if (moje[a].pid === moje[b].pid) continue;
      if (moje[a].od <= moje[b].do && moje[b].od <= moje[a].do) {
        kolidujici.add(moje[a].pid + '|' + moje[a].i);
        kolidujici.add(moje[b].pid + '|' + moje[b].i);
      }
    }
  }
  return kolidujici;
}

/* ---- okénko etapy: PLNÉ NASTAVENÍ přímo z harmonogramu ----
   Doted tuknuti na cihlicku odskocilo do detailu stavby a clovek musel
   hledat, ktery milnik to vlastne byl. Harmonogram byl jen obrazek.
   Ted se otevre tohle okenko a da se v nem etapa cela nastavit: nazev,
   termin, postup i lide — jednim zapisem, bez odskakovani.
   i === -1 znamena NOVOU etapu (prida se na konec seznamu stavby). */
function etapaPanel(pid, i) {
  const p = proj(pid); if (!p) return;
  const nova = i < 0;
  const m = nova ? { t: '', p: 0 } : ((p.milestones || [])[i] || null);
  if (!m) return;
  const vybrani = etapaLide(m);
  /* Nabizi se parta, subdodavatele i vedeni — vedeni na stavbe taky dela
     (David Falát je vedeni a chybel tu; Marco 3. 11. 2026). Investori ne.
     Neaktivni clovek se nabidne jen tehdy, kdyz uz na etape je, at ho
     z ni jde odebrat. */
  const lide = S.users.filter(u => {
    const ty = u.typ || {};
    if (!ty.teren && !ty.sub && !ty.kanc) return false;
    return u.active !== false || vybrani.indexOf(u.id) >= 0;
  }).sort((a, b) => fullName(a).localeCompare(fullName(b), 'cs'));
  const pct = nova ? 0 : milePct(m);
  /* Novou etapu zaciname tam, kde predchozi skoncila — navazuje to na sebe
     a je to devet z deseti pripadu. */
  const posl = (p.milestones || []).filter(etapaNaplanovana).sort((a, b) => a.do < b.do ? -1 : 1).slice(-1)[0];
  const odVych = m.od || (posl ? shiftISO(posl.do, 1) : isoToday());
  const doVych = m.do || shiftISO(odVych, 4);

  modal(`<h3>${nova ? '➕ Nová etapa' : '📅 Etapa'} — ${esc(p.name || '')}</h3>
    <input type="hidden" id="et-puvodni" value="${esc(nova ? '' : (m.t || ''))}">
    <label>Název etapy *</label>
    <input type="text" id="et-t" value="${esc(m.t || '')}" placeholder="Omítky a štuky" maxlength="80">
    <div class="frow">
      <div><label>Od</label><input type="date" id="et-od" value="${esc(odVych)}"></div>
      <div><label>Do</label><input type="date" id="et-do" value="${esc(doVych)}"></div>
    </div>
    <label>Hotovo</label>
    <div class="pctrow">
      <input type="range" id="et-pct" class="pctslider" min="0" max="100" step="1" value="${pct}"
             oninput="etapaPct(this.value)">
      <b id="et-pctcis" class="pctcislo">${pct} %</b>
    </div>
    <label>Co etapa obnáší <span class="muted" style="text-transform:none;font-weight:400">— každý řádek je jedna odrážka</span></label>
    <textarea id="et-popis" placeholder="stržení obkladů v koupelně&#10;odvoz suti do kontejneru&#10;zakrytí oken fólií" style="min-height:76px">${esc(m.popis || '')}</textarea>
    <label>Kdo na tom bude <span class="muted" id="et-pocet" style="text-transform:none;font-weight:400">— vybráno ${vybrani.length}</span></label>
    <input type="text" id="et-hledat" placeholder="🔍 Hledat člověka nebo firmu…" autocomplete="off"
           oninput="etapaHledejLidi(this.value)" style="margin-bottom:8px">
    <div class="chipselect" id="et-lide">
      ${lide.map(u => `<button type="button" class="${vybrani.indexOf(u.id) >= 0 ? 'active' : ''}"
        onclick="this.classList.toggle('active');etapaPocetLidi()" data-id="${u.id}">${esc(fullName(u))}</button>`).join('')
        || '<span class="muted">Žádní lidé v partě ani subdodavatelé.</span>'}
    </div>
    <div class="note">Vyber i víc lidí — omítky bývají celá parta. Kdo je vybraný, uvidí etapu
      ve svém řádku a aplikace hlídá, ať není ve stejný termín na dvou stavbách.
      Název i postup vidí investor na portálu.</div>
    <div class="aprv">
      <button class="btn amber" onclick="etapaUloz('${pid}',${i})">💾 Uložit</button>
      ${!nova && etapaNaplanovana(m) ? `<button class="btn ghost" onclick="zrusMileTermin('${pid}',${i})">✕ Zrušit termín</button>` : ''}
      ${!nova ? `<button class="btn ghost" onclick="etapaSmaz('${pid}',${i})">🗑 Smazat etapu</button>` : ''}
      <button class="btn ghost" onclick="closeModal()">Zavřít</button>
      <span class="sp" style="margin-left:auto"></span>
      <button class="btn dark sm" onclick="closeModal();otevriEtapu('${pid}')">🏗 Otevřít stavbu</button>
    </div>`);
  etapaPct(pct);            /* obarvi vyplnenou cast posuvniku hned po otevreni */
}
/* Postup drzi primo posuvnik — az Ulozit ho zapise spolu se zbytkem,
   aby se do databaze slo jednou, ne trikrat. Tahle funkce jen prekresluje
   cislo vedle nej, at clovek pri tahani vidi, kde je. */
/* Hledani v seznamu lidi. Filtruje se primo v DOM, ne prekreslenim —
   prekresleni by zahodilo uz naklikany vyber. Kdo je vybrany, zustava
   videt i kdyz hledanemu textu neodpovida, at clovek neztrati prehled. */
function etapaHledejLidi(q) {
  const h = bezDiakritiky(q);
  document.querySelectorAll('#et-lide button').forEach(b => {
    const sedi = !h || bezDiakritiky(b.textContent).indexOf(h) >= 0;
    b.style.display = (sedi || b.classList.contains('active')) ? '' : 'none';
  });
}
function etapaPocetLidi() {
  const n = document.querySelectorAll('#et-lide button.active').length;
  const el = $('#et-pocet'); if (el) el.textContent = '— vybráno ' + n;
}
function etapaPct(v) {
  const c = $('#et-pctcis'); if (c) c.textContent = Math.round(v) + ' %';
  const sl = $('#et-pct'); if (sl) sl.style.setProperty('--f', Math.round(v) + '%');
}
async function etapaUloz(pid, i) {
  const t = (($('#et-t') || {}).value || '').trim();
  const od = ($('#et-od') || {}).value || '', doo = ($('#et-do') || {}).value || '';
  const pct = Math.min(100, Math.max(0, parseInt(($('#et-pct') || {}).value, 10) || 0));
  const popis = (($('#et-popis') || {}).value || '').trim();
  const kdo = [...document.querySelectorAll('#et-lide button.active')].map(b => b.dataset.id);
  if (!t) { toast('Napiš název etapy.'); return; }
  if (!od || !doo) { toast('Vyplň obě data.'); return; }
  if (od > doo) { toast('„Do" nesmí být dřív než „od".'); return; }
  const p = proj(pid); if (!p) return;
  const ms = (p.milestones || []).map(x => ({ ...x }));
  if (i < 0) {
    ms.push({ t, popis, p: pct, s: pct === 100 ? 'done' : pct > 0 ? 'now' : 'next', od, do: doo, kdo });
  } else {
    if (!ms[i]) { closeModal(); toast('Etapa už neexistuje — někdo ji mezitím smazal.'); render(); return; }
    /* Index je z okamziku otevreni okenka. Kdyz mezitim nekdo etapu smazal
       nebo pridal, ukazuje uz jinam — nastaveni by se ulozilo cizi etape.
       Proto se porovnava PUVODNI nazev, ne ten prave prepsany. */
    const puv = ($('#et-puvodni') || {}).value || '';
    if (puv && ms[i].t !== puv) {
      closeModal();
      await oznam('Etapy se mezitím změnily (nejspíš je upravoval někdo další).\n\nNic jsem neuložil — otevři etapu znovu.');
      render(); return;
    }
    ms[i].t = t; ms[i].popis = popis; ms[i].od = od; ms[i].do = doo; ms[i].kdo = kdo;
    ms[i].p = pct; ms[i].s = pct === 100 ? 'done' : pct > 0 ? 'now' : 'next';
  }
  await ulozMilniky(pid, ms).then(() => { closeModal(); toast(i < 0 ? 'Etapa přidána ✓' : 'Uloženo ✓'); })
    .catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}
async function etapaSmaz(pid, i) {
  const p = proj(pid); const ms = (p.milestones || []).map(x => ({ ...x }));
  if (!ms[i]) return;
  if (!await potvrd('Smazat etapu „' + (ms[i].t || '') + '"?\n\n'
    + 'Zmizí i investorovi na portálu a přepočítá se průběh stavby. Vrátit to nejde.', 'Ano, smazat')) return;
  ms.splice(i, 1);
  await ulozMilniky(pid, ms).then(() => { closeModal(); toast('Etapa smazána'); })
    .catch(e => toast('Nesmazalo se — ' + dbErrText(e)));
}

async function zrusMileTermin(pid, i) {
  const p = proj(pid); const ms = (p.milestones || []).map(x => ({ ...x }));
  if (!ms[i]) return;
  if (!await potvrd('Zrušit naplánování etapy „' + (ms[i].t || '') + '"?\n\n'
    + 'Etapa zůstane i s procentem hotovo, jen zmizí z harmonogramu.', 'Ano, zrušit')) return;
  delete ms[i].od; delete ms[i].do; delete ms[i].kdo;
  await ulozMilniky(pid, ms).then(() => { closeModal(); toast('Naplánování zrušeno'); })
    .catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}
/* Radek pod milnikem v detailu projektu — bud termin s lidmi, nebo vyzva. */
function mileTerminRadek(p, m, i) {
  if (!etapaNaplanovana(m)) {
    return `<span class="lnk" style="font-size:11.5px" onclick="etapaPanel('${p.id}',${i})">📅 naplánovat</span>`;
  }
  const jmena = etapaLide(m).map(id => fullName(userById(id) || {})).filter(s => s.trim());
  const skluz = etapaStav(m) === 'late';
  return `<span class="lnk" style="font-size:11.5px${skluz ? ';color:var(--red);font-weight:700' : ''}"
    onclick="etapaPanel('${p.id}',${i})" title="Upravit etapu">📅 ${fmtISO(m.od)} – ${fmtISO(m.do)}${skluz ? ' ⚠ skluz' : ''}</span>
    ${jmena.length ? `<span class="muted" style="font-size:11.5px"> · ${esc(jmena.join(', '))}</span>`
      : '<span class="muted" style="font-size:11.5px"> · nikdo nepřiřazen</span>'}`;
}

/* ---- stránka ---- */
function pgHarmonogram() {
  const t = S.harmoTab || 'stavby';
  const etapy = vsechnyEtapy();
  const skluz = etapyVeSkluzu();
  /* Osa se po prekresleni vraci tam, kde clovek byl (nebo poprve na dnesek). */
  setTimeout(harmoScrollObnov, 0);
  return `
  <div class="strip"><h1>Harmonogram</h1><span class="sp"></span>
    <button class="btn ghost sm" onclick="harmoPosun(-4)">‹ o měsíc zpět</button>
    <button class="btn ghost sm" onclick="harmoNaDnesek()">dnes</button>
    <button class="btn ghost sm" onclick="harmoPosun(4)">o měsíc dál ›</button></div>
  <div class="sectabs">
    <div class="t ${t === 'stavby' ? 'active' : ''}" onclick="S.harmoTab='stavby';render()">🏗 Podle staveb</div>
    <div class="t ${t === 'lide' ? 'active' : ''}" onclick="S.harmoTab='lide';render()">👷 Podle lidí</div>
  </div>
  <main>
    ${skluz.length ? `<div class="inote" style="border-color:var(--red)">
      <b style="color:var(--red)">⚠ ${skluz.length} ${skluz.length === 1 ? 'etapa je' : skluz.length < 5 ? 'etapy jsou' : 'etap je'} ve skluzu.</b>
      ${skluz.map(e => `<div class="urow" style="border:0;padding:4px 0">
        <span>🏗</span><b>${esc(e.projekt)}</b>
        <span class="muted">${esc(e.t || '')} — mělo skončit ${fmtISO(e.do)}, je na ${milePct(e)} %</span>
      </div>`).join('')}</div>` : ''}
    ${!etapy.length && t === 'lide' ? `<div class="card"><div class="empty">📅 Zatím není naplánovaná žádná etapa.
      <br><span class="muted">Přepni na <b>🏗 Podle staveb</b> a u stavby ťukni <b>➕</b>.</span></div></div>`
      : t === 'stavby' ? harmoPodleStaveb() : harmoPodleLidi()}
    <div class="note"><b>Ťukni na etapu</b> a rovnou ji nastavíš — název, termín, hotovo i lidi.
      <b>➕</b> u stavby přidá novou etapu. Osa je po dnech a je širší než obrazovka —
      <b>posouvej ji do stran</b>, tlačítka nahoře skáčou po měsících.
      Etapa bez termínu se nekreslí. Barva pruhu se počítá sama: <b>zelená</b> hotovo, <b>oranžová</b> probíhá,
      <b>šedá</b> čeká, <b>červená</b> mělo skončit a hotové to není.</div>
  </main>`;
}
function harmoPosun(k) { S.harmoPosun = (S.harmoPosun || 0) + k; S.harmoScroll = null; render(); }
function harmoNaDnesek() { S.harmoPosun = 0; S.harmoScroll = null; render(); }

/* Souběžné etapy se nesmi kreslit pres sebe — u kompletni rekonstrukce
   bezi elektro a voda soucasne a jeden pruh by druhy schoval. Kazda etapa
   proto dostane patro: prvni volne, ve kterem se s nicim neprekryva.
   Radek pak vyroste podle poctu pater. */
function harmoPatra(etapy) {
  const konce = [];
  return etapy.slice().sort((a, b) => a.od < b.od ? -1 : a.od > b.od ? 1 : 0).map(e => {
    let i = konce.findIndex(k => k < e.od);
    if (i < 0) { konce.push(e.do); i = konce.length - 1; } else konce[i] = e.do;
    return { ...e, patro: i };
  });
}
function harmoPocetPater(etapy) {
  return Math.max(1, ...harmoPatra(etapy).map(e => e.patro + 1));
}
const HARMO_PATRO = 28;   /* vyska jednoho patra v pixelech */

function harmoPruhHtml(e, tridaNavic, popis, jenCteni) {
  const g = harmoPruh(e.od, e.do); if (!g) return '';
  const stav = etapaStav(e);
  const pct = milePct(e);
  const tr = { done: 'hb-done', now: 'hb-now', next: 'hb-next', late: 'hb-late' }[stav];
  /* Uzky pruh popisek stejne neuveze a orezane slovo mate vic, nez pomuze. */
  const text = g.width < 54 ? '' : esc(popis);
  /* Nativni title je pomaly, oreze text a neumi odrazky. Misto nej vlastni
     bublina (viz etapaBublina) — vyskoci hned a unese cely popis.
     aria-label zustava kvuli ctecce obrazovky. */
  return `<div class="hbar ${tr} ${tridaNavic || ''}"
      style="left:${g.left}px;width:${g.width}px;top:${5 + (e.patro || 0) * HARMO_PATRO}px;height:${HARMO_PATRO - 5}px"
      aria-label="${esc(e.t || '')} ${fmtISO(e.od)} – ${fmtISO(e.do)}, hotovo ${pct} %"
      data-pid="${e.pid}" data-i="${e.i}"
      onmouseenter="etapaBublina(this)" onmouseleave="etapaBublinaPryc()"
      onclick="etapaBublinaPryc();${jenCteni ? 'etapaInfo' : 'etapaPanel'}('${e.pid}',${e.i})">
      ${pct > 0 && pct < 100 ? `<div class="hfill" style="width:${pct}%"></div>` : ''}
      <span>${text}</span></div>`;
}

/* ---- bublina u cihlicky ----
   Ukaze se po najeti mysi a nese cely popis etapy v odrazkach, jmena lidi
   a upozorneni na skluz. Zije mimo #root, takze ji prekresleni nezahodi
   uprostred — jen se pri kazdem render() schova. */
function etapaBublinaEl() {
  let el = document.getElementById('etbub');
  if (!el) { el = document.createElement('div'); el.id = 'etbub'; el.className = 'etbub'; document.body.appendChild(el); }
  return el;
}
function etapaBublinaPryc() {
  const el = document.getElementById('etbub');
  if (el) el.style.display = 'none';
}
/* Obsah bubliny i okna s etapou — jedna predloha pro vedeni (bublina u mysi)
   a partu/suby (okno po tuknuti, jen ke cteni). */
function etapaPopisHtml(p, m, jenCteni) {
  const pct = milePct(m);
  const stav = etapaStav(m);
  const jmena = etapaLide(m).map(id => fullName(userById(id) || {}).trim()).filter(Boolean);
  const body = String(m.popis || '').split(/\n+/).map(x => x.trim()).filter(Boolean);
  const barva = { done: 'var(--ok)', now: 'var(--amber-d)', next: 'var(--ink2)', late: 'var(--red)' }[stav];
  return `
    <div class="etbub-h" style="border-left-color:${barva}">
      <small>${esc(p.name || '')}</small>
      <b>${esc(m.t || '')}</b>
      <span>${fmtISO(m.od)} – ${fmtISO(m.do)} · hotovo ${pct} %</span>
    </div>
    ${stav === 'late' ? `<div class="etbub-skluz">⚠ Mělo skončit ${fmtISO(m.do)} a hotové to není</div>` : ''}
    ${body.length ? `<ul class="etbub-body">${body.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`
      : `<div class="etbub-nic">${jenCteni ? 'Bez popisu.' : 'Bez popisu — ťukni a doplň, co etapa obnáší.'}</div>`}
    ${jmena.length ? `<div class="etbub-lide">👷 ${esc(jmena.join(', '))}</div>`
      : '<div class="etbub-lide" style="color:var(--wait)">👷 nikdo nepřiřazen</div>'}`;
}
/* Okno s etapou pro partu a suby — jen ke cteni, nastavovat etapy smi vedeni. */
function etapaInfo(pid, i) {
  const p = proj(pid); const m = ((p || {}).milestones || [])[i];
  if (!m) return;
  modal(`<div class="etinfo">${etapaPopisHtml(p, m, true)}</div>
    <div class="aprv"><button class="btn ghost" onclick="closeModal()">Zavřít</button></div>`);
}
function etapaBublina(prvek) {
  const pid = prvek.dataset.pid, i = Number(prvek.dataset.i);
  const p = proj(pid); const m = ((p || {}).milestones || [])[i];
  if (!m) return;
  const el = etapaBublinaEl();
  el.innerHTML = etapaPopisHtml(p, m, false);
  el.style.display = 'block';
  /* Umistit nad cihlicku; kdyz se nahoru nevejde, dat ji pod ni. Vodorovne
     se drzi v okne, at neutece za okraj u etap na kraji osy. */
  const r = prvek.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  let left = r.left + r.width / 2 - b.width / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - b.width - 8));
  const nahoru = r.top - b.height - 10;
  el.style.left = Math.round(left) + 'px';
  el.style.top = Math.round(nahoru > 8 ? nahoru : r.bottom + 10) + 'px';
}
/* Harmonogram stavby (milniky s terminy) bydli na zalozce Zakladni informace. */
function otevriEtapu(pid) { S.projDetailId = pid; S.projDetailTab = 'info'; S.view = 'projdetail'; render(); }

/* Hlavicka: mesice, pod nimi jednotlive dny. Spolecna pro oba pohledy. */
function harmoHlavicka(popisSloupce) {
  const dnes = harmoDnesLeft();
  const dnesIso = isoToday();
  return `<div class="hrow hhdr">
    <div class="hlab hlab-hdr">${esc(popisSloupce)}</div>
    <div class="htrack hhead" style="width:${harmoSirka()}px">
      <div class="hmesice">${harmoMesice().map(m =>
        `<div class="hmesic" style="left:${m.left}px;width:${m.width}px">${esc(m.popis)}</div>`).join('')}</div>
      <div class="hdny">${harmoDny().map(d =>
        `<div class="hden ${d.vikend ? 'vik' : ''} ${d.iso === dnesIso ? 'dnesden' : ''}"><i>${d.dow}</i><b>${d.den}</b></div>`).join('')}</div>
      ${dnes != null ? `<div class="hdnes hlabeled" style="left:${dnes}px"></div>` : ''}
    </div>
  </div>`;
}
/* Jeden radek osy — spolecny pro oba pohledy, at se chovaji stejne. */
function harmoRadek(popisekHtml, etapy, tridaEtapy, jenCteni) {
  const dnes = harmoDnesLeft();
  const pater = harmoPocetPater(etapy);
  return `<div class="hrow">
    <div class="hlab">${popisekHtml}</div>
    <div class="htrack" style="width:${harmoSirka()}px;height:${10 + pater * HARMO_PATRO}px">
      ${harmoPatra(etapy).map(e => harmoPruhHtml(e, tridaEtapy ? tridaEtapy(e) : '', e.__popis, jenCteni)).join('')}
      ${dnes != null ? `<div class="hdnes" style="left:${dnes}px"></div>` : ''}
    </div>
  </div>`;
}
function harmoObal(hlavicka, radky, legenda) {
  return `<div class="chartcard">
    <div class="hscroll" id="harmo-scroll" onscroll="S.harmoScroll=this.scrollLeft">
      <div class="hgantt" style="width:${HARMO_LAB + harmoSirka()}px">${hlavicka}${radky}</div>
    </div>
    <div class="hlegend">${legenda}</div>
  </div>`;
}

function harmoPodleStaveb() {
  /* Ukazuji se i stavby BEZ naplanovanych etap — jinak by se v harmonogramu
     nedalo zacit planovat u stavby, ktera jeste zadnou etapu nema, a clovek
     by musel odskocit do detailu projektu. Prazdny radek je vyzva. */
  const stavby = S.projects.filter(p => p.active || (p.milestones || []).some(etapaNaplanovana));
  const radky = stavby.map(p => {
    const etapy = (p.milestones || []).map((m, i) => ({ ...m, i, pid: p.id, projekt: p.name || '' }))
      .filter(etapaNaplanovana)
      .map(e => ({ ...e, __popis: e.t + (milePct(e) === 100 ? ' ✓' : milePct(e) ? ' ' + milePct(e) + ' %' : '') }));
    const lab = `<div style="display:flex;align-items:flex-start;gap:6px">
        <div style="flex:1;min-width:0">
          <b class="lnk" style="color:inherit" onclick="otevriEtapu('${p.id}')">${esc(p.name || '')}</b>
          <small>${esc(p.cn || '')}${projProgress(p) != null ? ' · ' + projProgress(p) + ' %' : ''}</small>
        </div>
        <button class="btn ghost sm" style="padding:3px 8px;flex:none" title="Přidat etapu k této stavbě"
          onclick="etapaPanel('${p.id}',-1)">➕</button>
      </div>`;
    return harmoRadek(lab, etapy);
  }).join('');
  return harmoObal(harmoHlavicka('Stavba'), radky,
    `<span><i class="hb-done"></i>hotovo</span>
     <span><i class="hb-now"></i>probíhá</span>
     <span><i class="hb-next"></i>čeká</span>
     <span><i class="hb-late"></i>skluz — mělo skončit a hotové to není</span>`);
}

function harmoPodleLidi() {
  const etapy = vsechnyEtapy();
  /* Radky jen pro lidi, kteri nekde opravdu jsou — seznam vsech zamestnancu
     by byl nepouzitelne dlouhy. Na konci radek pro etapy, na kterych zatim
     nikdo neni: to je taky informace. */
  const idcka = [];
  etapy.forEach(e => etapaLide(e).forEach(id => { if (idcka.indexOf(id) < 0) idcka.push(id); }));
  const lide = idcka.map(id => userById(id)).filter(Boolean)
    .sort((a, b) => fullName(a).localeCompare(fullName(b), 'cs'));
  const popis = e => e.projekt + ' — ' + e.t;
  let radky = lide.map(u => {
    const kol = kolizeCloveka(u.id);
    const moje = etapy.filter(e => etapaLide(e).indexOf(u.id) >= 0).map(e => ({ ...e, __popis: popis(e) }));
    const lab = `${jmenoOdkaz(u)}<small${kol.size ? ' style="color:var(--red)"' : ''}>${kol.size ? '⚠ kolize — dvě stavby naráz' : esc(u.role || '')}</small>`;
    return harmoRadek(lab, moje, e => kol.has(e.pid + '|' + e.i) ? 'hb-kolize' : '');
  }).join('');
  const nikdo = etapy.filter(e => !etapaLide(e).length).map(e => ({ ...e, __popis: popis(e) }));
  if (nikdo.length) {
    radky += harmoRadek(`<span style="color:var(--wait)">Nikdo nepřiřazen</span>
      <small>${nikdo.length} ${nikdo.length === 1 ? 'etapa' : nikdo.length < 5 ? 'etapy' : 'etap'}</small>`,
      nikdo, () => 'hb-nikdo');
  }
  return harmoObal(harmoHlavicka('Člověk'), radky,
    `<span><i class="hb-kolize"></i>kolize — jeden člověk na dvou stavbách naráz</span>
     <span><i class="hb-now"></i>probíhá</span>
     <span><i class="hb-next"></i>čeká</span>
     <span class="muted">Ťuknutím na pruh se dostaneš na tu stavbu.</span>`);
}

/* ============ HARMONOGRAM PRO PARTU A SUBY (jen ke cteni) ============
   Etapy uz kazdy prihlaseny cte (jsou soucasti dokumentu stavby), chybela
   jen obrazovka. Dve podoby — seznam (vychozi, na telefonu citelnejsi) a
   osa (stejna kresba jako u vedeni, bez ➕ a bez nastavovani; tuknuti na
   pruh otevre okno s popisem). Volba se pamatuje v telefonu. Parta si u osy
   muze zapnout vsechny aktivni stavby pod sebou; sub vidi jen vybranou. */
function harmoPohled() {
  if (!S.harmoPohled) { try { S.harmoPohled = localStorage.getItem('denik_harmo_pohled') || 'seznam'; } catch (e) { S.harmoPohled = 'seznam'; } }
  return S.harmoPohled === 'osa' ? 'osa' : 'seznam';
}
function harmoPohledNastav(v) { S.harmoPohled = v; try { localStorage.setItem('denik_harmo_pohled', v); } catch (e) { } S.harmoScroll = null; render(); }
function harmoVseNastav(z) { S.harmoVse = !!z; try { localStorage.setItem('denik_harmo_vse', z ? '1' : ''); } catch (e) { } S.harmoScroll = null; render(); }
function harmoVse() {
  if (S.harmoVse == null) { try { S.harmoVse = localStorage.getItem('denik_harmo_vse') === '1'; } catch (e) { S.harmoVse = false; } }
  return !!S.harmoVse;
}
function jsemNaEtape(m) { return !!(S.me && etapaLide(m).indexOf(S.me.id) >= 0); }
function kartaHarmonogram(p, role) {
  if (!p) return '';
  const pohled = harmoPohled();
  const etapy = etapySerazene(p.milestones || []).filter(etapaNaplanovana);
  const vse = role === 'worker' && pohled === 'osa' && harmoVse();
  const hlava = `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
      <h3 style="margin:0">📅 Harmonogram</h3>
      <span class="sp"></span>
      <span class="seg"><button class="${pohled === 'seznam' ? 'active' : ''}" onclick="harmoPohledNastav('seznam')">Seznam</button><button class="${pohled === 'osa' ? 'active' : ''}" onclick="harmoPohledNastav('osa')">Osa</button></span>
    </div>`;
  if (!etapy.length && !vse) return `<div class="card">${hlava}<div class="empty">📅 Stavba zatím nemá naplánované etapy.</div></div>`;
  if (pohled === 'seznam') {
    return `<div class="card">${hlava}
      ${etapy.map(m => { const pc = milePct(m); const st = etapaStav(m); const ja = jsemNaEtape(m);
        const jmena = etapaLide(m).map(id => fullName(userById(id) || {}).trim()).filter(Boolean);
        const body = String(m.popis || '').split(/\n+/).map(x => x.trim()).filter(Boolean);
        return `<div class="mile ${st} ${ja ? 'ja' : ''}">
          <div class="dot">${st === 'done' ? '✓' : st === 'late' ? '!' : st === 'now' ? '●' : ''}</div>
          <div style="flex:1;min-width:0">
            <b>${esc(m.t || '')}</b>${ja ? ' <span class="badge b-ok">ty</span>' : ''}
            <span class="muted" style="font-size:11.5px"> ${fmtISO(m.od)} – ${fmtISO(m.do)} · ${st === 'done' ? 'hotovo' : st === 'late' ? 'mělo skončit, je na ' + pc + ' %' : st === 'now' ? 'probíhá, ' + pc + ' %' : 'čeká'}</span>
            ${jmena.length ? `<div class="muted" style="font-size:11.5px">👷 ${esc(jmena.join(', '))}</div>` : ''}
            ${body.length ? `<ul class="etlist">${body.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          </div></div>`; }).join('')}
      <div class="note">Termíny a postup nastavuje vedení. <b>!</b> = mělo skončit a hotové to není.</div>
    </div>`;
  }
  setTimeout(harmoScrollObnov, 0);
  const stavby = vse ? S.projects.filter(x => x.active || (x.milestones || []).some(etapaNaplanovana)) : [p];
  const trida = e => jsemNaEtape(e) ? 'hb-ja' : '';
  const radky = stavby.map(x => {
    const et = (x.milestones || []).map((m, i) => ({ ...m, i, pid: x.id, projekt: x.name || '' })).filter(etapaNaplanovana)
      .map(e => ({ ...e, __popis: e.t + (milePct(e) === 100 ? ' ✓' : milePct(e) ? ' ' + milePct(e) + ' %' : '') }));
    const lab = vse ? `<b>${esc(x.name || '')}</b><small>${projProgress(x) != null ? projProgress(x) + ' %' : ''}</small>` : '';
    return harmoRadek(lab, et, trida, true);
  }).join('');
  return `<div class="card">${hlava}
    <div class="aprv" style="margin:0 0 8px;justify-content:space-between">
      <span><button class="btn ghost sm" onclick="harmoPosun(-4)">‹ měsíc</button> <button class="btn ghost sm" onclick="harmoNaDnesek()">dnes</button> <button class="btn ghost sm" onclick="harmoPosun(4)">měsíc ›</button></span>
      ${role === 'worker' ? `<label style="margin:0;display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:500;text-transform:none;letter-spacing:0;color:var(--ink2)"><input type="checkbox" ${vse ? 'checked' : ''} onchange="harmoVseNastav(this.checked)" style="width:auto;margin:0">všechny stavby</label>` : ''}
    </div>
    <div class="hmob ${vse ? '' : 'hmob1'}">${harmoObal(harmoHlavicka(vse ? 'Stavba' : ''), radky,
      `<span><i class="hb-done"></i>hotovo</span><span><i class="hb-now"></i>probíhá</span><span><i class="hb-next"></i>čeká</span><span><i class="hb-late"></i>skluz</span>${S.me ? '<span><i class="hb-ja"></i>ty</span>' : ''}`)}</div>
    <div class="note">Osu <b>posouvej prstem do stran</b>, ťuknutím na pruh se ukáže popis etapy. Termíny nastavuje vedení.</div>
  </div>`;
}
/* Radek „Teď" v zalozce Dnes — co se na stavbe prave dela. */
function etapaTedHtml(p) {
  if (!p) return '';
  const ted = etapySerazene(p.milestones || []).filter(m => etapaNaplanovana(m) && (etapaStav(m) === 'now' || etapaStav(m) === 'late'));
  if (!ted.length) return '';
  return `<div class="inote" style="margin-top:8px">📅 <b>Teď:</b> ${ted.map(m => `${esc(m.t || '')}${jsemNaEtape(m) ? ' (ty)' : ''} · do ${fmtISO(m.do)} · ${milePct(m)} %${etapaStav(m) === 'late' ? ' <b style="color:var(--red)">ve skluzu</b>' : ''}`).join('<br>📅 ')}</div>`;
}

/* ---- fotka: dlaždice ---- */
function phTile(ph, clientView, eid) {
  const st = clientView ? '' : `<span class="st" ${eid ? `onclick="event.stopPropagation();cyclePhoto('${eid}','${ph.id}')"` : ''}>${ph.status === 'approved' ? '✓' : ph.status === 'pending' ? '⏳' : '🔒'}</span>`;
  return `<div class="ph" onclick="otevritFoto('${ph.id || ''}','${ph.driveId || ''}','${jsAttr(ph.label)}',this,'${ph.origId || ''}')">
    <img src="${ph.thumb}" alt="">${st}<small>${esc(ph.label || '')}</small></div>`;
}
/* Tlacitko "Plne rozliseni (Drive)" jen pro prihlasene: firemni Drive je
   soukromy a investora na portalu by odkaz jen poslal na prihlasovaci
   obrazovku Googlu se zadosti o pristup — nikdy by mu nefungoval. */
/* Listovani mezi fotkami JEDNOHO dne. Sousedi se berou z DOM — vsechny
   dlazdice ve stejnem ramecku .photos — takze to funguje ve vsech mistech
   naraz (zapis u vedeni, zapis u party i portal investora) a zadne z nich
   nemuselo predavat seznam navic. Sipka pak jen "tukne" na sousedni dlazdici,
   cimz se spusti JEJI vlastni obsluha — portal si tak dotahne svoji velkou
   verzi z databaze a vedeni tu svoji z Disku, aniz by o sobe vedely. */
let _fotoEl = null;
function fotoSousede() {
  const box = _fotoEl && _fotoEl.closest && _fotoEl.closest('.photos');
  if (!box) return { list: [], idx: -1 };
  /* Jen dlazdice, ktere se DAJI otevrit — rozepsany zapis ma nahledy bez
     obsluhy (cekaji ve fronte) a listovat na ne nema smysl. */
  const list = [...box.querySelectorAll('.ph[onclick]')];
  return { list, idx: list.indexOf(_fotoEl) };
}
function fotoKrok(smer) {
  const { list, idx } = fotoSousede();
  const n = idx + smer;
  if (idx < 0 || n < 0 || n >= list.length) return;
  list[n].click();
}
function fotoKlavesy(ev) {
  if (ev.key === 'Escape' || ev.key === 'Esc') { zavriFoto(); return; }
  if (ev.key === 'ArrowLeft' || ev.key === 'Left') fotoKrok(-1);
  else if (ev.key === 'ArrowRight' || ev.key === 'Right') fotoKrok(1);
}
function zavriFoto() {
  document.removeEventListener('keydown', fotoKlavesy);
  _fotoEl = null; closeDoc();
}
function openPhoto(driveId, label, el, origId) {
  const img = el ? el.querySelector('img') : null;
  const src = img ? img.src : '';
  _fotoEl = el || null;
  /* Odebrat a zase pridat: listovani otevira dalsi fotku pres openPhoto,
     bez tohohle by se posluchac nabaloval a jedno tuknuti sipky by preskocilo
     o tolik fotek, kolikrat uz byl prohlizec otevreny. */
  document.removeEventListener('keydown', fotoKlavesy);
  document.addEventListener('keydown', fotoKlavesy);
  const { list, idx } = fotoSousede();
  const listovani = list.length > 1 && idx >= 0 ? `
      <button class="btn ghost sm" title="Předchozí (šipka vlevo)" ${idx === 0 ? 'disabled' : ''} onclick="fotoKrok(-1)">‹</button>
      <span class="muted" style="font-size:12px;white-space:nowrap;min-width:44px;text-align:center">${idx + 1} / ${list.length}</span>
      <button class="btn ghost sm" title="Další (šipka vpravo)" ${idx === list.length - 1 ? 'disabled' : ''} onclick="fotoKrok(1)">›</button>` : '';
  /* „Plné rozlišení" otevira prednostne ORIGINAL (origId) — ten nese datum
     porizeni a GPS. Stare fotky original nemaji, tam se otevre prohlizeci
     kopie (driveId) jako driv. */
  const plneId = origId || driveId;
  $('#viewer').innerHTML = `<div class="viewer" onclick="if(event.target===this)zavriFoto()"><div class="vwrap">
    <div class="vhead"><b style="flex:1;min-width:120px">${esc(label)}</b>
      ${listovani}
      ${/* Plne rozliseni vydava MOST, ne Google — stejne jako u priloh a
            podkladu. Driv to byl primy odkaz na drive.google.com, takze to
            po kazdem chtelo ucet Google (a parta ho nema vubec). Most soubor
            vyda i cloveku bez uctu a klic pritom neopousti server.
            Investor na Disk nedosahne vubec, tomu se misto toho doplni
            tlacitko na ulozeni jeho vlastni kopie — viz otevritFotoPortal. */''}
      ${plneId && !S.portalToken ? `<button class="btn ghost sm" onclick="openDriveDoc('${plneId}','${jsAttr(label)}')">🔍 Plné rozlišení</button>` : `<span class="badge b-int" id="fv-kvalita">${S.portalToken ? 'načítám plnou verzi…' : 'jen náhled'}</span>`}
      <button class="btn dark sm" onclick="zavriFoto()">✕ Zavřít</button></div>
    <div class="vbody" style="padding:0;align-items:center"><img src="${src}" style="width:100%;max-height:80vh"></div></div></div>`;
}
/* Zavreni JAKEHOKOLI prohlizece uklidi i listovani fotkami. Jinak by po
   otevreni dokumentu pres fotku zustaly sipky viset na starych dlazdicich
   a sipka vlevo by nad dokumentem vytahla zpatky fotku. */
function closeDoc() {
  document.removeEventListener('keydown', fotoKlavesy);
  _fotoEl = null;
  $('#viewer').innerHTML = '';
}
/* Fotka se otevre hned z maleho nahledu a lepsi kvalita se doplni vzapeti.
   Poradi zdroju: (a) most vyda velkou verzi z Drive (getPhoto) — nove fotky
   uz stredni verzi v databazi nemaji; (b) /fotonahledy jako zaloha pro stare
   fotky, ktere tam nahled jeste maji; (c) kdyz nic z toho, zustane maly
   nahled a nic nespadne (typicky offline). Parta nepotrebuje ucet Google —
   klic k mostu ma z databaze kazdy prihlaseny. */
async function otevritFoto(photoId, driveId, label, el, origId) {
  openPhoto(driveId, label, el, origId);
  const v = $('#viewer');
  const img = v && v.querySelector('.vbody img');
  if (!img || (!photoId && !driveId)) return;
  /* kratky naznak nacitani pres nahledem — at clovek vidi, ze se neco deje */
  const body = img.parentElement;
  body.style.position = 'relative';
  const hint = document.createElement('div');
  hint.style.cssText = 'position:absolute;top:10px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,.55);color:#fff;padding:4px 12px;border-radius:99px;font-size:12px;white-space:nowrap';
  hint.innerHTML = '<span class="spin"></span> Načítám lepší kvalitu…';
  body.appendChild(hint);
  try {
    /* (a) most: velka verze primo z Drive. Vola se az PO tuknuti na fotku,
       takze bezne listovani mrizkou most nezatezuje. */
    const klic = S.tajne && S.tajne.mostKlic;
    if (driveId && klic && CFG.scriptUrl && S.online) {
      try {
        const j = await driveCallOpakuj({ action: 'getPhoto', fileId: driveId, sirka: 1600, klic });
        if (j.ok && j.data) {
          /* uzivatel mohl mezitim otevrit jinou fotku nebo prohlizec zavrit */
          if (img.isConnected) img.src = 'data:' + (j.mime || 'image/jpeg') + ';base64,' + j.data;
          return;   // uspech — /fotonahledy uz necist, at se nestahuje dvakrat
        }
        console.warn('most getPhoto', j.error);
      } catch (e) { console.warn('most getPhoto', e); }
    }
    /* (b) zaloha: stredni verze z /fotonahledy — maji ji jen STARE fotky
       (nove se tam uz neukladaji), a hodi se i kdyz most zrovna selze */
    if (!photoId || !img.isConnected) return;
    const d = await db.collection('fotonahledy').doc(photoId).get();
    if (d.exists && d.data().data && img.isConnected) img.src = d.data().data;
  } catch (e) { /* (c) nic nedorazilo — zustava maly nahled, to neni chyba */ }
  finally { hint.remove(); }
}
/* Totez pro portal investora: velka verze se cte z verejne kopie
   /portals/{token}/fotky (na /fotonahledy ani na Drive neprihlaseny
   investor nedosahne) — a az po tuknuti, at se stovky kB nestahuji
   zbytecne u kazde fotky. Bez kopie (stara fotka) zustane maly nahled. */
async function otevritFotoPortal(fotoId, label, el) {
  openPhoto('', label, el);   // bez Drive tlacitka — investorovi nikdy fungovat nemuze
  if (!fotoId || !S.portalToken) return;
  try {
    const d = await db.collection('portals').doc(S.portalToken).collection('fotky').doc(fotoId).get();
    if (!d.exists || !d.data().data) return;
    const v = $('#viewer');
    const img = v && v.querySelector('.vbody img');
    if (img) img.src = d.data().data;
    /* Investor na firemni Disk nedosahne, takze "plne rozliseni" pro nej
       neexistuje — nejvic, co muze dostat, je tahle zrcadlena kopie (1100 px).
       Driv se jen tise vymenil obrazek a stitek "jen nahled" zmizel, takze
       clovek nevedel, ze uz kouka na lepsi verzi, ani jak si ji ulozit. */
    const stitek = v && v.querySelector('#fv-kvalita');
    if (stitek) stitek.outerHTML = `<a class="btn ghost sm" href="${d.data().data}"
      download="${jsAttr((label || 'fotka').replace(/[\\/:*?"<>|]/g, '-'))}.jpg">⬇ Uložit fotku</a>`;
  } catch (e) {
    /* Velka verze nedorazila — zustava maly nahled. Rict to nahlas, at clovek
       nekouka na rozmazanou fotku a nevi proc. */
    const stitek = $('#viewer') && $('#viewer').querySelector('#fv-kvalita');
    if (stitek) stitek.textContent = 'jen náhled';
  }
}
/* Priloha muze byt trojiho druhu a kazda se otevira jinak:
   - driveId  -> lezi na Drive
   - data     -> stara priloha vlozena primo do zaznamu (pred frontou)
   - ani jedno -> jeste ceka ve fronte, nebo se nahrani nepovedlo */
function otevritPrilohu(eid, i) {
  const e = (S.entries || []).find(x => x.id === eid);
  const a = e && (e.attachments || [])[i];
  if (!a) { toast('Příloha nenalezena'); return; }
  if (a.driveId) return openDriveDoc(a.driveId, a.name);
  if (a.data) {
    const obrazek = (a.mime || '').indexOf('image/') === 0;
    $('#viewer').innerHTML = `<div class="viewer" onclick="if(event.target===this)closeDoc()"><div class="vwrap">
      <div class="vhead"><b style="flex:1;min-width:120px">${esc(a.name)}</b>
        <a class="btn ghost sm" href="${a.data}" download="${esc(a.name)}">⬇ Stáhnout</a>
        <button class="btn dark sm" onclick="closeDoc()">✕ Zavřít</button></div>
      <div class="vbody" style="padding:0;align-items:center">${obrazek
        ? `<img src="${a.data}" style="width:100%;max-height:80vh">`
        : '<div class="empty" style="padding:30px">Náhled tohohle typu souboru neumíme — stáhni si ho tlačítkem nahoře.</div>'}</div></div></div>`;
    return;
  }
  openDriveDoc('', a.name);
}
async function openDriveDoc(driveId, title) {
  /* Bez platneho ID by se do adresy Drive dostalo prazdno nebo "undefined"
     a Google vrati vlastni stranku "400 — pozadavek nema spravny format". */
  if (!driveId || driveId === 'undefined' || driveId === 'null') {
    modal(`<h3>📎 ${esc(title || 'Příloha')}</h3>
      <div class="note">Tenhle soubor na Drive není. Buď ještě čeká ve frontě na odeslání, nebo se ho nepodařilo nahrát.</div>
      <div class="aprv"><button class="btn dark" onclick="closeModal()">Rozumím</button></div>`);
    return;
  }
  /* Soubor vydava MOST (action getFile) — telefon se s Googlem nebavi,
     takze funguje i pro partu bez uctu Google. Google iframe zustava jen
     jako zaloha, kdyz most nebo klic nejsou po ruce. */
  const klic = S.tajne && S.tajne.mostKlic;
  if (klic && CFG.scriptUrl && S.online) {
    $('#viewer').innerHTML = `<div class="viewer"><div class="vwrap">
      <div class="vhead"><b style="flex:1;min-width:120px">${esc(title)}</b>
        <button class="btn dark sm" onclick="closeDoc()">✕ Zavřít</button></div>
      <div class="vbody" style="align-items:center;justify-content:center;min-height:30vh">
        <div class="loading"><span class="spin"></span>Stahuji soubor…</div></div></div></div>`;
    try {
      const j = await driveCallOpakuj({ action: 'getFile', fileId: driveId, klic });
      if (j.ok) {
        const bajty = Uint8Array.from(atob(j.data), c => c.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bajty], { type: j.mime || 'application/octet-stream' }));
        const mm = (j.mime || '').toLowerCase();
        /* Original z iPhonu byva HEIC/HEIF — do <img> ho cpat nejde, vetsina
           prohlizecu ho neumi a ukazala by rozbity obrazek. Zobrazi se jen
           formaty, ktere prohlizece bezne umeji; u ostatnich obrazku dostane
           clovek srozumitelnou hlasku + tlacitko Uložit nahore uz existuje. */
        const jeObrazek = mm.indexOf('image/') === 0;
        const zobrazitelny = /^image\/(jpe?g|png|webp|gif|avif|svg)/.test(mm);
        $('#viewer').innerHTML = `<div class="viewer" onclick="if(event.target===this)closeDoc()"><div class="vwrap">
          <div class="vhead"><b style="flex:1;min-width:120px">${esc(title)}</b>
            <a class="btn ghost sm" href="${url}" download="${esc(nazevKeStazeni(title, j.mime))}">⬇ Uložit do telefonu</a>
            <button class="btn dark sm" onclick="closeDoc()">✕ Zavřít</button></div>
          <div class="vbody" style="padding:0;align-items:center">${zobrazitelny
            ? `<img src="${url}" style="width:100%;max-height:80vh">`
            : jeObrazek
              ? `<div class="empty" style="padding:30px">Tenhle formát fotky (${esc(j.mime || '')}) prohlížeč zobrazit neumí.<br>Originál i s datem pořízení a polohou si ulož tlačítkem „⬇ Uložit do telefonu" nahoře.</div>`
              : `<iframe src="${url}" style="width:100%;height:80vh;border:0"></iframe>`}</div></div></div>`;
        return;
      }
      console.warn('most getFile', j.error);
    } catch (e) { console.warn('most getFile', e); }
  }
  // zaloha: Google iframe — funguje jen prihlasenym ke Googlu (vedeni)
  $('#viewer').innerHTML = `<div class="viewer" onclick="if(event.target===this)closeDoc()"><div class="vwrap">
    <div class="vhead"><b style="flex:1;min-width:120px">${esc(title)}</b>
      <a class="btn ghost sm" href="${driveViewUrl(driveId)}" target="_blank">📁 Otevřít na Drive</a>
      <button class="btn dark sm" onclick="closeDoc()">✕ Zavřít</button></div>
    <div class="vbody"><iframe src="https://drive.google.com/file/d/${driveId}/preview" allow="autoplay"></iframe></div></div></div>`;
}
/* Nahrada za systemovy prompt(): ten v aplikaci na plose (PWA) nefunguje
   — na iPhonu ho system proste nezobrazi a tlacitko vypada, jako by bylo
   mrtve. Vlastni okenko funguje vsude stejne. Vraci Promise s textem,
   nebo null pri zruseni. */
/* Nahrada za confirm()/await oznam() — v aplikaci pridane na plochu se
   systemova okna na iPhonu vubec nezobrazi (stejne jako prompt). */
/* Potvrzovaci okno jde odsouhlasit i Enterem a zrusit Escapem — kdo odbavuje
   hromadu GPS odchylek, nemusi po kazdem ✓ Proverenem znovu sahat po mysi. */
function potvrd(text, tlacitko) {
  return new Promise(hotovo => {
    const klavesa = ev => {
      if (!window._potvrdHotovo) return;
      if (ev.key === 'Enter') { ev.preventDefault(); window._potvrdHotovo(true); }
      else if (ev.key === 'Escape' || ev.key === 'Esc') { ev.preventDefault(); window._potvrdHotovo(false); }
    };
    window._potvrdHotovo = v => { window._potvrdHotovo = null; document.removeEventListener('keydown', klavesa, true); closeModal(); hotovo(v); };
    modal(`<h3>❓ Opravdu?</h3>
      <div style="white-space:pre-line;margin:6px 0 2px">${esc(text)}</div>
      <div class="aprv">
        <button class="btn amber" id="potvrd-ano" onclick="window._potvrdHotovo(true)">${esc(tlacitko || 'Ano')}</button>
        <button class="btn ghost" onclick="window._potvrdHotovo(false)">Zrušit</button>
      </div>`);
    document.addEventListener('keydown', klavesa, true);
    setTimeout(() => { const b = document.getElementById('potvrd-ano'); if (b) b.focus(); }, 30);
  });
}
function oznam(text) {
  return new Promise(hotovo => {
    window._potvrdHotovo = () => { window._potvrdHotovo = null; closeModal(); hotovo(); };
    modal(`<h3>ℹ️ Upozornění</h3>
      <div style="white-space:pre-line;margin:6px 0 2px">${esc(text)}</div>
      <div class="aprv"><button class="btn amber" onclick="window._potvrdHotovo()">Rozumím</button></div>`);
  });
}
function zeptejSe(nadpis, popis, vychozi, viceradkove) {
  return new Promise(hotovo => {
    window._zeptejSeHotovo = v => { window._zeptejSeHotovo = null; closeModal(); hotovo(v); };
    modal(`<h3>${esc(nadpis)}</h3>
      ${popis ? `<div class="note" style="margin-top:0">${esc(popis)}</div>` : ''}
      ${viceradkove
        ? `<textarea id="zs-v" style="min-height:80px">${esc(vychozi || '')}</textarea>`
        : `<input type="text" id="zs-v" value="${esc(vychozi || '')}" onkeydown="if(event.key==='Enter')window._zeptejSeHotovo(document.querySelector('#zs-v').value)">`}
      <div class="aprv">
        <button class="btn amber" onclick="window._zeptejSeHotovo(document.querySelector('#zs-v').value)">Potvrdit</button>
        <button class="btn ghost" onclick="window._zeptejSeHotovo(null)">Zrušit</button>
      </div>`);
    setTimeout(() => { const el = document.querySelector('#zs-v'); if (el) { el.focus(); el.select && el.select(); } }, 60);
  });
}

/* Klik mimo okno ho zavre jen tam, kde se nic nevyplnuje. Okno s formularem
   (ukol, komentar, zavoz, stavba…) zustava otevrene — jinak klik vedle
   zahodil rozepsany text a clovek to psal znovu. Zavira se tlacitkem. */
function modalKlikMimo(ev, el) {
  if (ev.target !== el) return;
  if (el.querySelector('.mbox input, .mbox textarea, .mbox select')) return;
  closeModal();
}
function modal(html) {
  $('#modal').innerHTML = `<div class="modal" onclick="modalKlikMimo(event,this)"><div class="mbox">${html}</div></div>`;
  setTimeout(mountMaps, 0);
}
function closeModal() { $('#modal').innerHTML = ''; if (S.ukolModalId === 'novy') { S.taskFormOpen = false; S.ukolSoubory = []; S.ukolPredloha = null; } if (S.ukolModalId === 'sablony') S.tplOpen = false; S.ukolModalId = null; }

/* ============ GALERIE FOTEK ============
   Fotky ziji na zaznamech deniku (entry.photos) — galerie je jen jiny pohled
   na stejna data: mrizka po dnech, nejnovejsi nahore, s kontextem (zakazka,
   autor, veta ze zapisu), ktery Google Fotky nemaji. Mrizka kresli VYHRADNE
   male nahledy (thumb) z pameti — velka verze se dotahuje z mostu az po
   tuknuti na fotku, stejne jako u otevritFoto. Obe galerie (u zakazky
   i pres vsechny stavby) sdileji fgTelo(). */

/* Vybere fotky podle filtru a prilepi k nim kontext ze zapisu.
   pid = galerie jedne zakazky; null = pres vsechny stavby (plati S.fgProj).
   S.entries uz jsou serazene od nejnovejsich, takze vysledek taky. */
function fotkyVyber(pid) {
  const od = S.fgFrom || '', do_ = S.fgTo || '';
  const seznam = [];
  S.entries.forEach(e => {
    if (pid ? e.pid !== pid : (S.fgProj && e.pid !== S.fgProj)) return;
    if (od && e.date < od) return;
    if (do_ && e.date > do_) return;
    if (S.fgAutor && (e.author || '') !== S.fgAutor) return;
    (e.photos || []).forEach(ph => {
      if (!ph.thumb) return;   // bez nahledu neni co kreslit (fotka jeste ve fronte)
      seznam.push({ ...ph, eid: e.id, date: e.date, author: e.author || '', pid: e.pid, veta: fotoVeta(e) });
    });
  });
  /* Fotky ke stavbe bez zapisu patri do galerie taky — jinak by je vedeni
     hledalo jen v zalozce stavby. Ty uz pripojene k zapisu jsou v nem
     (a tedy v seznamu vyse), tak se nepridavaji dvakrat. */
  const pripojene = fsPripojene();
  S.fotkyStavby.forEach(f => {
    if (pripojene.has(f.id) || !f.thumb) return;
    if (pid ? f.pid !== pid : (S.fgProj && f.pid !== S.fgProj)) return;
    if (od && f.date < od) return;
    if (do_ && f.date > do_) return;
    if (S.fgAutor && (f.autor || '') !== S.fgAutor) return;
    seznam.push({ id: f.id, thumb: f.thumb, label: f.label, driveId: f.driveId, origId: f.origId, status: 'stavba', eid: null, date: f.date, author: f.autor || '', pid: f.pid, veta: 'fotka ke stavbě — bez zápisu' });
  });
  seznam.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return seznam;
}
/* Veta ze zapisu pod velkou fotkou: prvni radek zneni pro investora,
   jinak prvni polozka praci. Zkracena, at nepretece pres obrazovku. */
function fotoVeta(e) {
  const t = ((e.client || '').trim().split('\n')[0] || (e.works || [])[0] || '').trim();
  return t.length > 160 ? t.slice(0, 157) + '…' : t;
}

/* Lista filtru: obdobi od–do, zakazka (jen pres vsechny stavby), kdo fotil.
   Zamerne jen nativni policka — na telefonu se ovladaji palcem nejlip. */
function fgFiltry(pid) {
  const autori = [...new Set(S.entries
    .filter(e => (e.photos || []).length && (!pid || e.pid === pid))
    .map(e => e.author).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'cs'));
  const aktivni = S.fgFrom || S.fgTo || (!pid && S.fgProj) || S.fgAutor;
  return `<div class="fgbar">
    <input type="date" id="fg-od" value="${S.fgFrom || ''}" title="Od" onchange="fgObdobi()">
    <span class="muted">–</span>
    <input type="date" id="fg-do" value="${S.fgTo || ''}" title="Do" onchange="fgObdobi()">
    ${pid ? '' : `<select id="fg-proj" onchange="S.fgProj=this.value||null;S.fgZobrazeno=60;render()">
      <option value="">Všechny zakázky</option>
      ${S.projects.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'cs')).map(p => `<option value="${p.id}" ${S.fgProj === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
    </select>`}
    <select id="fg-autor" onchange="S.fgAutor=this.value;S.fgZobrazeno=60;render()">
      <option value="">Všichni fotili</option>
      ${autori.map(a => `<option value="${esc(a)}" ${S.fgAutor === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}
    </select>
    ${aktivni ? `<button class="btn ghost sm" onclick="fgReset()">✕ Zrušit filtry</button>` : ''}
  </div>`;
}
/* Zmena obdobi. Kdyz „od" saha pred zive okno (OKNO_DNU), starsi zapisy se
   dotahnou samy — stejny mechanismus jako u reportu. Bez toho by filtr na
   brezen tise ukazal prazdno a vypadalo by to, ze se tehdy nefotilo. */
async function fgObdobi() {
  S.fgFrom = ($('#fg-od') && $('#fg-od').value) || '';
  S.fgTo = ($('#fg-do') && $('#fg-do').value) || '';
  S.fgZobrazeno = 60;
  if (S.fgFrom && S.fgFrom < oknoOd()) {
    S.dotahuji = true; render();
    await dotahniZapisyProReport(S.fgFrom, shiftISO(oknoOd(), -1));
    S.dotahuji = false;
  }
  render();
}
function fgReset() {
  S.fgFrom = ''; S.fgTo = ''; S.fgProj = null; S.fgAutor = ''; S.fgZobrazeno = 60;
  /* Policka je nutne vyprazdnit PRIMO v DOM jeste pred prekreslenim:
     pamet formularu (FORMMEM) si pri renderu ulozi aktualni hodnoty
     a vratila by stare datum zpatky — zapomen() tu nestaci, protoze
     defaultValue policka nese hodnotu z minuleho prekresleni. */
  ['fg-od', 'fg-do', 'fg-proj', 'fg-autor'].forEach(i => {
    delete FORMMEM[i];
    const el = document.getElementById(i);
    if (el) el.value = '';
  });
  render();
}

/* Telo galerie — mrizka seskupena po dnech (pres vsechny stavby po dnech
   a zakazkach), tlacitko „Zobrazit dalsi" a „Nacist starsi" z deniku.
   Kresli se jen prvnich S.fgZobrazeno dlazdic, at stovky fotek nezaseknou
   telefon; prohlizec ale listuje pres CELY vyber (_fgSeznam). */
function fgTelo(pid) {
  const vse = fotkyVyber(pid);
  window._fgSeznam = vse;
  const limit = S.fgZobrazeno || 60;
  const fotky = vse.slice(0, limit);
  const skupiny = [];
  let posl = null;
  fotky.forEach((f, i) => {
    const klic = f.date + (pid ? '' : '|' + f.pid);
    if (!posl || posl.klic !== klic) { posl = { klic, date: f.date, pid: f.pid, fotky: [] }; skupiny.push(posl); }
    posl.fotky.push({ f, i });
  });
  return `
    ${fgFiltry(pid)}
    ${skupiny.map(sk => {
      const p = proj(sk.pid) || {};
      const autori = [...new Set(sk.fotky.map(x => x.f.author).filter(Boolean))];
      const bezZapisu = sk.fotky.map(x => x.f).filter(f => f.status === 'stavba');
      const volba = S.fsVolbaZapisu && S.fsVolbaZapisu.pid === sk.pid && S.fsVolbaZapisu.den === sk.date ? S.entries.filter(e => e.pid === sk.pid && e.date === sk.date) : null;
      return `<div class="fgday">
        <div class="fghead"><b>${fmtISOFull(sk.date)}</b>
          ${pid ? '' : `<span class="pn">🛠 ${esc(p.name || '')}</span>`}
          <span class="n">${esc(autori.join(', '))}${autori.length ? ' · ' : ''}${sk.fotky.length} ${sk.fotky.length === 1 ? 'fotka' : sk.fotky.length <= 4 ? 'fotky' : 'fotek'}</span>
          ${bezZapisu.length ? `<span class="badge b-wait" style="cursor:pointer" title="Dát všechny fotky bez zápisu z tohoto dne do zápisu" onclick="fsDoZapisu('${sk.pid}','${sk.date}',${jsAttr(JSON.stringify(bezZapisu.map(f => f.id)))})">＋ ${bezZapisu.length} bez zápisu → do zápisu</span>` : (pid ? '<span class="badge b-ok">v zápisu</span>' : '')}
        </div>
        ${volba ? `<div class="note" style="margin:0 0 8px">Ten den má víc zápisů — do kterého fotky patří? ${volba.map(e => `<button class="btn ghost sm" onclick="S.fsVolbaZapisu=null;fsPripojitKZapisu('${e.id}')">${esc(e.author || '')} · ${esc(fotoVeta(e) || '')}</button>`).join(' ')} <button class="btn ghost sm" onclick="S.fsVolbaZapisu=null;S.fsPick=new Set();render()">Zrušit</button></div>` : ''}
        <div class="fgrid">${sk.fotky.map(x => fgDlazdice(x.f, x.i)).join('')}</div>
      </div>`;
    }).join('') || `<div class="card"><div class="empty">📷 Žádné fotky${(S.fgFrom || S.fgTo || S.fgAutor || (!pid && S.fgProj)) ? ' pro zvolené filtry' : ' za posledních ' + OKNO_DNU + ' dní'}.<br><span class="muted">Zkus „⤓ Načíst starší" nebo uprav filtry.</span></div></div>`}
    <div class="aprv" style="justify-content:center;margin-bottom:14px">
      ${vse.length > limit ? `<button class="btn ghost" onclick="S.fgZobrazeno=${limit + 120};render()">⤓ Zobrazit další (zbývá ${vse.length - limit})</button>` : ''}
      <button class="btn ghost sm" onclick="dotahniZapisy()">${S.dotahuji ? '⏳ načítám…' : '⤓ Načíst starší z databáze'}</button>
    </div>
    <div class="note">Ťukni na fotku a listuj prstem (na počítači šipkami). Klik na štítek stavu = přepnout ⏳ čeká → ✓ klient → 🔒 interní — k investorovi jde fotka až po schválení.</div>`;
}
/* Ctvercova dlazdice — jen thumb z pameti + stitek stavu jako u phTile.
   Popisek fotky nezere misto v mrizce, ukaze se az u velke verze. */
function fgDlazdice(f, i) {
  if (f.status === 'stavba') return `<div class="fg" onclick="fgOpen(${i})">
    <img src="${f.thumb}" alt="">
    <span class="st fgbez" title="Fotka ke stavbě bez zápisu — ťukni a dej ji do zápisu toho dne" onclick="event.stopPropagation();fsDoZapisu('${f.pid}','${f.date}',['${f.id}'])">＋ do zápisu</span>
    ${f.driveId ? '' : '<span class="st" style="top:auto;bottom:5px" title="Ještě se nahrává na Disk">⏳</span>'}
    <span class="del" title="Smazat fotku ke stavbě" onclick="event.stopPropagation();fotkaStavbySmazat('${f.id}')">✕</span>
  </div>`;
  return `<div class="fg" onclick="fgOpen(${i})">
    <img src="${f.thumb}" alt="">
    <span class="st" title="Přepnout stav" onclick="event.stopPropagation();cyclePhoto('${f.eid}','${f.id}')">${f.status === 'approved' ? '✓' : f.status === 'pending' ? '⏳' : '🔒'}</span>
  </div>`;
}
/* Fotky bez zápisu → zápis toho dne. Jeden zápis: rovnou. Víc zápisů: výběr
   v hlavičce dne. Žádný: vedení jde založit nový zápis s předvyplněným dnem
   a vybranými fotkami. */
async function fsDoZapisu(pid, den, ids) {
  S.fsPick = new Set(ids);
  const zapisy = S.entries.filter(e => e.pid === pid && e.date === den);
  if (zapisy.length === 1) return fsPripojitKZapisu(zapisy[0].id);
  if (zapisy.length > 1) { S.fsVolbaZapisu = { pid, den }; render(); return; }
  const jsemVedeni = !!(S.meAuth && S.meAuth.role === 'admin');
  if (!jsemVedeni) { toast('Za ' + fmtISO(den) + ' zápis není — založit ho může jen vedení'); return; }
  S.novyDen = den; S.novyPid = pid; goPage('novy');
  toast('Za ' + fmtISO(den) + ' zápis není — založ ho, vybrané fotky jsou v něm přichystané');
}

/* ---- prohlizec pres celou obrazovku ----
   Otevre se hned s malym nahledem a velka verze se doplni z mostu (stejne
   zdroje jako otevritFoto: getPhoto z Drive, zaloha /fotonahledy). Listuje
   se prstem, sipkami na klavesnici i tlacitky; zavreni ✕ nebo Esc.
   Uz stazene velke verze drzi maly mezipamet, at se pri listovani tam
   a zpatky nestahuji znovu. */
window._fgSeznam = window._fgSeznam || [];
window._fgIdx = 0;
const _fgCache = new Map();
let _fgNacitam = 0;   // poradove cislo nacitani — ochrana proti zavodu pri rychlem listovani
function fgOpen(i) {
  window._fgIdx = i;
  /* Seznam se pri kazdem prekresleni sklada znovu (a prekresluje se i kdyz
     jen ubyde polozka fronty). Bez zapamatovaneho id by clovek po sipce
     skocil na uplne jinou fotku, nez cekal. */
  const f0 = (window._fgSeznam || [])[i];
  window._fgId = f0 ? (f0.id || '') : '';
  $('#viewer').innerHTML = `<div class="fviewer">
    <div class="fvtop">
      <span id="fv-count" class="muted"></span>
      <span class="sp"></span>
      <span id="fv-drive"></span>
      <button class="fvbtn" onclick="fgZavri()">✕ Zavřít</button>
    </div>
    <div class="fvbody" id="fv-body">
      <button class="fvnav prev" id="fv-prev" onclick="fgKrok(-1)">‹</button>
      <img id="fv-img" alt="">
      <button class="fvnav next" id="fv-next" onclick="fgKrok(1)">›</button>
      <div class="fvhint" id="fv-hint" style="display:none"><span class="spin"></span> Načítám plnou kvalitu…</div>
    </div>
    <div class="fvcap" id="fv-cap"></div>
  </div>`;
  /* listovani prstem: vodorovny tah aspon 45 px, ktery je jasne vodorovnejsi
     nez svisly (jinak by kazdy pokus o zoom prehazoval fotky) */
  const b = $('#fv-body');
  let x0 = null, y0 = null;
  b.addEventListener('touchstart', ev => { if (ev.touches.length !== 1) { x0 = null; return; } x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY; }, { passive: true });
  b.addEventListener('touchend', ev => {
    if (x0 == null || !ev.changedTouches.length) return;
    const dx = ev.changedTouches[0].clientX - x0, dy = ev.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) fgKrok(dx < 0 ? 1 : -1);
  }, { passive: true });
  document.removeEventListener('keydown', fgKlavesy);   // pojistka proti dvojimu naveseni
  document.addEventListener('keydown', fgKlavesy);
  fgUkaz();
}
function fgKlavesy(ev) {
  /* nektera prostredi hlasi sipky postaru jako "Left"/"Right" */
  if (ev.key === 'Escape' || ev.key === 'Esc') fgZavri();
  else if (ev.key === 'ArrowLeft' || ev.key === 'Left') fgKrok(-1);
  else if (ev.key === 'ArrowRight' || ev.key === 'Right') fgKrok(1);
}
function fgZavri() { document.removeEventListener('keydown', fgKlavesy); closeDoc(); }
function fgKrok(smer) {
  const n = window._fgIdx + smer;
  if (n < 0 || n >= window._fgSeznam.length) return;
  /* Zapamatovane id MUSI prejit na novou fotku. fgUkaz podle nej opravuje
     index po preskladani seznamu — se starym id skocilo hned zpatky a sipky
     vypadaly mrtve (Marco 26. 10. 2026). */
  window._fgIdx = n; window._fgId = (window._fgSeznam[n] || {}).id || ''; fgUkaz();
}
/* Prekresli prohlizec pro aktualni fotku: hned thumb (nebo velkou z cache),
   kontext pod fotkou, pak potichu dotahne velkou verzi. */
async function fgUkaz() {
  /* Kdyz se seznam mezitim preskladal, dohledame fotku podle id — jinak
     by sipky listovaly v necem jinem, nez co je zrovna videt. */
  if (window._fgId) {
    const j = (window._fgSeznam || []).findIndex(x => x && x.id === window._fgId);
    if (j >= 0 && j !== window._fgIdx) window._fgIdx = j;
  }
  const f = window._fgSeznam[window._fgIdx];
  const img = $('#fv-img');
  if (!f || !img) return;
  window._fgId = f.id || '';
  const moje = ++_fgNacitam;
  img.src = (f.id && _fgCache.get(f.id)) || f.thumb;
  const p = proj(f.pid) || {};
  $('#fv-count').textContent = (window._fgIdx + 1) + ' / ' + window._fgSeznam.length;
  $('#fv-cap').innerHTML = `<b>${fmtISOFull(f.date)}</b>
    <span>🛠 ${esc(p.name || '—')} · 👷 ${esc(f.author || '—')}${f.label ? ' · 📷 ' + esc(f.label) : ''}</span>
    ${f.veta ? `<em>„${esc(f.veta)}"</em>` : ''}`;
  /* Plne rozliseni z Drive — jen kdyz fotka na Drive opravdu je
     (original origId, nebo aspon prohlizeci kopie driveId) */
  $('#fv-drive').innerHTML = (f.origId || f.driveId) ? `<button class="fvbtn" onclick="fgDrive()">🔍 Plné rozlišení</button>` : '';
  const prev = $('#fv-prev'), next = $('#fv-next');
  if (prev) prev.disabled = window._fgIdx === 0;
  if (next) next.disabled = window._fgIdx === window._fgSeznam.length - 1;
  if (f.id && _fgCache.has(f.id)) return;
  const hint = $('#fv-hint');
  if (hint && (f.driveId || f.id)) hint.style.display = '';
  const velka = await fgVelka(f);
  if (moje !== _fgNacitam) return;   // uzivatel uz mezitim odlistoval jinam
  if (hint) hint.style.display = 'none';
  if (velka) {
    if (f.id) _fgCache.set(f.id, velka);
    if (_fgCache.size > 25) _fgCache.delete(_fgCache.keys().next().value);   // strop pameti
    if (img.isConnected) img.src = velka;
  }
}
/* Velka verze fotky — stejne poradi zdroju jako otevritFoto:
   (a) most vyda velkou verzi z Drive, (b) /fotonahledy jako zaloha pro
   stare fotky, (c) nic — zustane maly nahled (typicky offline). */
async function fgVelka(f) {
  try {
    const klic = S.tajne && S.tajne.mostKlic;
    if (f.driveId && klic && CFG.scriptUrl && S.online) {
      try {
        const j = await driveCallOpakuj({ action: 'getPhoto', fileId: f.driveId, sirka: 1600, klic });
        if (j.ok && j.data) return 'data:' + (j.mime || 'image/jpeg') + ';base64,' + j.data;
        console.warn('galerie getPhoto', j.error);
      } catch (e) { console.warn('galerie getPhoto', e); }
    }
    if (f.id) {
      const d = await db.collection('fotonahledy').doc(f.id).get();
      if (d.exists && d.data().data) return d.data().data;
    }
  } catch (e) { /* zadny zdroj — neni to chyba */ }
  return null;
}
function fgDrive() {
  const f = window._fgSeznam[window._fgIdx];
  if (!f || (!f.origId && !f.driveId)) return;
  /* openDriveDoc prevezme #viewer — klavesy galerie se musi odvesit,
     jinak by Esc a sipky strasily nad cizim oknem */
  document.removeEventListener('keydown', fgKlavesy);
  /* prednostne original s metadaty, jinak prohlizeci kopie jako driv */
  openDriveDoc(f.origId || f.driveId, (proj(f.pid) || {}).name || f.label || 'Fotka');
}

/* ---- stranka Fotky (menu vedeni) — galerie pres vsechny stavby ---- */
function pgFotky() {
  return `
  <div class="strip"><h1>Fotky ze staveb</h1><span class="sp"></span><span class="muted">co se kde dělo — napříč zakázkami</span></div>
  <div class="sectabs">
    <div class="t active">🖼 Galerie</div>
    <div class="t" style="margin-left:auto;color:var(--navy)" onclick="dotahniZapisy()">${S.dotahuji ? '⏳ načítám…' : '⤓ Načíst starší'}</div>
  </div>
  <main>${fgTelo(null)}</main>`;
}

/* ---- Stavební deník ---- */
/* ---- PÁSEK DNŮ nad zápisy ----
   Deník byl plochá tabulka. Pro vedení je ale nejdůležitější otázka
   „NECHYBÍ nám zápis?", a tu tabulka neuměla ukázat vůbec — chybějící den
   se nedá vypsat jako řádek, protože žádný řádek nemá.

   Proto pásek, ne měsíční mřížka: mezery jsou na pruhu vidět na první
   pohled, kdežto v mřížce mezi řádky zaniknou. A na telefonu se posouvá
   do stran stejně jako harmonogram.

   ČERVENÁ je celý smysl: někdo si píchl příchod, ale zápis za ten den
   nikdo nenapsal. Dneska se to nedozvíš — nástěnka hlídá jen dnešek —
   a přitom je to díra v deníku, která mrzí u kontroly i u soudu. */
const PASEK_DNU = 30;   // zadani Marca 2. 9. 2026: „staci nam poslednich 30 dni"
/* Zkratky nad kazdym tydnem. Jednopismenne schvalne — na 13 px sirky se
   dvoupismenne nevejdou citelne a poloha ve tydnu je stejne jednoznacna. */
const PASEK_ZKRATKY = ['P', 'Ú', 'S', 'Č', 'P', 'S', 'N'].map(z => '<span>' + z + '</span>').join('');
function pasekStavDne(den, pid) {
  const zapisy = S.entries.filter(e => e.date === den && (!pid || e.pid === pid));
  if (zapisy.some(e => e.status === 'approved')) return 'ok';
  if (zapisy.length) return 'ceka';
  /* Bez zápisu rozhoduje docházka: byl tam někdo vůbec? Pauzy se nepočítají,
     ty samy o sobě neznamenají odpracovaný den. */
  const byliTam = S.attendance.some(a => a.date === den && (!pid || a.pid === pid)
    && (a.akce === 'Příchod' || a.akce === 'Odchod'));
  return byliTam ? 'chybi' : 'prazdno';
}
function pasekDnu() {
  const pid = S.adminFilter || null;
  const posun = S.pasekPosun || 0;
  const konec = shiftISO(isoToday(), -posun);
  const dny = [];
  for (let i = PASEK_DNU - 1; i >= 0; i--) dny.push(shiftISO(konec, -i));
  /* Zacatek se dorovna na pondeli prazdnymi misty, aby kazdy tyden zacinal
     stejne. Bez toho by popisky dnu (P Ú S Č P S N) nad prvnim tydnem
     ukazovaly na jine dny nez nad ostatnimi. */
  const prvniDen = denVTydnu(dny[0]);
  const uvod = prvniDen - 1;

  const stavy = dny.map(d => ({ d, st: pasekStavDne(d, pid) }));
  const chybi = stavy.filter(x => x.st === 'chybi').length;
  const popis = { ok: 'zápis je', ceka: 'zápis čeká na schválení', chybi: 'byli tam, ale zápis chybí', prazdno: 'nikdo tam nebyl' };

  const tydny = [];
  let bunky = [], prvniVTydnu = null;
  for (let i = 0; i < uvod; i++) bunky.push('<div class="pd mimo"></div>');
  stavy.forEach(({ d, st }, i) => {
    if (!prvniVTydnu) prvniVTydnu = d;
    const w = denVTydnu(d);
    const vikend = w >= 6 && st === 'prazdno';
    bunky.push(`<div class="pd ${st}${vikend ? ' vik' : ''}${S.denikDen === d ? ' vyb' : ''}"
      title="${fmtISOFull(d)} — ${popis[st]}" onclick="denikDen('${d}')">${Number(d.slice(8))}</div>`);
    if (w === 7 || i === stavy.length - 1) {
      /* Pod tydnem staci jedno cislo — datum jeho pondeli. Kdyz v tydnu
         zacina mesic, je uzitecnejsi jeho zkratka. */
      const mesicZacina = Number(d.slice(8)) <= 7 || Number(prvniVTydnu.slice(8)) <= 7;
      const pod = mesicZacina ? mesicZkratka(Number(d.slice(5, 7))) : Number(prvniVTydnu.slice(8)) + '.';
      tydny.push(`<div class="pt"><div class="ptd">${PASEK_ZKRATKY}</div>
        <div class="ptb">${bunky.join('')}</div><div class="ptl">${pod}</div></div>`);
      bunky = []; prvniVTydnu = null;
    }
  });

  const nadpis = posun
    ? `${fmtISO(dny[0])} – ${fmtISO(dny[dny.length - 1])}`
    : `Posledních ${PASEK_DNU} dní`;
  return `<div class="card pasek">
    <h3 style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">📅 ${nadpis}
      ${S.pasekNacita ? '<span class="badge b-int"><span class="updspin"></span> načítám starší…</span>'
        : chybi ? `<span class="badge b-red">${chybi}× chybí zápis</span>` : '<span class="badge b-ok">nic nechybí</span>'}
      <span class="sp" style="margin-left:auto"></span>
      ${pasekVyberStavby(pid)}
      <button class="btn ghost sm" title="O čtyři týdny zpět" onclick="pasekPosun(1)">‹</button>
      ${posun ? '<button class="btn ghost sm" onclick="pasekPosun(0)">dnes</button>' : ''}
      <button class="btn ghost sm" title="O čtyři týdny dál" ${posun ? '' : 'disabled'} onclick="pasekPosun(-1)">›</button>
      ${S.denikDen ? `<span class="lnk" style="font-size:12px" onclick="denikDen(null)">✕ zrušit výběr dne</span>` : ''}</h3>
    <div class="pasekbox" id="pasek-scroll">${tydny.join('')}</div>
    <div class="paseklegenda">
      <span><i class="pl ok"></i>zápis je</span>
      <span><i class="pl ceka"></i>čeká</span>
      <span><i class="pl chybi"></i>byli tam, zápis chybí</span>
      <span><i class="pl prazdno"></i>nikdo</span>
      <span class="muted">nižší proužek = víkend · ťuknutím na den se vypíšou jen jeho zápisy</span>
    </div>
  </div>`;
}
/* Pruh se otevira NA DNESKU, ne na zacatku. Na siroke obrazovce se 30 dni
   vejde a scrollovat neni co, ale na telefonu ano — a tam by clovek jinak
   koukal na mesic stary konec.
   POZOR: tuhle funkci vola pgDenik hned na prvnim radku. Kdyz zmizi,
   spadne cela stranka deniku na ReferenceError — presne to se stalo
   2. 9. 2026 pri prepisu pasku. */
function pasekScrollObnov() {
  const el = document.getElementById('pasek-scroll'); if (!el) return;
  if (S.pasekScroll == null) el.scrollLeft = el.scrollWidth;
  else el.scrollLeft = S.pasekScroll;
  el.onscroll = () => { S.pasekScroll = el.scrollLeft; };
}
/* Vyber stavby primo nad paskem. Doted se filtr dal nastavit jen oklikou —
   z detailu stavby pres "Stavebni denik" — a na strance deniku se nedal
   prepnout vubec, jen zrusit.
   Nabizeji se AKTIVNI stavby (zadani Marca 2. 9. 2026). Neaktivni se
   pridá jen tehdy, kdyz je zrovna vybrana, aby z nabidky nezmizela
   a clovek z ni mohl odejit. */
function pasekVyberStavby(pid) {
  const akt = S.projects.filter(p => p.active !== false || p.id === pid)
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'cs'));
  return `<select style="width:auto;min-width:150px;padding:5px 8px;font-size:12.5px;margin:0"
    title="Filtrovat na jednu stavbu" onchange="pasekStavba(this.value)">
    <option value="">Všechny stavby</option>
    ${akt.map(p => `<option value="${p.id}" ${pid === p.id ? 'selected' : ''}>${esc(p.name || '')}</option>`).join('')}
  </select>`;
}
function pasekStavba(id) {
  /* Stejny filtr, jaky uz pouziva tabulka pod paskem — takze se prepne
     obojí najednou a nemuze se rozejit. */
  S.adminFilter = id || null;
  S.denikDen = null;
  render();
}
/* Posun po CELYCH CTYRECH TYDNECH, ne po tricitce. Tricet dni neni cely
   pocet tydnu, takze by se sloupce mezi vysecemi rozjely a clovek by musel
   pokazde znovu hledat, kde je pondeli. Pri 28 dnech se dva dny prekryvaji,
   coz je lepsi nez mezera. */
const PASEK_KROK = 28;
/* POZOR NA ZNAMENKO: S.pasekPosun je POCET DNI ZPATKY, takze cim vetsi,
   tim starsi obdobi. Parametr se proto jmenuje zpet a ne smer — pri prvnim
   pokusu bylo obracene a obe sipky byly mrtve (2. 9. 2026).
   zpet = 1 -> o ctyri tydny do minulosti
   zpet = -1 -> o ctyri tydny k dnesku
   zpet = 0 -> rovnou na dnesek */
async function pasekPosun(zpet) {
  const novy = zpet === 0 ? 0 : Math.max(0, (S.pasekPosun || 0) + zpet * PASEK_KROK);
  if (novy === (S.pasekPosun || 0)) return;
  S.pasekPosun = novy;
  S.pasekScroll = null;          // novy vysek otevrit zase na jeho konci
  S.denikDen = null;             // vybrany den z jineho obdobi uz nedava smysl
  render();
  await pasekDotahni();
  render();
}
/* Vysek starsi nez zive okno by se bez tohohle vykreslil jako prazdno —
   a to je nejhorsi mozna lez: chybejici zapis by zmizel misto aby zcervenal.
   Obe funkce si samy pamatuji, co uz stahly, takze druhe listovani tam a
   zpatky uz do databaze nesaha. */
async function pasekDotahni() {
  const konec = shiftISO(isoToday(), -(S.pasekPosun || 0));
  const zacatek = shiftISO(konec, -(PASEK_DNU - 1));
  if (zacatek >= oknoOd()) return;
  S.pasekNacita = true; render();
  try {
    await dotahniDochazku(zacatek, konec);
    await dotahniZapisyProReport(zacatek, konec);
  } catch (e) { console.warn('pasek: starsi data', e); }
  S.pasekNacita = false;
}
/* Pondeli = 1, nedele = 7. Pocita se v UTC stejne jako shiftISO — jinak by
   se pres zmenu letniho casu tyden posunul o den. */
function denVTydnu(iso) {
  const d = new Date(iso + 'T00:00:00Z').getUTCDay();
  return d === 0 ? 7 : d;
}
function mesicZkratka(m) {
  return ['', 'led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'][m] || '';
}
function denikDen(d) {
  /* Druhé ťuknutí na stejný den výběr zruší — jinak by se z něj nedalo
     odejít jinak než křížkem, který je až nahoře v nadpisu. */
  S.denikDen = (S.denikDen === d) ? null : d;
  render();
}
function pgDenik() {
  /* Pruh dnu se po prekresleni vraci tam, kde clovek byl (poprve na dnesek). */
  setTimeout(pasekScrollObnov, 0);
  const f = S.adminFilter;
  const q = (S.searchQ || '').toLowerCase();
  let rows = S.entries.filter(e => !f || e.pid === f);
  if (S.denikDen) rows = rows.filter(e => e.date === S.denikDen);
  if (q) rows = rows.filter(e => JSON.stringify([e.author, e.works, e.client, (proj(e.pid) || {}).name]).toLowerCase().includes(q));
  const fp = f ? proj(f) : null;
  return `
  <div class="strip"><h1>Zápisy v deníku</h1><span class="sp"></span>
    ${fp ? `<div class="proj"><b>${esc(fp.name)}</b><br><small>${esc(fp.cn)}</small></div>` : ''}
    <button class="btn ghost" onclick="S.printOpen=!S.printOpen;render()">🖨 TISK / PDF</button>
    <button class="btn amber" onclick="goPage('novy')">➕ PŘIDAT</button></div>
  <div class="sectabs">
    <div class="t active">📓 Zápisy v deníku</div>
    <div class="t" style="margin-left:auto;color:var(--navy)" onclick="dotahniZapisy()">${S.dotahuji ? '⏳ načítám…' : '⤓ Načíst starší'}</div>
    ${/* "Zrušit filtr stavby" tady bylo, ale schované na konci lišty a vypadalo
         jako záložka — Marco 2. 9. 2026: „když tam jdu ze stavby, tak už nemůžu
         filtrování zrušit." Ruší se teď výběrem nad páskem, který navíc rovnou
         ukazuje, na co je filtrováno. Jedno místo, ne dvě. */''}
  </div>
  <main>
    ${S.printOpen ? `
    <div class="card">
      <h3>🖨 Tisk / export deníku do PDF</h3>
      <div class="frow">
        <div><label>Stavba</label><select id="pr-p">${S.projects.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'cs')).map(p => `<option value="${p.id}" ${(f || '') === p.id ? 'selected' : ''}>${esc(p.name)} (${esc(p.cn)})</option>`).join('')}</select></div>
        <div><label>Verze</label><select id="pr-v"><option value="klient">Klientská — jen schválené zápisy</option><option value="komplet">Kompletní — vše včetně interních</option></select></div>
      </div>
      <div class="frow">
        <div><label>Od (nepovinné)</label><input type="date" id="pr-f"></div>
        <div><label>Do (nepovinné)</label><input type="date" id="pr-t"></div>
      </div>
      <div class="aprv"><button class="btn amber" onclick="printDenik()">🖨 Vygenerovat</button><span class="muted" style="align-self:center">otevře se náhled — ulož jako PDF nebo vytiskni</span></div>
    </div>` : ''}
    ${pasekDnu()}
    <div class="tablecard">
      <div class="tabletools"><div class="search"><input id="q-denik" placeholder="Hledat v záznamech" value="${esc(S.searchQ)}" oninput="S.searchQ=this.value;render()"></div>${S.denikDen ? `<span class="badge b-int" style="margin-left:8px">jen ${fmtISO(S.denikDen)} · <span class="lnk" onclick="denikDen(null)">zrušit</span></span>` : ''}</div>
      <div style="overflow-x:auto"><table>
        <tr><th>Datum</th><th>Vytvořeno</th><th>Stavba</th><th>Autor zápisu</th><th>Práce</th><th>Fotky</th><th>Osoby</th><th>Stav (klient)</th></tr>
        ${rows.map(e => { const p = proj(e.pid) || {}; return `
        <tr class="click" onclick="openDetail('${e.id}')">
          <td><span class="lnk">${fmtISO(e.date)}</span></td>
          <td class="muted">${fmtTs(e.createdAt)}</td>
          <td>${esc(p.name || '')}</td>
          <td>${esc(e.author)}</td>
          <td>🛠️ <span class="muted">${(e.works || []).length} pol.</span></td>
          <td>${(e.photos || []).length ? '📷 ' + e.photos.length : '<span class="muted">—</span>'}</td>
          <td>${e.persons ? '👥 ' + e.persons : '<span class="muted">—</span>'}</td>
          <td>${sBadge(e.status)}</td>
        </tr>`; }).join('')}
      </table></div>
      <div class="pagefoot"><span>${rows.length} záznamů</span></div>
    </div>
    <div class="note">Tok: pracovník zapíše → ⏳ čeká → vedení schválí → ✓ investor vidí na portálu.</div>
  </main>`;
}

/* ---- Detail dne ---- */
function openDetail(id) { S.detail = id; render(); }
/* ---- podpis záznamu (canvas) ---- */
window._sigPaths = [];
function sigCanvas() { return document.getElementById('sig-pad'); }
function sigRedraw() {
  const c = sigCanvas(); if (!c) return;
  const x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
  x.lineWidth = 2.2; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#16324c';
  (window._sigPaths || []).forEach(p => { if (p.length < 2) return; x.beginPath(); x.moveTo(p[0][0], p[0][1]); p.slice(1).forEach(pt => x.lineTo(pt[0], pt[1])); x.stroke(); });
}
function sigInit() {
  const c = sigCanvas(); if (!c || c._bound) { sigRedraw(); return; }
  c._bound = true;
  const pos = ev => { const r = c.getBoundingClientRect(); return [(ev.clientX - r.left) * c.width / r.width, (ev.clientY - r.top) * c.height / r.height]; };
  c.onpointerdown = ev => { ev.preventDefault(); c.setPointerCapture(ev.pointerId); window._sigPaths.push([pos(ev)]); };
  c.onpointermove = ev => { if (ev.buttons !== 1) return; ev.preventDefault(); const p = window._sigPaths[window._sigPaths.length - 1]; if (p) { p.push(pos(ev)); sigRedraw(); } };
  sigRedraw();
}
function sigClear() { window._sigPaths = []; sigRedraw(); }
async function sigSave(eid) {
  const c = sigCanvas(); if (!c || !(window._sigPaths || []).some(p => p.length > 1)) { toast('Nejdřív se podepiš'); return; }
  const jmeno = ($('#sig-name') && $('#sig-name').value.trim()) || '—';
  await db.collection('entries').doc(eid).update({ podpis: { img: c.toDataURL('image/png'), jmeno, at: isoToday() } });
  S.signFor = null; window._sigPaths = [];
  toast('Podpis uložen ✓');
}
async function sigRemove(eid) {
  await db.collection('entries').doc(eid).update({ podpis: firebase.firestore.FieldValue.delete() });
  toast('Podpis odstraněn');
}

function pgDetail() {
  const e = S.entries.find(x => x.id === S.detail);
  if (!e) { S.detail = null; return pgDenik(); }
  const p = proj(e.pid) || {};
  const pes = entriesOf(e.pid);
  return `
  <div class="strip"><span class="back" onclick="S.detail=null;render()">←</span><h1>Denní záznam</h1><span class="sp"></span>
    ${e.status === 'pending' ? `<button class="btn ok" onclick="approveEntry('${e.id}')">✓ SCHVÁLIT PRO INVESTORA</button><button class="btn dark" onclick="keepInternalEntry('${e.id}')">🔒 JEN INTERNÍ</button>` : ''}
    <button class="btn ghost sm" title="Smazat záznam" onclick="delEntry('${e.id}')">🗑</button>
    <div class="proj"><b>${esc(p.name || '')}</b><br><small>${esc(p.cn || '')} · ${esc(p.client || '')}</small></div>
  </div>
  <div class="datestrip">
    ${pes.slice().reverse().map(x => { const dc = dchipOf(x.date); return `
      <div class="dchip ${x.id === e.id ? 'active' : ''}" onclick="openDetail('${x.id}')"><small>${dc[0]}</small><b>${dc[1]}</b><span class="dot" style="background:${x.status === 'approved' ? 'var(--ok)' : x.status === 'pending' ? 'var(--wait)' : 'var(--int)'}"></span></div>`; }).join('')}
    <span class="muted" style="margin-left:auto;white-space:nowrap">📅 ${fmtISOFull(e.date)}</span>
  </div>
  <main>
    <div class="grid-detail">
      <div>
        <div class="card">
          <div class="chip-author">👷 ${esc(e.author)}${e.persons ? ' · ' + e.persons + ' os.' : ''}</div>
          ${e.weather ? `<div class="muted" style="margin:6px 0 2px">🌤 ${esc(e.weather)}</div>` : ''}
          <div style="display:flex;justify-content:space-between;align-items:center"><h3>Provedené práce</h3>${sBadge(e.status)}</div>
          ${zapisEditHtml(e)}
          <div class="inote">🔒 <b>Interní poznámka</b> <span style="font-weight:400">— investor ji nikdy neuvidí</span>
            <textarea id="int-${e.id}" style="min-height:56px;margin-top:6px" placeholder="Co nechceš, aby viděl klient…">${esc(interniPozn(e.id))}</textarea>
            <div class="aprv" style="margin-top:8px">
              <button class="btn ghost sm" onclick="saveInternal('${e.id}')">💾 Uložit</button>
              ${interniPozn(e.id) ? `<button class="btn ghost sm" onclick="delInternal('${e.id}')">🗑 Smazat</button>
              <button class="btn ghost sm" onclick="noteToTask('${e.id}')">📌 Převést na úkol</button>` : ''}
            </div>
          </div>
        </div>
        <div class="card">
          <h3>📷 Média na záznamu <span class="muted" style="font-weight:400">— klik na štítek: ⏳ čeká → ✓ klient → 🔒 interní</span></h3>
          ${(e.photos || []).length ? `<div class="photos">${e.photos.map(ph => phTile(ph, false, e.id)).join('')}</div>` : '<div class="muted" style="margin-top:8px">Média na záznamu: 0</div>'}
          ${pridatFotkyHtml(e)}
        </div>
      </div>
      <div>
        <div class="card">
          <h3>🏠 Znění pro investora</h3>
          ${e.status === 'pending'
            ? `<div class="muted" style="margin-bottom:6px">Uprav před schválením — tohle uvidí klient:</div><textarea id="ct-${e.id}">${esc(e.client)}</textarea>
              <div class="aprv"><button class="btn ok" onclick="approveEntry('${e.id}')">✓ Schválit</button><button class="btn dark" onclick="keepInternalEntry('${e.id}')">🔒 Jen interní</button></div>`
            : e.status === 'approved'
              ? `<div>${esc(e.client).replace(/\n/g, '<br>')}</div><div class="note" style="margin-top:10px">Investor tento text vidí na svém portálu ✓ ${e.approvedBy ? '· schválil(a) ' + esc(e.approvedBy) : ''}</div>
                <div class="aprv"><button class="btn ghost sm" onclick="otevriZapis('${e.id}')">✏️ Opravit znění</button>
                  <button class="btn dark sm" onclick="stahnoutZPortalu('${e.id}')">🔒 Stáhnout z portálu</button></div>`
              : `<div class="muted">Záznam je interní — investor jej nevidí.</div><div class="aprv"><button class="btn ok sm" onclick="vratKeSchvaleni('${e.id}')">↩ Vrátit ke schválení</button>
                  <button class="btn ghost sm" onclick="otevriZapis('${e.id}')">✏️ Opravit zápis</button></div>`}
        </div>
        <div class="card">
          <h3>👥 Osoby na staveništi <span class="muted" style="font-weight:400">— z docházky</span></h3>
          ${(() => { const os = attOn(e.pid, e.date); return os.length ? os.map(o => `<div class="kv"><span>${esc(o.name)}</span><b>${o.prichod || '—'} – ${o.odchod || '—'}</b></div>`).join('') : '<div class="muted">K tomuto dni není v systému docházka.</div>'; })()}
        </div>
        <div class="card">
          <h3>📎 Přílohy</h3>
          <div class="note" style="margin-top:0">Přílohy se investorovi neposílají — na portál se zrcadlí jen text pro klienta a schválené fotky, v PDF deníku se vypíše pouze název přílohy. Co má investor vidět, patří do textu zápisu nebo mezi fotky.</div>
          ${(e.attachments || []).map((a, i) => `<div class="urow" style="cursor:pointer" onclick="otevritPrilohu('${e.id}',${i})"><span>${(a.mime || '').includes('pdf') ? '📄' : '🖼'}</span><b>${esc(a.name)}</b><span class="muted" style="margin-left:auto">${a.driveId ? 'zobrazit' : a.data ? 'zobrazit' : 'čeká na odeslání'}</span></div>`).join('') || '<div class="muted">Žádné přílohy.</div>'}
          <div class="aprv"><input type="file" id="att-${e.id}" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg" onchange="addAttsToEntry('${e.id}',this.files)"></div>
        </div>
        <div class="card">
          <h3>✍ Podpis záznamu</h3>
          ${e.podpis ? `<img src="${e.podpis.img}" style="max-width:240px;border:1px solid var(--line);border-radius:6px;background:#fff"><div class="muted" style="margin-top:4px">${esc(e.podpis.jmeno)} · ${fmtISO(e.podpis.at)}</div><div class="aprv"><button class="btn ghost sm" onclick="sigRemove('${e.id}')">✕ Odstranit podpis</button></div>`
    : S.signFor === e.id ? `
            <label>Jméno podepisujícího</label><input type="text" id="sig-name" value="${esc(p.client || '')}">
            <canvas id="sig-pad" width="460" height="150" style="width:100%;max-width:460px;border:1.5px dashed #9aa7b5;border-radius:8px;background:#fff;touch-action:none;margin-top:6px"></canvas>
            <div class="aprv"><button class="btn amber sm" onclick="sigSave('${e.id}')">💾 Uložit podpis</button><button class="btn ghost sm" onclick="sigClear()">↺ Znovu</button><button class="btn ghost sm" onclick="S.signFor=null;window._sigPaths=[];render()">Zrušit</button></div>
            <div class="note">Podepiš prstem nebo myší — např. investor při kontrolním dnu. Podpis se ukáže i v PDF exportu deníku.</div>`
    : `<div class="muted">Záznam není podepsán.</div><div class="aprv"><button class="btn ghost sm" onclick="S.signFor='${e.id}';window._sigPaths=[];render()">✍ Podepsat</button></div>`}
        </div>
        <div class="card">
          <h3>ℹ️ Stavba</h3>
          <div class="kv"><span>Zakázka</span><b>${esc(p.cn || '')}</b></div>
          <div class="kv"><span>Investor</span><span>${esc(p.client || '')}</span></div>
          <div class="kv"><span>Fáze</span><span>${esc(projPhase(p) || '—')} (${projProgress(p) != null ? projProgress(p) + ' %' : 'harmonogram nezadán'})</span></div>
        </div>
      </div>
    </div>
  </main>`;
}
/* Poznamku slo drive napsat jen jednou — jakmile byla ulozena, policko zmizelo
   a nesla ani opravit, ani smazat. Ted je to normalni editovatelne pole. */
async function saveInternal(eid) {
  const t = $('#int-' + eid).value.trim();
  /* Poznamka bydli v admin-only /entries_interni (S5) — zapis samotny
     ctou vsechny role a Firestore neumi skryt jedno pole. */
  if (t) await db.collection('entries_interni').doc(eid).set({ text: t });
  else await db.collection('entries_interni').doc(eid).delete().catch(() => {});
  zapomen('int-' + eid);
  toast(t ? 'Interní poznámka uložena ✓' : 'Interní poznámka smazána');
}
async function delInternal(eid) {
  if (!await potvrd('Smazat interní poznámku?')) return;
  await db.collection('entries_interni').doc(eid).delete().catch(() => {});
  zapomen('int-' + eid);
  toast('Interní poznámka smazána');
}
async function noteToTask(eid) {
  const e = S.entries.find(x => x.id === eid);
  const pozn = interniPozn(eid);
  if (!pozn) { toast('Zápis nemá interní poznámku'); return; }
  await db.collection('tasks').add({ title: pozn.split('—')[0].trim().slice(0, 120), zadalId: S.me ? S.me.id : '', zadal: fullName(S.me || {}), pid: e.pid, respId: S.me ? S.me.id : '', resp: fullName(S.me || {}), created: isoToday(), term: shiftISO(isoToday(), 2), stav: 'nove', res: [fullName(S.me || {})], src: 'z deníku ' + fmtISO(e.date), createdAt: FV() });
  toast('Interní poznámka převedena na úkol ✓');
}

/* ---- Schvalování ---- */
function pgSchvaleni() {
  const items = pendingEntries();
  return `
  <div class="strip"><h1>Schvalování</h1><span class="sp"></span><span class="muted">${items.length} čeká</span></div>
  <main>
    ${items.length ? items.map(e => { const p = proj(e.pid) || {}; return `
      <div class="card">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:baseline">
          <h3>${esc(p.name || '')} — ${fmtISOFull(e.date)}</h3><span class="badge b-wait">⏳ čeká</span>
        </div>
        <div class="muted">Zapsal: ${esc(e.author)} · ${fmtTs(e.createdAt)}</div>
        <ul class="worklist">${(e.works || []).map(w => `<li>${esc(w)}</li>`).join('')}</ul>
        ${interniPozn(e.id) ? `<div class="inote">🔒 ${esc(interniPozn(e.id))}</div>` : ''}
        ${(e.photos || []).length ? `<div class="photos">${e.photos.map(ph => phTile(ph, false, e.id)).join('')}</div>` : ''}
        <label>Znění pro investora</label>
        <textarea id="ct-${e.id}">${esc(e.client)}</textarea>
        <div class="aprv">
          <button class="btn ok" onclick="approveEntry('${e.id}')">✓ Schválit pro investora</button>
          <button class="btn dark" onclick="keepInternalEntry('${e.id}')">🔒 Ponechat jen interní</button>
          <button class="btn ghost sm" onclick="openDetail('${e.id}')">Otevřít detail</button>
          <button class="btn ghost sm" style="color:var(--red);margin-left:auto" title="Smazat zápis (nejde vrátit)" onclick="delEntry('${e.id}')">🗑 Smazat zápis</button>
        </div>
      </div>`; }).join('')
    : `<div class="card"><div class="empty">🎉 Nic nečeká na schválení.<br><span class="muted">Nové zápisy pracovníků se objeví tady.</span></div></div>`}
    <div class="note">Zásada: investor nikdy nevidí nic neschváleného. Fotky 🔒 zůstávají navždy interní.</div>
  </main>`;
}

/* ---- Tisk / PDF export deníku ---- */
/* Naživo je jen posledni mesic (OKNO_DNU) — oficialni denik ale musi
   obsahovat celou historii stavby. Pred tiskem se proto zapisy stavby
   dotahnou z databaze (jednou za seanci; archiv je pak drzi, viz slozOkno).
   U stavby zalozene az uvnitr okna neni co dotahovat. */
S.dotazenoTisk = S.dotazenoTisk || [];
async function dotahniProTisk(pid, from) {
  if (from && from >= oknoOd()) return;             // tiskne se jen usek, ktery mame naživo
  if (S.dotazenoTisk.includes(pid)) return;
  const p = proj(pid);
  const vznik = p && p.createdAt && p.createdAt.toDate ? p.createdAt.toDate().toISOString().slice(0, 10) : null;
  if (vznik && vznik >= oknoOd()) return;           // mlada stavba — starsi zapisy mit nemuze
  S.dotahuji = true; render();
  try {
    const snap = await db.collection('entries').where('pid', '==', pid).get();
    archivujDotazene('entries', snap.docs.map(d => ({ id: d.id, ...d.data() })));
    S.dotazenoTisk.push(pid);
  } catch (e) {
    /* bez spojeni radsi tisknout s varovanim nez vubec */
    await oznam('⚠ Starší zápisy se nepodařilo načíst (' + dbErrText(e) + ').\n\nTisk obsáhne jen posledních ' + OKNO_DNU + ' dní!');
  }
  S.dotahuji = false; render();
}
async function printDenik() {
  const pid = $('#pr-p').value, verze = $('#pr-v').value, from = $('#pr-f').value, to = $('#pr-t').value;
  const p = proj(pid); if (!p) { toast('Vyber stavbu'); return; }
  /* Nove okno musi otevrit primo klik — po await by ho prohlizec zablokoval. */
  const w = window.open('', '_blank');
  if (!w) { toast('Prohlížeč zablokoval nové okno — povol vyskakovací okna'); return; }
  w.document.write('<!DOCTYPE html><meta charset="utf-8"><p style="font-family:sans-serif;color:#555">Připravuji deník…</p>');
  await dotahniProTisk(pid, from);
  let list = S.entries.filter(e => e.pid === pid);
  if (verze === 'klient') list = list.filter(e => e.status === 'approved');
  if (from) list = list.filter(e => e.date >= from);
  if (to) list = list.filter(e => e.date <= to);
  list.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  if (!list.length) { w.close(); toast('Žádné záznamy pro zvolený výběr'); return; }
  /* dochazka pro radek "Na stavenisti" u dnu pred oknem (dotahne se jednou,
     archiv ji drzi; pri selhani se jen u starych dnu radek nevypise) */
  if ((list[0].date || '') < oknoOd()) await dotahniDochazku(list[0].date, to || isoToday());
  const perioda = (from || to) ? `${from ? fmtISO(from) : '…'} – ${to ? fmtISO(to) : '…'}` : `${fmtISO(list[0].date)} – ${fmtISO(list[list.length - 1].date)}`;
  const bloky = list.map(e => `
    <div class="zaznam">
      <div class="zhead"><b>${fmtISOFull(e.date)}</b><span>${esc(e.author)}${e.persons ? ' · osob na staveništi: ' + e.persons : ''}${e.status === 'approved' ? '' : e.status === 'internal' ? ' · INTERNÍ' : ' · neschváleno'}</span></div>
      ${e.weather ? `<div class="meta">Počasí: ${esc(e.weather)}</div>` : ''}
      ${(() => { const os = attOn(e.pid, e.date); return os.length ? `<div class="meta">Na staveništi: ${os.map(o => esc(o.name) + (o.prichod || o.odchod ? ' (' + (o.prichod || '—') + '–' + (o.odchod || '—') + ')' : '')).join(', ')}</div>` : ''; })()}
      ${/* Klientska verze musi tisknout ZNENI PRO INVESTORA (e.client), ktere
            vedeni pri schvalovani vedome upravilo — ne surovy interni zapis
            party (e.works). Jinak PDF pro investora obchazi cely schvalovaci
            krok. Kompletni verze tiskne oboji. */''}
      ${verze === 'klient'
        ? `<ul>${rozdelNaVety(e.client || '').map(w => `<li>${esc(w)}</li>`).join('') || '<li class="muted">bez popisu</li>'}</ul>`
        : `<ul>${(e.works || []).map(w => `<li>${esc(w)}</li>`).join('')}</ul>`}
      ${(e.attachments || []).length && verze === 'komplet' ? `<div class="meta">Přílohy: ${e.attachments.map(a => esc(a.name)).join(', ')}</div>` : ''}
      ${e.podpis ? `<div class="zpodpis"><img src="${e.podpis.img}">podepsáno: ${esc(e.podpis.jmeno)} · ${fmtISO(e.podpis.at)}</div>` : ''}
      ${verze === 'komplet' && interniPozn(e.id) ? `<div class="interni">Interní poznámka: ${esc(interniPozn(e.id))}</div>` : ''}
      ${(e.photos || []).filter(ph => verze === 'komplet' || ph.status === 'approved').length ? `<div class="fotky">${(e.photos || []).filter(ph => verze === 'komplet' || ph.status === 'approved').map(ph => `<img src="${ph.thumb}">`).join('')}</div>` : ''}
    </div>`).join('');
  const html = `<!DOCTYPE html><html lang="cs"><head><meta charset="utf-8"><title>Stavební deník — ${esc(p.name)}</title>
  <style>
    body{font-family:Georgia,'Times New Roman',serif;color:#111;margin:40px;font-size:13px;line-height:1.45}
    h1{font-size:20px;margin:0 0 2px}h2{font-size:14px;font-weight:normal;margin:0 0 18px;color:#444}
    .hlava{display:flex;justify-content:space-between;border-bottom:3px solid #1a3c5e;padding-bottom:12px;margin-bottom:6px}
    .hlava .firma{text-align:right;font-size:11px;color:#333}
    table.info{width:100%;border-collapse:collapse;margin:10px 0 20px;font-size:12px}
    table.info td{border:1px solid #bbb;padding:5px 8px}table.info td:first-child{background:#f2f5f8;width:160px;font-weight:bold}
    .zaznam{border:1px solid #ccc;border-radius:4px;padding:10px 14px;margin-bottom:10px;page-break-inside:avoid}
    .zhead{display:flex;justify-content:space-between;border-bottom:1px solid #ddd;padding-bottom:5px;margin-bottom:6px}
    .zhead span{color:#555;font-size:11.5px}
    ul{margin:4px 0 4px 18px;padding:0}li{margin-bottom:2px}
    .interni{background:#fdf6e3;border-left:3px solid #c9a227;padding:5px 8px;margin-top:6px;font-size:12px;white-space:pre-wrap}
    .meta{font-size:11.5px;color:#555;margin:2px 0}
    .zpodpis{display:flex;align-items:center;gap:8px;margin-top:6px;font-size:11px;color:#555}.zpodpis img{height:44px;border:1px solid #ddd;border-radius:3px;background:#fff}
    .fotky{display:flex;flex-wrap:wrap;gap:5px;margin-top:7px}.fotky img{height:85px;border:1px solid #ccc;border-radius:3px}
    .podpisy{display:flex;justify-content:space-between;margin-top:50px;page-break-inside:avoid}
    .podpisy div{width:42%;border-top:1px solid #333;padding-top:6px;font-size:12px;text-align:center}
    .pata{margin-top:26px;font-size:10px;color:#777;text-align:center}
    @media print{body{margin:12mm}}
  </style></head><body>
  <div class="hlava">
    <div><h1>STAVEBNÍ DENÍK${verze === 'klient' ? '' : ' — kompletní interní verze'}</h1><h2>${esc(p.name)} · zakázka ${esc(p.cn || '')}</h2></div>
    <div class="firma"><b>Rekonstrukce Vrána s.r.o.</b><br>IČ: 198 53 572<br>Ještědská 121, Kunratice, 148 00 Praha 4<br>tel. 702 111 001 · info@rekovrana.cz</div>
  </div>
  <table class="info">
    <tr><td>Stavba / adresa</td><td>${esc(p.address || '')}</td></tr>
    <tr><td>Investor</td><td>${esc(p.client || '')}</td></tr>
    <tr><td>Typ stavby</td><td>${esc(p.type || '')}</td></tr>
    <tr><td>Období</td><td>${perioda} · ${list.length} denních záznamů</td></tr>
  </table>
  ${bloky}
  <div class="podpisy"><div>za zhotovitele<br>(Rekonstrukce Vrána s.r.o.)</div><div>za objednatele<br>(${esc(p.client || 'investor')})</div></div>
  <div class="pata">Vygenerováno ze systému Deník staveb Rekonstrukce Vrána · ${fmtISOFull(isoToday())}</div>
  <script>window.addEventListener('load',()=>setTimeout(()=>window.print(),400))<\/script>
  </body></html>`;
  w.document.open(); w.document.write(html); w.document.close();
}

/* ---- Nový záznam (admin) ---- */
function pgNovy() {
  return `
  <div class="strip"><span class="back" onclick="goPage('denik')">←</span><h1>Nový denní záznam</h1><span class="sp"></span></div>
  <main style="max-width:640px">
    <div class="card">
      <label>Stavba</label>
      <select id="np" onchange="S.novyPid=this.value;S.fsPick=new Set();render()">${S.projects.filter(p => p.active).map(p => `<option value="${p.id}" ${p.id === S.novyPid ? 'selected' : ''}>${esc(p.name)} (${esc(p.cn)})</option>`).join('')}</select>
      <label>Autor zápisu</label>
      <select id="na">${S.users.filter(u => u.active !== false && u.typ && (u.typ.teren || u.typ.kanc || u.typ.sub)).map(u => `<option ${S.me && u.id === S.me.id ? 'selected' : ''}>${esc(fullName(u))}</option>`).join('')}</select>
      <label>Datum zápisu</label><input type="date" id="nd" value="${S.novyDen || isoToday()}" max="${isoToday()}" onchange="S.novyDen=this.value;render()">
      <label>Provedené práce</label>
      <textarea id="nt" placeholder="Každá věta / řádek = jedna odrážka zápisu…"></textarea>
      <label>Fotky</label>
      <input type="file" id="nph" accept="image/*" multiple onchange="processPhotos(this.files)">
      <div class="photos">${S.draftPhotos.map((p, i) => `<div class="ph"><img src="${p.thumb}"><span class="del" onclick="S.draftPhotos.splice(${i},1);render()">✕</span><small>${esc(p.label)}</small></div>`).join('')}</div>
      ${fsNabidkaHtml(($('#np') && $('#np').value) || S.novyPid || (S.projects.filter(p => p.active)[0] || {}).id, ($('#nd') && $('#nd').value) || S.novyDen || isoToday(), S.draftPhotos.length)}
      <label>Přílohy (PDF, dokumenty)</label>
      <input type="file" id="natt" accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg" multiple onchange="processAtts(this.files)">
      ${(S.draftAtts || []).length ? `<div style="margin-top:6px">${S.draftAtts.map((a, i) => `<div class="urow"><span>📎</span><b>${esc(a.name)}</b><span class="lnk" style="margin-left:auto" onclick="S.draftAtts.splice(${i},1);render()">✕</span></div>`).join('')}</div>` : ''}
      <div class="aprv"><button class="btn amber" id="save-entry" onclick="submitNew()">💾 ULOŽIT ZÁZNAM</button><span class="muted" style="align-self:center">→ zařadí se do fronty schvalování</span></div>
    </div>
  </main>`;
}
async function submitNew() {
  // pocet osob se nezadava — bere se z dochazky (zadani 25. 8.)
  const pid = $('#np').value, author = $('#na').value, txt = $('#nt').value.trim();
  const date = $('#nd') ? ($('#nd').value || isoToday()) : isoToday();
  if (!pid) { toast('Není vybraná stavba'); return; }
  if (date > isoToday()) { toast('Datum zápisu nemůže být v budoucnosti'); return; }
  if (!txt && !S.draftPhotos.length && !S.fsPick.size) { toast('Napiš text nebo přidej fotku'); return; }
  $('#save-entry').disabled = true;
  await addEntry(pid, author, txt, null, date);
  zapomen('nt'); S.novyDen = null; S.novyPid = null;
  goPage('denik'); toast(date === isoToday() ? 'Zápis odeslán ✓ Čeká na schválení.' : 'Zápis za ' + fmtISO(date) + ' odeslán ✓ Čeká na schválení.');
}

/* ---- Organizace — docházka ---- */

/* Kdy je odchylka OBVINENI a kdy jen nepresne mereni.
   Telefon umi vratit polohu z wifi nebo ze site — ta byva klidne kilometry
   vedle a aplikace to pak ukazovala jako "podezrela GPS". Mereni, ktere si
   samo pripousti vetsi chybu, nez je povolena odchylka, nedokazuje nic.
   Stara data presnost ulozenou nemaji — u tech se nic nemeni. */
function gpsPresnostOk(a) {
  return !a || a.gpsPresnost == null || a.gpsPresnost <= (CFG.gpsTolerance || 100);
}
function gpsPodezrela(a) {
  return !!a && a.gps > (CFG.gpsTolerance || 100) && gpsPresnostOk(a) && !a.gpsProvereno;
}
/* O kolik minut pozdeji zaznam dorazil na server, nez jaky cas nese.
   Cas pichnuti je z hodin telefonu; createdAt dava server. Velky rozdil
   znamena bud den bez signalu, nebo prestavene hodiny — pozna to az clovek,
   ale videt to byt musi. */
function attZpozdeniMin(a) {
  if (!a || a.manual || !a.createdAt || !a.createdAt.seconds || !a.date || !a.time) return 0;
  const t = new Date(a.date + 'T' + (a.time.length < 5 ? '0' + a.time : a.time) + ':00').getTime();
  return isNaN(t) ? 0 : Math.round((a.createdAt.seconds * 1000 - t) / 60000);
}
/* Stitky o puvodu pichnuti do bunky s casem. */
const FOTO_JEN_KAMERA_OD = '2026-12-02';
function attPuvodHtml(a) {
  if (!a || a.manual || (a.akce !== 'Příchod' && a.akce !== 'Odchod')) return '';
  let h = '';
  const zp = attZpozdeniMin(a);
  if (zp > 30) h += `<br><span class="badge b-red" title="Čas je z hodin telefonu, na server záznam dorazil až ${zp >= 120 ? 'o ' + Math.round(zp / 60) + ' h' : 'o ' + zp + ' min'} později. Buď byl telefon bez signálu, nebo měl přestavené hodiny.">⏱ na server až za ${zp >= 120 ? Math.round(zp / 60) + ' h' : zp + ' min'}</span>`;
  if (a.fotoZdroj === 'kamera') h += `<br><span class="muted" style="font-size:10.5px" title="${esc([a.fotoKamera, a.zarizeni].filter(Boolean).join(' · '))}">📷 živě z kamery</span>`;
  else if (a.selfie && a.date >= FOTO_JEN_KAMERA_OD) h += '<br><span class="badge b-red" title="Fotka nepřišla z živé kamery — telefon ještě jede na staré verzi Deníku, kde šla nahrát i z galerie.">⚠ stará verze appky</span>';
  return h;
}
/* Jedno misto, kde se kresli bunka "GPS odchylka" — tabulka i nastenka. */
function gpsBunka(a) {
  const TOL = CFG.gpsTolerance || 100;
  /* „bez GPS" bylo sede a nenapadne — clovek s vypnutou polohou tak mesic
     prochazel bez povsimnuti. Kdyz stavba GPS ma a pichnuti z telefonu
     polohu nenese, je to cervene. Rucni zaznamy vedeni a pauzy polohu nemaji. */
  if (a.gps == null) {
    const maBytPoloha = !a.manual && (a.akce === 'Příchod' || a.akce === 'Odchod') && !!((proj(a.pid) || {}).gps);
    return maBytPoloha ? '<b style="color:var(--red)" title="Stavba má GPS, ale telefon polohu nedal — vypnutá nebo zakázaná poloha.">⚠ bez polohy</b>' : '<span class="muted">bez GPS</span>';
  }
  const odch = Math.round(a.gps).toLocaleString('cs');
  if (a.gps <= TOL) return `<span class="muted">${odch} m</span>`;
  if (!gpsPresnostOk(a)) return `<span class="muted" title="Telefon polohu jen odhadl (z wifi nebo ze sítě), ne z GPS. Odchylka ${odch} m z toho nic nedokazuje.">poloha nepřesná (±${Math.round(a.gpsPresnost).toLocaleString('cs')} m)</span>`;
  const mapa = a.poloha ? ` <span class="lnk" title="Ukázat na mapě, kde byl telefon" onclick="event.stopPropagation();attMapa('${a.id}')">🗺</span>` : '';
  if (a.gpsProvereno) return `<span class="muted" title="Prověřil(a) ${esc(a.gpsProvereno.kdo || '')}">${odch} m · ✓ prověřeno</span>${mapa}`;
  return `<b style="color:var(--red)">⚠ ${odch} m</b>${mapa}`;
}
/* Mapa k odchylce: stavba (kruh povolene odchylky) a misto, kde telefon
   pichnul. Jen u zaznamu, ktere polohu maji (od 26. 10. 2026). */
function attMapa(id) {
  const a = S.attendance.find(x => x.id === id); if (!a || !a.poloha) return;
  const p = proj(a.pid); const tol = (p && p.gps && p.gps.tol) || CFG.gpsTolerance || 100;
  modal(`<h3>🗺 Kde byl telefon</h3>
    <div class="muted" style="font-size:13px">${esc(a.userName || '')} · ${a.akce} ${fmtISO(a.date)} ${a.time || ''} · <b style="color:${a.gps > tol ? 'var(--red)' : 'inherit'}">${Math.round(a.gps || 0).toLocaleString('cs')} m</b> od stavby${a.gpsPresnost != null ? ` · přesnost měření ±${a.gpsPresnost} m` : ''}</div>
    <div class="mapreal" id="att-mapa" style="height:320px;margin-top:10px"></div>
    <div class="muted" style="font-size:12px;margin-top:6px">🔵 stavba a kruh ${tol} m · 🔴 telefon při píchnutí${a.gpsPresnost > tol ? ' · bledý kruh = nejistota měření' : ''}</div>
    <div class="aprv"><a class="btn ghost sm" target="_blank" href="https://mapy.cz/zakladni?q=${a.poloha.lat}%2C${a.poloha.lng}">Mapy.cz</a><button class="btn dark" onclick="closeModal()">Zavřít</button></div>`);
  setTimeout(() => {
    const el = document.getElementById('att-mapa'); if (!el || typeof L === 'undefined') return;
    const map = L.map(el, { scrollWheelZoom: false });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
    const body = [[a.poloha.lat, a.poloha.lng]];
    L.circleMarker([a.poloha.lat, a.poloha.lng], { radius: 8, color: '#c0392b', fillColor: '#c0392b', fillOpacity: .9 }).addTo(map).bindTooltip('telefon');
    if (a.gpsPresnost) L.circle([a.poloha.lat, a.poloha.lng], { radius: a.gpsPresnost, color: '#c0392b', weight: 1, fillOpacity: .06 }).addTo(map);
    if (p && p.gps && p.gps.lat) {
      L.circleMarker([p.gps.lat, p.gps.lng], { radius: 8, color: '#1a3c5e', fillColor: '#1a3c5e', fillOpacity: .9 }).addTo(map).bindTooltip(esc(p.name || 'stavba'));
      L.circle([p.gps.lat, p.gps.lng], { radius: tol, color: '#1a3c5e', weight: 1, fillOpacity: .08 }).addTo(map);
      L.polyline([[p.gps.lat, p.gps.lng], [a.poloha.lat, a.poloha.lng]], { color: '#6b7a8a', weight: 2, dashArray: '4 4' }).addTo(map);
      body.push([p.gps.lat, p.gps.lng]);
    }
    map.fitBounds(L.latLngBounds(body).pad(0.35), { maxZoom: 18 });
    setTimeout(() => map.invalidateSize(), 80);
  }, 0);
}
/* Podezrelou polohu musi jit odbavit. Driv sla jen opravit nebo smazat —
   a cervene cislo v listě svitilo dal cely mesic, takze prestalo cokoli
   znamenat. Zaznam zustava, jen zesedne a vypadne z pocitadla. */
async function attGpsProvereno(id) {
  const a = S.attendance.find(x => x.id === id); if (!a) return;
  if (!await potvrd('Označit polohu jako prověřenou?\n\n' + (a.userName || '?') + ' — ' +
               fmtISO(a.date) + ' ' + a.time + '\n\nZáznam zůstane, jen přestane svítit červeně a zmizí z počítadla.')) return;
  try {
    await db.collection('attendance').doc(id).update({
      gpsProvereno: { kdo: fullName(S.me || {}), kdy: new Date().toISOString() }
    });
    toast('Prověřeno ✓');
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
function pgOrganizace() {
  const TOL = CFG.gpsTolerance || 100;
  const f = S.orgFilter;
  let rows = S.attendance.slice();
  /* Zaznam dochazky "ceka na schvaleni" uz neexistuje — schvalovani se
     prestehovalo do /zadosti (pracovnik posle zadost, vedeni ji promeni
     v zaznam). Filtr na schvaleno===false proto zmizel, byl vzdycky prazdny
     a tabulka pod cislem v zalozce ukazovala 0 zaznamu. */
  if (f === 'gps') rows = rows.filter(gpsPodezrela);
  // filtr podle pracovníka a projektu
  if (S.orgUser) rows = rows.filter(a => a.userDocId === S.orgUser);
  if (S.orgProj) rows = rows.filter(a => a.pid === S.orgProj);
  const attIds = new Set(S.attendance.map(a => a.userDocId));
  const filtUsers = S.users.filter(u => (u.typ && u.typ.teren) || attIds.has(u.id))
    .sort((a, b) => fullName(a).localeCompare(fullName(b), 'cs'));
  return `
  <div class="strip"><h1>Organizace — Záznamy docházky</h1><span class="sp"></span>
    <button class="btn amber" onclick="S.attFormOpen=!S.attFormOpen;render()">➕ PŘIDAT PRACOVNÍ DEN</button></div>
  <div class="sectabs">
    <div class="t ${f === 'vse' ? 'active' : ''}" onclick="S.orgFilter='vse';render()">🗂 Všechny záznamy</div>
    <div class="t ${f === 'gps' ? 'active' : ''}" onclick="S.orgFilter='gps';render()">📍 Podezřelá GPS (${S.attendance.filter(gpsPodezrela).length})</div>
    <div class="t ${f === 'zadosti' ? 'active' : ''}" onclick="S.orgFilter='zadosti';render()">🕗 Žádosti o doplnění (${cekajiciZadosti().length})</div>
    <div class="t ${f === 'subi' ? 'active' : ''}" onclick="S.orgFilter='subi';render()">🧰 Subdodavatelé (${S.hlaseni.length})</div>
  </div>
  ${f === 'subi' ? `<main>
    <div class="tablecard"><table>
      <tr><th>Datum</th><th>Příchod</th><th>Odchod</th><th>Doba</th><th>Subdodavatel</th><th>Stavba</th><th>Lidí</th><th>Činnost</th><th></th></tr>
      ${S.hlaseni.map(h => `<tr>
        <td>${fmtISO(h.date)}</td><td>${h.prichod || h.time || ''}</td>
        <td>${h.odchod || '<span class="badge b-wait">na stavbě</span>'}</td>
        <td>${h.odchod ? dobaText(h.prichod || h.time, h.odchod) : (h.date === isoToday() ? dobaText(h.prichod || h.time) + '…' : '<b style="color:var(--red)">bez odchodu</b>')}</td>
        <td><span class="uav" style="margin-right:6px">${ini(userById(h.userDocId) || { jmeno: h.userName })}</span>${esc(h.userName || '')}</td>
        <td>${esc((proj(h.pid) || {}).name || '')}</td>
        <td style="text-align:center"><b>${h.pocet || 1}</b></td>
        <td>${esc(h.cinnost || '')}${h.zaznam ? `<br><span class="muted" title="${esc(h.zaznam)}">📝 ${esc(h.zaznam.slice(0, 60))}${h.zaznam.length > 60 ? '…' : ''}</span>` : ''}</td>
        <td><span class="lnk" onclick="subSmazatHlaseni('${h.id}')">✕</span></td>
      </tr>`).join('') || '<tr><td colspan="9"><div class="empty">Zatím žádná hlášení. Subdodavatelé je zapisují ve svém vchodu.</div></td></tr>'}
    </table></div>
    <div class="note">Hlášení přítomnosti od subdodavatelů — kdo, kde, s kolika lidmi a co dělali. Podklad pro měsíční kontrolu fakturace. Hodiny se z nich nepočítají.</div>
  </main>` : `<main>
    ${cekajiciZadosti().length ? `
    <div class="card" style="border:2px solid var(--amber)">
      <h3>🕗 Žádosti od party — doplnění zapomenutého odchodu (${cekajiciZadosti().length})</h3>
      <div class="note" style="margin-top:0">Do docházky se nic nezapsalo. Zápis vznikne až tím, že žádost schválíš.</div>
      ${cekajiciZadosti().map(z => `
        <div class="urow" style="align-items:flex-start;padding:11px 4px">
          <span class="uav" style="margin-top:2px">${ini(userById(z.userDocId) || { jmeno: z.userName })}</span>
          <div style="flex:1">
            <b>${esc(z.userName || '')}</b> — odchod <b>${fmtISO(z.date)} v ${esc(z.time)}</b>
            ${z.pauza ? ` <span class="badge b-int">pauza ${z.pauza} min</span>` : ''}
            <br><span class="muted">${esc((proj(z.pid) || {}).name || '')} · příchod byl ${fmtISO(z.prichodDate || z.date)} v ${esc(z.prichodTime || '?')}</span>
            ${z.poznamka ? `<br><span class="muted">„${esc(z.poznamka)}"</span>` : ''}
          </div>
          <span style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn ok sm" onclick="zadostSchvalit('${z.id}')">✓ Schválit a zapsat</button>
            <button class="btn red sm" onclick="zadostZamitnout('${z.id}')">✕ Zamítnout</button>
          </span>
        </div>`).join('')}
    </div>` : ''}
    ${f === 'zadosti' && !cekajiciZadosti().length ? `
    <div class="card">
      <h3>🕗 Žádosti o doplnění</h3>
      <div class="empty">Žádná žádost nečeká. Když někdo z party zapomene píchnout odchod a doplní ho z mobilu, objeví se to tady.</div>
    </div>` : ''}
    ${S.attFormOpen ? `
    <div class="card">
      <h3>➕ Přidat pracovní den (ručně — když pracovník zapomene)</h3>
      <div class="frow">
        <div><label>Terénní pracovník</label><select id="at-u">${S.users.filter(u => ((u.typ && u.typ.teren) || delaNaHodiny(u)) && u.active !== false).map(u => `<option value="${u.id}">${esc(fullName(u))}</option>`).join('')}</select></div>
        <div><label>Stavba</label><select id="at-p">${S.projects.filter(p => p.active).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
      </div>
      <div class="frow">
        <div><label>Činnost</label><select id="at-a"><option>Příchod</option><option>Odchod</option></select></div>
        <div><label>Datum a čas</label><div class="frow"><input type="date" id="at-d" value="${isoToday()}"><input type="time" id="at-t" value="07:00"></div></div>
      </div>
      <label>Pauza na oběd (minuty)</label>
      <input type="number" id="at-pauza" value="0" min="0" max="240" step="5" style="max-width:140px">
      <div class="note">Zadává se u odchodu. Odečte se od odpracovaných hodin za ten den. <b>Vyplněné číslo přebíjí pauzu z časovače</b> — když si ten den pracovník pauzu ťukal v mobilu, počítá se tvoje hodnota, ne jeho. Nula = nechat pauzu z časovače.</div>
      <div class="aprv"><button class="btn amber" onclick="addAtt()">💾 ULOŽIT</button><span class="muted" style="align-self:center">označí se „opraveno administrátorem"</span></div>
    </div>` : ''}
    <div class="card">
      <div class="frow">
        <div><label>Filtr — pracovník</label><select onchange="S.orgUser=this.value;S.orgZobrazeno=ORG_STRANKA;render()">
          <option value="">Všichni pracovníci</option>
          ${filtUsers.map(u => `<option value="${u.id}" ${S.orgUser === u.id ? 'selected' : ''}>${esc(fullName(u))}</option>`).join('')}
        </select></div>
        <div><label>Filtr — stavba</label><select onchange="S.orgProj=this.value;S.orgZobrazeno=ORG_STRANKA;render()">
          <option value="">Všechny stavby</option>
          ${S.projects.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'cs')).map(p => `<option value="${p.id}" ${S.orgProj === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select></div>
      </div>
      ${(S.orgUser || S.orgProj) ? `<div class="aprv"><button class="btn ghost sm" onclick="S.orgUser='';S.orgProj='';S.orgZobrazeno=ORG_STRANKA;render()">✕ Zrušit filtr</button><span class="muted" style="align-self:center">zobrazeno ${rows.length} z ${S.attendance.length} záznamů</span></div>` : ''}
    </div>
    <div class="tablecard">
      <div style="overflow-x:auto"><table>
        <tr><th>Terénní pracovník</th><th>Činnost</th><th>Na stavbě</th><th>Datum a čas</th><th>GPS odchylka</th><th>Foto</th><th></th></tr>
        ${rows.slice(0, S.orgZobrazeno || ORG_STRANKA).map(a => { const u = userById(a.userDocId) || { jmeno: a.userName || '?', prijmeni: '' }; return `
        <tr${a.gpsProvereno ? ' style="opacity:.62"' : ''}>
          <td><span class="uav" style="margin-right:6px">${ini(u)}</span>${jmenoOdkaz(u)}</td>
          <td><span class="badge ${a.akce === 'Příchod' ? 'b-ok' : 'b-int'}">${a.akce}</span></td>
          <td>${esc((proj(a.pid) || {}).name || a.projName || '')}</td>
          <td>${fmtISO(a.date)} ${a.time}${a.pauza ? `<br><span class="badge b-int" title="Pauzu zadalo ručně vedení — přebíjí pauzu z časovače v mobilu.">🥪 pauza ${a.pauza} min · ručně</span>` : ''}${a.upraveno ? `<br><span class="badge b-wait" title="${esc(a.upraveno.duvod || '')}">✏️ opraveno — ${esc(a.upraveno.kdo || '')}</span>` : ''}${a.zapsal ? `<br><span class="badge b-wait">✍ zapsalo vedení — ${esc(a.zapsal.kdo || '')}</span>` : ''}${attPuvodHtml(a)}</td>
          <td>${gpsBunka(a)}</td>
          <td>${a.selfie ? `<img src="${a.selfie}" style="width:34px;height:34px;border-radius:50%;object-fit:cover;cursor:pointer" onclick="openPhoto('${a.selfieDriveId || ''}','ověřovací foto — ${esc(a.userName || '')}',this.parentElement)">` : a.manual ? '<span class="badge b-wait">admin</span>' : '<b style="color:var(--red)">chybí</b>'}</td>
          <td style="white-space:nowrap">
            ${gpsPodezrela(a) ? `<button class="btn ok sm" title="Poloha je v pořádku — odbavit" onclick="attGpsProvereno('${a.id}')">✓ Prověřeno</button>` : ''}
            <button class="btn ghost sm" title="Opravit" onclick="attUpravitForm('${a.id}')">✏️</button>
            <button class="btn ghost sm" title="Smazat" onclick="attSmazat('${a.id}')">🗑</button>
          </td>
        </tr>`; }).join('') || `<tr><td colspan="7"><div class="empty">${
          f === 'gps' ? 'Žádná podezřelá GPS — všechna píchnutí sedí na stavbu, nebo jsi je už prověřil ✓'
          : (S.orgUser || S.orgProj) ? 'Tomuto filtru neodpovídá žádný záznam. Zruš ho tlačítkem ✕ o kus výš.'
          : 'Zatím žádné záznamy docházky. Objeví se tu, jakmile si někdo z party píchne příchod.'}</div></td></tr>`}
      </table></div>
      <div class="pagefoot"><span>${Math.min(rows.length, S.orgZobrazeno || ORG_STRANKA)} z ${rows.length} záznamů</span>
        ${rows.length > (S.orgZobrazeno || ORG_STRANKA)
          ? `<button class="btn ghost sm" onclick="S.orgZobrazeno=(S.orgZobrazeno||ORG_STRANKA)+ORG_STRANKA;render()">⤓ Zobrazit dalších ${Math.min(ORG_STRANKA, rows.length - (S.orgZobrazeno || ORG_STRANKA))}</button>` : ''}</div>
    </div>
    <div class="note">GPS nad povolenou odchylku (${TOL} m) se hlásí ⚠ — ale jen tehdy, když telefon polohu opravdu změřil. Když ji jen odhadl ze sítě, píše se „poloha nepřesná" a za podezřelou se to nepočítá. Odchylku, kterou jsi prověřil tlačítkem <b>✓ Prověřeno</b> (dotaz potvrdíš i Enterem, Escape ho zruší), zešedne a zmizí z počítadla. Záznam jde <b>✏️ opravit</b> nebo <b>🗑 smazat</b> — u opravy se uloží kdo, kdy a proč, ať je to při sporu o výplatu dohledatelné. Měsíční kontrolu hodin najdeš v záložce Reporty.</div>
  </main>`}`;
}
/* POZOR na authUid: rozhoduje o tom, komu se zaznam v mobilu ZOBRAZI.
   Drive se sem psalo uid toho, kdo zaznam pridal (tedy vedeni), takze oprava
   se k pracovnikovi nikdy nedostala — jeho telefon dal tvrdil "jsi v praci"
   a rano nesel pichnout prichod. Musi to byt uid toho, KOHO se zaznam tyka. */
function authUidOsoby(u) { return (u && u.uid) || (S.authUser ? S.authUser.uid : ''); }
async function addAtt() {
  const userDocId = $('#at-u').value, pid = $('#at-p').value, akce = $('#at-a').value;
  const date = $('#at-d').value || isoToday(), time = $('#at-t').value || '07:00';
  const pauza = Math.max(0, parseInt(($('#at-pauza') || {}).value, 10) || 0);
  const u = userById(userDocId);
  if (!u) { toast('Vyber pracovníka'); return; }
  if (!u.uid) toast('⚠ Pracovník zatím nemá přihlášení — v jeho mobilu se záznam ukáže až potom');
  await db.collection('attendance').add({
    userDocId, userName: fullName(u), authUid: authUidOsoby(u), akce, pid, date, time,
    gps: null, selfie: null, manual: true, schvaleno: true, pauza,
    zapsal: { kdo: fullName(S.me || {}), kdy: new Date().toISOString() }, createdAt: FV()
  });
  S.attFormOpen = false; toast('Záznam přidán (opraveno administrátorem)'); render();
}

/* Opravy dochazky. Kazda zmena nese stopu (kdo, kdy) — u evidence hodin
   musi byt dohledatelne, kdo do zaznamu sahnul. */
function attUpravitForm(id) {
  const a = S.attendance.find(x => x.id === id); if (!a) return;
  const u = userById(a.userDocId) || {};
  modal(`<h3>✏️ Opravit záznam docházky</h3>
    <div class="note" style="margin-top:0">${esc(fullName(u) || a.userName || '?')} ·
      původně <b>${esc(a.akce)}</b> ${fmtISO(a.date)} ${esc(a.time)}</div>
    <div class="frow">
      <div><label>Činnost</label><select id="ae-a">
        ${/* Pauzovy zaznam se opravou nesmi tise zmenit na Prichod (drive tu
            byly jen Prichod/Odchod a u Pauzy nebylo nic selected → ulozil se
            Prichod a pauza se prestala odecitat). Nabizi se proto jen dvojice
            akci stejneho druhu a skutecna akce je predvybrana. */''}
        ${(a.akce === 'Pauza' || a.akce === 'Konec pauzy' ? ['Pauza', 'Konec pauzy'] : ['Příchod', 'Odchod']).map(x => `<option ${a.akce === x ? 'selected' : ''}>${x}</option>`).join('')}
      </select></div>
      <div><label>Stavba</label><select id="ae-p">
        ${S.projects.map(p => `<option value="${p.id}" ${p.id === a.pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></div>
    </div>
    <div class="frow">
      <div><label>Datum</label><input type="date" id="ae-d" value="${esc(a.date || isoToday())}"></div>
      <div><label>Čas</label><input type="time" id="ae-t" value="${esc(String(a.time || '07:00').split(':').map((x, i) => i === 0 ? String(x).padStart(2, '0') : x).join(':'))}"></div>
    </div>
    <label>Pauza na oběd (minuty)</label>
    <input type="number" id="ae-pauza" value="${a.pauza || 0}" min="0" max="240" step="5" style="max-width:140px">
    <div class="note" style="margin-top:6px">Vyplněné číslo <b>přebíjí pauzu z časovače</b> za ten den. Nula = nechat, co naťukal pracovník v mobilu.${
      S.attendance.some(x => x.userDocId === a.userDocId && x.date === a.date && (x.akce === 'Pauza' || x.akce === 'Konec pauzy'))
        ? ' <b style="color:var(--red)">Pozor: ' + fmtISO(a.date) + ' už pauza z časovače existuje — vyplněním ji přepíšeš.</b>' : ''}</div>
    <label>Důvod opravy (uvidí ho vedení u záznamu)</label>
    <input type="text" id="ae-duvod" placeholder="např. zapomněl píchnout odchod, nahlásil telefonem">
    <div class="aprv">
      <button class="btn amber" onclick="attUlozit('${id}')">💾 Uložit opravu</button>
      <button class="btn ghost" onclick="closeModal()">Zrušit</button>
    </div>`);
}
async function attUlozit(id) {
  const a = S.attendance.find(x => x.id === id); if (!a) return;
  const t = $('#ae-t').value || '07:00';
  const u = userById(a.userDocId);
  const zmeny = {
    akce: $('#ae-a').value, pid: $('#ae-p').value,
    date: $('#ae-d').value || isoToday(), time: t,
    pauza: Math.max(0, parseInt($('#ae-pauza').value, 10) || 0),
    upraveno: { kdo: fullName(S.me || {}), kdy: new Date().toISOString(), duvod: $('#ae-duvod').value.trim() }
  };
  // spravi i stare zaznamy, ktere se pracovnikovi v mobilu nezobrazovaly
  if (u && u.uid && a.authUid !== u.uid) zmeny.authUid = u.uid;
  try {
    await db.collection('attendance').doc(id).update(zmeny);
    closeModal(); toast('Záznam opraven ✓');
  } catch (e) { toast('Oprava se nepovedla: ' + dbErrText(e)); }
}
/* attSchvalit / attZamitnout tu byvaly, ale nemely co schvalovat: zaznam
   dochazky se schvaleno===false uz zadne misto v aplikaci nevyrobi.
   Schvalovani zije v /zadosti — viz zadostSchvalit a zadostZamitnout. */
async function attSmazat(id) {
  const a = S.attendance.find(x => x.id === id); if (!a) return;
  const u = userById(a.userDocId) || {};
  if (!await potvrd('Opravdu smazat tento záznam?\n\n' + (fullName(u) || a.userName || '?') + ' — ' +
               a.akce + ' ' + fmtISO(a.date) + ' ' + a.time + '\n\nSmazání nejde vrátit zpět.')) return;
  try { await db.collection('attendance').doc(id).delete(); toast('Záznam smazán ✓'); }
  catch (e) { toast('Smazání se nepovedlo: ' + dbErrText(e)); }
}

/* ---- Úkoly ----
   Prestavba 26. 10. 2026 (zadani Marca, odsouhlaseny nahled): misto tabulky
   karty ve skupinach „Po terminu / Moje / Ostatni / Hotove", stav se prepina
   primo na karte, novy ukol a sablony jsou okna (neodsouvaji seznam).
   Na telefonu se karta preskladava (CSS .uk-*), prepinac stavu nahrazuje
   jeden stitek s vyberem. */
function pgUkoly() {
  const v = S.ukolyView;
  /* okna „novy ukol" a „sablony" se oteviraji podle stavu, at funguji i
     odkazy odjinud (stavba, odpoved -> novy ukol) */
  setTimeout(() => {
    if (S.taskFormOpen && !ukolModalOtevren('novy')) ukolModal('novy');
    else if (S.tplOpen && !ukolModalOtevren('sablony')) ukolModal('sablony');
  }, 0);
  return `
  <div class="strip"><h1>Úkoly</h1><span class="sp"></span>
    <button class="btn ${v === 'seznam' ? 'amber' : 'ghost'} sm uk-prepinac" onclick="S.ukolyView='seznam';render()">≡ SEZNAM</button>
    <button class="btn ${v === 'kanban' ? 'amber' : 'ghost'} sm uk-prepinac" onclick="S.ukolyView='kanban';render()">▦ KANBAN</button>
    <button class="btn ghost sm uk-prepinac" onclick="S.tplOpen=true;render()">📋 ŠABLONY</button>
    <button class="btn amber" onclick="S.taskFormOpen=true;render()">➕ PŘIDAT</button></div>
  <main>
    ${ukolyNastrojeHtml()}
    ${v === 'seznam' ? ukolySeznam() : ukolyKanban()}
    <div class="note">Úkoly po termínu se eskalují na nástěnku s tlačítky Hotovo / +3 dny. Interní poznámky z deníku jdou převést na úkol jedním klikem.</div>
  </main>`;
}
function sablonyModalHtml() {
  const tpls = S.tasks.filter(t => t.stav === 'sablona');
  return `<h3 data-ukol="sablony">📋 Šablony úkolů</h3>
      ${tpls.map(tp => `<div class="urow"><span>📋</span><b>${esc(tp.title)}</b><span class="muted" style="margin-left:auto">${(tp.items || []).length} úkolů</span><span class="lnk" style="font-size:11px;margin-left:10px" onclick="smazSablonu('${tp.id}')">✕ smazat</span></div>`).join('') || '<div class="muted">Zatím žádné šablony.</div>'}
      ${tpls.length ? `<div class="formsec"><h4>▶ Aplikovat šablonu na stavbu</h4>
        <div class="frow">
          <div><label>Šablona</label><select id="tp-s">${tpls.map(tp => `<option value="${tp.id}">${esc(tp.title)}</option>`).join('')}</select></div>
          <div><label>Stavba</label><select id="tp-p">${S.projects.filter(p => p.active).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
        </div>
        <div class="frow">
          <div><label>Začátek (den 0)</label><input type="date" id="tp-d" value="${isoToday()}"></div>
          <div><label>Odpovědná osoba</label><select id="tp-r"><option value="">— vyber, komu —</option>${lideProUkoly().map(u => `<option value="${u.id}">${esc(fullName(u))}</option>`).join('')}</select></div>
        </div>
        <div class="aprv"><button class="btn amber sm" onclick="tplApply()">▶ Vytvořit úkoly</button></div>
      </div>` : ''}
      <div class="formsec"><h4>➕ Nová šablona</h4>
        <label>Název šablony</label><input type="text" id="tp-n" placeholder="Předání bytu">
        <label>Úkoly — jeden na řádek, volitelně „| +dny" (termín ode dne aplikace)</label>
        <textarea id="tp-i" placeholder="Fotodokumentace předání | +0&#10;Revize elektro — protokol | +3&#10;Podepsat předávací protokol | +5"></textarea>
        <div class="aprv"><button class="btn amber sm" onclick="tplSave()">💾 Uložit šablonu</button></div>
      </div>
      <div class="aprv"><button class="btn dark" onclick="closeModal()">Zavřít</button></div>`;
}
function novyUkolModalHtml() {
  return `<h3 data-ukol="novy">➕ Nový úkol</h3>
      <label>Nadpis *</label><input type="text" id="tk-t" placeholder="Co je potřeba udělat" value="${esc((S.ukolPredloha || {}).title || '')}">
      <label>Popis (nepovinný) <span class="muted" style="text-transform:none;font-weight:400">— enter dělá odrážku</span></label><textarea id="tk-popis" placeholder="- podrobnost&#10;- další bod" style="min-height:54px">${esc((S.ukolPredloha || {}).popis || '')}</textarea>
      <div class="frow">
        <div><label>Stavba</label><select id="tk-p">${S.projects.filter(p => p.active || p.id === (S.ukolPredloha || {}).pid).map(p => `<option value="${p.id}" ${p.id === (S.ukolPredloha || {}).pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
        <div><label>Odpovědná osoba</label><select id="tk-r">${lideProUkoly().map(u => `<option value="${u.id}">${esc(fullName(u))}</option>`).join('')}</select>${dalsiOsobyHtml('tk', lideProUkoly(), [])}</div>
      </div>
      <div class="frow">
        <div><label>Termín</label><input type="date" id="tk-d" value="${shiftISO(isoToday(), 3)}"></div>
        <div><label>Čas <span class="muted" style="text-transform:none;font-weight:400">— nepovinné</span></label><input type="time" id="tk-cas"></div>
      </div>
      ${ukolSouboryHtml(null, '#tk-p')}
      <div class="aprv"><button class="btn amber" onclick="addTask()">💾 ULOŽIT ÚKOL</button><button class="btn ghost" onclick="closeModal()">Zrušit</button></div>`;
}
/* Hledani + filtr stavby a cloveka + pocty. V nabidce jsou i neaktivni
   stavby a lide, kteri nejaky ukol maji. */
function ukolyNastrojeHtml() {
  const ukoly = S.tasks.filter(t => t.stav !== 'sablona');
  const stavby = S.projects.filter(p => p.active || ukoly.some(t => t.pid === p.id));
  const lideIds = new Set(ukoly.flatMap(t => respIdsOf(t)));
  const lide = S.users.filter(u => lideIds.has(u.id)).sort((a, b) => (a.prijmeni || '').localeCompare(b.prijmeni || '', 'cs'));
  const aktivni = !!(S.ukolFiltrPid || S.ukolFiltrResp || (S.ukolHledat || '').trim());
  const vyb = ukolyFiltrovane();
  const poTerm = vyb.filter(isOverdue).length;
  return `<div class="uk-nastroje">
    <div class="search"><input id="uk-q" placeholder="Hledat v úkolech…" value="${esc(S.ukolHledat || '')}" oninput="S.ukolHledat=this.value;render()"></div>
    <select id="uf-p" style="width:auto" onchange="S.ukolFiltrPid=this.value;render()">
      <option value="">🏗 Všechny stavby</option>
      ${stavby.map(p => `<option value="${p.id}" ${S.ukolFiltrPid === p.id ? 'selected' : ''}>${esc(p.name)}${p.active ? '' : ' (neaktivní)'}</option>`).join('')}
    </select>
    <select id="uf-r" style="width:auto" onchange="S.ukolFiltrResp=this.value;render()">
      <option value="">👤 Všichni lidé</option>
      ${lide.map(u => `<option value="${u.id}" ${S.ukolFiltrResp === u.id ? 'selected' : ''}>${esc(fullName(u))}</option>`).join('')}
    </select>
    ${aktivni ? `<button class="btn ghost sm" onclick="S.ukolFiltrPid='';S.ukolFiltrResp='';S.ukolHledat='';zapomen('uk-q');render()">✕ Zrušit</button>` : ''}
    <span class="muted uk-pocet" style="font-size:12px;margin-left:auto">${aktivni ? vyb.length + ' z ' + ukoly.length : ukoly.length + ' ' + (ukoly.length === 1 ? 'úkol' : ukoly.length < 5 ? 'úkoly' : 'úkolů')}${poTerm ? ` · <b style="color:var(--red)">${poTerm} po termínu</b>` : ''}</span>
  </div>`;
}
/* Razeni ukolu (Marco 26. 10. 2026): nehotove nahore, hotove dole; v obou
   skupinach nejdriv moje, pak ostatni. Nehotove podle terminu (nejblizsi
   prvni), hotove obracene — naposledy odskrtnuty prvni (stary ukol bez hotovoDne
   podle terminu). Stejne pro seznam i sloupce kanbanu. */
function ukolyRazeni(a, b) {
  /* Nejdriv hotove dolu — hotovy ukol nesmi byt nad nehotovymi jen proto,
     ze je muj (Marco 26. 10. 2026). Moje napred plati uvnitr kazde skupiny. */
  const hotA = a.stav === 'hotovo' ? 1 : 0, hotB = b.stav === 'hotovo' ? 1 : 0;
  if (hotA !== hotB) return hotA - hotB;
  const ja = mojeId();
  const mujA = jeOdpovedny(a, ja) ? 0 : 1, mujB = jeOdpovedny(b, ja) ? 0 : 1;
  if (mujA !== mujB) return mujA - mujB;
  if (hotA) return (b.hotovoDne || b.term || '').localeCompare(a.hotovoDne || a.term || '');
  return (a.term || '').localeCompare(b.term || '');
}
function ukolyFiltrovane() {
  const q = (S.ukolHledat || '').trim().toLowerCase();
  return S.tasks.filter(t => t.stav !== 'sablona'
    && (!S.ukolFiltrPid || t.pid === S.ukolFiltrPid)
    && (!S.ukolFiltrResp || jeOdpovedny(t, S.ukolFiltrResp))
    && (!q || [t.title, t.popis, respName(t), (proj(t.pid) || {}).name, t.zadal].some(x => String(x || '').toLowerCase().includes(q))));
}
/* Barva clovek -> stale stejna, at se da v seznamu poznat podle kolecka. */
const BARVY_OSOB = ['#1a3c5e', '#6b4e9b', '#2f7a4d', '#b3382c', '#0e7490', '#8a5a00', '#4b5563', '#9d174d'];
function barvaOsoby(id) {
  let h = 0; for (const ch of String(id || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return BARVY_OSOB[h % BARVY_OSOB.length];
}
function ukolPruh(t) {
  if (t.stav === 'hotovo') return 'var(--ok)';
  if (isOverdue(t)) return 'var(--red)';
  if (t.term === isoToday()) return '#e0a800';
  return '#9aa7b5';
}
function ukolTerminText(t) {
  if (t.stav === 'hotovo') return t.hotovoDne ? 'hotovo ' + fmtISO(t.hotovoDne) : 'hotovo';
  if (!t.term) return 'bez termínu';
  const d = isoToday();
  if (t.term < d) { const n = daysBetween(t.term, d); return fmtISO(t.term) + casTerminu(t) + ' · ' + (n === 1 ? 'včera' : n + ' dní po termínu'); }
  if (t.term === d) return casProsel(t) ? 'dnes ' + t.termCas + ' · po termínu' : 'dnes' + casTerminu(t);
  return fmtISO(t.term) + casTerminu(t);
}

async function nastavStavUkolu(id, stav) {
  const t = S.tasks.find(x => x.id === id); if (!t || t.stav === stav) return;
  try { await db.collection('tasks').doc(id).update({ stav, hotovoDne: stav === 'hotovo' ? isoToday() : '', ...zmenaUkolu('stav', stav) }); }
  catch (e) { toast('Nezměnilo se — ' + dbErrText(e)); render(); }
}
/* Ovladac stavu na karte: K udelani -> tlacitko „Hotovo"; Ke kontrole ->
   Potvrdit / Vratit; Hotovo -> zelene zaskrtnuti (tuknutim vrati). */
function ukolStavOvladac(t) {
  if (t.stav === 'hotovo') return `<button class="btn ok sm uk-hot" title="Vrátit mezi K udělání" onclick="nastavStavUkolu('${t.id}','nove')">✓ Hotovo</button>`;
  if (t.stav === 'kontrola') return `<span class="badge b-wait" title="Parta hlásí hotovo — čeká na potvrzení vedení">🔍 ke kontrole</span>
    <button class="btn ok sm" title="Potvrdit jako hotové" onclick="nastavStavUkolu('${t.id}','hotovo')">✓ Potvrdit</button>
    <button class="btn ghost sm" title="Vrátit mezi K udělání" onclick="nastavStavUkolu('${t.id}','nove')">↩</button>`;
  return `<button class="btn ghost sm uk-hot" title="Označit jako hotové" onclick="nastavStavUkolu('${t.id}','hotovo')">☐ Hotovo</button>`;
}
function ukolKartaHtml(t) {
  const u = t.respId ? userById(t.respId) : null;
  const moje = jeOdpovedny(t, mojeId());
  const hot = t.stav === 'hotovo';
  const dalsich = respIdsOf(t).length - 1;
  return `<div class="uk-karta ${hot ? 'hot' : ''}" onclick="ukolModal('${t.id}')">
    <div class="pruh" style="background:${ukolPruh(t)}"></div>
    <span class="uav" style="background:${barvaOsoby(t.respId)};color:#fff;position:relative" title="${esc(respName(t))}">${u ? ini(u) : '?'}${dalsich > 0 ? `<span style="position:absolute;right:-6px;bottom:-4px;background:#fff;color:#1a3c5e;border:1px solid #cbd4dd;border-radius:9px;font-size:9.5px;line-height:1;padding:2px 3px;font-weight:700">+${dalsich}</span>` : ''}</span>
    <div class="telo">
      <div class="uk-nazev">${esc(t.title)}${t.src ? ` <span class="badge b-int" style="font-weight:600">${esc(t.src)}</span>` : ''}</div>
      <div class="uk-info">
        <span>🏗 ${esc((proj(t.pid) || {}).name || '—')}</span>
        <span>👤 ${moje ? '<b>já</b>' : esc(respName(t))}</span>
        <span style="${isOverdue(t) ? 'color:var(--red);font-weight:700' : ''}">📅 ${ukolTerminText(t)}</span>
        ${pocetOdpovedi(t) ? `<span>💬 ${pocetOdpovedi(t)}</span>` : ''}${(t.soubory || []).length ? `<span>📎 ${t.soubory.length}</span>` : ''}${(t.photos || []).length ? `<span>📷 ${t.photos.length}</span>` : ''}
      </div>
    </div>
    <div class="uk-akce" onclick="event.stopPropagation()">
      ${ukolStavOvladac(t)}
      <span class="lnk" title="Upravit úkol" onclick="ukolUpravit('${t.id}')">✏️</span>
      <span class="lnk" title="Smazat úkol" onclick="delTask('${t.id}')">🗑</span>
    </div>
  </div>`;
}
function ukolySkupina(nazev, barva, ukoly, extra) {
  if (!ukoly.length) return '';
  return `<div class="uk-skupina" style="${barva ? 'color:' + barva : ''}"><span>${nazev}</span><span class="pocet">${ukoly.length}</span><span class="cara"></span></div>
    ${ukoly.map(ukolKartaHtml).join('')}${extra || ''}`;
}
function ukolySeznam() {
  const vse = ukolyFiltrovane().sort(ukolyRazeni);
  const ja = mojeId();
  /* Poradi skupin (Marco 26. 10. 2026): nejdriv MOJE (i ty po terminu —
     uvnitr skupiny jdou nahoru), pak PO TERMINU ostatnich, pak OSTATNI. */
  const moje = vse.filter(t => jeOtevreny(t) && jeOdpovedny(t, ja))
    .sort((x, y) => (isOverdue(y) ? 1 : 0) - (isOverdue(x) ? 1 : 0) || ukolyRazeni(x, y));
  const keKontrole = vse.filter(t => t.stav === 'kontrola');
  const poTerminu = vse.filter(t => jeOtevreny(t) && !jeOdpovedny(t, ja) && isOverdue(t));
  const ostatni = vse.filter(t => jeOtevreny(t) && !jeOdpovedny(t, ja) && !isOverdue(t));
  const hotove = vse.filter(t => t.stav === 'hotovo');
  const LIMIT_HOTOVYCH = 3;
  const hotoveUkaz = S.ukolHotoveVse ? hotove : hotove.slice(0, LIMIT_HOTOVYCH);
  const skryto = hotove.length - hotoveUkaz.length;
  if (!vse.length) return `<div class="card"><div class="empty">${(S.ukolHledat || S.ukolFiltrPid || S.ukolFiltrResp) ? 'Nic takového tu není.' : 'Žádné úkoly. 👍'}</div></div>`;
  return `
    ${ukolySkupina('🙋 Moje', null, moje)}
    ${ukolySkupina('🔍 Ke kontrole', 'var(--wait)', keKontrole)}
    ${ukolySkupina('❗ Po termínu', 'var(--red)', poTerminu)}
    ${ukolySkupina('Ostatní', null, ostatni)}
    ${ukolySkupina('✅ Hotové', '#6b7a8a', hotoveUkaz, skryto ? `<div style="padding:2px 2px 6px"><span class="lnk" style="font-size:12.5px" onclick="S.ukolHotoveVse=true;render()">zobrazit dalších ${skryto} hotových…</span></div>` : (S.ukolHotoveVse && hotove.length > LIMIT_HOTOVYCH ? `<div style="padding:2px 2px 6px"><span class="lnk" style="font-size:12.5px" onclick="S.ukolHotoveVse=false;render()">sbalit hotové</span></div>` : ''))}`;
}
function ukolyKanban() {
  const cols = ['nove', 'kontrola', 'hotovo'];
  return `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px">
    ${cols.map(c => `
    <div style="background:#e7ebf0;border-radius:10px;padding:10px">
      <div style="font-weight:800;font-size:12px;color:#42505e;margin-bottom:8px;text-transform:uppercase;letter-spacing:.5px">${STAVY[c]} (${ukolyFiltrovane().filter(t => t.stav === c).length})</div>
      ${ukolyFiltrovane().filter(t => t.stav === c).sort(ukolyRazeni).map(t => `
        <div class="card" style="padding:10px 12px;margin-bottom:8px;${isOverdue(t) ? 'border-left:3px solid var(--red)' : ''}">
          <b style="font-size:13px;cursor:pointer" onclick="ukolModal('${t.id}')">${esc(t.title)}</b>${pocetOdpovedi(t) ? ` <span class="muted" style="font-size:11.5px">💬${pocetOdpovedi(t)}</span>` : ''}
          <div class="muted" style="font-size:11.5px;margin:4px 0">${esc((proj(t.pid) || {}).name || '')} · ${jeOdpovedny(t, mojeId()) ? '<b>🙋 já</b>' + (respIdsOf(t).length > 1 ? ' +' + (respIdsOf(t).length - 1) : '') : esc(respName(t))}</div>
          <div style="font-size:11.5px">${isOverdue(t) ? `<b style="color:var(--red)">❗ ${fmtISO(t.term)}</b>` : `📅 ${fmtISO(t.term)}`}</div>
          <div style="display:flex;gap:4px;margin-top:8px">
            ${c !== 'nove' ? `<button class="btn ghost sm" style="padding:3px 8px" onclick="taskMove('${t.id}',-1)">←</button>` : ''}
            ${c !== 'hotovo' ? `<button class="btn amber sm" style="padding:3px 8px" onclick="taskMove('${t.id}',1)">→</button>` : ''}
            <button class="btn ghost sm" style="padding:3px 8px;margin-left:auto" title="Upravit úkol" onclick="ukolUpravit('${t.id}')">✏️</button>
            <button class="btn ghost sm" style="padding:3px 8px" title="Smazat úkol" onclick="delTask('${t.id}')">🗑</button>
          </div>
        </div>`).join('') || '<div class="muted" style="font-size:12px;text-align:center;padding:10px">prázdné</div>'}
    </div>`).join('')}
  </div>`;
}
function nextStav(s) { return (s === 'nove' || s === 'probiha') ? 'kontrola' : 'hotovo'; }
async function tplSave() {
  const n = $('#tp-n').value.trim(); if (!n) { toast('Vyplň název šablony'); return; }
  const items = $('#tp-i').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const m = l.match(/^(.*?)\s*\|\s*\+?(\d+)\s*$/);
    return m ? { title: m[1].trim(), off: parseInt(m[2]) || 0 } : { title: l, off: 0 };
  });
  if (!items.length) { toast('Přidej aspoň jeden úkol'); return; }
  await db.collection('tasks').add({ title: n, stav: 'sablona', items, createdAt: FV() });
  $('#tp-n').value = ''; $('#tp-i').value = ''; zapomen('tp-n', 'tp-i');
  toast('Šablona uložena ✓ (' + items.length + ' úkolů)');
}
async function tplApply() {
  const tpl = S.tasks.find(t => t.id === $('#tp-s').value); if (!tpl) return;
  const pid = $('#tp-p').value, start = $('#tp-d').value || isoToday(), respId = $('#tp-r').value;
  /* Drive se daly ze sablony vyrobit ukoly bez odpovedne osoby — nikomu se
     neukazaly a nikdo o nich nevedel. */
  if (!pid) { toast('Vyber stavbu'); return; }
  if (!respId) { toast('Vyber, komu úkoly patří'); return; }
  const ru = userById(respId); if (!ru) { toast('Vybraného člověka nenacházím — zkus to znovu'); return; }
  const resp = fullName(ru);
  try {
    for (const it of (tpl.items || [])) {
      await db.collection('tasks').add({ title: it.title, zadalId: S.me ? S.me.id : '', zadal: fullName(S.me || {}), pid, respId, respIds: [respId], resp, created: isoToday(), term: shiftISO(start, it.off || 0), stav: 'nove', res: [resp], src: 'ze šablony ' + tpl.title, createdAt: FV() });
    }
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); render(); return; }
  if (ukolModalOtevren('sablony')) closeModal();
  S.tplOpen = false;
  toast('Vytvořeno ' + (tpl.items || []).length + ' úkolů ze šablony ✓');
  render();
}
/* Prechod na hotovo musi zapsat i hotovoDne (stejne jako taskDone) — je to
   ochranna lhuta pro uklid fotek. Bez nej by uklid smazal fotky ukolu jeste
   tyz den. Pri odchodu z hotovo se hotovoDne cisti, aby slo vraceni. */
async function taskNext(id) { const t = S.tasks.find(x => x.id === id); const stav = nextStav(t.stav); await db.collection('tasks').doc(id).update({ stav, hotovoDne: stav === 'hotovo' ? isoToday() : '', ...zmenaUkolu('stav', stav) }); }
async function taskMove(id, dir) { const order = ['nove', 'kontrola', 'hotovo']; const t = S.tasks.find(x => x.id === id); const i = order.indexOf(t.stav === 'probiha' ? 'nove' : t.stav) + dir; if (i >= 0 && i < 3) await db.collection('tasks').doc(id).update({ stav: order[i], hotovoDne: order[i] === 'hotovo' ? isoToday() : '', ...zmenaUkolu('stav', order[i]) }); }
/* Ukol si pamatuje, KDY byl odskrtnut — aby ho pracovnik jeste tentyz den
   videl a mohl vratit, kdyz ho ťuknul omylem. Druhy den uz zmizi. */
async function taskDone(id) {
  const t = S.tasks.find(x => x.id === id); if (!t) return;
  /* Parta odskrtne -> „ke kontrole", vedeni potvrdi -> hotovo. Vedeni
     odskrtne rovnou na hotovo. Druhe tuknuti vraci zpet mezi K udelani. */
  const vedeni = jsemVedeni();
  let stav;
  if (t.stav === 'hotovo' || t.stav === 'kontrola') stav = 'nove';
  else stav = vedeni ? 'hotovo' : 'kontrola';
  try {
    await db.collection('tasks').doc(id).update({ stav, hotovoDne: stav === 'nove' ? '' : isoToday(), ...zmenaUkolu('stav', stav) });
  } catch (e) { toast('Nezměnilo se — ' + dbErrText(e)); }
}
/* Posouva se od DNESKA, ne od stareho terminu. U ukolu 14 dni po terminu
   by "+3 dny" jinak spadlo zase do minulosti, radek by zustal cerveny
   a tlacitko by vypadalo rozbite. */
async function taskShift(id) {
  const t = S.tasks.find(x => x.id === id); if (!t) return;
  const zaklad = (t.term && t.term > isoToday()) ? t.term : isoToday();
  const novy = shiftISO(zaklad, 3);
  try {
    await db.collection('tasks').doc(id).update({ term: novy });
    toast('Termín posunut na ' + fmtISO(novy));
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
/* Sablona se drive mazala jednim kliknutim primo z HTML — bez otazky
   a bez hlasky, kdyz se mazani nepovedlo. Tuknuti vedle na mobilu tak
   nenavratne smazalo dvanact ukolu. */
/* Ukol slo drive jen smazat a zalozit znovu — spolu s nim se ale ztratily
   odpovedi i fotky. Upravit ho smi VEDENI a ten, KDO UKOL ZADAL
   (rozhodnuti Marca 29. 8. 2026). Kdo ukol jen dostal, upravovat nesmi —
   ten ho odskrtne jako hotovy, pripadne odpovi. Pravidla databaze to drzi
   stejne (bod 16), takze i pres REST plati totez. */
function ukolUpravit(id) {
  const t = S.tasks.find(x => x.id === id); if (!t) return;
  /* moje id v /users — users_auth je nacteny driv nez profil, tak se bere
     prednostne odtud (stejne jako listenMojeUkoly) */
  const mid = (S.meAuth && S.meAuth.userDocId) || (S.me && S.me.id) || '';
  const jsemVedeni = !!(S.meAuth && S.meAuth.role === 'admin');
  if (!jsemVedeni && !(mid && t.zadalId === mid)) { toast('Upravit úkol může vedení a ten, kdo ho zadal'); return; }
  /* i stavba, ktera uz neni aktivni, musi ve vyberu zustat — jinak by se
     ukol pri ulozeni tise prehodil na uplne jinou zakazku */
  const stavby = S.projects.filter(x => x.active !== false || x.id === t.pid);
  /* stejna past u lidi: kdo uz ve firme neni, v nabidce chybi, nic by nebylo
     vybrane a ulozeni by spadlo na „Vyber, komu ukol patri" i pri pouhe
     oprave preklepu v nadpisu. lideProUkoly() vraci novy seznam, unshift
     tedy nesaha na S.users. */
  const lide = lideProUkoly();
  const puvodni = t.respId ? userById(t.respId) : null;
  if (puvodni && !lide.some(u => u.id === puvodni.id)) lide.unshift(puvodni);
  modal(`<h3>✏️ Upravit úkol</h3>
    <label>Nadpis *</label>
    <input type="text" id="ue-t" value="${esc(t.title || '')}">
    <label>Popis <span class="muted" style="text-transform:none;font-weight:400">— podrobnosti, nepovinné</span></label>
    <textarea id="ue-popis" style="min-height:54px">${esc(t.popis || '')}</textarea>
    <label>Komu</label>
    <select id="ue-r">
      <option value="">— vyber, komu —</option>
      ${lide.map(u => `<option value="${u.id}" ${u.id === t.respId ? 'selected' : ''}>${esc(fullName(u))}</option>`).join('')}
    </select>
    ${dalsiOsobyHtml('ue', lide, respIdsOf(t).slice(1))}
    <label>Stavba</label>
    <select id="ue-p">${stavby.map(x => `<option value="${x.id}" ${x.id === t.pid ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
    <div class="frow">
      <div><label>Termín</label><input type="date" id="ue-d" value="${esc(t.term || '')}"></div>
      <div><label>Čas <span class="muted" style="text-transform:none;font-weight:400">— nepovinné</span></label><input type="time" id="ue-cas" value="${esc(t.termCas || '')}"></div>
    </div>
    <div class="aprv"><button class="btn amber" onclick="ulozUkol('${t.id}')">💾 Uložit změny</button>
      <button class="btn ghost" onclick="closeModal()">Zrušit</button></div>
    <div class="note">Odpovědi i fotky u úkolu zůstanou. Když úkol přehodíš na někoho jiného, původnímu z aplikace zmizí.</div>`);
  setTimeout(() => { const el = document.querySelector('#ue-t'); if (el) el.focus(); }, 60);
}
async function ulozUkol(id) {
  const t = S.tasks.find(x => x.id === id); if (!t) return;
  const title = ($('#ue-t').value || '').trim();
  if (!title) { toast('Nadpis nesmí být prázdný'); return; }
  const odp = prectiOdpovedne('ue');
  if (!odp) { toast('Vyber, komu úkol patří'); return; }
  try {
    /* Stav ukolu se tady schvalne nemeni — ten resi odskrtnuti (taskDone)
       a sipky na kanbanu. zadalId zustava, kdo ukol zadal se neprepisuje. */
    const zmena = {
      title, popis: ($('#ue-popis') ? ($('#ue-popis').value || '').trim() : ''),
      /* Kdyby stavba v nabidce nebyla (uz neexistuje), zapsalo by se prazdno
         a ukol by se odpojil od zakazky. Radeji nechame puvodni. */
      pid: $('#ue-p').value || t.pid || '', ...odp,
      term: $('#ue-d').value || t.term || '', termCas: ($('#ue-cas') && $('#ue-cas').value) || ''
    };
    /* Prehozeni ukolu na nekoho jineho je pro nej stejna novinka jako ukol
       novy — jenze createdAt se nemeni, takze by o tom most nevedel a v
       seznamu se to taky neobjevi nahore. Razitko respOd je jediny zaznam
       o tom, ze se odpovedny prave zmenil. */
    const bylo = respIdsOf(t);
    if (odp.respIds.some(id => !bylo.includes(id))) zmena.respOd = FV();
    await db.collection('tasks').doc(id).update(zmena);
    closeModal(); toast('Úkol upraven ✓'); render();
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function smazSablonu(id) {
  const tp = S.tasks.find(x => x.id === id); if (!tp) return;
  if (!await potvrd('Smazat šablonu?\n\n„' + (tp.title || '') + '" · ' + (tp.items || []).length +
    ' úkolů\n\nÚkoly, které z ní už vznikly, zůstanou. Smazání nejde vrátit zpět.')) return;
  try { await db.collection('tasks').doc(id).delete(); toast('Šablona smazána ✓'); }
  catch (e) { toast('Nesmazalo se — ' + dbErrText(e)); }
}
async function addTask() {
  const title = $('#tk-t').value.trim();
  if (!title) { toast('Vyplň název úkolu'); return; }
  const odp = prectiOdpovedne('tk');
  /* Stejna pojistka jako ve verzi pro teren: bez vybrane osoby by ukol
     nikomu nepatril a nikde by se neukazal. */
  if (!odp) { toast('Vyber, komu úkol patří'); return; }
  const reportKlic = (S.ukolPredloha && S.ukolPredloha.reportKlic) || '';
  let novy;
  try {
    novy = await db.collection('tasks').add({
      title, popis: ($('#tk-popis') ? $('#tk-popis').value.trim() : ''),
      zadalId: S.me ? S.me.id : '', zadal: fullName(S.me || {}), pid: $('#tk-p').value, ...odp, created: isoToday(),
      term: $('#tk-d').value || shiftISO(isoToday(), 3), termCas: ($('#tk-cas') && $('#tk-cas').value) || '', stav: 'nove', soubory: S.ukolSoubory, createdAt: FV(),
      ...(reportKlic ? { reportKlic } : {})
    });
  } catch (e) { toast('Nepovedlo se uložit: ' + dbErrText(e)); return; }
  if (reportKlic) dashOznam({ typ: 'ukolZalozen', klic: reportKlic, id: novy.id, title });
  S.ukolPredloha = null; S.ukolSoubory = [];
  if (ukolModalOtevren('novy')) closeModal();
  /* Zapomenout se musi i popis — drive se cistil jen nadpis, takze popis
     predchoziho ukolu se pri dalsim otevreni formulare vratil zpatky
     a odpovedny dostal cizi zadani. */
  /* formular muze byt uz zavreny (okno) nebo vubec neexistovat (ukol zalozeny
     ze stranky Denniho reportu) — pak neni co cistit */
  if ($('#tk-t')) $('#tk-t').value = '';
  if ($('#tk-popis')) $('#tk-popis').value = '';
  zapomen('tk-t', 'tk-popis');
  S.taskFormOpen = false; toast('Úkol přidán ✓'); render();
}

/* ============ POPTÁVKY (vedení) ============
   Nahrazuje list „Evidence 2026" v Google tabulce. Jedna poptavka = jeden
   dokument v /poptavky (cte i pise jen vedeni — jsou tam kontakty klientu).
   Poptavka jde zivotem po stavech: nova -> prohlidka -> cn (v priprave) ->
   odeslana -> vyhrano / prohrano / nedela.
   CISLO CN vznika az pri prechodu do „CN v priprave" — ne kazda poptavka se
   k nabidce dostane a cisla se nemaji palit naprazdno. Prideluje ho Denik
   v transakci nad /poptavky/_citac, aby dva lide nedostali stejne.
   „Vyhrano" zalozi Stavbu s prevzatym jmenem, adresou, cislem CN a typem. */
const POP_STAVY = {
  nova: ['b-red', 'Nová'], prohlidka: ['b-int', 'Prohlídka'], cn: ['b-wait', 'CN v přípravě'],
  odeslana: ['b-wait', 'CN odeslána'], vyhrano: ['b-ok', '✓ Vyhráno'], prohrano: ['b-red', '✕ Prohráno'], nedela: ['b-int', 'Nedělá se']
};
const POP_AKTIVNI = ['nova', 'prohlidka', 'cn', 'odeslana'];
const POP_TYPY = ['Malování', 'REKO', 'Částečná reko', 'Vícepráce', 'Elektro', 'Jiné'];
const POP_ZDROJE = ['Google', 'Web – formulář', 'E-mail', 'Stálý zákazník', 'Doporučení', 'Stěhování Vrána', 'Jiné'];
const POP_DUVODY = ['Cena', 'Termín', 'Neozval se', 'Vybral jiného dodavatele', 'Rozmyslel si to', 'Jiné'];
function popVse() { return (S.poptavky || []).filter(p => p.id !== '_citac'); }
function popAktivni(p) { return POP_AKTIVNI.indexOf(p.stav) >= 0; }
function popById(id) { return popVse().find(p => p.id === id); }
function popCena(p) { return p.cena ? kc(p.cena) + ' Kč' : ''; }
/* Co je u poptavky zrovna „na rade" a jak moc to hori. */
function popUpozorneni(p) {
  if (!popAktivni(p)) return null;
  const dnes = isoToday();
  if (p.dalsiDo) {
    const co = p.dalsiCo || 'další krok';
    if (p.dalsiDo < dnes) return { cls: 'b-red', t: co + ' · po termínu (' + fmtISO(p.dalsiDo).replace(/ \d{4}$/, '') + ')', hori: 2 };
    if (p.dalsiDo === dnes) return { cls: 'b-red', t: co + ' · dnes', hori: 2 };
    return { cls: 'b-wait', t: co + ' · do ' + fmtISO(p.dalsiDo).replace(/ \d{4}$/, ''), hori: 0 };
  }
  /* radky prevzate z tabulky: stav je jen odhad ze zaskrtavatek, mesice stara
     poptavka nema hned cervene hlasit „nikdo nevolal" */
  if (p.stav === 'nova' && p.zImportu) return { cls: 'b-int', t: 'z tabulky — upřesnit stav', hori: 0 };
  if (p.stav === 'nova') return { cls: 'b-red', t: 'ještě nikdo nevolal', hori: 1 };
  if (p.stav === 'prohlidka' && p.prohlidka) return { cls: 'b-int', t: 'prohlídka ' + fmtISO(p.prohlidka).replace(/ \d{4}$/, '') + (p.prohlidkaCas ? ' ' + p.prohlidkaCas : '') + (p.prohlidkaKdo ? ' · ' + p.prohlidkaKdo : ''), hori: 0 };
  if (p.stav === 'odeslana' && p.cnOdeslana) {
    const dni = Math.round((new Date(dnes) - new Date(p.cnOdeslana)) / 864e5);
    if (dni >= 7) return { cls: 'b-wait', t: 'bez odpovědi ' + dni + ' dní', hori: 1 };
    return { cls: 'b-int', t: 'odesláno ' + fmtISO(p.cnOdeslana).replace(/ \d{4}$/, ''), hori: 0 };
  }
  return null;
}
function popKVyrizeni() { return popVse().filter(p => { const u = popUpozorneni(p); return u && u.hori > 0; }).length; }
function popRazeni(a, b) {
  const ua = popUpozorneni(a), ub = popUpozorneni(b);
  return ((ub ? ub.hori : 0) - (ua ? ua.hori : 0)) || (a.dalsiDo || '9').localeCompare(b.dalsiDo || '9') || (b.prijato || '').localeCompare(a.prijato || '') || (b.cn || '').localeCompare(a.cn || '');
}
function popKartaHtml(p) {
  const u = popUpozorneni(p);
  return `<div class="popcard" onclick="popModal('${p.id}')">
    <b>${esc(p.jmeno || '?')}</b>
    <div class="muted" style="font-size:11.5px">${esc([p.typ, p.adresa].filter(Boolean).join(' · '))}</div>
    ${p.cn || p.cena ? `<div class="muted" style="font-size:11.5px">${esc([p.cn, popCena(p)].filter(Boolean).join(' · '))}</div>` : ''}
    ${u ? `<span class="badge ${u.cls}" style="margin-top:4px;white-space:normal">${esc(u.t)}</span>` : ''}
    ${p.zReportu && p.stav === 'nova' ? '<span class="badge b-int" style="margin-top:4px" title="Zapsáno automaticky z ranního reportu">📧 z mailu</span>' : ''}
  </div>`;
}
function pgPoptavky() {
  const vse = popVse();
  const rok = isoToday().slice(0, 4);
  /* do roku patri i poptavka prevzata z tabulky bez data prijeti — pozna se podle cisla CN */
  const letos = vse.filter(p => (p.prijato || '').slice(0, 4) === rok || (!p.prijato && String(p.cn || '').indexOf('CN' + rok) === 0));
  const vyhrano = letos.filter(p => p.stav === 'vyhrano').length;
  const rozhodnuto = letos.filter(p => p.stav === 'vyhrano' || p.stav === 'prohrano').length;
  const nevolano = vse.filter(p => p.stav === 'nova' && !p.zImportu && !p.dalsiDo).length;
  const visi = vse.filter(p => { const u = popUpozorneni(p); return p.stav === 'odeslana' && u && u.hori > 0; }).length;
  const uzavrene = !!S.popUzavrene;
  const evid = S.popView === 'evidence';
  const tab = S.popView === 'tabulka' || evid;
  /* Evidence = uplne vsechno na jednom miste, serazene podle cisla CN jako
     v puvodni tabulce (necislovane nahore, nejnovejsi prvni). */
  const seznam = evid ? vse.slice().sort((a, b) => (a.cn ? 1 : 0) - (b.cn ? 1 : 0) || (b.cn || '').localeCompare(a.cn || '') || (b.prijato || '').localeCompare(a.prijato || ''))
    : vse.filter(p => uzavrene ? !popAktivni(p) : popAktivni(p)).sort(uzavrene ? (a, b) => (b.prijato || '').localeCompare(a.prijato || '') || (b.cn || '').localeCompare(a.cn || '') : popRazeni);
  const sloupce = uzavrene ? ['vyhrano', 'prohrano', 'nedela'] : POP_AKTIVNI;
  const board = `<div class="popboard" style="grid-template-columns:repeat(${sloupce.length},minmax(0,1fr))">${sloupce.map(s => {
    const l = seznam.filter(p => p.stav === s);
    return `<div class="popcol"><div class="popcolh"><span>${POP_STAVY[s][1]}</span><span>${l.length}</span></div>
      ${l.map(popKartaHtml).join('') || '<div class="muted" style="font-size:12px;padding:4px 6px">—</div>'}</div>`;
  }).join('')}</div>`;
  const tabulka = `${evid ? `<input type="search" id="pop-hledat" placeholder="Hledat v evidenci — jméno, adresa, číslo CN, telefon…" oninput="popHledej(this.value)" style="margin-bottom:10px;width:100%">` : ''}
  <div class="card" style="padding:0;overflow-x:auto"><table class="poptab" id="poptab">
    <tr>${evid ? '<th>Číslo CN</th>' : ''}<th>Jméno</th><th>Typ</th><th>Adresa</th><th>Stav</th>${evid ? '' : '<th>Číslo CN</th>'}<th style="text-align:right">Cena CN</th><th>Na řadě</th><th>Zdroj</th><th>Přišla</th></tr>
    ${seznam.map(p => { const u = popUpozorneni(p); const [cls, txt] = POP_STAVY[p.stav] || POP_STAVY.nova; return `
    <tr onclick="popModal('${p.id}')" data-hledat="${esc([p.jmeno, p.adresa, p.cn, p.tel, p.email, p.popis, p.typ].filter(Boolean).join(' ').toLowerCase())}">
      ${evid ? `<td style="white-space:nowrap"><b>${esc(p.cn || '—')}</b></td>` : ''}
      <td><b>${esc(p.jmeno || '?')}</b>${p.popis ? `<br><span class="muted" style="font-size:11.5px">${esc(p.popis)}</span>` : ''}</td>
      <td>${esc(p.typ || '')}</td><td>${esc(p.adresa || '')}</td>
      <td><span class="badge ${cls}">${txt}</span>${p.stav === 'prohrano' && p.duvod ? `<br><span class="muted" style="font-size:11px">${esc(p.duvod)}</span>` : ''}</td>
      ${evid ? '' : `<td style="white-space:nowrap">${esc(p.cn || '—')}</td>`}<td style="text-align:right;white-space:nowrap">${popCena(p) || '—'}</td>
      <td>${u ? `<span class="badge ${u.cls}" style="white-space:normal">${esc(u.t)}</span>` : '<span class="muted">—</span>'}</td>
      <td>${esc(p.zdroj || '')}</td><td style="white-space:nowrap">${p.prijato ? fmtISO(p.prijato) : '—'}</td>
    </tr>`; }).join('') || '<tr><td colspan="9"><div class="empty">Nic tu není.</div></td></tr>'}
  </table></div>`;
  /* odkud chodi vyhrane zakazky — to tabulka nikdy neukazala */
  const zdroje = {};
  letos.forEach(p => { const z = p.zdroj || 'neuvedeno'; zdroje[z] = zdroje[z] || { n: 0, v: 0 }; zdroje[z].n++; if (p.stav === 'vyhrano') zdroje[z].v++; });
  const statZdroje = Object.keys(zdroje).sort((a, b) => zdroje[b].n - zdroje[a].n).map(z =>
    `<div class="kv"><span>${esc(z)}</span><span><b>${zdroje[z].n}</b> poptávek · ${zdroje[z].v} vyhráno</span></div>`).join('');
  return `
  <div class="strip"><h1>Poptávky</h1><span class="sp"></span>
    <button class="btn amber" onclick="popModal('nova')">➕ NOVÁ POPTÁVKA</button></div>
  <main>
    <div class="stats">
      <div class="stat"><span class="sic">📞</span><span class="st2">Ještě nikdo nevolal</span><span class="sn ${nevolano ? 'warn' : ''}">${nevolano}</span></div>
      <div class="stat"><span class="sic">⏳</span><span class="st2">CN bez odpovědi 7+ dní</span><span class="sn ${visi ? 'warn' : ''}">${visi}</span></div>
      <div class="stat"><span class="sic">🏆</span><span class="st2">Letos vyhráno</span><span class="sn">${vyhrano}<span class="muted" style="font-size:13px;font-weight:400"> z ${rozhodnuto} rozhodnutých</span></span></div>
      <div class="stat"><span class="sic">📥</span><span class="st2">Letos přišlo</span><span class="sn">${letos.length}</span></div>
    </div>
    <div class="aprv" style="margin:0 0 10px;align-items:center">
      ${evid ? `<b>Celá evidence — ${vse.length} poptávek</b>` : `<button class="btn ${!uzavrene ? 'dark' : 'ghost'} sm" onclick="S.popUzavrene=false;render()">Rozpracované (${vse.filter(popAktivni).length})</button>
      <button class="btn ${uzavrene ? 'dark' : 'ghost'} sm" onclick="S.popUzavrene=true;render()">Uzavřené (${vse.length - vse.filter(popAktivni).length})</button>`}
      <span style="flex:1"></span>
      <button class="btn ${!tab ? 'dark' : 'ghost'} sm" onclick="S.popView='sloupce';render()">▥ Sloupce</button>
      <button class="btn ${tab && !evid ? 'dark' : 'ghost'} sm" onclick="S.popView='tabulka';render()">☰ Tabulka</button>
      <button class="btn ${evid ? 'dark' : 'ghost'} sm" onclick="S.popView='evidence';render()">📒 Evidence</button>
    </div>
    ${tab ? tabulka : board}
    ${statZdroje ? `<div class="card" style="margin-top:14px"><h3>📊 Odkud letos chodí poptávky</h3>${statZdroje}</div>` : ''}
    <div class="note">Poptávka jde zleva doprava: nová → prohlídka → CN v přípravě → CN odeslána. Číslo CN přidělí Deník sám ve chvíli, kdy se nabídka začne dělat. <b>Vyhráno</b> založí Stavbu. Poptávky vidí jen vedení. Nové poptávky z mailu a z webového formuláře se zapisují samy podle ranního reportu.</div>
  </main>`;
}
function popModal(id, predloha) {
  const nova = id === 'nova';
  const p = nova ? { stav: 'nova', prijato: isoToday(), ...(predloha || {}) } : popById(id);
  if (!p) return;
  const [cls, txt] = POP_STAVY[p.stav] || POP_STAVY.nova;
  const opt = (pole, v) => pole.concat(v && pole.indexOf(v) < 0 ? [v] : []).map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('');
  const lide = S.users.filter(u => u.active !== false && typeKeyOfUser(u) === 'kanc').map(u => fullName(u));
  const hist = (p.hist || []).slice().reverse();
  const dal = { nova: ['prohlidka', '📅 Domluvena prohlídka'], prohlidka: ['cn', '🧮 Začít dělat CN'], cn: ['odeslana', '📤 CN odeslána'] }[p.stav];
  modal(`<h3 data-pop="${nova ? 'nova' : p.id}">📥 ${nova ? 'Nová poptávka' : esc(p.jmeno || '?')} ${nova ? '' : `<span class="badge ${cls}">${txt}</span>`}</h3>
    ${!nova && p.cn ? `<div class="muted" style="font-size:13px;margin-bottom:4px">Číslo nabídky <b>${esc(p.cn)}</b>${p.pid && proj(p.pid) ? ` · stavba <span class="lnk" onclick="closeModal();S.projDetailId='${p.pid}';S.projDetailTab='info';goPage('projdetail')">${esc(proj(p.pid).name)}</span>` : ''}</div>` : ''}
    <div class="frow">
      <div><label>Jméno *</label><input type="text" id="pp-j" value="${esc(p.jmeno || '')}" placeholder="Novák"></div>
      <div><label>Typ zakázky</label><select id="pp-typ">${opt(POP_TYPY, p.typ || 'Malování')}</select></div>
    </div>
    <div class="frow">
      <div><label>Telefon</label><input type="tel" id="pp-tel" value="${esc(p.tel || '')}"></div>
      <div><label>E-mail</label><input type="email" id="pp-mail" value="${esc(p.email || '')}"></div>
    </div>
    <div class="frow">
      <div><label>Adresa</label><input type="text" id="pp-adr" value="${esc(p.adresa || '')}"></div>
      <div><label>Zdroj</label><select id="pp-zdroj">${opt(POP_ZDROJE, p.zdroj || 'Google')}</select></div>
    </div>
    <label>Popis — co chce</label><textarea id="pp-popis" style="min-height:54px">${esc(p.popis || '')}</textarea>
    <div class="frow">
      <div><label>Poptávka přišla</label><input type="date" id="pp-prijato" value="${esc(p.prijato || '')}"></div>
      <div><label>Cena podle CN (Kč bez DPH)</label><input type="number" id="pp-cena" value="${p.cena || ''}" inputmode="numeric"></div>
    </div>
    <div class="frow">
      <div><label>Prohlídka — den a čas</label><div style="display:flex;gap:6px"><input type="date" id="pp-prohl" value="${esc(p.prohlidka || '')}"><input type="time" id="pp-prohlcas" value="${esc(p.prohlidkaCas || '')}" style="max-width:110px"></div></div>
      <div><label>Na prohlídku jede</label><select id="pp-prohlkdo"><option value="">—</option>${opt(lide, p.prohlidkaKdo || '')}</select></div>
    </div>
    <div class="frow">
      <div><label>CN odeslána dne</label><input type="date" id="pp-odesl" value="${esc(p.cnOdeslana || '')}"></div>
      <div><label>Odkaz na CN na Disku</label><input type="text" id="pp-soubor" value="${esc(p.soubor || '')}" placeholder="https://drive.google.com/…"></div>
    </div>
    <div class="frow">
      <div><label>Další krok — do kdy</label><input type="date" id="pp-dalsido" value="${esc(p.dalsiDo || '')}"></div>
      <div><label>Další krok — co</label><input type="text" id="pp-dalsico" value="${esc(p.dalsiCo || '')}" placeholder="zavolat, připomenout se…"></div>
    </div>
    <label>Poznámky</label><textarea id="pp-pozn" style="min-height:54px">${esc(p.poznamka || '')}</textarea>
    ${p.stav === 'prohrano' && p.duvod ? `<div class="note">Prohráno — důvod: <b>${esc(p.duvod)}</b></div>` : ''}
    <div class="aprv">
      <button class="btn amber" onclick="popUloz('${nova ? 'nova' : p.id}')">💾 Uložit</button>
      ${!nova && dal ? `<button class="btn dark" onclick="popUloz('${p.id}','${dal[0]}')">${dal[1]}</button>` : ''}
      ${!nova && (p.stav === 'odeslana' || p.stav === 'cn') ? `<button class="btn ok" onclick="popVyhrano('${p.id}')">🏆 Vyhráno — založit stavbu</button>` : ''}
      <button class="btn ghost" onclick="closeModal()">Zavřít</button>
    </div>
    ${!nova ? `<div class="aprv" style="margin-top:6px">
      ${popAktivni(p) ? `<button class="btn ghost sm" onclick="popUzavritDotaz('${p.id}','prohrano')">✕ Prohráno</button>
        <button class="btn ghost sm" onclick="popUzavritDotaz('${p.id}','nedela')">Nedělá se</button>` : `<button class="btn ghost sm" onclick="popUloz('${p.id}','${p.cnOdeslana ? 'odeslana' : (p.cn ? 'cn' : 'nova')}')">↩ Vrátit mezi rozpracované</button>`}
      <button class="btn ghost sm" onclick="popUkol('${p.id}')">📌 Udělat úkol</button>
      ${p.soubor ? `<a class="btn ghost sm" href="${esc(p.soubor)}" target="_blank" rel="noopener">📄 Otevřít CN</a>` : ''}
      ${p.tel ? `<a class="btn ghost sm" href="tel:${esc(String(p.tel).replace(/\s/g, ''))}">📞 Zavolat</a>` : ''}
      <button class="btn ghost sm" title="Smazat poptávku" onclick="popSmazat('${p.id}')">🗑</button>
    </div>` : ''}
    ${hist.length ? `<div class="muted" style="font-size:11.5px;margin-top:10px;line-height:1.6"><b>Historie</b><br>${hist.slice(0, 12).map(h => esc((h.kdy || '').slice(0, 10).split('-').reverse().map(Number).join('. ') + ' · ' + (h.kdo || '?') + ' · ' + (h.co || ''))).join('<br>')}</div>` : ''}`);
}
function popPrectiFormular() {
  const v = id => (($('#' + id) || {}).value || '').trim();
  return {
    jmeno: v('pp-j'), typ: v('pp-typ'), tel: v('pp-tel'), email: v('pp-mail'), adresa: v('pp-adr'), zdroj: v('pp-zdroj'),
    popis: v('pp-popis'), prijato: v('pp-prijato'), cena: parseFloat(v('pp-cena')) || 0,
    prohlidka: v('pp-prohl'), prohlidkaCas: v('pp-prohlcas'), prohlidkaKdo: v('pp-prohlkdo'),
    cnOdeslana: v('pp-odesl'), soubor: v('pp-soubor'), dalsiDo: v('pp-dalsido'), dalsiCo: v('pp-dalsico'), poznamka: v('pp-pozn')
  };
}
function popStopa(co) { return { kdy: new Date().toISOString(), kdo: fullName(S.me || {}), co }; }
/* Dalsi volne cislo CN v roce. Citac v /poptavky/_citac drzi posledni
   pridelene poradi; pro jistotu se srovna i s tim, co uz v Deniku je
   (poptavky a stavby s cislem CN<rok><poradi>), aby navazal na cisla
   prevzata z tabulky nebo zapsana rucne. Transakce = zadne dvojniky. */
async function popPridelCN() {
  const rok = isoToday().slice(0, 4);
  const re = new RegExp('^CN' + rok + '(\\d{4})$');
  let maxZname = 0;
  popVse().map(p => p.cn).concat(S.projects.map(p => p.cn)).forEach(c => { const m = re.exec(String(c || '').trim()); if (m) maxZname = Math.max(maxZname, parseInt(m[1], 10)); });
  const ref = db.collection('poptavky').doc('_citac');
  return db.runTransaction(async tx => {
    const d = await tx.get(ref);
    const posl = Math.max(maxZname, (d.exists && d.data()['r' + rok]) || 0);
    const dalsi = posl + 1;
    tx.set(ref, { ['r' + rok]: dalsi }, { merge: true });
    return 'CN' + rok + String(dalsi).padStart(4, '0');
  });
}
async function popUloz(id, novyStav) {
  const d = popPrectiFormular();
  if (!d.jmeno) { toast('Vyplň jméno'); return; }
  const nova = id === 'nova';
  const stary = nova ? null : popById(id);
  if (!nova && !stary) return;
  try {
    const stav = novyStav || (nova ? 'nova' : stary.stav);
    const zapis = { ...d, stav, zmenil: fullName(S.me || {}), zmenilKdy: FV() };
    const stopy = [];
    if (nova) stopy.push(popStopa('poptávka založena'));
    if (novyStav && (!stary || stary.stav !== novyStav)) stopy.push(popStopa('stav: ' + POP_STAVY[novyStav][1].replace(/^[✓✕] /, '')));
    if (stary && (stary.cena || 0) !== d.cena && d.cena) stopy.push(popStopa('cena CN ' + kc(d.cena) + ' Kč'));
    /* cislo CN az ve chvili, kdy se nabidka zacne delat */
    if ((stav === 'cn' || stav === 'odeslana') && !(stary && stary.cn)) { zapis.cn = await popPridelCN(); stopy.push(popStopa('přiděleno číslo ' + zapis.cn)); }
    if (stav === 'odeslana' && !d.cnOdeslana) zapis.cnOdeslana = isoToday();
    if (stav === 'nova' && nova && !d.dalsiDo) { zapis.dalsiDo = isoToday(); zapis.dalsiCo = d.dalsiCo || 'zavolat'; }
    if (stopy.length) zapis.hist = firebase.firestore.FieldValue.arrayUnion(...stopy);
    if (nova) { zapis.createdAt = FV(); zapis.zalozil = fullName(S.me || {}); if (S.popReportKlic) zapis.reportKlic = S.popReportKlic; await db.collection('poptavky').add(zapis); }
    else await db.collection('poptavky').doc(id).update(zapis);
    S.popReportKlic = null;
    closeModal(); toast(zapis.cn ? 'Uloženo ✓ — číslo ' + zapis.cn : 'Uloženo ✓'); render();
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
function popUzavritDotaz(id, stav) {
  const p = popById(id); if (!p) return;
  if (stav === 'nedela') { popUzavrit(id, 'nedela', ''); return; }
  modal(`<h3>✕ Prohráno: ${esc(p.jmeno || '')}</h3>
    <label>Proč to nevyšlo</label><select id="pp-duvod">${POP_DUVODY.map(x => `<option>${esc(x)}</option>`).join('')}</select>
    <div class="note">Důvod se počítá do přehledu — za rok je vidět, na čem zakázky padají.</div>
    <div class="aprv"><button class="btn amber" onclick="popUzavrit('${id}','prohrano',$('#pp-duvod').value)">Uložit</button>
    <button class="btn ghost" onclick="popModal('${id}')">Zpět</button></div>`);
}
async function popUzavrit(id, stav, duvod) {
  try {
    await db.collection('poptavky').doc(id).update({ stav, duvod: duvod || '', dalsiDo: '', dalsiCo: '', zmenil: fullName(S.me || {}), zmenilKdy: FV(),
      hist: firebase.firestore.FieldValue.arrayUnion(popStopa(stav === 'prohrano' ? 'prohráno' + (duvod ? ' — ' + duvod : '') : 'nedělá se')) });
    closeModal(); toast('Uloženo ✓'); render();
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
/* Vyhrano: z poptavky se stane Stavba. Kontakt na klienta jde do admin-only
   /kontakty (stejne jako ve formulari stavby) — na stavbu samotnou nepatri. */
async function popVyhrano(id) {
  const d = popPrectiFormular();
  const p = popById(id); if (!p) return;
  if (!d.jmeno) { toast('Vyplň jméno'); return; }
  const nazev = d.jmeno + (d.adresa ? ' – ' + d.adresa : '');
  if (!await potvrd('Vyhráno 🏆\n\nZaložit stavbu „' + nazev + '"' + (p.cn ? ' (' + p.cn + ')' : '') + '?\n\nPřevezme jméno, adresu, číslo CN a typ. Stav bude Příprava — GPS, složku na Disku a harmonogram doplníš ve Stavbách.', 'Založit stavbu')) return;
  try {
    const cn = p.cn || await popPridelCN();
    const ref = await db.collection('projects').add({
      name: nazev, cn, client: d.jmeno, address: d.adresa, type: d.typ, resp: '', stav: 'Příprava', phase: '',
      gps: null, driveFolderId: '', handover: '', active: true, milestones: [], createdAt: FV()
    });
    if (d.email || d.tel) await db.collection('kontakty').doc(kontaktKlicStavby(ref.id)).set({ email: d.email, tel: d.tel }).catch(() => {});
    await db.collection('poptavky').doc(id).update({ ...d, cn, stav: 'vyhrano', pid: ref.id, dalsiDo: '', dalsiCo: '', zmenil: fullName(S.me || {}), zmenilKdy: FV(),
      hist: firebase.firestore.FieldValue.arrayUnion(popStopa('vyhráno — založena stavba')) });
    closeModal(); toast('Stavba založena ✓'); render();
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function popSmazat(id) {
  const p = popById(id); if (!p) return;
  if (!await potvrd('Smazat poptávku „' + (p.jmeno || '') + '"?' + (p.cn ? '\n\nČíslo ' + p.cn + ' zůstane vynechané, znovu se nepřidělí.' : '') + '\n\nSmazání nejde vrátit zpět.', 'Smazat')) return;
  try {
    await db.collection('poptavky').doc(id).delete();
    /* poptavka z reportu by se zitra zapsala znovu — zapamatovat, ze ji nechceme */
    if (p.reportKlic) await db.collection('poptavky').doc('_citac').set({ ignor: firebase.firestore.FieldValue.arrayUnion(String(p.reportKlic).replace(/^card_/, '')) }, { merge: true }).catch(() => {});
    toast('Poptávka smazána'); render();
  }
  catch (e) { toast('Nesmazalo se — ' + dbErrText(e)); }
}
function popUkol(id) {
  const p = popById(id); if (!p) return;
  S.ukolPredloha = { title: 'Poptávka ' + (p.jmeno || '') + (p.dalsiCo ? ' – ' + p.dalsiCo : ''), popis: [p.popis, p.adresa, p.tel].filter(Boolean).join('\n') };
  ukolModal('novy');
}
/* Hledani v evidenci bez prekresleni (pole by jinak ztracelo kurzor). */
function popHledej(q) {
  q = String(q || '').trim().toLowerCase();
  document.querySelectorAll('#poptab tr[data-hledat]').forEach(tr => { tr.style.display = !q || tr.getAttribute('data-hledat').indexOf(q) >= 0 ? '' : 'none'; });
}
/* ---- Poptávky z mailu se zapisují samy ----
   Ranni uloha uz kazde rano tridi postu a nove poptavky (web formular
   i e-mail) dava do Denniho reportu, sekce „Nase nabidky". Denik si je
   odtud prebira sam: jakmile ma vedeni appku otevrenou a v reportu je
   poptavka, kterou evidence jeste nezna, zalozi ji jako Novou s ukolem
   „zavolat — dnes". Karty k uz ocislovanym nabidkam (CN…) se nepreberaji,
   ty v evidenci jsou.
   Dvojniky: dokument ma pevne id podle karty reportu (r_<id>) a zaklada se
   v transakci, takze dva otevrene Deniky nezalozi totez dvakrat. Smazana
   poptavka se zapise do _citac.ignor, aby se druhy den nevratila. */
function popZReportuKandidati() {
  const c = S.dashObsah; if (!c) return [];
  const sek = (c.sections || []).find(x => x.id === 'nabidky'); if (!sek) return [];
  return (sek.entries || []).filter(e => e && e.id && e.name
    && !/CN\s?\d{6,}/i.test((e.subject || '') + ' ' + e.id)
    && (/^web formul/i.test(e.subject || '') || /popt[aá]vk/i.test((e.subject || '') + ' ' + (e.desc || ''))));
}
function popZReportuData(e) {
  const web = /^web formul/i.test(e.subject || '');
  const telo = String(e.subject || '').replace(/^web formul[aá][rř]\s*[–-]\s*/i, '');
  const casti = telo.split(', ');
  const tel = (/tel\.?\s*:?\s*(\+?\d[\d ]{7,14}\d)/i.exec(e.desc || '') || [])[1] || '';
  const dm = /(\d{1,2})\.\s*(\d{1,2})\./.exec(e.desc || '');
  let prijato = isoToday();
  if (dm) { const k = isoToday().slice(0, 4) + '-' + String(dm[2]).padStart(2, '0') + '-' + String(dm[1]).padStart(2, '0'); if (k <= isoToday()) prijato = k; }
  return {
    jmeno: String(e.name).slice(0, 120), tel: tel.trim(), email: '', adresa: casti.slice(1).join(', ').slice(0, 200),
    typ: /malov|výmalb|vymalb|nátěr/i.test(telo) && !/reko/i.test(telo) ? 'Malování' : 'REKO',   /* z webu chodi hlavne rekonstrukce bytu */ zdroj: web ? 'Web – formulář' : 'E-mail',
    popis: (casti[0] || telo).slice(0, 300), poznamka: String(e.desc || '').slice(0, 800), prijato, cena: 0,
    prohlidka: '', prohlidkaCas: '', prohlidkaKdo: '', cnOdeslana: '', soubor: '', dalsiDo: isoToday(), dalsiCo: 'zavolat',
    stav: 'nova', reportKlic: 'card_' + e.id, zReportu: true, zalozil: 'ranní report'
  };
}
let _popAutoBezi = false;
async function popZReportuAuto() {
  if (_popAutoBezi || S.nahled || !jsemVedeni() || !S.poptavkyNacteno || !S.dashObsah) return;
  const citac = (S.poptavky || []).find(p => p.id === '_citac') || {};
  const ignor = citac.ignor || [];
  const znam = popVse();
  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
  const novi = popZReportuKandidati().filter(e => ignor.indexOf(e.id) < 0
    && !znam.some(p => p.id === 'r_' + e.id || p.reportKlic === 'card_' + e.id || (popAktivni(p) && norm(p.jmeno) === norm(e.name))));
  if (!novi.length) return;
  _popAutoBezi = true;
  let zalozeno = 0;
  try {
    for (const e of novi) {
      const ref = db.collection('poptavky').doc('r_' + String(e.id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80));
      const ok = await db.runTransaction(async tx => {
        const d = await tx.get(ref); if (d.exists) return false;
        tx.set(ref, { ...popZReportuData(e), createdAt: FV(), hist: [{ kdy: new Date().toISOString(), kdo: 'ranní report', co: 'poptávka z mailu zapsána automaticky' }] });
        return true;
      }).catch(() => false);
      if (ok) zalozeno++;
    }
  } finally { _popAutoBezi = false; }
  if (zalozeno) toast('📥 Z ranního reportu ' + (zalozeno === 1 ? 'přibyla 1 poptávka' : 'přibylo ' + zalozeno + (zalozeno < 5 ? ' poptávky' : ' poptávek')));
}
/* Z Denniho reportu: tlacitko „Zalozit poptavku" u e-mailu. */
function poptavkaZReportu(d) {
  if (!jsemVedeni() || S.nahled) return;
  S.popReportKlic = String(d.klic || '').slice(0, 120);
  popModal('nova', { jmeno: String(d.jmeno || '').slice(0, 120), popis: String(d.popis || '').slice(0, 1500), zdroj: 'Jiné' });
}

/* ---- Hodinova sazba a jeji historie ----
   Sazba zije v /sazby/{userId} jako { h, c, hist }. Pole h a c jsou POSLEDNI
   (aktualni) sazba — kvuli seznamu uzivatelu a starym datum. hist je pole
   zaznamu { od:'YYYY-MM-DD', h, c, kdo, kdy }.
   Duvod: report nasobil hodiny za JAKEKOLI obdobi dnesni sazbou, takze
   po zvyseni sazby se prepocitala i uz vyplacena minulost — cerven vytisteny
   v cervnu na 48 000 dnes ukazoval 52 800. Ted se kazdy den ocenuje sazbou
   platnou TEN den.
   Proc pole a ne podkolekce: report potrebuje historii vsech vybranych lidi
   naraz, takze by slo o collectionGroup dotaz — a ten chce vlastni zastupne
   pravidlo i rucni index. Presne na tom uz jednou uvazl souhlas investora
   pres /actions. Navic sazba a jeji historie se musi menit jednim zapisem.
   POZOR: uvnitr pole nejde pouzit serverTimestamp (Firestore zapis odmitne),
   proto je 'kdy' obycejne datum. */
const SAZBA_ODJAKZIVA = '2000-01-01';   /* sazba, ktera platila jeste pred zavedenim historie */

/* Zaznamy historie serazene podle data, bez smeti. */
function sazbaHist(s) {
  return (s && Array.isArray(s.hist) ? s.hist : [])
    .filter(z => z && typeof z.od === 'string' && z.od && typeof z.h === 'number')
    .slice().sort((a, b) => a.od < b.od ? -1 : a.od > b.od ? 1 : 0);
}
/* Sazba platna pro cloveka v konkretni den; null = sazba k tomu dni neni.
   - bez historie plati aktualni sazba (stara data — jinak by se vsem lidem
     vynulovaly uz vytistene reporty),
   - den PRED prvnim zaznamem dostane nejstarsi znamou sazbu, ne tu dnesni,
   - zaznam s h == 0 znamena „tady sazba skoncila" (clovek prestal byt
     v parte); dny od nej dal jsou zase bez sazby. */
function sazbaKeDni(udi, den) {
  const s = S.sazby[udi];
  if (!s) return null;
  const hist = sazbaHist(s);
  if (!hist.length) return s.h ? { h: s.h, c: s.c || 0, od: null } : null;
  let plati = null;
  for (const z of hist) { if (z.od <= den) plati = z; else break; }
  if (!plati) plati = hist[0];
  return plati.h ? { h: plati.h, c: plati.c || 0, od: plati.od } : null;
}
/* Penize za jednu bunku reportu — den po dni, sazbou platnou ten den.
   Kdyby rozpad po dnech chybel (starsi verze v telefonu), spocita se cela
   bunka sazbou platnou k poslednimu dni obdobi — report nikdy nespadne
   a nikdy neukaze nulu misto penez. */
function penizeZaHodiny(udi, h) {
  const dny = (h && Array.isArray(h.poDnech) && h.poDnech.length)
    ? h.poDnech : [{ den: S.repTo || isoToday(), h: (h && h.h) || 0 }];
  let hruba = 0, cista = 0, maCistou = false, hodBezSazby = 0;
  const pouzite = {};
  dny.forEach(d => {
    const hod = d.h || 0;
    const s = sazbaKeDni(udi, d.den);
    if (!s) { hodBezSazby += hod; return; }
    hruba += hod * s.h;
    /* Bez ciste sazby dostane clovek celou hrubou — stejne to pocital
       i dosavadni export, aby souhrny sedely. */
    cista += hod * (s.c || s.h);
    if (s.c) maCistou = true;
    const k = s.h + '|' + (s.c || 0);
    if (!pouzite[k]) pouzite[k] = { h: s.h, c: s.c || 0, od: s.od, hod: 0, dni: 0 };
    pouzite[k].hod += hod;
    if (hod > 0) pouzite[k].dni++;
  });
  const sazby = Object.keys(pouzite).map(k => pouzite[k]).sort((a, b) => a.h - b.h);
  return { hruba, cista, maCistou, hodBezSazby, sazby };
}
/* Popisek sazeb pod bunkou reportu. Jedna sazba = presne stejny vzhled
   jako driv. Vic sazeb = vypsat kazdou zvlast i s tim, kolik hodin a dnu
   na ni padlo — at si to Katka umi prepocitat na papire. */
function sazbyPopisek(p) {
  const chybi = p.hodBezSazby > 0 ? `<span class="badge b-red">${p.sazby.length ? fmtH(p.hodBezSazby) + ' bez sazby!' : 'chybí sazba!'}</span>` : '';
  if (!p.sazby.length) return chybi || '<span class="badge b-red">chybí sazba!</span>';
  if (p.sazby.length === 1) {
    const s = p.sazby[0];
    return (s.c ? `<span class="badge b-wait">hrubá ${s.h}</span> <span class="badge b-ok">čistá ${s.c}</span>`
                : `<span class="badge b-wait">${s.h} Kč/h</span>`) + (chybi ? '<br>' + chybi : '');
  }
  const n = p.sazby.length;
  return `<span class="badge b-wait">⇄ v období ${n} ${n < 5 ? 'sazby' : 'sazeb'}</span><br>`
    + p.sazby.map(s => `<span class="muted" style="font-size:11px">${s.h} Kč/h${s.c ? ` (čistá ${s.c})` : ''} · ${fmtH(s.hod)} · ${s.dni} ${s.dni === 1 ? 'den' : s.dni < 5 ? 'dny' : 'dní'}</span>`).join('<br>')
    + (chybi ? '<br>' + chybi : '');
}
/* Poskladá novy obsah dokumentu /sazby/{id} vcetne historie.
   Vraci null, kdyz se nema nic menit — bez toho by kazde otevreni
   a ulozeni karty pridalo dalsi zbytecny zaznam. */
function sazbySloz(stara, od, h, c) {
  const hist = sazbaHist(stara);
  /* Stara sazba bez historie dostane zaznam „odjakziva". Bez nej by se
     vsechny uz vytistene reporty prepocitaly novou sazbou. */
  if (!hist.length && stara && stara.h) {
    const p0 = { od: SAZBA_ODJAKZIVA, h: stara.h, kdo: 'převod dat', kdy: isoToday() };
    if (stara.c) p0.c = stara.c;
    hist.push(p0);
  }
  let plati = null;
  for (const z of hist) { if (z.od <= od) plati = z; else break; }
  if (plati && plati.h === h && (plati.c || 0) === (c || 0) && !hist.some(z => z.od === od)) return null;
  const zaznam = { od, h, kdo: fullName(S.me || {}).trim() || 'vedení', kdy: isoToday() };
  if (c) zaznam.c = c;
  const i = hist.findIndex(z => z.od === od);
  if (i >= 0) hist[i] = zaznam; else hist.push(zaznam);
  hist.sort((a, b) => a.od < b.od ? -1 : a.od > b.od ? 1 : 0);
  const posl = hist[hist.length - 1];
  const out = { hist };
  if (posl.h) { out.h = posl.h; if (posl.c) out.c = posl.c; }
  return out;
}
/* ---- Reporty — hodiny z docházky ---- */
/* Hodiny za obdobi. Vlastni matematika je ve vypocty.js, aby se dala
   otestovat samostatne — otevri test.html a uvidis zelena/cervena. */
function hoursFromAttendance(from, to) {
  /* Seskupuje se podle CLOVEKA A STAVBY, ne podle dne — smenu pres pulnoc
     musi rozdelit az Vypocty.spocitejSmeny(), ktere odchod v 6:00 rano
     pripoji ke smene z predchoziho vecera. Driv se seskupovalo i podle dne
     a nocni smena se rozpadla na dva prazdne dny; osm hodin zmizelo.
     Do parovani se proto pousti i den PO konci obdobi (odchod z posledni
     noci), ale zapocita se jen smena, jejiz DEN PRICHODU do obdobi patri. */
  const doPlus1 = shiftISO(to, 1);
  const byKey = {};
  S.attendance.filter(a => a.date >= from && a.date <= doPlus1 && jeSchvaleno(a)).forEach(a => {
    const k = a.userDocId + '|' + a.pid;
    (byKey[k] = byKey[k] || []).push(a);
  });
  const out = {};
  Object.entries(byKey).forEach(([k, recs]) => {
    const [udi, pid] = k.split('|');
    Vypocty.spocitejSmeny(recs).forEach(d => {
      if (d.den < from || d.den > to) return;     /* smena mimo obdobi */
      out[udi] = out[udi] || {};
      out[udi][pid] = out[udi][pid] || { h: 0, dni: 0, incomplete: 0, pauzaMin: 0, pauzaRucni: false, poDnech: [] };
      out[udi][pid].h += d.minuty / 60;
      out[udi][pid].pauzaMin += d.pauzaMin;
      if (d.pauzaRucni) out[udi][pid].pauzaRucni = true;   /* aspon jeden den ma pauzu od vedeni */
      out[udi][pid].dni++;
      if (d.nedokonceno) out[udi][pid].incomplete++;
      /* Rozpad po dnech — potrebuje ho vyplata, kdyz se cloveku behem
         obdobi zmenila sazba: kazdy den se nasobi tou, ktera tehdy platila. */
      out[udi][pid].poDnech.push({ den: d.den, h: d.minuty / 60 });
    });
  });
  return out;
}
/* Koho report nabizi. Neaktivni clovek tu MUSI byt taky — jinak se mu neda
   spocitat posledni vyplata, a aplikace pritom u mazani sama radi „prepni ho
   na neaktivniho". Odlisi se sedou, nevynecha se. Aktivni jdou napred. */
/* Kdo dela NA HODINY (picha dochazku, ma sazbu, je v reportu a vyplatach):
   parta — a od 3. 11. 2026 i clovek z vedeni s prepinacem naHodiny
   (Katka: fakturace jako vedeni, ale placena hodinove; zadal Marco). */
function delaNaHodiny(u) {
  const t = (u && u.typ) || {};
  return !!((t.teren && !t.kanc) || (t.kanc && u.naHodiny));
}
function repTerenni() {
  return S.users.filter(delaNaHodiny)
    .sort((a, b) => (a.active === false ? 1 : 0) - (b.active === false ? 1 : 0));
}
/* Prazdne policko „Od" drive propustilo do reportu vsechno, co bylo v pameti
   (podminka a.date >= '' plati vzdycky), a nadpis pritom ukazoval prazdne
   obdobi. Radeji nic nez spatny podklad pro vyplaty. */
function repObdobiOk() { return !!(S.repFrom && S.repTo && S.repFrom <= S.repTo); }
/* Skok po celych mesicich. Vychazi z mesice pole „Od" — kdyz je tam
   10. srpna, „predchozi mesic" da 1.–31. cervence, ne posun o 30 dni.
   Report se vzdy shodi na nenactenu, aby se necetla stara tabulka
   s novymi daty v hlavicce. */
function repMesicPosun(k) {
  const m = mesicPosun((S.repFrom || isoToday()).slice(0, 7), k);
  S.repFrom = mesicPrvni(m); S.repTo = mesicPosledni(m);
  S.repLoaded = false; render();
}
function repMesicTento() {
  const m = mesicTed();
  S.repFrom = mesicPrvni(m); S.repTo = mesicPosledni(m);
  S.repLoaded = false; render();
}
function pgReporty() {
  const teren = repTerenni();
  const sel = S.repWorkers, selP = S.repProjects;
  return `
  <div class="strip"><h1>Reporty — Odpracované hodiny na stavbě</h1><span class="sp"></span></div>
  <main>
    <div class="card">
      <h3>📋 Přehled odpracovaných hodin</h3>
      <div class="grid2">
        <div>
          <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">
            <label>Terénní pracovníci (${sel.length} z ${teren.length})</label>
            <button class="btn ghost sm" onclick="repVsichniW()">${teren.length && teren.every(u => sel.includes(u.id)) ? '✕ Zrušit výběr' : '✓ Vybrat všechny'}</button>
          </div>
          <div class="chipselect">${teren.map(u => { const ne = u.active === false; return `<button class="${sel.includes(u.id) ? 'active' : ''}" style="${ne ? 'opacity:.55' : ''}" onclick="repTogW('${u.id}')">${esc(fullName(u))}${ne ? ' · neaktivní' : ''}${S.sazby[u.id] ? '' : ' ⚠'}</button>`; }).join('') || '<span class="muted">žádní pracovníci</span>'}</div>
        </div>
        <div>
          <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap">
            <label>Stavby (${selP.length} z ${S.projects.length})</label>
            <button class="btn ghost sm" onclick="repVsechnyP()">${S.projects.length && S.projects.every(p => selP.includes(p.id)) ? '✕ Zrušit výběr' : '✓ Vybrat všechny'}</button>
          </div>
          <div class="chipselect">${S.projects.map(p => `<button class="${selP.includes(p.id) ? 'active' : ''}" onclick="repTogP('${p.id}')">${esc(p.name)}</button>`).join('')}</div>
        </div>
      </div>
      <div class="aprv" style="align-items:center">
        <button class="btn ghost sm" title="Nastaví období na celý předchozí měsíc" onclick="repMesicPosun(-1)">‹ Předchozí měsíc</button>
        <button class="btn ghost sm" onclick="repMesicTento()">Tento měsíc</button>
        <button class="btn ghost sm" title="Nastaví období na celý následující měsíc" onclick="repMesicPosun(1)">Následující měsíc ›</button>
      </div>
      <div class="aprv" style="align-items:center">
        <span class="muted">Od</span><input type="date" id="rep-from" value="${S.repFrom}" style="max-width:150px" onchange="S.repFrom=this.value;S.repLoaded=false;render()">
        <span class="muted">do</span><input type="date" id="rep-to" value="${S.repTo}" style="max-width:150px" onchange="S.repTo=this.value;S.repLoaded=false;render()">
        <button class="btn amber" onclick="nactiReport()">${S.dotahuji ? '<span class="spin"></span> NAČÍTÁM…' : 'NAČÍST REPORT'}</button>
      </div>
    </div>
    ${!repObdobiOk() ? `<div class="note" style="color:var(--red)">⚠ <b>Vyplň celé období.</b> Chybí datum „Od" nebo „do", nebo je „Od" později. Report se nenačte — bez období by se do výplat započítalo všechno, co je zrovna v paměti.</div>`
      : S.repFrom < oknoOd() ? `<div class="note">📅 Období sahá před posledních ${OKNO_DNU} dní — starší docházka se dotáhne z databáze při načtení reportu.</div>` : ''}
    ${S.repLoaded ? repTable() : `
    <div class="card"><div class="empty">ℹ️ Žádný report není načten<br><span class="muted">1. Vyber pracovníky · 2. Vyber stavby · 3. Načíst report</span></div></div>`}
  </main>`;
}
/* Report za starsi obdobi potrebuje data, ktera nemame naživo (viz OKNO_DNU).
   Bez tohohle by tabulka tise ukazala nuly — a to je podklad pro vyplaty. */
/* Zapisy starsi nez okno nejsou naživo — dotahnou se na pozadani. */
/* Kam az jsme se prohledali. Driv se mez pocitala z nejstarsiho zapisu
   v pameti — a kdyz byl usek prazdny, nic nepribylo, mez se neposunula
   a dalsi tuknuti prohledalo tentyz prazdny usek porad dokola. Diru delsi
   nez tri mesice tak neslo prekonat vubec a hlaska tvrdila „starsi zapisy
   uz nejsou", i kdyz jich v databazi lezely stovky. */
async function dotahniZapisy() {
  const zPameti = S.entries.reduce((m, e) => (e.date && e.date < m ? e.date : m), oknoOd());
  let mez = (S.zapisyOd && S.zapisyOd < zPameti) ? S.zapisyOd : zPameti;
  const zacatek = mez;
  S.dotahuji = true; render();
  let pribylo = 0;
  try {
    for (let kolo = 0; kolo < 3; kolo++) {
      const do_ = shiftISO(mez, -1), od = shiftISO(mez, -91);
      const snap = await db.collection('entries').where('date', '>=', od).where('date', '<=', do_).get();
      const mam = new Set(S.entries.map(e => e.id));
      pribylo += snap.docs.filter(d => !mam.has(d.id)).length;
      archivujDotazene('entries', snap.docs.map(d => ({ id: d.id, ...d.data() })));
      mez = od; S.zapisyOd = od;                 /* posunout VZDY, i kdyz bylo prazdno */
      if (pribylo) break;
    }
    toast(pribylo
      ? 'Načteno ' + pribylo + ' starších zápisů ✓'
      : 'V období od ' + fmtISO(S.zapisyOd) + ' do ' + fmtISO(shiftISO(zacatek, -1)) + ' nic není — ťukni znovu pro ještě starší.');
  } catch (e) { toast('Nepovedlo se načíst: ' + dbErrText(e)); }
  S.dotahuji = false; render();
}

/* Krizova kontrola reportu ("chybi zapis") porovnava dochazku se zapisy
   deniku — jenze naživo je jen okno poslednich 30 dni. Bez dotazeni zapisu
   za zvolene obdobi by u kazdeho starsiho dne falesne svitilo "chybi zapis"
   a vedeni by pred vyplatou proverovalo neexistujici diry. */
S.dotazenoZapisy = S.dotazenoZapisy || [];
async function dotahniZapisyProReport(from, to) {
  if (!from || !to || from > to) return;
  if (from >= oknoOd()) return;                       // uz to mame naživo
  const klic = from + '..' + to;
  if (S.dotazenoZapisy.includes(klic)) return;
  try {
    const snap = await db.collection('entries')
      .where('date', '>=', from).where('date', '<=', to).get();
    archivujDotazene('entries', snap.docs.map(d => ({ id: d.id, ...d.data() })));
    S.dotazenoZapisy.push(klic);
  } catch (e) {
    toast('Starší zápisy deníku se nepodařilo načíst: ' + dbErrText(e));
  }
}

async function nactiReport() {
  if (!repObdobiOk()) { S.repLoaded = false; toast('Vyplň celé období.'); render(); return; }
  /* +1 den: smena pres pulnoc z posledniho dne obdobi ma odchod az rano —
     bez nej by hodiny za posledni noc starsiho mesice tise chybely. */
  await dotahniDochazku(S.repFrom, shiftISO(S.repTo, 1));
  await dotahniZapisyProReport(S.repFrom, S.repTo);
  S.repLoaded = true; render();
}

/* Zmena vyberu uz tabulku neschovava — dochazka za obdobi je v pameti, staci
   ji prepocitat. Z databaze se dotahuje jen pri zmene obdobi, to hlidaji
   policka s datem (ta S.repLoaded shazuji dal). */
function repTogW(id) { const i = S.repWorkers.indexOf(id); i >= 0 ? S.repWorkers.splice(i, 1) : S.repWorkers.push(id); render(); }
function repTogP(id) { const i = S.repProjects.indexOf(id); i >= 0 ? S.repProjects.splice(i, 1) : S.repProjects.push(id); render(); }
function repVsichniW() {
  const t = repTerenni();
  const vse = t.length && t.every(u => S.repWorkers.includes(u.id));
  S.repWorkers = vse ? [] : t.map(u => u.id);
  render();
}
function repVsechnyP() {
  const vse = S.projects.length && S.projects.every(p => S.repProjects.includes(p.id));
  S.repProjects = vse ? [] : S.projects.map(p => p.id);
  render();
}
function repTable() {
  const sel = S.repWorkers, selP = S.repProjects;
  if (!repObdobiOk()) return '<div class="card"><div class="empty">Vyplň celé období.</div></div>';
  if (!sel.length || !selP.length) return '<div class="card"><div class="empty">Vyber aspoň jednoho pracovníka a stavbu.</div></div>';
  const H = hoursFromAttendance(S.repFrom, S.repTo);
  let totKc = 0, totC = 0, totH = 0, missing = [], anyCista = false, anyIncomplete = false;
  const rows = sel.map(udi => {
    const u = userById(udi); if (!u) return '';
    let rowKc = 0, rowC = 0, rowH = 0, rowBez = 0, rowCista = false, rowVice = false;
    const cells = selP.map(pid => {
      const h = H[udi] && H[udi][pid];
      if (!h || (!h.h && !h.incomplete)) return '<td class="muted" style="text-align:center">—</td>';
      if (h.incomplete) anyIncomplete = true;
      /* Penize den po dni, sazbou platnou ten den (#34 — historie sazeb).
         Driv se cela bunka nasobila DNESNI sazbou, takze zvyseni sazby
         zpetne prepsalo i uz vyplacene mesice. */
      const p = penizeZaHodiny(udi, h);
      rowKc += p.hruba; rowC += p.cista; rowH += h.h; rowBez += p.hodBezSazby;
      if (p.maCistou) { rowCista = true; anyCista = true; }
      if (p.sazby.length > 1) rowVice = true;
      return `<td style="text-align:center"><b>${p.sazby.length ? kc(p.hruba) + ' Kč' : '⚠'}</b><br><span class="muted">${fmtH(h.h)} · ${h.dni} ${h.dni === 1 ? 'den' : h.dni < 5 ? 'dny' : 'dní'}${h.pauzaMin ? ` · <span title="${h.pauzaRucni ? 'Část pauzy zadalo ručně vedení — ta přebíjí časovač v mobilu.' : 'odečtená pauza na oběd'}">− pauza ${h.pauzaMin} min${h.pauzaRucni ? ' ✏️' : ''}</span>` : ''}${h.incomplete ? ` · <b style="color:var(--red)">${h.incomplete}× neúplný den</b>` : ''}</span><br>${sazbyPopisek(p)}</td>`;
    });
    if (rowBez > 0) missing.push(fullName(u));
    totKc += rowKc; totC += rowC; totH += rowH;
    const diff = rowCista ? rowKc - rowC : 0;
    return `<tr><td><span class="uav" style="margin-right:6px">${ini(u)}</span>${jmenoOdkaz(u)}<br><span class="muted" style="margin-left:34px">${esc(u.role || '')}</span>${rowVice ? '<br><span class="badge b-wait" style="margin-left:34px">sazba se v období měnila</span>' : ''}</td>${cells.join('')}<td style="text-align:center"><b>${kc(rowKc)} Kč${rowBez > 0 ? ' ⚠' : ''}</b>${diff > 0 ? `<br><span class="muted">čistá: ${kc(rowC)} Kč</span><br><span class="badge b-wait">vedoucímu party: ${kc(diff)} Kč</span>` : ''}</td><td style="text-align:center"><b>${fmtH(rowH)}</b></td></tr>`;
  });
  // křížová kontrola proti deníku
  /* Hodiny na stavbach, ktere NEJSOU zaskrtnute. Jedna zapomenuta stavba
     jinak tise ubere hodiny z vyplaty a nikde to nebylo videt. Bere se to
     ze stejneho H jako tabulka, takze i tady plati „jen schvalena dochazka". */
  const mimo = {};
  let mimoH = 0;
  sel.forEach(udi => {
    const byPid = H[udi] || {};
    Object.keys(byPid).forEach(pid => {
      if (selP.includes(pid)) return;
      const h = byPid[pid];
      if (!h.h && !h.incomplete) return;
      mimo[pid] = (mimo[pid] || 0) + h.h;
      mimoH += h.h;
    });
  });
  const mimoSeznam = Object.keys(mimo).sort((a, b) => mimo[b] - mimo[a]);
  // křížová kontrola: dny z DOCHÁZKY vs. existence zápisu v deníku pro stejný projekt a den
  /* Stejny filtr jako u vypoctu hodin: jen vybrane stavby a jen schvalena
     dochazka. Drive to prochazelo vsechny stavby i neschvalene zaznamy,
     takze tabulka a kontrola mluvily kazda o necem jinem. */
  const entryDaySet = new Set(S.entries.map(e => e.date + '|' + e.pid));
  const attPairs = {};
  S.attendance.filter(a => a.date >= S.repFrom && a.date <= S.repTo && sel.includes(a.userDocId)
    && selP.includes(a.pid) && jeSchvaleno(a)).forEach(a => {
    (attPairs[a.userDocId] = attPairs[a.userDocId] || new Set()).add(a.date + '|' + a.pid);
  });
  return `<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
      <h3>🗓 Přehled za období ${fmtISO(S.repFrom)} – ${fmtISO(S.repTo)}</h3>
      <button class="btn dark sm" onclick="repExport()">⬇ Export CSV</button>
    </div>
    ${missing.length ? `<div class="inote">⚠ <b>Chybí hodinová sazba:</b> ${missing.map(esc).join(', ')} — hodiny se evidují, ale nepočítají do Kč. Doplň v Uživatelé.</div>` : ''}
    ${anyIncomplete ? `<div class="inote">⚠ Některé dny mají jen příchod nebo jen odchod — hodiny z nich se nepočítají. Doplň ručně v Organizaci.</div>` : ''}
    <div style="overflow-x:auto;margin-top:10px"><table>
      <tr><th>Terénní pracovník</th>${selP.map(pid => `<th style="text-align:center">🏠 ${esc((proj(pid) || {}).name || '')}</th>`).join('')}<th style="text-align:center">Celkem</th><th style="text-align:center">Celkem hodin</th></tr>
      ${rows.join('')}
      <tr style="background:var(--amber-soft)"><td><b>Celkem</b></td>${selP.map(() => '<td></td>').join('')}<td style="text-align:center"><b style="color:var(--amber-d)">${kc(totKc)} Kč</b>${anyCista ? `<br><span class="muted">čistá: ${kc(totC)} Kč · rozdíl: ${kc(totKc - totC)} Kč</span>` : ''}</td><td style="text-align:center"><b style="color:var(--amber-d)">${fmtH(totH)}</b></td></tr>
    </table></div>
    ${mimoSeznam.length ? `<div style="background:#fdeceb;border:1px dashed #e6a79f;border-radius:8px;padding:9px 12px;font-size:12.5px;margin-top:10px;color:var(--red)">
      ⚠ <b>Pozor — ${mimoSeznam.length === 1 ? 'jedna stavba není ve výběru' : 'některé stavby nejsou ve výběru'}.</b>
      Vybraní lidé mají v tomto období ještě <b>${fmtH(mimoH)}</b> na stavbách, které nejsou zaškrtnuté:
      ${mimoSeznam.map(pid => `${esc((proj(pid) || {}).name || 'smazaná stavba')} (${fmtH(mimo[pid])})`).join(', ')}.
      Tyhle hodiny se do tabulky ani do exportu nepočítají — pokud tam patří, zaškrtni je nahoře.
    </div>` : ''}
    <div class="card" style="margin-top:12px;background:#f8fafc">
      <h3>🔎 Křížová kontrola proti deníku</h3>
      ${sel.map(udi => { const u = userById(udi); if (!u) return ''; const pairs = [...(attPairs[udi] || [])]; const missing = pairs.filter(k => !entryDaySet.has(k)); const okk = missing.length === 0; return `
        <div class="urow"><span>${okk ? '✅' : '⚠️'}</span><b>${jmenoOdkaz(u)}</b>
        <span class="muted" style="margin-left:auto">docházka: <b>${pairs.length} dní</b> · deník existuje pro <b>${pairs.length - missing.length}</b> z nich${okk ? '' : ` — <b style="color:var(--red)">chybí zápis: ${missing.slice(0, 5).map(k => fmtISO(k.split('|')[0]) + ' (' + esc((proj(k.split('|')[1]) || {}).name || '?') + ')').join(', ')}${missing.length > 5 ? ' +' + (missing.length - 5) + ' dalších' : ''}</b>`}</span></div>`; }).join('')}
      <div class="note">Kontroluje se: každý den z docházky má mít zápis v deníku na stejné stavbě. Chybějící dny prověř před proplacením.</div>
    </div>
  </div>`;
}
/* CSV pro ucetni. Kazda hodnota je v uvozovkach a uvozovka uvnitr se zdvojuje —
   nazev stavby se strednikem uz nerozhodi sloupce. Cisla maji desetinnou carku,
   at je cesky Excel nebere jako text. */
/* Excel/Sheets bere bunku zacinajici = + - @ (nebo tab/CR) jako VZOREC —
   jmeno pracovnika '=SUM(...)' nebo '@cmd' by se u Katky spustilo. Pred
   takovou bunku predsadime apostrof, ktery Excel bere jako 'tohle je text'. */
function repCsvPole(v) {
  let t = String(v === null || v === undefined ? '' : v);
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return '"' + t.replace(/"/g, '""') + '"';
}
function repCsvRadek(pole) { return pole.map(repCsvPole).join(';') + '\n'; }
function repCsvCislo(n) { return String(n).replace('.', ','); }
function repExport() {
  if (!repObdobiOk()) { toast('Vyplň celé období.'); return; }
  const H = hoursFromAttendance(S.repFrom, S.repTo);
  let csv = repCsvRadek(['Pracovnik', 'Stavba', 'Hodiny', 'Dny', 'Neuplne dny', 'Pauza (min)', 'Sazba plati od', 'Sazba hruba', 'Sazba cista', 'Kc hruba', 'Kc cista']);
  let tH = 0, tDni = 0, tNeu = 0, tPauza = 0, tHruba = 0, tCista = 0;
  S.repWorkers.forEach(udi => {
    const u = userById(udi); if (!u) return;
    S.repProjects.forEach(pid => {
      const h = H[udi] && H[udi][pid]; if (!h) return;
      const p = penizeZaHodiny(udi, h);
      const jmenoP = (proj(pid) || {}).name || 'smazaná stavba';
      /* Kdyz se sazba behem obdobi menila, ma stavba VIC RADKU — jeden za
         kazdou sazbu, at si to Katka umi prepocitat na papire. Dny, neuplne
         dny a pauza patri celemu obdobi, ne jedne sazbe, proto jsou jen
         na prvnim radku — soucet CELKEM pak vyjde stejne. */
      const casti = p.sazby.slice();
      if (p.hodBezSazby > 0) casti.push({ h: 0, c: 0, od: null, hod: p.hodBezSazby, dni: 0 });
      if (!casti.length) casti.push({ h: 0, c: 0, od: null, hod: h.h, dni: 0 });
      casti.forEach((cst, i) => {
        /* Bez ciste sazby dostane clovek celou hrubou, takze „Kc cista" = hruba. */
        const hruba = cst.h ? cst.hod * cst.h : 0;
        const cista = cst.h ? cst.hod * (cst.c || cst.h) : 0;
        csv += repCsvRadek([fullName(u), jmenoP,
          repCsvCislo(cst.hod.toFixed(2)), i ? '' : h.dni, i ? '' : (h.incomplete || 0), i ? '' : (h.pauzaMin || 0),
          (cst.od && cst.od !== SAZBA_ODJAKZIVA) ? cst.od : '',
          cst.h ? repCsvCislo(cst.h) : '', cst.c ? repCsvCislo(cst.c) : '',
          cst.h ? Math.round(hruba) : '', cst.h ? Math.round(cista) : '']);
      });
      tH += h.h; tDni += h.dni; tNeu += h.incomplete || 0; tPauza += h.pauzaMin || 0;
      tHruba += p.hruba; tCista += p.cista;
    });
  });
  /* Souhrn se scita z nezaokrouhlenych castek a zaokrouhli se az tady —
     stejne jako radek „Celkem" v tabulce, jinak by se lisily o par korun. */
  csv += repCsvRadek(['CELKEM', '', repCsvCislo(tH.toFixed(2)), tDni, tNeu, tPauza, '', '', Math.round(tHruba), Math.round(tCista)]);
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,﻿' + encodeURIComponent(csv);
  a.download = 'report_hodiny_' + S.repFrom + '_' + S.repTo + '.csv'; a.click();
}

/* ---- Uživatelé ---- */

/* Filtr skupin je VICENASOBNY — Marco chce vidět třeba vedení a suby naráz.
   S.uzivateleFiltr je pole klíčů typu ('kanc','teren','sub','inv').
   Prázdné pole = všichni. Starší uložený stav byl jeden řetězec, proto
   se tu pro jistotu srovnává na pole. */
function uzFiltrPole() {
  const f = S.uzivateleFiltr;
  if (Array.isArray(f)) return f;
  S.uzivateleFiltr = f ? [f] : [];
  return S.uzivateleFiltr;
}
function uzFiltrZapnuty(k) {
  const f = uzFiltrPole();
  return k ? f.indexOf(k) >= 0 : f.length === 0;
}
function uzFiltrPrepni(k) {
  const f = uzFiltrPole();
  if (!k) S.uzivateleFiltr = [];                 /* „Všichni" filtr zruší */
  else {
    const i = f.indexOf(k);
    S.uzivateleFiltr = i >= 0 ? f.filter(x => x !== k) : f.concat([k]);
  }
  render();
}
/* Člověk se ukáže, když patří aspoň do jedné vybrané skupiny A zároveň
   sedí na hledany text. Hleda se ve jmene, mailu a popisu — pri 26 lidech
   uz scrollovani nestacilo. */
function uzFiltrovani() {
  const f = uzFiltrPole();
  const q = (S.uzHledat || '').trim().toLowerCase();
  let lide = f.length ? S.users.filter(u => f.some(k => (u.typ || {})[k])) : S.users;
  if (q) lide = lide.filter(u => (fullName(u) + ' ' + (u.role || '') + ' '
    + (kontaktOsoby(u.id).email || '') + ' ' + (kontaktOsoby(u.id).telefon || '')).toLowerCase().includes(q));
  return lide;
}

/* Jmeno cloveka jako odkaz na jeho kartu (hodiny, poznamky, zaznamy).
   Pouziva se vsude, kde vedeni jmeno vidi — nastenka, dochazka, report —
   at se nemusi vracet do seznamu uzivatelu a hledat ho tam znovu.
   stopPropagation kvuli tabulkam, kde uz kliknuti na radek neco dela. */
function jmenoOdkaz(u) {
  if (!u || !u.id) return esc(fullName(u || {}));
  return `<b class="lnk" style="color:inherit;font-weight:inherit" title="Otevřít kartu člověka"
    onclick="event.stopPropagation();otevriOsobu('${u.id}')">${esc(fullName(u))}</b>`;
}

/* Dva lide se stejnym jmenem se na prihlasovaci obrazovce nedaji rozeznat
   (roster vypisuje jen jmeno a popis) a odpracovane hodiny se pak tise deli
   mezi dve totoznosti. Seznam uzivatelu na to proto upozorni. */
function jmenoKlic(u) { return fullName(u).trim().replace(/\s+/g, ' ').toLowerCase(); }
function jmenovciMapa() {
  const m = {};
  S.users.forEach(u => { const k = jmenoKlic(u); if (k) m[k] = (m[k] || 0) + 1; });
  return m;
}
/* ================= KARTA ČLOVĚKA =================
   Vedení si otevře jednoho člověka a má u něj pohromadě tři věci, které
   byly dosud rozházené po aplikaci: co odpracoval a co uz dostal zaplaceno,
   co si o něm vedení poznamenalo, a jak si píchal.

   Proc to vzniklo: report umi jen souhrn za celou partu a za obdobi. Z nej
   nejde poznat, KTERY den uz je vyplaceny — Katka to musela drzet v hlave
   nebo v Excelu vedle. Ted se den zaskrtne a zustane to v databazi.

   POZOR na vyplacenou castku: uklada se cislo, ktere platilo v okamziku
   vyplaty. Kdyz se sazba pozdeji zmeni zpetne (historie sazeb to umi),
   uz vyplaceny den se prepocitat NESMI — clovek dostal, co dostal.
   Proto se u dne uklada hruba/cista/hodiny, ne jen "ano". */

const MESICE_CS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen',
                   'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];

function mesicTed() { return isoToday().slice(0, 7); }
function mesicPrvni(m) { return m + '-01'; }
/* new Date(rok, mesic, 0) = posledni den PREDCHOZIHO mesice; mesic je tu
   jednickovy (srpen = 8), takze to vrati posledni srpnovy den. */
function mesicPosledni(m) {
  const [r, me] = m.split('-').map(Number);
  return m + '-' + String(new Date(r, me, 0).getDate()).padStart(2, '0');
}
function mesicPosun(m, k) {
  const [r, me] = m.split('-').map(Number);
  const d = new Date(r, me - 1 + k, 1);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}
function mesicNazev(m) {
  const [r, me] = m.split('-').map(Number);
  return MESICE_CS[me - 1] + ' ' + r;
}

/* Odpracovane dny jednoho cloveka za obdobi, uz slozene ze smen.
   Smeny se paruji v ramci JEDNE stavby (stejne jako v reportu) — kdo behem
   dne prejede na druhou stavbu, ma dve smeny a hodiny se sectou.
   Pres pulnoc: spocitejSmeny vrati celou smenu ke dni prichodu, proto se
   ctou zaznamy jeste o den dal a az potom se orizne obdobi. */
function osobaDny(udi, od, doo) {
  const doPlus1 = shiftISO(doo, 1);
  const podleStavby = {};
  S.attendance
    .filter(a => a.userDocId === udi && a.date >= od && a.date <= doPlus1 && jeSchvaleno(a))
    .forEach(a => { (podleStavby[a.pid] = podleStavby[a.pid] || []).push(a); });
  const dny = {};
  Object.keys(podleStavby).forEach(pid => {
    Vypocty.spocitejSmeny(podleStavby[pid]).forEach(d => {
      if (d.den < od || d.den > doo) return;
      const z = dny[d.den] = dny[d.den] || { den: d.den, h: 0, pauzaMin: 0, nedokonceno: false, pidy: [] };
      z.h += d.minuty / 60;
      z.pauzaMin += d.pauzaMin;
      if (d.nedokonceno) z.nedokonceno = true;
      if (z.pidy.indexOf(pid) < 0) z.pidy.push(pid);
    });
  });
  return dny;
}

/* ---- vyplacene dny ----
   Jeden dokument na cloveka a mesic (/vyplaty/{udi}_{RRRR-MM}), uvnitr mapa
   dnu. Kdyby to byl dokument na kazdy den, mel by pripad Ruslana za rok
   pres tri sta dokumentu a nacitani karty by bylo drahe. */
function vyplataId(udi, m) { return udi + '_' + m; }
function vyplatyDne(udi, m) {
  const d = (S.vyplaty || []).find(v => v.id === vyplataId(udi, m));
  return (d && d.dny) || {};
}
async function vyplatuPrepni(udi, m, den) {
  const uz = vyplatyDne(udi, m)[den];
  const ref = db.collection('vyplaty').doc(vyplataId(udi, m));
  /* KAZDA neuspesna cesta konci render() — checkbox se v prohlizeci prepne
     hned pri kliknuti, a bez prekresleni by ukazoval opak toho, co je
     v databazi, klidne az do vecera. */
  if (uz) {
    if (!await potvrd('Zrušit „vyplaceno" u dne ' + fmtISO(den) + '?\n\n'
      + 'Označil(a) to ' + (uz.kdo || '?') + ' ' + fmtISO(uz.kdy) + ' na ' + kc(uz.hruba) + ' Kč.')) { render(); return; }
    await ref.set({ udi, mesic: m, dny: { [den]: firebase.firestore.FieldValue.delete() } }, { merge: true })
      .catch(e => { toast('Neuložilo se — ' + dbErrText(e)); render(); });
    return;
  }
  const dny = osobaDny(udi, mesicPrvni(m), mesicPosledni(m));
  const d = dny[den];
  if (!d || !d.h) { toast('Za ten den nejsou žádné hodiny.'); render(); return; }
  /* Nedokonceny nebo dnesni den se jeste muze zmenit — zmrazena castka by
     pak byla navzdy nizsi, nez co clovek odpracoval. Jde to, ale vedome. */
  if (d.nedokonceno && !await potvrd('Den ' + fmtISO(den) + ' je NEÚPLNÝ — chybí příchod nebo odchod.\n\n'
    + 'Když ho označíš teď, zmrazí se jen částečné hodiny a pozdější doplnění už výplatu nezvýší. Opravdu?', 'Označit i tak')) { render(); return; }
  if (!d.nedokonceno && den >= isoToday() && !await potvrd('Den ' + fmtISO(den) + ' ještě běží — směna se může protáhnout.\n\n'
    + 'Označit až večer je bezpečnější. Opravdu označit teď?', 'Označit i tak')) { render(); return; }
  const p = penizeZaHodiny(udi, { h: d.h, poDnech: [{ den, h: d.h }] });
  if (!p.sazby.length) { toast('⚠ Tomu dni chybí sazba — doplň ji v kartě uživatele.'); render(); return; }
  await ref.set({ udi, mesic: m, dny: { [den]: {
    hruba: Math.round(p.hruba), cista: Math.round(p.cista), hod: Math.round(d.h * 100) / 100,
    kdo: fullName(S.me || {}).trim() || 'vedení', kdy: isoToday()
  } } }, { merge: true }).catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}
/* Hromadne oznaceni: bere jen dny, ktere jeste vyplacene nejsou a maji
   hodiny i sazbu. Uz vyplacene dny nechava byt — jejich castka je zmrazena
   a prepsat ji dnesnim prepoctem by byla tichá zmena historie. */
async function vyplatitZbytekMesice(udi, m) {
  const dny = osobaDny(udi, mesicPrvni(m), mesicPosledni(m));
  const uz = vyplatyDne(udi, m);
  const kdo = fullName(S.me || {}).trim() || 'vedení';
  const zapis = {};
  let celkem = 0, bezSazby = 0;
  let preskoceno = 0;
  Object.keys(dny).sort().forEach(den => {
    const d = dny[den];
    if (uz[den] || !d.h) return;
    /* Nedokonceny nebo jeste bezici den hromadne NEmrazit — smena se muze
       protahnout a zmrazena castka by uz navzdy zustala nizsi. Ty dny se
       oznaci jednotlive, az budou uzavrene. */
    if (d.nedokonceno || den >= isoToday()) { preskoceno++; return; }
    const p = penizeZaHodiny(udi, { h: d.h, poDnech: [{ den, h: d.h }] });
    if (!p.sazby.length) { bezSazby++; return; }
    zapis[den] = { hruba: Math.round(p.hruba), cista: Math.round(p.cista),
                   hod: Math.round(d.h * 100) / 100, kdo, kdy: isoToday() };
    celkem += p.hruba;
  });
  const pocet = Object.keys(zapis).length;
  if (!pocet) { toast(bezSazby ? '⚠ Zbylým dnům chybí sazba.' : preskoceno ? 'Zbývají jen neúplné či dnešní dny — ty označ jednotlivě, až budou uzavřené.' : 'Není co vyplácet — všechny dny jsou hotové.'); return; }
  if (!await potvrd('Označit jako vyplacené ' + pocet + ' ' + (pocet === 1 ? 'den' : pocet < 5 ? 'dny' : 'dní')
    + ' za ' + mesicNazev(m) + '?\n\nCelkem ' + kc(celkem) + ' Kč hrubého.'
    + (bezSazby ? '\n\n⚠ ' + bezSazby + ' dnům chybí sazba — ty se přeskočí.' : '')
    + (preskoceno ? '\n\nℹ ' + preskoceno + ' neúplných či ještě běžících dnů se přeskočí.' : ''), '✓ Označit')) return;
  await db.collection('vyplaty').doc(vyplataId(udi, m)).set({ udi, mesic: m, dny: zapis }, { merge: true })
    .then(() => toast('Označeno ' + pocet + ' dní ✓'))
    .catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}

/* ---- poznamky u cloveka ----
   Vlastni kolekce, ne poznamky ke stavbe: tohle jsou veci jako "dluzne
   najemne", "velikost bot", "nechce jezdit s Ruslanem" — cte je jen vedeni. */
async function pozOsobPridat(udi) {
  const n = ($('#poz-nadpis') || {}).value || '';
  const t = ($('#poz-novy') || {}).value || '';
  if (!n.trim()) { toast('Pojmenuj poznámku — podle názvu ji pak najdeš.'); return; }
  if (!t.trim()) { toast('Napiš text poznámky.'); return; }
  await db.collection('poznamky_osob').add({
    udi, nadpis: n.trim(), text: t.trim(),
    kdo: fullName(S.me || {}).trim() || 'vedení', kdy: isoToday(), createdAt: FV()
  }).then(() => { S.pozOsobForm = false; render(); zapomen('poz-nadpis', 'poz-novy'); toast('Poznámka uložena ✓'); })
    .catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}
async function pozOsobUlozit(id) {
  const n = ($('#poz-n-' + id) || {}).value || '';
  const t = ($('#poz-e-' + id) || {}).value || '';
  if (!n.trim()) { toast('Název nesmí být prázdný.'); return; }
  if (!t.trim()) { toast('Poznámka nesmí být prázdná — smaž ji košem.'); return; }
  await db.collection('poznamky_osob').doc(id).update({
    nadpis: n.trim(), text: t.trim(), kdo: fullName(S.me || {}).trim() || 'vedení', kdy: isoToday()
  }).then(() => { S.pozOsobEdit = null; render(); zapomen('poz-n-' + id, 'poz-e-' + id); toast('Uloženo ✓'); })
    .catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}
async function pozOsobSmazat(id) {
  const p = (S.pozOsob || []).find(x => x.id === id); if (!p) return;
  if (!await potvrd('Smazat poznámku „' + (p.nadpis || 'bez názvu') + '"?\n\n'
    + String(p.text).slice(0, 160), '🗑 Smazat')) return;
  await db.collection('poznamky_osob').doc(id).delete()
    .catch(e => toast('Nesmazalo se — ' + dbErrText(e)));
}

/* ---- otevreni karty ---- */
function otevriOsobu(udi) {
  /* Rozepsana poznamka se NESMI prenest k jinemu clovekovi: policka maji
     pevna id (poz-nadpis, poz-novy), takze by FORMMEM vratil text psany
     pro nekoho jineho — a jedno tuknuti na Ulozit by dluh povesilo cizimu
     cloveku. Stejny duvod, proc to dela editUser u karty uzivatele. */
  if (S.osobaId !== udi) {
    S.pozOsobForm = false; S.pozOsobEdit = null;
    zapomen('poz-nadpis', 'poz-novy');
  }
  S.osobaId = udi;
  S.osobaTab = S.osobaTab || 'hodiny';
  S.osobaMesic = S.osobaMesic || mesicTed();
  S.view = 'osoba'; S.detail = null;
  osobaDotahni();
  render();
}
/* Mesic muze byt starsi nez zive okno (30 dni) — bez dotazeni by karta
   ukazala nuly a vypadalo by to, ze clovek nedelal. */
async function osobaDotahni() {
  const m = S.osobaMesic;
  await dotahniDochazku(mesicPrvni(m), shiftISO(mesicPosledni(m), 1)); /* +1 kvuli nocni smene z posledniho dne */
}
function osobaMesicPosun(k) {
  S.osobaMesic = mesicPosun(S.osobaMesic || mesicTed(), k);
  osobaDotahni();
  render();
}
function osobaTab(t) { S.osobaTab = t; render(); }

function pgOsoba() {
  const u = userById(S.osobaId);
  if (!u) return `<main><div class="card"><div class="empty">Uživatel už neexistuje.
    <br><button class="btn ghost sm" style="margin-top:8px" onclick="goPage('uzivatele')">← Zpět na uživatele</button></div></div></main>`;
  const t = S.osobaTab || 'hodiny';
  const s = S.sazby[u.id];
  return `
  <div class="strip">
    <button class="btn ghost sm" onclick="goPage('uzivatele')">←</button>
    <h1>${esc(fullName(u))}</h1>
    <span class="muted">${esc(u.role || '')}</span>
    <span class="sp"></span>
    ${s && s.h ? `<span class="badge b-wait">${s.h} Kč/h</span>${s.c ? ` <span class="badge b-ok">čistá ${s.c}</span>` : ''}` : ''}
    <button class="btn ghost sm" onclick="editUser('${u.id}')">✏️ Upravit údaje</button>
  </div>
  <div class="sectabs">
    <div class="t ${t === 'hodiny' ? 'active' : ''}" onclick="osobaTab('hodiny')">💰 Hodiny a výplata</div>
    <div class="t ${t === 'poznamky' ? 'active' : ''}" onclick="osobaTab('poznamky')">📝 Poznámky${(S.pozOsob || []).filter(p => p.udi === u.id).length ? ' · ' + (S.pozOsob || []).filter(p => p.udi === u.id).length : ''}</div>
    <div class="t ${t === 'zaznamy' ? 'active' : ''}" onclick="osobaTab('zaznamy')">🕒 Záznamy</div>
  </div>
  <main>
    ${t === 'hodiny' ? osobaHodiny(u) : t === 'poznamky' ? osobaPoznamky(u) : osobaZaznamy(u)}
  </main>`;
}

function osobaHodiny(u) {
  const m = S.osobaMesic || mesicTed();
  const od = mesicPrvni(m), doo = mesicPosledni(m);
  const dny = osobaDny(u.id, od, doo);
  const vyp = vyplatyDne(u.id, m);
  const posledni = Number(doo.slice(8));
  let cH = 0, cHruba = 0, cCista = 0, cVypl = 0, cZbyva = 0, chybiSazba = 0;
  const radky = [];
  for (let i = 1; i <= posledni; i++) {
    const den = m + '-' + String(i).padStart(2, '0');
    const dt = new Date(den);
    const vikend = dt.getDay() === 0 || dt.getDay() === 6;
    const d = dny[den];
    const v = vyp[den];
    let hruba = 0, cista = 0, bezSazby = false;
    if (d && d.h) {
      const p = penizeZaHodiny(u.id, { h: d.h, poDnech: [{ den, h: d.h }] });
      hruba = p.hruba; cista = p.cista; bezSazby = !p.sazby.length;
      cH += d.h;
      /* Uz vyplaceny den se do souctu bere castkou, ktera se opravdu
         vyplatila — ne dnesnim prepoctem. */
      cHruba += v ? v.hruba : hruba;
      cCista += v ? v.cista : cista;
      if (v) cVypl += v.hruba; else cZbyva += hruba;
      if (bezSazby) chybiSazba++;
    }
    /* Zaskrtavatko je PRVNI sloupec — je to hlavni akce cele obrazovky
       a vpravo na konci se na telefonu nedalo trefit ani najit. */
    radky.push(`<tr style="${vikend ? 'background:var(--int-soft)' : ''}${v ? ';opacity:.72' : ''}">
      <td style="text-align:center">${d && d.h
        ? `<input type="checkbox" class="vypl" ${v ? 'checked' : ''} title="${v ? 'Označil(a) ' + esc(v.kdo || '') + ' ' + fmtISO(v.kdy) : 'Označit den jako vyplacený'}" onclick="vyplatuPrepni('${u.id}','${m}','${den}')">` : ''}</td>
      <td style="white-space:nowrap"><b>${i}.</b><span class="denkratky"> ${DAYS[dt.getDay()].slice(0, 2)}</span></td>
      <td class="muted">${DAYS[dt.getDay()]}</td>
      <td>${d && d.h ? `<b>${fmtH(d.h)}</b>${d.pauzaMin ? `<br><span class="muted" style="font-size:11px">− pauza ${d.pauzaMin} min</span>` : ''}${d.nedokonceno ? '<br><span class="badge b-red">neúplný den</span>' : ''}` : '<span class="muted">—</span>'}</td>
      <td>${!d || !d.h ? ''
        /* Uz vyplaceny den ukazuje ZMRAZENOU castku, ne dnesni prepocet —
           jinak by se pri zpetne zmene sazby tise rozesel s tim, co clovek
           opravdu dostal. Cista vyplata se tu na prani Marca neukazuje
           vubec — zustava v exportu a v reportu, kde ji potrebuje Katka. */
        : v ? `<b>${kc(v.hruba)} Kč</b> <span class="muted" style="font-size:11px">✓</span>`
        : bezSazby ? '<span class="badge b-red">chybí sazba</span>'
        : `<b>${kc(hruba)} Kč</b>`}</td>
      <td class="muted" style="font-size:11.5px">${d ? d.pidy.map(pid => esc((proj(pid) || {}).name || '')).filter(Boolean).join(', ') : ''}</td>
    </tr>`);
  }
  return `
  <div class="card">
    <div class="aprv" style="align-items:center;justify-content:space-between">
      <button class="btn ghost sm" onclick="osobaMesicPosun(-1)">‹ Předchozí měsíc</button>
      <b style="font-size:16px">${mesicNazev(m)}</b>
      <button class="btn ghost sm" onclick="osobaMesicPosun(1)">Následující měsíc ›</button>
    </div>
  </div>
  ${chybiSazba ? `<div class="note" style="color:var(--red)">⚠ <b>${chybiSazba} ${chybiSazba === 1 ? 'dni chybí sazba' : 'dnům chybí sazba'}.</b>
    Za ty dny se nedají spočítat peníze ani je označit za vyplacené. Doplň sazbu v kartě uživatele (✏️ Upravit údaje) — historie sazeb umí i zpětnou platnost.</div>` : ''}
  <div class="tablecard lepive">
    <div><table>
      <tr><th style="text-align:center">✓</th><th>Datum</th><th>Den</th><th>Hodiny</th><th>Výplata</th><th>Stavba</th></tr>
      ${radky.join('')}
      <tr style="background:#e8f5ec;font-weight:700">
        <td></td><td colspan="2">Celkem</td>
        <td>${fmtH(cH)}</td>
        <td>${kc(cHruba)} Kč</td>
        <td></td>
      </tr>
    </table></div>
    <div class="pagefoot" style="gap:18px;flex-wrap:wrap">
      <span>Vyplaceno: <b>${kc(cVypl)} Kč</b></span>
      <span>Zbývá vyplatit: <b style="color:${cZbyva ? 'var(--red)' : 'var(--ok)'}">${kc(cZbyva)} Kč</b></span>
    </div>
  </div>
  <div class="aprv">
    <button class="btn amber" onclick="vyplatitZbytekMesice('${u.id}','${m}')" ${cZbyva ? '' : 'disabled'}>✓ OZNAČIT ZBYTEK MĚSÍCE JAKO VYPLACENÝ</button>
    <button class="btn ghost" onclick="osobaExport('${u.id}','${m}')">⬇ Export CSV</button>
  </div>
  <div class="note">Zaškrtnutí u dne znamená <b>„tenhle den je zaplacený"</b> — uloží se částka, kdo to označil a kdy.
    Když se sazba později změní zpětně, už vyplacený den se nepřepočítá; člověk dostal, co dostal.
    Hodiny se berou ze schválené docházky, směna přes půlnoc patří ke dni příchodu.</div>`;
}
function osobaExport(udi, m) {
  const u = userById(udi) || {};
  const od = mesicPrvni(m), doo = mesicPosledni(m);
  const dny = osobaDny(udi, od, doo);
  const vyp = vyplatyDne(udi, m);
  let csv = repCsvRadek(['Datum', 'Den', 'Hodiny', 'Kc hruba', 'Kc cista', 'Vyplaceno', 'Oznacil', 'Kdy']);
  let cH = 0, cHruba = 0, cCista = 0;
  const posledni = Number(doo.slice(8));
  for (let i = 1; i <= posledni; i++) {
    const den = m + '-' + String(i).padStart(2, '0');
    const d = dny[den]; if (!d || !d.h) continue;
    const v = vyp[den];
    const p = penizeZaHodiny(udi, { h: d.h, poDnech: [{ den, h: d.h }] });
    const hruba = v ? v.hruba : Math.round(p.hruba);
    const cista = v ? v.cista : Math.round(p.cista);
    cH += d.h; cHruba += hruba; cCista += cista;
    csv += repCsvRadek([den, DAYS[new Date(den).getDay()], repCsvCislo(d.h.toFixed(2)),
                        hruba, cista, v ? 'ano' : 'ne', v ? (v.kdo || '') : '', v ? (v.kdy || '') : '']);
  }
  csv += repCsvRadek(['CELKEM', '', repCsvCislo(cH.toFixed(2)), Math.round(cHruba), Math.round(cCista), '', '', '']);
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,﻿' + encodeURIComponent(csv);
  a.download = 'hodiny_' + (u.prijmeni || 'clovek') + '_' + m + '.csv'; a.click();
}

function osobaPoznamky(u) {
  /* Radi se podle nazvu, ne podle data: poznamky u cloveka jsou trvale veci
     (najemne, srazky, velikost bot), ne casova osa. Podle nazvu se hledaji
     ocima rychleji nez podle toho, kdy je nekdo napsal. */
  const pz = (S.pozOsob || []).filter(p => p.udi === u.id)
    .slice().sort((a, b) => String(a.nadpis || '').localeCompare(String(b.nadpis || ''), 'cs'));
  return `
  <div class="card">
    <h3>📝 Poznámky k člověku <span class="muted" style="font-weight:400;font-size:13px;margin-left:auto">vidí jen vedení</span></h3>
    ${S.pozOsobForm ? `
      <label>Název *</label>
      <input type="text" id="poz-nadpis" placeholder="Nájemné" maxlength="60">
      <label>Text</label>
      <textarea id="poz-novy" placeholder="Dluží za únor 6 000 Kč — sráží se po 2 000 měsíčně, poslední placené srpen." style="min-height:70px"></textarea>
      <div class="aprv"><button class="btn amber sm" onclick="pozOsobPridat('${u.id}')">💾 Uložit</button>
        <button class="btn ghost sm" onclick="S.pozOsobForm=false;render();zapomen('poz-nadpis','poz-novy')">Zrušit</button></div>`
      : `<div class="aprv"><button class="btn amber sm" onclick="S.pozOsobForm=true;render()">➕ Přidat poznámku</button></div>`}
  </div>
  ${pz.length ? pz.map(p => `
    <div class="card">
      ${S.pozOsobEdit === p.id ? `
        <label>Název *</label>
        <input type="text" id="poz-n-${p.id}" value="${esc(p.nadpis || '')}" maxlength="60">
        <label>Text</label>
        <textarea id="poz-e-${p.id}" style="min-height:70px">${esc(p.text)}</textarea>
        <div class="aprv"><button class="btn amber sm" onclick="pozOsobUlozit('${p.id}')">💾 Uložit</button>
          <button class="btn ghost sm" onclick="S.pozOsobEdit=null;render();zapomen('poz-n-${p.id}','poz-e-${p.id}')">Zrušit</button></div>`
        : `<div class="urow" style="border:0;padding:0 0 6px">
          <h3 style="margin:0">${esc(p.nadpis || 'Bez názvu')}</h3>
          <span class="sp" style="margin-left:auto"></span>
          <span class="lnk" title="Upravit" onclick="S.pozOsobEdit='${p.id}';render()">✏️</span>
          <span class="lnk" style="margin-left:10px" title="Smazat" onclick="pozOsobSmazat('${p.id}')">🗑</span>
        </div>
        <div style="white-space:pre-wrap">${esc(p.text)}</div>
        <div class="muted" style="font-size:12px;margin-top:8px;padding-top:8px;border-top:1px solid var(--line)">${esc(p.kdo || '')} · ${fmtISO(p.kdy)}</div>`}
    </div>`).join('')
    : '<div class="card"><div class="empty">Zatím žádná poznámka.</div></div>'}`;
}

function osobaZaznamy(u) {
  const m = S.osobaMesic || mesicTed();
  const od = mesicPrvni(m), doo = mesicPosledni(m);
  const rows = S.attendance.filter(a => a.userDocId === u.id && a.date >= od && a.date <= doo)
    .slice().sort((a, b) => ((b.date || '') + (b.time || '')).localeCompare((a.date || '') + (a.time || '')));
  return `
  <div class="card">
    <div class="aprv" style="align-items:center;justify-content:space-between">
      <button class="btn ghost sm" onclick="osobaMesicPosun(-1)">‹ Předchozí měsíc</button>
      <b style="font-size:16px">${mesicNazev(m)}</b>
      <button class="btn ghost sm" onclick="osobaMesicPosun(1)">Následující měsíc ›</button>
    </div>
  </div>
  <div class="tablecard">
    <div style="overflow-x:auto"><table>
      <tr><th>Datum a čas</th><th>Činnost</th><th>Na stavbě</th><th>GPS odchylka</th><th>Foto</th><th></th></tr>
      ${rows.map(a => `
      <tr${a.gpsProvereno ? ' style="opacity:.62"' : ''}>
        <td style="white-space:nowrap">${fmtISO(a.date)} ${a.time}${a.pauza ? `<br><span class="badge b-int">🥪 pauza ${a.pauza} min · ručně</span>` : ''}${a.upraveno ? `<br><span class="badge b-wait" title="${esc(a.upraveno.duvod || '')}">✏️ opraveno — ${esc(a.upraveno.kdo || '')}</span>` : ''}${a.zapsal ? `<br><span class="badge b-wait">✍ zapsalo vedení — ${esc(a.zapsal.kdo || '')}</span>` : ''}${a.schvaleno === false ? '<br><span class="badge b-red">čeká na schválení</span>' : ''}${attPuvodHtml(a)}</td>
        <td><span class="badge ${a.akce === 'Příchod' ? 'b-ok' : 'b-int'}">${esc(a.akce || '')}</span></td>
        <td>${esc((proj(a.pid) || {}).name || a.projName || '')}</td>
        <td>${gpsBunka(a)}</td>
        <td>${a.selfie ? `<img src="${a.selfie}" style="width:34px;height:34px;border-radius:50%;object-fit:cover;cursor:pointer" onclick="openPhoto('${a.selfieDriveId || ''}','ověřovací foto — ${esc(a.userName || '')}',this.parentElement)">` : a.manual ? '<span class="badge b-wait">admin</span>' : '<b style="color:var(--red)">chybí</b>'}</td>
        <td style="white-space:nowrap">
          ${gpsPodezrela(a) ? `<button class="btn ok sm" title="Poloha je v pořádku — odbavit" onclick="attGpsProvereno('${a.id}')">✓</button>` : ''}
          <button class="btn ghost sm" title="Opravit" onclick="attUpravitForm('${a.id}')">✏️</button>
          <button class="btn ghost sm" title="Smazat" onclick="attSmazat('${a.id}')">🗑</button>
        </td>
      </tr>`).join('') || `<tr><td colspan="6"><div class="empty">Za ${mesicNazev(m)} tu není žádné píchnutí.</div></td></tr>`}
    </table></div>
    <div class="pagefoot"><span>${rows.length} záznamů</span></div>
  </div>
  <div class="note">Stejné záznamy jsou i v <b>Organizaci</b> — tady jsou jen ty jeho a po měsících, ať se dá zpětně dohledat spor o hodiny.</div>`;
}

function pgUzivatele() {
  const JMENOVCI = jmenovciMapa();
  const jsouJmenovci = Object.keys(JMENOVCI).some(k => JMENOVCI[k] > 1);
  return `
  <div class="strip"><h1>Uživatelé</h1><span class="sp"></span><button class="btn amber" onclick="S.newUserType=null;S.editUserId=null;S.newUserActive=null;S.newUserHod=null;goPage('newuser')">➕ PŘIDAT</button></div>
  <main>
    <div class="card">
      <h3>🔑 Jak fungují práva — jednoduše</h3>
      <div class="urow"><span class="uav">🗂</span><b>Vedení</b><span class="muted" style="margin-left:auto">vše, všude — schvaluje zápisy, fotky, hodiny, vícepráce</span></div>
      <div class="urow"><span class="uav">👷</span><b>Pracovník</b><span class="muted" style="margin-left:auto">zápis, fotky, docházka · ceny nevidí nikdy</span></div>
      <div class="urow"><span class="uav">🔧</span><b>Subdodavatel</b><span class="muted" style="margin-left:auto">jako pracovník · klientské ceny a marže nevidí — hlídá struktura</span></div>
      <div class="urow"><span class="uav">🏠</span><b>Investor</b><span class="muted" style="margin-left:auto">jen portál přes odkaz: schválené zápisy a fotky</span></div>
    </div>
    <div class="tablecard">
      <div class="uktabs" style="padding:10px 12px 0;flex-wrap:wrap">
        ${[['', '👥 Všichni'], ['kanc', '🗂 Vedení'], ['teren', '👷 Parta'], ['sub', '🔧 Subdodavatelé'], ['inv', '🏠 Investoři']].map(([k, t]) => `
          <div class="t ${uzFiltrZapnuty(k) && !S.uzSmazani ? 'active' : ''}" onclick="S.uzSmazani=false;uzFiltrPrepni('${k}')">${t} · ${k ? S.users.filter(u => (u.typ || {})[k]).length : S.users.length}</div>`).join('')}
        ${(S.usersVse || []).some(u => u.smazan) ? `<div class="t ${S.uzSmazani ? 'active' : ''}" onclick="S.uzSmazani=!S.uzSmazani;render()">🗑 Smazaní · ${S.usersVse.filter(u => u.smazan).length}</div>` : ''}
      </div>
      ${S.uzSmazani ? `<div style="padding:10px 12px">
        <div class="note" style="margin-top:0">Smazaní lidé: nejsou v žádném výběru a nemají přihlášení, ale jejich docházka, zápisy a výplaty zůstaly dohledatelné.</div>
        ${S.usersVse.filter(u => u.smazan).map(u => `<div class="urow"><span class="uav">${ini(u)}</span><b class="lnk" style="color:inherit" onclick="otevriOsobu('${u.id}')">${esc(fullName(u))}</b><span class="muted">${typUzivateleText(u)}${u.smazanKdy ? ' · smazán ' + fmtISO(u.smazanKdy) : ''}</span><button class="btn ghost sm" style="margin-left:auto" onclick="obnovitUzivatele('${u.id}')">↩ Obnovit</button></div>`).join('')}
      </div>` : ''}
      <div class="tabletools"><div class="search"><input id="q-uziv" placeholder="Hledat — jméno, e-mail, popis" value="${esc(S.uzHledat || '')}" oninput="S.uzHledat=this.value;render()"></div>
        ${(S.uzHledat || '').trim() ? `<button class="btn ghost sm" onclick="S.uzHledat='';zapomen('q-uziv');render()">✕ Zrušit hledání</button>` : ''}</div>
      <div style="overflow-x:auto"><table>
        <tr><th></th><th>Jméno</th><th>Email</th><th>Typ</th><th>Sazba hrubá / čistá</th><th>Popis</th><th>Přihlášení</th><th></th></tr>
        ${uzFiltrovani().map(u => { const t = u.typ || {}; const s = S.sazby[u.id]; return `
        <tr style="${u.active === false ? 'opacity:.5' : ''}">
          <td><span class="uav">${ini(u)}</span></td>
          <td><b class="lnk" style="color:inherit" title="Otevřít kartu — hodiny, výplata, poznámky, záznamy" onclick="otevriOsobu('${u.id}')">${esc(fullName(u))}</b>${(JMENOVCI[jmenoKlic(u)] || 1) > 1
            ? `<br><span class="badge b-red" style="margin-top:3px">⚠ ${JMENOVCI[jmenoKlic(u)] === 2 ? 'Dva účty' : JMENOVCI[jmenoKlic(u)] + (JMENOVCI[jmenoKlic(u)] < 5 ? ' účty' : ' účtů')} se stejným jménem</span>` : ''}</td>
          <td class="muted">${esc(kontaktOsoby(u.id).email || '—')}</td>
          <td style="white-space:nowrap">${typUzivateleText(u)}</td>
          <td>${s && s.h ? `<b>${s.h} Kč/h</b>${s.c ? ` / <span style="color:var(--ok);font-weight:700">${s.c} Kč/h</span>` : ''}${sazbaHist(s).length > 1 ? `<br><span class="muted" style="font-size:11px">od ${fmtISO(sazbaHist(s)[sazbaHist(s).length - 1].od)} · ${sazbaHist(s).length}× měněno</span>` : ''}` : (delaNaHodiny(u) ? '<b style="color:var(--red)">⚠ chybí</b>' : '<span class="muted">—</span>')}</td>
          <td>${esc(u.role || '—')}</td>
          <td style="white-space:nowrap">${u.uid
            ? `<span class="badge b-ok">✓ má účet</span>${t.kanc && u.authEmail ? `<br><span class="muted" style="font-size:10.5px;user-select:all" title="Přihlašovací adresa — tuhle zadá v záložce Vedení / kancelář">${esc(u.authEmail)}</span>` : ''}<br><button class="btn ghost sm" style="margin-top:4px" onclick="pinForm('${u.id}')">🔑 nový PIN</button>
               <button class="btn ghost sm" style="margin-top:4px" title="Zrušit přihlášení" onclick="zrusitPrihlaseni('${u.id}')">🚫</button>`
            : (t.inv ? '<span class="muted">portál</span>' : `<button class="btn ghost sm" onclick="loginForm('${u.id}')">🔑 vytvořit</button>`)}</td>
          <td style="white-space:nowrap"><span class="lnk" onclick="editUser('${u.id}')">✏️</span>
            <span class="lnk" style="margin-left:8px" title="Smazat uživatele" onclick="delUser('${u.id}')">🗑</span></td>
        </tr>`; }).join('')}
      </table></div>
      <div class="pagefoot"><span>${uzFiltrovani().length} z ${S.users.length} uživatelů</span></div>
    </div>
    <div class="note">Čistá sazba je citlivý údaj — vidí ji jen Vedení. „Vytvořit přihlášení" založí pracovníkovi PIN pro mobilní přihlášení.</div>
    ${jsouJmenovci ? `<div class="note" style="color:var(--red)">⚠ <b>Dva účty se stejným jménem.</b>
      Na přihlašovací obrazovce se nedají rozeznat — kdo si vybere ten druhý, odpracuje si hodiny pod jinou identitou
      a ve výplatách i v deníku pak člověk vypadá, že tam půl měsíce nebyl.<br>
      <b>Co s tím:</b> otevři si u obou docházku a zjisti, který účet se opravdu používá.
      Ten druhý přepni na <b>neaktivního</b> a zruš mu přihlášení (🚫) — historie zůstane dohledatelná.
      Když jde opravdu o dva různé lidi, odliš je ve jméně (třeba „Marco Mercuri ml.").</div>` : ''}
  </main>`;
}
function loginForm(udi) {
  const u = userById(udi);
  const vedeni = roleOfTypeKey(typeKeyOfUser(u)) === 'admin';
  /* Vedeni se prihlasuje OPRAVDOVYM e-mailem (zadani Marca 25. 9. 2026),
     ne vygenerovanou adresou — ta se nedala nikde opsat a novy clovek
     z kancelare se nemel jak prihlasit. Predvyplni se z kontaktu, kdyz je. */
  modal(`<h3>🔑 Přihlášení pro: ${esc(fullName(u))}</h3>
    ${vedeni
      ? `<div class="note">Vedení se přihlašuje v záložce <b>Vedení / kancelář</b> e-mailem a heslem. Heslo si pak může kdykoli změnit sám odkazem do mailu.</div>
         <label>E-mail (přihlašovací)</label><input type="email" id="lf-email" value="${esc(kontaktOsoby(udi).email || '')}" placeholder="jmeno@rekovrana.cz" autocomplete="off">
         <label>Heslo (min. 6 znaků)</label><input type="text" id="lf-pin" placeholder="dočasné, ať si ho změní">`
      : `<div class="note">Pracovník se přihlásí tak, že na úvodní obrazovce klepne na své jméno a zadá PIN.</div>
         <label>PIN (min. 6 číslic)</label><input type="text" id="lf-pin" inputmode="numeric" placeholder="např. 738291">`}
    <label>Popisek na přihlašovací obrazovce</label><input type="text" id="lf-pop" value="${esc(u.role || '')}">
    <div class="aprv"><button class="btn amber" onclick="createLogin('${udi}')">💾 Vytvořit účet</button><button class="btn ghost" onclick="closeModal()">Zrušit</button></div>`);
}
/* Vedeni se neprihlasuje pres seznam na prihlasovaci obrazovce (tam z
   bezpecnostnich duvodu neni, B6), ale v zalozce „Vedeni / kancelar"
   e-mailem a heslem. Ta adresa je ale vygenerovana a nikde se neukazovala
   — novy clovek z kancelare se tak nemel jak prihlasit (Marco, 25. 9. 2026).
   Tenhle text mu vedeni preda spolu s PINem. */
function jakSePrihlasi(u, authEmail) {
  const role = roleOfTypeKey(typeKeyOfUser(u));
  if (role === 'admin') {
    return 'Přihlásí se v záložce „Vedení / kancelář":\n\nE-mail:  ' + authEmail + '\nHeslo:  to, co jsi zadal\n\nHeslo si pak může změnit sám — tlačítkem „Zapomenuté heslo" na přihlašovací obrazovce.';
  }
  return 'Přihlásí se v záložce „Pracovníci" — najde se podle příjmení a zadá PIN.';
}
async function createLogin(udi) {
  const pin = $('#lf-pin').value.trim();
  if (pin.length < 6) { toast('PIN musí mít aspoň 6 znaků'); return; }
  const u = userById(udi);
  /* Prihlasovaci adresa se cisluje stejne jako u resetPin (pinVerze).
     Ucet ve Firebase Authentication z prohlizece smazat nejde — po zruseni
     prihlaseni tam adresa zustava obsazena a druhy pokus by narazil na
     „ucet uz existuje" a clovek by se nedal zapojit zpatky.
     Verze 1 = adresa bez cisla, aby uz zalozene ucty platily dal. */
  const verze = u.pinVerze || 1;
  const vedeni = roleOfTypeKey(typeKeyOfUser(u)) === 'admin';
  let authEmail = 'u' + udi.toLowerCase() + (verze > 1 ? '.v' + verze : '') + '@denik.rekovrana.cz';
  if (vedeni) {
    authEmail = (($('#lf-email') || {}).value || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authEmail)) { toast('Zadej platný e-mail'); return; }
  }
  try {
    const secondary = firebase.apps.find(a => a.name === 'sec') || firebase.initializeApp(CFG.firebase, 'sec');
    const cred = await secondary.auth().createUserWithEmailAndPassword(authEmail, pin);
    const role = roleOfTypeKey(typeKeyOfUser(u));
    await db.collection('users_auth').doc(cred.user.uid).set({ role, userDocId: udi, name: fullName(u) });
    await db.collection('users').doc(udi).update({ uid: cred.user.uid, authEmail, pinVerze: verze });
    /* Do verejneho rosteru jde jen parta a subdodavatele — ti se pres nej
       hledaji na prihlasovaci obrazovce. Vedeni (admin) tam nepatri (B6):
       roster cte kdokoli z internetu a vydal by prihlasovaci e-mail
       vedeni i to, ktery ucet je admin. */
    if (role !== 'admin') {
      await db.collection('roster').doc(udi).set({ jmeno: u.jmeno, prijmeni: u.prijmeni, authEmail, role, popis: $('#lf-pop').value.trim() });
    } else {
      await db.collection('roster').doc(udi).delete().catch(() => {});
    }
    await secondary.auth().signOut();
    closeModal();
    await oznam('Účet vytvořen ✓\n\n' + jakSePrihlasi(u, authEmail));
  } catch (e) {
    /* Zbyla adresa ze zruseneho prihlaseni (nebo z doby pred cislovanim):
       zvednout pinVerze a nechat vedeni tuknout znovu — druhy pokus uz
       sklada jinou adresu a projde. Nic se nemusi migrovat. */
    if (e.code === 'auth/email-already-in-use' && vedeni) {
      toast('Tenhle e-mail už účet má. Použij jiný, nebo mu pošli obnovu hesla.');
    } else if (e.code === 'auth/email-already-in-use') {
      await db.collection('users').doc(udi).update({ pinVerze: verze + 1 }).catch(() => {});
      toast('Adresa byla obsazená — ťukni prosím na „Vytvořit účet" ještě jednou.');
    } else toast('Chyba: ' + e.message);
  }
}
/* ---- zmena PINu a zruseni prihlaseni (B1) ----
   Firebase z prohlizece neumi zmenit heslo cizimu uctu — to svede jen server.
   Delame to tedy oklikou: zalozi se novy prihlasovaci ucet s novym PINem
   a staremu se odeberou prava (smaze se jeho zaznam v users_auth). Starym
   PINem uz se pak nikdo nikam nedostane. Dochazka a zadosti se prepnou na
   novy ucet, aby pracovnik neprisel o svou historii a o rozdelanou smenu. */
function pinForm(udi) {
  const u = userById(udi); if (!u) return;
  /* Vedeni ma opravdovy e-mail, takze heslo se NEnastavuje tady — posle se
     mu odkaz na obnovu. Zakladat kvuli tomu novy ucet (jako u party
     s vygenerovanou adresou) by zbytecne menilo prihlasovaci adresu. */
  if (roleOfTypeKey(typeKeyOfUser(u)) === 'admin' && u.authEmail && !/@denik\.rekovrana\.cz$/.test(u.authEmail)) {
    modal(`<h3>🔑 Heslo pro: ${esc(fullName(u))}</h3>
      <div class="note" style="margin-top:0">Na <b>${esc(u.authEmail)}</b> mu přijde odkaz, kterým si nastaví nové heslo. Staré platí, dokud ho nezmění.</div>
      <div class="aprv"><button class="btn amber" onclick="poslatObnovuHesla('${jsAttr(u.authEmail)}')">📧 Poslat odkaz na nové heslo</button>
      <button class="btn ghost" onclick="closeModal()">Zrušit</button></div>`);
    return;
  }
  /* Vedeni s VYGENEROVANOU adresou (ucet zalozeny jeste postupem jako u party):
     vlastni ucet si muze prepnout na skutecny e-mail. Firebase to dovoli jen
     prihlasenemu majiteli, proto to jde jen u sebe, ne u kolegy. */
  const mujUcet = !!(auth.currentUser && u.uid && auth.currentUser.uid === u.uid);
  if (roleOfTypeKey(typeKeyOfUser(u)) === 'admin' && mujUcet && /@denik\.rekovrana\.cz$/.test(u.authEmail || '')) {
    const navrh = (kontaktOsoby(u.id).email || '').trim();
    modal(`<h3>✉️ Přihlašovací e-mail</h3>
      <div class="note" style="margin-top:0">Teď se přihlašuješ adresou <b>${esc(u.authEmail)}</b>, kterou si Deník vymyslel —
        nic na ni nechodí, takže ti nefunguje „Zapomenuté heslo". Zadej skutečný e-mail: přijde ti na něj potvrzovací odkaz,
        a jakmile ho klikneš, přihlašuješ se novou adresou. <b>Heslo zůstává stejné.</b></div>
      <label>Nový přihlašovací e-mail</label><input type="email" id="pe-email" value="${esc(navrh)}" autocomplete="off">
      <div class="aprv"><button class="btn amber" onclick="zmenitPrihlasovaciEmail('${udi}')">📧 Poslat potvrzovací odkaz</button>
      <button class="btn ghost" onclick="pinFormPin('${udi}')">🔑 Radši nový PIN</button>
      <button class="btn ghost" onclick="closeModal()">Zrušit</button></div>`);
    return;
  }
  pinFormPin(udi);
}
async function zmenitPrihlasovaciEmail(udi) {
  const email = (($('#pe-email') || {}).value || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('Zadej platný e-mail'); return; }
  if (/@denik\.rekovrana\.cz$/.test(email)) { toast('To je zase vymyšlená adresa — zadej schránku, kam se dostaneš'); return; }
  const me = auth.currentUser; if (!me) return;
  try {
    await me.verifyBeforeUpdateEmail(email);
    closeModal();
    await oznam('Odkaz odeslán na ' + email + ' ✓\n\nAž ho klikneš, Firebase přihlašovací adresu přepne a nejspíš tě odhlásí. '
      + 'Přihlas se znovu už adresou ' + email + ' a stejným heslem — Deník si novou adresu zapíše sám.');
  } catch (e) {
    const c = (e && e.code) || '';
    if (c === 'auth/requires-recent-login') toast('Kvůli bezpečnosti to chce čerstvé přihlášení — odhlas se, přihlas znovu a zkus to hned.');
    else if (c === 'auth/email-already-in-use') toast('Tenhle e-mail už má jiný účet v Deníku.');
    else toast('Nepodařilo se: ' + authErrText(e));
  }
}
function pinFormPin(udi) {
  const u = userById(udi); if (!u) return;
  modal(`<h3>🔑 Nový PIN pro: ${esc(fullName(u))}</h3>
    <div class="note" style="margin-top:0">Starý PIN okamžitě přestane platit. Nový mu předej osobně —
      nikde se nedá zpětně zobrazit.</div>
    <label>Nový PIN (min. 6 číslic)</label><input type="text" id="pin-novy" inputmode="numeric" placeholder="např. 481207">
    <label>Popisek na přihlašovací obrazovce</label><input type="text" id="pin-pop" value="${esc(u.role || '')}">
    <div class="aprv"><button class="btn amber" onclick="resetPin('${udi}')">💾 Nastavit nový PIN</button>
    <button class="btn ghost" onclick="closeModal()">Zrušit</button></div>`);
}
/* Prevod historie na novy prihlasovaci ucet (S20).
   Vse, co si mobil vybira podle authUid, musi po vymene PINu ukazovat
   na novy ucet — jinak to clovek vubec neuvidi a pravidla mu to ani
   neprectou. Pta se primo databaze, ne pameti: vedeni ma nactene jen
   posledni mesic, takze starsi zaznamy by v pameti chybely.
   POZNAMKA: fotonahledy nesou autorUid, ale pravidla u nich zakazuji
   jakoukoli zmenu (allow update: if false) — prevest je nejde. Dopad je
   maly: nahledy se zobrazuji vsem, jen si je autor po vymene PINu nesmaze
   sam (smaze je vedeni). */
async function prenesNaNovyUcet(staryUid, novyUid) {
  const KDE = [['tickety', 'authUid'], ['hlaseni', 'authUid'], ['attendance', 'authUid'], ['zadosti', 'authUid'], ['entries', 'authorUid']];
  let n = 0;
  for (const dvojice of KDE) {
    const kolekce = dvojice[0], pole = dvojice[1];
    try {
      const s = await db.collection(kolekce).where(pole, '==', staryUid).get();
      for (const d of s.docs) {
        const zmena = {}; zmena[pole] = novyUid;
        await d.ref.update(zmena).then(() => { n++; }).catch(() => {});
      }
    } catch (e) { console.warn('prevod ' + kolekce + ' na novy ucet', e); }
  }
  return n;
}
async function zapomenuteHeslo() {
  const email = (($('#li-email') || {}).value || '').trim();
  if (!email) { lerr('Napiš nahoře svůj e-mail a ťukni znovu.'); return; }
  await poslatObnovuHesla(email);
}
async function poslatObnovuHesla(email) {
  try { await auth.sendPasswordResetEmail(email); closeModal(); toast('Odkaz odeslán na ' + email + ' ✓'); }
  catch (e) { toast('Nepodařilo se odeslat: ' + authErrText(e)); }
}
async function resetPin(udi) {
  const pin = ($('#pin-novy').value || '').trim();
  if (pin.length < 6) { toast('PIN musí mít aspoň 6 znaků'); return; }
  const u = userById(udi); if (!u) return;
  const verze = (u.pinVerze || 1) + 1;
  const authEmail = 'u' + udi.toLowerCase() + '.v' + verze + '@denik.rekovrana.cz';
  const staryUid = u.uid || null;
  try {
    const secondary = firebase.apps.find(a => a.name === 'sec') || firebase.initializeApp(CFG.firebase, 'sec');
    const cred = await secondary.auth().createUserWithEmailAndPassword(authEmail, pin);
    const role = roleOfTypeKey(typeKeyOfUser(u));
    await db.collection('users_auth').doc(cred.user.uid).set({ role, userDocId: udi, name: fullName(u) });
    await db.collection('users').doc(udi).update({ uid: cred.user.uid, authEmail, pinVerze: verze });
    /* Vedeni (admin) do verejneho rosteru nepatri — viz B6 u createLogin. */
    if (role !== 'admin') {
      await db.collection('roster').doc(udi).set({ jmeno: u.jmeno, prijmeni: u.prijmeni, authEmail, role, popis: ($('#pin-pop').value || '').trim() }, { merge: true });
    } else {
      await db.collection('roster').doc(udi).delete().catch(() => {});
    }
    if (staryUid) await db.collection('users_auth').doc(staryUid).delete().catch(() => {});
    // historie je navazana na ucet — prepnout, jinak by pracovnik videl prazdno
    // (u clovka, ktery je ve firme dele, to par vterin trva — proto hlaska)
    toast('Nový PIN platí ✓ Přenáším historii na nový účet…');
    if (role === 'admin') await oznam('Pozor, vedení má po novém PINu i NOVOU přihlašovací adresu:\n\n' + authEmail + '\n\nStará už neplatí.');
    let presunuto = 0;
    for (const a of S.attendance.filter(x => x.userDocId === udi && x.authUid !== cred.user.uid)) {
      await db.collection('attendance').doc(a.id).update({ authUid: cred.user.uid }).catch(() => {}); presunuto++;
    }
    for (const z of S.zadosti.filter(x => x.userDocId === udi && x.authUid !== cred.user.uid)) {
      await db.collection('zadosti').doc(z.id).update({ authUid: cred.user.uid }).catch(() => {});
    }
    /* Na starem uctu visi i dalsi veci, ktere se v mobilu vybiraji podle
       authUid (S20). Pamet vedeni je omezena 30dennim oknem, proto se
       ptame primo databaze podle stareho uid — jinak by starsi zaznamy
       zustaly viset na uctu, ktery uz nikdo nepouziva:
         tickety   — hlaseni chyb a odpovedi vedeni (bez prevodu je
                     pracovnik po vymene PINu vubec neuvidi, pravidla
                     mu je neprectou),
         hlaseni   — prichody/odchody subdodavatelu,
         entries   — zapisy v deniku (authorUid rozhoduje o tom, jestli
                     smi autor jeste opravit svuj zapis a jestli fronta
                     doplni fotky nahrane na Drive az po odeslani). */
    if (staryUid) presunuto += await prenesNaNovyUcet(staryUid, cred.user.uid);
    await secondary.auth().signOut();
    closeModal();
    toast('Nový PIN nastaven ✓ Starý už neplatí' + (presunuto ? ' · historie přenesena (' + presunuto + ' záznamů)' : '') + '.');
  } catch (e) {
    toast('Nepovedlo se: ' + (e.code === 'auth/email-already-in-use' ? 'zkus to prosím ještě jednou' : dbErrText(e)));
  }
}
async function zrusitPrihlaseni(udi) {
  const u = userById(udi); if (!u || !u.uid) return;
  if (!await potvrd('Zrušit přihlášení pro ' + fullName(u) + '?\n\nJeho PIN přestane platit a zmizí z přihlašovací obrazovky.\nZáznamy docházky a zápisy v deníku zůstanou.')) return;
  try {
    await db.collection('users_auth').doc(u.uid).delete().catch(() => {});
    await db.collection('roster').doc(udi).delete().catch(() => {});
    /* Ucet v Authentication zustava — smazat ho jde jen ze serveru. Proto
       se zvedne pinVerze: az bude clovek potrebovat prihlaseni znovu,
       createLogin mu poskladá NOVOU adresu a nenarazi na „ucet uz existuje".
       Bez tohohle se zrusene prihlaseni uz nikdy nedalo zalozit. */
    await db.collection('users').doc(udi).update({
      uid: firebase.firestore.FieldValue.delete(),
      authEmail: firebase.firestore.FieldValue.delete(),
      pinVerze: (u.pinVerze || 1) + 1
    });
    toast('Přihlášení zrušeno ✓ Až mu ho budeš vytvářet znovu, dostane novou adresu.');
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}

/* ---- mazani (B2) ----
   Co je podkladem pro vyplatu nebo pro stavebni denik, se nemaze potichu.
   Proto: dokud na veci visi dochazka nebo zapisy, nabidne se jen deaktivace
   a rekne se proc. Prazdna polozka (preklep, testovaci zaznam) jde pryc. */
async function delTask(id) {
  const t = S.tasks.find(x => x.id === id); if (!t) return;
  if (!await potvrd('Smazat úkol?\n\n„' + (t.title || '') + '"\n\nSmazání nejde vrátit zpět.')) return;
  const _t = S.tasks.find(x => x.id === id) || {};
  for (const f of (_t.photos || [])) db.collection('fotonahledy').doc(f.id).delete().catch(() => {});
  try { await db.collection('tasks').doc(id).delete(); toast('Úkol smazán ✓'); }
  catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function delEntry(id) {
  const e = S.entries.find(x => x.id === id); if (!e) return;
  const p = proj(e.pid) || {};
  if (!await potvrd('Smazat zápis z deníku?\n\n' + fmtISOFull(e.date) + ' · ' + (p.name || '') + '\nZapsal: ' + (e.author || '') +
    '\n\nZmizí i z portálu investora. Smazání nejde vrátit zpět.')) return;
  try {
    const tok = await tokenPortaluAsync(e.pid); // token je v admin-only /portaly (S2)
    if (tok) await db.collection('portals').doc(tok).collection('feed').doc(id).delete().catch(() => {});
    for (const ph of (e.photos || [])) {
      if (ph.id) db.collection('fotonahledy').doc(ph.id).delete().catch(() => {});
      /* velka kopie fotky na portalu — bez uklidu by tam strasila navzdy */
      if (ph.id && tok) db.collection('portals').doc(tok).collection('fotky').doc(ph.id).delete().catch(() => {});
    }
    /* interni poznamka bydli v /entries_interni (S5) — uklidit s ni */
    db.collection('entries_interni').doc(id).delete().catch(() => {});
    await db.collection('entries').doc(id).delete();
    S.detail = null; toast('Záznam smazán ✓'); render();
  } catch (err) { toast('Neuložilo se — ' + dbErrText(err)); }
}
async function delProject(pid) {
  const p = proj(pid); if (!p) return;
  /* Pocty, pojistka i mazani MUSI jit z databaze, ne z pameti — naživo je
     jen posledni mesic (OKNO_DNU). Z pameti by pojistka mlcela u starsi
     stavby a mazani by nechalo v databazi sirotky bez projektu. */
  let ent, att, tsk, vpr, hls, kli, fot, pzn;
  try {
    [ent, att, tsk, vpr, hls, kli, fot, pzn] = await Promise.all([
      db.collection('entries').where('pid', '==', pid).get(),
      db.collection('attendance').where('pid', '==', pid).get(),
      db.collection('tasks').where('pid', '==', pid).get(),
      db.collection('viceprace').where('pid', '==', pid).get(),
      db.collection('hlaseni').where('pid', '==', pid).get(),
      db.collection('klice').where('pid', '==', pid).get(),
      db.collection('fotonahledy').where('pid', '==', pid).get(),
      /* Poznamky ke stavbe (kody od dveri, kontakty na spravce) se vazou
         pres pid a doted po smazani stavby zustavaly v databazi jako
         sirotci — nikde uz se nezobrazily a nikdo je nesmazal. */
      db.collection('poznamky').where('pid', '==', pid).get()
    ]);
  } catch (e) {
    await oznam('Nepodařilo se ověřit, co na stavbě visí (' + dbErrText(e) + ').\n\nBez toho se stavba nemaže — zkus to znovu s připojením.');
    return;
  }
  const zapisu = ent.size, dochazky = att.size, hlaseni = hls.size, klicu = kli.size, poznamek = pzn.size;
  const ukolu = tsk.docs.filter(d => (d.data().stav || '') !== 'sablona').length;
  const vp = vpr.size;
  if (dochazky || hlaseni) {
    await oznam('Stavbu „' + p.name + '" smazat nejde.\n\nVisí na ní ' + dochazky + ' záznamů docházky' + (hlaseni ? ' a ' + hlaseni + ' hlášení subdodavatelů' : '') + ' — to je podklad pro výplaty a fakturaci ' +
      'a nesmí zmizet.\n\nPřepni ji na neaktivní: zmizí z výběru na stavbě i z nabídky nových zápisů, ale historie zůstane.');
    return;
  }
  const drzene = kli.docs.filter(d => d.data().drzitelId).length;
  if (drzene) {
    await oznam('Stavbu „' + p.name + '" smazat nejde.\n\nNěkdo pořád drží ' + drzene + ' jejích klíčů. Nejdřív je v evidenci klíčů nech vrátit, pak jdi mazat.');
    return;
  }
  if (!await potvrd('Opravdu smazat stavbu „' + p.name + '"?\n\nSmaže se i: ' + zapisu + ' zápisů deníku, ' + ukolu + ' úkolů, ' + vp +
    ' víceprací' + (klicu ? ', ' + klicu + ' klíčů' : '') + ' a portál investora.\n\nSmazání nejde vrátit zpět.')) return;
  if (zapisu + ukolu + vp > 0 && !await potvrd('Ještě jednou pro jistotu — smazat ' + (zapisu + ukolu + vp) + ' navázaných záznamů?')) return;
  try {
    /* maze se PRESNE to, co nasly dotazy vyse — vsechno vazane na pid */
    for (const d of ent.docs) {
      /* interni poznamky zapisu bydli v /entries_interni (S5) — bez
         tohohle by po smazani stavby zustaly sirotci poznamky */
      db.collection('entries_interni').doc(d.id).delete().catch(() => {});
      await d.ref.delete().catch(() => {});
    }
    for (const d of tsk.docs) await d.ref.delete().catch(() => {});
    for (const d of vpr.docs) await d.ref.delete().catch(() => {});
    for (const d of kli.docs) await d.ref.delete().catch(() => {});
    /* fotonahledy zapisu i ukolu stavby — delEntry je uklizi, tady se doted neuklizely vubec */
    for (const d of fot.docs) await d.ref.delete().catch(() => {});
    /* poznamky ke stavbe — vazou se pres pid, doted se neuklizely vubec */
    for (const d of pzn.docs) await d.ref.delete().catch(() => {});
    /* zapisy stavby pryc i z archivu slevani, at v Deniku nestrasi duchove */
    S.archiv.entries.forEach((d, id) => { if (d.pid === pid) S.archiv.entries.delete(id); });
    slozOkno('entries');
    const tok = await tokenPortaluAsync(pid); // token je v admin-only /portaly (S2)
    if (tok) {
      /* 'fotky' = velke kopie fotek pro investora — mazou se s portalem */
      /* 'actions' = souhlasy investora s vicepracemi. Doted zustavaly
         v databazi i po smazani stavby. */
      for (const kol of ['feed', 'vp', 'docs', 'soubory', 'fotky', 'actions']) {
        const sn = await db.collection('portals').doc(tok).collection(kol).get().catch(() => null);
        if (sn) for (const d of sn.docs) await d.ref.delete().catch(() => {});
      }
      await db.collection('portals').doc(tok).delete().catch(() => {});
    }
    await db.collection('portaly').doc(pid).delete().catch(() => {}); // i zaznam s tokenem
    /* Kontakt investora bydli v admin-only /kontakty pod klicem projekt_<id>
       (presun S4b). Doted se pri mazani stavby nemazal — mail a telefon
       klienta zustavaly v databazi navzdy, nikde nezobrazene. U cloveka
       se to uklizi taky, tady to chybelo. */
    await db.collection('kontakty').doc(kontaktKlicStavby(pid)).delete().catch(() => {});
    await db.collection('projects').doc(pid).delete();
    S.projDetailId = null; goPage('projekty'); toast('Stavba smazána ✓');
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function delUser(udi) {
  const u = userById(udi); if (!u) return;
  /* Pojistka z databaze, ne z pameti (30denni okno) — clovek neaktivni pres
     mesic by jinak sel smazat i s celou mzdovou historii. Sub navic dochazku
     nema (pise hlaseni) a kdokoli muze zrovna drzet klic od stavby. */
  const nic = { docs: [], size: 0 };
  let att, attU, entA, entU, hls, kli;
  try {
    [att, attU, entA, entU, hls, kli] = await Promise.all([
      db.collection('attendance').where('userDocId', '==', udi).get(),
      u.uid ? db.collection('attendance').where('authUid', '==', u.uid).get() : Promise.resolve(nic),
      db.collection('entries').where('author', '==', fullName(u)).get(),
      u.uid ? db.collection('entries').where('authorUid', '==', u.uid).get() : Promise.resolve(nic),
      db.collection('hlaseni').where('userDocId', '==', udi).get(),
      db.collection('klice').where('drzitelId', '==', udi).get()
    ]);
  } catch (e) {
    await oznam('Nepodařilo se ověřit historii uživatele (' + dbErrText(e) + ').\n\nBez toho se nemaže — zkus to znovu s připojením.');
    return;
  }
  const dochazky = new Set([...att.docs, ...attU.docs].map(d => d.id)).size;
  const zapisu = new Set([...entA.docs, ...entU.docs].map(d => d.id)).size;
  const hlaseni = hls.size;
  if (kli.size) {
    await oznam(fullName(u) + ' smazat nejde.\n\nDrží ' + kli.size + ' klíčů. Nejdřív je v evidenci klíčů předej někomu jinému nebo vrať do kanceláře.');
    return;
  }
  if (dochazky || zapisu || hlaseni) {
    /* Marco 15. 10. 2026: lidi chce mazat i s historii. Zaznamy jsou podklad
       pro vyplaty a stavebni denik, takze se fyzicky nemazou — clovek dostane
       smazan: true, zmizi ze seznamu i vsech vyberu, prihlaseni se zrusi.
       Jde ho obnovit v Lidech pod „🗑 Smazaní". */
    if (!await potvrd('Smazat ' + fullName(u) + '?\n\nMá ' + dochazky + ' záznamů docházky, ' + zapisu + ' zápisů v deníku a ' + hlaseni + ' hlášení. ' +
      'Ty zůstanou (jsou podkladem pro výplaty a stavební deník) a jeho jméno se v nich dál ukáže.\n\n' +
      'Člověk zmizí ze seznamu lidí a ze všech výběrů, přihlášení se mu zruší. Kdyby to byl omyl, jde obnovit v Lidech pod „🗑 Smazaní".', 'Smazat')) return;
    try {
      if (u.uid) await db.collection('users_auth').doc(u.uid).delete().catch(() => {});
      await db.collection('roster').doc(udi).delete().catch(() => {});
      await db.collection('kontakty').doc(udi).delete().catch(() => {});
      for (const t of S.tasks.filter(x => x.respId === udi)) await db.collection('tasks').doc(t.id).update({ respId: '' }).catch(() => {});
      await db.collection('users').doc(udi).update({
        smazan: true, smazanKdy: isoToday(), active: false,
        uid: firebase.firestore.FieldValue.delete(), authEmail: firebase.firestore.FieldValue.delete(), pinVerze: (u.pinVerze || 1) + 1
      });
      goPage('uzivatele'); toast('Uživatel smazán ✓ Historie zůstala.');
    } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
    return;
  }
  if (!await potvrd('Opravdu smazat ' + fullName(u) + '?\n\nNemá žádnou docházku, zápisy ani hlášení. Smazání nejde vrátit zpět.')) return;
  try {
    if (u.uid) await db.collection('users_auth').doc(u.uid).delete().catch(() => {});
    await db.collection('roster').doc(udi).delete().catch(() => {});
    await db.collection('sazby').doc(udi).delete().catch(() => {});
    await db.collection('kontakty').doc(udi).delete().catch(() => {}); // kontakty bydli zvlast (S4)
    /* Poznamky vedeni o tom cloveku (dluhy, srazky) — citlive uz z podstaty.
       Bez tohohle by po smazani zustaly v databazi navzdy jako neviditelni
       sirotci, ktere si kazdy admin dal stahuje posluchacem. */
    try {
      const pz = await db.collection('poznamky_osob').where('udi', '==', udi).get();
      for (const d of pz.docs) await d.ref.delete().catch(() => {});
    } catch (e) { console.warn('uklid poznamek o cloveku', e); }
    for (const t of S.tasks.filter(x => x.respId === udi)) await db.collection('tasks').doc(t.id).update({ respId: '' }).catch(() => {});
    await db.collection('users').doc(udi).delete();
    goPage('uzivatele'); toast('Uživatel smazán ✓');
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function obnovitUzivatele(udi) {
  const u = userById(udi); if (!u || !u.smazan) return;
  if (!await potvrd('Obnovit ' + fullName(u) + '?\n\nVrátí se do seznamu lidí jako neaktivní. Přihlášení mu případně vytvoř znovu (🔑).', 'Obnovit')) return;
  try {
    await db.collection('users').doc(udi).update({ smazan: firebase.firestore.FieldValue.delete(), smazanKdy: firebase.firestore.FieldValue.delete() });
    toast('Obnoveno ✓');
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}

/* Role pro prihlaseni se odvozuje JEN tady, aby se createLogin a saveUser
   nemohly rozejit. Drive se pri zmene typu uzivatele role v roster/users_auth
   neprepsala a clovek zustal treba adminem. */
function roleOfTypeKey(k) { return k === 'kanc' ? 'admin' : k === 'sub' ? 'sub' : 'worker'; }
/* Ucet ma vzdy jen jednu roli (Marco 25. 9. 2026), takze v tabulce staci
   jeden sloupec misto ctyr zaskrtavacich — na pocitaci se jinak muselo
   za tuzkou a kosem posouvat doprava. */
const TYP_UZIVATELE_TEXT = { kanc: '🗂 Vedení', teren: '👷 Pracovník', sub: '🔧 Subdodavatel', inv: '🏠 Investor' };
function typUzivateleText(u) { return TYP_UZIVATELE_TEXT[typeKeyOfUser(u)] || '—'; }
function typeKeyOfUser(u) {
  const t = (u && u.typ) || {};
  return t.kanc ? 'kanc' : t.inv ? 'inv' : t.sub ? 'sub' : 'teren';
}
/* newUserActive = prepinac „Aktivni uzivatel" v pameti. Nuluje se pri kazdem
   otevreni formulare, jinak by se stav prenesl na dalsiho cloveka. */
const POLE_UZIVATELE = ['nu-j', 'nu-p', 'nu-tel', 'nu-e', 'nu-sh', 'nu-sc', 'nu-sod', 'nu-r'];
function editUser(udi) { zapomen(...POLE_UZIVATELE); S.editUserId = udi; S.newUserType = null; S.newUserActive = null; S.newUserHod = null; goPage('newuser'); }
/* Smazani omylem zadane sazby. Dokument se prepisuje CELY (set bez merge),
   protoze se meni pole i aktualni h/c — merge by stare h/c nechal viset. */
async function smazSazbuOd(udi, od) {
  const s = S.sazby[udi]; if (!s) return;
  const hist = sazbaHist(s).filter(z => z.od !== od);
  if (!await potvrd('Smazat záznam sazby platný od ' + (od === SAZBA_ODJAKZIVA ? 'nepaměti' : fmtISO(od)) + '?\n\n'
    + 'Report za dny, které tahle sazba pokrývala, se přepočítá '
    + (hist.length ? 'předchozí sazbou.' : 'aktuální sazbou.'), 'Smazat')) return;
  const posl = hist.length ? hist[hist.length - 1] : null;
  const nova = posl
    ? (posl.c ? { h: posl.h, c: posl.c, hist } : { h: posl.h, hist })
    : (s.c ? { h: s.h, c: s.c, hist: [] } : { h: s.h, hist: [] });
  try { await db.collection('sazby').doc(udi).set(nova); toast('Záznam sazby smazán ✓'); }
  catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
function pgNewUser() {
  const edit = S.editUserId ? userById(S.editUserId) : null;
  const t = S.newUserType || (edit ? ((edit.typ || {}).kanc ? 'kanc' : (edit.typ || {}).inv ? 'inv' : (edit.typ || {}).sub ? 'sub' : 'teren') : null);  /* stary zaznam bez pole typ shazoval cely render na bilou obrazovku */
  const s = edit ? S.sazby[edit.id] : null;
  const hod = S.newUserHod != null ? S.newUserHod : !!(edit && edit.naHodiny);
  const TYPES = [{ k: 'kanc', t: 'Kancelářský (Vedení)', ic: '🖥' }, { k: 'teren', t: 'Terénní pracovník', ic: '📱' }, { k: 'inv', t: 'Investor', ic: '💰' }, { k: 'sub', t: 'Subdodavatel', ic: '👥' }];
  return `
  <div class="strip"><span class="back" onclick="goPage('uzivatele')">←</span><h1>${edit ? 'Upravit uživatele' : 'Uživatelé — nový'}</h1><span class="sp"></span><button class="btn amber" onclick="saveUser()">💾 ULOŽIT</button></div>
  <main style="max-width:680px">
    <div class="card">
      <h3>🔑 Typ přístupu</h3>
      <div class="typecards">${TYPES.map(x => `<div class="tcard ${t === x.k ? 'sel' : ''}" onclick="S.newUserType='${x.k}';render()">${x.t}<span class="tic">${x.ic}</span></div>`).join('')}</div>
      ${t ? `
      <div class="formsec">
        <h4>👤 Osobní údaje</h4>
        <div class="frow">
          <div><label>Jméno *</label><input type="text" id="nu-j" value="${esc(edit ? edit.jmeno : '')}"></div>
          <div><label>Příjmení *</label><input type="text" id="nu-p" value="${esc(edit ? edit.prijmeni : '')}"></div>
        </div>
        <div class="frow">
          <div><label>Telefon</label><input type="text" id="nu-tel" value="${esc(edit ? kontaktOsoby(edit.id).tel || '' : '')}" placeholder="+420"></div>
          <div><label>Email</label><input type="text" id="nu-e" value="${esc(edit ? kontaktOsoby(edit.id).email || '' : '')}"></div>
        </div>
      </div>
      ${t === 'kanc' ? `
      <div class="formsec">
        <h4>⏱ Hodiny</h4>
        <label style="display:flex;gap:10px;align-items:flex-start;text-transform:none;font-weight:400;cursor:pointer"><input type="checkbox" style="margin-top:3px" ${hod ? 'checked' : ''} onchange="S.newUserHod=this.checked;render()"><span><b>Dělá na hodiny</b> — píchá docházku, má sazbu a je v reportu hodin a výplat. V menu dostane <b>⏱ Moje směna</b>.</span></label>
        <div class="note">Pro vedení, které je placené hodinově (fakturace, kancelář, stavbyvedoucí). Ostatní vedení nechat vypnuté.</div>
      </div>` : ''}
      ${(t === 'teren' || (t === 'kanc' && hod)) ? `
      <div class="formsec">
        <h4>⏱ Sazby — vidí jen Vedení</h4>
        <div class="note" style="margin-top:0">Subdodavatel sazbu nemá — hodiny nevykazuje, fakturuje práci.</div>
        <div class="frow">
          <div><label>Hrubá sazba Kč/h *</label><input type="number" id="nu-sh" value="${s && s.h ? s.h : ''}" placeholder="co stojí hodina firmu"></div>
          <div><label>Čistá sazba Kč/h (volitelná)</label><input type="number" id="nu-sc" value="${s && s.c ? s.c : ''}" placeholder="co pracovník reálně dostane"></div>
        </div>
        <div class="frow">
          <div><label>Platí od</label><input type="date" id="nu-sod" value="${isoToday()}"></div>
          <div><div class="note" style="margin-top:22px">Sazba se zpětně nepřepisuje. Report za starší měsíce zůstane na staré sazbě.</div></div>
        </div>
        <div class="note">Čistou vyplň u pracovníků, kterým vedoucí party sráží z hodinovky — report pak rozdíl ukáže automaticky.</div>
        ${edit && sazbaHist(s).length ? `
        <div class="formsec">
          <h4>📜 Dosavadní sazby</h4>
          ${sazbaHist(s).slice().reverse().map((z, i) => `
          <div class="urow">
            <span>${i === 0 ? '▶' : '·'}</span>
            <b>${z.h ? z.h + ' Kč/h' : 'sazba ukončena'}</b>${z.c ? ` <span class="muted">(čistá ${z.c} Kč/h)</span>` : ''}
            <span style="margin-left:8px">od <b>${z.od === SAZBA_ODJAKZIVA ? 'odjakživa' : fmtISO(z.od)}</b></span>
            ${i === 0 ? '<span class="badge b-ok" style="margin-left:8px">platí teď</span>' : ''}
            <span class="muted" style="margin-left:auto;font-size:11px">${esc(z.kdo || '')}${z.kdy ? ' · ' + fmtISO(z.kdy) : ''}</span>
            <span class="lnk" style="margin-left:10px" title="Smazat záznam" onclick="smazSazbuOd('${edit.id}','${z.od}')">🗑</span>
          </div>`).join('')}
          <div class="note">Smazání záznamu přepočítá report za období, které tou sazbou pokrývalo. Maž jen překlepy.</div>
        </div>` : ''}
      </div>` : ''}
      <div class="formsec">
        <h4>🏷 Popis</h4>
        <label>Popis — ukáže se pod jménem na přihlašovací obrazovce</label>
        <input type="text" id="nu-r" value="${esc(edit ? edit.role || '' : '')}" placeholder="např. Vedoucí party, Subdodavatel — elektro…">
      </div>
      ${/* Prepinac se drive ukladal SAM, hned po tuknuti — odchod pres „←"
           uz zmenu nevratil a tichou chybu zapisu (bez catch) se clovek
           nedozvedel. Ted zije v pameti a uklada se s celym formularem. */''}
      ${edit ? (() => { const akt = S.newUserActive != null ? S.newUserActive : edit.active !== false; return `
      <div class="formsec"><label style="display:flex;align-items:center;gap:8px;text-transform:none"><span class="toggle ${akt ? 'on' : ''}" onclick="S.newUserActive=${!akt};render()"><i></i></span> Aktivní uživatel</label>
        ${akt !== (edit.active !== false) ? '<div class="note" style="margin-top:6px">Změna se uloží až tlačítkem <b>💾 ULOŽIT</b>.</div>' : ''}</div>`; })() : ''}
      ` : '<div class="empty">Nejdřív vyber typ přístupu ↑</div>'}
    </div>
  </main>`;
}
/* Hromadna zmena jednoho pole ve vice dokumentech. Po jednom by se u cloveka
   s rocni historii cekalo pul minuty — do jedne davky se vejde 500 zmen. */
async function prepisPole(docs, zmena) {
  let n = 0;
  for (let i = 0; i < docs.length; i += 400) {
    const b = db.batch();
    const cast = docs.slice(i, i + 400);
    cast.forEach(d => b.update(d.ref, zmena));
    await b.commit();
    n += cast.length;
  }
  return n;
}
async function saveUser() {
  const edit = S.editUserId ? userById(S.editUserId) : null;
  const typKey = S.newUserType || (edit ? ((edit.typ || {}).kanc ? 'kanc' : (edit.typ || {}).inv ? 'inv' : (edit.typ || {}).sub ? 'sub' : 'teren') : null);
  if (!typKey) { toast('Vyber typ přístupu'); return; }
  const j = $('#nu-j').value.trim(), p = $('#nu-p').value.trim();
  if (!j || !p) { toast('Vyplň jméno a příjmení'); return; }
  /* Kontakty (email, telefon) NEJDOU do /users — ten ctou vsechny role
     vcetne externiho suba. Bydli v admin-only /kontakty (S4). Precist je
     nutne HNED, ze stejneho duvodu jako sazby nize (render maze formular). */
  const kEmail = $('#nu-e').value.trim(), kTel = $('#nu-tel') ? $('#nu-tel').value.trim() : '';
  /* prepinac „dela na hodiny" (jen vedeni) — cist PRED prvnim await, pak uz formular neni */
  const hod = typKey === 'kanc' && (S.newUserHod != null ? S.newUserHod : !!(edit && edit.naHodiny));
  const data = {
    jmeno: j, prijmeni: p, naHodiny: hod,
    /* Typ je presne to, co vedeni zaskrtlo. Driv se subovi tise pridavalo
       i 'teren', aby prosel filtrem "komu jde zadat ukol" — obezlicka, ktera
       delala ze suba pracovnika i tam, kam nepatri (rucni doplneni dochazky,
       seznam dochazky). Seznamy se ted ptaji na suba rovnou. */
    /* JEDNA ROLE NA UCET (rozhodnuti Marca 25. 9. 2026). Driv dostavalo
       vedeni automaticky i teren — vypadalo to pak jako dve role, ale
       prihlasit se slo jen jednou cestou (vedeni neni v seznamu party),
       coz matlo pri zakladani: „proc mi ho to nenabizi v Pracovnicich?" */
    typ: { kanc: typKey === 'kanc' ? 1 : 0, teren: typKey === 'teren' ? 1 : 0, inv: typKey === 'inv' ? 1 : 0, sub: typKey === 'sub' ? 1 : 0 },
    /* prepinac „Aktivni uzivatel" zije jen v pameti a uklada se az tady,
       stejne jako vsechna ostatni policka formulare */
    role: $('#nu-r').value.trim(), active: S.newUserActive != null ? S.newUserActive : (edit ? edit.active !== false : true)
  };
  // FIX: sazby přečíst z formuláře PŘED zápisem do users — await níže spustí onSnapshot render(),
  // který formulář překreslí a vyprázdní, takže se sazba nikdy neuložila (a existující se mazala).
  const shEl = $('#nu-sh'), scEl = $('#nu-sc'), sodEl = $('#nu-sod');
  const shVal = shEl ? parseFloat(shEl.value) : null, scVal = scEl ? parseFloat(scEl.value) : null;
  /* „Plati od" ze stejneho duvodu a na stejnem miste jako sazby — po awaitu
     nize uz formular neexistuje. Prazdne policko = ode dneska. */
  const sodVal = (sodEl && sodEl.value) ? sodEl.value : isoToday();
  let docId;
  if (edit) { await db.collection('users').doc(edit.id).update(data); docId = edit.id; }
  else { const ref = await db.collection('users').add({ ...data, createdAt: FV() }); docId = ref.id; }
  /* kontakty do admin-only /kontakty (S4); prazdny formular = uklidit zaznam */
  if (kEmail || kTel) await db.collection('kontakty').doc(docId).set({ email: kEmail, tel: kTel });
  else await db.collection('kontakty').doc(docId).delete().catch(() => {});
  /* Sazbu ma jen parta. Report vybira z repTerenni(), a ta bere
     `teren && !kanc` — vedeni, sub ani investor se do vyplat nedostanou.
     U vsech trech se pole se sazbou ve formulari vubec nevykresli, takze
     starou hodnotu je nutne smazat natvrdo: jinak by v seznamu uzivatelu
     dal svitilo treba „300 Kc/h", ktere uz nikdo neumi odstranit
     a v reportu se nikdy neobjevi. */
  /* Dokument se uz NEMAZE: v hist jsou sazby, kterymi uz byly vyplaceny
     minule mesice, a bez nich by report za cerven ukazal „chybi sazba".
     Misto smazani se pripoji zaznam s h == 0 = „tady sazba skoncila":
     minulost zustava ocenena, budoucnost uz sazbu nema. */
  const staraS = S.sazby[docId] || null;
  if (typKey === 'sub' || typKey === 'inv' || (typKey === 'kanc' && !hod)) {
    if (staraS && (staraS.h || sazbaHist(staraS).length)) {
      const konec = sazbySloz(staraS, isoToday(), 0, 0);
      if (konec) await db.collection('sazby').doc(docId).set(konec).catch(() => {});
    }
  } else if (shEl) {
    if (shVal) {
      const nova = sazbySloz(staraS, sodVal, shVal, scVal || 0);
      if (nova) await db.collection('sazby').doc(docId).set(nova);
    } else if (staraS && (staraS.h || sazbaHist(staraS).length)) {
      const konec = sazbySloz(staraS, isoToday(), 0, 0);
      if (konec) await db.collection('sazby').doc(docId).set(konec).catch(() => {});
    }
  }
  // Ma uz clovek prihlaseni? Pak srovnat roli i jmeno i tam, jinak by mu
  // pri zmene typu zustala stara prava a na prihlasovaci obrazovce spatna sekce.
  let roleChanged = false;
  if (edit && edit.uid) {
    const newRole = roleOfTypeKey(typKey);
    const oldRole = roleOfTypeKey(typeKeyOfUser(edit));
    roleChanged = newRole !== oldRole;
    try {
      /* Vedeni (admin) ve verejnem rosteru byt nesmi (B6). Kdyz nekdo
         na vedeni prejde, jeho zaznam z rosteru zmizi; kdyz z vedeni
         naopak sestoupi do party, zaznam se zalozi vcetne prihlasovaci
         adresy, aby se na mobilu mel pres co prihlasit. */
      if (newRole === 'admin') {
        await db.collection('roster').doc(docId).delete().catch(() => {});
      } else {
        const zapis = { jmeno: j, prijmeni: p, role: newRole };
        if (edit.authEmail) zapis.authEmail = edit.authEmail;
        await db.collection('roster').doc(docId).set(zapis, { merge: true });
      }
      await db.collection('users_auth').doc(edit.uid).set({ role: newRole, name: j + ' ' + p }, { merge: true });
    } catch (e) { toast('⚠ Kartu jsem uložil, ale práva se nepodařilo srovnat: ' + e.message); }
  }
  // Prejmenovani: jmeno je v ukolech, zaznamech a dochazce ulozene jako text.
  // Bez tohohle by clovek po oprave preklepu prisel o svoje ukoly a v deniku
  // by u starych zapisu zustalo stare jmeno.
  const stareJmeno = edit ? fullName(edit).trim() : '';
  const noveJmeno = (j + ' ' + p).trim();
  let opraveno = 0;
  if (edit && stareJmeno && stareJmeno !== noveJmeno) {
    /* Jmenovec: kdyz totez jmeno nosi jeste nekdo dalsi, nesmi se
       prejmenovavat podle TEXTU — prepsali bychom i cizi zapisy.
       U takoveho cloveka jdeme jen podle jeho prihlasovaciho uctu. */
    const jmenovec = S.users.some(x => x.id !== docId && fullName(x).trim() === stareJmeno);
    toast('Přepisuji jméno i ve starších záznamech…');
    try {
      for (const t of S.tasks.filter(x => x.respId === docId || (!jmenovec && x.resp === stareJmeno))) {
        const res = (t.res || []).map(x => x === stareJmeno ? noveJmeno : x);
        await db.collection('tasks').doc(t.id).update({ respId: docId, resp: noveJmeno, res });
        opraveno++;
      }
      /* Zapisy, dochazka a hlaseni se hledaji v DATABAZI, ne v pameti: naživo
         je jen poslednich 30 dni, takze ve starsim deniku by preklep zustal —
         a delUser, ktery se pta databaze uz na NOVE jmeno, by ty starsi zapisy
         nenasel a nabidl by cloveka smazat, i kdyz po nem zaznamy zustavaji.
         Cena: jednorazove radove stovky cteni pri oprave jmena. */
      const zapisy = new Map();
      if (edit.uid) (await db.collection('entries').where('authorUid', '==', edit.uid).get())
        .docs.forEach(d => zapisy.set(d.id, d));
      if (!jmenovec) (await db.collection('entries').where('author', '==', stareJmeno).get())
        .docs.forEach(d => zapisy.set(d.id, d));
      opraveno += await prepisPole([...zapisy.values()].filter(d => d.data().author !== noveJmeno), { author: noveJmeno });
      const dch = await db.collection('attendance').where('userDocId', '==', docId).get();
      opraveno += await prepisPole(dch.docs.filter(d => d.data().userName !== noveJmeno), { userName: noveJmeno });
      const hls = await db.collection('hlaseni').where('userDocId', '==', docId).get();
      opraveno += await prepisPole(hls.docs.filter(d => d.data().userName !== noveJmeno), { userName: noveJmeno });
      if (jmenovec && !edit.uid) toast('⚠ Stejné jméno má i někdo další a tenhle člověk nemá přihlášení — starší zápisy jsem raději nepřepisoval, aby se nepřepsaly cizí.');
    } catch (e) { toast('⚠ Jméno jsem změnil, ale ne všude se to propsalo: ' + dbErrText(e)); }
    // jmeno srovnat i v rosteru — ale jen u party a subu, vedeni v rosteru byt nema (B6)
    /* update, ne set(merge): kdo v rosteru zaznam nema (nema prihlaseni),
       tomu ho prejmenovani nesmi zalozit — na prihlasovaci obrazovce by se
       ukazalo jeho jmeno a po zadani PINu by narazil na „ucet nema adresu". */
    if (roleOfTypeKey(typKey) !== 'admin')
      await db.collection('roster').doc(docId).update({ jmeno: j, prijmeni: p }).catch(() => {});
  }
  /* Policka formulare musi z pameti pryc. Jinak je vratitFormulare() nalije
     do karty DALSIHO cloveka a v sazbe by svitilo cizi cislo. */
  zapomen(...POLE_UZIVATELE);
  goPage('uzivatele');
  toast(edit
    ? (roleChanged ? 'Uživatel upraven ✓ Práva srovnána — musí se znovu přihlásit.'
      : opraveno ? 'Uživatel upraven ✓ Jméno přepsáno i u ' + opraveno + ' navázaných záznamů.'
      : 'Uživatel upraven ✓')
    : 'Uživatel přidán ✓ Přihlášení mu vytvoř tlačítkem 🔑');
}

/* ============ PRACOVNÍK / SUB (mobil) ============ */

/* Polohu si rekneme jednou pri otevreni obrazovky — na pichnuti ji stejne
   potrebujeme. Kdyz ji nedostaneme, nic se nerozbije, jen se neradi podle
   vzdalenosti. */
/* Stav smeny = posledni MUJ zaznam dochazky. Zadne dva prichody po sobe:
   kdyz jsem v praci, jde jen odejit, a naopak. */
/* Stare zaznamy pole "schvaleno" nemaji — ty plati. Ceka se jen na to,
   co je vylozene schvaleno === false (doplnil pracovnik zpetne). */
function jeSchvaleno(a) { return !a || a.schvaleno !== false; }
/* Zapomenuty odchod NEJDE zapsat rovnou do dochazky — pracovnik posle ZADOST
   (kolekce zadosti) a teprve vedeni ji promeni v zaznam dochazky. Do hodin se
   tak nikdy nedostane nic, co vedeni nevidelo. */
function cekajiciZadosti() { return S.zadosti.filter(z => z.stav === 'ceka'); }
/* Vedeni na hodiny ma v S.zadosti celou firmu — vzdy jen svoje. */
function mojeZadosti() { return S.zadosti.filter(z => !S.me || !z.userDocId || z.userDocId === S.me.id); }
function mojeZadostOdchod() { return mojeZadosti().find(z => z.typ === 'odchod' && z.stav === 'ceka') || null; }
function mojeZamitnuteZadosti() { return mojeZadosti().filter(z => z.stav === 'zamitnuto' && !z.videno); }

/* POZOR: pauza ma vlastni zaznamy v dochazce, ale o stavu smeny nerozhoduje.
   Bez tohohle filtru by clovek zapnutim pauzy "prestal byt v praci". */
function mojeSmena() {
  const mine = S.attendance.filter(a => (!S.me || a.userDocId === S.me.id)
    && (a.akce === 'Příchod' || a.akce === 'Odchod'));
  const posledni = mine.length ? mine[0] : null;          // S.attendance je razena sestupne
  const vPraci = !!(posledni && posledni.akce === 'Příchod');
  return { posledni, vPraci, pid: vPraci ? posledni.pid : null, zeVcerejska: vPraci && posledni.date !== isoToday() };
}
function zacatekSmeny(a) {
  const t = String((a && a.time) || '0:0').split(':').map(Number);
  const d = new Date(((a && a.date) || isoToday()) + 'T00:00:00');
  d.setHours(t[0] || 0, t[1] || 0, 0, 0);
  return d;
}
function trvaniOd(a) {
  const min = Math.max(0, Math.round((Date.now() - zacatekSmeny(a).getTime()) / 60000));
  return Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0') + ' min';
}
/* Cas se prepisuje primo v DOM, ne pres render() — jinak by se pracovnikovi
   pri psani mazal rozepsany zapis do deniku. */
/* POZOR: na iPhonu se aplikace po zamknuti nebo prepnuti zmrazi a odpocty
   v ni prestanou bezet. Upozorneni na dlouhou pauzu se proto NEDA postavit
   na tikajicim casovaci — clovek by musel hodinu koukat do displeje.
   Misto toho se delka pauzy pokazde DOPOCITA z casu jejiho zacatku, a to
   i ve chvili, kdy se uzivatel k aplikaci vrati. */
function zkontrolovatPauzu() {
  const bezici = (typeof mojePauza === 'function' && S.me) ? mojePauza() : null;
  if (!bezici) { S.pauzaPripomenuto = false; S.pauzaMinut = 0; return; }
  const minut = Math.floor((Date.now() - zacatekSmeny(bezici).getTime()) / 60000);
  S.pauzaMinut = minut;
  const ep = document.getElementById('w-pauza');
  if (ep) ep.textContent = trvaniOd(bezici);
  const box = document.getElementById('w-pauzabox');
  if (box) box.classList.toggle('dlouha', minut >= 60);
  if (minut >= 60 && !S.pauzaPripomenuto) {
    S.pauzaPripomenuto = true;
    toast('🥪 Pauza běží už ' + trvaniOd(bezici) + ' — nezapomněl jsi ji vypnout?');
  }
}
/* Navrat k aplikaci je jediny okamzik, kdy se na iPhonu da spolehnout,
   ze kod zase bezi — tak se pauza kontroluje prave tam. */
document.addEventListener('visibilitychange', () => { if (!document.hidden) zkontrolovatPauzu(); });
window.addEventListener('focus', zkontrolovatPauzu);

setInterval(() => {
  zkontrolovatPauzu();
  const el = document.getElementById('w-cas');
  if (!el) return;
  const sm = mojeSmena();
  if (sm.vPraci && sm.posledni) el.textContent = trvaniOd(sm.posledni);
}, 30000);

/* Pauza na obed. Drzi se v telefonu do konce dne — kdyz appku zavre a zase
   otevre, zustane zaply. Do dochazky se zapise az u odchodu. */
/* Pauza je skutecny casovac: zacatek i konec se zapisuji do dochazky jako
   samostatne zaznamy. Prezije to zavreny telefon, vedeni pauzu vidi a muze ji
   opravit, a hodiny se pocitaji ze stejneho zdroje jako pichnuti.
   Driv to byl prepinac na pevnych 30 minut ulozeny jen v pameti telefonu. */
function mojePauza() {
  const mine = S.attendance.filter(a => (!S.me || a.userDocId === S.me.id)
    && (a.akce === 'Pauza' || a.akce === 'Konec pauzy'));
  const posl = mine.length ? mine[0] : null;
  return (posl && posl.akce === 'Pauza') ? posl : null;   // vraci bezici pauzu
}
function zapisPauzu(akce, pid) {
  return db.collection('attendance').add({
    userDocId: S.me ? S.me.id : '', userName: fullName(S.me || {}), authUid: S.authUser.uid,
    akce, pid, date: isoToday(), time: nowTime(), gps: null, selfie: null,
    manual: false, createdAt: FV()
  });
}
async function zacitPauzu() {
  const sm = mojeSmena();
  if (!sm.vPraci) { toast('Pauzu jde zapnout jen během směny'); return; }
  /* Prepinac je hned nad tlacitkem ODCHOD, takze se da tuknout omylem.
     Proto potvrzeni — spatne zapnuta pauza ubira hodiny z vyplaty. */
  if (!await potvrd('Začít pauzu?\n\nČas pauzy se odečte od dnešních hodin.')) return;
  try { await zapisPauzu('Pauza', sm.pid); S.pauzaPripomenuto = false; toast('Pauza běží ⏸'); }
  catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function ukoncitPauzu(tiche) {
  const b = mojePauza(); if (!b) return false;
  try { await zapisPauzu('Konec pauzy', b.pid); if (!tiche) toast('Pauza ukončena ✓'); return true; }
  catch (e) { toast('Neuložilo se — ' + dbErrText(e)); return false; }
}

function ensureMyPos() {
  if (S.posAsked || !navigator.geolocation) return;
  S.posAsked = true;
  navigator.geolocation.getCurrentPosition(
    pos => { S.myPos = { lat: pos.coords.latitude, lng: pos.coords.longitude }; render(); },
    () => { S.myPos = null; },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 120000 });
}
function fmtDist(m) {
  if (m == null) return '';
  return m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km';
}
/* Kde jsem naposledy pichnul — to je nejlepsi odhad, kde jsem i dnes.
   Bere se z docasnosti, ne z pameti telefonu, aby to preslo i na novy mobil. */
function lastUsedProjectId() {
  const mine = S.attendance.filter(a => !S.me || a.userDocId === S.me.id);
  return mine.length ? mine[0].pid : null;
}
/* Poradi seznamu:
   - kdyz zname polohu -> rozhoduje vzdalenost (stojim na stavbe = jsem tady).
     Pouhe "naposledy" by clovekovi nabidlo stavbu 4 km daleko, i kdyz stoji
     8 m od jine. Posledni pouzita zustava oznacena, jen neni automaticky prvni.
   - kdyz polohu nemame (nepovoleno, suteren, stary telefon) -> naposledy pouzita
     nahore, zbytek abecedne.
   - stavby bez GPS nejdou seradit, jdou na konec s poznamkou. */
/* Parte se ukazuji jen stavby s active=true. Prepina se to prepinacem
   ve sloupci "Vidi parta" v tabulce Projekty — zamerne to NEplyne ze stavu
   projektu, aby na tutez vec nebyly dve cesty, ktere se prebijeji. */
function workerProjectList() {
  const last = lastUsedProjectId();
  const items = S.projects.filter(x => x.active).map(x => ({
    p: x,
    dist: (S.myPos && x.gps) ? haversine(S.myPos.lat, S.myPos.lng, x.gps.lat, x.gps.lng) : null,
    last: x.id === last
  }));
  const podleVzdalenosti = items.some(i => i.dist != null);
  return items.sort((a, b) => {
    if (a.dist != null && b.dist != null) return a.dist - b.dist;
    if (a.dist != null) return -1;
    if (b.dist != null) return 1;
    if (!podleVzdalenosti && a.last !== b.last) return a.last ? -1 : 1;
    if (!!a.p.gps !== !!b.p.gps) return a.p.gps ? -1 : 1;  // bez GPS vzdy na konec
    return String(a.p.name).localeCompare(String(b.p.name), 'cs');
  });
}

/* ============ PODKLADY STAVBY (zive z Drive) ============
   Slozka 09_Denik_staveb/Podklady vcetne podslozek (SIKO, dvere...).
   Vedeni je sklada primo na Drive, aplikace je jen ukazuje a soubory
   vydava most — funguje i bez uctu Google. Zadal Marco 28. 8. 2026. */
async function nactiPodklady(p, folderId) {
  /* Nacteny vypis PATRI KONKRETNI STAVBE. Bez tohohle drzela aplikace
     vypis v jedne globalni promenne a po prepnuti stavby na obrazovce
     zustaly viset podklady te predchozi — clovek prihlaseny na zkusebni
     zakazce videl podklady Saska. Data byla po stavbach v poradku, lhalo
     jen to, co bylo videt.
     Pri vstupu do podslozky (folderId bez p) se stavba nemeni. */
  if (p && p.id) S.podkladyPid = p.id;
  const klic = S.tajne && S.tajne.mostKlic;
  if (!klic || !CFG.scriptUrl) { S.podkladyStav = { chyba: 'Most není nastavený' }; render(); return; }
  S.podkladyStav = { nacita: true }; render();
  try {
    /* Kdyz zakazka zna svou slozku na Drive, jdeme primo pres ni —
       hledani podle CN by trefilo nahradni slozku "..._SYSTEM", kterou si
       most zalozil driv, nez se ID doplnilo. */
    /* Nejjistejsi je primy odkaz na slozku Podklady (podkladyFolderId
       u zakazky) — hledani podle CN by trefilo nahradni slozku _SYSTEM.
       projektId umi az novejsi verze mostu, proto az jako druha volba. */
    const primo = folderId || (p && p.podkladyFolderId) || '';
    const j = await driveCall(primo
      ? { action: 'listPodklady', folderId: primo, klic }
      : { action: 'listPodklady', projektId: (p && p.driveFolderId) || '', cn: (p && p.cn) || '', client: (p && p.client) || '', rootId: CFG.driveRootFolderId, klic });
    S.podkladyStav = j.ok ? { id: j.id, folders: j.folders || [], files: j.files || [] } : { chyba: j.error || 'Nepovedlo se' };
    /* Kdyz most slozku nasel, zapamatujeme si ji u zakazky — priste uz se
       nehleda a nezalezi na verzi mostu. Automaticke napojeni.
       POZOR: uklada se JEN kdyz slozka neco obsahuje — prazdny vysledek
       muze znamenat, ze most trefil nahradni slozku _SYSTEM, a to bychom
       si zapamatovali natrvalo. */
    const nasloObsah = j.ok && ((j.folders || []).length || (j.files || []).length);
    if (nasloObsah && j.id && p && p.id && !p.podkladyFolderId && !folderId) {
      db.collection('projects').doc(p.id).update({ podkladyFolderId: j.id }).catch(() => {});
    }
  } catch (e) { S.podkladyStav = { chyba: e.message || 'Nepovedlo se' }; }
  render();
}
function doPodslozky(id, nazev) {
  S.podkladyCesta.push({ id, nazev });
  nactiPodklady(null, id);
}
function zpetVPodkladech() {
  S.podkladyCesta.pop();
  const posl = S.podkladyCesta[S.podkladyCesta.length - 1];
  if (posl) nactiPodklady(null, posl.id);
  else { S.podkladyStav = null; S.podkladyPid = null; render(); }
}
function kartaPodklady(p) {
  if (!p) return '';
  /* Vypis z jine stavby se NEUKAZUJE — radeji tlacitko "Zobrazit podklady"
     nez cizi soubory pod nazvem teto stavby. */
  const sedi = S.podkladyPid === p.id;
  const st = sedi ? S.podkladyStav : null;
  const cesta = sedi ? S.podkladyCesta : [];
  const docs = p.stavbaDocs || [];
  return `<div class="card">
    <h3>📐 Podklady stavby <span class="muted" style="font-weight:400">— z Drive</span></h3>
    ${docs.length ? docs.map(d => `<div class="urow" style="cursor:pointer" onclick="openDriveDoc('${d.driveId}','${jsAttr(d.name)}')"><span>${(d.mime || '').includes('pdf') ? '📄' : '🖼'}</span><b>${esc(d.name)}</b><span class="muted" style="margin-left:auto">otevřít</span></div>`).join('') : ''}
    ${!st ? `<div class="aprv"><button class="btn dark sm" onclick="S.podkladyCesta=[];nactiPodklady(proj('${p.id}'))">📂 Zobrazit podklady</button></div>`
      : st.nacita ? '<div class="loading"><span class="spin"></span>Načítám z Drive…</div>'
      : st.chyba ? `<div class="note">${esc(st.chyba)}</div><div class="aprv"><button class="btn ghost sm" onclick="S.podkladyStav=null;render()">Zpět</button>${S.meAuth && S.meAuth.role === 'admin' ? `<button class="btn dark sm" onclick="napojPodklady('${p.id}')">🔗 Napojit složku odkazem</button>` : ''}</div>`
      : `${cesta.length ? `<div class="urow" style="cursor:pointer" onclick="zpetVPodkladech()"><span>⬅</span><b>${esc(cesta.map(c => c.nazev).join(' / '))}</b></div>` : (S.meAuth && S.meAuth.role === 'admin' ? `<div class="aprv" style="justify-content:flex-end"><span class="lnk" style="font-size:12px" onclick="napojPodklady('${p.id}')">🔗 napojit jinou složku</span></div>` : '')}
        ${st.folders.map(f => `<div class="urow" style="cursor:pointer" onclick="doPodslozky('${f.id}','${jsAttr(f.name)}')"><span>📁</span><b>${esc(f.name)}</b><span class="muted" style="margin-left:auto">otevřít</span></div>`).join('')}
        ${st.files.map(f => `<div class="urow" style="cursor:pointer" onclick="openDriveDoc('${f.id}','${jsAttr(f.name)}')"><span>${(f.mime || '').includes('pdf') ? '📄' : (f.mime || '').indexOf('image/') === 0 ? '🖼' : '📎'}</span><b>${esc(f.name)}</b><span class="muted" style="margin-left:auto">${f.size ? Math.round(f.size / 1024) + ' kB' : ''}</span></div>`).join('')}
        ${(!st.folders.length && !st.files.length) ? `<div class="empty">Tady zatím nic není.</div>${S.meAuth && S.meAuth.role === 'admin' && !p.podkladyFolderId ? `<div class="aprv"><button class="btn dark sm" onclick="napojPodklady('${p.id}')">🔗 Napojit složku odkazem</button></div><div class="note">Když vidíš prázdno, i když na Drive něco máš, most trefil jinou složku — napoj ji odkazem, je to jednou a napořád.</div>` : ''}` : ''}`}
  </div>`;
}

/* ============ POZNAMKY KE STAVBE ============
   Veci, ktere u stavby ZUSTAVAJI (kody, kontakty, "voda se zavira v
   suterenu"). Nadpis + text, ktery jde upravovat, a komentare pod tim.
   Zadal Marco 28. 8. 2026. */
/* Starsi data poznamek prevadi vedeni pri prihlaseni:
   1) poznamky s jednim polem viditelnost dostanou seznam vidi,
   2) uplne stare poznamky z dob Stavaria (pole notes primo u zakazky,
      bez nadpisu a bez prav) se prestehuji do kolekce poznamky
      jako "jen vedeni" a u zakazky se smazou. */
async function prevedStarePoznamky() {
  const FVD = firebase.firestore.FieldValue;
  const snap = await db.collection('poznamky').get().catch(() => null);
  if (snap) for (const d of snap.docs.filter(x => !Array.isArray(x.data().vidi))) {
    await d.ref.update({ vidi: [d.data().viditelnost || 'vsichni'], viditelnost: FVD.delete() }).catch(() => {});
  }
  const ps = await db.collection('projects').get().catch(() => null);
  if (ps) for (const d of ps.docs.filter(x => (x.data().notes || []).length)) {
    for (const n of d.data().notes) {
      await db.collection('poznamky').add({ pid: d.id,
        nadpis: (n.text || '').split('\n')[0].slice(0, 48) || 'Poznámka',
        text: (n.text || '') + '\n— ' + (n.author || '?') + ', ' + fmtISO(n.date),
        komentare: [], vidi: ['vedeni'], vidiJmena: [],
        autorId: '', autor: n.author || '', createdAt: FV() }).catch(() => {});
    }
    await d.ref.update({ notes: FVD.delete() }).catch(() => {});
  }
}
/* Jednorazovy uklid rosteru (B6) — bezi pri prihlaseni vedeni, stejne
   jako prevod starych poznamek. Kolekce /roster je verejne citelna (bez
   ni by se parta na prihlasovaci obrazovce nenasla) a driv se do ni
   zapisovalo i vedeni — vcetne prihlasovaciho e-mailu a priznaku role
   'admin'. Kdokoli z internetu si tak stahl e-mail admina i s tim, na
   ktery ucet utocit. Nove uz se admin do rosteru nezapisuje; tohle
   dorovnava uz zalozene ucty.
   MAZE VYHRADNE zaznamy s role == 'admin'. Parta (worker) ani
   subdodavatele (sub) se nedotknou — ti se pres roster prihlasuji. */
async function uklidRosterAdminy() {
  const snap = await db.collection('roster').get().catch(() => null);
  if (!snap) return;
  const adminy = snap.docs.filter(d => (d.data() || {}).role === 'admin');
  if (!adminy.length) return;
  let smazano = 0;
  for (const d of adminy) await d.ref.delete().then(() => { smazano++; }).catch(() => {});
  // S.roster se pouziva jen na prihlasovaci obrazovce a ta si ho po
  // odhlaseni nacita znovu (loadRoster) — prekreslovat tady netreba.
  if (smazano) console.log('roster: odstraněno ' + smazano + ' záznamů vedení (veřejný seznam už nenese e-mail admina)');
}

/* Jednorazovy prevod citlivych poli (S2/S4/S5, audit 28. 8.) — bezi pri
   prihlaseni vedeni, po vzoru prevodu starych poznamek. Firestore vraci
   vzdy cely dokument, takze portalToken (/projects), kontakty (/users)
   a interni poznamky (/entries) cetl i externi subdodavatel. Presouva se
   do admin-only kolekci /portaly, /kontakty a /entries_interni.
   Bezpecnost prevodu:
   - stare pole se maze AZ po uspesnem zapisu na nove misto (pri chybe
     site se nic neztrati, pristi prihlaseni to dokonci),
   - novy dokument se zaklada jen kdyz jeste neexistuje — soubeh dvou
     adminu ani opakovany beh nic neprepise (idempotence),
   - po ciste dokoncenem prubehu se do config/app zapise priznak,
     aby se pri kazdem prihlaseni necetly cele kolekce znovu. */
/* Jednorazovy uklid typu subdodavatelu (29. 8.).
   Driv appka subovi tise pridavala priznak 'teren', aby prosel filtrem
   "komu jde zadat ukol nebo predat klic". Dusledek: sub se tvaril jako
   pracovnik i tam, kam nepatri — v nabidce rucniho doplneni dochazky
   a v seznamu dochazky, kde pritom zadnou dochazku nema (ma hlaseni).
   Filtry se ted ptaji na suba primo, takze ten priznak muze pryc.
   Zaroven se subovi maze hodinova sazba: hodiny nevykazuje, fakturuje praci. */
async function uklidTypySubu() {
  const snap = await db.collection('users').get().catch(() => null);
  if (!snap) return;
  let typu = 0, sazeb = 0;
  for (const d of snap.docs) {
    const t = d.data().typ || {};
    if (!t.sub || !t.teren) continue;                 // resi jen suby s prebytecnym 'teren'
    await d.ref.update({ typ: { ...t, teren: 0 } }).then(() => { typu++; }).catch(() => {});
    const sz = await db.collection('sazby').doc(d.id).get().catch(() => null);
    if (sz && sz.exists) await sz.ref.delete().then(() => { sazeb++; }).catch(() => {});
  }
  if (typu) console.log('typy subu srovnany: ' + typu + ' (zrusenych sazeb: ' + sazeb + ')');
}

async function prevedTajnosti() {
  const FVD = firebase.firestore.FieldValue;
  try {
    const cfg = await db.collection('config').doc('app').get();
    if (cfg.exists && cfg.data().tajnostiPrevedeny) return;
  } catch (e) { return; } // bez spojeni se prevod nezkousi
  let cisto = true;
  /* zapis na nove misto (jen neni-li), pak smaz stara pole; pri chybe nic nemazat */
  const presun = async (novyRef, data, staryRef, smazPole) => {
    try {
      const ex = await novyRef.get();
      if (!ex.exists) await novyRef.set(data);
      await staryRef.update(smazPole);
    } catch (e) { cisto = false; }
  };
  const uklid = async (staryRef, smazPole) => {
    try { await staryRef.update(smazPole); } catch (e) { cisto = false; }
  };
  // S2: portalToken z /projects -> /portaly/{pid}
  const ps = await db.collection('projects').get().catch(() => null);
  if (!ps) cisto = false;
  if (ps) for (const d of ps.docs.filter(x => x.data().portalToken !== undefined)) {
    const tok = d.data().portalToken;
    if (tok) await presun(db.collection('portaly').doc(d.id), { token: tok }, d.ref, { portalToken: FVD.delete() });
    else await uklid(d.ref, { portalToken: FVD.delete() });
  }
  // S4: email a telefon z /users -> /kontakty/{userDocId}
  const us = await db.collection('users').get().catch(() => null);
  if (!us) cisto = false;
  if (us) for (const d of us.docs.filter(x => x.data().email !== undefined || x.data().tel !== undefined)) {
    const v = d.data();
    const smaz = { email: FVD.delete(), tel: FVD.delete() };
    if ((v.email || '').trim() || (v.tel || '').trim())
      await presun(db.collection('kontakty').doc(d.id), { email: v.email || '', tel: v.tel || '' }, d.ref, smaz);
    else await uklid(d.ref, smaz);
  }
  // S5: interni poznamka z /entries -> /entries_interni/{entryId}
  const es = await db.collection('entries').get().catch(() => null);
  if (!es) cisto = false;
  if (es) for (const d of es.docs.filter(x => x.data().internal !== undefined)) {
    const t = (d.data().internal || '').trim();
    if (t) await presun(db.collection('entries_interni').doc(d.id), { text: t }, d.ref, { internal: FVD.delete() });
    else await uklid(d.ref, { internal: FVD.delete() });
  }
  if (cisto) await db.collection('config').doc('app').set({ tajnostiPrevedeny: true }, { merge: true }).catch(() => {});
}

/* S4b — kontakty klienta ze stavby do admin-only /kontakty.
   Vlastni priznak, protoze prevedTajnosti uz ma svuj nastaveny a znovu
   by se nespustil. Stejny postup: nejdriv zapsat na nove misto, teprve pak
   smazat stare pole; kdyz cokoli selze, priznak se nenastavi a priste se to
   dozene. Pozor: stara data uz nekomu v telefonu byt mohou — timhle se
   zavrou dvere do budoucna, minulost to nevrati. */
async function prevedKontaktyInvestoru() {
  const FVD = firebase.firestore.FieldValue;
  try {
    const cfg = await db.collection('config').doc('app').get();
    if (cfg.exists && cfg.data().kontaktyKlientuPrevedeny) return;
  } catch (e) { return; }              // bez spojeni se prevod nezkousi
  let cisto = true;
  const ps = await db.collection('projects').get().catch(() => null);
  if (!ps) return;
  for (const d of ps.docs) {
    const v = d.data();
    if (v.investorEmail === undefined && v.investorPhone === undefined) continue;
    const smaz = { investorEmail: FVD.delete(), investorPhone: FVD.delete() };
    const mail = (v.investorEmail || '').trim(), tel = (v.investorPhone || '').trim();
    try {
      if (mail || tel) {
        const ref = db.collection('kontakty').doc(kontaktKlicStavby(d.id));
        const ex = await ref.get();
        if (!ex.exists) await ref.set({ email: mail, tel });
      }
      await d.ref.update(smaz);
    } catch (e) { cisto = false; }
  }
  if (cisto) await db.collection('config').doc('app').set({ kontaktyKlientuPrevedeny: true }, { merge: true }).catch(() => {});
}

/* Jednorazovy prevod sazeb na historii. Kdo ma sazbu a nema historii,
   dostane prvni zaznam s datem „odjakziva" — sazba v /sazby je jedina, jakou
   aplikace kdy znala, a vsechny uz vytistene reporty jsou spocitane s ni.
   Dnesni datum by tuhle pravdu prepsalo: v karte uzivatele by pak stalo
   „300 Kc/h od 29. 8. 2026" u sazby, ktera platila od ledna. */
async function prevedSazbyNaHistorii() {
  try {
    const cfg = await db.collection('config').doc('app').get();
    if (cfg.exists && cfg.data().sazbyHistoriePrevedeny) return;
  } catch (e) { return; }                   /* bez spojeni se prevod nezkousi */
  const snap = await db.collection('sazby').get().catch(() => null);
  if (!snap) return;
  let cisto = true, zalozeno = 0;
  for (const d of snap.docs) {
    const v = d.data() || {};
    if (Array.isArray(v.hist) && v.hist.length) continue;   /* uz ma historii */
    if (!v.h) continue;                                     /* nema co prevadet */
    const z = { od: SAZBA_ODJAKZIVA, h: v.h, kdo: 'převod dat', kdy: isoToday() };
    if (v.c) z.c = v.c;
    /* merge: h a c se nesahaji, pridava se jen pole hist */
    try { await d.ref.set({ hist: [z] }, { merge: true }); zalozeno++; }
    catch (e) { cisto = false; }
  }
  if (zalozeno) console.log('historie sazeb zalozena: ' + zalozeno);
  if (cisto) await db.collection('config').doc('app').set({ sazbyHistoriePrevedeny: true }, { merge: true }).catch(() => {});
}

/* Jeden posluchac na kazdy klic viditelnosti; vysledky se skladaji. */
function listenPoznamky(klice) {
  const casti = {};
  const slozit = () => {
    const mapa = new Map();
    Object.values(casti).flat().forEach(z => mapa.set(z.id, z));
    S.poznamky = [...mapa.values()].sort((a, b) => (a.nadpis || '').localeCompare(b.nadpis || '', 'cs'));
    render();
  };
  klice.forEach(k => {
    S.unsub.push(db.collection('poznamky').where('vidi', 'array-contains', k).onSnapshot(snap => {
      casti[k] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      slozit();
    }, err => console.warn('poznamky/' + k, err)));
  });
}

/* Seznam lidi pro vyber "kdo poznamku uvidi" (bez vedeni — to vidi vse). */
async function nactiPzLide() {
  if (S.pzLide) return S.pzLide;
  const snap = await db.collection('users').get().catch(() => null);
  S.pzLide = !snap ? [] : snap.docs.map(d => ({ id: d.id, ...d.data() }))
    // jen parta a subdodavatele — vedeni vidi vse a investor sem nepatri
    .filter(u => ['teren', 'sub'].includes(typeKeyOfUser(u)))
    .map(u => ({ id: u.id, jmeno: fullName(u) }))
    .sort((a, b) => a.jmeno.localeCompare(b.jmeno, 'cs'));
  return S.pzLide;
}

/* Lidsky popis, komu se poznamka ukazuje. */
/* Autor je ve vidi vzdy (pzSAutorem) — do popisku se ale nepocita.
   Popisek ma rikat, komu se poznamka ukazuje NAVIC krome autora. */
function vidiBezAutora(z) {
  const v = z.vidi || (z.viditelnost ? [z.viditelnost] : ['vsichni']);
  return v.filter(x => x !== z.autorId);
}
function vidiPopis(z) {
  const v = vidiBezAutora(z);
  if (!v.length || (v.length === 1 && v[0] === 'vedeni')) return '🗂 Jen vedení';
  if (v.includes('vsichni')) return '👥 Všichni na stavbě';
  const kusy = [];
  if (v.includes('parta')) kusy.push('👷 Naši lidé');
  const lide = v.filter(x => !['vsichni', 'parta', 'vedeni'].includes(x));
  if (lide.length) kusy.push('👤 ' + (esc((z.vidiJmena || []).join(', ')) || lide.length + ' lidí'));
  return kusy.join(' + ') || '🗂 Jen vedení';
}
function vidiBarva(z) {
  const v = vidiBezAutora(z);
  if (!v.length || (v.length === 1 && v[0] === 'vedeni')) return 'b-red';
  return v.includes('vsichni') ? 'b-int' : 'b-wait';
}

/* Autor MUSI byt vzdy mezi temi, kdo poznamku uvidi. Jinak si ji sam nenacte —
   pravidla databaze mu ji zpatky nepusti a posluchac ji nedostane: obrazovka
   blikne, nic se nestane a v databazi zustane prazdna poznamka. Tykalo se to
   tri pripadu: nic nezaskrtnuto (jen vedeni), zaskrtnut jen nekdo jiny, a suba,
   ktery zaskrtne "Nasi lide" (na klic parta jeho posluchac neposloucha). */
function pzSAutorem(v, autorId) {
  /* autorId === undefined = nova poznamka, autor jsem ja.
     autorId '' = poznamka BEZ autora (prevedena ze stareho projects.notes) —
     tam se id vedouciho, ktery ji zrovna upravuje, dosadit NESMI: stitek by
     se z „Jen vedeni" prehodil na „1 lidi" a seznam vidi by bobtnal
     o id kazdeho, kdo na ni sahne. */
  const ja = autorId === undefined
    ? ((S.meAuth && S.meAuth.userDocId) || (S.me && S.me.id) || '')
    : autorId;
  return (ja && !v.includes(ja)) ? [...v, ja] : v;
}
/* Zaskrtavaci vyber viditelnosti — skupiny i konkretni lide, klidne vic naraz. */
function pzVidiHtml(z) {
  const v = (z && (z.vidi || (z.viditelnost ? [z.viditelnost] : []))) || [];
  /* Kazde policko potrebuje vlastni id — bez nej ho pamet formulare (FORMMEM)
     nepozna a pri prekresleni (a to nastava pri KAZDE zmene v databazi, staci
     ciziho pichnuti prichodu) vrati zaskrtnuti na ulozeny stav. Kdo mezitim
     zaskrtal tri lidi, ulozil by starou viditelnost a nedozvedel se to.
     data-kl drzi sber u sveho formulare — muze byt otevrena uprava jedne
     poznamky a zaroven modal nove. */
  const kl = z ? z.id : 'nova';
  const autor = (z && z.autorId) || (S.meAuth && S.meAuth.userDocId) || (S.me && S.me.id) || '';
  const chk = (val, popis) => `<label style="display:flex;gap:9px;align-items:center;font-weight:400;margin:0;cursor:pointer">
      <input type="checkbox" class="pz-vd" id="pz-vd-${kl}-${val}" data-kl="${kl}" value="${val}" ${v.includes(val) ? 'checked' : ''} style="width:auto;margin:0"> ${popis}</label>`;
  return `<label>Kdo ji uvidí <span class="muted" style="font-weight:400">— klidně víc možností naráz</span></label>
    <div style="display:flex;flex-direction:column;gap:7px;border:1px solid var(--line);border-radius:10px;padding:10px 13px;max-height:220px;overflow-y:auto">
      ${chk('vsichni', '👥 Všichni na stavbě')}
      ${chk('parta', '👷 Naši lidé (celá parta)')}
      ${(S.pzLide || []).filter(u => u.id !== autor).map(u => chk(u.id, '👤 ' + esc(u.jmeno))).join('')}
    </div>
    <div class="note">Nic nezaškrtneš → poznámku vidí jen vedení. Vedení vidí všechny poznámky vždy. Autor svoji poznámku vidí vždycky.</div>`;
}
function pzVidiSebrat(kl, autorId) {
  const v = [...document.querySelectorAll('.pz-vd[data-kl="' + (kl || 'nova') + '"]:checked')].map(x => x.value);
  return { vidi: pzSAutorem(v.length ? v : ['vedeni'], autorId),
           vidiJmena: (S.pzLide || []).filter(u => v.includes(u.id)).map(u => u.jmeno) };
}
/* Jeden radek poznamky — pouziva ho karta u stavby i samostatna sekce
   Poznamky, aby se dve mista nerozesla. `sStavbou` pripise, ke ktere
   stavbe poznamka patri (v sekci jsou pohromade poznamky ze vsech). */
function poznamkaRadek(z, sStavbou) {
  return S.poznamkaEdit === z.id ? `
      <div class="ukform" style="margin-bottom:8px">
        ${sStavbou ? `<div class="muted" style="margin-bottom:6px">🏗 ${esc((proj(z.pid) || {}).name || 'stavba smazána')}</div>` : ''}
        <label>Nadpis</label><input type="text" id="pz-n-${z.id}" value="${esc(z.nadpis || '')}">
        ${pzVidiHtml(z)}
        <label>Text</label><textarea id="pz-t-${z.id}" style="min-height:70px">${esc(z.text || '')}</textarea>
        <div class="aprv"><button class="btn amber sm" onclick="ulozPoznamku('${z.id}')">Uložit</button>
          <button class="btn ghost sm" onclick="zapomenPz('${z.id}');S.poznamkaEdit=null;render()">Zrušit</button>
          <span class="lnk" style="margin-left:auto" onclick="smazPoznamku('${z.id}')">✕ smazat</span></div>
      </div>` : `
      <div style="border:1px solid var(--line);border-radius:10px;padding:11px 13px;margin-bottom:8px">
        ${sStavbou ? `<div class="muted" style="font-size:12.5px;margin-bottom:4px">🏗 ${esc((proj(z.pid) || {}).name || 'stavba smazána')}</div>` : ''}
        <div style="display:flex;gap:8px;align-items:baseline;flex-wrap:wrap"><b style="flex:1;min-width:120px">${esc(z.nadpis || '')}</b>
          <span class="badge ${vidiBarva(z)}">${vidiPopis(z)}</span>
          ${(S.meAuth && (S.meAuth.role === 'admin' || z.autorId === S.meAuth.userDocId)) ? `<span class="lnk" style="font-size:12px" onclick="otevriPoznamku('${z.id}')">upravit</span>` : ''}</div>
        <div class="muted" style="white-space:pre-line;font-size:14px;margin-top:3px">${esc(z.text || '')}</div>
        ${(z.komentare || []).length ? `<div style="margin-top:8px;display:flex;flex-direction:column;gap:5px">
          ${z.komentare.map(k => `<div style="background:#f4f6f9;border-radius:8px;padding:6px 10px;font-size:13px">
            <b>${esc(k.autor || '')}</b> <span class="muted">${fmtISO(k.date)} ${k.time || ''}</span><br>
            <span style="white-space:pre-line">${esc(k.text || '')}</span></div>`).join('')}</div>` : ''}
        <div style="display:flex;gap:7px;margin-top:8px">
          <input type="text" id="pk-${z.id}" placeholder="Komentář…" style="flex:1;min-width:0"
                 onkeydown="if(event.key==='Enter')komentujPoznamku('${z.id}')">
          <button class="btn dark sm" style="flex:none" onclick="komentujPoznamku('${z.id}')">Přidat</button>
        </div>
      </div>`;
}
/* ---- Poznamky — vlastni sekce ----
   Poznamky doted zily jen jako karta v detailu stavby, takze kdo hledal
   „kde se zavira voda" a nevedel u ktere zakazky, musel proklikat vsechny.
   Tady jsou pohromade, s filtrem podle stavby a hledanim v textu. */
function pgPoznamky() {
  const fp = S.poznamkyProjekt || '';
  const hl = (S.poznamkyHledat || '').trim().toLowerCase();
  let rows = S.poznamky.slice();
  if (fp) rows = rows.filter(z => z.pid === fp);
  if (hl) rows = rows.filter(z => ((z.nadpis || '') + ' ' + (z.text || '')).toLowerCase().indexOf(hl) >= 0);
  /* Radi se po stavbach, uvnitr podle nadpisu — posluchac uz je serazeny
     podle nadpisu, takze staci stabilne preskladat podle jmena stavby. */
  rows.sort((a, b) => ((proj(a.pid) || {}).name || '').localeCompare((proj(b.pid) || {}).name || '', 'cs'));
  const stavbySPoznamkou = [...new Set(S.poznamky.map(z => z.pid))];
  return `
  <div class="strip"><h1>Poznámky</h1><span class="sp"></span>
    <button class="btn amber" onclick="novaPoznamka()">➕ NOVÁ POZNÁMKA</button></div>
  <main>
    <div class="card">
      <div class="frow">
        <div><label>Stavba</label><select onchange="S.poznamkyProjekt=this.value;render()">
          <option value="">Všechny stavby (${S.poznamky.length})</option>
          ${S.projects.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'cs'))
            .filter(x => stavbySPoznamkou.indexOf(x.id) >= 0)
            .map(x => `<option value="${x.id}" ${fp === x.id ? 'selected' : ''}>${esc(x.name)} (${S.poznamky.filter(z => z.pid === x.id).length})</option>`).join('')}
        </select></div>
        <div><label>Hledat v textu</label><input type="text" id="pz-hledat" value="${esc(S.poznamkyHledat || '')}"
          placeholder="kód od brány, voda, správce…" oninput="S.poznamkyHledat=this.value;render()"></div>
      </div>
      ${(fp || hl) ? `<div class="aprv"><button class="btn ghost sm" onclick="S.poznamkyProjekt='';S.poznamkyHledat='';zapomen('pz-hledat');render()">✕ Zrušit filtr</button>
        <span class="muted" style="align-self:center">zobrazeno ${rows.length} z ${S.poznamky.length} poznámek</span></div>` : ''}
    </div>
    <div class="card">
      ${rows.map(z => poznamkaRadek(z, true)).join('') || `<div class="empty">${
        S.poznamky.length
          ? 'Tomuhle filtru neodpovídá žádná poznámka.'
          : 'Zatím žádné poznámky. Patří sem věci, které u zakázky zůstávají — kódy od brány, kde se zavírá voda, kontakt na správce. Parta i subdodavatelé je uvidí podle toho, komu je určíš.'}</div>`}
    </div>
    <div class="note">Poznámka zůstává u zakázky, i když se lidi na stavbě prostřídají. U každé se dá nastavit, kdo ji uvidí — celá parta, jen konkrétní lidi, nebo jen vedení. Upravit a smazat ji může vedení a ten, kdo ji napsal; ostatní ji můžou komentovat.</div>
  </main>`;
}
function kartaPoznamky(p) {
  if (!p) return '';
  const mp = S.poznamky.filter(z => z.pid === p.id);
  return `<div class="card">
    <h3>📝 Poznámky ke stavbě <span class="muted" style="font-weight:400">— ${esc(p.name || '')}</span></h3>
    ${mp.map(z => poznamkaRadek(z, false)).join('') || '<div class="empty">Zatím žádné poznámky. Patří sem věci, které u zakázky zůstávají — kódy od brány, kde se zavírá voda, kontakt na správce.</div>'}
    <div class="aprv"><button class="btn dark sm" onclick="novaPoznamka('${p.id}')">➕ Nová poznámka</button></div>
  </div>`;
}
async function otevriPoznamku(id) {
  await nactiPzLide();
  S.poznamkaEdit = id; render();
}
/* pid je nepovinne: z karty u stavby prijde, ze sekce Poznamky ne —
   tam se stavba vybira rovnou v okenku. */
async function novaPoznamka(pid) {
  await nactiPzLide();
  /* Kdyz stavbu neznáme, nabidnou se VSECHNY — poznamka patri k zakazce
     bez ohledu na to, jestli ji parta zrovna vidi („kod od brany" plati
     i u stavby, ktera stoji). Vypnute se jen oznaci. */
  const vyber = !pid;
  const stavby = S.projects.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', 'cs'));
  const v = await new Promise(hotovo => {
    window._pzHotovo = x => { window._pzHotovo = null; closeModal(); hotovo(x); };
    modal(`<h3>📝 Nová poznámka${vyber ? '' : ' — ' + esc((proj(pid) || {}).name || '')}</h3>
      ${vyber ? `<label>Stavba *</label>
      <select id="pz-stavba">
        <option value="">— vyber stavbu —</option>
        ${stavby.map(x => `<option value="${x.id}" ${x.id === S.poznamkyProjekt ? 'selected' : ''}>${esc(x.name)}${x.active === false ? ' · parta ji nevidí' : ''}</option>`).join('')}
      </select>` : ''}
      <label>Nadpis *</label>
      <input type="text" id="pz-nadpis" placeholder="">
      ${pzVidiHtml(null)}
      <div class="aprv">
        <button class="btn amber" onclick="window._pzHotovo({n:document.querySelector('#pz-nadpis').value,p:(document.querySelector('#pz-stavba')||{}).value,v:pzVidiSebrat('nova')})">Vytvořit</button>
        <button class="btn ghost" onclick="window._pzHotovo(null)">Zrušit</button>
      </div>`);
    setTimeout(() => { const el = document.querySelector(vyber ? '#pz-stavba' : '#pz-nadpis'); if (el) el.focus(); }, 60);
  });
  if (!v || !v.n || !v.n.trim()) return;
  const cilPid = pid || v.p || '';
  if (!cilPid) { toast('Vyber stavbu, ke které poznámka patří'); return; }
  const r = await db.collection('poznamky').add({ pid: cilPid, nadpis: v.n.trim(), text: '', komentare: [],
    vidi: v.v.vidi, vidiJmena: v.v.vidiJmena,
    autorId: (S.meAuth && S.meAuth.userDocId) || (S.me && S.me.id) || '',
    autor: fullName(S.me || {}), createdAt: FV() })
    .catch(e => { toast('Nepřidalo se — ' + dbErrText(e)); return null; });
  if (r) { S.poznamkaEdit = r.id; render(); }
}
/* Po ulozeni i po zruseni musi pamet formulare (FORMMEM) pustit — jinak by
   se pri dalsim otevreni vratil stary text i stara zaskrtnuti. */
function pzPolicka(id) {
  return ['pz-n-' + id, 'pz-t-' + id,
    ...[...document.querySelectorAll('.pz-vd[data-kl="' + id + '"]')].map(x => x.id)];
}
function zapomenPz(id) { zapomen(...pzPolicka(id)); }
async function ulozPoznamku(id) {
  const n = ($('#pz-n-' + id).value || '').trim();
  const t = $('#pz-t-' + id).value.trim();
  if (!n) { toast('Nadpis nesmí být prázdný'); return; }
  /* autora bere z ulozeneho zaznamu — vedeni upravuje i cizi poznamky
     a nesmi z nich autora vystrnadit */
  const v = pzVidiSebrat(id, ((S.poznamky.find(z => z.id === id) || {}).autorId) || '');
  /* POZOR: driv tu byl "return" uvnitr .catch — ten ukoncil jen tu vnitrni
     funkci, ne ulozPoznamku. Chybovou hlasku proto hned prekrylo "Uloženo ✓"
     a formular se zavrel, i kdyz se nic neulozilo. */
  try {
    await db.collection('poznamky').doc(id).update({ nadpis: n, text: t,
      vidi: v.vidi, vidiJmena: v.vidiJmena, viditelnost: firebase.firestore.FieldValue.delete() });
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); return; }
  /* Zapomenout se musi az PO prekresleni. zapomen() vrati policka na
     defaultValue — tedy na stav PRED upravou — a schovatFormulare() na
     zacatku render() si je v tu chvili jeste stihne nacist zpatky do pameti
     formulare, protoze formular je porad na obrazovce. Pri pristim otevreni
     poznamky by se pak nadpis, text i zaskrtnuti tise vratily na stare
     hodnoty a clovek by si vlastni zmenu prepsal zpatky. */
  const policka = pzPolicka(id);
  S.poznamkaEdit = null; toast('Uloženo ✓'); render();
  zapomen(...policka);
}
async function smazPoznamku(id) {
  if (!await potvrd('Smazat poznámku i s komentáři?')) return;
  await db.collection('poznamky').doc(id).delete()
    .then(() => { S.poznamkaEdit = null; toast('Smazáno ✓'); })
    .catch(e => toast('Nesmazalo se — ' + dbErrText(e)));
}
async function komentujPoznamku(id) {
  const inp = $('#pk-' + id); const text = inp.value.trim();
  if (!text) return;
  await db.collection('poznamky').doc(id).update({
    komentare: firebase.firestore.FieldValue.arrayUnion({
      autor: fullName(S.me || {}), text, date: isoToday(), time: nowTime() })
  }).then(() => { inp.value = ''; }).catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}

/* ============ EVIDENCE KLICU ============
   Ke kazde zakazce par klicu (pocet volitelny). Predava je vedeni nebo
   ten, kdo klic prave drzi. Prijemce prevzeti potvrzuje, ale predani
   plati hned — potvrzeni je stvrzenka, ne podminka (Marco 27. 8. 2026).
   Cela historie predani zustava u klice. */
function kartaKlice() {
  const moje = S.klice.filter(k => S.me && k.drzitelId === S.me.id);
  if (!moje.length) return '';
  return `<div class="card">
    <h3>🔑 Klíče u mě (${moje.length})</h3>
    ${moje.map(k => { const pr = proj(k.pid) || {}; return `
    <div class="urow" style="align-items:flex-start"><span style="font-size:17px">🔑</span>
      <div><b>${esc(k.nazev)}</b> · ${esc(pr.name || '')}<br>
        ${k.potvrzeno ? `<span class="muted">převzetí potvrzeno</span>`
          : `<span class="badge b-wait">čeká na tvoje potvrzení</span> <span class="lnk" onclick="potvrditKlic('${k.id}')">✓ Mám ho</span>`}
      </div>
      <button class="btn ghost sm" style="margin-left:auto;flex:none" onclick="predatKlicDialog('${k.id}')">Předat</button>
    </div>`; }).join('')}
    <div class="note">Když klíč někomu dáš, zapiš to hned tlačítkem Předat — ať se ví, kde klíče jsou.${S.meAuth && S.meAuth.role === 'admin' ? ' Karta zmizí, až klíč předáš dál nebo vrátíš do kanceláře.' : ''}</div>
  </div>`;
}

function sekceKliceProjektu(p) {
  const ks = S.klice.filter(k => k.pid === p.id);
  return `<div class="card">
    <h3>🔑 Klíče zakázky (${ks.length})</h3>
    ${ks.map(k => `<div class="urow" style="align-items:flex-start"><span>🔑</span>
      <div><b>${esc(k.nazev)}</b><br>
        <span class="muted">drží: <b>${esc(k.drzitelJmeno || '— kancelář')}</b>${k.drzitelJmeno ? (k.potvrzeno ? ' · potvrzeno' : ' · <span style="color:var(--wait)">nepotvrzeno</span>') : ''}</span>
        ${S.me && k.drzitelId === S.me.id && !k.potvrzeno ? `<br><span class="lnk" onclick="potvrditKlic('${k.id}')">✓ Mám ho — potvrdit převzetí</span>` : ''}</div>
      <span style="margin-left:auto;white-space:nowrap">
        <button class="btn ghost sm" onclick="predatKlicDialog('${k.id}')">Předat</button>
        <span class="lnk" style="font-size:12px;margin-left:8px" onclick="historieKlice('${k.id}')">historie</span>
        <span class="lnk" style="font-size:12px;margin-left:8px" onclick="smazatKlic('${k.id}')">✕</span>
      </span></div>`).join('') || '<div class="muted">Zatím žádné klíče.</div>'}
    <div class="aprv"><button class="btn dark sm" onclick="pridatKlic('${p.id}')">➕ Přidat klíč</button></div>
  </div>`;
}

/* Kdyz most slozku sam nenajde (starsi verze / slozka vznikla driv nez
   se vyplnilo ID zakazky), da se napojit odkazem z Drive — jednou a dost. */
async function napojPodklady(pid) {
  const p = proj(pid); if (!p) return;
  const vstup = await zeptejSe('Napojit složku Podklady', 'Otevři na Drive složku 09_Denik_staveb/Podklady té zakázky a zkopíruj sem odkaz z adresního řádku prohlížeče.', '');
  if (!vstup) return;
  const m = String(vstup).match(/[-\w]{25,}/);
  if (!m) { toast('V odkazu nevidím ID složky'); return; }
  await db.collection('projects').doc(pid).update({ podkladyFolderId: m[0] })
    .then(() => { toast('Složka napojena ✓'); S.podkladyStav = null; S.podkladyCesta = []; render(); })
    .catch(e => toast('Neuložilo se — ' + dbErrText(e)));
}

async function pridatKlic(pid) {
  const n = S.klice.filter(k => k.pid === pid).length + 1;
  const nazev = await zeptejSe('Přidat klíč', 'Jak se klíč jmenuje.', 'Klíč č. ' + n);
  if (!nazev) return;
  await db.collection('klice').add({ pid, nazev: nazev.trim(), drzitelId: '', drzitelJmeno: '', potvrzeno: true, historie: [], createdAt: FV() })
    .then(() => toast('Klíč přidán ✓')).catch(e => toast('Nepřidalo se — ' + dbErrText(e)));
}
async function smazatKlic(id) {
  const k = S.klice.find(x => x.id === id); if (!k) return;
  if (!await potvrd('Smazat „' + k.nazev + '" včetně historie předání?')) return;
  await db.collection('klice').doc(id).delete().catch(e => toast('Nesmazalo se — ' + dbErrText(e)));
}
function predatKlicDialog(id) {
  const k = S.klice.find(x => x.id === id); if (!k) return;
  modal(`<h3>🔑 Předat ${esc(k.nazev)}</h3>
    <label>Komu</label>
    <select id="pk-komu">
      <option value="">— vyber —</option>
      ${k.drzitelId ? `<option value="__kancelar__">🏢 — vrátit do kanceláře —</option>` : ''}
      ${lideProUkoly().filter(u => u.id !== k.drzitelId).map(u => `<option value="${u.id}">${esc(fullName(u))}</option>`).join('')}
    </select>
    <div class="aprv"><button class="btn amber" onclick="predatKlic('${id}')">Předat</button>
      <button class="btn ghost" onclick="closeModal()">Zrušit</button></div>
    <div class="note">Předání platí hned. ${esc(k.nazev)} se objeví příjemci v aplikaci a ten potvrdí převzetí.
      Když klíč nesete zpátky do kanceláře, vyberte „vrátit do kanceláře" — pak ho nedrží nikdo.</div>`);
}
async function predatKlic(id) {
  const k = S.klice.find(x => x.id === id); if (!k) return;
  const komuId = $('#pk-komu').value; if (!komuId) { toast('Vyber, komu klíč předáváš'); return; }
  /* Vraceni do kancelare: klic pak nedrzi nikdo, takze neni kdo by prevzeti
     potvrzoval — proto potvrzeno rovnou. Do historie se to zapsat MUSI,
     jinak by klic navzdy koncil u posledniho cloveka. Bez teto cesty nesla
     smazat stavba (delProject na drzene klice ceka a radil neco, co v
     aplikaci neexistovalo). */
  if (komuId === '__kancelar__') {
    const zpet = { odId: k.drzitelId || '', odJmeno: k.drzitelJmeno || 'kancelář', komuId: '', komuJmeno: 'kancelář',
                   date: isoToday(), time: nowTime(), potvrzeno: true };
    try {
      await db.collection('klice').doc(id).update({
        drzitelId: '', drzitelJmeno: '', potvrzeno: true,
        historie: firebase.firestore.FieldValue.arrayUnion(zpet)
      });
      closeModal(); toast('Klíč je zpátky v kanceláři ✓');
    } catch (e) { toast('Nejde vrátit: ' + dbErrText(e)); }
    return;
  }
  const ku = userById(komuId); if (!ku) return;
  const zapis = { odId: k.drzitelId || '', odJmeno: k.drzitelJmeno || 'kancelář', komuId, komuJmeno: fullName(ku),
                  date: isoToday(), time: nowTime(), potvrzeno: false };
  try {
    await db.collection('klice').doc(id).update({
      drzitelId: komuId, drzitelJmeno: fullName(ku), potvrzeno: false,
      historie: firebase.firestore.FieldValue.arrayUnion(zapis)
    });
    closeModal(); toast('Předáno — ' + fullName(ku) + ' potvrdí převzetí ✓');
  } catch (e) { toast('Nejde předat: ' + dbErrText(e)); }
}
async function potvrditKlic(id) {
  const k = S.klice.find(x => x.id === id); if (!k) return;
  const h = [...(k.historie || [])];
  if (h.length) h[h.length - 1] = { ...h[h.length - 1], potvrzeno: true, potvrzenoDate: isoToday(), potvrzenoTime: nowTime() };
  try { await db.collection('klice').doc(id).update({ potvrzeno: true, historie: h }); toast('Převzetí potvrzeno ✓'); }
  catch (e) { toast('Nejde potvrdit: ' + dbErrText(e)); }
}
function historieKlice(id) {
  const k = S.klice.find(x => x.id === id); if (!k) return;
  const h = [...(k.historie || [])].reverse();
  modal(`<h3>🔑 ${esc(k.nazev)} — historie předání</h3>
    ${h.map(z => `<div class="urow" style="align-items:flex-start"><span>${z.potvrzeno ? '✅' : '⏳'}</span>
      <div><b>${esc(z.odJmeno)}</b> → <b>${esc(z.komuJmeno)}</b><br>
        <span class="muted">${fmtISO(z.date)} ${z.time}${z.potvrzeno ? ` · potvrzeno ${z.potvrzenoDate ? fmtISO(z.potvrzenoDate) + ' ' + (z.potvrzenoTime || '') : ''}` : ' · zatím nepotvrzeno'}</span></div></div>`).join('')
      || '<div class="muted">Zatím žádné předání.</div>'}
    <div class="aprv"><button class="btn dark" onclick="closeModal()">Zavřít</button></div>`);
}

/* Karta ukolu je spolecna pro pracovnika i subdodavatele — jeden kod,
   jedno chovani, jedna udrzba. */
function kartaUkoly(p) {
  const myTasks = S.tasks.filter(t => jeOtevreny(t) && jeMuj(t));
  const ut = S.ukolTab || 'moje';
  /* Odskrtnute partou cekaji na potvrzeni vedeni („ke kontrole") a zustavaji
     videt, dokud je vedeni nepotvrdi — tuknutim jde omyl vzit zpet.
     Potvrzene (hotovo) zustanou videt jen do konce dne. */
  const hotoveDnes = S.tasks.filter(t => jeMuj(t) && (t.stav === 'kontrola' || (t.stav === 'hotovo' && t.hotovoDne === isoToday())));
  /* Co jsem zadal nekomu jinemu — vlastni ukoly uz jsou o kus vys. */
  const zadaneMnou = S.tasks.filter(t => t.stav !== 'hotovo' && t.stav !== 'sablona'
    && S.me && t.zadalId === S.me.id && !jeOdpovedny(t, S.me.id));
  return `    <div class="card">
      <div class="ukhead">
        <h3 style="margin:0;flex:1">📌 Úkoly</h3>
        <button class="btn ${S.wtaskOpen ? 'ghost' : 'dark'} sm" onclick="S.wtaskOpen=!S.wtaskOpen;if(!S.wtaskOpen)S.taskFoto=[];render()">${S.wtaskOpen ? '✕ Zavřít' : '＋ Zadat'}</button>
      </div>
      ${S.wtaskOpen ? `
      <div class="ukform">
        <label>Nadpis *</label>
        <input type="text" id="wtk-t" placeholder="Dovézt lepidlo na obklady" value="${esc((S.ukolPredloha || {}).title || '')}">
        <label>Popis <span class="muted" style="text-transform:none;font-weight:400">— podrobnosti, nepovinné</span></label>
        <textarea id="wtk-popis" placeholder="Jaké lepidlo, kolik, kam přesně…" style="min-height:54px">${esc((S.ukolPredloha || {}).popis || '')}</textarea>
        <div class="frow">
          <div><label>Komu</label>
            <select id="wtk-r">
              <option value="">— vyber, komu —</option>
              ${S.me ? `<option value="${S.me.id}">🙋 Já sám (${esc(fullName(S.me))})</option>` : ''}
              ${lideProUkoly().filter(u => !S.me || u.id !== S.me.id).map(u => `<option value="${u.id}">${esc(fullName(u))}</option>`).join('')}
            </select>${dalsiOsobyHtml('wtk', lideProUkoly(), [])}</div>
          <div><label>Termín</label><input type="date" id="wtk-d" value="${shiftISO(isoToday(), 3)}">
            <label style="margin-top:6px">Čas <span class="muted" style="text-transform:none;font-weight:400">— nepovinné</span></label><input type="time" id="wtk-cas"></div>
        </div>
        <label>Stavba</label>
        <select id="wtk-p">${S.projects.filter(x => x.active !== false).map(x => `<option value="${x.id}" ${((S.ukolPredloha && S.ukolPredloha.pid) || (p && p.id)) === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        <label>Fotka k úkolu <span class="muted" style="text-transform:none;font-weight:400">— vyfoť nebo přilož · po vyřízení úkolu se fotky smažou</span></label>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><label class="btn dark sm" style="display:inline-flex;align-items:center;gap:7px;cursor:pointer">📸 Vyfotit<input type="file" accept="image/*" capture="environment" hidden onchange="ukolFotoPridat(this.files)"></label><label class="btn dark sm" style="display:inline-flex;align-items:center;gap:7px;cursor:pointer">🖼 Z galerie<input type="file" accept="image/*" multiple hidden onchange="ukolFotoPridat(this.files)"></label></div>
        ${(S.taskFoto || []).length ? `<div class="photos">${S.taskFoto.map((f, i) => `<div class="ph"><img src="${f.thumb}"><span class="del" onclick="S.taskFoto.splice(${i},1);render()">✕</span></div>`).join('')}</div>` : ''}
        ${ukolSouboryHtml(null, '#wtk-p')}
        <div class="aprv"><button class="btn amber" onclick="workerAddTask()">➕ Zadat úkol</button></div>
      </div>` : ''}
      <div class="uktabs">
        <div class="t ${ut === 'moje' ? 'active' : ''}" onclick="S.ukolTab='moje';render()">Moje${myTasks.length ? ' · ' + myTasks.length : ''}</div>
        <div class="t ${ut === 'zadal' ? 'active' : ''}" onclick="S.ukolTab='zadal';render()">Zadal jsem${zadaneMnou.length ? ' · ' + zadaneMnou.length : ''}</div>
      </div>
      ${ut === 'moje' ? `<div class="uk">
        ${myTasks.map(t => `<div class="ukol ${ukolNaleh(t)}">
          <span class="bx" onclick="taskDone('${t.id}')" title="Označit jako hotové"></span>
          <div style="cursor:pointer" onclick="S.ukolDetail=S.ukolDetail==='${t.id}'?null:'${t.id}';render()"><div class="tt">${esc(t.title)}${pocetOdpovedi(t) ? ` <span class="muted" style="font-weight:400">💬${pocetOdpovedi(t)}</span>` : ''}</div>
            ${S.ukolDetail === t.id ? ukolDetailHtml(t) : (t.popis ? `<div class="muted" style="font-size:13px;margin-top:2px">${esc(t.popis.split('\n')[0].slice(0, 90))}${(t.popis.length > 90 || t.popis.includes('\n')) ? '…' : ''}</div>` : '')}
            <div class="mt">${terminChip(t)}<span>🏗 ${esc((proj(t.pid) || {}).name || '')}</span>${t.zadal ? `<span>👤 zadal ${esc(t.zadal)}</span>` : ''}${t.resp && (!S.me || t.respId !== S.me.id) ? `<span>➜ ${esc(t.resp)}</span>` : ''}${S.me && t.zadalId === S.me.id ? `<span class="lnk" style="margin-left:auto" onclick="event.stopPropagation();ukolUpravit('${t.id}')">✏️ upravit</span><span class="lnk" onclick="event.stopPropagation();smazatMujUkol('${t.id}')">✕ zrušit</span>` : ''}</div>
            ${fotkyUkolu(t)}
          </div></div>`).join('')}
        ${hotoveDnes.map(t => `<div class="ukol hot">
          <span class="bx on" style="${t.stav === 'kontrola' ? 'background:var(--wait);border-color:var(--wait)' : ''}" onclick="taskDone('${t.id}')" title="Vrátit mezi nehotové">✓</span>
          <div style="cursor:pointer" onclick="S.ukolDetail=S.ukolDetail==='${t.id}'?null:'${t.id}';render()"><div class="tt">${esc(t.title)}${pocetOdpovedi(t) ? ` <span class="muted" style="font-weight:400">💬${pocetOdpovedi(t)}</span>` : ''}</div><div class="mt"><span>${t.stav === 'kontrola' ? '🔍 Hotovo — čeká na potvrzení vedení · ťuknutím vrátíš' : 'Potvrzeno jako hotové ✓'}</span></div></div></div>`).join('')}
        ${(!myTasks.length && !hotoveDnes.length) ? '<div class="empty">Žádné úkoly. Můžeš dělat svoje. 👍</div>' : ''}
      </div>` : `<div class="uk">
        ${zadaneMnou.map(t => `<div class="ukol ${ukolNaleh(t)}">
          <span class="uav">${ini(userById(t.respId) || { jmeno: t.resp || '?', prijmeni: '' })}</span>
          <div style="cursor:pointer" onclick="S.ukolDetail=S.ukolDetail==='${t.id}'?null:'${t.id}';render()"><div class="tt">${esc(t.title)}${pocetOdpovedi(t) ? ` <span class="muted" style="font-weight:400">💬${pocetOdpovedi(t)}</span>` : ''}</div>
            ${S.ukolDetail === t.id ? ukolDetailHtml(t) : (t.popis ? `<div class="muted" style="font-size:13px;margin-top:2px">${esc(t.popis.split('\n')[0].slice(0, 90))}${(t.popis.length > 90 || t.popis.includes('\n')) ? '…' : ''}</div>` : '')}
            <div class="mt">${terminChip(t)}<span class="badge ${STAVCOLOR[t.stav] || 'b-int'}">${STAVY[t.stav] || t.stav}</span><span>➜ ${esc(t.resp || 'nikomu')}</span>
              <span class="lnk" style="margin-left:auto" onclick="event.stopPropagation();ukolUpravit('${t.id}')">✏️ upravit</span>
              <span class="lnk" onclick="event.stopPropagation();smazatMujUkol('${t.id}')">✕ zrušit</span></div>
            ${fotkyUkolu(t)}
          </div></div>`).join('')}
        ${!zadaneMnou.length ? '<div class="empty">Zatím jsi nikomu nic nezadal.</div>' : ''}
      </div>`}
    </div>`;
}

/* ============ VCHOD SUBDODAVATELE ============
   Sub NEPICHA hodiny — fakturuje praci podle smlouvy. Hlasi ale navstevu
   stavby s prichodem a odchodem, aby vedeni videlo, jak dlouho tam byl:
   - PRICHOD: stavba + kolik jich je + co tam budou delat
   - ODCHOD: vyzva k sepsani zaznamu a nahrani fotek toho, co udelali;
     zaznam jde do deniku ke schvaleni jako kazdy jiny zapis.
   Zadal Marco 27. 8. 2026 (upresneno tehoz dne vecer). */
function viewSub() {
  const otevrena = S.hlaseni.find(h => h.date === isoToday() && !h.odchod);
  const hotoveDnesNav = S.hlaseni.filter(h => h.date === isoToday() && h.odchod);
  if (!S.subProject && S.projects.length) {
    const list = S.projects.filter(x => x.active !== false);
    S.subProject = list.length ? list[0].id : S.projects[0].id;
  }
  const p = proj(otevrena ? otevrena.pid : S.subProject);
  const tab = mobTabProRoli('sub');
  const pv = prohlizenaStavba(p);
  return topbar() + `<div class="shell"><div class="content">
  <div class="strip"><h1>Můj den na stavbě</h1><span class="sp"></span><span class="muted">${fmtISOFull(isoToday())}</span></div>
  <main class="mobilewrap stabs-main">
    ${tab === 'dnes' ? `
    ${typeof navodHtml === "function" ? navodHtml('sub') : ""}
    <div class="card">
      <h3>🧰 ${otevrena ? 'Jsem na stavbě' : 'Příchod na stavbu'}</h3>
      ${otevrena ? `
        <div class="urow" style="align-items:flex-start"><span style="font-size:19px">🏗</span>
          <div><b>${esc((proj(otevrena.pid) || {}).name || '')}</b><br>
            <span class="muted">od ${otevrena.prichod || otevrena.time || ''} · ${otevrena.pocet} ${otevrena.pocet === 1 ? 'člověk' : otevrena.pocet <= 4 ? 'lidi' : 'lidí'} · ${esc(otevrena.cinnost || '')}</span><br>
            <b style="color:var(--ok)">Na stavbě ${dobaText(otevrena.prichod || otevrena.time)}</b></div></div>
        ${etapaTedHtml(proj(otevrena.pid))}
        ${S.subOdchodOpen ? `
        <div class="ukform" style="margin-top:10px">
          <label>Co jste dnes udělali? *</label>
          <textarea id="so-z" placeholder="Rozvody vody v koupelně hotové, zbývá napojit pračku…">${esc(S.subZaznam || '')}</textarea>
          <label>Fotky toho, co jste udělali</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><label class="btn dark sm" style="display:inline-flex;align-items:center;gap:7px;cursor:pointer">📸 Vyfotit<input type="file" accept="image/*" capture="environment" hidden onchange="S.subZaznam=document.querySelector('#so-z').value;processPhotos(this.files)"></label><label class="btn dark sm" style="display:inline-flex;align-items:center;gap:7px;cursor:pointer">🖼 Z galerie<input type="file" accept="image/*" multiple hidden onchange="S.subZaznam=document.querySelector('#so-z').value;processPhotos(this.files)"></label></div>
          <div class="photos">${S.draftPhotos.map((ph, i) => `<div class="ph"><img src="${ph.thumb}"><span class="del" onclick="S.draftPhotos.splice(${i},1);render()">✕</span></div>`).join('')}</div>
          ${fsNabidkaHtml(otevrena.pid, isoToday(), S.draftPhotos.length)}
          <div class="aprv">
            <button class="btn amber velke" onclick="subOdchod()">🏁 ODESLAT A ZAPSAT ODCHOD</button>
            <button class="btn ghost" onclick="zrusitRozepsanyZapis()">Zpět</button>
          </div>
          <div class="note">Záznam s fotkami jde vedení ke schválení — jako zápis do deníku.</div>
        </div>` : `
        <div class="aprv" style="margin-top:10px"><button class="btn dark velke" onclick="S.subOdchodOpen=true;render()">🏁 ZAPSAT ODCHOD</button></div>
        <div class="note">Při odchodu tě to vyzve sepsat, co jste udělali, a přidat fotky.</div>`}
      ` : `
        <label>Stavba * <span class="muted" style="text-transform:none;font-weight:400">· vpravo kolik vás tu je (i s tebou)</span></label>
        <div style="display:flex;gap:8px;align-items:stretch">
          <select id="sh-p" style="flex:1;min-width:0" onchange="S.subProject=this.value;render()">
            <option value="">— vyber stavbu —</option>
            ${S.projects.filter(x => x.active !== false).map(x => `<option value="${x.id}" ${S.subProject === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
          </select>
          <input type="number" id="sh-n" min="1" max="30" value="${S.subPocet || 1}" title="Kolik vás tu je (i s tebou)" style="width:74px;flex:none;text-align:center">
        </div>
        <label>Co tu dnes budete dělat? *</label>
        <input type="text" id="sh-c" placeholder="Rozvody vody v koupelně, 2. patro" onkeydown="if(event.key==='Enter')subPrichod()">
        <div class="aprv"><button class="btn amber velke" onclick="subPrichod()">✅ ZAPSAT PŘÍCHOD</button></div>
        <div class="note">Hlášení vidí vedení — je to záznam pro kontrolu.</div>`}
      ${hotoveDnesNav.length ? `<div style="margin-top:10px">
        ${hotoveDnesNav.map(h => `<div class="urow"><span>✅</span><div><b>${esc((proj(h.pid) || {}).name || '')}</b><br>
          <span class="muted">${h.prichod || h.time || ''}–${h.odchod} (${dobaText(h.prichod || h.time, h.odchod)}) · ${h.pocet} lidí · ${esc(h.cinnost || '')}</span></div>
          <span class="lnk" style="margin-left:auto" onclick="subSmazatHlaseni('${h.id}')">✕</span></div>`).join('')}
      </div>` : ''}
    </div>
    ${kartaUpozorneni()}
    ` : ''}
    ${tab === 'ukoly' ? kartaUkoly(p) : ''}
    ${tab === 'stavba' ? `
      ${vyberStavbyProhlizeni(pv, p && p.id)}
      ${kartaHarmonogram(pv, 'sub')}
      ${kartaZavoz(pv)}
      ${kartaPodklady(pv)}
      ${kartaPoznamky(pv)}
      ${kartaKlice()}
    ` : ''}
    ${tab === 'denik' ? `${vyberStavbyProhlizeni(pv, p && p.id)}${kartaDenikStavby(pv)}` : ''}
  </main>${mobTaby('sub')}</div></div>`;
}

/* Doba mezi dvema casy "HH:MM" jako lidsky text. Bez odchodu se meri do ted. */
function dobaText(od, do_) {
  if (!od) return '';
  const [oh, om] = od.split(':').map(Number);
  let kh, km;
  if (do_) { [kh, km] = do_.split(':').map(Number); }
  else { const d = new Date(); kh = d.getHours(); km = d.getMinutes(); }
  let min = (kh * 60 + km) - (oh * 60 + om);
  if (min < 0) min += 24 * 60;                       // smena pres pulnoc — konec je "driv" jen v ramci HH:MM
  return Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0') + ' min';
}

async function subPrichod() {
  const pid = $('#sh-p').value, n = Math.max(1, parseInt($('#sh-n').value) || 1), c = $('#sh-c').value.trim();
  if (!pid) { toast('Vyber stavbu'); return; }
  if (!c) { toast('Napiš, co tu dnes budete dělat'); return; }
  S.subProject = pid; S.subPocet = n;
  try {
    await db.collection('hlaseni').add({
      userDocId: S.me ? S.me.id : '', userName: fullName(S.me || {}), authUid: S.authUser.uid,
      pid, date: isoToday(), prichod: nowTime(), odchod: null, pocet: n, cinnost: c, createdAt: FV()
    });
    zapomen('sh-c');
    toast('Příchod zapsán ✓'); render();
  } catch (e) { toast('Nepovedlo se zapsat: ' + dbErrText(e)); }
}

async function subOdchod() {
  const otevrena = S.hlaseni.find(h => h.date === isoToday() && !h.odchod);
  if (!otevrena) { S.subOdchodOpen = false; render(); return; }
  const text = $('#so-z').value.trim();
  if (!text) { toast('Sepiš aspoň větu, co jste udělali'); return; }
  /* Fotka je u odchodu subdodavatele povinna stejne jako u party. */
  if (!S.draftPhotos.length && !S.fsPick.size) { toast('📷 Přidej aspoň jednu fotku — bez ní odchod zapsat nejde'); return; }
  try {
    /* zaznam + fotky jdou do deniku ke schvaleni stejne jako od party;
       pocet osob = kolik jich sub nahlasil pri prichodu (sub nema dochazku,
       ze ktere by se dal pocet dopocitat) */
    await addEntry(otevrena.pid, fullName(S.me || {}), text, otevrena.pocet);
    await db.collection('hlaseni').doc(otevrena.id).update({ odchod: nowTime(), zaznam: text });
    S.subOdchodOpen = false; S.subZaznam = '';
    zapomen('so-z');
    toast('Odchod zapsán — záznam šel vedení ke schválení ✓'); render();
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function subSmazatHlaseni(id) {
  const h = S.hlaseni.find(x => x.id === id); if (!h) return;
  if (!await potvrd('Smazat dnešní hlášení?')) return;
  try { await db.collection('hlaseni').doc(id).delete(); toast('Smazáno ✓'); }
  catch (e) { toast('Nesmazalo se — ' + dbErrText(e)); }
}

/* ---- záložky dole u party a subdodavatelů ----
   Obrazovka mela osm karet pod sebou a to nejdulezitejsi (zapis do deniku)
   bylo az uplne dole. Rozhodnuti Marca 31. 8.: rozdelit do zalozek jako
   ma vedeni. Podklady = prilohy (jedna a tataz vec), narad a vzkazy sem
   nepatri. */
function mobTaby(role) {
  /* Stejny prepocet jako ve view — jinak by sub zaseknuty na 'hodiny' videl
     obsah zalozky Dnes, ale dole by nesvitila zadna. */
  const t = mobTabProRoli(role);
  const p = proj(S.workerProject);
  const ukolu = S.tasks.filter(x => jeOtevreny(x) && jeMuj(x)).length;
  const polozky = [
    { k: 'dnes', ic: '🕐', t: 'Dnes' },
    { k: 'ukoly', ic: '📌', t: 'Úkoly', bdg: ukolu || '' },
    { k: 'stavba', ic: '🏗', t: 'Stavba' },
    { k: 'denik', ic: '📓', t: 'Deník' }
  ];
  /* Hodiny jen pro partu. Subdodavatel hodiny NEPICHA — hlasi navstevu
     stavby s poctem lidi (kolekce hlaseni), takze by mu karta ukazovala
     porad nuly. Radeji zadna zalozka nez prazdna. */
  if (role !== 'sub') polozky.push({ k: 'hodiny', ic: '⏱', t: 'Hodiny' });
  return `<div class="mtabs">${polozky.map(i => `
    <div class="mt ${t === i.k ? 'active' : ''}" onclick="mobTab('${i.k}')">
      <span class="ic">${i.ic}</span>${i.t}${i.bdg ? `<span class="bdg">${i.bdg}</span>` : ''}
    </div>`).join('')}</div>`;
}
function mobTab(k) { S.mobTab = k; window.scrollTo(0, 0); render(); }
/* Sub nema zalozku Hodiny — kdyby na ni zustal z drivejska, vratime ho
   na Dnes, at nekouka na prazdnou obrazovku bez zpusobu, jak odejit. */
function mobTabProRoli(role) {
  const t = S.mobTab || 'dnes';
  return (role === 'sub' && t === 'hodiny') ? 'dnes' : t;
}

/* ---- prepinac stavby v zalozkach Stavba a Deník ----
   Zamerne NEMENI stavbu, na ktere je clovek pichnuty. Je to jen "na kterou
   stavbu se prave divam": kdo je ve smene na Saskovi, muze si mrknout na
   vykresy Hradecke, aniz by si tim rozhodil dochazku. Vychozi je stavba,
   na ktere prave je. */
function prohlizenaStavba(vychozi) {
  const p = S.prohlizenaStavba ? proj(S.prohlizenaStavba) : null;
  return p || vychozi;
}
function prohlizetStavbu(pid) { S.prohlizenaStavba = pid || null; window.scrollTo(0, 0); render(); }
function vyberStavbyProhlizeni(aktualni, vychoziPid) {
  const list = workerProjectList().map(it => it.p);
  if (!list.length) return '';
  return `<div class="card">
    <label style="margin-top:0">Stavba</label>
    <select onchange="prohlizetStavbu(this.value)">
      ${list.map(x => `<option value="${x.id}" ${aktualni && x.id === aktualni.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
    </select>
    ${aktualni && vychoziPid && aktualni.id !== vychoziPid
      ? `<div class="note" style="margin-bottom:0">Koukáš na jinou stavbu, než na které jsi píchnutý.
         Docházky se to nedotklo. <span class="lnk" onclick="prohlizetStavbu('')">↩ zpět na moji stavbu</span></div>` : ''}
  </div>`;
}

/* Moje hodiny — pracovnik si konecne vidi, kolik ma odpracovano.
   Doted to nesel zjistit nijak a musel se ptat vedeni.

   PENIZE SE TU NEUKAZUJI a nejde to obejit: sazby bydli v /sazby, ktere
   pravidla pousti jen vedeni (a spravne — parta by si jinak cetla vyplaty
   navzajem). Pracovnik tedy vidi hodiny a dny, ne koruny.

   Dotahovat nic netreba: posluchac dochazky u party neni omezeny oknem
   30 dnu, filtruje se podle authUid a vraci celou historii cloveka. */
function kartaMojeHodiny() {
  const mid = (S.me && S.me.id) || (S.meAuth && S.meAuth.userDocId);
  if (!mid) return '<div class="card"><div class="empty">Nevím, kdo jsi — zkus se odhlásit a přihlásit znovu.</div></div>';
  const m = S.mojeMesic || mesicTed();
  const dny = osobaDny(mid, mesicPrvni(m), mesicPosledni(m));
  const klice = Object.keys(dny).sort();
  let celkem = 0, neuplnych = 0;
  klice.forEach(k => { celkem += dny[k].h; if (dny[k].nedokonceno) neuplnych++; });
  const cekaZadost = mojeZadosti().filter(z => z.stav === 'ceka').length;
  return `
  <div class="card">
    <div class="aprv" style="align-items:center;justify-content:space-between">
      <button class="btn ghost sm" onclick="mojeMesicPosun(-1)">‹</button>
      <b style="font-size:16px">${mesicNazev(m)}</b>
      <button class="btn ghost sm" onclick="mojeMesicPosun(1)">›</button>
    </div>
    <div style="text-align:center;padding:14px 0 4px">
      <div style="font-size:34px;font-weight:800;color:var(--navy);line-height:1">${fmtH(celkem)}</div>
      <div class="muted" style="font-size:13px">odpracováno · ${klice.length} ${pocetDniSlovo(klice.length)}</div>
    </div>
  </div>
  ${neuplnych ? `<div class="inote" style="border-color:var(--red)">
    <b style="color:var(--red)">⚠ ${neuplnych} ${neuplnych === 1 ? 'neúplný den' : neuplnych < 5 ? 'neúplné dny' : 'neúplných dnů'}.</b>
    Chybí příchod nebo odchod — <b>hodiny se za ně nepočítají</b>, dokud to vedení nedoplní.
    V záložce <b>🕐 Dnes</b> můžeš požádat o doplnění odchodu.</div>` : ''}
  ${cekaZadost ? `<div class="inote"><b>🕗 ${cekaZadost} ${cekaZadost === 1 ? 'žádost čeká' : 'žádosti čekají'} na vedení.</b>
    Než ji schválí, hodiny za ten den se nepočítají.</div>` : ''}
  <div class="card">
    <h3>Den po dni</h3>
    ${klice.length ? klice.map(k => {
      const d = dny[k];
      const dt = new Date(k);
      const stavby = d.pidy.map(pid => (proj(pid) || {}).name || '').filter(Boolean).join(', ');
      return `<div class="urow" style="align-items:flex-start">
        <b style="min-width:62px">${Number(k.slice(8))}. ${DAYS[dt.getDay()].slice(0, 2)}</b>
        <div style="flex:1;min-width:0">
          <b>${fmtH(d.h)}</b>${d.pauzaMin ? ` <span class="muted" style="font-size:11.5px">− pauza ${d.pauzaMin} min</span>` : ''}
          ${d.nedokonceno ? '<br><span class="badge b-red">neúplný den</span>' : ''}
          ${stavby ? `<br><span class="muted" style="font-size:12px">${esc(stavby)}</span>` : ''}
        </div>
      </div>`;
    }).join('') : '<div class="empty">V tomhle měsíci zatím nemáš žádné hodiny.</div>'}
  </div>
  <div class="note">Počítá se z tvé píchačky. Směna přes půlnoc patří celá ke dni, kdy jsi přišel.
    Pauzy se odečítají. <b>Peníze tu nejsou</b> — sazbu vidí jen vedení.</div>`;
}
/* "0 dny" bylo spatne — nula ma v cestine tvar jako pet. */
function pocetDniSlovo(n) { return n === 1 ? 'den' : (n >= 2 && n <= 4) ? 'dny' : 'dní'; }
function mojeMesicPosun(k) {
  S.mojeMesic = mesicPosun(S.mojeMesic || mesicTed(), k);
  window.scrollTo(0, 0); render();
}

/* Deník stavby pro partu a suba: co se na stavbě psalo, i s fotkami.
   Doted videl clovek jen dva radky u poslednich zapisu a fotky vubec. */
function kartaDenikStavby(p) {
  if (!p) return '<div class="card"><div class="empty">Nejdřív nahoře vyber stavbu.</div></div>';
  const zapisy = entriesOf(p.id).slice(0, 30);
  return `<div class="card">
    <h3>📓 Deník stavby — ${esc(p.name)}</h3>
    ${zapisy.map(e => `
      <div style="border:1px solid var(--line);border-radius:9px;padding:10px 12px;margin-bottom:9px">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <b>${fmtISOFull(e.date)}</b>${sBadge(e.status)}</div>
        <div class="muted" style="font-size:12.5px">${esc(e.author)}</div>
        <ul class="worklist">${(e.works || []).map(w => `<li>${esc(w)}</li>`).join('')}</ul>
        ${(e.photos || []).length ? `<div class="photos">${(e.photos || []).map(ph =>
          `<div class="ph" onclick="otevritFoto('${ph.id || ''}','${ph.driveId || ''}','${jsAttr(ph.label)}',this,'${ph.origId || ''}')">
            <img src="${ph.thumb}"></div>`).join('')}</div>` : ''}
      </div>`).join('') || '<div class="empty">Na téhle stavbě zatím nikdo nic nezapsal.</div>'}
    ${zapisy.length >= 30 ? '<div class="note">Ukazuje se posledních 30 zápisů.</div>' : ''}
  </div>`;
}

function viewWorker() {
  ensureMyPos();
  const sm = mojeSmena();
  const zadost = mojeZadostOdchod();
  const zamitnute = mojeZamitnuteZadosti();
  /* Odeslana zadost o doplneni odchodu = smena je pro obrazovku UZAVRENA.
     Drive tu cekajici zadost zobrazila jen box "Čeká na vedení" bez tlacitek
     a pracovnik rano nemohl pichnout prichod noveho dne. Do hodin se stejne
     nic nezapocte, dokud zadost neprojde schvalenim.
     Plati to jen pro prichod, KE KTEREMU zadost patri (prichodId) — jakmile
     si clovek pichne novy den, bezi mu normalni smena i s cekajici zadosti. */
  const vPraciUI = sm.vPraci && !(zadost && sm.posledni && zadost.prichodId === sm.posledni.id);
  if (vPraciUI) S.workerProject = sm.pid;          // behem smeny se stavba neprepina
  if (!S.workerProject && S.projects.length) {
    const list = workerProjectList();
    S.workerProject = list.length ? list[0].p.id : S.projects[0].id;
  }
  const p = proj(S.workerProject);
  const myEntries = p ? entriesOf(p.id).slice(0, 8) : [];
  /* vedeni ma v S.attendance celou firmu — tady jen svoje pichnuti */
  const myAtt = S.attendance.filter(a => a.date === isoToday() && (!S.me || a.userDocId === S.me.id));
  const lastAct = myAtt[0];
  const tab = S.mobTab || 'dnes';
  const pv = prohlizenaStavba(p);
  return topbar() + `<div class="shell"><div class="content">
  <div class="strip">${jsemVedeni() ? `<span class="back" title="Zpět do kanceláře" onclick="S.view='nastenka';S.mobTab='dnes';render()">←</span>` : ''}<h1>Můj den na stavbě</h1><span class="sp"></span><span class="muted">${fmtISOFull(isoToday())}</span></div>
  <main class="mobilewrap stabs-main">
    ${tab === 'dnes' ? `
    ${typeof navodHtml === "function" ? navodHtml('worker') : ""}
    <div class="card">
      <label style="margin-top:0">Stavba</label>
      ${vPraciUI ? `
        <div class="zamcena"><span class="zam">🔒</span>${esc((proj(sm.pid) || {}).name || 'neznámá stavba')}</div>
        <div class="muted" style="margin-top:6px;font-size:12px">Stavbu jde změnit až po odchodu — nebo tlačítkem „Přejít na jinou stavbu".</div>
      ` : `
        <select id="w-proj" style="font-size:16px" onchange="S.workerProject=this.value;S.draftPhotos=[];S.draftAtts=[];S.fsPick=new Set();render()">
          ${workerProjectList().map(it => `<option value="${it.p.id}" ${it.p.id === S.workerProject ? 'selected' : ''}>${esc(it.p.name)}${
            it.last ? ' · naposledy' : ''}${it.dist != null ? ' · ' + fmtDist(it.dist) : it.p.gps ? '' : ' · bez GPS'}</option>`).join('')}
        </select>
        ${p ? `<div class="muted" style="margin-top:8px">${esc(p.address || '')}${
          !p.gps ? ' <b style="color:var(--wait)">· stavba nemá GPS, poloha se neověří</b>' : ''}</div>` : ''}
      `}
      ${etapaTedHtml(vPraciUI ? proj(sm.pid) : p)}

      <label>⏱ Docházka</label>
      ${zamitnute.map(z => `<div class="inote" style="background:#fdeceb;border-color:#e9b5b0;color:#8a2c22">
        <b>✕ Vedení zamítlo doplněný odchod</b> (${fmtISO(z.date)} v ${esc(z.time)})${z.duvod ? '<br>Důvod: ' + esc(z.duvod) : ''}
        <div style="margin-top:6px"><button class="btn ghost sm" onclick="zadostVzitNaVedomi('${z.id}')">Rozumím</button></div>
      </div>`).join('')}
      ${zadost ? `
        <div class="smena" style="background:var(--wait-soft);border-color:#ecd9a0">
          <div class="muted" style="font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:var(--wait)">Čeká na vedení</div>
          <div class="cas" style="color:var(--wait);font-size:17px">Odchod ${fmtISO(zadost.date)} v ${esc(zadost.time)}</div>
          <div class="kde" style="color:#7c5806">Žádost je odeslaná. Do docházky se zapíše, až ji vedení schválí — hodiny se do té doby nepočítají.${vPraciUI ? '' : ' Dnešní příchod můžeš zapsat normálně.'}</div>
        </div>
      ` : ''}
      ${vPraciUI && sm.zeVcerejska ? `
        <div class="smena" style="background:var(--wait-soft);border-color:#ecd9a0">
          <div class="muted" style="font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:var(--wait)">Neuzavřený den</div>
          <div class="cas" style="color:var(--wait);font-size:17px">Příchod ${fmtISO(sm.posledni.date)} v ${esc(sm.posledni.time)} — bez odchodu</div>
          <div class="kde" style="color:#7c5806">Doplň, kdy jsi odešel. Vedení to schválí a den se uzavře.</div>
        </div>
        <button class="btn amber velke" onclick="doplnitOdchodForm()">🕗 POŽÁDAT O DOPLNĚNÍ ODCHODU</button>
        <button class="btn ghost velke" ${S.checking ? 'disabled' : ''} onclick="workerCheck('Odchod')" style="margin-top:8px">${S.checking === 'Odchod' ? '⏳ ZAPISUJI…' : '🏁 Jsem tu pořád — zapsat odchod teď'}</button>
      ` : vPraciUI ? `
        <div class="smena">
          <div class="muted" style="font-size:11px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#3c6b4c">V práci</div>
          <div class="cas" id="w-cas">${trvaniOd(sm.posledni)}</div>
          <div class="kde">od ${sm.posledni.time}${sm.zeVcerejska ? ' <b>(' + fmtISO(sm.posledni.date) + ' — neuzavřeno!)</b>' : ''} · ${esc((proj(sm.pid) || {}).name || '')}</div>
        </div>
        ${(() => { const b = mojePauza(); return b ? `
        <div class="pauzabox bezi${S.pauzaMinut >= 60 ? ' dlouha' : ''}" id="w-pauzabox" onclick="ukoncitPauzu()">
          <span class="toggle on"><i></i></span>
          <div style="flex:1"><b>🥪 Pauza běží — <span id="w-pauza">${trvaniOd(b)}</span></b>
          <small>Ťukni, až se vrátíš do práce. Čas pauzy se odečte od hodin.</small></div>
        </div>` : `
        <div class="pauzabox" onclick="zacitPauzu()">
          <span class="toggle"><i></i></span>
          <div style="flex:1"><b>🥪 Začít pauzu</b>
          <small>Zapni, když jdeš na oběd. Odečte se od dnešních hodin.</small></div>
        </div>`; })()}
        <button class="btn dark velke" ${S.checking ? 'disabled' : ''} onclick="workerCheck('Odchod')">${S.checking === 'Odchod' ? '⏳ ZAPISUJI…' : '🏁 ZAPSAT ODCHOD'}</button>
        <button class="btn ghost velke" ${S.checking ? 'disabled' : ''} onclick="prechodForm()" style="margin-top:8px">${S.checking === 'Přechod' ? '⏳ PŘESOUVÁM…' : '🔄 Přejít na jinou stavbu'}</button>
      ` : `
        <div class="smena mimo">
          <div class="cas">${sm.posledni ? 'Naposledy: ' + sm.posledni.akce.toLowerCase() + ' ' + fmtISO(sm.posledni.date) + ' v ' + sm.posledni.time : 'Zatím žádná docházka'}</div>
        </div>
        <button class="btn ok velke" ${S.checking ? 'disabled' : ''} onclick="workerCheck('Příchod')">${S.checking === 'Příchod' ? '⏳ ZAPISUJI…' : '📍 ZAPSAT PŘÍCHOD'}</button>
      `}
      <div class="note">Po ťuknutí se otevře foťák — vyfoť se na stavbě. Fotka se uloží do složky zakázky na Drive. Zároveň se ověří poloha proti GPS stavby (±${CFG.gpsTolerance || 100} m).</div>
    </div>
    ` : ''}
    ${tab === 'ukoly' ? kartaUkoly(p) : ''}
    ${tab === 'stavba' ? `
      ${vyberStavbyProhlizeni(pv, p && p.id)}
      ${kartaHarmonogram(pv, 'worker')}
      ${kartaZavoz(pv)}
      ${kartaPodklady(pv)}
      ${kartaPoznamky(pv)}
      ${kartaKlice()}
    ` : ''}
    ${tab === 'denik' ? `${vyberStavbyProhlizeni(pv, p && p.id)}${kartaDenikStavby(pv)}` : ''}
    ${tab === 'dnes' ? `
    <div class="card">
      <h3>✍️ Nový zápis do deníku</h3>
      <textarea id="wt" placeholder="Co se dnes dělalo… každá věta = jedna odrážka"></textarea>
      <label>Fotky z dneška</label>
      <!-- dve tlacitka schvalne: jeden vyber s povolenym vyberem vice fotek
           otevre na Androidu rovnou galerii bez fotaku (Marco 5. 10. 2026) -->
      <div style="display:flex;gap:8px;flex-wrap:wrap"><label class="btn dark sm" style="display:inline-flex;align-items:center;gap:7px;cursor:pointer">📸 Vyfotit<input type="file" id="wph" accept="image/*" capture="environment" hidden onchange="processPhotos(this.files)"></label><label class="btn dark sm" style="display:inline-flex;align-items:center;gap:7px;cursor:pointer">🖼 Z galerie<input type="file" accept="image/*" multiple hidden onchange="processPhotos(this.files)"></label></div>
      <div class="photos">${S.draftPhotos.map((ph, i) => `<div class="ph"><img src="${ph.thumb}"><span class="del" onclick="S.draftPhotos.splice(${i},1);render()">✕</span><small>${esc(ph.label)}</small></div>`).join('')}</div>
      ${fsNabidkaHtml(S.workerProject, isoToday(), S.draftPhotos.length)}
      <div class="aprv"><button class="btn amber" id="w-save" onclick="workerSubmit()">📤 ODESLAT ZÁPIS</button></div>
      <div class="note">Zápis jde vedení ke schválení — investor ho zatím nevidí. ${S.online ? '' : '<b>Jsi offline — text se odešle po připojení, fotky přidej pak.</b>'}</div>
    </div>
    <div class="card">
      <h3>Poslední zápisy — ${p ? esc(p.name) : ''}</h3>
      ${myEntries.map(e => `
        <div style="border:1px solid var(--line);border-radius:9px;padding:10px 12px;margin-bottom:8px">
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><b>${fmtISOFull(e.date)}</b>${sBadge(e.status)}</div>
          <div class="muted">${esc(e.author)}</div>
          <ul class="worklist">${(e.works || []).slice(0, 2).map(w => `<li>${esc(w)}</li>`).join('')}${(e.works || []).length > 2 ? `<li class="muted">… +${e.works.length - 2} další</li>` : ''}</ul>
        </div>`).join('') || '<div class="empty">Zatím žádné zápisy.</div>'}
    </div>
    ${kartaUpozorneni()}
    ` : ''}
    ${tab === 'hodiny' ? kartaMojeHodiny() : ''}
  </main>${mobTaby('worker')}</div></div>`;
}
/* Ziskani polohy: nejdriv rychly pokus (sit/wifi, klidne i fix stary minutu),
   teprve pak presny GPS. Puvodne se rovnou chtela vysoka presnost s limitem
   12 s — na mobilu v barake to casto vyprsi a pichnuti se ulozilo bez polohy,
   aniz by si toho kdokoli vsiml. */
/* Overovaci foto. Pouzivame skryty vstup se souborem a capture="user"
   (predni foto-aparat), ne getUserMedia — na iOS je to spolehlivejsi
   a nechce dalsi opravneni.
   POZOR: .click() musi probehnout jeste v ramci uzivatelova tuknuti,
   takze se tahle funkce vola PRED jakymkoli await. */
/* Overovaci foto. Na telefonu otevreme rovnou fotoaparat pres skryty vstup
   se souborem — na iOS je to spolehlivejsi nez webkamera. Na pocitaci ale
   prohlizec pokyn "otevri fotak" ignoruje a nabidne vyber souboru z disku,
   takze tam sahneme po webkamere. */
/* OVEROVACI FOTO JEN ZIVE Z KAMERY (Marco 1. 12. 2026).
   Driv se na telefonu oteviral fotak pres vstup se souborem a na pocitaci
   se po zruseni webkamery nabidl vyber souboru z disku. Obojim sla
   podstrcit stara fotka z galerie — a parta toho vyuzivala aspon tak, ze
   misto obliceje fotila mistnost. Ted:
   - fotka vznika VYHRADNE ze ziveho obrazu predni kamery (getUserMedia),
     vyber souboru ani galerie se nenabizi nikde a nikdy;
   - do obrazu se vypali razitko (kdo, co, kde, kdy), takze stara fotka
     s dnesnim razitkem podstrcit nejde;
   - k zaznamu se uklada, ze fotka je z kamery, jak se kamera jmenuje
     (virtualni kamera se prozradi nazvem) a cas telefonu.
   Kdo kameru nepovoli, nepichne si — vedeni mu den doplni rucne a v
   dochazce to zustane videt jako rucni zaznam. */
let _selfieChyba = '';
function poriditSelfie(razitko) { return selfieZKamery(razitko || {}); }
function zarizeniPopis() {
  const ua = navigator.userAgent || '';
  const os = (/iPhone|iPad|Android [\d.]+|Windows|Macintosh|Linux/.exec(ua) || ['?'])[0];
  const pr = (/CriOS|FxiOS|EdgA?|SamsungBrowser|Firefox|Chrome|Safari/.exec(ua) || ['?'])[0];
  return (os + ' · ' + pr).slice(0, 60);
}
/* Razitko dole pres celou sirku: dva radky bileho pisma na tmavem pruhu. */
function orazitkujFoto(c, r) {
  const x = c.getContext('2d');
  const fs = Math.max(13, Math.round(c.width / 30));
  /* cas jde na zacatek radku — kdyz se dlouhy nazev stavby nevejde, uriznout se smi on, ne cas */
  const radky = [[r.kdo, r.akce].filter(Boolean).join(' · '), [r.kdy, r.stavba].filter(Boolean).join(' · ')].filter(Boolean);
  const vyska = Math.round(fs * 1.45 * radky.length + fs * 0.6);
  x.fillStyle = 'rgba(12,22,36,.72)'; x.fillRect(0, c.height - vyska, c.width, vyska);
  x.fillStyle = '#fff'; x.textBaseline = 'top'; x.font = '700 ' + fs + 'px -apple-system, "Segoe UI", Roboto, Arial, sans-serif';
  radky.forEach((t, i) => {
    let s = t; while (s.length > 4 && x.measureText(s).width > c.width - fs) s = s.slice(0, -2);
    x.fillText(s === t ? t : s + '…', Math.round(fs / 2), c.height - vyska + Math.round(fs * 0.35) + i * Math.round(fs * 1.45));
  });
}
function selfieZKamery(razitko) {
  _selfieChyba = '';
  return new Promise(hotovo => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { _selfieChyba = 'nepodporuje'; return hotovo(null); }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      .then(stream => {
        const box = document.createElement('div');
        box.className = 'modal';
        box.style.zIndex = '130';
        box.innerHTML = `<div class="mbox" style="max-width:420px">
          <h3>🤳 Ověřovací foto</h3>
          <div style="position:relative;border-radius:10px;overflow:hidden;background:#000">
            <video id="cam-v" autoplay playsinline muted style="width:100%;display:block;transform:scaleX(-1)"></video>
            <div style="position:absolute;left:50%;top:46%;width:56%;aspect-ratio:3/4;transform:translate(-50%,-50%);border:3px dashed rgba(255,255,255,.85);border-radius:50%;pointer-events:none"></div>
          </div>
          <div class="note" style="margin-top:8px">Dej <b>obličej do oválu</b> a vyfoť se. Fotka se pořizuje jen živě z přední kamery — z galerie nahrát nejde. Vedení ji uvidí i s razítkem času a stavby.</div>
          <div class="aprv" style="margin-top:10px">
            <button class="btn ghost" id="cam-x">Zrušit</button>
            <button class="btn amber" id="cam-ok" disabled>📸 Vyfotit</button>
          </div></div>`;
        document.body.appendChild(box);
        const v = box.querySelector('#cam-v'), ok = box.querySelector('#cam-ok');
        v.srcObject = stream;
        const p = v.play(); if (p && p.catch) p.catch(() => {});
        /* fotit az kdyz kamera opravdu dava obraz — jinak by vznikl cerny snimek */
        const pripraven = () => { if (v.videoWidth > 0) ok.disabled = false; };
        v.addEventListener('loadedmetadata', pripraven); v.addEventListener('playing', pripraven);
        const stopa = stream.getVideoTracks()[0];
        const konec = vysledek => {
          stream.getTracks().forEach(t => t.stop());
          box.remove();
          hotovo(vysledek);
        };
        /* kamera odpojena nebo sebrana jinou aplikaci uprostred foceni */
        if (stopa) stopa.addEventListener('ended', () => { _selfieChyba = 'odpojena'; konec(null); });
        box.querySelector('#cam-x').onclick = () => { _selfieChyba = 'zruseno'; konec(null); };
        ok.onclick = () => {
          if (!v.videoWidth) return;
          const c = document.createElement('canvas');
          c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
          const ted = new Date();
          orazitkujFoto(c, { ...razitko, kdy: fmtISO(isoToday()) + ' ' + nowTime() });
          konec({
            nahled: scaleJpeg(c, 320, 0.62), plna: scaleJpeg(c, 1280, 0.85),
            zdroj: 'kamera', kamera: String((stopa && stopa.label) || '').slice(0, 60), cas: ted.getTime()
          });
        };
      })
      .catch(e => { _selfieChyba = (e && e.name) || 'chyba'; hotovo(null); });
  });
}
/* Co pichnuti nese o puvodu fotky — stejne pro prichod, odchod i prechod. */
function selfiePuvod(foto) {
  return { fotoZdroj: (foto && foto.zdroj) || null, fotoKamera: (foto && foto.kamera) || '', casKlient: Date.now(), zarizeni: zarizeniPopis() };
}
function selfieChybaText(akce) {
  const co = 'Bez ověřovacího fota nejde ' + akce.toLowerCase() + ' zapsat.\n\n';
  if (_selfieChyba === 'zruseno') return co + 'Focení jsi zrušil. Zkus to znovu a vyfoť se.';
  if (_selfieChyba === 'NotAllowedError' || _selfieChyba === 'SecurityError')
    return co + 'Deník nemá povolenou kameru. Povol ji v nastavení telefonu (u prohlížeče nebo u aplikace Deník → Fotoaparát) a zkus to znovu.\n\nFotku z galerie nahrát nejde. Když to nepůjde, ozvi se vedení — doplní ti to ručně.';
  if (_selfieChyba === 'NotFoundError' || _selfieChyba === 'nepodporuje')
    return co + 'Tohle zařízení nemá kameru, nebo ji prohlížeč neumí použít. Zapiš se z telefonu, nebo se ozvi vedení — doplní ti to ručně.';
  if (_selfieChyba === 'NotReadableError' || _selfieChyba === 'odpojena')
    return co + 'Kameru zrovna používá jiná aplikace. Zavři ji a zkus to znovu.';
  return co + 'Kameru se nepodařilo spustit. Zkus to znovu — a když to nepůjde, ozvi se vedení, doplní ti to ručně.';
}

/* Ulozi overovaci foto na Drive do slozky zakazky. Kdyz to nevyjde
   (offline, most nedostupny), pichnuti se presto zapise — jen s nahledem. */
/* Overovaci foto jde do stejne fronty jako fotky z deniku. Drive se posilalo
   rovnou na Drive a kdyz nebyl signal, plna verze se zahodila — v zaznamu
   zustal jen maly nahled. Ted se plna verze ulozi do telefonu a odesle se
   sama, jakmile je signal; odkaz se do zaznamu dochazky doplni pozdeji. */
async function zaraditSelfie(p, attendanceId, foto, akce) {
  if (!foto || !foto.plna) return;
  const kdo = fullName(S.me || {}).replace(/\s+/g, '-');
  const jmeno = 'dochazka_' + akce + '_' + kdo + '_' + isoToday() + '_' + nowTime().replace(':', '-');
  try {
    await frontaPridat({
      druh: 'selfie', attendanceId, name: jmeno + '.jpg', mime: 'image/jpeg', data: foto.plna,
      folderId: (p && p.driveFolderId) || '', pid: (p && p.id) || '', cn: (p && p.cn) || '', client: (p && p.client) || '', folderName: nazevSlozkyZakazky(p), date: isoToday()
    });
  } catch (e) { console.warn('fronta selfie', e); }
}

function getPos(opts) {
  return new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, opts));
}
/* Rychla varianta (bez zapnute GPS) umi vratit polohu z wifi nebo ze site —
   klidne desitky kilometru vedle. Aplikace to pak vedeni ukazala jako
   "podezrela GPS", tedy jako obvineni, ze clovek pichnul odjinud.
   Proto: rychle mereni si nechame jen tehdy, kdyz si samo pripousti mensi
   chybu, nez je povolena odchylka. Jinak se zeptame jeste jednou poradne. */
async function acquirePos() {
  const TOL = CFG.gpsTolerance || 100;
  let rychla = null;
  try { rychla = await getPos({ enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }); }
  catch (e) { /* nevadi, zkusime presnou */ }
  if (rychla && rychla.coords && rychla.coords.accuracy != null && rychla.coords.accuracy <= TOL) return rychla;
  /* Presne mereni ma smysl zkusit, ale ne za cenu pulminuty cekani u KAZDEHO
     pichnuti. Kdyz uz nejakou polohu mame, dame GPS jen 8 vterin — venku to
     staci a uvnitr baraku se stejne nedocka, jen bychom cloveka drzeli
     u telefonu. Kdyz nemame nic, plnych 20 vterin plati dal. */
  const limit = rychla ? 8000 : 20000;
  try { return await getPos({ enableHighAccuracy: true, timeout: limit, maximumAge: 0 }); }
  catch (e) { if (rychla) return rychla; throw e; }
}
function posErrText(e) {
  if (!e) return 'Polohu se nepodařilo zjistit.';
  if (e.code === 1) return JE_IOS
    ? 'Poloha je zakázaná.\n\nNa iPhonu ji zapneš takto:\n1) Nastavení → Soukromí a zabezpečení → Polohové služby\n2) Zapnout nahoře, pak sjet na svůj prohlížeč\n3) Nastavit "Při používání aplikace" + Přesná poloha\n4) Vrátit se sem a stránku načíst znovu'
    : 'Poloha je zakázaná — povol ji v nastavení prohlížeče pro tuto stránku a stránku načti znovu.';
  if (e.code === 2) return 'Telefon polohu nezjistil (slabý signál, uvnitř budovy).';
  if (e.code === 3) return 'Zjišťování polohy trvalo moc dlouho.';
  return 'Polohu se nepodařilo zjistit.';
}
/* Ukol z terenu. Zadat ho smi kdokoli komukoli — vedeni pak vidi vsechny,
   ostatni jen co maji prideleno nebo sami zadali (viz listenMojeUkoly). */
/* Zrusit ukol smi ten, kdo ho zadal (a vedeni). Kdo ho ma prideleny, ho
   muze odskrtnout jako hotovy, ale ne smazat — jinak by slo zadani zahodit. */
async function smazatMujUkol(id) {
  const t = S.tasks.find(x => x.id === id);
  if (!t) return;
  if (!await potvrd('Zrušit úkol „' + t.title + '"?\n\nZmizí i tomu, komu jsi ho zadal.')) return;
  for (const f of (t.photos || [])) db.collection('fotonahledy').doc(f.id).delete().catch(() => {});
  try { await db.collection('tasks').doc(id).delete(); toast('Úkol zrušen ✓'); }
  catch (e) { toast('Nepovedlo se zrušit: ' + dbErrText(e)); }
}

/* Fotky k ukolu: maly nahled primo v ukolu (at je videt, o co jde) a
   stredni verze v /fotonahledy, aby sla fotka po tuknuti otevrit ostre.
   U zapisu do deniku se stredni verze zrusila (velka lezi na Drive a
   vyda ji most), ale fotky ukolu na Drive NEJDOU — bez nahledu by po
   nich zbyla jen rozmazana dlazdice. Misto to neohrozi: po vyrizeni
   ukolu je uklidFotekUkolu smaze. Nejvyse 6 fotek na ukol. */
async function ukolFotoPridat(files) {
  for (const f of files) {
    if ((S.taskFoto || []).length >= 6) { toast('Nejvýš 6 fotek k úkolu'); break; }
    try {
      const img = await fileToImage(f);
      S.taskFoto.push({ id: uid8(), thumb: scaleJpeg(img, 360, 0.62), mid: scaleJpeg(img, 1100, 0.72) });
      URL.revokeObjectURL(img.src);
    } catch (e) { toast('Fotku se nepodařilo načíst'); }
  }
  render();
}

async function workerAddTask() {
  const title = $('#wtk-t').value.trim();
  if (!title) { toast('Napiš, co je potřeba udělat'); return; }
  const odp = prectiOdpovedne('wtk'); const respId = odp ? odp.respId : ''; const ru = odp ? userById(respId) : null;
  /* Drive bylo policko predvyplnene na sebe, takze kdo ho preskocil, zadal
     ukol tise sam sobe a pak ho hledal v "Zadal jsem". Ted se musi vybrat. */
  if (!respId) { toast('Vyber, komu úkol patří'); return; }
  try {
    const fotky = (S.taskFoto || []).map(f => ({ id: f.id, thumb: f.thumb }));
    /* VYJIMKA: fotky UKOLU si stredni verzi v /fotonahledy nechavaji.
       U zapisu do deniku se zrusila, protoze velka verze lezi na Drive
       a most ji vyda. Fotky ukolu ale na Drive VUBEC nejdou — bez nahledu
       v databazi by po nich zbyla jen rozmazana dlazdice 360 px.
       Misto to neohrozi: po vyrizeni ukolu je uklidFotekUkolu smaze. */
    for (const f of (S.taskFoto || [])) {
      if (f.mid) db.collection('fotonahledy').doc(f.id)
        .set({ data: f.mid, pid: $('#wtk-p').value, entryId: '', date: isoToday(), autorUid: S.authUser.uid, createdAt: FV() })
        .catch(() => {});
    }
    await db.collection('tasks').add({
      title, zadalId: S.me ? S.me.id : '', zadal: fullName(S.me || {}),
      pid: $('#wtk-p').value, ...odp,
      created: isoToday(), term: $('#wtk-d').value || shiftISO(isoToday(), 3), termCas: ($('#wtk-cas') && $('#wtk-cas').value) || '',
      popis: ($('#wtk-popis') ? $('#wtk-popis').value.trim() : ''),
      stav: 'nove', photos: fotky, soubory: S.ukolSoubory, createdAt: FV()
    });
    S.taskFoto = []; S.ukolSoubory = [];
    /* Skocit na zalozku, kde ukol doopravdy skoncil — at ho clovek nehleda. */
    const sobe = S.me && respId === S.me.id;
    S.ukolTab = sobe ? 'moje' : 'zadal';
    S.wtaskOpen = false;
    toast(sobe ? 'Úkol přidán mezi tvoje ✓' : 'Úkol zadán — ' + (ru ? fullName(ru) : '') + ' ✓');
    render();
  } catch (e) { toast('Nepovedlo se zadat: ' + dbErrText(e)); }
}

async function workerCheck(akce) {
  if (S.checking) return;
  const p = proj(S.workerProject);
  if (!p) { toast('Vyber stavbu'); return; }

  // pojistka: dvakrat po sobe tatáž akce nedava smysl (tlacitko uz to hlida)
  // — ledaze OTEVRENY prichod ceka na doplneny odchod u vedeni (zadost se
  //   pozna podle prichodId): pak novy prichod projit MUSI, jinak by
  //   cekajici zadost blokovala cely dnesek
  const sm = mojeSmena();
  const zadostNaOtevreny = (z => z && sm.posledni && z.prichodId === sm.posledni.id)(mojeZadostOdchod());
  if (sm.vPraci && akce === 'Příchod' && !zadostNaOtevreny) { toast('Už jsi v práci — nejdřív zapiš odchod'); return; }
  if (!sm.vPraci && akce === 'Odchod') { toast('Nejsi v práci — nejdřív zapiš příchod'); return; }

  /* Foťák spustit HNED (jeste v ramci tuknuti), polohu zjistovat soubezne —
     usetri to par vterin, protoze GPS bezi, zatimco clovek fotí. */
  const fotoSlib = poriditSelfie({ kdo: fullName(S.me || {}), akce, stavba: p.name });
  const polohaSlib = (p.gps && navigator.geolocation)
    ? acquirePos().then(pos => ({ pos })).catch(err => ({ err }))
    : Promise.resolve(null);

  S.checking = akce; render();

  /* ID zaznamu vyrobi telefon, ne server — diky tomu pichnuti projde i bez
     signalu (Firestore ho posle sam, az bude) a selfie uz vi, kam patri.
     Zapis se zamerne neceka: offline by se na nej cekalo do nekonecna
     a tlacitko by zustalo viset na "ZAPISUJI…". */
  const save = async (gpsDev, foto, presnost, poloha) => {
    /* Pauza uz neni cislo u odchodu — ma vlastni zaznamy. Kdyz nekdo odchazi
       s bezici pauzou, uzavreme ji, jinak by bezela dal a ubirala hodiny. */
    const ref = db.collection('attendance').doc();
    if (foto) await zaraditSelfie(p, ref.id, foto, akce);
    ref.set({
      userDocId: S.me ? S.me.id : '', userName: fullName(S.me || {}), authUid: S.authUser.uid,
      akce, pid: p.id, date: isoToday(), time: nowTime(), gps: gpsDev,
      /* K odchylce se uklada i to, jak presne telefon meril. Bez toho neslo
         poznat, jestli je 800 m podvod, nebo poloha odhadnuta z wifi. */
      gpsPresnost: (presnost == null ? null : Math.round(presnost)),
      /* Souradnice telefonu v okamziku pichnuti (Marco 26. 10. 2026) —
         u odchylky se vedeni podiva na mapu, kde clovek byl. Parta o tom vi. */
      poloha: poloha || null,
      selfie: foto ? foto.nahled : null, selfieDriveId: null,
      ...selfiePuvod(foto),
      manual: false, createdAt: FV()
    }).catch(e => console.warn('zapis dochazky', e));
    if (akce === 'Odchod') await ukoncitPauzu(true);
    frontaOdeslat();
    toast(akce + ' zapsán' + (gpsDev != null ? ' — poloha sedí (' + gpsDev + ' m)' : ' BEZ OVĚŘENÍ POLOHY')
      + (foto ? (S.online ? ' 📷' : ' 📷 odešle se, až bude signál') : '') + ' ✓');
  };

  try {
    const selfie = await fotoSlib;
    /* Foto je povinne (rozhodnuti 25. 8.). Kdo nepusti foťák, nepichne si —
       proto je hlaska konkretni, at clovek vi, co ma udelat, nez zavola vedeni. */
    if (!selfie) {
      await oznam(selfieChybaText(akce));
      S.checking = null; render(); return;
    }
    if (!p.gps) {
      if (!await potvrd('Stavba „' + p.name + '" nemá zadané GPS, takže polohu nelze ověřit.\n\nZapsat ' +
                   akce.toLowerCase() + ' bez ověření?')) { S.checking = null; render(); return; }
      await save(null, selfie);
    } else {
      const r = await polohaSlib;
      if (r && r.pos) {
        await save(haversine(r.pos.coords.latitude, r.pos.coords.longitude, p.gps.lat, p.gps.lng), selfie, r.pos.coords.accuracy,
          { lat: +r.pos.coords.latitude.toFixed(6), lng: +r.pos.coords.longitude.toFixed(6) });
      } else {
        /* BEZ POLOHY SE NEPICHA (Marco 1. 12. 2026). Driv stacilo odkliknout
           „zapsat bez overeni" — a kdo polohu v telefonu vypnul, pichal si
           tak kazdy den odkudkoli (jeden clovek z party 46 ze 48 zaznamu za
           mesic, vsichni ostatni 0). Stavba GPS ma, takze poloha je povinna;
           kdyz ji telefon opravdu nezmeri, den doplni vedeni rucne. */
        await oznam(posErrText(r && r.err) + '\n\nBez polohy ' + akce.toLowerCase() + ' zapsat nejde.\n\n'
          + 'Zapni v telefonu polohu a povol ji Deníku (nastavení telefonu → Poloha, a u prohlížeče nebo aplikace Deník → Poloha: povolit). '
          + 'Pak to zkus znovu, nejlíp u okna.\n\nKdyž to nepůjde, ozvi se vedení — doplní ti to ručně.');
        S.checking = null; render(); return;
      }
    }
  } catch (e) { toast('Zápis se nepovedl: ' + dbErrText(e)); }
  S.checking = null; render();
}

/* Zapomenuty odchod. Pracovnik ho doplni sam, ale je to jen NAVRH —
   do hodin se zapocita az po schvaleni vedenim. */
function doplnitOdchodForm() {
  const sm = mojeSmena();
  if (!sm.vPraci) return;
  const p = proj(sm.pid) || {};
  modal(`<h3>🕗 Doplnit chybějící odchod</h3>
    <div class="inote" style="margin-top:0">Máš otevřený příchod z <b>${fmtISO(sm.posledni.date)}</b> od ${esc(sm.posledni.time)},
      stavba ${esc(p.name || '')}.<br>Doplň, kdy jsi ve skutečnosti odešel. <b>Odejde to vedení jako žádost</b> — do docházky se to zapíše, až ji schválí.</div>
    <div class="frow">
      <div><label>Datum odchodu</label><input type="date" id="do-d" value="${esc(sm.posledni.date)}"></div>
      <div><label>Čas odchodu</label><input type="time" id="do-t" value="16:00"></div>
    </div>
    <label>Pauza na oběd</label>
    <select id="do-pauza"><option value="0">bez pauzy</option><option value="30">30 minut</option><option value="60">60 minut</option></select>
    <label>Proč jsi nepíchnul (uvidí vedení)</label>
    <input type="text" id="do-pozn" placeholder="např. vybil se mi telefon">
    <div class="note">Tohle je jen žádost. Do docházky se nic nezapíše, dokud ji vedení neschválí.</div>
    <div class="aprv"><button class="btn amber" onclick="doplnitOdchod()">📤 Odeslat žádost vedení</button>
    <button class="btn ghost" onclick="closeModal()">Zrušit</button></div>`);
}
async function doplnitOdchod() {
  const sm = mojeSmena(); if (!sm.vPraci) return;
  if (mojeZadostOdchod()) { toast('Žádost už čeká u vedení'); closeModal(); return; }
  const cas = $('#do-t').value || '16:00';
  const datum = $('#do-d').value || sm.posledni.date;
  if (datum < sm.posledni.date || (datum === sm.posledni.date && cas <= sm.posledni.time)) {
    toast('Odchod musí být později než příchod v ' + sm.posledni.time); return;
  }
  try {
    // nececkame na server do nekonecna — bez signalu by okno zustalo viset;
    // Firestore zapis stejne dorucil sam, az bude pripojeni
    const zapis = db.collection('zadosti').add({
      typ: 'odchod', stav: 'ceka',
      userDocId: S.me ? S.me.id : '', userName: fullName(S.me || {}), authUid: S.authUser.uid,
      pid: sm.pid, date: datum, time: cas,
      pauza: Math.max(0, parseInt($('#do-pauza').value, 10) || 0),
      prichodId: sm.posledni.id, prichodDate: sm.posledni.date, prichodTime: sm.posledni.time,
      poznamka: $('#do-pozn').value.trim(), createdAt: FV()
    });
    zapis.catch(e => toast('Žádost se neuložila: ' + dbErrText(e)));
    await Promise.race([zapis, new Promise(r => setTimeout(r, 1500))]);
    closeModal();
    toast(S.online ? 'Žádost odeslaná vedení ✓ Do hodin se započítá až po schválení.'
                   : 'Žádost uložena — odejde vedení, až bude signál ✓');
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
/* Vedeni zadost schvali -> teprve TED vznikne zaznam dochazky. Zapisuje ho
   vedeni, ale pod uctem pracovnika, aby ho mel videt i on ve svem mobilu. */
async function zadostSchvalit(id) {
  const z = S.zadosti.find(x => x.id === id); if (!z) return;
  try {
    await db.collection('attendance').add({
      userDocId: z.userDocId, userName: z.userName, authUid: z.authUid,
      akce: 'Odchod', pid: z.pid, date: z.date, time: z.time,
      gps: null, selfie: null, manual: true, schvaleno: true, pauza: z.pauza || 0,
      poznamka: z.poznamka || '', zeZadosti: id,
      zapsal: { kdo: fullName(S.me || {}), kdy: new Date().toISOString() }, createdAt: FV()
    });
    await db.collection('zadosti').doc(id).update({
      stav: 'schvaleno', vyrizeno: { kdo: fullName(S.me || {}), kdy: new Date().toISOString() }
    });
    toast('Schváleno ✓ Odchod zapsán, hodiny se započítají.');
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function zadostZamitnout(id) {
  const z = S.zadosti.find(x => x.id === id); if (!z) return;
  const duvod = await zeptejSe('Zamítnout žádost', 'Proč žádost zamítáš? Uvidí to pracovník.', '');
  if (duvod === null) return;
  try {
    await db.collection('zadosti').doc(id).update({
      stav: 'zamitnuto', duvod: (duvod || '').trim(),
      vyrizeno: { kdo: fullName(S.me || {}), kdy: new Date().toISOString() }
    });
    toast('Zamítnuto — den zůstává neuzavřený.');
  } catch (e) { toast('Neuložilo se — ' + dbErrText(e)); }
}
async function zadostVzitNaVedomi(id) {
  try { await db.collection('zadosti').doc(id).update({ videno: true }); } catch (e) {}
}

/* Prechod mezi stavbami behem dne: zapise odchod tady a prichod tam.
   Poloha se meri JEDNOU a porovna se s obema stavbami zvlast. */
function prechodForm() {
  const sm = mojeSmena();
  const tady = proj(sm.pid);
  const kam = workerProjectList().filter(it => it.p.id !== sm.pid);
  if (!kam.length) { toast('Není kam přejít — je jen jedna aktivní stavba'); return; }
  modal(`<h3>🔄 Přejít na jinou stavbu</h3>
    <div class="note" style="margin-top:0">Zapíšu <b>odchod</b> z ${esc((tady || {}).name || '—')}
      a rovnou <b>příchod</b> na vybranou stavbu. Poloha se ověří u obou.</div>
    <label>Kam jedeš</label>
    <select id="pr-kam" style="font-size:16px">
      ${kam.map(it => `<option value="${it.p.id}">${esc(it.p.name)}${it.dist != null ? ' · ' + fmtDist(it.dist) : it.p.gps ? '' : ' · bez GPS'}</option>`).join('')}
    </select>
    <div class="aprv"><button class="btn amber" onclick="workerPrechod()">🔄 Přejít</button>
    <button class="btn ghost" onclick="closeModal()">Zrušit</button></div>`);
}
async function workerPrechod() {
  const novePid = $('#pr-kam').value;
  const sm = mojeSmena();
  const zTady = proj(sm.pid), naTam = proj(novePid);
  if (!zTady || !naTam) { toast('Stavba nenalezena'); return; }
  closeModal();
  const fotoSlib = poriditSelfie({ kdo: fullName(S.me || {}), akce: 'Přechod', stavba: zTady.name + ' → ' + naTam.name });
  S.checking = 'Přechod'; render();
  const selfie = await fotoSlib;             // jedna fotka pro oba zaznamy
  /* Prechod je odchod + prichod v jednom — plati pro nej totez co pro ne:
     bez zive fotky a bez polohy (ma-li stavba GPS) se nezapise. Driv prosel
     i uplne bez fotky a bez polohy. */
  if (!selfie) { await oznam(selfieChybaText('Přechod')); S.checking = null; render(); return; }
  let pos = null, posErr = null;
  if (navigator.geolocation) { try { pos = await acquirePos(); } catch (e) { posErr = e; } }
  if (!pos && (zTady.gps || naTam.gps)) {
    await oznam(posErrText(posErr) + '\n\nBez polohy přechod zapsat nejde.\n\nZapni v telefonu polohu a povol ji Deníku, pak to zkus znovu. Když to nepůjde, ozvi se vedení — doplní ti to ručně.');
    S.checking = null; render(); return;
  }
  const odch = (pos && zTady.gps) ? haversine(pos.coords.latitude, pos.coords.longitude, zTady.gps.lat, zTady.gps.lng) : null;
  const prich = (pos && naTam.gps) ? haversine(pos.coords.latitude, pos.coords.longitude, naTam.gps.lat, naTam.gps.lng) : null;
  /* K odchylce se uklada i to, jak presne telefon meril — bez toho neslo
     poznat, jestli je 800 m podvod, nebo poloha odhadnuta z wifi. */
  const presnost = (pos && pos.coords && pos.coords.accuracy != null) ? Math.round(pos.coords.accuracy) : null;
  const spolecne = { userDocId: S.me ? S.me.id : '', userName: fullName(S.me || {}), authUid: S.authUser.uid,
    date: isoToday(), selfie: selfie ? selfie.nahled : null, selfieDriveId: null, ...selfiePuvod(selfie), manual: false, gpsPresnost: presnost,
    poloha: pos ? { lat: +pos.coords.latitude.toFixed(6), lng: +pos.coords.longitude.toFixed(6) } : null };
  try {
    // ID obou zaznamu vyrobi telefon — prechod tak projde i bez signalu.
    // Fotka je jedna spolecna, na Drive ji navazeme na zaznam odchodu.
    const refOdchod = db.collection('attendance').doc();
    const refPrichod = db.collection('attendance').doc();
    if (selfie) await zaraditSelfie(zTady, refOdchod.id, selfie, 'Prechod');
    refOdchod.set({ ...spolecne, akce: 'Odchod', pid: zTady.id, time: nowTime(), gps: odch, createdAt: FV() })
      .catch(e => console.warn('prechod odchod', e));
    await ukoncitPauzu(true);   // pauza patri ke stavbe, ze ktere odchazi
    refPrichod.set({ ...spolecne, akce: 'Příchod', pid: naTam.id, time: nowTime(), gps: prich, createdAt: FV() })
      .catch(e => console.warn('prechod prichod', e));
    S.workerProject = naTam.id;
    frontaOdeslat();
    toast('Přesun zapsán ✓ Jsi na stavbě ' + naTam.name + (selfie && !S.online ? ' · fotka se odešle, až bude signál' : ''));
  } catch (e) { toast('Přesun se nepovedl: ' + dbErrText(e)); }
  S.checking = null; render();
}

async function workerSubmit() {
  const txt = $('#wt').value.trim();
  /* Zapis ze stavby musi mit text I fotku (rozhodnuti Marca 29. 8.).
     Driv stacilo jedno z toho, takze vetsina zapisu chodila bez
     fotodokumentace. Vedeni ma vlastni formular bez teto podminky —
     doplnuje zapisy z kancelare, kde fotit neni co. */
  if (!txt) { toast('Napiš, co jste dnes dělali'); return; }
  if (!S.draftPhotos.length && !S.fsPick.size) { toast('📷 Přidej aspoň jednu fotku — bez ní zápis odeslat nejde'); return; }
  $('#w-save').disabled = true;
  /* Pocet osob pracovnik nezadava — kdo byl na stavbe, je videt z dochazky
     a rucni cislo bylo jen dalsi udaj, ktery mohl byt spatne. */
  await addEntry(S.workerProject, fullName(S.me || {}), txt, null);
  zapomen('wt');
  toast('Odesláno — čeká na schválení vedením ✓'); render();
}

/* ============ PORTÁL INVESTORA ============ */
function viewPortal() {
  if (S.portal === null) return '<div class="loading"><span class="spin" style="width:26px;height:26px"></span>Načítám portál…</div>';
  if (S.portal === false) return `<div class="login"><div class="lbox"><div class="lg">🏗 REKONSTRUKCE <em>VRÁNA</em></div><div class="ls">Portál nenalezen — zkontroluj odkaz, nebo se ozvi: ${CFG.firmContact}</div></div></div>`;
  const P = S.portal;
  // živá data projektu na portálu drží mirror v portals/{token} — základ (progress, milníky) se syncuje při schvalování; fallback: co je v portal docu
  return `
  <div class="topbar"><span class="logo">🏗 REKONSTRUKCE <em>VRÁNA</em> <span style="color:#8b98a5;font-weight:500">· Portál investora</span></span><span class="sp"></span></div>
  <div class="content"><main style="max-width:760px;margin:0 auto">
    <div class="hero">
      <div class="hm">Rekonstrukce pro: <b style="color:#fff">${esc(P.client || '')}</b></div>
      <h2 style="margin:3px 0 2px">${esc(P.address || P.name || '')}</h2>
      <div class="hm">${esc(P.type || '')}</div>
      ${/* Prubeh na portalu se pocita z milniku v mirroru — kdyz harmonogram neni,
          radek s procenty vubec neukazujeme (radsi nic nez lzive „Hotovo 0 %"). */''}
      ${(() => { const pr = projProgress(P), fz = projPhase(P); return pr != null
        ? `<div class="prog"><i style="width:${pr}%"></i></div><div class="hm">Hotovo ${pr} % ${fz ? '· fáze: ' + esc(fz) : ''} ${P.handover ? '· ' + esc(P.handover) : ''}</div>`
        : ((fz || P.handover) ? `<div class="hm">${fz ? 'fáze: ' + esc(fz) : ''}${fz && P.handover ? ' · ' : ''}${esc(P.handover || '')}</div>` : ''); })()}
    </div>
    ${(P.milestones || []).length ? `<div class="card">
      <h3>📅 Harmonogram</h3>
      ${/* Stav milniku na portalu se bere z postupu (milePct) — funguje i pro stara data bez „p". */''}
      ${etapySerazene(P.milestones).map(m => { const pc = milePct(m); const cls = pc === 100 ? 'done' : pc > 0 ? 'now' : 'next'; return `<div class="mile ${cls}"><div class="dot">${pc === 100 ? '✓' : pc > 0 ? '●' : ''}</div><div>${cls === 'now' ? '<b>' + esc(m.t) + ' — probíhá (' + pc + ' %)</b>' : esc(m.t)}${m.od && m.do ? ' <span class="muted" style="font-size:11px">' + fmtISO(m.od) + ' – ' + fmtISO(m.do) + '</span>' : (m.dur ? ' <span class="muted" style="font-size:11px">(' + esc(m.dur) + ')</span>' : '')}</div></div>`; }).join('')}
    </div>` : ''}
    ${S.portalDocs.length ? `<div class="card">
      <h3>📁 Dokumenty</h3>
      ${S.portalDocs.map(d => d.pripraveno
        ? `<div class="urow" style="cursor:pointer" onclick="portalDok('${d.id}')"><span>📄</span><b>${esc(d.title)}</b><span class="muted" style="margin-left:auto">zobrazit</span></div>`
        : `<div class="urow"><span>📄</span><b>${esc(d.title)}</b><span class="muted" style="margin-left:auto">připravuje se</span></div>`).join('')}
    </div>` : ''}
    <div class="card">
      <h3>📓 Průběh stavby <span class="muted" style="font-weight:400">— zápisy a fotky</span></h3>
      ${(() => {
        if (!S.portalFeed.length) return '<div class="empty">Zatím žádné zápisy.</div>';
        const vidi = S.portalFeed.slice(0, S.portalZobrazeno);
        const zbyva = S.portalFeed.length - vidi.length;
        return vidi.map((e, i) => `
        <div style="border:1px solid var(--line);border-radius:9px;padding:11px 13px;margin-bottom:9px">
          <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><b>${fmtISOFull(e.date)}</b>${i === 0 ? '<span class="badge b-ok">nové</span>' : ''}</div>
          <div style="margin-top:4px">${esc(e.client).replace(/\n/g, '<br>')}</div>
          ${(e.photos || []).length ? `<div class="photos">${e.photos.map(ph => `<div class="ph" onclick="otevritFotoPortal('${ph.fotoId || ''}','${jsAttr(ph.label)}',this)"><img src="${ph.thumb}"><small>${esc(ph.label || '')}</small></div>`).join('')}</div>` : ''}
        </div>`).join('')
        + (zbyva ? `<div class="aprv" style="justify-content:center">
            <button class="btn ghost sm" onclick="portalStarsi()">⤓ Ukázat starší zápisy <span class="muted">(zbývá ${zbyva})</span></button>
          </div>` : '');
      })()}
    </div>
    <div class="card">
      <h3>ℹ️ Vaše stavba</h3>
      <div class="kv"><span>Zhotovitel</span><span>${CFG.firmName}</span></div>
      <div class="kv"><span>Kontakt</span><span>${CFG.firmContact}</span></div>
    </div>
  </main></div>`;
}
/* Kazde tuknuti prida dalsi dvacitku. Sesypat vsechno najednou by na
   pulrocni stavbe znamenalo stovku zapisu i s fotkami — na mobilnich datech
   na stavbe pekne dlouhe ticho. */
function portalStarsi() {
  S.portalZobrazeno += 20;
  render();
}

/* ---- sync portal hlavičky při změně projektu ---- */
async function syncPortalHeader(p, tokZnamy) {
  /* tokZnamy: pri zakladani portalu je token cerstve zapsany a v pameti
     (S.portaly) jeste nemusi byt — posluchac dorazi az za chvili. */
  const tok = tokZnamy || tokenPortalu(p.id); // token je v admin-only /portaly (S2); bezi jen u admina s nactenym seznamem
  if (!tok) return;
  // Do mirroru jde prubeh i faze uz odvozene z harmonogramu (ne stary rucni
  // zapis) — portal pak nemuze ukazat jine cislo nez detail projektu.
  const r = msRecalc(p.milestones || [], p);
  /* Do portalu jde termin etapy (to investora zajima), ale NE pole „kdo".
     Portal cte kdokoli, kdo ma odkaz — je to jen token, zadne prihlaseni.
     Kdo na stavbe delá, je nase vec; investorovi do toho nic neni a ID lidi
     by se dala parovat s dalsimi daty. Proto se milniky pred zapisem
     prevypravi jen na pole, ktera ma videt. */
  const proPortal = etapySerazene(p.milestones || []).map(m => {
    const out = { t: m.t, p: typeof m.p === 'number' ? m.p : undefined, s: m.s };
    if (m.dur) out.dur = m.dur;
    if (m.od) out.od = m.od;
    if (m.do) out.do = m.do;
    Object.keys(out).forEach(k => { if (out[k] === undefined) delete out[k]; });
    return out;
  });
  await db.collection('portals').doc(tok).set({
    pid: p.id, client: p.client || '', name: p.name, address: p.address || '', type: p.type || '',
    progress: r.progress, phase: r.phase, handover: p.handover || '', milestones: proPortal
  }, { merge: true }).catch(() => {});
}
// automaticky syncuj portal hlavičky když se změní projekty (levné — jen při renderu adminů)
let _lastPortalSync = 0;
setInterval(() => {
  if (!S.meAuth || S.meAuth.role !== 'admin' || !S.online) return;
  if (Date.now() - _lastPortalSync < 60000) return;
  _lastPortalSync = Date.now();
  S.projects.filter(p => tokenPortalu(p.id)).forEach(p => syncPortalHeader(p));
}, 65000);

/* ============ VÝCHOZÍ DATA (pilot Pecka + Šaarová) ============ */
async function seedData() {
  /* Pojistka (S21): seed patri VYHRADNE do cerstve zalozeneho, prazdneho
     systemu. V ostrem provozu by zalozil druhou sadu uzivatelu s realnymi
     e-maily a sazbami — proto se pta primo databaze, ne pameti (ta ma jen
     30denni okno). Ucty vedeni se nepocitaji: to je prave ten clovek, ktery
     system zaklada. */
  try {
    const [us, att, ent] = await Promise.all([
      db.collection('users').get(),
      db.collection('attendance').limit(1).get(),
      db.collection('entries').limit(1).get()
    ]);
    const lide = us.docs.filter(d => !((d.data().typ || {}).kanc)).length;
    if (lide || att.size || ent.size) {
      const co = [];
      if (lide) co.push(lide + ' lidí mimo vedení');
      if (att.size) co.push('docházku');
      if (ent.size) co.push('zápisy v deníku');
      await oznam('Pilotní data nahrát nejde — systém se už používá.\n\nUž obsahuje ' + co.join(', ') + '.\n\n' +
        'Seed by založil druhou sadu uživatelů se stejnými e-maily a sazbami. Novou zakázku založ ručně v sekci Projekty.');
      return;
    }
  } catch (e) {
    await oznam('Nepodařilo se ověřit, jestli je systém prázdný (' + dbErrText(e) + ').\n\nBez toho se pilotní data nenahrávají — zkus to znovu s připojením.');
    return;
  }
  if (!await potvrd('Nahrát výchozí data pilotních zakázek (Pecka CN20260055, Šaarová CN20260060)?')) return;
  const batchAdd = async (col, data) => (await db.collection(col).add(data)).id;
  const pecka = await batchAdd('projects', {
    kod: '020', cn: 'CN20260055', client: 'Štěpán Pecka', name: 'Novodvorská - Pecka', address: 'Novodvorská 413/135, Praha 4',
    type: 'Kompletní rekonstrukce · 3+kk panelák, 70 m²', resp: 'Zdeno Balúch', stav: 'Realizace', phase: 'Kompletace a montáže zařízení', progress: 79, // = prumer milniku niz
    active: true, gps: { lat: 50.0236914, lng: 14.4368684, tol: 100 }, handover: 'plán předání 24. 7. 2026', driveFolderId: '',
    milestones: [{ t: 'Přípravné práce, demontáže', s: 'done', p: 100 }, { t: 'SDK konstrukce, elektro, ZTI, VZT', s: 'done', p: 100 }, { t: 'Obklady, dlažba, hydroizolace', s: 'done', p: 100 }, { t: 'Nivelace a pokládka vinylu', s: 'done', p: 100 }, { t: 'Malování', s: 'done', p: 100 }, { t: 'Kompletace a montáže zařízení', s: 'now', p: 50 }, { t: 'Úklid a předání', s: 'next', p: 0 }], createdAt: FV()
  });
  const saarova = await batchAdd('projects', {
    kod: '028', cn: 'CN20260060', client: 'Šárka Šaarová', name: 'V Předpolí - Šaarová', address: 'V Předpolí 1472/27, Praha 10',
    type: 'Komplet reko · činžovní dům', resp: 'Zdeno Balúch', stav: 'Realizace', phase: 'Elektro a ZTI — hrubé rozvody', progress: 30, // = prumer milniku niz
    active: true, gps: { lat: 50.0712, lng: 14.4990, tol: 100 }, handover: 'dle harmonogramu', driveFolderId: '',
    milestones: [{ t: 'Přípravné práce, demontáže', s: 'done', p: 100 }, { t: 'Elektro a ZTI — hrubé rozvody', s: 'now', p: 50 }, { t: 'SDK konstrukce', s: 'next', p: 0 }, { t: 'Obklady, dlažba', s: 'next', p: 0 }, { t: 'Podlahy, malování, kompletace', s: 'next', p: 0 }], createdAt: FV()
  });
  const U = [
    { jmeno: 'Ruslan', prijmeni: 'Gorbunov', email: 'gorbunovruslan430@gmail.com', typ: { kanc: 0, teren: 1, inv: 0, sub: 0 }, role: 'Vedoucí party Ruslan', sazba: { h: 300 } },
    { jmeno: 'Vasyl', prijmeni: 'Fedorin', email: 'vasilfedorin0@gmail.com', typ: { kanc: 0, teren: 1, inv: 0, sub: 0 }, role: '', sazba: { h: 275, c: 230 } },
    { jmeno: 'Oleg', prijmeni: 'Starostag', email: 'olegstarostak570@gmail.com', typ: { kanc: 0, teren: 1, inv: 0, sub: 0 }, role: '' },
    { jmeno: 'Lukáš', prijmeni: 'Poštolka', email: 'postolin@gmail.com', typ: { kanc: 0, teren: 0, inv: 0, sub: 1 }, role: 'Subdodavatel — elektro' },
    { jmeno: 'Marek', prijmeni: 'Valečko', email: 'marekvalecko@seznam.cz', typ: { kanc: 0, teren: 0, inv: 0, sub: 1 }, role: 'Subdodavatel — voda / topení' },
    { jmeno: 'DS', prijmeni: 'Podlahy', email: 'dspodlahy@email.cz', typ: { kanc: 0, teren: 0, inv: 0, sub: 1 }, role: 'Subdodavatel — podlahy' },
    { jmeno: 'David', prijmeni: 'Falat', email: 'falyn.ji@seznam.cz', typ: { kanc: 1, teren: 1, inv: 0, sub: 0 }, role: 'Vedoucí projektu' },
    { jmeno: 'Štěpán', prijmeni: 'Pecka', email: 'stepan.pecka@seznam.cz', typ: { kanc: 0, teren: 0, inv: 1, sub: 0 }, role: 'Investor (Novodvorská)' },
    { jmeno: 'Šárka', prijmeni: 'Šaarová', email: 'saarovas@seznam.cz', typ: { kanc: 0, teren: 0, inv: 1, sub: 0 }, role: 'Investor (V Předpolí)' }
  ];
  for (const u of U) {
    /* email jde do admin-only /kontakty, ne do /users (S4) */
    const { sazba, email, ...rest } = u;
    const id = await batchAdd('users', { ...rest, active: true, createdAt: FV() });
    if (sazba) await db.collection('sazby').doc(id).set(sazba);
    if (email) await db.collection('kontakty').doc(id).set({ email, tel: '' });
  }
  await batchAdd('tasks', { title: 'Krytka tlačítka WC — dovézt a domontovat', pid: pecka, resp: 'Marek Valečko', created: isoToday(), term: shiftISO(isoToday(), 1), stav: 'nove', res: ['Marek Valečko'], src: 'z deníku', createdAt: FV() });
  await batchAdd('tasks', { title: 'Fotodokumentace pro předání (Pecka)', pid: pecka, resp: 'David Falat', created: isoToday(), term: shiftISO(isoToday(), 4), stav: 'nove', res: ['David Falat'], createdAt: FV() });
  await batchAdd('tasks', { title: 'Konzultace: hliníkové vedení v ložnici → nacenit vícepráci', pid: saarova, resp: 'Zdeno Balúch', created: isoToday(), term: shiftISO(isoToday(), 2), stav: 'nove', res: ['Zdeno Balúch', 'Lukáš Poštolka'], src: 'z deníku', createdAt: FV() });
  toast('Výchozí data nahrána ✓ (2 projekty, ' + U.length + ' uživatelů)');
}
/* tlačítko seed na nástěnce, když je systém opravdu prázdný.
   POZOR (S21): nestačí „nemá projekty" — v ostrém systému může vedení
   smazat poslední zakázku, a přitom tam jsou lidi a docházka. Proto se
   ukáže, jen když kromě vedení nikdo neexistuje. Vlastní seedData si to
   ještě jednou ověří přímo v databázi. */
const _origNastenkaPrehled = nastenkaPrehled;
nastenkaPrehled = function () {
  const lideMimoVedeni = S.users.filter(u => !(u.typ || {}).kanc).length;
  if (!S.projects.length && !lideMimoVedeni) return `<main><div class="card"><div class="empty">👋 Systém je prázdný.<br><br>
    <button class="btn amber" onclick="seedData()">📦 Nahrát pilotní zakázky (Pecka + Šaarová)</button>
    <span class="muted" style="display:block;margin-top:8px">nebo založ projekt ručně v sekci Projekty</span></div></div></main>`;
  return _origNastenkaPrehled();
};

/* ============ INIT ============ */
if (CONFIGURED) {
  if (S.portalToken) { startPortal(); render(); }
  else { initAuth(); frontaSpocitat().then(() => frontaOdeslat()); }
} else { render(); }
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then(hlidatAktualizace).catch(() => {});
  });
}
/* Majak verze bezi VZDY — i bez service workeru a i na http (lokalni
   nahled). Service worker vyse je jen doprava; o tom, ze existuje nova
   verze, rozhoduje verze.txt. */
window.addEventListener('load', () => {
  setTimeout(zkontrolujVerzi, 3000);
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:') {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) zkontrolujVerzi(); });
    setInterval(zkontrolujVerzi, 10 * 60 * 1000);
  }
});

