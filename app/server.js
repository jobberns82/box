'use strict';
// Box: verzamelplek voor digitale dossiers. Node zonder extra pakketten.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { send, readJson, fout } = require('./web');
const maakAuth = require('./auth');
const maakStore = require('./store');

const VERSION = '1.3.0';
const PORT = parseInt(process.env.BOX_PORT, 10) || 8080;
const DATA = process.env.BOX_DATA || '/data';
const DOSSIERS = process.env.BOX_DOSSIERS || '/dossiers';
const MAX_UPLOAD = (parseInt(process.env.BOX_MAX_UPLOAD_MB, 10) || 4096) * 1024 * 1024;
const PUBLIC = path.join(__dirname, 'public');

// Draait de container als root met PUID en PGID, dan verder als die gebruiker,
// zodat de bestanden ook via Files en netwerkshares te bewerken zijn.
function eigenaar() {
  const uid = parseInt(process.env.PUID, 10), gid = parseInt(process.env.PGID, 10);
  if (!process.getuid || process.getuid() !== 0 || !(uid > 0) || !(gid > 0)) return;
  const zet = (p) => { try { fs.lchownSync(p, uid, gid); } catch (e) { console.error('Eigenaar niet aangepast:', p); } };
  fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(DOSSIERS, { recursive: true });
  zet(DATA); for (const f of fs.readdirSync(DATA)) zet(path.join(DATA, f));
  zet(DOSSIERS); // bestaande inhoud blijft van wie het is
  process.setgroups([gid]); process.setgid(gid); process.setuid(uid);
}
eigenaar();
process.umask(0o002);
fs.mkdirSync(DATA, { recursive: true });
const auth = maakAuth(DATA, VERSION);
const store = maakStore(DOSSIERS);
store.ruimOp().catch(console.error);
setInterval(() => store.ruimOp().catch(console.error), 3600 * 1000).unref();

const MIME = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', pdf: 'application/pdf',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac' };
const extVan = (n) => path.extname(n).slice(1).toLowerCase();

