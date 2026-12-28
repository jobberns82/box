// Notitie met opmaak en checklists. De inhoud wordt opgeschoond: alleen eenvoudige opmaak blijft over.
import { h, icon, api, iconButton, toast, formDialog, vraagstring } from "./core.js";

const BLOK = { P: "p", H1: "h2", H2: "h2", H3: "h3", H4: "h3", UL: "ul", OL: "ol", LI: "li", PRE: "p", BLOCKQUOTE: "p" };
const INLINE = { B: "b", STRONG: "b", I: "i", EM: "i", U: "u", S: "s", STRIKE: "s" };
const WEG = new Set(["SCRIPT", "STYLE", "TEMPLATE", "IFRAME", "OBJECT", "NOSCRIPT", "TITLE", "META", "SVG"]);

export function schoon(html) {
  const bron = new DOMParser().parseFromString(String(html), "text/html").body;
  const loop = (van, naar) => {
    for (const k of van.childNodes) {
      if (k.nodeType === 3) { naar.append(k.textContent); continue; }
      if (k.nodeType !== 1 || WEG.has(k.tagName.toUpperCase())) continue;
      let el = null;
      const t = k.tagName;
      if (t === "BR") { naar.append(document.createElement("br")); continue; }
      if (BLOK[t]) { el = document.createElement(BLOK[t]); if (t === "UL" && k.classList.contains("taken")) el.className = "taken"; if (t === "LI" && k.hasAttribute("data-klaar")) el.setAttribute("data-klaar", ""); }
      else if (t === "DIV") el = k.querySelector("div,p,ul,ol,h1,h2,h3") ? null : document.createElement("p");
      else if (INLINE[t]) el = document.createElement(INLINE[t]);
      else if (t === "A" && /^(https?|mailto):/i.test(k.getAttribute("href") || "")) { el = document.createElement("a"); el.setAttribute("href", k.getAttribute("href")); el.setAttribute("target", "_blank"); el.setAttribute("rel", "noopener noreferrer"); }
      if (el) { naar.append(el); loop(k, el); } else loop(k, naar);
    }
  };
  const uit = document.createElement("div");
  loop(bron, uit);
  return uit.innerHTML;
}

