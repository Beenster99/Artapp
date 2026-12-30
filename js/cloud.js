// Saving to a folder you choose: Google Drive, OneDrive, or a folder on this computer.
// The device always has its own copy. A drawing waits here until its upload has finished, so a lost
// connection only delays it. If a drawing changed in two places, both versions are kept.
import * as store from './store.js';
import { GOOGLE_CLIENT, MICROSOFT_CLIENT } from './config.js';

const KEY = 'artapp-cloud', WORK = 'ArtApp working files';
export const hosts = { google: 'https://www.googleapis.com', googleSign: 'https://accounts.google.com/o/oauth2/v2/auth', graph: 'https://graph.microsoft.com/v1.0', ms: 'https://login.microsoftonline.com/consumers/oauth2/v2.0' };
export const NAMES = { google: 'Google Drive', onedrive: 'OneDrive', folder: 'Folder on this computer' };
export const uidOf = d => d.uid || d.id;
export const cleanName = n => n.replace(/[\\/:*?"<>|#%\u0000-\u001f]+/g, '-').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 100) || 'Sketch';
const workName = d => `${cleanName(d.name)} ~${uidOf(d)}.artapp`, uidIn = n => /~([a-z0-9]+)\.artapp$/.exec(n)?.[1], titleIn = n => n.replace(/ ~[a-z0-9]+\.artapp$/, '');
class SignIn extends Error { constructor() { super('Sign in again'); this.signIn = true; } }
class Dropped extends Error { constructor() { super('The connection dropped'); this.dropped = true; } }
class Lost extends Error { constructor() { super('The folder cannot be reached'); this.lost = true; } }

let S = { service: null, folder: null, work: null, token: null, ids: {}, also: ['psd'] };
try { Object.assign(S, JSON.parse(localStorage.getItem(KEY)) || {}); } catch {}
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
export const cloud = {
  status: 'off', note: '', others: [], onstatus: () => {}, onprogress: () => {}, onpull: () => {}, live: () => null, // live: the drawing that is open, if any
  get on() { return !!(S.service && S.work); }, get service() { return S.service; }, get folder() { return S.folder; }, get also() { return S.also; },
  set also(v) { S.also = v; keep(); }, get byHand() { return !!S.byHand; }, set byHand(v) { S.byHand = v; keep(); }, // byHand: PSDs and pictures only on Save now
  clientId: k => S.ids[k] || (k === 'google' ? GOOGLE_CLIENT : MICROSOFT_CLIENT), setClientId(k, v) { S.ids[k] = v.trim(); keep(); },
  folderPicker: typeof showDirectoryPicker === 'function',
  waiting: async () => cloud.on ? (await store.list()).filter(d => !d.deleted && !upToDate(d)).length : 0,
  upToDate: d => cloud.on && upToDate(d), get jobs() { return [...jobs.values()]; }, get last() { return S.last; },
};
const say = (status, note = '') => { cloud.status = status; cloud.note = note; cloud.onstatus(); cloud.onprogress(); };
cloud.fail = e => { console.warn('cloud', e); for (const j of jobs.values()) if (going(j)) j.state = 'held'; say('trouble', e.message || 'something went wrong'); };
cloud.filesWaiting = async () => cloud.on ? (await store.extra.keys('out/')).length : 0;
const place = () => S.service + ':' + S.work;
// What this folder has of a drawing. Folders used before are remembered, so going back to one does not send everything again.
const base = d => d.cloud?.place === place() ? d.cloud : d.cloud?.was?.[place()] || null;
const upToDate = d => base(d)?.modified === d.modified;

/* ---------- what is happening, for the Cloud folder window ---------- */
// One job for each file. States: waiting, making, sending, done, held (will be tried again), bad (could not be made).
const jobs = new Map(), going = j => j.state === 'waiting' || j.state === 'making' || j.state === 'sending';
let sending = null;
export const busyJob = going;
export function job(d, what, state, more) {
  const k = d.id + '/' + what;
  if (state === 'waiting' && !cloud.jobs.some(going)) jobs.clear(); // a new round
  const j = { ...jobs.get(k), id: d.id, name: d.name, what, state, ...more };
  jobs.set(k, j); if (state === 'sending') sending = j; else if (sending?.id === d.id && sending.what === what) sending = null;
  cloud.onprogress();
}
// Nothing is allowed to wait for ever: each step has a limit, and says which step it was when it runs out.
export const limits = { quiet: 60000, answer: 120000 };
export const within = (p, ms, what) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error(what + ' took too long')), ms); })]).finally(() => clearTimeout(t)); };
let stopper = new AbortController();
const stalled = () => new Error(`${NAMES[S.service] || 'The service'} stopped answering`);
// fetch, given up when nothing arrives for a minute
async function web(url, o = {}) {
  const c = new AbortController(), cut = () => c.abort(), stop = stopper.signal; let t, slow = false;
  const wait = () => { clearTimeout(t); t = setTimeout(() => { slow = true; c.abort(); }, limits.quiet); };
  stop.addEventListener('abort', cut); wait();
  try {
    const r = await fetch(url, { ...o, signal: c.signal });
    if (!r.body) return r;
    const parts = [], from = r.body.getReader();
    for (;;) { wait(); const { done, value } = await from.read(); if (done) break; parts.push(value); }
    return new Response(new Blob(parts), { status: r.status, headers: r.headers });
  } catch (e) { if (slow) throw stalled(); if (e instanceof TypeError) throw new Dropped(); throw e; } finally { clearTimeout(t); stop.removeEventListener('abort', cut); }
}
// Sends a file. Not fetch, because that cannot say how much has gone.
const upload = (url, { method, headers, body }, from = 0) => new Promise((ok, no) => {
  const x = new XMLHttpRequest(), stop = stopper.signal, cut = () => x.abort(); let t;
  const wait = ms => { clearTimeout(t); t = setTimeout(() => { no(stalled()); x.abort(); }, ms); }, end = () => { clearTimeout(t); stop.removeEventListener('abort', cut); };
  x.open(method, url); for (const [k, v] of Object.entries(headers || {})) x.setRequestHeader(k, v);
  x.upload.onprogress = e => { if (sending) { sending.sent = Math.min(sending.size, from + e.loaded); cloud.onprogress(); } wait(e.loaded < e.total ? limits.quiet : limits.answer); };
  x.onload = () => { end(); ok(new Response(x.responseText || null, { status: x.status })); };
  x.onerror = () => { end(); no(new Dropped()); }; x.onabort = () => { end(); no(new Error('Saving was stopped')); };
  stop.addEventListener('abort', cut); wait(limits.quiet); x.send(body);
});

