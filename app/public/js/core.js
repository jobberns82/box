// Kleine hulpmiddelen: elementen, API, iconen, vensters en menu's.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "class") el.className = value;
    else if (["value", "checked", "disabled", "readOnly"].includes(key)) el[key] = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

const PATHS = {
  back: "M19 12H5M12 19l-7-7 7-7", plus: "M12 5v14M5 12h14", dots: "M5 12h.01M12 12h.01M19 12h.01", x: "M6 6l12 12M18 6L6 18",
  copy: "M9 9h12v12H9zM5 15H3V3h12v2", check: "M4 12l5 5L20 6", edit: "M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 15H6L5 6", download: "M12 3v12M7 10l5 5 5-5M4 21h16", upload: "M12 21V9M7 14l5-5 5 5M4 3h16",
  camera: "M3 8h4l2-3h6l2 3h4v12H3zM12 17a3.5 3.5 0 100-7 3.5 3.5 0 000 7z", file: "M6 2h8l5 5v15H6zM14 2v5h5",
  folder: "M3 6a2 2 0 012-2h4l2 3h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z", note: "M5 3h14v18H5zM8 8h8M8 12h8M8 16h5",
  link: "M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1", key: "M15 9h.01M10 14l-7 7v-4l6-6a6 6 0 111 3z",
  search: "M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3", chevron: "M9 6l6 6-6 6", menu: "M4 7h16M4 12h16M4 17h16",
  gear: "M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2 1-2 4-2-1-2 1v3H9v-3l-2-1-2 1-2-4 2-1v-2L3 9l2-4 2 1 2-1V2h6v3l2 1 2-1 2 4-2 1z",
  logout: "M9 21H5V3h4M16 17l5-5-5-5M21 12H9", sun: "M12 17a5 5 0 100-10 5 5 0 000 10zM12 1v2M12 21v2M4 4l2 2M18 18l2 2M1 12h2M21 12h2M4 20l2-2M18 6l2-2",
  moon: "M21 13A9 9 0 1111 3a7 7 0 0010 10z", list: "M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01",
  number: "M10 6h11M10 12h11M10 18h11M4 4h1v5M4 14h2l-2 4h2", tasks: "M4 5h6v6H4zM5.5 17l2 2 3.500-4M14 8h7M14 17h7", restore: "M3 12a9 9 0 109-9 9 9 0 00-6.7 3M3 3v5h5",
};
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": name === "dots" ? 3 : 1.7, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}
export const iconButton = (name, label, onclick, extra = {}) =>
  h("button", { type: "button", class: "icon", title: label, "aria-label": label, onclick, ...extra }, icon(name));

