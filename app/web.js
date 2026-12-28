'use strict';
// Kleine hulpmiddelen voor de server.
const MAX_JSON = 8 * 1024 * 1024;
const fout = (code, tekst) => Object.assign(new Error(tekst), { code });
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    const delen = []; let grootte = 0;
    req.on('data', (c) => {
      grootte += c.length;
      if (grootte > MAX_JSON) { reject(fout(413, 'De inhoud is te groot.')); req.destroy(); } else delen.push(c);
    });
    req.on('end', () => {
      try { const o = JSON.parse(Buffer.concat(delen).toString('utf8') || '{}'); resolve(o && typeof o === 'object' ? o : {}); } catch (e) { reject(fout(400, 'Ongeldig verzoek.')); }
    });
    req.on('error', reject);
  });
}
module.exports = { send, readJson, str, fout };