/* ---------- signing in ---------- */
const back = () => new URL('callback.html', location.href.split(/[?#]/)[0]).href;
const rand = n => { const b = crypto.getRandomValues(new Uint8Array(n)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, ''); };
let pend = null;
// Prepares the sign-in page's address. Kept apart from opening it, because browsers only open a page straight after a tap.
export async function prepare(service, { pick = false } = {}) {
  const state = rand(18);
  if (service === 'google') {
    const q = new URLSearchParams({ client_id: cloud.clientId('google'), redirect_uri: back(), response_type: 'token', scope: 'https://www.googleapis.com/auth/drive.file', state });
    if (pick) { q.set('prompt', 'consent'); q.set('trigger_onepick', 'true'); q.set('allow_folder_selection', 'true'); q.set('mimetypes', 'application/vnd.google-apps.folder'); }
    pend = { service, state, url: hosts.googleSign + '?' + q };
  } else {
    const verifier = rand(48), hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...hash)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
    pend = { service, state, verifier, url: `${hosts.ms}/authorize?` + new URLSearchParams({ client_id: cloud.clientId('onedrive'), redirect_uri: back(), response_type: 'code', response_mode: 'fragment', scope: 'Files.ReadWrite offline_access', state, code_challenge: challenge, code_challenge_method: 'S256' }) };
  }
}
// Opens the page and waits for the answer. paste(code) finishes by hand when the answer cannot come across by itself.
export function signIn() {
  const p = pend, bc = new BroadcastChannel('artapp-auth');
  localStorage.removeItem('artapp-auth');
  window.open(p.url, '_blank');
  let finish, stop;
  const done = new Promise((ok, no) => {
    const take = got => { if (!got || got.state !== p.state) return false; end(); bc.postMessage({ ack: p.state }); setTimeout(() => bc.close(), 500); localStorage.removeItem('artapp-auth'); accept(p, got).then(ok, no); return true; };
    const look = () => { try { take(JSON.parse(localStorage.getItem('artapp-auth'))); } catch {} };
    const t = setInterval(look, 1000), end = () => { clearInterval(t); bc.onmessage = null; };
    bc.onmessage = ({ data }) => take(data.got);
    finish = code => { let got; try { got = JSON.parse(atob(code.trim())); } catch {} if (!take(got)) throw new Error('That is not the code from the sign-in page. Copy it again.'); };
    stop = () => { end(); bc.close(); };
  });
  return { done, paste: finish, stop };
}
async function accept(p, got) {
  if (got.error) throw new Error(got.error === 'access_denied' ? 'The sign-in was cancelled.' : 'The sign-in did not work: ' + (got.error_description || got.error));
  if (p.service === 'google') {
    if (!got.access_token) throw new Error('Google did not finish the sign-in.');
    S.token = { service: 'google', access: got.access_token, until: Date.now() + (+got.expires_in || 3600) * 1000 - 60000 };
  } else await msToken({ grant_type: 'authorization_code', code: got.code, code_verifier: p.verifier, redirect_uri: back() });
  keep();
  return { picked: (got.picked_file_ids || '').split(',').filter(Boolean) };
}
async function msToken(q) {
  const r = await web(`${hosts.ms}/token`, { method: 'POST', body: new URLSearchParams({ client_id: cloud.clientId('onedrive'), scope: 'Files.ReadWrite offline_access', ...q }) }), j = await r.json().catch(() => ({}));
  if (!r.ok) { if (q.grant_type === 'refresh_token' && r.status < 500) throw new SignIn(); throw new Error('Microsoft did not finish the sign-in.'); }
  S.token = { service: 'onedrive', access: j.access_token, refresh: j.refresh_token || S.token?.refresh, until: Date.now() + j.expires_in * 1000 - 60000 };
  keep();
}
async function token(service) {
  if (S.token?.service !== service) throw new SignIn();
  if (Date.now() < S.token.until) return S.token.access;
  if (service === 'onedrive' && S.token.refresh) { await msToken({ grant_type: 'refresh_token', refresh_token: S.token.refresh }); return S.token.access; }
  throw new SignIn();
}
async function call(service, url, o = {}) {
  const { raw, okMissing, ...opts } = o, r = await (opts.body instanceof Blob ? upload : web)(url, { ...opts, headers: { ...opts.headers, Authorization: 'Bearer ' + await token(service) } });
  if (r.status === 401) { if (S.token) { S.token.until = 0; keep(); } throw new SignIn(); }
  if (r.status === 404 && okMissing) return null;
  if (!r.ok) {
    const off = r.status === 403 && /accessNotConfigured|SERVICE_DISABLED/.test(await r.clone().text().catch(() => ''));
    const e = new Error(off ? 'Google Drive API is switched off in your Google project. Turn it on, wait a few minutes and try again' : r.status === 403 || r.status === 429 ? `${NAMES[service]} refused for now` : r.status === 507 ? 'Your cloud storage is full' : `${NAMES[service]} answered with error ${r.status}`); e.code = r.status; throw e;
  }
  return raw ? r : r.status === 204 ? null : r.json();
}

/* ---------- the three kinds of folder ---------- */
// Each has: list(folder), stat(id), put({folder, name, blob, id}), rename, get(id), folder(name, parent). rev changes whenever a file's content does.
const FOLDER = 'application/vnd.google-apps.folder', quote = s => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const g = (p, o) => call('google', hosts.google + p, o), gFile = f => f && { id: f.id, name: f.name, rev: f.headRevisionId || f.md5Checksum, stamp: f.appProperties?.version, at: +new Date(f.modifiedTime) };
const m = (p, o) => call('onedrive', hosts.graph + '/me/drive' + p, o), mFile = f => f && { id: f.id, name: f.name, rev: f.cTag, at: +new Date(f.lastModifiedDateTime) };
const F = 'id,name,headRevisionId,md5Checksum,modifiedTime,trashed,appProperties';
const dirs = {}; // open folders on this computer, by name
const KINDS = {
  google: {
    async list(folder) { const out = []; let page = ''; do { const r = await g(`/drive/v3/files?${new URLSearchParams({ q: `${quote(folder)} in parents and trashed=false and mimeType!='${FOLDER}'`, fields: `nextPageToken,files(${F})`, pageSize: 1000, ...(page && { pageToken: page }) })}`); out.push(...r.files.map(gFile)); page = r.nextPageToken; } while (page); return out; },
    async stat(id) { const f = await g(`/drive/v3/files/${id}?fields=${F}`, { okMissing: true }); return f && !f.trashed ? gFile(f) : null; },
    async put({ folder, name, blob, id, stamp }) {
      const meta = JSON.stringify({ name, ...(!id && { parents: [folder] }), ...(stamp && { appProperties: { version: String(stamp) } }) }), path = `/upload/drive/v3/files${id ? '/' + id : ''}`, method = id ? 'PATCH' : 'POST', type = blob.type || 'application/octet-stream';
      if (blob.size < 4e6) {
        const edge = 'artapp' + rand(9), body = new Blob([`--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${edge}\r\nContent-Type: ${type}\r\n\r\n`, blob, `\r\n--${edge}--`]);
        return gFile(await g(`${path}?uploadType=multipart&fields=${F}`, { method, headers: { 'Content-Type': `multipart/related; boundary=${edge}` }, body }));
      }
      const r = await g(`${path}?uploadType=resumable&fields=${F}`, { method, raw: true, headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(blob.size) }, body: meta });
      const to = r.headers.get('Location');
      if (!to) throw new Error('Google Drive did not accept a file this large');
      return gFile(await call('google', to, { method: 'PUT', body: blob }));
    },
    get: async (id, first) => (await g(`/drive/v3/files/${id}?alt=media`, { raw: true, ...(first && { headers: { Range: `bytes=0-${first - 1}` } }) })).blob(),
    copy: async (id, { folder, name, stamp }) => gFile(await g(`/drive/v3/files/${id}/copy?fields=${F}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, parents: [folder], ...(stamp && { appProperties: { version: String(stamp) } }) }) })),
    async folder(name, parent) {
      const q = `name=${quote(name)} and mimeType='${FOLDER}' and trashed=false` + (parent ? ` and ${quote(parent)} in parents` : ''), r = await g(`/drive/v3/files?${new URLSearchParams({ q, fields: 'files(id,name)', orderBy: 'createdTime' })}`);
      return r.files[0] || g('/drive/v3/files?fields=id,name', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, ...(parent && { parents: [parent] }) }) });
    },
    name: async id => (await g(`/drive/v3/files/${id}?fields=name,mimeType`)),
  },
  onedrive: {
    async list(folder, kind = 'file') { const out = []; let url = `/items/${folder}/children?$top=200`; while (url) { const r = await m(url); out.push(...r.value.filter(f => f[kind])); const n = r['@odata.nextLink']; url = n && n.slice(n.indexOf('/me/drive') + 9); } return out.map(mFile); },
    async stat(id) { const f = await m(`/items/${id}`, { okMissing: true }); return f && !f.deleted ? mFile(f) : null; },
    async put({ folder, name, blob, id }) {
      const path = id ? `/items/${id}` : `/items/${folder}:/${encodeURIComponent(name)}:`, s = await m(`${path}/createUploadSession`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': id ? 'replace' : 'rename' } }) });
      const PART = 327680 * 16; let last;
      for (let i = 0; i < blob.size; i += PART) { const end = Math.min(blob.size, i + PART), r = await upload(s.uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${i}-${end - 1}/${blob.size}` }, body: blob.slice(i, end) }, i); if (!r.ok) throw new Error(`OneDrive answered with error ${r.status}`); last = await r.json(); }
      if (id && last.name !== name) last = await m(`/items/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }).catch(() => last); // the old name stays if the new one is taken
      return mFile(last);
    },
    async get(id, first) { const f = await m(`/items/${id}`), r = await web(f['@microsoft.graph.downloadUrl'], first ? { headers: { Range: `bytes=0-${first - 1}` } } : {}); if (!r.ok) throw new Error(`OneDrive answered with error ${r.status}`); return r.blob(); },
    async folder(name, parent) { const f = (await this.list(parent, 'folder')).find(x => x.name === name); return f || mFile(await m(`/items/${parent}/children`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }) })); },
  },
  folder: {
    async dir(id) {
      const top = dirs.top = dirs.top || await store.extra.get('handle');
      if (!top || await top.queryPermission({ mode: 'readwrite' }) !== 'granted') throw new SignIn();
      return id === 'work' ? top.getDirectoryHandle(WORK, { create: true }) : top;
    },
    split: id => { const i = id.indexOf('/'); return [id.slice(0, i), id.slice(i + 1)]; },
    async list(folder) { const d = await this.dir(folder), out = []; for await (const [name, h] of d.entries()) if (h.kind === 'file') { const f = await h.getFile(); out.push({ id: folder + '/' + name, name, rev: f.lastModified + '-' + f.size, at: f.lastModified }); } return out; },
    async stat(id) { const [folder, name] = this.split(id), d = await this.dir(folder); try { const f = await (await d.getFileHandle(name)).getFile(); return { id, name, rev: f.lastModified + '-' + f.size, at: f.lastModified }; } catch (e) { if (e.name === 'NotFoundError') return null; throw e; } },
    async put({ folder, name, blob, id }) {
      const d = await this.dir(folder), old = id && this.split(id)[1];
      if (old !== name) for (let i = 2, n = name; await this.stat(folder + '/' + n); i++) { n = name = name.replace(/( \(\d+\))?(\.\w+)$/, ` (${i})$2`); } // never write over someone else's file
      const w = await (await d.getFileHandle(name, { create: true })).createWritable(); // the old file stays until this one is complete
      try { await w.write(blob); await w.close(); } catch (e) { await w.abort?.().catch(() => {}); throw e; }
      if (old && old !== name) await d.removeEntry(old).catch(() => {});
      return this.stat(folder + '/' + name);
    },
    async get(id) { const [folder, name] = this.split(id); return (await (await this.dir(folder)).getFileHandle(name)).getFile(); },
  },
};
const K = () => KINDS[S.service];

/* ---------- choosing the folder ---------- */
export async function useFolder(service, folder) { // folder: {id, name}. Making the working folder inside it proves the app can write there.
  const work = service === 'folder' ? { id: 'work' } : await KINDS[service].folder(WORK, folder.id);
  if (service === 'folder') await KINDS.folder.dir('work');
  if (S.work !== work.id) { cut(); await busy; jobs.clear(); } // anything still going to the old folder stops first
  Object.assign(S, { service, folder, work: work.id }); keep(); say('idle');
}
export const drive = {
  own: async () => ({ ...await KINDS.google.folder('ArtApp'), own: true }), // own: made by ArtApp, not chosen
  link: () => S.service === 'google' ? 'https://drive.google.com/drive/folders/' + S.folder.id : null,
  async picked(ids) { for (const id of ids) { const f = await KINDS.google.name(id); if (f.mimeType === FOLDER) return { id, name: f.name }; } return null; },
};
export const oneDrive = { async open(id = 'root') { return KINDS.onedrive.list(id, 'folder'); }, make: (name, parent) => KINDS.onedrive.folder(name, parent) };
export async function pickHere() { const h = await showDirectoryPicker({ id: 'artapp', mode: 'readwrite' }); dirs.top = h; await store.extra.put('handle', h); await useFolder('folder', { id: 'top', name: h.name }); }
export const allowHere = async () => { const h = dirs.top || await store.extra.get('handle'); return !!h && await h.requestPermission({ mode: 'readwrite' }) === 'granted'; };
const cut = () => { stopper.abort(); stopper = new AbortController(); };
export function disconnect() { cut(); clearTimeout(retryT); jobs.clear(); Object.assign(S, { service: null, folder: null, work: null, token: null, last: null }); keep(); cloud.others = []; say('off'); }

/* ---------- finished files (PSD and so on) waiting to go ---------- */
const EXT = { psd: 'psd', tiff: 'tif', png: 'png', jpeg: 'jpg' };
export const extOf = k => EXT[k];
// Which finished files still have to be made. Not for a drawing that came from another device and has not been touched here.
export async function missing(d) {
  const b = base(d), out = [];
  if (b?.pulled === d.modified) return out;
  for (const k of S.also) if (b?.out?.[EXT[k]]?.made !== d.modified && (await store.extra.get(`out/${d.id}/${EXT[k]}`))?.modified !== d.modified) out.push(k);
  return out;
}
export async function hold(d, ext, blob) { await store.extra.put(`out/${d.id}/${ext}`, { blob, modified: d.modified }); }
async function sendFinished(d) {
  for (const k of await store.extra.keys(`out/${d.id}/`)) {
    const ext = k.split('/')[2], f = await store.extra.get(k), name = `${cleanName(d.name)}.${ext}`, was = base(d)?.out?.[ext];
    if (!f) continue;
    job(d, ext, 'sending', { size: f.blob.size, sent: 0 });
    const now = was && await K().stat(was.id), mine = now && now.rev === was.rev; // changed by other software: leave it alone and write a new one
    const r = await K().put({ folder: S.folder.id, name, blob: f.blob, id: mine ? was.id : null });
    await note(d, c => ({ ...c, out: { ...c.out, [ext]: { id: r.id, rev: r.rev, made: f.modified } } }));
    job(d, ext, 'done');
    const again = await store.extra.get(k);
    if (again?.modified === f.modified) await store.extra.remove(k);
  }
}
// Records what the cloud has, both on the device and in the open drawing.
async function note(d, change) {
  const now = await store.get(d.id), { was, ...old } = now.cloud || {}, seen = { ...was, ...(old.place && { [old.place]: old }) }, c = { ...change(base(now) || {}), place: place() };
  delete seen[c.place]; if (Object.keys(seen).length) c.was = Object.fromEntries(Object.entries(seen).slice(-5)); else delete c.was;
  await store.patch(d.id, { cloud: c });
  d.cloud = c;
  const l = cloud.live(); if (l?.id === d.id) l.cloud = c;
}

/* ---------- keeping both sides the same ---------- */
let busy = null, again = false, retryT, gap = 60000, prepareOpen = async () => {};
export const beforeBackup = f => { prepareOpen = f; };
export function sync() {
  if (!cloud.on) { say('off'); return Promise.resolve(); }
  if (busy) { again = true; return busy; }
  clearTimeout(retryT); let got = false;
  const run = async () => { got = true; do { again = false; await once(); } while (again); };
  // Two copies of the app must not save at once, but a copy asleep in the background must not block this one for ever.
  const own = async () => { if (!navigator.locks) return run(); const c = new AbortController(), t = setTimeout(() => c.abort(), limits.quiet); try { await navigator.locks.request('artapp-sync', { signal: c.signal }, () => { clearTimeout(t); return run(); }); } catch (e) { throw got ? e : new Error('Another ArtApp window is still saving. Close it'); } finally { clearTimeout(t); } };
  busy = own().then(() => { gap = 60000; S.last = Date.now(); keep(); for (const [k, j] of jobs) if (j.what === 'work' && j.state === 'waiting') jobs.delete(k); say('idle'); }).catch(e => {
    for (const j of jobs.values()) if (j.state !== 'making' && going(j)) j.state = 'held';
    sending = null;
    if (!cloud.on) return say('off');
    if (!e.signIn && !e.lost) { retryT = setTimeout(sync, gap); gap = Math.min(gap * 2, 900000); }
    if (e.signIn) say('signin'); else if (e.lost) say('lost'); else if (e.dropped || !navigator.onLine) say('offline'); else { console.warn('cloud', e); say('trouble', e.message); }
  }).finally(() => { busy = null; });
  return busy;
}
async function send(d, id) {
  for (let i = 0; i < 4; i++) { // a drawing that is open can change while it is being read
    job(d, 'work', 'making'); await within(prepareOpen(d.id), limits.quiet, 'Saving on this device');
    const before = await store.get(d.id), blob = await store.backup(d.id), after = await store.get(d.id);
    if (before.modified !== after.modified) continue;
    job(d, 'work', 'sending', { size: blob.size, sent: 0 });
    const r = await K().put({ folder: S.work, name: workName(after), blob, id, stamp: after.modified });
    await note(d, c => ({ ...c, id: r.id, rev: r.rev, modified: after.modified }));
    job(d, 'work', 'done');
    return;
  }
}
// Changes a drawing on the device only while no window has it open, and only if it is still the drawing we looked at.
// Downloading takes a while, and somebody may have started to draw on it in the meantime. It is sorted out the next time instead.
async function alone(d, fn) {
  const go = async () => { const now = await store.get(d.id); if (cloud.live()?.id === d.id || !now || now.deleted || now.modified !== d.modified) return false; await fn(); return true; };
  return navigator.locks ? navigator.locks.request('artapp-' + d.id, { ifAvailable: true }, l => l ? go() : false) : go();
}
// Is the file in the folder this very version? Its version is kept with it on Google Drive; elsewhere, or in older files, it is near the start.
async function sameThere(d, there) {
  let v = there.stamp;
  try { v ||= /"modified":(\d+)/.exec(await (await K().get(there.id, 65536)).slice(0, 65536).text())?.[1]; } catch (e) { if (e.signIn || e.dropped) throw e; }
  return +v === d.modified;
}
// After a change of folder, what is already in the same cloud is copied there by the cloud itself. Nothing has to be uploaded.
async function copyOver(d) {
  const c = d.cloud;
  if (!K().copy || !c?.id || c.modified !== d.modified || !c.place?.startsWith(S.service + ':')) return false;
  const go = async (id, folder, name, stamp) => { try { return await K().copy(id, { folder, name, stamp }); } catch (e) { if (e.code) return null; throw e; } }; // gone, or not allowed: upload it
  job(d, 'work', 'making');
  const r = await go(c.id, S.work, workName(d), d.modified), out = {};
  if (!r) return false;
  for (const [ext, o] of Object.entries(c.out || {})) if (o.made === d.modified) { const f = await go(o.id, S.folder.id, `${cleanName(d.name)}.${ext}`); if (f) out[ext] = { id: f.id, rev: f.rev, made: o.made }; }
  await note(d, () => ({ id: r.id, rev: r.rev, modified: d.modified, out, ...(c.pulled && { pulled: c.pulled }) }));
  job(d, 'work', 'done');
  return true;
}
async function once() {
  say('working');
  // The folder may be in the bin, or a new permission may no longer cover it. Without this check, uploads would go astray.
  if (S.service !== 'folder') for (const id of [S.work, S.folder.id]) if (id !== 'root' && !await K().stat(id)) throw new Lost();
  const files = new Map();
  for (const f of await K().list(S.work)) { const u = uidIn(f.name); if (u && !(files.get(u)?.at > f.at)) files.set(u, f); }
  const docs = await store.list(), known = new Set(docs.map(uidOf)), live = cloud.live()?.id, later = new Set();
  for (const d of docs) if (!d.deleted && !base(d) && files.has(uidOf(d)) && await sameThere(d, files.get(uidOf(d)))) { const f = files.get(uidOf(d)); await note(d, c => ({ ...c, id: f.id, rev: f.rev, modified: d.modified })); }
  for (const d of docs) if (!d.deleted && !upToDate(d) && !going(jobs.get(d.id + '/work') || {})) job(d, 'work', 'waiting');
  for (const d of docs) {
    if (d.deleted) continue;
    const there = files.get(uidOf(d)), b = base(d), changed = !upToDate(d), moved = there && there.rev !== b?.rev;
    if (there && moved && !changed) { if (d.id !== live) { const file = await K().get(there.id); if (await alone(d, async () => { await store.restore(file, { over: d.id, cloud: { ...b, place: place(), id: there.id, rev: there.rev } }); const n = await store.get(d.id); await note(n, c => ({ ...c, modified: n.modified, pulled: n.modified })); })) cloud.onpull(); } }
    else if (there && moved && changed) {
      if (d.id === live) { later.add(d.id); continue; } // sorted out when it is closed
      const blob = await K().get(there.id), uid = store.newId(), name = d.name + ' (from this device)';
      if (!await alone(d, () => store.patch(d.id, { uid, name, cloud: null }))) { later.add(d.id); continue; }
      const o = await store.restore(blob, { cloud: { place: place(), id: there.id, rev: there.rev } }); await note(o, c => ({ ...c, modified: o.modified, pulled: o.modified }));
      await send(await store.get(d.id), null);
      cloud.conflict?.(d.name); cloud.onpull();
    } else if (changed && (there || !await copyOver(d))) await send(d, there?.id || null);
  }
  // The PSDs and pictures are many times larger, so they wait until every drawing is safe.
  for (const { id } of docs) { const d = !later.has(id) && await store.get(id); if (d && !d.deleted) await sendFinished(d); }
  const gone = JSON.parse(localStorage.getItem('artapp-gone') || '[]');
  cloud.others = [...files].filter(([u]) => !known.has(u) && !gone.includes(u)).map(([uid, f]) => ({ uid, id: f.id, rev: f.rev, name: titleIn(f.name), at: f.at }));
  cloud.onpull();
}
export async function fetchOther(o) {
  const d = await store.restore(await K().get(o.id), { cloud: { place: place(), id: o.id, rev: o.rev } });
  await note(d, c => ({ ...c, modified: d.modified, pulled: d.modified }));
  cloud.others = cloud.others.filter(x => x !== o);
  return d.id;
}
// A drawing removed for good here stays in the cloud, but is not offered again.
export function forget(d) { const l = JSON.parse(localStorage.getItem('artapp-gone') || '[]'); localStorage.setItem('artapp-gone', JSON.stringify([...l, uidOf(d)].slice(-500))); }
addEventListener('online', () => sync());
