// Stand-ins for Google Drive and OneDrive, kept in memory. They copy the documented behaviour that ArtApp relies on.
const http = require('http');
exports.start = () => new Promise(ready => {
  const c = { files: new Map(), n: 0, down: false, dropUploads: 0, badToken: false, noPick: false, log: [] }, up = new Map();
  const add = f => { const x = { id: 'f' + ++c.n, rev: 1, at: Date.now(), ...f }; c.files.set(x.id, x); return x; };
  c.add = add; c.folder = add({ name: 'My art', dir: true, parent: 'root' });
  const G = f => ({ id: f.id, name: f.name, headRevisionId: 'r' + f.rev, modifiedTime: new Date(f.at).toISOString(), trashed: false, appProperties: f.props, mimeType: f.dir ? 'application/vnd.google-apps.folder' : 'x' });
  const M = f => ({ id: f.id, name: f.name, cTag: 'c' + f.rev, lastModifiedDateTime: new Date(f.at).toISOString(), ...(f.dir ? { folder: {} } : { file: {} }), '@microsoft.graph.downloadUrl': c.url + '/dl/' + f.id });
  const s = http.createServer((q, r) => {
    const parts = []; q.on('data', d => parts.push(d)); q.on('end', () => {
      const u = new URL(q.url, c.url), P = u.pathname, body = Buffer.concat(parts), js = () => JSON.parse(body.toString() || '{}');
      const send = (code, v, h = {}) => { r.writeHead(code, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*, Authorization', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*', 'Content-Type': 'application/json', ...h }); r.end(v === undefined ? '' : Buffer.isBuffer(v) ? v : JSON.stringify(v)); };
      if (q.method === 'OPTIONS') return send(204);
      if (c.down) return r.destroy();
      if (c.slow && !q.slept && (u.searchParams.get('alt') || P.startsWith('/dl/'))) { q.slept = true; c.going = true; const real = send; return setTimeout(() => real(200, c.files.get(P.split('/').pop()).data, { 'Content-Type': 'application/octet-stream' }), c.slow); }
      if (c.hang && (P.startsWith('/put/') || P.startsWith('/upload/'))) { c.hung = (c.hung || 0) + 1; return; }
      c.log.push(q.method + ' ' + P);
      if (P === '/gsign') { if (c.stuck && u.searchParams.get('trigger_onepick')) return send(200, {}); const back = u.searchParams.get('redirect_uri'), pick = u.searchParams.get('trigger_onepick') && !c.noPick; return send(302, undefined, { Location: `${back}#${new URLSearchParams({ access_token: 'tok', expires_in: 3600, state: u.searchParams.get('state'), ...(pick && { picked_file_ids: c.folder.id }) })}` }); }
      if (P === '/ms/authorize') { c.challenge = u.searchParams.get('code_challenge'); return send(302, undefined, { Location: `${u.searchParams.get('redirect_uri')}#${new URLSearchParams({ code: 'abc', state: u.searchParams.get('state') })}` }); }
      if (P === '/ms/token') { const f = new URLSearchParams(body.toString()); if (f.get('grant_type') === 'authorization_code' && require('crypto').createHash('sha256').update(f.get('code_verifier')).digest('base64url') !== c.challenge) return send(400, { error: 'invalid_grant' }); return send(200, { access_token: 'tok', refresh_token: 'ref', expires_in: 3600 }); }
      if (P.startsWith('/dl/')) return send(200, c.files.get(P.slice(4)).data, { 'Content-Type': 'application/octet-stream' });
      if (P.startsWith('/put/')) {
        if (c.dropUploads) { c.dropUploads--; return r.destroy(); }
        const t = up.get(P); t.got.push(body); const m = /bytes (\d+)-(\d+)\/(\d+)/.exec(q.headers['content-range'] || '');
        if (m && +m[2] + 1 < +m[3]) return send(202, {});
        let f = t.id && c.files.get(t.id); const data = Buffer.concat(t.got); if (f) Object.assign(f, { data, name: t.rename || f.name, props: t.props || f.props, rev: f.rev + 1, at: Date.now() }); else f = add({ name: t.name, parent: t.parent, data, props: t.props });
        return send(200, t.google ? G(f) : M(f));
      }
      if (q.headers.authorization !== 'Bearer tok' || c.badToken) return send(401, {});
      if (c.apiOff) return send(403, { error: { errors: [{ reason: 'accessNotConfigured' }] } });
      const kids = p => [...c.files.values()].filter(f => f.parent === p && !f.gone);
      if (P.startsWith('/upload/drive/v3/files')) {
        const id = P.split('/')[5];
        if (u.searchParams.get('uploadType') === 'multipart') { if (c.dropUploads) { c.dropUploads--; return r.destroy(); } const edge = '--' + /boundary=(\S+)/.exec(q.headers['content-type'])[1], t = body.toString('latin1'), a = t.indexOf('{'), b = t.indexOf('\r\n' + edge, a), meta = JSON.parse(body.subarray(a, b).toString()), d0 = t.indexOf('\r\n\r\n', b) + 4, data = body.subarray(d0, t.lastIndexOf('\r\n' + edge + '--')); let f = id && c.files.get(id); if (f) Object.assign(f, { data, name: meta.name, props: meta.appProperties || f.props, rev: f.rev + 1, at: Date.now() }); else f = add({ name: meta.name, parent: meta.parents[0], data, props: meta.appProperties }); return send(200, G(f)); }
        const meta = js(), k = '/put/' + ++c.n; up.set(k, { google: true, id, name: meta.name, rename: meta.name, parent: meta.parents?.[0], props: meta.appProperties, got: [] }); return send(200, {}, { Location: c.url + k });
      }
      if (P === '/drive/v3/files' && q.method === 'POST') { const m = js(); return send(200, G(add({ name: m.name, dir: true, parent: m.parents?.[0] || 'root' }))); }
      if (P === '/drive/v3/files') { const w = u.searchParams.get('q'), parent = /'([^']+)' in parents/.exec(w)?.[1], name = /name='([^']+)'/.exec(w)?.[1], dir = !w.includes('mimeType!='); return send(200, { files: [...c.files.values()].filter(f => !f.gone && f !== c.folder && (!parent || f.parent === parent) && (!name || f.name === name) && !!f.dir === dir).map(G) }); }
      const cp = /^\/drive\/v3\/files\/(\w+)\/copy$/.exec(P); if (cp) { const f = c.files.get(cp[1]), j = js(); return !f || f.gone ? send(404, {}) : send(200, G(add({ name: j.name, parent: j.parents[0], data: f.data, props: j.appProperties }))); }
      let m = /^\/drive\/v3\/files\/(\w+)$/.exec(P); if (m) { const f = c.files.get(m[1]); return !f || f.gone ? send(404, {}) : u.searchParams.get('alt') ? send(200, f.data, { 'Content-Type': 'application/octet-stream' }) : send(200, G(f)); }
      m = /^\/graph\/me\/drive\/items\/([^/:]+)(.*)$/.exec(P); if (m) {
        const [, id, rest] = m, f = c.files.get(id);
        if (rest === '/children') { if (q.method === 'POST') return send(201, M(add({ name: js().name, dir: true, parent: id }))); return send(200, { value: kids(id).map(M) }); }
        if (rest.endsWith('/createUploadSession')) { const k = '/put/' + ++c.n; let name = decodeURIComponent(rest.split(':')[1] || '').slice(1); if (rest.startsWith(':') && kids(id).some(x => x.name === name)) name = name.replace(/(\.\w+)$/, ' 1$1'); up.set(k, rest.startsWith(':') ? { name, parent: id, got: [] } : { id, got: [] }); return send(200, { uploadUrl: c.url + k }); }
        if (!f || f.gone) return send(404, {}); if (q.method === 'PATCH') f.name = js().name; return send(200, M(f));
      }
      send(404, {});
    });
  }).listen(0, () => { c.url = `http://localhost:${s.address().port}`; c.stop = () => s.close(); ready(c); });
});
