// Schil: inloggen, zijbalk met categorieën en dossiers, zoeken en routes.
import { h, icon, api, attempt, themeSwitch, iconButton, toast, formDialog, confirmDialog, menu, vraagstring, opUitgelogd } from "./core.js";
import { dossierPagina } from "./dossier.js";
import { instellingenPagina, prullenbakPagina, pkKan, pkInloggen, pkFout } from "./instellingen.js";

const root = document.getElementById("root");
const opslag = {
  lees: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
  zet: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* geen opslag */ } },
};
const enc = encodeURIComponent;
const dossierHash = (c, d, ...rest) => `#/d/${[c, d, ...rest].map(enc).join("/")}`;
let boom = [];
let schil = null;

async function login() {
  schil = null;
  window.onhashchange = null;
  document.querySelectorAll("dialog, .menu").forEach((e) => e.remove());
  let st;
  try { st = await api("GET", `/api/status?host=${enc(location.hostname)}`); }
  catch (e) { root.replaceChildren(h("div", { class: "login" }, e.message)); setTimeout(start, 3000); return; }
  const user = h("input", { name: "user", placeholder: "Gebruikersnaam", autocomplete: "username", autocapitalize: "off", required: true });
  const pass = h("input", { name: "password", type: "password", placeholder: st.setup ? "Wachtwoord (minimaal 8 tekens)" : "Wachtwoord", autocomplete: st.setup ? "new-password" : "current-password", required: true });
  const nogmaals = st.setup ? h("input", { name: "password2", type: "password", placeholder: "Herhaal wachtwoord", autocomplete: "new-password", required: true }) : null;
  const code = h("input", { name: "code", placeholder: "Code uit je authenticator-app", autocomplete: "one-time-code", inputmode: "numeric", hidden: true });
  const vink = h("input", { type: "checkbox" });
  const onthoud = h("label", { class: "check small", hidden: true }, vink, "Dit apparaat 30 dagen onthouden");
  const fout = h("div", { class: "small error", role: "alert" });
  const submit = async (event) => {
    event.preventDefault();
    fout.textContent = "";
    if (nogmaals && nogmaals.value !== pass.value) { fout.textContent = "De wachtwoorden zijn niet gelijk."; nogmaals.select(); return; }
    try { await api("POST", st.setup ? "/api/setup" : "/api/login", { user: user.value, pass: pass.value, code: code.value, onthoud: vink.checked }); start(); }
    catch (e) {
      if (e.data?.need2fa) { const eerste = code.hidden; code.hidden = false; onthoud.hidden = false; code.focus(); code.select(); if (eerste && !code.value) return; }
      fout.textContent = e.message;
    }
  };
  const passkey = st.passkey && pkKan() ? h("button", { type: "button", class: "btn pk", onclick: async () => { fout.textContent = ""; try { await pkInloggen(); start(); } catch (e) { fout.textContent = pkFout(e); } } }, icon("key"), "Inloggen met passkey") : null;
  root.replaceChildren(h("div", { class: "login" },
    h("form", { class: "glass", onsubmit: submit },
      h("div", { class: "brand" }, h("img", { src: "logo.svg", alt: "" }), "Box"),
      st.setup ? h("div", { class: "small soft" }, "Maak je account aan.") : null,
      user, pass, nogmaals, code, onthoud, fout, h("button", { class: "btn primary", type: "submit" }, st.setup ? "Account maken" : "Inloggen"), passkey),
    h("div", { class: "under" }, h("span", { class: "small soft" }, `v${st.version}`), themeSwitch())));
  user.focus();
}

// ---------- zijbalk ----------
const dicht = new Set(opslag.lees("box-dicht", []));
async function herlaadBoom() { boom = await api("GET", "/api/boom"); tekenBoom(); }

