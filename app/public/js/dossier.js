// Een dossier: tegels die je zelf schaalt en versleept. Notities staan er als leesbare vellen tussen. Klik je ergens op, dan vult dat vak het hele scherm.
import { h, icon, api, iconButton, toast, attempt, formDialog, confirmDialog, menu, meer, kopieer, bytes, datum, vraagstring } from "./core.js";
import { notitiePagina, schoon } from "./notitie.js";
import { tegelbord } from "./tegels.js";
import { bestandPagina, bron, download } from "./bestand.js";

export async function dossierPagina(page, ctx) {
  const { c, d, deelweg } = ctx;
  const q = vraagstring({ c, d });
  const data = await api("GET", `/api/dossier?${q}`);
  const [vak, naam] = deelweg;
  const ga = (...rest) => { location.hash = ctx.hash(...rest); };
  const opnieuw = () => ctx.herlaad();
  if (data.metaFout) toast(data.metaFout, "error");

  // ---------- gegevens en links ----------
  async function bewaarMeta(wijzig) {
    const nieuw = { gegevens: [...data.gegevens], links: [...data.links] };
    wijzig(nieuw);
    const r = await api("PUT", "/api/meta", { c, d, ...nieuw, versie: data.versie });
    Object.assign(data, r);
    opnieuw();
  }
  const schuif = (lijst, i, n) => { const [x] = lijst.splice(i, 1); lijst.splice(i + n, 0, x); };
  const gegevenDialoog = (i) => formDialog(i === undefined ? "Nieuw gegeven" : "Gegeven wijzigen",
    [{ name: "naam", label: "Naam", value: data.gegevens[i]?.naam, placeholder: "Bijv. klantnummer" }, { name: "waarde", label: "Waarde", value: data.gegevens[i]?.waarde, multiline: true }], "Opslaan",
    async (v) => { if (!v.naam.trim() && !v.waarde) throw new Error("Vul iets in."); await bewaarMeta((m) => { if (i === undefined) m.gegevens.push(v); else m.gegevens[i] = v; }); });
  const linkDialoog = (i) => formDialog(i === undefined ? "Nieuwe link" : "Link wijzigen",
    [{ name: "url", label: "Adres", value: data.links[i]?.url, placeholder: "https://", cap: false }, { name: "titel", label: "Titel", value: data.links[i]?.titel }], "Opslaan",
    async (v) => {
      let url = v.url.trim();
      if (!url) throw new Error("Vul een adres in.");
      if (!/^(https?|mailto|ftp|smb):/i.test(url)) url = `https://${url}`;
      await bewaarMeta((m) => { const l = { titel: v.titel, url }; if (i === undefined) m.links.push(l); else m.links[i] = l; });
    });
  const rijMenu = (soort, i, bewerk) => meer([
    ["edit", "Wijzigen", () => bewerk(i)],
    i > 0 && ["back", "Omhoog", () => attempt(() => bewaarMeta((m) => schuif(m[soort], i, -1)))],
    ["trash", "Verwijderen", () => confirmDialog("Verwijderen", "Deze regel verwijderen? Dit kan niet worden teruggedraaid.", "Verwijderen", () => bewaarMeta((m) => m[soort].splice(i, 1)))],
  ]);
  const koppen = (soort, ...namen) => h("div", { class: `lijstkop ${soort}` }, namen.map((n) => h("span", {}, n)));
  const gegevensRijen = () => [koppen("gegeven", "Naam", "Waarde"), data.gegevens.map((g, i) => h("div", { class: "regel gegeven" },
    h("span", { class: "naam soft", title: g.naam }, g.naam),
    h("button", { type: "button", class: "waarde", title: "Kopiëren", onclick: () => kopieer(g.waarde) }, g.waarde),
    iconButton("copy", "Kopiëren", () => kopieer(g.waarde)), rijMenu("gegevens", i, gegevenDialoog)))];
  const host = (u) => { try { return new URL(u).host || u; } catch (e) { return u; } };
  const linkRijen = () => data.links.map((l, i) => h("div", { class: "regel" },
    icon("link"),
    h("a", { class: "grow cut", href: /^(https?|mailto|ftp|smb):/i.test(l.url) ? l.url : "#", target: "_blank", rel: "noopener noreferrer", title: l.url },
      l.titel || host(l.url), l.titel ? h("span", { class: "soft small" }, ` ${host(l.url)}`) : null),
    iconButton("copy", "Adres kopiëren", () => kopieer(l.url)), rijMenu("links", i, linkDialoog)));

  // ---------- notities ----------
  const nieuweNotitie = () => attempt(async () => { const r = await api("POST", "/api/notitie", { c, d }); ga("n", r.naam); });
  const notitieWeg = (n, vooraf, na) => confirmDialog("Notitie verwijderen", `"${n}" gaat naar de prullenbak.`, "Verwijderen", async () => { await vooraf?.(); await api("DELETE", "/api/notitie", { c, d, n }); na(); });
  // een notitie als vel: de inhoud staat er meteen, klikken opent hem
  const notitieVel = (n) => {
    const tekst = h("div", { class: "vel voorbeeld" });
    tekst.innerHTML = schoon(n.html);
    return h("article", { class: "blad", onclick: (e) => { if (e.target.closest(".meerknop, .menu")) return; e.preventDefault(); ga("n", n.naam); } },
      h("header", {},
        h("button", { type: "button", class: "grow cut bladtitel", title: n.naam }, n.naam),
        h("span", { class: "meerknop" }, meer([["edit", "Openen", () => ga("n", n.naam)], ["trash", "Verwijderen", () => notitieWeg(n.naam, null, opnieuw)]]))),
      tekst,
      h("footer", { class: "small soft" }, h("span", {}, datum(n.gewijzigd)), n.taken ? h("span", {}, `${n.klaar} van ${n.taken} klaar`) : null));
  };

  // ---------- bestanden ----------
  const bestandMenuItems = (b, na) => [
    ["download", "Downloaden", () => download(c, d, b.pad)],
    ["edit", "Naam wijzigen", () => formDialog("Naam wijzigen", [{ name: "naam", label: "Bestandsnaam", value: b.pad.split("/").pop(), cap: false }], "Opslaan",
      async (v) => { const r = await api("PUT", "/api/bestand", { c, d, p: b.pad, naam: v.naam }); na(r.pad); })],
    ["trash", "Verwijderen", () => confirmDialog("Bestand verwijderen", `"${b.pad}" gaat naar de prullenbak.`, "Verwijderen", async () => { await api("DELETE", "/api/bestand", { c, d, p: b.pad }); na(null); })],
  ];
  const kies = (extra) => { const i = h("input", { type: "file", hidden: true, ...extra }); i.addEventListener("change", () => { ctx.upload([...i.files]); i.remove(); }); document.body.append(i); i.click(); };
  const nieuwTekstbestand = () => formDialog("Nieuw tekstbestand", [{ name: "naam", label: "Bestandsnaam", placeholder: "bijv. instellingen.yaml", cap: false }], "Maken",
    async (v) => { const r = await api("POST", "/api/tekst", { c, d, naam: v.naam }); ga("f", r.naam); });
  const bestandKnoppen = () => [
    iconButton("plus", "Bestand toevoegen", (e) => menu(e.currentTarget, [["upload", "Bestanden kiezen", () => kies({ multiple: true })], ["file", "Nieuw tekstbestand", nieuwTekstbestand]])),
  ];
  const fotoKnoppen = () => [
    iconButton("camera", "Foto maken", () => kies({ accept: "image/*", capture: "environment" })),
    iconButton("plus", "Afbeeldingen toevoegen", () => kies({ accept: "image/*", multiple: true })),
  ];
  const fotos = data.bestanden.filter((b) => b.soort === "afbeelding");
  const rest = data.bestanden.filter((b) => b.soort !== "afbeelding");
  const bestandRijen = () => [koppen("bestand", "Naam", "Grootte"), rest.map((b) => h("div", { class: "regel bestand" }, icon("file"),
    h("button", { type: "button", class: "grow cut open", title: b.pad, onclick: () => ga("f", b.pad) }, b.pad),
    h("span", { class: "small soft" }, bytes(b.grootte)), meer(bestandMenuItems(b, opnieuw))))];
  const fotoTegels = () => h("div", { class: "fotos" }, fotos.map((b) => h("button", { type: "button", title: b.pad, onclick: () => ga("f", b.pad), oncontextmenu: (e) => { e.preventDefault(); menu(e.currentTarget, bestandMenuItems(b, opnieuw), { x: e.clientX, y: e.clientY }); } },
    h("img", { src: bron(c, d, b.pad), alt: b.pad, loading: "lazy" }))));

  // ---------- de vakken ----------
  const VAKKEN = {
    notities: { titel: "Notities", n: data.notities.length, knoppen: () => [iconButton("plus", "Nieuwe notitie", nieuweNotitie)], inhoud: () => h("div", { class: "bladen" }, data.notities.map(notitieVel)), leeg: "Nog geen notities." },
    bestanden: { titel: "Bestanden", n: rest.length, knoppen: bestandKnoppen, inhoud: bestandRijen, leeg: "Sleep bestanden hierheen of gebruik de plus." },
    afbeeldingen: { titel: "Afbeeldingen", n: fotos.length, knoppen: fotoKnoppen, inhoud: fotoTegels, leeg: "Sleep afbeeldingen hierheen of gebruik de plus." },
    gegevens: { titel: "Gegevens", n: data.gegevens.length, knoppen: () => [iconButton("plus", "Nieuw gegeven", () => gegevenDialoog())], inhoud: gegevensRijen, leeg: "Nog geen gegevens." },
    links: { titel: "Links", n: data.links.length, knoppen: () => [iconButton("plus", "Nieuwe link", () => linkDialoog())], inhoud: linkRijen, leeg: "Nog geen links." },
  };
  function paneel(id, groot) {
    const v = VAKKEN[id];
    const el = h("section", { class: `vak ${id === "notities" ? "vellen" : "glass"} ${groot ? "groot" : ""}`, "data-vak": id },
      h("div", { class: "head" },
        groot ? iconButton("back", "Terug", () => ga()) : null,
        h("h2", { class: "grow" }, groot ? v.titel : h("button", { type: "button", class: "vaktitel", title: "Groot tonen", onclick: () => ga(id) }, v.titel, icon("chevron")), h("span", { class: "soft small aantal" }, v.n || "")),
        v.knoppen()),
      h("div", { class: "inhoud" }, v.n ? v.inhoud() : h("p", { class: "soft leeg" }, v.leeg)));
    if (id === "bestanden" || id === "afbeeldingen") {
      el.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); el.classList.add("sleep"); } });
      el.addEventListener("dragleave", (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove("sleep"); });
      el.addEventListener("drop", (e) => { e.preventDefault(); el.classList.remove("sleep"); ctx.upload([...e.dataTransfer.files]); });
    }
    return el;
  }

  // ---------- indeling ----------
  const bewaarIndeling = (tegels) => attempt(async () => {
    const r = await api("PUT", "/api/indeling", { c, d, tegels });
    data.indeling = tegels; data.versie = r.versie;
  });
  const bord = () => {
    const vellen = data.notities.map((n) => ({ id: `n:${n.naam}`, el: notitieVel(n), w: 4, h: 7 }));
    const rest = [["gegevens", 4, 5], ["afbeeldingen", 4, 5], ["bestanden", 4, 5], ["links", 4, 4]].map(([id, w, hoog]) => ({ id, el: paneel(id, false), w, h: hoog }));
    return tegelbord([...vellen, ...rest], data.metaFout ? [] : data.indeling, bewaarIndeling);
  };

  // ---------- kop van het dossier ----------
  const kop = h("div", { class: "head dossierkop" },
    h("div", { class: "grow" }, h("div", { class: "small soft" }, c), h("h1", {}, d)),
    h("button", { type: "button", class: "btn primary", title: "Nieuwe notitie", onclick: nieuweNotitie }, "Nieuwe notitie"),
    meer([
      ["back", "Standaardindeling", () => attempt(async () => { await bewaarIndeling([]); opnieuw(); })],
      ["edit", "Naam of categorie wijzigen", () => ctx.wijzigDossier(c, d)],
      ["trash", "Dossier verwijderen", () => ctx.verwijderDossier(c, d)],
    ]));

  if (vak === "n" && naam) {
    const box = h("div", { class: "vak glass groot editor" });
    page.append(box);
    return notitiePagina(box, {
      c, d, terug: () => ga(), vervang: (n) => ctx.vervang("n", n),
      menuNotitie: (_, nu, vooraf) => meer([["trash", "Verwijderen", () => notitieWeg(nu(), vooraf, () => ga())]]),
    }, naam);
  }
  if (vak === "f" && naam) {
    const b = data.bestanden.find((x) => x.pad === naam);
    if (!b) throw new Error("Het bestand bestaat niet meer.");
    const box = h("div", { class: "vak glass groot editor" });
    page.append(box);
    return bestandPagina(box, {
      c, d, terug: () => ga(),
      menuBestand: () => meer(bestandMenuItems(b, (nieuw) => { if (nieuw) ga("f", nieuw); else ga(); })),
    }, b);
  }
  if (VAKKEN[vak]) page.append(kop, paneel(vak, true));
  else page.append(kop, bord());
  return null;
}
