'use strict';
// Inloggen: account, sessie, tweestapsverificatie en passkeys.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { qrSvg } = require('./qr');
const passkey = require('./passkey');
const { send, readJson, str } = require('./web');
const klaar = (...a) => { send(...a); return true; };

module.exports = function maakAuth(DATA, VERSION) {
// ---------- sessie ----------
const secretFile = path.join(DATA, '.secret');
let SECRET;
try { SECRET = fs.readFileSync(secretFile); } catch (e) {
  SECRET = crypto.randomBytes(32);
  fs.writeFileSync(secretFile, SECRET, { mode: 0o600 });
}
const sign = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('hex');
const safeEq = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};
// ---------- account: wordt in de app aangemaakt en staat in account.json ----------
const accountFile = path.join(DATA, 'account.json');
let account = null; // { user, salt, hash }
try { account = JSON.parse(fs.readFileSync(accountFile, 'utf8')); } catch (e) { account = null; }
const hashWachtwoord = (pw, salt) => crypto.scryptSync(String(pw), salt, 64).toString('hex');
function maakAccount(user, pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const nieuw = { user, salt, hash: hashWachtwoord(pw, salt) };
  fs.writeFileSync(accountFile + '.tmp', JSON.stringify(nieuw), { mode: 0o600 });
  fs.renameSync(accountFile + '.tmp', accountFile);
  account = nieuw;
}
function makeToken() {
  const exp = Date.now() + 30 * 24 * 3600 * 1000;
  return exp + '.' + sign(exp + '|' + account.user);
}
function checkToken(t) {
  if (!t || !account) return false;
  const [exp, sig] = String(t).split('.');
  if (!exp || !sig || !(+exp > Date.now())) return false;
  return safeEq(sig, sign(exp + '|' + account.user));
}
// ---------- tweestapsverificatie (code uit een authenticator-app, TOTP) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const naarBase32 = (buf) => { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; };
const vanBase32 = (t) => { let bits = ''; for (const ch of t) bits += B32.indexOf(ch).toString(2).padStart(5, '0'); const o = []; for (let i = 0; i + 8 <= bits.length; i += 8) o.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(o); };
function totp(secret, stap) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(stap));
  const h = crypto.createHmac('sha1', vanBase32(secret)).update(msg).digest(), o = h[19] & 15;
  return String(((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1000000).padStart(6, '0');
}
// controleert een code; geeft de stap terug als hij klopt en nog niet gebruikt is (anders 0)
function codeStap(secret, code, laatste) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return 0;
  const nu = Math.floor(Date.now() / 30000);
  for (let st = nu - 1; st <= nu + 1; st++) if (st > (laatste || 0) && safeEq(totp(secret, st), c)) return st;
  return 0;
}
const normHerstel = (c) => String(c || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const hashHerstel = (c) => crypto.createHash('sha256').update(normHerstel(c)).digest('hex');
function nieuweHerstelcodes() {
  const alfa = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: 8 }, () => { let c = ''; for (const b of crypto.randomBytes(10)) c += alfa[b % alfa.length]; return c.slice(0, 5) + '-' + c.slice(5); });
}
function bewaarAccount() { fs.writeFileSync(accountFile + '.tmp', JSON.stringify(account), { mode: 0o600 }); fs.renameSync(accountFile + '.tmp', accountFile); }
// controleert een code of herstelcode van het account; een herstelcode werkt maar één keer
function tweedeStapOk(invoer) {
  const t = account.tfa; if (!t) return true;
  const st = codeStap(t.secret, invoer, t.last);
  if (st) { t.last = st; bewaarAccount(); return true; }
  const h = hashHerstel(invoer), i = normHerstel(invoer).length === 10 ? t.herstel.indexOf(h) : -1;
  if (i >= 0) { t.herstel.splice(i, 1); bewaarAccount(); return true; }
  return false;
}
const apparaatToken = () => { const exp = Date.now() + 30 * 24 * 3600 * 1000; return exp + '.' + sign(exp + '|' + account.user + '|dev|' + account.tfa.v); };
function apparaatOk(t) {
  if (!t || !account || !account.tfa) return false;
  const [exp, sig] = String(t).split('.');
  return !!(exp && sig && +exp > Date.now() && safeEq(sig, sign(exp + '|' + account.user + '|dev|' + account.tfa.v)));
}
let wachtendeTfa = null; // geheim dat is aangemaakt maar nog niet bevestigd
function cookie(req, name) {
  const m = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  if (!m) return '';
  try { return decodeURIComponent(m.slice(name.length + 1)); } catch (e) { return ''; }
}
const fails = new Map();
function clientIp(req) { return String(req.headers['cf-connecting-ip'] || req.headers['x-real-ip'] || req.socket.remoteAddress || '?'); }
// per bezoeker max 8 fouten per 10 minuten, per verbinding (bijvoorbeeld via de proxy) max 30
const VENSTER = 10 * 60 * 1000;
const sleutelsVoor = (req) => [clientIp(req), 'sock:' + (req.socket.remoteAddress || '?')];
function teVaak(req) {
  const nu = Date.now();
  return sleutelsVoor(req).some((k, i) => { const l = (fails.get(k) || []).filter((t) => nu - t < VENSTER); if (l.length) fails.set(k, l); else fails.delete(k); return l.length >= (i ? 30 : 8); });
}
function noteerFout(req) { for (const k of sleutelsVoor(req)) fails.set(k, [...(fails.get(k) || []), Date.now()]); }


