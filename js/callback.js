// Google and Microsoft send you back to this page. It hands the result to the open app. An app opened from the
// iPad's Home Screen may not share storage with this page, so a code to copy across is the fallback.
const $ = id => document.getElementById(id), q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
const got = Object.fromEntries([...q, ...h]);
history.replaceState(null, '', location.pathname);
const say = (t, m) => { $('t').textContent = t; $('m').textContent = m; };
if (!got.state) say('Nothing to do here', 'Open ArtApp and start from Cloud folder.');
else {
  const bc = new BroadcastChannel('artapp-auth');
  let done = false;
  bc.onmessage = ({ data }) => { if (data.ack === got.state) { done = true; $('copy').hidden = true; say('Connected', 'You can close this page and go back to ArtApp.'); setTimeout(() => window.close(), 600); } };
  try { localStorage.setItem('artapp-auth', JSON.stringify(got)); } catch {}
  bc.postMessage({ got });
  setTimeout(() => {
    if (done) return;
    say('One more step', 'Copy the code, go back to ArtApp and tap Paste the code. Don’t send this code to anyone.');
    $('copy').hidden = false;
    $('copy').onclick = async () => { const code = btoa(JSON.stringify(got)); try { await navigator.clipboard.writeText(code); $('copy').textContent = 'Copied'; } catch { prompt('Copy this code', code); } };
  }, 1800);
}
