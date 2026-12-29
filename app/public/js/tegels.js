// Tegels zoals in Homarr: aan de titel verslepen, aan de hoek groter of kleiner trekken. Op een smal scherm staat alles onder elkaar.
import { h } from "./core.js";

const RIJ = 40, TUSSEN = 14, KOLOMMEN = 12;
const smal = () => matchMedia("(max-width: 800px)").matches;
const zet = (el, w, hoog) => { el.dataset.w = w; el.dataset.h = hoog; el.style.gridColumn = `span ${w}`; el.style.gridRow = `span ${hoog}`; };

// tegels: [{ id, el, w, h }]; indeling: wat eerder is bewaard; bewaar(lijst) na elke wijziging
export function tegelbord(tegels, indeling, bewaar) {
  const bord = h("div", { class: "bord" });
  const plek = new Map(indeling.map((t, i) => [t.id, { ...t, i }]));
  // nieuwe notities komen vooraan, nieuwe andere tegels achteraan
  const rang = (t) => plek.get(t.id)?.i ?? (t.id.startsWith("n:") ? -1 : 10000);
  const alle = () => [...bord.children].map((el) => ({ id: el.dataset.id, w: +el.dataset.w, h: +el.dataset.h }));
  for (const t of [...tegels].sort((a, b) => rang(a) - rang(b))) {
    const el = t.el, p = plek.get(t.id);
    el.dataset.id = t.id;
    el.classList.add("tegel");
    zet(el, p?.w || t.w, p?.h || t.h);
    const hoek = h("span", { class: "hoek", title: "Sleep om de grootte te wijzigen" });
    el.append(hoek);
    hoek.addEventListener("pointerdown", (e) => trek(e, el));
    el.querySelector("header, .head").addEventListener("pointerdown", (e) => versleep(e, el));
    bord.append(el);
  }

  // luistert tot de knop of vinger loslaat
  function volg(beweeg, klaar) {
    const stop = () => { removeEventListener("pointermove", beweeg); removeEventListener("pointerup", stop); removeEventListener("pointercancel", stop); klaar(); };
    addEventListener("pointermove", beweeg); addEventListener("pointerup", stop); addEventListener("pointercancel", stop);
  }
  // na slepen mag de klik die volgt niets openen
  const slikKlik = () => { const s = (e) => { e.stopPropagation(); e.preventDefault(); }; addEventListener("click", s, { capture: true, once: true }); setTimeout(() => removeEventListener("click", s, true), 50); };

  function trek(e, el) {
    if (e.button || smal()) return;
    e.preventDefault(); e.stopPropagation();
    const start = el.getBoundingClientRect(), x = e.clientX, y = e.clientY;
    const kolom = (bord.clientWidth - TUSSEN * (KOLOMMEN - 1)) / KOLOMMEN;
    let anders = false;
    el.classList.add("trekt");
    volg((m) => {
      const w = Math.min(KOLOMMEN, Math.max(2, Math.round((start.width + m.clientX - x + TUSSEN) / (kolom + TUSSEN))));
      const hoog = Math.min(24, Math.max(3, Math.round((start.height + m.clientY - y + TUSSEN) / (RIJ + TUSSEN))));
      if (w !== +el.dataset.w || hoog !== +el.dataset.h) { zet(el, w, hoog); anders = true; }
    }, () => { el.classList.remove("trekt"); slikKlik(); if (anders) bewaar(alle()); });
  }

  function versleep(e, el) {
    if (e.button || smal() || e.pointerType === "touch" || e.target.closest(".icon, .meerknop, input")) return;
    e.preventDefault();   // anders begint de browser zelf tekst te slepen en breekt het verslepen af
    const x = e.clientX, y = e.clientY;
    let sleept = false, anders = false, laatste = null;
    volg((m) => {
      if (!sleept && Math.hypot(m.clientX - x, m.clientY - y) < 6) return;
      sleept = true; el.classList.add("sleept"); getSelection().removeAllRanges();
      const doel = document.elementFromPoint(m.clientX, m.clientY)?.closest(".tegel");
      if (!doel || doel.parentElement !== bord || doel === el) { laatste = null; return; }
      if (doel === laatste) return;
      laatste = doel;
      const lijst = [...bord.children];
      if (lijst.indexOf(el) < lijst.indexOf(doel)) doel.after(el); else doel.before(el);
      anders = true;
    }, () => { el.classList.remove("sleept"); if (sleept) slikKlik(); if (anders) bewaar(alle()); });
  }
  return bord;
}