function nieuweCategorie() {
  formDialog("Nieuwe categorie", [{ name: "naam", label: "Naam" }], "Maken", async (v) => { await api("POST", "/api/categorie", v); await herlaadBoom(); schil.route(true); });
}
function nieuwDossier(c) {
  formDialog(`Nieuw dossier in ${c}`, [{ name: "naam", label: "Naam" }], "Maken", async (v) => {
    const r = await api("POST", "/api/dossier", { c, naam: v.naam });
    dicht.delete(c); await herlaadBoom();
    location.hash = dossierHash(c, r.naam);
  });
}
function wijzigDossier(c, d) {
  formDialog("Dossier wijzigen", [{ name: "naam", label: "Naam", value: d }, { name: "naarCat", label: "Categorie", value: c, options: boom.map((x) => x.naam) }], "Opslaan", async (v) => {
    await schil.verlaat();
    const r = await api("PUT", "/api/dossier", { c, d, naarCat: v.naarCat, naam: v.naam });
    await herlaadBoom();
    if (schil.huidig(c, d)) location.hash = dossierHash(v.naarCat, r.naam); else schil.route(true);
  });
}
function verwijderDossier(c, d) {
  confirmDialog("Dossier verwijderen", `"${d}" gaat met alles erin naar de prullenbak.`, "Verwijderen", async () => {
    await schil.verlaat();
    await api("DELETE", "/api/dossier", { c, d });
    await herlaadBoom();
    if (schil.huidig(c, d)) location.hash = "#/"; else schil.route(true);
  });
}
const categorieMenu = (c) => [
  ["plus", "Nieuw dossier", () => nieuwDossier(c)],
  ["edit", "Naam wijzigen", () => formDialog("Categorie wijzigen", [{ name: "naam", label: "Naam", value: c }], "Opslaan", async (v) => {
    const r = await api("PUT", "/api/categorie", { c, naam: v.naam });
    const hier = schil.huidigeCategorie() === c;
    if (dicht.delete(c)) dicht.add(r.naam);
    await herlaadBoom();
    if (hier) location.hash = location.hash.replace(`#/d/${enc(c)}/`, `#/d/${enc(r.naam)}/`); else schil.route(true);
  })],
  ["trash", "Categorie verwijderen", () => confirmDialog("Categorie verwijderen", `"${c}" gaat met alle dossiers naar de prullenbak.`, "Verwijderen", async () => {
    const hier = schil.huidigeCategorie() === c;
    await api("DELETE", "/api/categorie", { c });
    await herlaadBoom();
    if (hier) location.hash = "#/"; else schil.route(true);
  })],
];

function tekenBoom() {
  if (!schil) return;
  const contextmenu = (items) => (e) => { e.preventDefault(); menu(e.currentTarget, items, { x: e.clientX, y: e.clientY }); };
  schil.boomEl.replaceChildren(...boom.map((cat) => {
    const open = !dicht.has(cat.naam);
    return h("div", { class: "categorie" },
      h("div", { class: "catrij", oncontextmenu: contextmenu(categorieMenu(cat.naam)) },
        h("button", { type: "button", class: `catnaam ${open ? "open" : ""}`, "aria-expanded": String(open), onclick: () => { if (open) dicht.add(cat.naam); else dicht.delete(cat.naam); opslag.zet("box-dicht", [...dicht]); tekenBoom(); } }, icon("chevron"), h("span", { class: "cut" }, cat.naam)),
        iconButton("plus", "Nieuw dossier", () => nieuwDossier(cat.naam)),
        iconButton("dots", "Meer", (e) => menu(e.currentTarget, categorieMenu(cat.naam)))),
      open ? cat.dossiers.map((d) => h("a", { class: `dossier ${schil.huidig(cat.naam, d) ? "active" : ""}`, href: dossierHash(cat.naam, d), title: d,
        oncontextmenu: contextmenu([["edit", "Wijzigen", () => wijzigDossier(cat.naam, d)], ["trash", "Verwijderen", () => verwijderDossier(cat.naam, d)]]) }, icon("folder"), h("span", { class: "cut" }, d))) : null);
  }));
}

// ---------- zoeken ----------
async function zoekPagina(page, term) {
  const uit = await api("GET", `/api/zoek?${vraagstring({ q: term })}`);
  const soort = { dossier: "folder", notitie: "note", bestand: "file", gegevens: "key", links: "link" };
  const doel = (r) => r.soort === "notitie" ? dossierHash(r.cat, r.dossier, "n", r.naam) : r.soort === "bestand" ? dossierHash(r.cat, r.dossier, "f", r.naam)
    : r.soort === "dossier" ? dossierHash(r.cat, r.dossier) : dossierHash(r.cat, r.dossier, r.soort);
  page.append(h("div", { class: "head" }, h("h1", { class: "grow" }, `Zoeken: ${term}`), h("span", { class: "soft small" }, uit.length === 200 ? "eerste 200" : `${uit.length} gevonden`)),
    h("div", { class: "vak glass los" }, uit.length ? uit.map((r) => h("a", { class: "regel", href: doel(r) }, icon(soort[r.soort]),
      h("span", { class: "grow twee" }, h("span", { class: "cut" }, r.naam), r.stuk ? h("span", { class: "cut small soft" }, r.stuk) : null),
      h("span", { class: "small soft waar cut" }, `${r.cat} / ${r.dossier}`))) : h("p", { class: "soft leeg" }, term.length < 2 ? "Typ minimaal twee letters." : "Niets gevonden.")));
}

