// The Cloud folder window: choose a service, sign in, choose the folder, and see how saving is going.
import { $, el, icon, dialog, closeDialog, toast, toggle } from './ui.js';
import { cloud, NAMES, busyJob, prepare, signIn, useFolder, drive, oneDrive, pickHere, allowHere, disconnect } from './cloud.js';

const row = (ic, t, small, f) => el('button', { class: 'pickrow', onclick: f }, icon(ic), el('span', {}, t, small && el('small', { style: { display: 'block', color: 'var(--dim)' } }, small)));
const end = (...b) => el('div', { class: 'end' }, el('button', { onclick: closeDialog }, 'Close'), ...b);
const bad = e => toast(e.message || 'That did not work');

export function cloudDialog({ now, changed }) {
  const again = () => cloudDialog({ now, changed }), linked = () => { changed(); again(); now(); };

  async function connect(service, how = {}) {
    if (!cloud.clientId(service)) return register(service, () => connect(service, how));
    if (service === 'google' && !how.pick && !how.back && !how.make) return chooseGoogle();
    const ready = prepare(service, how); // for Google this is done at once, so its page can open on the same tap
    if (!how.make) await ready;
    let run;
    const wait = () => {
      try { run = signIn(); } catch (e) { return bad(e); }
      const code = el('input', { type: 'text', placeholder: 'Code from the sign-in page', 'aria-label': 'Code from the sign-in page', autocapitalize: 'off', autocomplete: 'off' });
      const use = v => { try { run.paste(v); } catch (e) { bad(e); } };
      dialog(el('h2', {}, `Waiting for ${NAMES[service]}`), how.pick && HOLD(), el('p', {}, 'Finish signing in on the page that opened. If it shows a code, copy it, come back here and tap Paste the code.'), code,
        how.pick && row('group', 'Can’t choose a folder?', 'Let ArtApp make its own, and move it in Drive afterwards', () => { run.stop(); connect('google', { make: true }); }),
        el('div', { class: 'end' }, el('button', { onclick: () => { run.stop(); again(); } }, 'Cancel'), el('button', { class: 'main', onclick: async () => { if (code.value) return use(code.value); try { use(await navigator.clipboard.readText()); } catch { code.focus(); } } }, 'Paste the code')));
      run.done.then(r => signedIn(service, how, r)).catch(e => { bad(e); again(); });
    };
    if (how.make) return wait();
    dialog(el('h2', {}, NAMES[service]), how.pick && HOLD(), el('p', {}, how.pick ? 'Google will ask you to sign in, then to choose a folder. ArtApp can only see files it made itself, not the rest of your Drive.' : `${NAMES[service]} will open a page to sign in.`), end(el('button', { class: 'main', onclick: wait }, how.pick ? 'Choose on Google' : 'Sign in')));
  }
  // Google's page opens a folder on a tap, and only selects it on touch and hold. It does not say so.
  const HOLD = () => el('p', {}, 'On Google’s page, ', el('b', {}, 'touch and hold'), ' your folder to select it, then tap ', el('b', {}, 'Insert'), '. A plain tap only opens it. With a mouse, click it once, then click the button to insert or select it.');
  const chooseGoogle = () => dialog(el('h2', {}, NAMES.google), el('p', {}, 'Where should your drawings go? Either way, ArtApp can only see files it made itself and folders you pick.'),
    row('cloud', 'Make an ArtApp folder', 'The simplest way. You can move it into any folder in Drive afterwards, and saving carries on.', () => connect('google', { make: true })),
    row('group', 'Choose one of my folders', 'Pick it on Google’s page', () => connect('google', { pick: true })), end());
  async function signedIn(service, how, { picked }) {
    if (how.back) { linked(); return; }
    if (service === 'onedrive') return browse('root', 'OneDrive', []);
    try {
      let f = how.pick && await drive.picked(picked);
      if (how.pick && !f) return dialog(el('h2', {}, 'No folder came back'), el('p', {}, 'Google signed you in, but did not pass on a folder. ArtApp can make its own “ArtApp” folder in your Drive instead. You can move it anywhere in Drive afterwards and saving carries on.'), end(el('button', { onclick: () => connect('google') }, 'Try again'), el('button', { class: 'main', onclick: own }, 'Make the folder')));
      if (!f) return own();
      try { await useFolder('google', f); } catch (e) { if (e.signIn) throw e; return dialog(el('h2', {}, 'Google won’t let ArtApp save there'), el('p', {}, `ArtApp could not write in “${f.name}”. It can make its own “ArtApp” folder instead, and you can move that into “${f.name}” in Drive.`), end(el('button', { class: 'main', onclick: own }, 'Make the folder'))); }
      linked();
    } catch (e) { bad(e); again(); }
  }
  async function own() { try { await useFolder('google', await drive.own()); linked(); } catch (e) { bad(e); again(); } }
  async function browse(id, name, path) {
    const list = el('div', {}, el('p', {}, 'Looking…'));
    dialog(el('h2', {}, 'Choose a folder'), el('p', {}, [...path.map(p => p.name), name].join(' › ')), list, el('div', { class: 'end' }, el('button', { onclick: () => path.length ? browse(path.at(-1).id, path.at(-1).name, path.slice(0, -1)) : again() }, 'Back'),
      el('button', { class: 'main', onclick: async () => { try { await useFolder('onedrive', { id, name }); linked(); } catch (e) { bad(e); } } }, 'Save here')));
    try { const f = await oneDrive.open(id); list.replaceChildren(...(f.length ? f.map(x => row('group', x.name, '', () => browse(x.id, x.name, [...path, { id, name }]))) : [el('p', {}, 'No folders inside this one.')])); } catch (e) { list.replaceChildren(el('p', {}, e.message)); }
  }
  function register(service, next) {
    const f = el('input', { type: 'text', 'aria-label': 'Client ID', placeholder: service === 'google' ? 'Ends in .apps.googleusercontent.com' : 'Application (client) ID', autocapitalize: 'off', autocomplete: 'off' });
    const ok = v => service === 'google' ? /^\d+-[\w-]+\.apps\.googleusercontent\.com$/.test(v) : /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(v);
    dialog(el('h2', {}, `${NAMES[service]} needs a one-time setup`), el('p', {}, `${service === 'google' ? 'Google' : 'Microsoft'} only lets an app save to your folder once the app has been registered. When you have its client ID, paste it here.`), f,
      end(el('button', { class: 'main', onclick: () => { const v = f.value.trim(); if (!ok(v)) return toast('That does not look like a client ID'); cloud.setClientId(service, v); next(); } }, 'Continue')));
  }
  const here = async () => { try { await pickHere(); linked(); } catch (e) { if (e.name !== 'AbortError') bad(e); } };

  if (!cloud.on) {
    return dialog(el('h2', {}, 'Cloud folder'), el('p', {}, 'Drawings always save on this device first. Choose a folder and ArtApp keeps a copy there too, with a PSD of each one.'),
      cloud.folderPicker && row('group', NAMES.folder, 'Pick a folder inside OneDrive or Google Drive on this PC. No setup needed.', here),
      row('cloud', NAMES.google, 'Save to a folder in your Drive', () => connect('google')), row('cloud', NAMES.onedrive, 'Choose a folder in your OneDrive', () => connect('onedrive')), end());
  }
  const state = el('p', { role: 'status' }), bar = el('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Saving', 'aria-valuemin': 0, 'aria-valuemax': 100 }, el('i')), list = el('ul', { class: 'jobs' }), acts = el('div', { class: 'end' });
  const flip = ext => v => { cloud.also = v ? [...new Set([...cloud.also, ext])] : cloud.also.filter(x => x !== ext); };
  let mine = false, painted = null;
  const run = async () => { mine = true; paint(); try { await now(); } catch (e) { cloud.fail(e); } mine = false; paint(); };
  async function paint() {
    if (!state.isConnected) return;
    const s = cloud.status, all = cloud.jobs, live = all.filter(busyJob), on = mine || s === 'working' || live.length > 0, n = await cloud.waiting(), files = await cloud.filesWaiting();
    if (!cloud.on) return;
    const now = live.find(j => j.state === 'sending') || live.find(j => j.state === 'making'), what = now && (now.what === 'work' ? '' : `the ${KIND[now.what]} of `) + `“${now.name}”`;
    state.textContent = on ? (now ? now.state === 'sending' ? `Uploading ${what}…` : `Preparing ${what}…` : 'Checking your folder…') : { signin: 'Reconnect to carry on. Your drawings are safe on this device.', lost: `ArtApp can no longer reach “${cloud.folder.name}”. It may have been deleted, or its permission may have ended. Choose it again, or choose another. Your drawings are safe on this device.`,
      offline: navigator.onLine ? `The connection to ${NAMES[cloud.service]} dropped. ArtApp will try again. Your drawings are safe on this device.` : 'No connection. Drawings will upload when you are back online.', trouble: `Not finished: ${cloud.note}. ArtApp will try again. Your drawings are safe on this device.` }[s]
      || (n ? `${n} ${n === 1 ? 'drawing is' : 'drawings are'} waiting to upload.` : files ? `${files} ${files === 1 ? 'file is' : 'files are'} waiting to upload.` : 'Everything is in your folder.' + (cloud.last ? ` Last checked at ${new Date(cloud.last).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : ''));
    const part = j => j.state === 'done' ? 1 : j.state === 'sending' ? .15 + .8 * (j.size ? j.sent / j.size : 0) : j.state === 'making' ? .08 : 0, pc = all.length ? Math.round(all.reduce((a, j) => a + part(j), 0) / all.length * 100) : 0;
    bar.hidden = !on; bar.classList.toggle('seek', !now); bar.firstChild.style.width = (now ? Math.max(4, pc) : 30) + '%'; if (now) bar.setAttribute('aria-valuenow', pc); else bar.removeAttribute('aria-valuenow');
    const one = new Set(all.map(j => j.id)).size === 1, first = [...all].sort((a, b) => (a.state === 'done') - (b.state === 'done')).slice(0, 6);
    list.hidden = !all.length; list.replaceChildren(...first.map(j => el('li', { class: j.state }, el('span', {}, one ? KIND[j.what][0].toUpperCase() + KIND[j.what].slice(1) : `${j.name}, ${KIND[j.what]}`), el('small', {}, { waiting: 'Waiting', making: 'Preparing…', sending: j.sent < j.size ? `${mb(j.sent)} of ${mb(j.size)} MB` : 'Finishing…', done: 'Saved', held: 'Will try again', bad: 'Not made. ' + (j.why || '') }[j.state]))), ...(all.length > 6 ? [el('li', {}, `and ${all.length - 6} more`)] : []));
    const k = on ? 'on' : s;
    if (k === painted) return;
    painted = k;
    acts.replaceChildren(el('button', { onclick: closeDialog }, 'Close'), on ? el('button', { class: 'main', disabled: true }, 'Saving…')
      : s === 'signin' ? el('button', { class: 'main', onclick: async () => { if (cloud.service === 'folder') { if (await allowHere()) linked(); } else connect(cloud.service, { back: true }); } }, 'Reconnect')
      : s === 'lost' ? el('button', { class: 'main', onclick: () => connect(cloud.service) }, 'Choose the folder again') : el('button', { class: 'main', onclick: run }, 'Save now'));
  }
  dialog(el('h2', {}, 'Cloud folder'), el('p', {}, el('b', {}, cloud.folder.name), ` in ${NAMES[cloud.service]}`, cloud.folder.own && '. ArtApp made this folder at the top of your Drive. You can move it.'), 
    el('div', { class: 'where' }, drive.link() && el('a', { href: drive.link(), target: '_blank', rel: 'noopener' }, 'Open it in Drive'), el('button', { onclick: () => cloud.service === 'folder' ? here() : connect(cloud.service) }, 'Change folder')), state, bar, list,
    el('h3', {}, 'Beside each drawing, also keep a'), ...[['psd', 'PSD, with layers'], ['tiff', 'TIFF'], ['png', 'PNG'], ['jpeg', 'JPEG']].map(([k, t]) => toggle(t, cloud.also.includes(k), flip(k))),
    toggle('Only make these on Save now', cloud.byHand, v => { cloud.byHand = v; }),
    el('p', {}, 'A PSD is often ten times the size of the drawing or more. Normally these are made each time you go back to your drawings. You can close this window while saving carries on. Keep ArtApp open until it has finished.'),
    el('button', { class: 'quiet', onclick: () => { disconnect(); changed(); again(); } }, 'Stop using this folder'), acts);
  cloud.onprogress = paint; paint();
}
const KIND = { work: 'drawing', psd: 'PSD', tif: 'TIFF', png: 'PNG', jpg: 'JPEG' }, mb = n => (n / 1e6).toFixed(n < 1e7 ? 1 : 0);
