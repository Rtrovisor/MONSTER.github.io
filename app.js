/* VOLTIO — contador de latas. Todo se guarda en el propio móvil:
   - historial y ajustes en localStorage
   - fotos en IndexedDB (solo si el ajuste está activado) */
(() => {
  'use strict';

  // ------------------------------------------------------------------ datos base
  const LS_KEY = 'voltio.v1';
  // caf = mg cafeína / 100 ml · sug = g azúcar / 100 ml · kcal / 100 ml (valores aproximados, editables)
  // Colores reales del cuerpo de la lata (los mismos que usa el servidor en server/app/sabores.py)
  const DEFAULT_FLAVORS = [
    { id: 'original', name: 'Original',        color: '#1b1d1c', caf: 32, sug: 11,  kcal: 47 },
    { id: 'ultra-white', name: 'Ultra White',  color: '#e9eaec', caf: 32, sug: 0,   kcal: 2 },
    { id: 'ultra-paradise', name: 'Ultra Paradise', color: '#8cc63f', caf: 32, sug: 0, kcal: 2 },
    { id: 'mango-loco', name: 'Mango Loco',    color: '#3fb7e0', caf: 32, sug: 12,  kcal: 50 },
    { id: 'pipeline', name: 'Pipeline Punch',  color: '#f0708a', caf: 32, sug: 11,  kcal: 47 },
    { id: 'ultra-violet', name: 'Ultra Violet', color: '#6a4bc4', caf: 32, sug: 0,  kcal: 2 },
    { id: 'ultra-blue', name: 'Ultra Blue',    color: '#4f9fe0', caf: 32, sug: 0,   kcal: 2 },
    { id: 'ultra-red', name: 'Ultra Red',      color: '#da3a44', caf: 32, sug: 0,   kcal: 2 },
    { id: 'ultra-gold', name: 'Ultra Gold',    color: '#f0c450', caf: 32, sug: 0,   kcal: 2 },
    { id: 'khaotic', name: 'Khaotic',          color: '#f08a2c', caf: 32, sug: 11,  kcal: 47 },
    { id: 'zero', name: 'Zero',                color: '#16222e', caf: 32, sug: 0,   kcal: 2 },
    { id: 'zero-sugar', name: 'Zero Sugar',    color: '#1c1f1c', caf: 32, sug: 0,   kcal: 2 },
  ];
  // Colores por defecto de versiones anteriores: si siguen sin tocar, se cambian por los reales.
  // Zero: es la Absolutely Zero española (negra con la M azul); Ultra Gold: la Golden Pineapple (dorado pálido).
  const OLD_DEFAULT_COLORS = {
    original: ['#46c43c'], 'ultra-white': ['#e8edf2'], 'ultra-paradise': ['#a6e36b'], 'mango-loco': ['#ffb21f'],
    pipeline: ['#ff5fa2'], 'ultra-violet': ['#8b5cf6'], 'ultra-blue': ['#4fb3ff'], 'ultra-red': ['#ff4d5e', '#e0303f', '#d22b3c'],
    'ultra-gold': ['#d9a63a', '#d2a64a', '#d6a531'], khaotic: ['#ff7a1a'], zero: ['#2a2a2e', '#202124'],
  };
  const DEFAULT_SETTINGS = {
    savePhotos: true, downloadPhotos: false, detect: true, quality: 'mid',
    price: 2, ml: 500, limit: 400, haptics: true,
  };

  const state = load();
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(LS_KEY));
      if (s && Array.isArray(s.entries)) {
        return {
          entries: s.entries,
          flavors: Array.isArray(s.flavors) && s.flavors.length ? s.flavors : DEFAULT_FLAVORS.slice(),
          settings: { ...DEFAULT_SETTINGS, ...(s.settings || {}) },
          selected: s.selected || 'original',
        };
      }
    } catch (e) { /* datos corruptos: empezamos limpio */ }
    return { entries: [], flavors: DEFAULT_FLAVORS.slice(), settings: { ...DEFAULT_SETTINGS }, selected: 'original' };
  }
  function save() { localStorage.setItem(LS_KEY, JSON.stringify(state)); }

  // Colores reales: cambia los que siguen con el valor por defecto antiguo (sabores y latas ya contadas)
  (function migrateColors() {
    let changed = false;
    const now = Date.now();
    const real = id => DEFAULT_FLAVORS.find(d => d.id === id)?.color;
    for (const f of state.flavors) {
      if (OLD_DEFAULT_COLORS[f.id]?.includes((f.color || '').toLowerCase())) { f.color = real(f.id); f.updated_at = now; changed = true; }
    }
    for (const e of state.entries) {
      if (OLD_DEFAULT_COLORS[e.flavor]?.includes((e.color || '').toLowerCase())) { e.color = real(e.flavor); e.updated_at = now; changed = true; }
    }
    if (changed) save();
  })();

  // ------------------------------------------------------------------ IndexedDB (fotos)
  const db = (() => {
    let p;
    const open = () => p || (p = new Promise((res, rej) => {
      const r = indexedDB.open('voltio-photos', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('photos');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
    const tx = async (mode, fn) => {
      const d = await open();
      return new Promise((res, rej) => {
        const t = d.transaction('photos', mode);
        const out = fn(t.objectStore('photos'));
        t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
        t.onerror = () => rej(t.error);
      });
    };
    return {
      put: (k, v) => tx('readwrite', s => s.put(v, k)),
      get: k => tx('readonly', s => s.get(k)),
      del: k => tx('readwrite', s => s.delete(k)),
      clear: () => tx('readwrite', s => s.clear()),
      keys: () => tx('readonly', s => s.getAllKeys()),
    };
  })();

  // ------------------------------------------------------------------ utilidades
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const pad = n => String(n).padStart(2, '0');
  const dayKey = d => { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const startOfDay = d => { d = new Date(d); d.setHours(0, 0, 0, 0); return d; };
  const addDays = (d, n) => { d = new Date(d); d.setDate(d.getDate() + n); return d; };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const eur = n => n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  const fmt = (n, d = 0) => n.toLocaleString('es-ES', { maximumFractionDigits: d, minimumFractionDigits: 0 });
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const timeStr = ts => new Date(ts).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  const WD = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
  const WD_LONG = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
  const wdIdx = d => (new Date(d).getDay() + 6) % 7; // lunes = 0
  const flavorById = id => state.flavors.find(f => f.id === id);
  const vibrate = ms => { if (state.settings.haptics && navigator.vibrate) navigator.vibrate(ms); };

  // ------------------------------------------------------------------ SERVIDOR (opcional)
  // Sin URL configurada todo funciona como siempre, solo en el móvil. Con servidor:
  // los cambios se guardan primero en local y se apuntan en una cola (outbox) que se sube
  // cuando hay conexión. Cada cambio lleva updated_at: si dos móviles tocan lo mismo, gana el último.
  const SYNC_KEY = 'voltio.sync';
  const SYNCED_SETTINGS = ['price', 'ml', 'limit'];
  const srv = (() => {
    let s;
    try { s = JSON.parse(localStorage.getItem(SYNC_KEY)) || {}; } catch { s = {}; }
    s = { url: '', token: '', since: 0, lastOk: 0, lastErr: '', settingsTs: {}, ...s };
    s.outbox = { entries: {}, flavors: {}, settings: {}, photos: [], photoDel: [], confirms: [], ...(s.outbox || {}) };
    return s;
  })();
  const saveSrv = () => localStorage.setItem(SYNC_KEY, JSON.stringify(srv));
  const hasServer = () => !!(srv.url && srv.token);
  const apiURL = p => srv.url.replace(/\/+$/, '') + '/api/' + p;

  async function api(path, { method = 'GET', body, timeout = 15000, raw = false } = {}) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const headers = { Authorization: 'Bearer ' + srv.token };
      if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
      const r = await fetch(apiURL(path), { method, body, headers, signal: ctl.signal, cache: 'no-store' });
      if (!r.ok) { const e = new Error(r.status === 401 ? 'Token incorrecto' : `Error ${r.status}`); e.status = r.status; throw e; }
      return raw ? r : r.json();
    } finally { clearTimeout(t); }
  }

  // --- marcar cambios para subir
  const outboxCount = () => {
    const o = srv.outbox;
    return Object.keys(o.entries).length + Object.keys(o.flavors).length + Object.keys(o.settings).length + o.photos.length + o.photoDel.length + o.confirms.length;
  };
  const toServerEntry = e => ({ ...e, photo_id: e.photo || null, deleted: e.deleted ? 1 : 0 });
  function markEntries(list) {
    if (!hasServer()) return;
    const now = Date.now();
    for (const e of list) { e.updated_at = Math.max(now, (e.updated_at || 0) + 1); srv.outbox.entries[e.id] = toServerEntry(e); }
    saveSrv(); scheduleSync();
  }
  function markEntryDeleted(e) {
    if (!hasServer()) return;
    srv.outbox.entries[e.id] = { ...toServerEntry(e), deleted: 1, updated_at: Math.max(Date.now(), (e.updated_at || 0) + 1) };
    saveSrv(); scheduleSync();
  }
  function markFlavor(f, deleted = false) {
    if (!hasServer()) return;
    f.updated_at = Math.max(Date.now(), (f.updated_at || 0) + 1);
    srv.outbox.flavors[f.id] = { ...f, pos: state.flavors.indexOf(f), deleted: deleted ? 1 : 0 };
    saveSrv(); scheduleSync();
  }
  function markSettings() {
    if (!hasServer()) return;
    const now = Date.now();
    for (const k of SYNCED_SETTINGS) {
      srv.outbox.settings[k] = { value: state.settings[k], updated_at: now };
      srv.settingsTs[k] = now;
    }
    saveSrv(); scheduleSync();
  }
  function queuePhoto(id) {
    if (!hasServer() || srv.outbox.photos.includes(id)) return;
    srv.outbox.photos.push(id); saveSrv(); scheduleSync();
  }
  function queuePhotoDelete(id) {
    if (!hasServer()) return;
    srv.outbox.photos = srv.outbox.photos.filter(x => x !== id);
    if (!srv.outbox.photoDel.includes(id)) srv.outbox.photoDel.push(id);
    saveSrv(); scheduleSync();
  }

  // --- subir y bajar
  let syncT = null, syncing = null;
  function scheduleSync(ms = 1200) { if (!hasServer()) return; clearTimeout(syncT); syncT = setTimeout(syncNow, ms); }

  async function syncNow() {
    if (!hasServer()) return false;
    if (syncing) return syncing;
    syncing = (async () => {
      try {
        const o = srv.outbox;
        // 1) fotos (antes que los datos que las nombran y que los «aprende de esta foto»)
        for (const id of [...o.photos]) {
          const blob = await db.get(id).catch(() => null);
          if (blob) {
            const fd = new FormData(); fd.append('file', blob, id + '.jpg'); fd.append('id', id);
            await api('photos', { method: 'POST', body: fd, timeout: 60000 });
          }
          o.photos = o.photos.filter(x => x !== id); saveSrv();
        }
        for (const id of [...o.photoDel]) {
          await api('photos/' + encodeURIComponent(id), { method: 'DELETE' }).catch(e => { if (e.status !== 404) throw e; });
          o.photoDel = o.photoDel.filter(x => x !== id); saveSrv();
        }
        // 2) datos
        const sent = { entries: { ...o.entries }, flavors: { ...o.flavors }, settings: { ...o.settings } };
        if (Object.keys(sent.entries).length + Object.keys(sent.flavors).length + Object.keys(sent.settings).length) {
          await api('sync', { method: 'POST', body: { entries: Object.values(sent.entries), flavors: Object.values(sent.flavors), settings: sent.settings }, timeout: 30000 });
          // quita de la cola solo lo enviado que no ha vuelto a cambiar mientras tanto
          for (const k of ['entries', 'flavors', 'settings'])
            for (const [id, v] of Object.entries(sent[k])) if (o[k][id] === v) delete o[k][id];
          saveSrv();
        }
        // 3) lo que el servidor aprende de las fotos confirmadas
        for (const c of [...o.confirms]) {
          await api('recognize/confirm', { method: 'POST', body: c }).catch(e => { if (e.status !== 404) throw e; });
          o.confirms = o.confirms.filter(x => x !== c); saveSrv();
        }
        // 4) bajar cambios de otros dispositivos
        const d = await api('sync?since=' + (srv.since || 0), { timeout: 30000 });
        if (mergeRemote(d)) { save(); rerender(); }
        srv.since = d.now; srv.lastOk = Date.now(); srv.lastErr = ''; saveSrv();
        return true;
      } catch (e) {
        srv.lastErr = e.name === 'AbortError' ? 'sin respuesta' : (!e.status ? 'sin red' : e.message); saveSrv();
        return false;
      } finally {
        syncing = null;
        if (current === 'settings') renderServerStatus();
      }
    })();
    return syncing;
  }

  function mergeRemote(d) {
    let changed = false;
    const pend = srv.outbox;
    for (const r of d.entries || []) {
      if (pend.entries[r.id]) continue;                // tengo un cambio local sin subir: gana al subirlo
      const i = state.entries.findIndex(e => e.id === r.id);
      const local = i >= 0 ? state.entries[i] : null;
      if (local && (local.updated_at || 0) >= r.updated_at) continue;
      if (r.deleted) { if (local) { state.entries.splice(i, 1); changed = true; } continue; }
      const e = { id: r.id, ts: r.ts, ml: r.ml, price: r.price, flavor: r.flavor, name: r.name, color: r.color,
                  caf: r.caf, sug: r.sug, kcal: r.kcal, photo: r.photo_id || null, updated_at: r.updated_at };
      if (local) state.entries[i] = e; else state.entries.push(e);
      changed = true;
    }
    for (const r of d.flavors || []) {
      if (pend.flavors[r.id]) continue;
      const i = state.flavors.findIndex(f => f.id === r.id);
      const local = i >= 0 ? state.flavors[i] : null;
      if (local && (local.updated_at || 0) >= r.updated_at) continue;
      if (r.deleted) { if (local && state.flavors.length > 1) { state.flavors.splice(i, 1); changed = true; } continue; }
      const f = { id: r.id, name: r.name, color: r.color, caf: r.caf, sug: r.sug, kcal: r.kcal, updated_at: r.updated_at };
      if (local) state.flavors[i] = f; else state.flavors.push(f);
      changed = true;
    }
    for (const [k, v] of Object.entries(d.settings || {})) {
      if (!SYNCED_SETTINGS.includes(k) || pend.settings[k] || (srv.settingsTs[k] || 0) >= v.updated_at) continue;
      state.settings[k] = v.value; srv.settingsTs[k] = v.updated_at; changed = true;
    }
    return changed;
  }
  function rerender() {
    if (current === 'count') renderCount();
    else if (current === 'stats') renderStats();
    else if (current === 'gallery') renderGallery();
    else if (current === 'settings') renderSettings();
  }

  // Sube todo lo local (latas, sabores, ajustes y fotos). Los id son únicos: no se duplica nada.
  async function uploadLocal() {
    const now = Date.now();
    for (const e of state.entries) { if (!e.updated_at) e.updated_at = e.ts || now; srv.outbox.entries[e.id] = toServerEntry(e); }
    state.flavors.forEach((f, i) => { if (!f.updated_at) f.updated_at = now; srv.outbox.flavors[f.id] = { ...f, pos: i, deleted: 0 }; });
    for (const k of SYNCED_SETTINGS) { srv.outbox.settings[k] = { value: state.settings[k], updated_at: now }; srv.settingsTs[k] = now; }
    const keys = await db.keys().catch(() => []);
    for (const k of keys) if (!srv.outbox.photos.includes(k)) srv.outbox.photos.push(k);
    save(); saveSrv();
    return syncNow();
  }

  // Foto desde el servidor (miniatura o completa) cuando no está en este móvil
  const remoteBlobs = new Map();
  async function remotePhoto(id, w = 0) {
    if (!hasServer()) return null;
    const key = id + ':' + w;
    if (remoteBlobs.has(key)) return remoteBlobs.get(key);
    const p = api('photos/' + encodeURIComponent(id) + (w ? '?w=' + w : ''), { raw: true, timeout: 20000 })
      .then(r => r.blob()).catch(() => { remoteBlobs.delete(key); return null; });
    remoteBlobs.set(key, p);
    return p;
  }

  // Precio a 2 € (una vez por dispositivo): todas las latas guardadas y el precio por defecto.
  // updated_at nuevo para que el cambio gane y llegue a los demás dispositivos.
  if (!localStorage.getItem('voltio.mig.price2')) {
    const viejas = state.entries.filter(e => e.price !== 2);
    viejas.forEach(e => { e.price = 2; e.updated_at = Date.now(); });
    if (state.settings.price === 1.65) state.settings.price = 2;
    save(); markEntries(viejas); markSettings();
    localStorage.setItem('voltio.mig.price2', '1');
  }
  // Sabores por defecto nuevos (Zero Sugar): se añaden una vez; si luego lo quitas, no vuelve
  if (!localStorage.getItem('psst.mig.zerosugar')) {
    const nuevo = DEFAULT_FLAVORS.find(f => f.id === 'zero-sugar');
    if (!flavorById('zero-sugar')) { const f = { ...nuevo, updated_at: Date.now() }; state.flavors.push(f); save(); markFlavor(f); }
    localStorage.setItem('psst.mig.zerosugar', '1');
  }
  // Límite recomendado de cafeína: 400 mg (una vez por dispositivo)
  if (!localStorage.getItem('psst.mig.limit400')) {
    if (+state.settings.limit !== 400) { state.settings.limit = 400; save(); markSettings(); }
    localStorage.setItem('psst.mig.limit400', '1');
  }
  window.addEventListener('online', () => scheduleSync(300));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(300); });
  setInterval(() => { if (!document.hidden) scheduleSync(0); }, 60000);

  // ------------------------------------------------------------------ alta / baja
  function makeEntry(flavor, ts = Date.now()) {
    const ml = +state.settings.ml;
    return {
      id: uid(), ts, ml, price: +state.settings.price,
      flavor: flavor.id, name: flavor.name, color: flavor.color,
      caf: Math.round(flavor.caf * ml / 100),
      sug: +(flavor.sug * ml / 100).toFixed(1),
      kcal: Math.round((flavor.kcal ?? (flavor.sug * 4)) * ml / 100),
      photo: null, updated_at: ts,
    };
  }
  let lastAdded = [];
  function addEntries(list) {
    state.entries.push(...list);
    save();
    markEntries(list);
    lastAdded = list;
    if (current !== 'count') go('count');
    renderCount(true);
    pourFx(liquid(list[0].flavor, list[0].color));
    toast(list.length > 1 ? `+${list.length} ${list[0].name}` : `+1 ${list[0].name}`, true);
  }
  async function removeEntry(id) {
    const i = state.entries.findIndex(e => e.id === id);
    if (i < 0) return;
    const [e] = state.entries.splice(i, 1);
    save();
    markEntryDeleted(e);
    if (e.photo && !state.entries.some(x => x.photo === e.photo)) { await db.del(e.photo).catch(() => {}); queuePhotoDelete(e.photo); }
  }

  // ------------------------------------------------------------------ navegación
  let current = 'count';
  function go(view, scrollTo) {
    current = view;
    $$('.view').forEach(v => v.classList.toggle('active', v.dataset.view === view));
    $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === view));
    $('#tabs').style.setProperty('--i', ['count', 'stats', 'gallery', 'settings'].indexOf(view));
    window.scrollTo({ top: 0 });
    if (view === 'count') renderCount();
    if (view === 'stats') renderStats();
    if (view === 'gallery') renderGallery();
    if (view === 'settings') renderSettings();
    if (scrollTo) setTimeout(() => document.getElementById(scrollTo)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }
  $('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(b.dataset.tab); });
  document.addEventListener('click', e => { const g = e.target.closest('[data-goto]'); if (g) go(g.dataset.goto, g.dataset.scroll); });

  // ------------------------------------------------------------------ pantalla CONTAR: el bote
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function chipHTML(f, on, tag) {
    return `<button class="chip${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-id="${esc(f.id)}" style="--c:${esc(liquid(f.id, f.color))}"><span class="dot"></span>${esc(f.name)}${tag ? `<span class="tag">${tag}</span>` : ''}</button>`;
  }
  // color del «líquido» de cada sabor (el de la lata real suele ser negro o muy oscuro)
  const LIQ = { original: '#5fe04a', zero: '#56b8ff', 'zero-sugar': '#a6ff5c', 'ultra-white': '#e6edf6', 'ultra-paradise': '#9be05a', 'mango-loco': '#3fc1ec', pipeline: '#ff7d97',
    'ultra-violet': '#8d6bff', 'ultra-blue': '#4fa8ff', 'ultra-red': '#ff5560', 'ultra-gold': '#ffd166', khaotic: '#ff9a3c' };
  function liquid(id, color) {
    if (LIQ[id]) return LIQ[id];
    try { const [h, s, l] = rgb2hsl(...hex2rgb(color || '#5671ff')); return l < .32 ? `hsl(${h.toFixed(0)} ${Math.max(s * 100, 60).toFixed(0)}% 58%)` : color; }
    catch { return '#5671ff'; }
  }
  const isLight = c => { try { return rgb2hsl(...hex2rgb(c))[2] > .78; } catch { return false; } };

  function streakDays() {
    const days = new Set(state.entries.map(e => dayKey(e.ts)));
    let d = startOfDay(new Date());
    if (!days.has(dayKey(d))) d = addDays(d, -1);
    let n = 0;
    while (days.has(dayKey(d))) { n++; d = addDays(d, -1); }
    return n;
  }
  const thumbURLs = new Map();
  async function thumbURL(photoId) {
    if (thumbURLs.has(photoId)) return thumbURLs.get(photoId);
    const blob = (await db.get(photoId).catch(() => null)) || (await remotePhoto(photoId, 256));
    if (!blob) return null;
    const u = URL.createObjectURL(blob);
    thumbURLs.set(photoId, u);
    return u;
  }
  function bestPrevDay(today) {
    const c = {};
    for (const e of state.entries) { const k = dayKey(e.ts); if (k !== today) c[k] = (c[k] || 0) + 1; }
    return Math.max(0, ...Object.values(c));
  }
  const restart = (el, cls) => { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };

  // número grande: entra con muelle, el anterior sale hacia arriba
  function setNum(v, anim) {
    const box = $('#numbox'), old = box.querySelector('.num:not(.nout)');
    const cls = 'num' + (v >= 100 ? ' three' : v >= 10 ? ' two' : '');
    if (!anim || reducedMotion()) { if (old) { old.className = cls; old.textContent = v; } return; }
    if (old) { old.removeAttribute('id'); old.classList.add('nout'); setTimeout(() => old.remove(), 300); }
    const s = document.createElement('span'); s.className = cls + ' nin'; s.id = 'todayCount'; s.textContent = v; box.append(s);
  }

  // Siseo «psst» sintetizado
  let actx;
  function hiss() {
    if (!state.settings.haptics) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      const sr = actx.sampleRate, len = Math.floor(sr * .34), buf = actx.createBuffer(1, len, sr), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = actx.createBufferSource(); src.buffer = buf;
      const bp = actx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 5200; bp.Q.value = .8;
      const g = actx.createGain(), t = actx.currentTime;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.2, t + .012); g.gain.linearRampToValueAtTime(.06, t + .05);
      g.gain.linearRampToValueAtTime(.15, t + .09); g.gain.setValueAtTime(.15, t + .26); g.gain.linearRampToValueAtTime(0, t + .29);
      src.connect(bp).connect(g).connect(actx.destination); src.start(t); src.stop(t + .34);
    } catch { /* sin audio */ }
  }
  // spray de partículas desde (x,y) en cono hacia dir
  function spray(x, y, colors, count, dir, spread = 1.1, dist = 220) {
    if (reducedMotion()) return;
    for (let i = 0; i < count; i++) {
      const p = document.createElement('i'), a = dir + (Math.random() - .5) * spread, d = dist * (.35 + Math.random() * .75), big = Math.random() < .18;
      p.className = 'sp' + (big ? ' mist' : '');
      p.style.cssText = `left:${x}px;top:${y}px;background:${colors[i % colors.length]};--tx:${Math.cos(a) * d}px;--ty:${Math.sin(a) * d}px;--s:${big ? 2.6 : .35 + Math.random() * 1.1};animation-delay:${Math.random() * 90 | 0}ms`;
      document.body.append(p); setTimeout(() => p.remove(), 1300);
    }
  }
  // la lata del botón sale volando y cae dentro del bote
  function flyCan(done) {
    const m = $('#addMini'), can = $('#can');
    if (reducedMotion() || current !== 'count') return done();
    const r = m.getBoundingClientRect(), g = can.getBoundingClientRect();
    const f = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    f.setAttribute('class', 'flyer'); f.setAttribute('viewBox', '0 0 30 48'); f.innerHTML = '<use href="#lata"/>';
    f.style.left = r.left + 'px'; f.style.top = r.top + 'px'; document.body.append(f);
    $('#btnAdd').classList.add('empty');
    const dx = g.left + g.width / 2 - r.left - 16, dy = g.top - r.top - 30;
    f.animate([
      { transform: 'translate(0,0) rotate(-12deg) scale(1)' },
      { transform: `translate(${dx * .5}px,${dy * .55 - 50}px) rotate(70deg) scale(2.3)`, offset: .45 },
      { transform: `translate(${dx}px,${dy - 30}px) rotate(150deg) scale(1.8)`, offset: .8 },
      { transform: `translate(${dx}px,${dy + 10}px) rotate(180deg) scale(.9)`, opacity: 0 },
    ], { duration: 620, easing: 'cubic-bezier(.3,.1,.3,1)' }).onfinish = () => {
      f.remove(); done(); setTimeout(() => $('#btnAdd').classList.remove('empty'), 150);
    };
  }
  // efecto al caer la lata: chorro, chapoteo, spray, «psst», vibración
  function pourFx(color) {
    vibrate([8, 30, 6, 16, 40]); hiss();
    const can = $('#can');
    $('#stream').style.background = `linear-gradient(${color},${color})`; restart($('#stream'), 'go');
    restart($('#surface'), 'splash');
    if (can.classList.contains('over')) restart(can, 'wob');
    if (current !== 'count') return;
    const g = can.getBoundingClientRect(), ac = getComputedStyle(document.documentElement).getPropertyValue('--ac').trim();
    spray(g.left + g.width / 2, g.top + 10, [color, '#ffffff', ac, color], 40, -Math.PI / 2, 1.5, 200);
    if (reducedMotion()) return;
    const p = document.createElement('div'); p.className = 'psst'; p.textContent = 'psst';
    p.style.left = (g.left + 10) + 'px'; p.style.top = (g.top - 10) + 'px'; document.body.append(p); setTimeout(() => p.remove(), 1000);
  }

  // bubbles y marcas del bote (una vez)
  for (let i = 0; i < 10; i++) {
    const b = document.createElement('i'); b.className = 'bub';
    b.style.cssText = `left:${24 + Math.random() * 110}px;--z:${4 + Math.random() * 8}px;--t:${3 + Math.random() * 4}s;--dl:${-Math.random() * 6}s;--x:${(Math.random() - .5) * 30}px`;
    $('#bubs').append(b);
  }
  WD.forEach((d, i) => { const b = document.createElement('div'); b.className = 'bar'; b.innerHTML = `<i></i>${d}`; $('#wkBars').append(b); });

  // mode: '' | 'new' (cae la última) | 'intro' (caen todas en cadena)
  function renderCount(bump, intro) {
    const now = new Date(), today = dayKey(now);
    const todays = state.entries.filter(e => dayKey(e.ts) === today).sort((a, b) => a.ts - b.ts);
    const caf = todays.reduce((s, e) => s + e.caf, 0), money = todays.reduce((s, e) => s + e.price, 0);
    const limit = +state.settings.limit || 400, n = todays.length, over = caf > limit;
    if (!flavorById(state.selected)) state.selected = state.flavors[0]?.id;

    setNum(n, bump);
    document.body.classList.toggle('isover', over);
    const last = todays[n - 1];
    const fsel = flavorById(state.selected) || state.flavors[0];
    const perCan = fsel ? Math.max(1, Math.round(fsel.caf * (+state.settings.ml || 500) / 100)) : 160;
    const q = Math.floor((limit - caf) / perCan);
    $('#todaySub').innerHTML = over ? `<b>${fmt(caf)} mg</b> de ${fmt(limit)} recomendados · te has pasado`
      : `<b>${fmt(caf)} mg</b> de ${fmt(limit)} recomendados` + (q > 0 ? ` · ${q === 1 ? 'cabe&nbsp;1&nbsp;más' : `caben&nbsp;${q}&nbsp;más`}` : '') + (last ? `<br>última a las ${timeStr(last.ts)}` : '');
    $('#todayUnit').textContent = n === 1 ? 'lata hoy' : 'latas hoy';
    $('#addSub').textContent = `la ${n + 1}.ª de hoy`;
    const st = streakDays(); $('#streakTxt').textContent = `racha ${st} día${st === 1 ? '' : 's'}`;

    // el bote: una franja por lata, proporcional a su cafeína; se llena en el límite recomendado
    const can = $('#can'), glass = can.querySelector('.glass'), H = glass.offsetHeight || 400;
    document.documentElement.style.setProperty('--hh', (H + 10) + 'px');
    let cum = 0, bands = '';
    todays.forEach((e, i) => {
      const c = liquid(e.flavor, e.color), b = Math.min(cum / limit, 1) * H, h = Math.min((cum + e.caf) / limit, 1) * H - b;
      cum += e.caf;
      if (h <= .5) return;
      const pour = (intro || (bump && i === n - 1)) ? ' pour' : '';
      bands += `<span class="band${pour}${isLight(c) ? ' light' : ''}" style="bottom:${b.toFixed(1)}px;height:${h.toFixed(1)}px;background:linear-gradient(180deg,${c},color-mix(in srgb,${c} 70%,#000));animation-delay:${intro ? i * 180 + 200 : 0}ms">${h > 22 ? `<span>${timeStr(e.ts)}</span>` : ''}</span>`;
    });
    $('#bands').innerHTML = bands;
    const lv = Math.min(caf / limit, 1), top = last ? liquid(last.flavor, last.color) : '#56b8ff';
    $('#surface').style.transform = `translateY(${-(lv * H) + 14}px)`;
    $('#surface').style.opacity = n ? 1 : 0;
    $('#wp1').setAttribute('fill', top); $('#wp2').setAttribute('fill', top);
    can.querySelectorAll('.drip').forEach(d => (d.style.background = top));
    can.classList.toggle('over', over); can.classList.toggle('empty', !n);
    $('#canEmpty').style.opacity = n ? 0 : 1;
    $('#extra').textContent = `+${fmt(caf - limit)} mg de más`;
    $('#ticks').innerHTML = Array.from({ length: Math.max(0, Math.ceil(limit / perCan) - 1) }, (_, i) => `<i style="bottom:${((i + 1) * perCan / limit * H).toFixed(1)}px"></i>`).join('');

    // semana (lunes a domingo)
    const ws = addDays(startOfDay(now), -wdIdx(now)), ti = wdIdx(now);
    const wk = WD.map((_, i) => state.entries.filter(e => dayKey(e.ts) === dayKey(addDays(ws, i))).length);
    const mx = Math.max(4, ...wk);
    [...$('#wkBars').children].forEach((b, i) => {
      b.className = 'bar' + (i === ti ? ' today' : i > ti ? ' fut' : '');
      b.firstChild.style.setProperty('--h', i > ti ? .12 : Math.max(.12, wk[i] / mx));
    });
    const wt = wk.reduce((a, b) => a + b, 0); $('#wkTotal').textContent = `${wt} lata${wt === 1 ? '' : 's'}`;

    // récord: el momento en que superas tu mejor día
    if (bump) {
      const best = bestPrevDay(today);
      if (best >= 2 && n === best + 1) {
        const r = $('#record'); $('#recordSub').textContent = `antes: ${best}`;
        r.hidden = false; restart(r, 'go');
        setTimeout(() => vibrate([0, 140, 60, 60]), 260);
        clearTimeout(r._t); r._t = setTimeout(() => (r.hidden = true), 2600);
      }
    }
    renderDayLog(todays, money, bump);
  }

  // hoja «Hoy»: tocar el bote para ver, cambiar precio o borrar
  function renderDayLog(todays, money, bump) {
    const list = todays.slice().reverse();
    $('#todayMoney').textContent = list.length ? `${list.length} · ${eur(money)}` : '';
    $('#todayLog').innerHTML = list.map((e, i) => `
      <li data-id="${e.id}" style="--k:${i}">
        <div class="thumb lata-th" style="--c:${esc(liquid(e.flavor, e.color))}" data-photo="${e.photo || ''}"></div>
        <div><div class="t">${esc(e.name)}</div><div class="d">${timeStr(e.ts)} · ${e.caf} mg · <button class="price" aria-label="Cambiar precio">${eur(e.price)}</button>${e.photo ? ' · foto' : ''}</div></div>
        <button class="x" aria-label="Borrar">×</button>
      </li>`).join('');
    $('#todayEmpty').hidden = list.length > 0;
    $('#todayLog').querySelectorAll('[data-photo]').forEach(async el => {
      const id = el.dataset.photo; if (!id) return;
      const u = await thumbURL(id);
      if (u) { const img = new Image(); img.src = u; img.className = 'thumb'; img.alt = ''; el.replaceWith(img); }
    });
  }
  $('#can').addEventListener('click', () => { $('#daySheet').hidden = false; vibrate(6); });
  $('#daySheet').addEventListener('click', e => { if (e.target.closest('[data-close]')) $('#daySheet').hidden = true; });
  $('#todayLog').addEventListener('click', async e => {
    const pb = e.target.closest('.price');
    if (pb) {
      const en = state.entries.find(x => x.id === pb.closest('li').dataset.id); if (!en) return;
      const v = askPrice(en.price); if (v === null) return;
      en.price = v; save(); markEntries([en]); renderCount(); toast(`Precio: ${eur(v)}`);
      return;
    }
    const x = e.target.closest('.x'); if (!x) return;
    const li = x.closest('li');
    if (li.classList.contains('tachar')) return;
    li.classList.add('tachar'); vibrate(10);
    if (!reducedMotion()) await new Promise(r => setTimeout(r, 520));
    await removeEntry(li.dataset.id);
    renderCount(); toast('Lata borrada');
  });

  $('#btnAdd').addEventListener('click', () => {
    const f = flavorById(state.selected) || state.flavors[0];
    if (!f) return toast('Añade un sabor en Ajustes');
    $('#btnAdd').classList.remove('squash'); void $('#btnAdd').offsetWidth; $('#btnAdd').classList.add('squash');
    vibrate(6);
    const e = makeEntry(f);
    flyCan(() => addEntries([e]));
  });

  // null si cancela o no es un número válido; acepta coma decimal
  function askPrice(cur) {
    const r = prompt('Precio de esta lata (€)', String(cur).replace('.', ','));
    if (r === null) return null;
    const v = Math.round(parseFloat(r.replace(',', '.')) * 100) / 100;
    if (!(v >= 0 && v < 100)) { toast('Precio no válido'); return null; }
    return v;
  }

  // tema: oscuro por defecto, claro opcional
  $('#themeBtn').addEventListener('click', () => {
    const day = document.documentElement.classList.toggle('day');
    localStorage.setItem('psst.theme', day ? 'day' : 'night');
    document.querySelector('meta[name=theme-color]').content = day ? '#f2eee6' : '#060a17';
    vibrate(6);
  });
  if (document.documentElement.classList.contains('day')) document.querySelector('meta[name=theme-color]').content = '#f2eee6';

  // ------------------------------------------------------------------ toast + deshacer
  let toastT;
  function toast(msg, undo) {
    $('#toastTxt').textContent = msg;
    $('#toastBtn').hidden = !undo;
    $('#toast').classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => $('#toast').classList.remove('show'), undo ? 4200 : 2200);
  }
  $('#toastBtn').addEventListener('click', async () => {
    for (const e of lastAdded) await removeEntry(e.id);
    lastAdded = [];
    $('#toast').classList.remove('show');
    renderCount(); vibrate(8);
  });

  // ------------------------------------------------------------------ CONTAR CON FOTO
  const QUALITY = { low: [720, .7], mid: [1080, .8], high: [1600, .88] };
  let pending = null; // { blob, url, flavorId, suggested, qty }

  // Foto (archivo de la cámara del sistema, de la galería o de la cámara de la app) → hoja de confirmar.
  // live: lo que el reconocimiento en directo ya veía al disparar (se enseña al momento; luego manda la foto buena)
  async function startPhoto(file, live) {
    try {
      const img = await loadImage(file);
      const [max, q] = QUALITY[state.settings.quality] || QUALITY.mid;
      const blob = await resize(img, max, q);
      const url = URL.createObjectURL(blob);
      pending = { blob, url, flavorId: state.selected, suggested: null, qty: 1, price: +state.settings.price, id: 'p_' + uid(), recognized: false };
      openSheet();
      if (live) showDetection({ flavor: live.flavor, conf: live.conf, color: liquid(live.flavor.id, live.flavor.color), source: 'servidor' });
      if (state.settings.detect) detectFlavor(img, pending);
    } catch (err) {
      console.error(err);
      toast('No pude leer la foto');
    }
  }
  function pickFile(capture) {
    const inp = $('#camInput');
    if (capture) inp.setAttribute('capture', 'environment'); else inp.removeAttribute('capture');
    inp.value = ''; inp.click();
  }
  $('#camInput').addEventListener('change', e => { const f = e.target.files && e.target.files[0]; if (f) startPhoto(f); });

  // ---------- cámara dentro de la app ----------
  // Vista previa a pantalla completa; cada ~1 s manda un fotograma pequeño al servidor (nunca dos a la vez).
  // Sin permiso o sin getUserMedia: la cámara del sistema de siempre.
  const cam = { stream: null, timer: null, busy: false, live: null, torch: false };
  async function openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) return pickFile(true);
    try {
      cam.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    } catch (e) {
      toast(e.name === 'NotAllowedError' ? 'Sin permiso de cámara: uso la del sistema' : 'Cámara no disponible: uso la del sistema');
      return pickFile(true);
    }
    const v = $('#camVideo');
    v.srcObject = cam.stream;
    $('#camView').hidden = false;
    await v.play().catch(() => {});
    const track = cam.stream.getVideoTracks()[0], caps = track.getCapabilities ? track.getCapabilities() : {};
    cam.torch = false; $('#camTorch').classList.remove('on'); $('#camTorch').hidden = !caps.torch;
    cam.live = null; showLive(null);
    clearInterval(cam.timer); cam.timer = setInterval(liveTick, 1000);
    vibrate(6);
  }
  function closeCamera() {
    clearInterval(cam.timer); cam.timer = null;
    if (cam.stream) cam.stream.getTracks().forEach(t => t.stop());
    cam.stream = null; $('#camVideo').srcObject = null; $('#camView').hidden = true;
  }
  function frameBlob(max, q) {
    const v = $('#camVideo'), w = v.videoWidth, h = v.videoHeight;
    if (!w) return Promise.resolve(null);
    const r = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * r); c.height = Math.round(h * r);
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return new Promise(res => c.toBlob(res, 'image/jpeg', q));
  }
  async function liveTick() {
    if (cam.busy || !cam.stream || document.hidden || !hasServer() || !state.settings.detect) return;
    cam.busy = true;
    try {
      const b = await frameBlob(448, .72); if (!b || !cam.stream) return;
      const fd = new FormData(); fd.append('file', b, 'vivo.jpg');
      const r = await api('recognize', { method: 'POST', body: fd, timeout: 5000 });
      const f = flavorById(r.results[0]?.flavor);
      if (cam.stream) { cam.live = f ? { flavor: f, conf: r.confidence } : null; showLive(cam.live); }
    } catch { /* sin red o lento: sigue intentándolo */ } finally { cam.busy = false; }
  }
  function showLive(d) {
    const el = $('#camLive'), prev = el.dataset.id;
    $('#camView').classList.toggle('hit', !!d);
    if (!hasServer() || !state.settings.detect) { el.className = 'cam-live'; el.textContent = 'Encuadra la lata y dispara'; return; }
    if (!d) { el.className = 'cam-live'; el.innerHTML = '<i class="cam-spin"></i>Buscando la lata…'; el.dataset.id = ''; return; }
    el.innerHTML = `<span class="dot" style="--c:${esc(liquid(d.flavor.id, d.flavor.color))}"></span>${esc(d.flavor.name)}<small>${esc(d.conf)}</small>`;
    el.className = 'cam-live hit';
    if (prev !== d.flavor.id) { el.dataset.id = d.flavor.id; restart(el, 'pop'); vibrate(5); }
  }
  $('#btnPhoto').addEventListener('click', openCamera);
  $('#camClose').addEventListener('click', closeCamera);
  $('#camGallery').addEventListener('click', () => { closeCamera(); pickFile(false); });
  $('#camTorch').addEventListener('click', async () => {
    const track = cam.stream?.getVideoTracks()[0]; if (!track) return;
    try { cam.torch = !cam.torch; await track.applyConstraints({ advanced: [{ torch: cam.torch }] }); $('#camTorch').classList.toggle('on', cam.torch); }
    catch { cam.torch = false; toast('La linterna no responde'); }
  });
  $('#camShutter').addEventListener('click', async () => {
    const [max, q] = QUALITY[state.settings.quality] || QUALITY.mid;
    const b = await frameBlob(max, q);
    if (!b) return toast('La cámara aún no está lista');
    vibrate(12); restart($('#camFlash'), 'go');
    const live = cam.live;
    setTimeout(() => { closeCamera(); startPhoto(b, live); }, 180);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && cam.stream) closeCamera(); });

  // Con servidor: CLIP reconoce la lata. Si falla o tarda más de 4 s, detección por color como siempre.
  async function detectFlavor(img, p) {
    const t0 = performance.now();
    let det = null;
    if (hasServer() && navigator.onLine !== false) {
      try {
        const fd = new FormData();
        fd.append('file', p.blob, 'lata.jpg');
        fd.append('photo_id', p.id);
        const r = await api('recognize', { method: 'POST', body: fd, timeout: 6000 });
        let f = flavorById(r.results[0]?.flavor);
        if (f) {
          p.recognized = true;
          let alt = flavorById(r.twin) || (r.confidence !== 'alta' ? flavorById(r.results[1]?.flavor) : null);
          // gemelas (Original/Zero): si el OCR no decidió y la última que contaste es una de las dos, propone esa
          if (r.twin && alt && !r.ocr && state.selected === alt.id) [f, alt] = [alt, f];
          det = { flavor: f, conf: r.confidence, color: f.color, source: 'servidor', alt };
        }
      } catch (e) { /* sin conexión, lento o sin modelo: color */ }
    }
    if (!det) det = { ...detectColor(img), source: 'color' };
    // deja ver un momento la animación de escaneo
    setTimeout(() => { if (pending === p) showDetection(det); }, Math.max(0, 900 - (performance.now() - t0)));
  }

  function loadImage(file) {
    return new Promise((res, rej) => {
      const u = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { res(img); URL.revokeObjectURL(u); };
      img.onerror = rej;
      img.src = u;
    });
  }
  function resize(img, max, q) {
    const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * r); c.height = Math.round(img.naturalHeight * r);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return new Promise(res => c.toBlob(res, 'image/jpeg', q));
  }

  // --- detección de sabor por color: histograma de tono del centro de la imagen
  function rgb2hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
    let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  const hex2rgb = h => { h = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
  const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

  function detectColor(img) {
    const N = 80, c = document.createElement('canvas');
    c.width = c.height = N;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    // recortamos el 60% central (donde suele estar la lata)
    const w = img.naturalWidth, h = img.naturalHeight, cw = w * .6, ch = h * .6;
    ctx.drawImage(img, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, N, N);
    const px = ctx.getImageData(0, 0, N, N).data;
    const bins = new Array(36).fill(0), sums = Array.from({ length: 36 }, () => [0, 0, 0, 0]);
    let sat = 0, total = 0, lightSum = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [hh, s, l] = rgb2hsl(px[i], px[i + 1], px[i + 2]);
      total++; lightSum += l;
      if (s > .35 && l > .18 && l < .85) {
        const b = Math.floor(hh / 10) % 36, wgt = s * (1 - Math.abs(l - .5));
        bins[b] += wgt; sat++;
        const sm = sums[b]; sm[0] += px[i] * wgt; sm[1] += px[i + 1] * wgt; sm[2] += px[i + 2] * wgt; sm[3] += wgt;
      }
    }
    const chromatic = state.flavors.map(f => ({ f, hsl: rgb2hsl(...hex2rgb(f.color)) }));
    if (sat / total < .12) {
      // casi sin color: lata blanca/plateada o negra
      const avgL = lightSum / total;
      const target = avgL > .5 ? 'light' : 'dark';
      const pick = chromatic
        .filter(x => x.hsl[1] < .3 || x.hsl[2] > .85 || x.hsl[2] < .2)
        .sort((a, b) => target === 'light' ? b.hsl[2] - a.hsl[2] : a.hsl[2] - b.hsl[2])[0];
      const g = Math.round(avgL * 255);
      return { color: `rgb(${g},${g},${g})`, flavor: pick?.f || null, conf: 'baja' };
    }
    // suavizamos el histograma (vecinos) y cogemos el pico
    let best = 0, bestV = -1;
    for (let i = 0; i < 36; i++) {
      const v = bins[i] + .5 * (bins[(i + 35) % 36] + bins[(i + 1) % 36]);
      if (v > bestV) { bestV = v; best = i; }
    }
    const sm = sums[best], wt = sm[3] || 1;
    const rgb = [sm[0] / wt, sm[1] / wt, sm[2] / wt].map(Math.round);
    const [hue, s, l] = rgb2hsl(...rgb);
    let pick = null, pd = 1e9;
    for (const x of chromatic) {
      if (x.hsl[1] < .25) continue;
      const d = hueDist(hue, x.hsl[0]) + Math.abs(l - x.hsl[2]) * 60;
      if (d < pd) { pd = d; pick = x.f; }
    }
    const share = bestV / (bins.reduce((a, b) => a + b, 0) || 1);
    return { color: `rgb(${rgb.join(',')})`, flavor: pick, conf: pd < 18 && share > .3 ? 'alta' : pd < 35 ? 'media' : 'baja' };
  }

  function showDetection(det) {
    if (!pending) return;
    $('#detectBadge').hidden = false;
    $('#detectSw').style.background = det.color;
    if (det.flavor) {
      pending.suggested = det.flavor.id;
      pending.flavorId = det.flavor.id;
      $('#detectTxt').textContent = `Parece ${det.flavor.name} · confianza ${det.conf}` + (det.alt ? ` (¿o ${det.alt.name}?)` : '') + (det.source === 'color' && hasServer() ? ' · por color' : '');
    } else {
      $('#detectTxt').textContent = 'No lo tengo claro, elige tú';
    }
    renderSheetChips();
  }

  function openSheet() {
    $('#shotImg').src = pending.url;
    $('#detectBadge').hidden = true;
    $('#qtyVal').textContent = pending.qty;
    $('#sheetPrice').textContent = eur(pending.price);
    const s = state.settings;
    $('#sheetSaveNote').textContent =
      s.savePhotos ? (s.downloadPhotos ? 'La foto se guardará en la app y te ofreceré guardarla en el móvil.' : 'La foto se guardará en la Galería de la app.')
                   : (s.downloadPhotos ? 'La foto no se guarda en la app; te ofreceré guardarla en el móvil.' : 'Guardado de fotos desactivado: solo se cuenta la lata.');
    renderSheetChips();
    $('#photoSheet').hidden = false;
    const sc = $('#scanLine'); sc.classList.remove('run');
    if (s.detect) { void sc.offsetWidth; sc.classList.add('run'); }
  }
  function closeSheet() {
    $('#photoSheet').hidden = true;
    if (pending) URL.revokeObjectURL(pending.url);
    pending = null;
  }
  function renderSheetChips() {
    if (!pending) return;
    $('#sheetChips').innerHTML = state.flavors.map(f => chipHTML(f, f.id === pending.flavorId, f.id === pending.suggested ? 'sugerido' : '')).join('');
  }
  $('#sheetChips').addEventListener('click', e => {
    const c = e.target.closest('.chip'); if (!c || !pending) return;
    pending.flavorId = c.dataset.id; renderSheetChips(); vibrate(6);
  });
  $('#photoSheet').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });
  $('#sheetPrice').addEventListener('click', () => {
    if (!pending) return;
    const v = askPrice(pending.price); if (v === null) return;
    pending.price = v; $('#sheetPrice').textContent = eur(v);
  });
  $('#qtyMinus').addEventListener('click', () => { if (pending && pending.qty > 1) $('#qtyVal').textContent = --pending.qty; });
  $('#qtyPlus').addEventListener('click', () => { if (pending && pending.qty < 24) $('#qtyVal').textContent = ++pending.qty; });

  $('#btnConfirmPhoto').addEventListener('click', async () => {
    if (!pending) return;
    const f = flavorById(pending.flavorId) || state.flavors[0];
    const { blob, qty, id: pid, recognized } = pending;
    const now = Date.now();
    const list = Array.from({ length: qty }, (_, i) => ({ ...makeEntry(f, now + i), price: pending.price }));
    let stored = false;
    if (state.settings.savePhotos) {
      try {
        await db.put(pid, blob);
        list.forEach(e => (e.photo = pid));
        stored = true;
        queuePhoto(pid);
      } catch (err) {
        console.error(err);
        toast('No hay espacio para la foto, se cuenta igual');
      }
    }
    // el servidor aprende de esta foto (si la ha visto al reconocer o si se va a subir)
    if (hasServer() && (recognized || stored)) {
      srv.outbox.confirms.push({ photo_id: pid, flavor: f.id }); saveSrv();
    }
    if (state.settings.downloadPhotos) await exportPhoto(blob, `voltio-${dayKey(now)}-${timeStr(now).replace(':', '')}.jpg`);
    state.selected = f.id;
    closeSheet();
    addEntries(list);
  });

  async function exportPhoto(blob, name) {
    const file = new File([blob], name, { type: 'image/jpeg' });
    // En móvil, compartir permite «Guardar imagen» en la galería; si no, descarga normal
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'VOLTIO' }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ------------------------------------------------------------------ MÉTRICAS
  let range = '7';
  $('#rangeSeg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    range = b.dataset.range;
    $$('#rangeSeg button').forEach((x, i) => { x.classList.toggle('on', x === b); if (x === b) $('#rangeSeg').style.setProperty('--i', i); });
    vibrate(6);
    renderStats();
  });

  function rangeBounds() {
    const end = startOfDay(new Date());
    let days;
    if (range === 'all') {
      const first = state.entries.length ? Math.min(...state.entries.map(e => e.ts)) : Date.now();
      days = Math.max(1, Math.round((end - startOfDay(first)) / 864e5) + 1);
    } else days = +range;
    return { start: addDays(end, -(days - 1)), days };
  }

  function renderStats() {
    const { start, days } = rangeBounds();
    const list = state.entries.filter(e => e.ts >= +start);
    const n = list.length;
    const sum = k => list.reduce((s, e) => s + e[k], 0);
    const caf = sum('caf'), money = sum('price'), sug = sum('sug'), kcal = sum('kcal');

    // serie diaria
    const perDay = new Map();
    for (let i = 0; i < days; i++) perDay.set(dayKey(addDays(start, i)), 0);
    list.forEach(e => { const k = dayKey(e.ts); if (perDay.has(k)) perDay.set(k, perDay.get(k) + 1); });
    const series = [...perDay.entries()];
    const activeDays = series.filter(([, v]) => v > 0).length;
    const avg = n / days;
    const rec = series.reduce((m, x) => (x[1] > m[1] ? x : m), ['', 0]);

    // comparación con el periodo anterior
    const prevStart = addDays(start, -days);
    const prevN = state.entries.filter(e => e.ts >= +prevStart && e.ts < +start).length;
    const delta = range === 'all' ? null : n - prevN;

    const allRec = (() => {
      const m = new Map(); state.entries.forEach(e => { const k = dayKey(e.ts); m.set(k, (m.get(k) || 0) + 1); });
      let best = 0; m.forEach(v => (best = Math.max(best, v))); return best;
    })();

    const firstLast = (() => {
      const m = new Map();
      list.forEach(e => { const d = new Date(e.ts), k2 = dayKey(d), mins = d.getHours() * 60 + d.getMinutes(); const x = m.get(k2) || [1e9, -1]; m.set(k2, [Math.min(x[0], mins), Math.max(x[1], mins)]); });
      const v = [...m.values()]; if (!v.length) return null;
      const avgM = i => Math.round(v.reduce((a, x) => a + x[i], 0) / v.length);
      return [avgM(0), avgM(1)].map(mm => `${pad(Math.floor(mm / 60))}:${pad(mm % 60)}`);
    })();
    const k = (l, v, s = '') => `<div class="kpi"><div class="kpi-l">${l}</div><div class="kpi-v">${v}</div>${s ? `<div class="kpi-s">${s}</div>` : ''}</div>`;
    const deltaTxt = delta === null ? 'desde el primer registro' : delta === 0 ? 'igual que el periodo anterior' : `${delta > 0 ? '▲ +' : '▼ '}${delta} vs periodo anterior`;
    $('#kpis').innerHTML =
      `<div class="kpi big"><div><div class="kpi-l">latas · ${range === 'all' ? 'todo' : range + ' días'}</div><div class="kpi-v">${n}</div></div><div class="kpi-s" style="text-align:right">${deltaTxt}<br>${fmt(n * (+state.settings.ml || 500) / 1000, 1)} litros</div></div>` +
      k('Media / día', fmt(avg, 2), `${activeDays} de ${days} días con lata`) +
      k('Racha actual', `${streakDays()} d`, `récord diario: ${allRec}`) +
      k('Cafeína', `${fmt(caf / 1000, 2)} g`, `${fmt(caf / days)} mg/día de media`) +
      k('Gastado', eur(money), `${eur(money / days * 30)} al mes a este ritmo`) +
      k('Azúcar', `${fmt(sug)} g`, `≈ ${fmt(sug / 4)} terrones`) +
      k('Calorías', `${fmt(kcal)}`, `${fmt(kcal / days)} kcal/día`) +
      (firstLast ? k('Primera del día', firstLast[0], `de media · última ${firstLast[1]}`) : '');
    countUp($('#kpis'));

    // gráfica por día (si hay muchos días, agrupamos por semana)
    let bars, caption;
    if (days <= 45) {
      bars = series.map(([key, v]) => {
        const d = new Date(key + 'T12:00');
        return { label: days <= 14 ? WD[wdIdx(d)] : String(d.getDate()), v, tip: `${d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}`, hl: key === dayKey(new Date()) };
      });
      caption = rec[1] ? `pico: ${rec[1]} el ${new Date(rec[0] + 'T12:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}` : '';
    } else {
      const weeks = [];
      series.forEach(([key, v], i) => {
        const w = Math.floor(i / 7);
        if (!weeks[w]) weeks[w] = { v: 0, from: key };
        weeks[w].v += v;
      });
      bars = weeks.map((w, i) => {
        const d = new Date(w.from + 'T12:00');
        return { label: i % Math.ceil(weeks.length / 8) ? '' : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }), v: w.v, tip: `semana del ${d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}`, hl: i === weeks.length - 1 };
      });
      caption = 'agrupado por semanas';
    }
    $('#daysCaption').textContent = caption;
    barChart($('#chartDays'), bars, { h: 170, avg: days <= 45 ? avg : null, unit: 'latas', showEvery: days > 14 ? Math.ceil(days / 10) : 1 });

    // horas
    const hours = new Array(24).fill(0);
    list.forEach(e => hours[new Date(e.ts).getHours()]++);
    const peakH = hours.indexOf(Math.max(...hours));
    $('#hourCaption').textContent = n ? `hora punta: ${peakH}:00–${peakH + 1}:00` : '';
    barChart($('#chartHours'), hours.map((v, i) => ({ label: i % 3 ? '' : String(i), v, tip: `${i}:00 – ${i + 1}:00`, hl: n > 0 && i === peakH })), { h: 120, unit: 'latas', showEvery: 1 });

    // días de la semana (media por cada día de ese tipo dentro del rango)
    const wdCount = new Array(7).fill(0), wdDays = new Array(7).fill(0);
    series.forEach(([key, v]) => { const i = wdIdx(new Date(key + 'T12:00')); wdCount[i] += v; wdDays[i]++; });
    const wdAvg = wdCount.map((v, i) => (wdDays[i] ? v / wdDays[i] : 0));
    const topWd = wdAvg.indexOf(Math.max(...wdAvg));
    $('#wdCaption').textContent = n ? `más fuerte: ${WD_LONG[topWd]}` : '';
    barChart($('#chartWeekday'), wdAvg.map((v, i) => ({ label: WD[i], v: +v.toFixed(2), tip: `${WD_LONG[i]} · media`, hl: n > 0 && i === topWd })), { h: 120, unit: 'de media', dec: 2, showEvery: 1 });

    // sabores
    const fm = new Map();
    list.forEach(e => { const x = fm.get(e.flavor) || { name: e.name, color: e.color, lq: liquid(e.flavor, e.color), v: 0 }; x.v++; fm.set(e.flavor, x); });
    const fl = [...fm.values()].sort((a, b) => b.v - a.v);
    $('#flavorCaption').textContent = fl.length ? `${fl.length} sabor${fl.length > 1 ? 'es' : ''}` : '';
    $('#flavorBars').innerHTML = fl.length ? fl.map(f => `
      <div class="fbar" style="--c:${esc(f.lq)};--lq:${esc(f.lq)}">
        <div class="fbar-n"><span class="dot"></span>${esc(f.name)}</div>
        <div class="fbar-v">${f.v} · ${fmt(f.v / n * 100)}%</div>
        <div class="fbar-track"><div class="fbar-fill" style="width:${(f.v / fl[0].v * 100).toFixed(1)}%"></div></div>
      </div>`).join('') : '<p class="empty">Sin datos en este periodo.</p>';

    // registro de horas: cada día, una línea de 24 h con un punto por lata
    const byDay = new Map();
    list.slice().sort((a, b) => b.ts - a.ts).forEach(e => { const k2 = dayKey(e.ts); if (!byDay.has(k2)) byDay.set(k2, []); byDay.get(k2).unshift(e); });
    const shown = [...byDay.entries()].slice(0, 21);
    $('#logCaption').textContent = byDay.size ? `${byDay.size} día${byDay.size > 1 ? 's' : ''}${byDay.size > shown.length ? ' · últimos ' + shown.length : ''}` : '';
    $('#hourLog').innerHTML = shown.length ? `<div class="hlog-axis"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>` + shown.map(([key, es], r) => `
      <div class="hlog-day" style="--k:${r}">
        <div class="hlog-h"><b>${new Date(key + 'T12:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}</b><span>${es.length} lata${es.length > 1 ? 's' : ''} · ${es.reduce((a, e) => a + e.caf, 0)} mg</span></div>
        <div class="hlog-track">${es.map((e, j) => { const d = new Date(e.ts); return `<i style="left:${((d.getHours() * 60 + d.getMinutes()) / 14.4).toFixed(2)}%;--c:${esc(liquid(e.flavor, e.color))};--j:${j}"></i>`; }).join('')}</div>
        <div class="hlog-times">${es.map(e => `<span style="--c:${esc(liquid(e.flavor, e.color))}">${timeStr(e.ts)}</span>`).join('')}</div>
      </div>`).join('') : '<p class="empty">Sin latas en este periodo.</p>';

    // tabla accesible
    const rows = series.slice().reverse().filter(([, v]) => v > 0);
    $('#dayTable').innerHTML = '<tr><th>Día</th><th>Latas</th><th>Cafeína</th><th>€</th></tr>' + (rows.length ? rows.map(([key, v]) => {
      const de = list.filter(e => dayKey(e.ts) === key);
      return `<tr><td>${new Date(key + 'T12:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}</td><td>${v}</td><td>${de.reduce((s, e) => s + e.caf, 0)} mg</td><td>${eur(de.reduce((s, e) => s + e.price, 0))}</td></tr>`;
    }).join('') : '<tr><td colspan="4" class="muted">Sin datos</td></tr>');
  }

  // gráfica de barras SVG, una sola serie, con tooltip al tocar
  function barChart(el, data, opt) {
    const W = Math.max(260, el.clientWidth || 320), H = opt.h, padL = 22, padB = 18, padT = 10;
    const max = Math.max(1, ...data.map(d => d.v), opt.avg || 0);
    const niceMax = max <= 4 ? Math.ceil(max) : Math.ceil(max / 2) * 2;
    const iw = W - padL, ih = H - padB - padT, slot = iw / data.length;
    const bw = Math.max(3, Math.min(28, slot - 2));
    const y = v => padT + ih - v / niceMax * ih;
    let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="gráfica">`;
    const ticks = niceMax <= 4 ? niceMax : 2;
    for (let i = 0; i <= ticks; i++) {
      const v = niceMax / ticks * i, yy = y(v);
      s += `<line class="grid" x1="${padL}" x2="${W}" y1="${yy}" y2="${yy}"/><text class="axis" x="${padL - 6}" y="${yy + 3}" text-anchor="end">${fmt(v, 1)}</text>`;
    }
    data.forEach((d, i) => {
      const x = padL + slot * i + (slot - bw) / 2;
      const h = Math.max(d.v > 0 ? 3 : 2, ih - (y(d.v) - padT));
      const top = padT + ih - h, r = Math.min(4, bw / 2);
      const path = `M${x},${padT + ih} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${padT + ih} Z`;
      s += `<path class="bar${d.v === 0 ? ' zero' : d.hl ? ' hl' : ''}" data-i="${i}" d="${path}" style="--i:${i}"/>`;
      if (d.label && (i % (opt.showEvery || 1) === 0 || data.length <= 14)) s += `<text class="axis" x="${x + bw / 2}" y="${H - 4}" text-anchor="middle">${esc(d.label)}</text>`;
      s += `<rect class="hit" data-i="${i}" x="${padL + slot * i}" y="0" width="${slot}" height="${H}"/>`;
    });
    if (opt.avg) {
      const ya = y(opt.avg);
      s += `<line class="avg" x1="${padL}" x2="${W}" y1="${ya}" y2="${ya}"/><text class="avg-l" x="${W}" y="${ya - 4}" text-anchor="end">media ${fmt(opt.avg, 1)}</text>`;
    }
    s += '</svg><div class="tip" hidden></div>';
    el.innerHTML = s;
    const tip = el.querySelector('.tip');
    const show = ev => {
      const t = ev.target.closest('.hit');
      if (!t) return hide();
      const i = +t.dataset.i, d = data[i];
      el.classList.add('hover');
      el.querySelectorAll('.bar').forEach(b => b.classList.toggle('act', +b.dataset.i === i));
      tip.hidden = false;
      tip.innerHTML = `${esc(d.tip)}<br><b>${fmt(d.v, opt.dec || 0)}</b> ${opt.unit === 'latas' && d.v === 1 ? 'lata' : opt.unit}`;
      const rect = el.getBoundingClientRect(), sx = rect.width / W;
      const cx = (padL + slot * i + slot / 2) * sx;
      tip.style.left = `${Math.min(Math.max(cx, 60), rect.width - 60)}px`;
      tip.style.top = `${Math.max(y(d.v) * (el.querySelector('svg').getBoundingClientRect().height / H) - 6, 24)}px`;
    };
    const hide = () => { el.classList.remove('hover'); tip.hidden = true; };
    el.onpointermove = show; el.onpointerdown = show; el.onpointerleave = hide;
  }
  // los números de las tarjetas suben desde 0 (respeta decimales y unidades)
  function countUp(root) {
    if (reducedMotion()) return;
    root.querySelectorAll('.kpi-v').forEach(el => {
      const m = el.textContent.trim().match(/^(\d[\d.]*(?:,\d+)?)(.*)$/);
      if (!m || el.textContent.includes(':')) return;
      const dec = (m[1].split(',')[1] || '').length, end = parseFloat(m[1].replace(/\./g, '').replace(',', '.')), rest = m[2];
      if (!(end > 0)) return;
      const t0 = performance.now() + 120, dur = 900;
      const step = now => {
        const k = Math.min(1, Math.max(0, (now - t0) / dur)), v = end * (1 - Math.pow(1 - k, 3));
        el.textContent = v.toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + rest;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }
  let rT;
  window.addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => current === 'stats' && renderStats(), 150); });
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.chart')) $$('.chart').forEach(c => { c.classList.remove('hover'); const t = c.querySelector('.tip'); if (t) t.hidden = true; }); });

  // ------------------------------------------------------------------ GALERÍA
  let galleryURLs = [];
  async function renderGallery() {
    galleryURLs.forEach(u => URL.revokeObjectURL(u)); galleryURLs = [];
    const seen = new Set();
    const withPhoto = state.entries.filter(e => e.photo && !seen.has(e.photo) && seen.add(e.photo)).sort((a, b) => b.ts - a.ts);
    const g = $('#gallery');
    g.innerHTML = '';
    $('#galleryEmpty').hidden = withPhoto.length > 0;
    $('#galleryInfo').textContent = withPhoto.length ? `${withPhoto.length} foto${withPhoto.length > 1 ? 's' : ''}${state.settings.savePhotos ? '' : ' · guardado desactivado en Ajustes'}` : '';
    const token = (renderGallery.token = (renderGallery.token || 0) + 1);
    for (const e of withPhoto) {
      const b = document.createElement('button');
      b.style.setProperty('--c', liquid(e.flavor, e.color)); b.style.setProperty('--k', Math.min(withPhoto.indexOf(e), 12));
      b.dataset.photo = e.photo;
      b.innerHTML = `<img alt="${esc(e.name)}"><span class="g-dot"></span><span class="g-date">${new Date(e.ts).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}</span>`;
      g.appendChild(b);
      (async () => {
        const blob = (await db.get(e.photo).catch(() => null)) || (await remotePhoto(e.photo, 512));
        if (token !== renderGallery.token) return;
        if (!blob) { b.remove(); return; }
        const u = URL.createObjectURL(blob); galleryURLs.push(u);
        b.querySelector('img').src = u;
      })();
    }
  }
  let viewing = null;
  $('#gallery').addEventListener('click', async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    const e = state.entries.find(x => x.photo === b.dataset.photo);
    const blob = (await db.get(b.dataset.photo).catch(() => null)) || (await remotePhoto(b.dataset.photo, 0));
    if (!blob) return toast('No pude cargar la foto');
    viewing = { photo: b.dataset.photo, blob, url: URL.createObjectURL(blob) };
    const count = state.entries.filter(x => x.photo === viewing.photo).length;
    $('#viewerImg').src = viewing.url;
    $('#viewerTitle').textContent = `${e.name}${count > 1 ? ` ×${count}` : ''}`;
    $('#viewerDate').textContent = new Date(e.ts).toLocaleString('es-ES', { dateStyle: 'full', timeStyle: 'short' });
    $('#viewer').hidden = false;
  });
  const closeViewer = () => { $('#viewer').hidden = true; if (viewing) URL.revokeObjectURL(viewing.url); viewing = null; };
  $('#viewerClose').addEventListener('click', closeViewer);
  $('#viewerSave').addEventListener('click', () => viewing && exportPhoto(viewing.blob, `voltio-${viewing.photo}.jpg`));
  $('#viewerDel').addEventListener('click', async () => {
    if (!viewing || !confirm('¿Borrar esta foto? Las latas siguen contadas.')) return;
    await db.del(viewing.photo).catch(() => {});
    const touched = state.entries.filter(e => e.photo === viewing.photo);
    touched.forEach(e => (e.photo = null));
    thumbURLs.delete(viewing.photo);
    save(); markEntries(touched); queuePhotoDelete(viewing.photo); closeViewer(); renderGallery(); toast('Foto borrada');
  });

  // ------------------------------------------------------------------ AJUSTES
  const bindToggle = (sel, key, after) => {
    const el = $(sel);
    el.addEventListener('change', () => { state.settings[key] = el.checked; save(); vibrate(6); after && after(); });
  };
  bindToggle('#setSavePhotos', 'savePhotos', () => toast(state.settings.savePhotos ? 'Las fotos se guardarán' : 'Las fotos ya no se guardarán'));
  bindToggle('#setDownload', 'downloadPhotos');
  bindToggle('#setDetect', 'detect');
  bindToggle('#setHaptics', 'haptics');
  $('#setQuality').addEventListener('change', e => { state.settings.quality = e.target.value; save(); });
  $('#setMl').addEventListener('change', e => { state.settings.ml = +e.target.value; save(); markSettings(); });
  $('#setPrice').addEventListener('change', e => { const v = parseFloat(e.target.value); if (v >= 0) { state.settings.price = v; save(); markSettings(); } });
  $('#setLimit').addEventListener('change', e => { const v = parseInt(e.target.value, 10); if (v > 0) { state.settings.limit = v; save(); markSettings(); } });

  // --- servidor
  const here = () => location.origin + location.pathname.replace(/[^/]*$/, '');
  function renderServerStatus() {
    const st = $('#srvStatus'), badge = $('#srvBadge'), n = outboxCount();
    if (!hasServer()) {
      badge.textContent = 'solo en este móvil';
      st.textContent = srv.url && !srv.token ? 'Falta el token.' : 'Sin servidor: todo se guarda solo en este móvil.';
    } else {
      const ok = srv.lastOk && !srv.lastErr;
      badge.textContent = ok ? '● conectado' : '● sin conexión';
      const cuando = srv.lastOk ? new Date(srv.lastOk).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca';
      st.textContent = (ok ? 'Conectado' : `Sin conexión${srv.lastErr ? ' (' + srv.lastErr + ')' : ''}`) +
        ` · ${n ? n + ' cambio' + (n > 1 ? 's' : '') + ' pendiente' + (n > 1 ? 's' : '') + ' de subir' : 'todo subido'} · última sincronización: ${cuando}`;
    }
    $('#srvSyncNow').disabled = !hasServer();
    $('#srvUpload').disabled = !hasServer();
    // si la app la sirve el propio servidor, ofrece rellenar la dirección
    $('#srvUseHere').hidden = !!srv.url || location.protocol !== 'https:';
  }
  function readServerFields() {
    let url = $('#srvUrl').value.trim().replace(/\/+$/, '');
    if (url && !/^https?:\/\//.test(url)) url = 'https://' + url;
    const changed = url !== srv.url;
    srv.url = url; srv.token = $('#srvToken').value.trim();
    if (changed) { srv.since = 0; srv.lastOk = 0; }  // otro servidor: vuelve a bajar todo
    saveSrv();
  }
  $('#srvUrl').addEventListener('change', () => { readServerFields(); renderServerStatus(); });
  $('#srvToken').addEventListener('change', () => { readServerFields(); renderServerStatus(); });
  $('#srvUseHere').addEventListener('click', () => { $('#srvUrl').value = here(); readServerFields(); renderServerStatus(); $('#srvToken').focus(); });
  $('#srvTest').addEventListener('click', async () => {
    readServerFields();
    if (!srv.url) { renderServerStatus(); return toast('Escribe la dirección del servidor'); }
    $('#srvStatus').textContent = 'Probando…';
    try {
      const h = await (await fetch(apiURL('health'), { cache: 'no-store', signal: AbortSignal.timeout(8000) })).json();
      if (!h.ok || h.app !== 'psst') throw new Error('Esa dirección no es un servidor PSST');
      if (!srv.token) throw new Error('Falta el token');
      await api('auth', { timeout: 8000 });
      srv.lastErr = ''; srv.lastOk = Date.now(); saveSrv();
      toast(`Conectado · reconocimiento ${h.clip}`);
      renderServerStatus();
      if (!srv.since && (state.entries.length || (await db.keys().catch(() => [])).length))
        toast('Pulsa «Subir mis datos locales» para llevar tu historial al servidor');
      syncNow();
    } catch (e) {
      srv.lastErr = e.name === 'TimeoutError' || e.name === 'AbortError' ? 'Sin respuesta' : (e.message === 'Failed to fetch' ? 'No se puede conectar' : e.message);
      saveSrv(); renderServerStatus(); toast(srv.lastErr);
    }
  });
  $('#srvSyncNow').addEventListener('click', async () => {
    $('#srvStatus').textContent = 'Sincronizando…';
    toast(await syncNow() ? 'Sincronizado' : 'No se pudo sincronizar: ' + srv.lastErr);
  });
  $('#srvUpload').addEventListener('click', async () => {
    if (!hasServer()) return;
    const n = state.entries.length, f = (await db.keys().catch(() => [])).length;
    if (!confirm(`¿Subir ${n} lata${n === 1 ? '' : 's'} y ${f} foto${f === 1 ? '' : 's'} al servidor? No se duplica nada aunque lo repitas.`)) return;
    $('#srvStatus').textContent = 'Subiendo…';
    toast(await uploadLocal() ? 'Datos subidos al servidor' : 'Quedan pendientes; se subirán al volver la conexión');
    renderServerStatus();
  });

  function renderFlavorSelect() {
    if (!flavorById(state.selected)) state.selected = state.flavors[0]?.id;
    $('#setFlavor').innerHTML = state.flavors.map(f => `<option value="${esc(f.id)}"${f.id === state.selected ? ' selected' : ''}>${esc(f.name)}</option>`).join('');
  }
  $('#setFlavor').addEventListener('change', e => { state.selected = e.target.value; save(); vibrate(6); toast(`El +1 suma ${flavorById(state.selected).name}`); });
  async function renderSettings() {
    renderFlavorSelect();
    $('#srvUrl').value = srv.url;
    $('#srvToken').value = srv.token;
    renderServerStatus();
    const s = state.settings;
    $('#setSavePhotos').checked = s.savePhotos;
    $('#setDownload').checked = s.downloadPhotos;
    $('#setDetect').checked = s.detect;
    $('#setHaptics').checked = s.haptics;
    $('#setQuality').value = s.quality;
    $('#setMl').value = String(s.ml);
    $('#setPrice').value = s.price;
    $('#setLimit').value = s.limit;
    renderFlavorList();
    const keys = await db.keys().catch(() => []);
    let txt = `${keys.length} foto${keys.length === 1 ? '' : 's'}`;
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      txt += ` · ${(est.usage / 1048576).toFixed(1)} MB usados`;
    }
    $('#storageInfo').textContent = txt;
  }

  function renderFlavorList() {
    if ($('#setFlavor')) renderFlavorSelect();
    $('#flavorList').innerHTML = state.flavors.map(f => `
      <li data-id="${esc(f.id)}">
        <input type="color" value="${esc(f.color)}" aria-label="Color de ${esc(f.name)}">
        <div><div>${esc(f.name)}</div><div class="fl-meta">${f.caf} mg caf · ${f.sug} g azúcar</div></div>
        <span></span>
        <button class="fl-del" aria-label="Quitar ${esc(f.name)}">×</button>
      </li>`).join('');
  }
  $('#flavorList').addEventListener('change', e => {
    if (e.target.type !== 'color') return;
    const f = flavorById(e.target.closest('li').dataset.id);
    f.color = e.target.value; save(); markFlavor(f);
  });
  $('#flavorList').addEventListener('click', e => {
    const d = e.target.closest('.fl-del'); if (!d) return;
    if (state.flavors.length <= 1) return toast('Deja al menos un sabor');
    const id = d.closest('li').dataset.id;
    markFlavor(flavorById(id), true);
    state.flavors = state.flavors.filter(f => f.id !== id); save(); renderFlavorList();
    toast('Sabor quitado (el historial se mantiene)');
  });
  $('#flavorForm').addEventListener('submit', e => {
    e.preventDefault();
    const name = $('#fName').value.trim(); if (!name) return;
    const sug = parseFloat($('#fSug').value) || 0;
    const nf = { id: 'f_' + uid(), name, color: $('#fColor').value, caf: parseFloat($('#fCaf').value) || 0, sug, kcal: sug > 0 ? Math.round(sug * 4 + 2) : 2 };
    state.flavors.push(nf);
    save(); markFlavor(nf); renderFlavorList(); $('#fName').value = ''; toast(`${name} añadido`);
  });

  $('#btnClearPhotos').addEventListener('click', async () => {
    if (!confirm(hasServer() ? '¿Borrar todas las fotos, también las del servidor? Las latas siguen contadas.' : '¿Borrar todas las fotos guardadas? Las latas siguen contadas.')) return;
    await db.clear();
    const touched = state.entries.filter(e => e.photo);
    new Set(touched.map(e => e.photo)).forEach(queuePhotoDelete);
    touched.forEach(e => (e.photo = null));
    thumbURLs.clear(); save(); markEntries(touched); renderSettings(); toast('Fotos borradas');
  });
  $('#btnExport').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify({ app: 'voltio', v: 1, exported: new Date().toISOString(), ...state }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `voltio-copia-${dayKey(Date.now())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
  });
  $('#importFile').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!Array.isArray(d.entries)) throw new Error('formato');
      if (!confirm(`Importar ${d.entries.length} latas? Se juntarán con las actuales.`)) return;
      const ids = new Set(state.entries.map(x => x.id));
      const added = [];
      d.entries.forEach(x => { if (x && x.id && !ids.has(x.id)) { const e = { ...x, photo: null }; state.entries.push(e); added.push(e); } });
      if (Array.isArray(d.flavors)) d.flavors.forEach(fl => { if (fl && fl.id && !flavorById(fl.id)) { state.flavors.push(fl); markFlavor(fl); } });
      save(); markEntries(added); toast('Copia importada'); renderSettings();
    } catch { toast('Ese archivo no es una copia válida'); }
    e.target.value = '';
  });
  $('#btnReset').addEventListener('click', async () => {
    if (!confirm('¿Borrar TODO el historial y las fotos? No se puede deshacer.')) return;
    new Set(state.entries.filter(e => e.photo).map(e => e.photo)).forEach(queuePhotoDelete);
    state.entries.forEach(markEntryDeleted);
    state.entries = []; save(); await db.clear().catch(() => {}); thumbURLs.clear();
    toast('Historial borrado'); go('count');
  });

  // ------------------------------------------------------------------ instalación PWA
  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; $('#btnInstall').hidden = false; });
  $('#btnInstall').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; $('#btnInstall').hidden = true;
  });
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) $('#installCard').hidden = true;
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

  // refresco al volver a la app (por si cambia el día)
  document.addEventListener('visibilitychange', () => { if (!document.hidden && current === 'count') renderCount(); });

  renderCount();
  scheduleSync(800);

  // ------------------------------------------------------------------ animación de entrada
  // «psst.» entra letra a letra; luego la app sube en cascada, el número cuenta y las latas caen en el bote
  (function intro() {
    const splash = $('#splash');
    if (reducedMotion()) { splash.remove(); document.body.classList.remove('booting'); renderCount(); return; }
    let done = false;
    const reveal = () => {
      if (done) return; done = true;
      splash.classList.add('out');
      document.body.classList.remove('booting');
      renderCount(false, true);
      const end = state.entries.filter(e => dayKey(e.ts) === dayKey(new Date())).length;
      let k = 0;
      setNum(0, false);
      const up = () => { if (k < end) { setNum(++k, true); setTimeout(up, 180); } };
      setTimeout(up, 260);
      setTimeout(() => splash.remove(), 600);
    };
    splash.addEventListener('click', reveal);
    setTimeout(reveal, 1300);
  })();
})();
