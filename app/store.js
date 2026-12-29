'use strict';
// Alles staat als gewone mappen op schijf: <categorie>/<dossier>/ met de bestanden,
// de map Notities (html) en box.json (gegevens en links). Zo is het ook buiten Box leesbaar.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { fout, str } = require('./web');

const NOTITIES = 'Notities';
const META = 'box.json';
const TEKST_MAX = 2 * 1024 * 1024;
const BEWAAR = 30 * 24 * 3600 * 1000;
const TEKST_EXT = new Set('txt md markdown json yaml yml xml html htm css js mjs ts py sh bash env ini conf cfg toml csv tsv log sql php rb go rs c h cpp java kt swift dockerfile gitignore properties service list m3u m3u8 srt vtt nfo'.split(' '));
const AFB_EXT = new Set('jpg jpeg png gif webp avif svg bmp'.split(' '));
const sorteer = (a, b) => a.localeCompare(b, 'nl', { numeric: true, sensitivity: 'base' });

// een naam voor een map of bestand: geen paden, niets verborgens, ook bruikbaar via een netwerkschijf
function naam(v, wat = 'naam') {
  const n = str(v, 500).replace(/[\x00-\x1f\x7f]/g, '').replace(/[\/\\:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/[. ]+$/, '').trim();
  if (!n) throw fout(400, 'Vul een ' + wat + ' in.');
  if (Buffer.byteLength(n) > 200) throw fout(400, 'Deze ' + wat + ' is te lang.');
  return n;
}
// een bestaande naam die uit de app terugkomt: precies zo gebruiken, maar nooit een pad
function deel(v) {
  if (typeof v !== 'string' || !v || v.startsWith('.') || /[\/\0]/.test(v) || Buffer.byteLength(v) > 255) throw fout(400, 'Ongeldige naam.');
  return v;
}
const ext = (n) => { const i = n.lastIndexOf('.'); return (i > 0 ? n.slice(i + 1) : n).toLowerCase(); };
const soortVan = (n) => { const e = ext(n); return AFB_EXT.has(e) ? 'afbeelding' : TEKST_EXT.has(e) ? 'tekst' : e === 'pdf' ? 'pdf' : ['mp4', 'm4v', 'mov', 'webm'].includes(e) ? 'video' : ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac'].includes(e) ? 'audio' : 'overig'; };

module.exports = function maakStore(WORTEL) {
  fs.mkdirSync(WORTEL, { recursive: true });
  const ECHT = fs.realpathSync(WORTEL);
  const PRUL = path.join(WORTEL, '.prullenbak');

  // bouw een pad onder de wortel; een snelkoppeling die naar buiten wijst wordt geweigerd
  function pad(...delen) {
    const p = path.join(WORTEL, ...delen);
    let kijk = p;
    while (!fs.existsSync(kijk) && kijk !== WORTEL) kijk = path.dirname(kijk);
    const echt = fs.realpathSync(kijk);
    if (echt !== ECHT && !echt.startsWith(ECHT + path.sep)) throw fout(400, 'Dit pad ligt buiten Box.');
    return p;
  }
  const catPad = (c) => pad(deel(c));
  const dosPad = (c, d) => pad(deel(c), deel(d));
  async function map(p, wat) {
    let s; try { s = await fsp.stat(p); } catch (e) { throw fout(404, wat + ' bestaat niet meer.'); }
    if (!s.isDirectory()) throw fout(404, wat + ' bestaat niet meer.');
    return p;
  }
  // een bestand binnen een dossier, eventueel in een submap (nooit Notities of box.json)
  function bestandPad(c, d, rel) {
    const delen = str(rel, 1000).split('/').map(deel);
    if (delen[0] === NOTITIES || (delen.length === 1 && delen[0] === META)) throw fout(400, 'Ongeldige naam.');
    return pad(deel(c), deel(d), ...delen);
  }
  async function stat(p) { try { return await fsp.lstat(p); } catch (e) { return null; } }
  async function lees(p) { try { return (await fsp.readdir(p, { withFileTypes: true })).filter((e) => !e.name.startsWith('.')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } }
  const mappen = async (p) => (await lees(p)).filter((e) => e.isDirectory()).map((e) => e.name).sort(sorteer);
  // eerste vrije naam: "foto.jpg", "foto (2).jpg", ...
  async function vrij(dir, n) {
    const punt = n.lastIndexOf('.'), voor = punt > 0 ? n.slice(0, punt) : n, na = punt > 0 ? n.slice(punt) : '';
    for (let i = 1; i < 1000; i++) { const k = i === 1 ? n : voor + ' (' + i + ')' + na; if (!(await stat(path.join(dir, k)))) return k; }
    throw fout(409, 'Er bestaan te veel bestanden met deze naam.');
  }
  // hernoemen zonder ooit iets te overschrijven (alleen hoofdletters aanpassen mag)
  async function verplaats(van, naar) {
    if (van === naar) return;
    const a = await stat(van), b = await stat(naar);
    if (!a) throw fout(404, 'Dit bestaat niet meer.');
    if (b && !(a.ino === b.ino && a.dev === b.dev)) throw fout(409, 'Er bestaat al iets met deze naam.');
    await fsp.mkdir(path.dirname(naar), { recursive: true });
    await fsp.rename(van, naar);
  }
  async function schrijf(p, inhoud) {
    const tmp = path.join(path.dirname(p), '.tmp-' + crypto.randomBytes(6).toString('hex'));
    const oud = await stat(p);
    try {
      await fsp.writeFile(tmp, inhoud);
      if (oud) { await fsp.chmod(tmp, oud.mode & 0o7777); await fsp.chown(tmp, oud.uid, oud.gid).catch(() => {}); }
      await fsp.rename(tmp, p);
    } catch (e) { await fsp.rm(tmp, { force: true }); throw e; }
    return Math.floor((await fsp.stat(p)).mtimeMs);
  }
  async function nietGewijzigd(p, basis) {
    const s = await stat(p);
    if (s && basis && Math.floor(s.mtimeMs) !== basis) throw fout(409, 'Dit is intussen ergens anders gewijzigd. Open het opnieuw.');
  }

  // ---------- categorieën en dossiers ----------
  async function boom() {
    const uit = [];
    for (const c of await mappen(WORTEL)) uit.push({ naam: c, dossiers: await mappen(path.join(WORTEL, c)) });
    return uit;
  }
  async function nieuweCategorie(n) {
    const k = naam(n), p = pad(k);
    if (await stat(p)) throw fout(409, 'Deze categorie bestaat al.');
    await fsp.mkdir(p);
    return k;
  }
  async function hernoemCategorie(c, n) { const k = naam(n); await verplaats(await map(catPad(c), 'De categorie'), pad(k)); return k; }
  async function nieuwDossier(c, n) {
    await map(catPad(c), 'De categorie');
    const k = naam(n), p = pad(deel(c), k);
    if (await stat(p)) throw fout(409, 'Dit dossier bestaat al.');
    await fsp.mkdir(p);
    return k;
  }
  async function verplaatsDossier(c, d, naarCat, n) {
    const k = naam(n);
    await map(catPad(naarCat), 'De categorie');
    await verplaats(await map(dosPad(c, d), 'Het dossier'), pad(deel(naarCat), k));
    return k;
  }

  // ---------- inhoud van een dossier ----------
  async function bestandenIn(dir, voor = '', diepte = 0, uit = []) {
    for (const e of await lees(dir)) {
      if (uit.length >= 5000) break;
      if (!voor && (e.name === NOTITIES || e.name === META)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory() && diepte < 4) await bestandenIn(p, voor + e.name + '/', diepte + 1, uit);
      else if (e.isFile()) { const s = await stat(p); if (s) uit.push({ pad: voor + e.name, grootte: s.size, gewijzigd: Math.floor(s.mtimeMs), soort: soortVan(e.name) }); }
    }
    return uit;
  }
  const platte = (h) => h.replace(/^<!doctype[^>]*>\s*<meta[^>]*>/i, '').replace(/<\/(p|h2|h3|li|div)>|<br>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  async function notitiesIn(dir) {
    const uit = [];
    const nd = path.join(dir, NOTITIES);
    for (const e of await lees(nd)) {
      if (!e.isFile() || !e.name.endsWith('.html')) continue;
      const p = path.join(nd, e.name), s = await stat(p);
      if (!s) continue;
      const h = s.size <= TEKST_MAX ? await fsp.readFile(p, 'utf8') : '';
      const taken = (h.match(/<ul class="taken">[\s\S]*?<\/ul>/g) || []).join('').match(/<li[^>]*>/g) || [];
      uit.push({ naam: e.name.slice(0, -5), gewijzigd: Math.floor(s.mtimeMs), kort: platte(h).slice(0, 100), html: h, taken: taken.length, klaar: taken.filter((t) => t.includes('data-klaar')).length });
    }
    return uit.sort((a, b) => b.gewijzigd - a.gewijzigd);
  }
  async function leesMeta(dir) {
    const p = path.join(dir, META);
    const s = await stat(p);
    if (!s) return { gegevens: [], links: [], indeling: [], versie: 0 };
    let o; try { o = JSON.parse(await fsp.readFile(p, 'utf8')); } catch (e) { throw fout(500, 'box.json van dit dossier is beschadigd. Herstel of verwijder het bestand.'); }
    return { gegevens: Array.isArray(o.gegevens) ? o.gegevens : [], links: Array.isArray(o.links) ? o.links : [], indeling: Array.isArray(o.indeling) ? o.indeling : [], versie: Math.floor(s.mtimeMs) };
  }
  async function dossier(c, d) {
    const dir = await map(dosPad(c, d), 'Het dossier');
    const bestanden = (await bestandenIn(dir)).sort((a, b) => sorteer(a.pad, b.pad));
    let meta, metaFout = '';
    try { meta = await leesMeta(dir); } catch (e) { if (e.code !== 500) throw e; meta = { gegevens: [], links: [], indeling: [], versie: 0 }; metaFout = e.message; }
    return { notities: await notitiesIn(dir), bestanden, ...meta, metaFout };
  }
  async function bewaarMeta(c, d, b) {
    const dir = await map(dosPad(c, d), 'Het dossier');
    const p = path.join(dir, META);
    const huidig = await leesMeta(dir); // een beschadigd bestand wordt nooit overschreven
    if ((b.versie || 0) !== huidig.versie) throw fout(409, 'Dit is intussen ergens anders gewijzigd. Open het dossier opnieuw.');
    const rij = (v) => (Array.isArray(v) ? v : []).filter((x) => x && typeof x === 'object').slice(0, 500);
    const uit = {
      gegevens: rij(b.gegevens).map((g) => ({ naam: str(g.naam, 100).trim(), waarde: str(g.waarde, 5000) })).filter((g) => g.naam || g.waarde),
      links: rij(b.links).map((l) => ({ titel: str(l.titel, 200).trim(), url: str(l.url, 2000).trim() })).filter((l) => /^(https?|mailto|ftp|smb):/i.test(l.url)),
      indeling: huidig.indeling,
    };
    const versie = await schrijf(p, JSON.stringify(uit, null, 2) + '\n');
    return { ...uit, versie };
  }

  // grootte en volgorde van de tegels; raakt gegevens en links niet aan
  async function bewaarIndeling(c, d, tegels) {
    const dir = await map(dosPad(c, d), 'Het dossier');
    const p = path.join(dir, META);
    const { versie: _, ...huidig } = await leesMeta(dir);
    const maat = (v, min, max) => Math.min(max, Math.max(min, Math.round(Number(v)) || min));
    const indeling = (Array.isArray(tegels) ? tegels : []).filter((t) => t && typeof t.id === 'string').slice(0, 600)
      .map((t) => ({ id: str(t.id, 200), w: maat(t.w, 2, 12), h: maat(t.h, 3, 24) }));
    return { versie: await schrijf(p, JSON.stringify({ ...huidig, indeling }, null, 2) + '\n') };
  }

  // ---------- notities ----------
  const KOP = '<!doctype html>\n<meta charset="utf-8">\n';
  const notPad = (c, d, n) => pad(deel(c), deel(d), NOTITIES, deel(n + '.html'));
  async function leesNotitie(c, d, n) {
    const p = notPad(c, d, n), s = await stat(p);
    if (!s || !s.isFile()) throw fout(404, 'De notitie bestaat niet meer.');
    if (s.size > TEKST_MAX) throw fout(413, 'Deze notitie is te groot om te openen.');
    const h = await fsp.readFile(p, 'utf8');
    return { naam: n, html: h.startsWith(KOP) ? h.slice(KOP.length) : h, gewijzigd: Math.floor(s.mtimeMs) };
  }
  async function nieuweNotitie(c, d, titel) {
    const dir = path.join(await map(dosPad(c, d), 'Het dossier'), NOTITIES);
    await fsp.mkdir(dir, { recursive: true });
    const n = await vrij(dir, naam(titel || 'Nieuwe notitie') + '.html');
    await fsp.writeFile(path.join(dir, n), KOP, { flag: 'wx' });
    return n.slice(0, -5);
  }
  async function bewaarNotitie(c, d, n, b) {
    let p = notPad(c, d, n);
    if (!(await stat(p))) throw fout(404, 'De notitie bestaat niet meer.');
    await nietGewijzigd(p, b.basis);
    let nu = n;
    if (typeof b.naam === 'string' && naam(b.naam) !== n) {
      nu = naam(b.naam);
      const q = notPad(c, d, nu);
      await verplaats(p, q); p = q;
      const dir = pad(deel(c), deel(d));
      try {
        const { versie, ...meta } = await leesMeta(dir);
        const t = meta.indeling.find((x) => x.id === 'n:' + n);
        if (t) { t.id = 'n:' + nu; await schrijf(path.join(dir, META), JSON.stringify(meta, null, 2) + '\n'); }
      } catch (e) { if (e.code !== 500) throw e; }
    }
    const gewijzigd = typeof b.html === 'string' ? await schrijf(p, KOP + b.html) : Math.floor((await fsp.stat(p)).mtimeMs);
    return { naam: nu, gewijzigd };
  }

  // ---------- bestanden ----------
  async function bestand(c, d, rel) {
    const p = bestandPad(c, d, rel), s = await stat(p);
    if (!s || !s.isFile()) throw fout(404, 'Het bestand bestaat niet meer.');
    return { p, s, naam: path.basename(p), soort: soortVan(path.basename(p)) };
  }
  async function upload(c, d, n, stroom, max) {
    const dir = await map(dosPad(c, d), 'Het dossier');
    let k = naam(n, 'bestandsnaam');
    if (k === NOTITIES || k === META) k = '_' + k;
    const tmp = path.join(dir, '.upload-' + crypto.randomBytes(6).toString('hex'));
    try {
      let binnen = 0;
      // pas tellen in de pijplijn zelf, anders gaan de eerste blokken verloren
      const teller = async function* (bron) { for await (const x of bron) { binnen += x.length; if (binnen > max) throw fout(413, 'Dit bestand is te groot.'); yield x; } };
      await pipeline(stroom, teller, fs.createWriteStream(tmp, { flags: 'wx' }));
      // link overschrijft nooit; valt de naam net weg, dan de volgende proberen
      for (let i = 0; i < 5; i++) {
        const uit = await vrij(dir, k);
        try { await fsp.link(tmp, path.join(dir, uit)); return uit; }
        catch (e) {
          if (e.code === 'EEXIST') continue;
          await fsp.rename(tmp, path.join(dir, uit)); return uit; // schijf zonder harde koppelingen
        }
      }
      throw fout(409, 'Uploaden mislukt, probeer het opnieuw.');
    } finally { await fsp.rm(tmp, { force: true }); }
  }
  async function leesTekst(c, d, rel) {
    const b = await bestand(c, d, rel);
    if (b.s.size > TEKST_MAX) throw fout(413, 'Dit bestand is groter dan 2 MB. Download het om het te bewerken.');
    const buf = await fsp.readFile(b.p);
    // alleen echte UTF-8-tekst bewerken, zodat opslaan niets kapotmaakt
    const tekst = buf.toString('utf8');
    if (buf.includes(0) || !Buffer.from(tekst, 'utf8').equals(buf)) throw fout(415, 'Dit is geen leesbaar tekstbestand. Downloaden kan wel.');
    return { tekst, gewijzigd: Math.floor(b.s.mtimeMs) };
  }
  async function bewaarTekst(c, d, rel, tekst, basis) {
    if (typeof tekst !== 'string') throw fout(400, 'Ongeldig verzoek.');
    if (Buffer.byteLength(tekst) > TEKST_MAX) throw fout(413, 'Dit bestand wordt groter dan 2 MB.');
    const b = await bestand(c, d, rel);
    await nietGewijzigd(b.p, basis);
    return { gewijzigd: await schrijf(b.p, tekst) };
  }
  async function nieuwTekst(c, d, n) {
    const dir = await map(dosPad(c, d), 'Het dossier');
    let k = naam(n, 'bestandsnaam');
    if (k === NOTITIES || k === META) k = '_' + k;
    k = await vrij(dir, k);
    await fsp.writeFile(path.join(dir, k), '', { flag: 'wx' });
    return k;
  }
  async function hernoemBestand(c, d, rel, n) {
    const b = await bestand(c, d, rel);
    const voor = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
    const nieuw = voor + naam(n, 'bestandsnaam');
    await verplaats(b.p, bestandPad(c, d, nieuw));
    return nieuw;
  }

  // ---------- prullenbak: 30 dagen ----------
  async function weg(soort, rel, label) {
    const van = pad(...rel);
    if (!(await stat(van))) throw fout(404, 'Dit bestaat niet meer.');
    const id = crypto.randomBytes(8).toString('hex'), dir = path.join(PRUL, id);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'info.json'), JSON.stringify({ soort, rel, label, tijd: Date.now() }));
    await fsp.rename(van, path.join(dir, 'item'));
  }
  const gooiCategorie = (c) => weg('categorie', [deel(c)], c);
  const gooiDossier = (c, d) => weg('dossier', [deel(c), deel(d)], d);
  const gooiNotitie = (c, d, n) => weg('notitie', [deel(c), deel(d), NOTITIES, deel(n + '.html')], n);
  async function gooiBestand(c, d, rel) { await bestand(c, d, rel); await weg('bestand', [c, d, ...rel.split('/')], rel.split('/').pop()); }
  async function prullenbak() {
    const uit = [];
    for (const e of await lees(PRUL)) {
      try { const i = JSON.parse(await fsp.readFile(path.join(PRUL, e.name, 'info.json'), 'utf8')); uit.push({ id: e.name, soort: i.soort, naam: i.label, waar: i.rel.slice(0, -1).filter((x) => x !== NOTITIES).join(' / '), tijd: i.tijd }); } catch (x) { /* onvolledig: overslaan */ }
    }
    return uit.sort((a, b) => b.tijd - a.tijd);
  }
  const prulId = (id) => { if (!/^[a-f0-9]{16}$/.test(id)) throw fout(400, 'Ongeldig verzoek.'); return path.join(PRUL, id); };
  async function herstel(id) {
    const dir = prulId(id);
    let i; try { i = JSON.parse(await fsp.readFile(path.join(dir, 'info.json'), 'utf8')); } catch (e) { throw fout(404, 'Niet gevonden in de prullenbak.'); }
    const delen = i.rel.map(deel);
    const ouder = pad(...delen.slice(0, -1));
    await fsp.mkdir(ouder, { recursive: true });
    const n = await vrij(ouder, delen[delen.length - 1]);
    await fsp.rename(path.join(dir, 'item'), path.join(ouder, n));
    await fsp.rm(dir, { recursive: true, force: true });
  }
  const wis = (id) => fsp.rm(prulId(id), { recursive: true, force: true });
  const leeg = () => fsp.rm(PRUL, { recursive: true, force: true });
  async function ruimOp() { for (const x of await prullenbak()) if (Date.now() - x.tijd > BEWAAR) await wis(x.id); }

  // ---------- zoeken in namen, notities, gegevens, links en tekstbestanden ----------
  async function zoek(q) {
    const term = str(q, 100).trim().toLowerCase();
    if (term.length < 2) return [];
    const uit = [];
    const heeft = (t) => String(t).toLowerCase().includes(term);
    const stuk = (t) => { const i = t.toLowerCase().indexOf(term); return (i > 30 ? '…' : '') + t.slice(Math.max(0, i - 30), i + 70).replace(/\s+/g, ' ').trim(); };
    const voeg = (x) => { if (uit.length < 200) uit.push(x); };
    for (const c of await boom()) for (const d of c.dossiers) {
      if (uit.length >= 200) return uit;
      const basis = { cat: c.naam, dossier: d };
      if (heeft(d) || heeft(c.naam)) voeg({ ...basis, soort: 'dossier', naam: d });
      const dir = path.join(WORTEL, c.naam, d);
      for (const n of await lees(path.join(dir, NOTITIES))) {
        if (!n.isFile() || !n.name.endsWith('.html')) continue;
        const p = path.join(dir, NOTITIES, n.name), s = await stat(p), titel = n.name.slice(0, -5);
        const t = s && s.size <= TEKST_MAX ? platte(await fsp.readFile(p, 'utf8')) : '';
        if (heeft(titel) || heeft(t)) voeg({ ...basis, soort: 'notitie', naam: titel, stuk: heeft(t) ? stuk(t) : '' });
      }
      for (const f of await bestandenIn(dir)) {
        let t = '';
        if (f.soort === 'tekst' && f.grootte <= 512 * 1024) t = await fsp.readFile(path.join(dir, f.pad), 'utf8').catch(() => '');
        if (heeft(f.pad) || heeft(t)) voeg({ ...basis, soort: 'bestand', naam: f.pad, stuk: heeft(t) ? stuk(t) : '' });
      }
      let meta; try { meta = await leesMeta(dir); } catch (e) { continue; }
      for (const g of meta.gegevens) if (heeft(g.naam) || heeft(g.waarde)) voeg({ ...basis, soort: 'gegevens', naam: g.naam || g.waarde });
      for (const l of meta.links) if (heeft(l.titel) || heeft(l.url)) voeg({ ...basis, soort: 'links', naam: l.titel || l.url });
    }
    return uit;
  }

  return { boom, nieuweCategorie, hernoemCategorie, nieuwDossier, verplaatsDossier, dossier, bewaarMeta, bewaarIndeling, leesNotitie, nieuweNotitie, bewaarNotitie, bestand, upload, leesTekst, bewaarTekst, nieuwTekst, hernoemBestand, gooiCategorie, gooiDossier, gooiNotitie, gooiBestand, prullenbak, herstel, wis, leeg, ruimOp, zoek };
};