function statisch(res, p) {
  if (p === '/') p = '/index.html';
  const file = path.join(PUBLIC, path.normalize(p));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('Niet gevonden'); }
  res.writeHead(200, { 'Content-Type': MIME[extVan(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

// een bestand uit een dossier sturen; alleen veilige soorten worden in de browser getoond
function stuur(req, res, b, download) {
  const inline = !download && ['afbeelding', 'pdf', 'video', 'audio'].includes(b.soort);
  const kop = {
    'Content-Type': inline ? MIME[extVan(b.naam)] : 'application/octet-stream',
    'Content-Disposition': (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(b.naam).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16)),
    'Cache-Control': 'private, no-cache', 'Accept-Ranges': 'bytes',
    'Content-Security-Policy': b.soort === 'pdf' ? "default-src 'none'; frame-ancestors 'self'" : "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox",
    'X-Frame-Options': 'SAMEORIGIN',
  };
  let van = 0, tot = b.s.size - 1, code = 200;
  const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (r && (r[1] || r[2])) {
    if (r[1]) { van = +r[1]; if (r[2]) tot = Math.min(+r[2], tot); } else van = Math.max(0, b.s.size - +r[2]);
    if (van > tot || van >= b.s.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + b.s.size }); return res.end(); }
    code = 206; kop['Content-Range'] = 'bytes ' + van + '-' + tot + '/' + b.s.size;
  }
  kop['Content-Length'] = Math.max(0, tot - van + 1);
  res.writeHead(code, kop);
  if (!b.s.size) return res.end();
  fs.createReadStream(b.p, { start: van, end: tot }).on('error', () => res.destroy()).pipe(res);
}

async function api(req, res, url) {
  const p = url.pathname, m = req.method, q = url.searchParams;
  if (p === '/api/version' && m === 'GET') return send(res, 200, { version: VERSION });
  if (await auth(req, res, url)) return;
  const c = q.get('c'), d = q.get('d');
  const ok = (o) => send(res, 200, o || { ok: true });

  if (p === '/api/upload' && m === 'POST') {
    if (+req.headers['content-length'] > MAX_UPLOAD) throw fout(413, 'Dit bestand is te groot.');
    return ok({ naam: await store.upload(c, d, q.get('naam'), req, MAX_UPLOAD) });
  }
  if (p === '/api/boom' && m === 'GET') return ok(await store.boom());
  if (p === '/api/dossier' && m === 'GET') return ok(await store.dossier(c, d));
  if (p === '/api/notitie' && m === 'GET') return ok(await store.leesNotitie(c, d, q.get('n')));
  if (p === '/api/bestand' && m === 'GET') return stuur(req, res, await store.bestand(c, d, q.get('p')), q.get('download') === '1');
  if (p === '/api/tekst' && m === 'GET') return ok(await store.leesTekst(c, d, q.get('p')));
  if (p === '/api/zoek' && m === 'GET') return ok(await store.zoek(q.get('q')));
  if (p === '/api/prullenbak' && m === 'GET') return ok(await store.prullenbak());
  if (m === 'GET') return send(res, 404, { error: 'Onbekend adres.' });

  const b = await readJson(req);
  if (p === '/api/categorie') {
    if (m === 'POST') return ok({ naam: await store.nieuweCategorie(b.naam) });
    if (m === 'PUT') return ok({ naam: await store.hernoemCategorie(b.c, b.naam) });
    if (m === 'DELETE') { await store.gooiCategorie(b.c); return ok(); }
  }
  if (p === '/api/dossier') {
    if (m === 'POST') return ok({ naam: await store.nieuwDossier(b.c, b.naam) });
    if (m === 'PUT') return ok({ naam: await store.verplaatsDossier(b.c, b.d, b.naarCat || b.c, b.naam) });
    if (m === 'DELETE') { await store.gooiDossier(b.c, b.d); return ok(); }
  }
  if (p === '/api/meta' && m === 'PUT') return ok(await store.bewaarMeta(b.c, b.d, b));
  if (p === '/api/indeling' && m === 'PUT') return ok(await store.bewaarIndeling(b.c, b.d, b.tegels));
  if (p === '/api/notitie') {
    if (m === 'POST') return ok({ naam: await store.nieuweNotitie(b.c, b.d, b.naam) });
    if (m === 'PUT') return ok(await store.bewaarNotitie(b.c, b.d, b.n, b));
    if (m === 'DELETE') { await store.gooiNotitie(b.c, b.d, b.n); return ok(); }
  }
  if (p === '/api/tekst') {
    if (m === 'POST') return ok({ naam: await store.nieuwTekst(b.c, b.d, b.naam) });
    if (m === 'PUT') return ok(await store.bewaarTekst(b.c, b.d, b.p, b.tekst, b.basis));
  }
  if (p === '/api/bestand') {
    if (m === 'PUT') return ok({ pad: await store.hernoemBestand(b.c, b.d, b.p, b.naam) });
    if (m === 'DELETE') { await store.gooiBestand(b.c, b.d, b.p); return ok(); }
  }
  if (p === '/api/prullenbak' && m === 'DELETE') { await store.leeg(); return ok(); }
  const t = p.match(/^\/api\/prullenbak\/([a-f0-9]{16})(\/herstel)?$/);
  if (t && t[2] && m === 'POST') { await store.herstel(t[1]); return ok(); }
  if (t && !t[2] && m === 'DELETE') { await store.wis(t[1]); return ok(); }
  return send(res, 404, { error: 'Onbekend adres.' });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    let pad; try { pad = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400); return res.end(); }
    if (pad.includes('\0')) { res.writeHead(400); return res.end(); }
    return statisch(res, pad);
  } catch (e) {
    const code = Number.isInteger(e.code) ? e.code : 500;
    const tekst = Number.isInteger(e.code) ? e.message : e.code === 'ENOSPC' ? 'De schijf is vol.' : e.code === 'EACCES' || e.code === 'EPERM' ? 'Box heeft geen rechten op deze map.' : 'Serverfout.';
    if (code === 500) console.error(e);
    if (!res.headersSent && !res.destroyed) send(res, code, { error: tekst });
  }
});
server.requestTimeout = 0; // grote uploads mogen lang duren
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { setTimeout(() => process.exit(0), 2000).unref(); server.close(() => process.exit(0)); });
server.listen(PORT, () => console.log('Box ' + VERSION + ' luistert op poort ' + PORT));