export class ApiError extends Error {
  constructor(message, data, status) { super(message); this.data = data; this.status = status; }
}
let uitgelogd = () => {};
export const opUitgelogd = (f) => { uitgelogd = f; };
export async function api(method, path, body) {
  let response;
  try {
    response = await fetch(path, { method, headers: { "X-Requested-With": "box", ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) { throw new ApiError("Geen verbinding met de server", {}, 0); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && !/^\/api\/(login|status)/.test(path)) uitgelogd();
  if (!response.ok) throw new ApiError(data.error || "Er ging iets mis", data, response.status);
  return data;
}
export const vraagstring = (o) => new URLSearchParams(o).toString();

export function toast(message, kind = "") {
  const el = h("div", { class: `toast ${kind}` }, message);
  const box = document.getElementById("toasts");
  box.append(el);
  if (box.showPopover) { box.hidePopover(); box.showPopover(); }
  setTimeout(() => el.remove(), kind ? 7000 : 2500);
}
export async function attempt(work, done) {
  try { const result = await work(); if (done) toast(done); return result ?? true; }
  catch (error) { toast(error.message, "error"); return false; }
}

export function dialog(title, content) {
  const close = () => { el.close(); el.remove(); };
  const el = h("dialog", { onclose: () => el.remove() },
    h("div", { class: "head" }, h("h1", { class: "grow" }, title), iconButton("x", "Sluiten", () => close())), content);
  document.body.append(el);
  el.showModal();
  return { el, close };
}
// velden: {name, label, value, type, options, multiline}
export function formDialog(title, fields, label, submit, extra = null) {
  const inputs = {};
  const rows = fields.map((f) => {
    let el;
    if (f.options) el = h("select", { name: f.name }, f.options.map((o) => h("option", { value: o, selected: o === f.value }, o)));
    else if (f.multiline) el = h("textarea", { name: f.name, rows: 3, spellcheck: "false", autocapitalize: "off" }, f.value || "");
    else el = h("input", { type: f.type || "text", name: f.name, value: f.value || "", placeholder: f.placeholder, autocomplete: f.autocomplete || "off", autocapitalize: f.cap === false ? "off" : undefined, inputmode: f.inputmode });
    inputs[f.name] = el;
    return h("label", { class: "field" }, f.label, el);
  });
  const fout = h("div", { class: "small error", role: "alert" });
  let bezig = false;
  const send = async (event) => {
    event.preventDefault();
    if (bezig) return;
    bezig = true; fout.textContent = "";
    try { await submit(Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]))); box.close(); }
    catch (e) { fout.textContent = e.message; }
    finally { bezig = false; }
  };
  const box = dialog(title, h("form", { onsubmit: send }, extra, rows, fout,
    h("div", { class: "actions" }, h("button", { class: "btn", type: "button", onclick: () => box.close() }, "Annuleren"), h("button", { class: "btn primary", type: "submit" }, label))));
  const eerste = Object.values(inputs)[0];
  if (eerste) { eerste.focus(); eerste.select?.(); }
  return box;
}
export function confirmDialog(title, text, label, work) {
  return formDialog(title, [], label, work, h("div", {}, text));
}

export function menu(anchor, items, punt) {
  document.querySelector(".menu")?.remove();
  const el = h("div", { class: "menu" }, items.filter(Boolean).map(([name, label, run]) =>
    h("button", { type: "button", onclick: () => { el.remove(); run(); } }, icon(name), label)));
  document.body.append(el);
  const rect = punt ? { bottom: punt.y, right: punt.x + el.offsetWidth } : anchor.getBoundingClientRect();
  el.style.top = `${Math.max(8, Math.min(rect.bottom + 4, innerHeight - el.offsetHeight - 8))}px`;
  el.style.left = `${Math.max(8, Math.min(rect.right - el.offsetWidth, innerWidth - el.offsetWidth - 8))}px`;
  setTimeout(() => addEventListener("pointerdown", function away(e) {
    if (!el.contains(e.target)) { el.remove(); removeEventListener("pointerdown", away); }
  }));
}
export const meer = (items) => iconButton("dots", "Meer", (e) => { e.stopPropagation(); menu(e.currentTarget, items); });

// Kopiëren werkt ook op een gewoon http-adres in het eigen netwerk.
export async function kopieer(tekst) {
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(tekst);
    else {
      const t = h("textarea", { readOnly: true, style: "position:fixed;top:0;left:0;opacity:0" });
      t.value = tekst;
      (document.querySelector("dialog[open]") || document.body).append(t);
      t.focus(); t.select(); t.setSelectionRange(0, tekst.length);
      const ok = document.execCommand("copy");
      t.remove();
      if (!ok) throw new Error();
    }
    toast("Gekopieerd");
  } catch (e) { toast("Kopiëren lukt niet in deze browser", "error"); }
}

export const bytes = (n) => {
  const units = ["B", "kB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
  return `${n.toLocaleString("nl-NL", { maximumFractionDigits: n < 10 && i ? 1 : 0 })} ${units[i]}`;
};
export const datum = (t) => new Date(t).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });

export function themeSwitch() {
  const box = h("div", { class: "segment", role: "group", "aria-label": "Thema" });
  const draw = () => box.replaceChildren(...[["auto", "Auto", "Volg het systeem"], ["licht", null, "Licht"], ["donker", null, "Donker"]].map(([value, text, label]) =>
    h("button", { type: "button", title: label, "aria-label": label, class: document.documentElement.dataset.keuze === value ? "active" : "", onclick: () => { window.setTheme(value); draw(); } },
      text || icon(value === "licht" ? "sun" : "moon"))));
  draw();
  return box;
}