// Geeft true als het verzoek hier is afgehandeld (ook een weigering). Alleen ingelogde, echte verzoeken gaan door.
async function auth(req, res, url) {
  const p = url.pathname, m = req.method;
  if (p === '/api/status' && m === 'GET') return klaar(res, 200, { setup: !account, version: VERSION, passkey: !!account && (account.passkeys || []).some((k) => k.rpId === url.searchParams.get('host')) });

  const geefSessie = (onthoud) => {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    const c = ['box_s=' + makeToken() + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000' + secure];
    if (onthoud && account.tfa) c.push('box_d=' + apparaatToken() + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000' + secure);
    res.setHeader('Set-Cookie', c);
  };
  // het eerste account maken kan alleen zolang er nog geen account is
  if (p === '/api/setup' && m === 'POST') {
    if (teVaak(req)) return klaar(res, 429, { error: 'Te vaak geprobeerd, wacht 10 minuten.' });
    const b = await readJson(req);
    if (account) return klaar(res, 409, { error: 'Er is al een account.' });
    const user = str(b.user, 64).trim(), pass = typeof b.pass === 'string' ? b.pass : '';
    if (!user) return klaar(res, 400, { error: 'Vul een gebruikersnaam in.' });
    if (pass.length < 8 || pass.length > 200) return klaar(res, 400, { error: 'Kies een wachtwoord van minimaal 8 tekens.' });
    maakAccount(user, pass);
    geefSessie();
    return klaar(res, 200, { ok: true });
  }
  if (p === '/api/login' && m === 'POST') {
    if (teVaak(req)) return klaar(res, 429, { error: 'Te vaak geprobeerd, wacht 10 minuten.' });
    const b = await readJson(req);
    const acc = account || { user: '', salt: '00', hash: '' };
    const userOk = safeEq(b.user || '', acc.user), passOk = safeEq(hashWachtwoord(b.pass || '', acc.salt), acc.hash);
    if (account && userOk && passOk) {
      if (account.tfa && !apparaatOk(cookie(req, 'box_d'))) {
        if (!b.code) return klaar(res, 401, { error: 'Vul de code uit je authenticator-app in.', need2fa: true });
        if (!tweedeStapOk(b.code)) {
          noteerFout(req);
          return klaar(res, 401, { error: 'De code klopt niet.', need2fa: true });
        }
      }
      fails.delete(clientIp(req));
      geefSessie(!!b.onthoud);
      return klaar(res, 200, { ok: true });
    }
    noteerFout(req);
    return klaar(res, 401, { error: 'Gebruikersnaam of wachtwoord klopt niet.' });
  }
  // inloggen met een passkey: het apparaat controleert Face ID, Touch ID of de toegangscode, dus er is geen aparte code nodig
  if (p === '/api/passkey/vraag' && m === 'POST') return klaar(res, 200, { challenge: passkey.uitdaging('inlog') });
  if (p === '/api/passkey/login' && m === 'POST') {
    if (req.headers['x-requested-with'] !== 'box') return klaar(res, 403, { error: 'Verzoek geweigerd.' });
    if (teVaak(req)) return klaar(res, 429, { error: 'Te vaak geprobeerd, wacht 10 minuten.' });
    const b = await readJson(req);
    try { passkey.controleer(b, account && account.passkeys); } catch (e) {
      if (!e.passkey) throw e;
      noteerFout(req);
      return klaar(res, 403, { error: e.message });
    }
    bewaarAccount(); fails.delete(clientIp(req)); geefSessie();
    return klaar(res, 200, { ok: true });
  }
  if (p === '/api/logout' && m === 'POST') {
    res.setHeader('Set-Cookie', 'box_s=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return klaar(res, 200, { ok: true });
  }

  if (!checkToken(cookie(req, 'box_s'))) return klaar(res, 401, { error: 'Niet ingelogd.' });
  if (m !== 'GET' && req.headers['x-requested-with'] !== 'box') return klaar(res, 403, { error: 'Verzoek geweigerd.' });

  if (p === '/api/me') return klaar(res, 200, { user: account.user, version: VERSION, tfa: !!account.tfa });

  // passkeys beheren; toevoegen vraagt eerst het wachtwoord
  if (p === '/api/passkeys' && m === 'GET') return klaar(res, 200, (account.passkeys || []).map((k) => ({ id: k.id, naam: k.naam, adres: k.rpId, gemaakt: k.gemaakt })));
  if (p === '/api/passkeys/start' && m === 'POST') {
    const b = await readJson(req);
    if (teVaak(req)) return klaar(res, 429, { error: 'Te vaak geprobeerd, wacht 10 minuten.' });
    if (!safeEq(hashWachtwoord(b.pass || '', account.salt), account.hash)) {
      noteerFout(req);
      return klaar(res, 403, { error: 'Het wachtwoord klopt niet.' });
    }
    if ((account.passkeys || []).length >= 20) return klaar(res, 409, { error: 'Verwijder eerst een oude passkey.' });
    if (!account.pkUser) { account.pkUser = crypto.randomBytes(16).toString('base64url'); bewaarAccount(); }
    return klaar(res, 200, { challenge: passkey.uitdaging('nieuw'), userId: account.pkUser, user: account.user, algos: passkey.ALGOS, bekend: (account.passkeys || []).map((k) => k.id) });
  }
  if (p === '/api/passkeys' && m === 'POST') {
    const b = await readJson(req);
    let k; try { k = passkey.registreer(b, req.headers.origin); } catch (e) { if (!e.passkey) throw e; return klaar(res, 400, { error: e.message }); }
    if ((account.passkeys || []).some((x) => x.id === k.id)) return klaar(res, 409, { error: 'Deze passkey staat er al.' });
    account.passkeys = [...(account.passkeys || []), { ...k, naam: str(b.naam, 40).trim() || 'Passkey', gemaakt: Date.now() }];
    bewaarAccount();
    return klaar(res, 200, { ok: true });
  }
  if (p.startsWith('/api/passkeys/') && m === 'DELETE') {
    const id = p.slice(14), over = (account.passkeys || []).filter((k) => k.id !== id);
    if (over.length === (account.passkeys || []).length) return klaar(res, 404, { error: 'Niet gevonden.' });
    account.passkeys = over; bewaarAccount();
    return klaar(res, 200, { ok: true });
  }

  // tweestapsverificatie instellen en uitzetten
  if (p === '/api/2fa/start' && m === 'POST') {
    if (account.tfa) return klaar(res, 409, { error: 'Tweestapsverificatie staat al aan.' });
    wachtendeTfa = naarBase32(crypto.randomBytes(20));
    const uri = 'otpauth://totp/Box:' + encodeURIComponent(account.user) + '?secret=' + wachtendeTfa + '&issuer=Box';
    return klaar(res, 200, { secret: wachtendeTfa, qr: qrSvg(uri) });
  }
  if (p === '/api/2fa/aan' && m === 'POST') {
    const b = await readJson(req);
    if (account.tfa) return klaar(res, 409, { error: 'Tweestapsverificatie staat al aan.' });
    if (!wachtendeTfa) return klaar(res, 400, { error: 'Begin opnieuw met instellen.' });
    const st = codeStap(wachtendeTfa, b.code, 0);
    if (!st) return klaar(res, 400, { error: 'De code klopt niet. Probeer de nieuwe code.' });
    const codes = nieuweHerstelcodes();
    account.tfa = { secret: wachtendeTfa, last: st, v: crypto.randomBytes(6).toString('hex'), herstel: codes.map(hashHerstel) };
    bewaarAccount(); wachtendeTfa = null;
    return klaar(res, 200, { ok: true, herstel: codes });
  }
  if (p === '/api/2fa/uit' && m === 'POST') {
    const b = await readJson(req);
    if (teVaak(req)) return klaar(res, 429, { error: 'Te vaak geprobeerd, wacht 10 minuten.' });
    if (!account.tfa) return klaar(res, 409, { error: 'Tweestapsverificatie staat niet aan.' });
    if (!safeEq(hashWachtwoord(b.pass || '', account.salt), account.hash) || !tweedeStapOk(b.code)) {
      noteerFout(req);
      return klaar(res, 403, { error: 'Wachtwoord of code klopt niet.' }); // geen 401: dan zou de pagina uitloggen
    }
    delete account.tfa; bewaarAccount();
    res.setHeader('Set-Cookie', 'box_d=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return klaar(res, 200, { ok: true });
  }

  return false;
}
setInterval(() => { const nu = Date.now(); for (const [k, l] of fails) if (nu - l[l.length - 1] > VENSTER) fails.delete(k); }, 5 * 60 * 1000).unref();
return auth;
};
