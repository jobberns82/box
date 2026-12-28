'use strict';
// Test: passkeys. Een nagebouwd apparaat maakt en gebruikt een echte sleutel; daarna alle manieren waarop het fout moet gaan.
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), crypto = require('crypto');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-pk-'));
const port = 18900 + Math.floor(Math.random() * 300), base = 'http://127.0.0.1:' + port, ADRES = 'https://pad.example.com';
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'app', 'server.js')], { env: { ...process.env, BOX_PORT: String(port), BOX_DATA: dir, BOX_DOSSIERS: path.join(dir, 'dossiers') }, stdio: 'inherit' });
const sha = (d) => crypto.createHash('sha256').update(d).digest(), b64 = (b) => Buffer.from(b).toString('base64url');
let ip = 1;
async function call(method, url, body, ck, origin = ADRES) {
  const r = await fetch(base + url, { method, headers: { 'X-Requested-With': 'box', 'CF-Connecting-IP': '10.0.0.' + ip, 'X-Forwarded-For': Math.random() + '', Origin: origin, ...(ck ? { Cookie: ck } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json(), ck: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
}
function sleutel(soort) {
  const { publicKey, privateKey } = soort === -7 ? crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }) : soort === -8 ? crypto.generateKeyPairSync('ed25519') : crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { alg: soort, id: crypto.randomBytes(20), pub: publicKey.export({ format: 'der', type: 'spki' }), priv: privateKey };
}
const auth = (host, vlag, teller) => { const t = Buffer.alloc(5); t[0] = vlag; t.writeUInt32BE(teller, 1); return Buffer.concat([sha(host), t]); };
const client = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
function nieuw(k, challenge, o = {}) {
  const len = Buffer.alloc(2); len.writeUInt16BE(k.id.length);
  return { id: b64(k.id), client: b64(client('webauthn.create', challenge, o.origin || ADRES)), auth: b64(Buffer.concat([auth(o.host || 'pad.example.com', o.vlag || 0x45, 0), Buffer.alloc(16), len, k.id])), sleutel: b64(k.pub), alg: k.alg, naam: 'Test' };
}
function inlog(k, challenge, o = {}) {
  const c = client(o.type || 'webauthn.get', challenge, o.origin || ADRES), a = auth(o.host || 'pad.example.com', o.vlag || 5, o.teller || 0);
  return { id: b64(k.id), client: b64(c), auth: b64(a), handtekening: b64(crypto.sign(k.alg === -8 ? null : 'sha256', Buffer.concat([a, sha(c)]), (o.met || k).priv)) };
}
const vraag = async () => (await call('POST', '/api/passkey/vraag')).j.challenge;
(async () => {
  let code = 0;
  try {
    for (let i = 0; i < 40; i++) { try { await fetch(base + '/api/version'); break; } catch (e) { await new Promise((r) => setTimeout(r, 100)); } }
    const ck = (await call('POST', '/api/setup', { user: 'job', pass: 'wachtwoord1' })).ck;
    assert.equal((await call('POST', '/api/passkeys/start', { pass: 'wachtwoord1' })).s, 401, 'toevoegen zonder inlog');
    assert.equal((await call('GET', '/api/passkeys')).s, 401);
    assert.equal((await call('POST', '/api/passkeys/start', { pass: 'fout' }, ck)).s, 403, 'fout wachtwoord');
    const start = async () => (await call('POST', '/api/passkeys/start', { pass: 'wachtwoord1' }, ck)).j.challenge;
    const zet = async (k, o, org) => (await call('POST', '/api/passkeys', nieuw(k, await start(), o), ck, org)).s;
    const k = sleutel(-7), k2 = sleutel(-257), k3 = sleutel(-8), vreemd = sleutel(-7);
    assert.equal((await call('POST', '/api/passkeys', nieuw(k, await vraag()), ck)).s, 400, 'inlogverzoek geldt niet voor toevoegen');
    assert.equal(await zet(k, { origin: 'https://nep.example' }), 400, 'ander adres');
    assert.equal(await zet(k, { origin: 'http://pad.example.com' }, 'http://pad.example.com'), 400, 'zonder https');
    assert.equal(await zet(k, { host: 'nep.example' }), 400, 'ander domein');
    assert.equal(await zet(k, { vlag: 0x41 }), 400, 'zonder controle door het apparaat');
    assert.equal((await call('GET', '/api/status?host=pad.example.com')).j.passkey, false);
    for (const x of [k, k2, k3]) assert.equal(await zet(x), 200, 'toevoegen ' + x.alg);
    assert.equal(await zet(k), 409, 'dubbel');
    assert.equal((await call('GET', '/api/status?host=pad.example.com')).j.passkey, true);
    assert.equal((await call('GET', '/api/status?host=192.168.1.2')).j.passkey, false);

    const acc = path.join(dir, 'account.json');
    for (const x of [k, k2, k3]) { const r = await call('POST', '/api/passkey/login', inlog(x, await vraag())); assert.equal(r.s, 200, 'inloggen ' + x.alg); assert.equal((await call('GET', '/api/me', null, r.ck)).s, 200); }
    const c = await vraag(), goed = inlog(k, c);
    assert.equal((await call('POST', '/api/passkey/login', goed)).s, 200);
    const mis = async (naam, b) => { ip++; const r = await call('POST', '/api/passkey/login', b); assert.equal(r.s, 403, naam); assert.equal(r.ck, '', naam); };
    await mis('hetzelfde antwoord nog eens', goed);
    await mis('onbekende passkey', inlog(vreemd, await vraag()));
    await mis('verkeerde sleutel', inlog(k, await vraag(), { met: vreemd }));
    await mis('ander adres', inlog(k, await vraag(), { origin: 'https://nep.example' }));
    await mis('ander domein', inlog(k, await vraag(), { host: 'nep.example' }));
    await mis('zonder controle door het apparaat', inlog(k, await vraag(), { vlag: 1 }));
    await mis('verkeerd soort', inlog(k, await vraag(), { type: 'webauthn.create' }));
    await mis('verzonnen verzoek', inlog(k, b64(crypto.randomBytes(56))));
    await mis('toevoegverzoek geldt niet voor inloggen', inlog(k, await start()));
    await mis('leeg', {});
    ip++; assert.equal((await call('POST', '/api/passkey/login', inlog(k, await vraag(), { teller: 5 }))).s, 200);
    await mis('teller loopt terug', inlog(k, await vraag(), { teller: 4 }));
    ip++; for (let i = 0; i < 8; i++) await call('POST', '/api/passkey/login', {});
    assert.equal((await call('POST', '/api/passkey/login', {})).s, 429, 'limiet op pogingen');
    ip++; assert.equal((await call('DELETE', '/api/passkeys/' + b64(k.id), null, ck)).s, 200);
    await mis('verwijderde passkey', inlog(k, await vraag(), { teller: 9 }));
    assert.equal(JSON.parse(fs.readFileSync(acc, 'utf8')).passkeys.length, 2);
    assert.equal((await call('POST', '/api/login', { user: 'job', pass: 'wachtwoord1' })).s, 200, 'wachtwoord blijft werken');
    console.log('Passkeys: alles in orde');
  } catch (e) { console.error(e); code = 1; }
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(code);
})();
