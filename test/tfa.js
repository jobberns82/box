'use strict';
// Test: tweestapsverificatie (TOTP, herstelcodes, onthoud apparaat). De code wordt hier los berekend volgens RFC 6238.
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), crypto = require('crypto');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'box-tfa-'));
const port = 18600 + Math.floor(Math.random() * 300), base = 'http://127.0.0.1:' + port;
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'app', 'server.js')], { env: { ...process.env, BOX_PORT: String(port), BOX_DATA: dir, BOX_DOSSIERS: path.join(dir, 'dossiers') }, stdio: 'inherit' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function totp(secretB32, t, cijfers = 6) {
  let bits = ''; for (const ch of secretB32) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(t / 30)));
  const h = crypto.createHmac('sha1', key).update(msg).digest(), o = h[19] & 15;
  return String(((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 10 ** cijfers).padStart(cijfers, '0');
}
let jar = {};
async function call(method, url, body) {
  const ck = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
  const r = await fetch(base + url, { method, headers: { 'X-Requested-With': 'box', 'Content-Type': 'application/json', ...(ck ? { Cookie: ck } : {}) }, body: body ? JSON.stringify(body) : undefined });
  for (const sc of r.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); const v = kv.slice(i + 1); if (v) jar[kv.slice(0, i)] = v; else delete jar[kv.slice(0, i)]; }
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { j = t; }
  return { s: r.status, j };
}
(async () => {
  try {
    // controle van de eigen berekening met het voorbeeld uit RFC 6238 (8 cijfers, tijd 59 s)
    assert.equal(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59, 8), '94287082');
    await wait(700);
    assert.equal((await call('POST', '/api/setup', { user: 'job', pass: 'wachtwoord1' })).s, 200);
    assert.equal((await call('GET', '/api/me')).j.tfa, false);
    const st = await call('POST', '/api/2fa/start');
    assert.equal(st.s, 200); assert.match(st.j.secret, /^[A-Z2-7]{32}$/); assert.match(st.j.qr, /^<svg/);
    assert.equal((await call('POST', '/api/2fa/aan', { code: '000000' })).s, 400, 'foute code geweigerd');
    const aan = await call('POST', '/api/2fa/aan', { code: totp(st.j.secret, Date.now() / 1000) });
    assert.equal(aan.s, 200); assert.equal(aan.j.herstel.length, 8);
    assert.match(aan.j.herstel[0], /^[a-z0-9]{5}-[a-z0-9]{5}$/);
    assert.equal((await call('GET', '/api/me')).j.tfa, true);
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'account.json'), 'utf8'));
    assert.ok(!JSON.stringify(raw.tfa.herstel).includes(aan.j.herstel[0].replace('-', '')), 'herstelcodes staan gehasht');
    // inloggen
    jar = {};
    const zonder = await call('POST', '/api/login', { user: 'job', pass: 'wachtwoord1' });
    assert.equal(zonder.s, 401); assert.equal(zonder.j.need2fa, true); assert.ok(!jar.box_s, 'nog geen sessie zonder code');
    assert.equal((await call('POST', '/api/login', { user: 'job', pass: 'fout' })).j.need2fa, undefined, 'bij fout wachtwoord geen hint over 2FA');
    // dezelfde code kan niet twee keer (de code van het instellen is al gebruikt)
    const nu = totp(st.j.secret, Date.now() / 1000);
    assert.equal((await call('POST', '/api/login', { user: 'job', pass: 'wachtwoord1', code: nu })).s, 401, 'gebruikte code geweigerd');
    const volgende = totp(st.j.secret, Date.now() / 1000 + 30);
    assert.equal((await call('POST', '/api/login', { user: 'job', pass: 'wachtwoord1', code: volgende, onthoud: true })).s, 200);
    assert.ok(jar.box_s && jar.box_d, 'sessie en apparaatkoekje');
    // onthouden apparaat: zonder code naar binnen
    const dev = jar.box_d; jar = { box_d: dev };
    assert.equal((await call('POST', '/api/login', { user: 'job', pass: 'wachtwoord1' })).s, 200, 'onthouden apparaat');
    // herstelcode werkt één keer
    jar = {};
    const hc = aan.j.herstel[0];
    assert.equal((await call('POST', '/api/login', { user: 'job', pass: 'wachtwoord1', code: hc })).s, 200, 'herstelcode');
    jar = {};
    assert.equal((await call('POST', '/api/login', { user: 'job', pass: 'wachtwoord1', code: hc })).s, 401, 'herstelcode maar één keer');
    // uitzetten vraagt wachtwoord en code
    jar = {};
    assert.equal((await call('POST', '/api/login', { user: 'job', pass: 'wachtwoord1', code: aan.j.herstel[1] })).s, 200);
    assert.equal((await call('POST', '/api/2fa/uit', { pass: 'fout', code: aan.j.herstel[2] })).s, 403);
    assert.equal((await call('POST', '/api/2fa/uit', { pass: 'wachtwoord1', code: aan.j.herstel[2] })).s, 200);
    assert.equal((await call('GET', '/api/me')).j.tfa, false);
    jar = {};
    assert.equal((await call('POST', '/api/login', { user: 'job', pass: 'wachtwoord1' })).s, 200, 'weer zonder code');
    console.log('2FA-test geslaagd.');
  } catch (e) { console.error('MISLUKT:', e.message); process.exitCode = 1; }
  srv.kill();
})();
