'use strict';
// Rooktest: start de server met een tijdelijke map en loop alle onderdelen langs.
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-'));
const dos = path.join(dir, 'dossiers');
const port = 18090 + Math.floor(Math.random() * 500);
const base = 'http://127.0.0.1:' + port;
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'app', 'server.js')], { env: { ...process.env, BOX_PORT: String(port), BOX_DATA: path.join(dir, 'data'), BOX_DOSSIERS: dos }, stdio: 'inherit' });
let cookie = '';
async function call(method, url, body, raw) {
  const r = await fetch(base + url, { method, headers: { 'X-Requested-With': 'box', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const buf = Buffer.from(await r.arrayBuffer()); let j; try { j = JSON.parse(buf.toString()); } catch (e) { j = buf.toString(); }
  return { s: r.status, j, buf, h: r.headers };
}
const q = (o) => '?' + new URLSearchParams(o);
const ok = async (...a) => { const r = await call(...a); assert.equal(r.s, 200, a[0] + ' ' + a[1] + ' ' + JSON.stringify(r.j)); return r.j; };
(async () => {
  let code = 0;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(base + '/api/version'); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
    assert.equal((await call('GET', '/api/boom')).s, 401, 'zonder login geweigerd');
    assert.equal((await call('GET', '/api/bestand' + q({ c: 'a', d: 'b', p: 'c' }))).s, 401);
    await ok('POST', '/api/setup', { user: 't', pass: 'wachtwoord1' });
    const c = 'Huis', d = 'CV ketel';
    await ok('POST', '/api/categorie', { naam: c });
    assert.equal((await call('POST', '/api/categorie', { naam: c })).s, 409);
    await ok('POST', '/api/dossier', { c, naam: d });
    assert.deepEqual(await ok('GET', '/api/boom'), [{ naam: c, dossiers: [d] }]);

    // notitie
    const n = (await ok('POST', '/api/notitie', { c, d })).naam;
    let nt = await ok('GET', '/api/notitie' + q({ c, d, n }));
    const r = await ok('PUT', '/api/notitie', { c, d, n, basis: nt.gewijzigd, naam: 'Onderhoud', html: '<p>jaarlijks</p><ul class="taken"><li data-klaar="">filter</li><li>druk</li></ul>' });
    assert.equal(r.naam, 'Onderhoud');
    let inh = await ok('GET', '/api/dossier' + q({ c, d }));
    assert.equal(inh.notities[0].taken, 2); assert.equal(inh.notities[0].klaar, 1); assert.equal(inh.notities[0].kort, 'jaarlijks filter druk');
    assert.equal((await call('PUT', '/api/notitie', { c, d, n: 'Onderhoud', basis: 1, html: 'x' })).s, 409, 'ouder dan op schijf');

    // bestanden: byte voor byte terug, nooit overschrijven
    const yaml = 'a: 1\r\nb: café\r\n';
    assert.equal((await ok('POST', '/api/upload' + q({ c, d, naam: 'x.yaml' }), Buffer.from(yaml), true)).naam, 'x.yaml');
    assert.equal((await ok('POST', '/api/upload' + q({ c, d, naam: 'x.yaml' }), Buffer.from('ander'), true)).naam, 'x (2).yaml');
    assert.equal(fs.readFileSync(path.join(dos, c, d, 'x.yaml'), 'utf8'), yaml);
    const t = await ok('GET', '/api/tekst' + q({ c, d, p: 'x.yaml' }));
    assert.equal(t.tekst, yaml);
    await ok('PUT', '/api/tekst', { c, d, p: 'x.yaml', basis: t.gewijzigd, tekst: yaml + 'c: 3\r\n' });
    assert.equal(fs.readFileSync(path.join(dos, c, d, 'x.yaml'), 'utf8'), yaml + 'c: 3\r\n');
    await ok('POST', '/api/upload' + q({ c, d, naam: 'bin.txt' }), Buffer.from([0xff, 0xfe, 0x41, 0]), true);
    assert.equal((await call('GET', '/api/tekst' + q({ c, d, p: 'bin.txt' }))).s, 415, 'geen tekst: niet bewerken');
    const h = await call('GET', '/api/bestand' + q({ c, d, p: 'x.yaml' }));
    assert.match(h.h.get('content-disposition'), /^attachment/);
    await ok('POST', '/api/upload' + q({ c, d, naam: 'f.svg' }), Buffer.from('<svg/>'), true);
    assert.match((await call('GET', '/api/bestand' + q({ c, d, p: 'f.svg' }))).h.get('content-security-policy'), /sandbox/);
    await ok('POST', '/api/upload' + q({ c, d, naam: 'p.html' }), Buffer.from('<script>1</script>'), true);
    assert.equal((await call('GET', '/api/bestand' + q({ c, d, p: 'p.html' }))).h.get('content-type'), 'application/octet-stream');
    const deel = await fetch(base + '/api/bestand' + q({ c, d, p: 'x.yaml' }), { headers: { Cookie: cookie, Range: 'bytes=0-3' } });
    assert.equal(deel.status, 206); assert.equal(await deel.text(), 'a: 1');
    assert.equal((await ok('PUT', '/api/bestand', { c, d, p: 'x.yaml', naam: 'config.yaml' })).pad, 'config.yaml');
    assert.equal((await call('PUT', '/api/bestand', { c, d, p: 'config.yaml', naam: 'x (2).yaml' })).s, 409);
    assert.equal((await ok('POST', '/api/upload' + q({ c, d, naam: 'box.json' }), Buffer.from('{}'), true)).naam, '_box.json');

    // paden buiten het dossier
    for (const p of ['../x', 'a/../../x', '/etc/passwd', 'box.json', 'Notities/Onderhoud.html', '.geheim']) assert.equal((await call('GET', '/api/bestand' + q({ c, d, p }))).s, 400, p);
    assert.equal((await call('GET', '/api/dossier' + q({ c: '..', d: 'data' }))).s, 400);
    assert.equal((await ok('POST', '/api/upload' + q({ c, d, naam: '../../uit.txt' }), Buffer.from('x'), true)).naam, '-..-uit.txt');
    fs.symlinkSync(path.join(dir, 'data'), path.join(dos, c, d, 'link'));
    assert.equal((await call('GET', '/api/bestand' + q({ c, d, p: 'link/account.json' }))).s, 400, 'snelkoppeling naar buiten');
    assert.ok(!(await ok('GET', '/api/dossier' + q({ c, d }))).bestanden.some((b) => b.pad.startsWith('link')));
    fs.unlinkSync(path.join(dos, c, d, 'link'));

    // gegevens en links
    const m = await ok('PUT', '/api/meta', { c, d, versie: 0, gegevens: [{ naam: 'Serienummer', waarde: 'AB-123' }], links: [{ titel: 'Handleiding', url: 'https://example.com' }, { titel: 'fout', url: 'javascript:alert(1)' }] });
    assert.equal(m.links.length, 1);
    assert.equal((await call('PUT', '/api/meta', { c, d, versie: 0, gegevens: [], links: [] })).s, 409, 'verouderd');

    // zoeken
    const z = async (term) => (await ok('GET', '/api/zoek' + q({ q: term }))).map((x) => x.soort);
    assert.deepEqual(await z('ab-123'), ['gegevens']);
    assert.deepEqual(await z('jaarlijks'), ['notitie']);
    assert.deepEqual(await z('café'), ['bestand']);
    assert.deepEqual(await z('handleiding'), ['links']);

    // prullenbak: dossier weg en terug
    await ok('DELETE', '/api/dossier', { c, d });
    assert.deepEqual((await ok('GET', '/api/boom'))[0].dossiers, []);
    const p = await ok('GET', '/api/prullenbak');
    await ok('POST', '/api/prullenbak/' + p[0].id + '/herstel', {});
    assert.equal((await ok('GET', '/api/dossier' + q({ c, d }))).gegevens[0].waarde, 'AB-123');
    await ok('DELETE', '/api/bestand', { c, d, p: 'config.yaml' });
    await ok('DELETE', '/api/notitie', { c, d, n: 'Onderhoud' });
    assert.equal((await ok('GET', '/api/prullenbak')).length, 2);
    await ok('DELETE', '/api/prullenbak', {});
    // hernoemen en verplaatsen
    await ok('POST', '/api/categorie', { naam: 'Werk' });
    await ok('PUT', '/api/dossier', { c, d, naarCat: 'Werk', naam: 'Ketel' });
    await ok('PUT', '/api/categorie', { c: 'Werk', naam: 'werk' });
    assert.deepEqual((await ok('GET', '/api/boom')).map((x) => x.naam), ['Huis', 'werk']);
    console.log('Rooktest: alles in orde');
  } catch (e) { console.error(e); code = 1; }
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(code);
})();