export async function notitiePagina(box, ctx, naam) {
  const { c, d } = ctx;
  const data = await api("GET", `/api/notitie?${vraagstring({ c, d, n: naam })}`);
  let huidig = data.naam, basis = data.gewijzigd, gewijzigd = false, timer = null, keten = Promise.resolve(), geblokkeerd = false;

  const titel = h("input", { class: "titel", value: huidig, "aria-label": "Titel", maxlength: "150" });
  const vel = h("div", { class: "vel", contenteditable: "true", role: "textbox", "aria-multiline": "true", "aria-label": "Notitie" });
  vel.innerHTML = schoon(data.html) || "<p><br></p>";
  const staat = h("span", { class: "small soft" });

  const bewaar = () => {
    clearTimeout(timer);
    keten = keten.then(async () => {
      const nieuweNaam = titel.value.trim() || huidig;
      if (geblokkeerd || (!gewijzigd && nieuweNaam === huidig)) return;
      gewijzigd = false;
      staat.textContent = "Opslaan…";
      try {
        const r = await api("PUT", "/api/notitie", { c, d, n: huidig, basis, naam: nieuweNaam, html: schoon(vel.innerHTML) });
        basis = r.gewijzigd;
        if (r.naam !== huidig) { huidig = r.naam; ctx.vervang(huidig); }
        if (document.activeElement !== titel) titel.value = huidig;
        staat.textContent = "Opgeslagen";
      } catch (e) {
        gewijzigd = true;
        staat.textContent = "Niet opgeslagen";
        if (e.status === 409 && /gewijzigd/.test(e.message)) geblokkeerd = true;
        if (e.status === 409 && /naam/.test(e.message)) titel.value = huidig;
        toast(e.message, "error");
      }
    });
    return keten;
  };
  const straks = () => { gewijzigd = true; staat.textContent = ""; clearTimeout(timer); timer = setTimeout(bewaar, 900); };
  vel.addEventListener("input", straks);
  titel.addEventListener("change", bewaar);
  titel.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); vel.focus(); } });

  // opmaak
  const doe = (opdracht, waarde) => { vel.focus(); document.execCommand(opdracht, false, waarde); straks(); };
  const element = () => { let n = getSelection().anchorNode; if (!n || !vel.contains(n)) return null; return n.nodeType === 1 ? n : n.parentElement; };
  const lijst = () => element()?.closest("ul,ol");
  const checklist = () => {
    vel.focus();
    let l = lijst();
    if (l?.classList.contains("taken")) { doe("insertUnorderedList"); return; }
    if (!l || l.tagName === "OL") { document.execCommand("insertUnorderedList"); l = lijst(); }
    if (l) { l.classList.add("taken"); straks(); }
  };
  const gewoneLijst = (soort) => {
    vel.focus();
    const l = lijst();
    if (l?.classList.contains("taken")) { l.classList.remove("taken"); l.querySelectorAll("li").forEach((li) => li.removeAttribute("data-klaar")); if (soort === "insertUnorderedList") return straks(); }
    doe(soort);
  };
  const linkToevoegen = () => {
    const sel = getSelection();
    const bereik = sel.rangeCount && vel.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    formDialog("Link invoegen", [{ name: "url", label: "Adres", placeholder: "https://", cap: false }], "Invoegen", async ({ url }) => {
      const adres = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url.trim() : `https://${url.trim()}`;
      if (!/^(https?|mailto):/i.test(adres)) throw new Error("Alleen web- en mailadressen.");
      setTimeout(() => {
        vel.focus();
        if (bereik) { sel.removeAllRanges(); sel.addRange(bereik); }
        if (!bereik || bereik.collapsed) document.execCommand("insertHTML", false, schoon(`<a href="${adres.replace(/"/g, "%22")}">${adres.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</a>`));
        else document.execCommand("createLink", false, adres);
        straks();
      });
    });
  };
  const knop = (inhoud, label, actie) => h("button", { type: "button", class: "tb", title: label, "aria-label": label, onmousedown: (e) => e.preventDefault(), onclick: actie }, inhoud);
  const balk = h("div", { class: "werkbalk", role: "toolbar", "aria-label": "Opmaak" },
    knop("Titel", "Titel", () => doe("formatBlock", "h2")), knop("Kop", "Tussenkop", () => doe("formatBlock", "h3")), knop("Tekst", "Gewone tekst", () => doe("formatBlock", "p")),
    h("span", { class: "scheiding" }),
    knop(h("b", {}, "B"), "Vet", () => doe("bold")), knop(h("i", {}, "I"), "Cursief", () => doe("italic")), knop(h("u", {}, "U"), "Onderstrepen", () => doe("underline")),
    h("span", { class: "scheiding" }),
    knop(icon("tasks"), "Checklist", checklist), knop(icon("list"), "Opsomming", () => gewoneLijst("insertUnorderedList")), knop(icon("number"), "Genummerde lijst", () => gewoneLijst("insertOrderedList")),
    knop(icon("link"), "Link", linkToevoegen));

  // afvinken: klik of tik op het vakje vóór de regel
  vel.addEventListener("pointerdown", (e) => {
    const li = e.target.closest?.("ul.taken > li");
    if (!li || e.clientX - li.getBoundingClientRect().left > 26) return;
    e.preventDefault();
    li.toggleAttribute("data-klaar");
    straks();
  });
  vel.addEventListener("click", (e) => {
    const a = e.target.closest("a[href]");
    if (a) { e.preventDefault(); window.open(a.href, "_blank", "noopener"); }
  });
  // een nieuwe regel in een checklist begint onafgevinkt
  vel.addEventListener("keyup", (e) => {
    if (e.key !== "Enter") return;
    const li = element()?.closest("ul.taken > li");
    if (li && !li.textContent) li.removeAttribute("data-klaar");
  });
  vel.addEventListener("paste", (e) => {
    e.preventDefault();
    const tekst = e.clipboardData.getData("text/plain");
    if (tekst) document.execCommand("insertText", false, tekst);
  });
  vel.addEventListener("drop", (e) => e.preventDefault());

  box.append(
    h("div", { class: "head" }, iconButton("back", "Terug", ctx.terug), titel, staat,
      ctx.menuNotitie(huidig, () => huidig, async () => { geblokkeerd = true; clearTimeout(timer); await keten; })),
    balk, vel);
  document.execCommand("defaultParagraphSeparator", false, "p");
  if (!vel.textContent && huidig.startsWith("Nieuwe notitie")) { titel.focus(); titel.select(); }

  return { verlaat: bewaar, onbewaard: () => gewijzigd };
}
