// Tweestapsverificatie, passkeys en de prullenbak.
import { h, icon, api, attempt, iconButton, dialog, formDialog, confirmDialog, kopieer, datum, toast } from "./core.js";

export const pkKan = () => window.isSecureContext && !!window.PublicKeyCredential && !/^[\d.]+$|:/.test(location.hostname);
const pkNaar = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const pkVan = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const pkFout = (e) => (e.name === "NotAllowedError" || e.name === "AbortError" ? "Geannuleerd. Probeer het opnieuw." : e.name === "InvalidStateError" ? "Dit apparaat heeft al een passkey voor Box." : e.message);
const pkApparaat = () => {
  const u = navigator.userAgent;
  return /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1) ? "iPad" : /Macintosh/.test(u) ? "Mac" : /Android/.test(u) ? "Android" : /Windows/.test(u) ? "Windows" : "Passkey";
};
export async function pkInloggen() {
  const v = await api("POST", "/api/passkey/vraag", {});
  const c = await navigator.credentials.get({ publicKey: { challenge: pkVan(v.challenge), userVerification: "required" } });
  const r = c.response;
  await api("POST", "/api/passkey/login", { id: pkNaar(c.rawId), client: pkNaar(r.clientDataJSON), auth: pkNaar(r.authenticatorData), handtekening: pkNaar(r.signature) });
}
async function pkToevoegen(pass) {
  const s = await api("POST", "/api/passkeys/start", { pass });
  let c;
  try {
    c = await navigator.credentials.create({ publicKey: {
      challenge: pkVan(s.challenge), rp: { name: "Box", id: location.hostname }, user: { id: pkVan(s.userId), name: s.user, displayName: s.user },
      pubKeyCredParams: s.algos.map((alg) => ({ type: "public-key", alg })), excludeCredentials: s.bekend.map((id) => ({ type: "public-key", id: pkVan(id) })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" }, attestation: "none",
    } });
  } catch (e) { throw new Error(pkFout(e)); }
  const r = c.response;
  await api("POST", "/api/passkeys", { id: pkNaar(c.rawId), client: pkNaar(r.clientDataJSON), auth: pkNaar(r.getAuthenticatorData()), sleutel: pkNaar(r.getPublicKey()), alg: r.getPublicKeyAlgorithm(), naam: pkApparaat() });
}

export async function instellingenPagina(page, ctx) {
  const [me, keys] = await Promise.all([api("GET", "/api/me"), api("GET", "/api/passkeys")]);
  const tfaAan = () => attempt(async () => {
    const s = await api("POST", "/api/2fa/start", {});
    const qr = h("div", { class: "qr" }); qr.innerHTML = s.qr; // eigen QR-tekening van de server
    formDialog("Tweestapsverificatie aanzetten", [{ name: "code", label: "Code uit de app", inputmode: "numeric", autocomplete: "one-time-code" }], "Aanzetten",
      async ({ code }) => {
        const r = await api("POST", "/api/2fa/aan", { code });
        ctx.herlaad();
        const lijst = r.herstel.join("\n");
        dialog("Herstelcodes", h("div", { class: "stack" }, h("div", {}, "Bewaar deze codes op een veilige plek. Elke code werkt één keer."), h("pre", {}, lijst),
          h("button", { type: "button", class: "btn", onclick: () => kopieer(lijst) }, "Kopiëren")));
      },
      h("div", { class: "stack" }, h("div", {}, "Scan de QR-code met je authenticator-app of voer de sleutel in."), qr,
        h("button", { type: "button", class: "mono sleutel", title: "Kopiëren", onclick: () => kopieer(s.secret) }, s.secret.replace(/(.{4})/g, "$1 ").trim())));
  });
  const tfaUit = () => formDialog("Tweestapsverificatie uitzetten",
    [{ name: "pass", label: "Wachtwoord", type: "password", autocomplete: "current-password" }, { name: "code", label: "Code of herstelcode" }], "Uitzetten",
    async (v) => { await api("POST", "/api/2fa/uit", v); ctx.herlaad(); });

  page.append(
    h("div", { class: "head" }, h("h1", { class: "grow" }, "Instellingen")),
    h("div", { class: "vak glass los" },
      h("div", { class: "regel" }, h("span", { class: "grow" }, "Tweestapsverificatie", h("span", { class: "small soft" }, me.tfa ? " aan" : " uit")),
        h("button", { type: "button", class: `btn ${me.tfa ? "" : "primary"}`, onclick: me.tfa ? tfaUit : tfaAan }, me.tfa ? "Uitzetten" : "Aanzetten")),
      h("div", { class: "regel" }, h("span", { class: "grow" }, "Passkeys", pkKan() ? null : h("span", { class: "small soft" }, " alleen via het https-adres")),
        pkKan() ? h("button", { type: "button", class: "btn", onclick: () => formDialog("Passkey toevoegen", [{ name: "pass", label: "Wachtwoord", type: "password", autocomplete: "current-password" }], "Toevoegen",
          async ({ pass }) => { await pkToevoegen(pass); toast("Passkey toegevoegd"); ctx.herlaad(); }) }, "Toevoegen") : null),
      keys.map((k) => h("div", { class: "regel sub" }, icon("key"), h("span", { class: "grow cut" }, k.naam, h("span", { class: "small soft" }, ` ${k.adres} · ${datum(k.gemaakt)}`)),
        iconButton("trash", "Verwijderen", () => confirmDialog("Passkey verwijderen", "Verwijder hem daarna ook in de app Wachtwoorden.", "Verwijderen", async () => { await api("DELETE", `/api/passkeys/${encodeURIComponent(k.id)}`); ctx.herlaad(); })))),
      h("div", { class: "regel" }, h("span", { class: "grow" }, "Account"), h("span", { class: "soft" }, me.user)),
      h("div", { class: "regel" }, h("span", { class: "grow" }, "Versie"), h("span", { class: "soft" }, me.version))));
  return null;
}

export async function prullenbakPagina(page, ctx) {
  const items = await api("GET", "/api/prullenbak");
  const soort = { categorie: "folder", dossier: "folder", notitie: "note", bestand: "file" };
  page.append(
    h("div", { class: "head" }, h("h1", { class: "grow" }, "Prullenbak"),
      items.length ? h("button", { type: "button", class: "btn", onclick: () => confirmDialog("Prullenbak leegmaken", "Alles wordt definitief verwijderd.", "Leegmaken", async () => { await api("DELETE", "/api/prullenbak", {}); ctx.herlaad(); }) }, "Leegmaken") : null),
    h("div", { class: "vak glass los" }, items.length ? items.map((i) => h("div", { class: "regel" }, icon(soort[i.soort] || "file"),
      h("span", { class: "grow cut" }, i.naam, h("span", { class: "small soft" }, ` ${i.soort}${i.waar ? ` uit ${i.waar}` : ""} · ${datum(i.tijd)}`)),
      iconButton("restore", "Terugzetten", () => attempt(async () => { await api("POST", `/api/prullenbak/${i.id}/herstel`, {}); await ctx.herlaadBoom(); ctx.herlaad(); }, "Teruggezet")),
      iconButton("x", "Definitief verwijderen", () => confirmDialog("Definitief verwijderen", `"${i.naam}" is daarna echt weg.`, "Verwijderen", async () => { await api("DELETE", `/api/prullenbak/${i.id}`, {}); ctx.herlaad(); }))))
      : h("p", { class: "soft leeg" }, "De prullenbak is leeg. Verwijderde onderdelen blijven 30 dagen bewaard.")));
  return null;
}