// ---------- schil ----------
function bouwSchil() {
  const main = h("main");
  const boomEl = h("div", { class: "boom" });
  const voortgang = h("div", { class: "voortgang glass", hidden: true });
  const zoek = h("input", { type: "search", placeholder: "Zoeken", "aria-label": "Zoeken", autocomplete: "off" });
  let zoekTimer, terugNaZoeken = "#/";
  zoek.addEventListener("input", () => {
    clearTimeout(zoekTimer);
    zoekTimer = setTimeout(() => {
      const t = zoek.value.trim();
      if (t.length >= 2) { if (location.hash.startsWith("#/zoek/")) { history.replaceState(null, "", `#/zoek/${enc(t)}`); route(true); } else { terugNaZoeken = location.hash || "#/"; location.hash = `#/zoek/${enc(t)}`; } }
      else if (!t && location.hash.startsWith("#/zoek/")) location.hash = terugNaZoeken;
    }, 300);
  });
  const toggle = (open) => { side.classList.toggle("open", open); burger.setAttribute("aria-expanded", String(open)); };
  const burger = h("button", { type: "button", class: "icon burger", title: "Menu", "aria-label": "Menu", "aria-expanded": "false", onclick: () => toggle(!side.classList.contains("open")) }, icon("menu"));
  const link = (href, symbol, label) => h("a", { class: "vast", href, "data-href": href }, icon(symbol), h("span", {}, label));
  const side = h("nav", { class: "side glass" },
    h("a", { class: "brand", href: "#/" }, h("img", { src: "logo.svg", alt: "" }), "Box"), burger,
    h("div", { class: "items" },
      h("div", { class: "zoekvak" }, icon("search"), zoek),
      boomEl,
      h("button", { type: "button", class: "vast nieuwcat", onclick: nieuweCategorie }, icon("plus"), h("span", {}, "Nieuwe categorie")),
      h("div", { class: "foot" }, link("#/prullenbak", "trash", "Prullenbak"), link("#/instellingen", "gear", "Instellingen"),
        h("div", { class: "onder" }, themeSwitch(), iconButton("logout", "Uitloggen", async () => { await verlaat(); await attempt(() => api("POST", "/api/logout", {})); history.replaceState(null, "", "#/"); login(); })))));
  root.replaceChildren(h("div", { class: "shell" }, side, main), voortgang);

  let actief = null, vorige = "", hier = [], beurt = 0;
  const verlaat = async () => { await actief?.verlaat?.(); };
  const delen = () => location.hash.replace(/^#\/?/, "").split("/").map((x) => { try { return decodeURIComponent(x); } catch (e) { return x; } });

  async function route(forceer) {
    const hash = location.hash || "#/";
    // niet-opgeslagen tekstbestand: eerst vragen
    if (!forceer && actief?.vraag && actief.onbewaard() && hash !== vorige) {
      if (!confirm("Wijzigingen zijn niet opgeslagen. Toch verlaten?")) { history.replaceState(null, "", vorige); return; }
    }
    if (actief && !actief.vraag) await verlaat();
    if (forceer && actief?.vraag && actief.onbewaard()) return;
    const mijn = ++beurt;
    const [soort, ...rest] = delen();
    hier = soort === "d" ? rest : [];
    const zelfde = vorige === hash;
    vorige = hash;
    actief = null;
    document.querySelector(".menu")?.remove();
    if (!zelfde) document.querySelectorAll("dialog").forEach((d) => d.remove());
    toggle(false);
    if (soort !== "zoek") zoek.value = "";
    tekenBoom();
    side.querySelectorAll("a.vast").forEach((a) => a.classList.toggle("active", a.dataset.href === hash));
    const page = h("section");
    const scroll = zelfde ? [...main.querySelectorAll(".inhoud")].map((e) => e.scrollTop) : [];
    const ctx = { herlaad: () => route(true), herlaadBoom };
    try {
      let uit = null;
      if (soort === "d" && rest.length >= 2) {
        const [c, d, ...deelweg] = rest;
        page.className = "dossierpagina";
        uit = await dossierPagina(page, { ...ctx, c, d, deelweg, hash: (...r) => dossierHash(c, d, ...r), wijzigDossier, verwijderDossier,
          upload: (files) => upload(c, d, files),
          vervang: (...r) => { if (location.hash !== vorige) return; history.replaceState(null, "", dossierHash(c, d, ...r)); vorige = location.hash; hier = [c, d, ...r]; } });
      } else if (soort === "zoek") { const t = rest.join("/"); if (document.activeElement !== zoek) zoek.value = t; await zoekPagina(page, t); }
      else if (soort === "prullenbak") await prullenbakPagina(page, ctx);
      else if (soort === "instellingen") await instellingenPagina(page, ctx);
      else welkom(page);
      if (mijn !== beurt) return;
      actief = uit;
      main.replaceChildren(page);
      page.querySelectorAll(".inhoud").forEach((e, i) => { e.scrollTop = scroll[i] || 0; });
    } catch (error) {
      if (mijn !== beurt) return;
      main.replaceChildren(h("div", { class: "vak glass los" }, h("p", { class: "leeg" }, error.message)));
      if (error.status === 404) herlaadBoom().catch(() => {});
    }
  }
  function welkom(page) {
    page.append(h("div", { class: "head" }, h("h1", { class: "grow" }, "Box")),
      h("div", { class: "vak glass los" }, h("p", { class: "leeg soft" }, boom.length ? "Kies links een dossier." : "Begin met een categorie en maak daarin je eerste dossier."),
        boom.length ? null : h("p", { class: "leeg" }, h("button", { type: "button", class: "btn primary", onclick: nieuweCategorie }, "Nieuwe categorie"))));
  }

  // uploaden, één voor één, met voortgang
  let wachtrij = Promise.resolve();
  function upload(c, d, files) {
    for (const f of files) {
      wachtrij = wachtrij.then(() => new Promise((klaar) => {
        const balk = h("i", { style: "width:0" });
        voortgang.replaceChildren(h("div", { class: "cut small" }, `Uploaden: ${f.name}`), h("div", { class: "meter" }, balk));
        voortgang.hidden = false;
        const x = new XMLHttpRequest();
        // een iPhone-foto heet altijd image.jpg; geef die de datum en tijd als naam
        const nu = new Date(), p = (n) => String(n).padStart(2, "0");
        const naam = /^image\.(jpe?g|png|heic)$/i.test(f.name) ? `Foto ${nu.getFullYear()}-${p(nu.getMonth() + 1)}-${p(nu.getDate())} ${p(nu.getHours())}.${p(nu.getMinutes())}.${f.name.split(".").pop().toLowerCase()}` : f.name;
        x.open("POST", `/api/upload?${vraagstring({ c, d, naam })}`);
        x.setRequestHeader("X-Requested-With", "box");
        x.upload.onprogress = (e) => { if (e.lengthComputable) balk.style.width = `${(e.loaded / e.total) * 100}%`; };
        x.onloadend = () => {
          if (x.status !== 200) { let m = "Uploaden mislukt"; try { m = JSON.parse(x.responseText).error; } catch (e) { /* geen antwoord */ } toast(`${f.name}: ${m}`, "error"); }
          voortgang.hidden = true;
          klaar();
        };
        x.send(f);
      })).then(() => { if (hier[0] === c && hier[1] === d && !actief) return route(true); });
    }
  }
  // een bestand dat naast het vak valt opent anders in de browser
  for (const t of ["dragover", "drop"]) main.addEventListener(t, (e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });

  return { boomEl, route, verlaat, huidig: (c, d) => hier[0] === c && hier[1] === d, huidigeCategorie: () => hier[0], onbewaard: () => actief?.onbewaard?.() };
}

addEventListener("beforeunload", (e) => { if (schil?.onbewaard()) { e.preventDefault(); e.returnValue = ""; } });
// op de telefoon: opslaan zodra de app naar de achtergrond gaat, bij terugkomst de lijst verversen
addEventListener("visibilitychange", async () => {
  if (!schil) return;
  if (document.hidden) { if (!location.hash.includes("/f/")) schil.verlaat(); }
  else attempt(herlaadBoom);
});

async function start() {
  try { await api("GET", "/api/me"); }
  catch (e) { return login(); }
  try {
    schil = bouwSchil();
    boom = await api("GET", "/api/boom");
    window.onhashchange = () => schil.route(false);
    schil.route(true);
  } catch (e) { toast(e.message, "error"); }
}
opUitgelogd(() => { if (schil) login(); });
start();
