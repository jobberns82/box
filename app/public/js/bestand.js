// Eén bestand bekijken of als tekst bewerken.
import { h, api, iconButton, toast, attempt, bytes, datum, kopieer, vraagstring } from "./core.js";

export const bron = (c, d, pad, extra = {}) => `/api/bestand?${vraagstring({ c, d, p: pad, ...extra })}`;
export function download(c, d, pad) {
  const a = h("a", { href: bron(c, d, pad, { download: 1 }), download: pad.split("/").pop() });
  document.body.append(a); a.click(); a.remove();
}

export async function bestandPagina(box, ctx, b) {
  const { c, d } = ctx;
  const kop = h("div", { class: "head" }, iconButton("back", "Terug", ctx.terug), h("h2", { class: "grow cut", title: b.pad }, b.pad));
  const knoppen = [iconButton("download", "Downloaden", () => download(c, d, b.pad)), ctx.menuBestand(b)];
  const inhoud = h("div", { class: "kijk" });
  let editor = null;

  if (b.soort === "tekst" || b.soort === "overig") {
    try { editor = await tekstEditor(ctx, b); } catch (e) {
      if (e.status !== 415 && e.status !== 413) throw e;
      inhoud.append(h("p", { class: "soft" }, b.soort === "tekst" ? e.message : "Dit soort bestand kan Box niet tonen. Downloaden kan wel."));
    }
  }
  if (b.soort === "afbeelding") inhoud.append(h("a", { href: bron(c, d, b.pad), target: "_blank", rel: "noopener" }, h("img", { src: bron(c, d, b.pad), alt: b.pad })));
  if (b.soort === "pdf") {
    inhoud.append(h("iframe", { src: bron(c, d, b.pad), title: b.pad }));
    knoppen.unshift(h("a", { class: "btn", href: bron(c, d, b.pad), target: "_blank", rel: "noopener" }, "Openen"));
  }
  if (b.soort === "video") inhoud.append(h("video", { src: bron(c, d, b.pad), controls: true, playsinline: true }));
  if (b.soort === "audio") inhoud.append(h("audio", { src: bron(c, d, b.pad), controls: true }));

  if (editor) { kop.append(editor.staat, editor.opslaan, iconButton("copy", "Alles kopiëren", () => kopieer(editor.veld.value)), ...knoppen); box.append(kop, editor.veld); return editor; }
  kop.append(...knoppen);
  box.append(kop, inhoud, h("div", { class: "small soft" }, `${bytes(b.grootte)} · ${datum(b.gewijzigd)}`));
  return null;
}

async function tekstEditor(ctx, b) {
  const { c, d } = ctx;
  const data = await api("GET", `/api/tekst?${vraagstring({ c, d, p: b.pad })}`);
  // het tekstveld kent alleen \n; bij opslaan komen de oorspronkelijke regeleindes terug
  const windows = data.tekst.includes("\r\n");
  let basis = data.gewijzigd;
  const veld = h("textarea", { class: "code", spellcheck: "false", autocapitalize: "off", autocomplete: "off", autocorrect: "off", wrap: "off", "aria-label": b.pad });
  veld.value = data.tekst;
  let bewaard = veld.value;
  const staat = h("span", { class: "small soft" });
  const opslaan = h("button", { type: "button", class: "btn primary", disabled: true }, "Opslaan");
  const onbewaard = () => veld.value !== bewaard;
  const bewaar = () => attempt(async () => {
    if (!onbewaard()) return;
    const tekst = veld.value;
    let uit = windows ? tekst.replace(/\n/g, "\r\n") : tekst;
    if (b.pad.toLowerCase().endsWith(".json")) { try { JSON.parse(tekst.replace(/^\uFEFF/, "")); } catch (e) { toast("Let op: dit is geen geldige JSON. Wel opgeslagen.", "error"); } }
    const r = await api("PUT", "/api/tekst", { c, d, p: b.pad, tekst: uit, basis });
    basis = r.gewijzigd; bewaard = tekst;
    opslaan.disabled = !onbewaard();
    staat.textContent = "Opgeslagen";
  });
  opslaan.addEventListener("click", bewaar);
  veld.addEventListener("input", () => { opslaan.disabled = !onbewaard(); staat.textContent = ""; });
  veld.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); bewaar(); }
    if (e.key === "Tab" && !e.shiftKey && !e.altKey) { e.preventDefault(); document.execCommand("insertText", false, "  "); }
  });
  return { veld, staat, opslaan, onbewaard, vraag: true };
}
