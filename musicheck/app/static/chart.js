// The spectra: the large one of the open track, the small ones of the list.
// They have no colour of their own: app.css gives it from the look.
import { genuine, khz, short, signed } from "./fmt.js";

const SPAN = 90;        // decibels between the loudest sound and the ground line
const FEET = 24;        // height of the frequencies written under the ground line

// Loudness of the 0.2–8 kHz band: every spectrum is drawn relative to it.
function loudest(dbs, nyq) {
  let best = -Infinity;
  dbs.forEach((v, i) => {
    const k = ((i + 0.5) / dbs.length) * nyq;
    if (k > 0.2 && k < 8 && v > best) best = v;
  });
  return Number.isFinite(best) ? best : Math.max(...dbs);
}

// The line of the sound, from 0 to where it stops: [kHz, 0..1], 0 on the ground.
function heard(dbs, nyq, cut) {
  const ref = loudest(dbs, nyq);
  const level = (v) => Math.min(1.08, Math.max(0, 1 + (v - ref) / SPAN));
  const pts = dbs.map((v, i) => [((i + 0.5) / dbs.length) * nyq, level(v)]);
  const kept = cut ? pts.filter(([k]) => k < cut - 0.1) : pts;
  return { ref, pts: kept.length ? kept : pts.slice(0, 1), end: cut || nyq };
}

const path = (pts, x, y) => pts.map(([k, v], i) => `${i ? "L" : "M"}${x(k).toFixed(1)} ${y(v).toFixed(1)}`).join("");

// ---------------------------------------------------------------- the open track

export function drawTrack(svg, tip, detail) {
  const { track: t, spectrum: spec } = detail;
  const box = svg.getBoundingClientRect();
  const W = Math.max(200, Math.round(box.width)), H = Math.max(90, Math.round(box.height));
  const ground = H - FEET;
  const dbs = spec.db, nyq = spec.nyquist_hz / 1000;
  const cut = t.cutoff_khz, ref = spec.reference_khz;
  const { ref: ref0, pts, end } = heard(dbs, nyq, cut);
  const x = (k) => (k / nyq) * W;
  const y = (v) => ground - v * (ground - 14) / 1.08;
  const missing = Boolean(cut && ref && ref > cut && (t.verdict === "FAKE" || t.verdict === "SUSPECT"));
  const line = path([[0, pts[0][1]], ...pts, [end, pts.at(-1)[1]]], x, y);
  const parts = [`<path class="sound" d="${line}L${x(end)} ${ground}H0Z"/>`];

  if (missing) {
    const top = y(Math.max(pts.at(-1)[1], 0.3));
    parts.push(`<path class="missing" d="M${x(cut)} ${top}H${W}V${ground}H${x(cut)}Z"/>`);
  }
  parts.push(`<path class="line" d="${line}${cut ? `L${x(end) + 3} ${ground}` : ""}"/>`);
  if (ref) {
    parts.push(`<path class="least" d="M${x(ref)} 58V${ground}"/>`);
    const said = [missing ? `Nothing above ${khz(cut)}.` : "", `${genuine(t, spec.reference_label)} ${short(ref)}.`].filter(Boolean);
    said.forEach((s, i) => parts.push(`<text class="said-of-it" x="${W}" y="${20 + i * 20}" text-anchor="end">${s}</text>`));
  }
  parts.push(`<path class="ground" d="M0 ${ground}H${W}"/>`);

  // The frequencies: what a real file reaches, where this one stops, then round numbers where there is room.
  const step = [2, 4, 8, 16].find((s) => x(s) >= 120) || 16;
  const marks = [];
  const place = (k) => {
    const at = Math.min(x(k), W - 14);
    if (marks.every((m) => Math.abs(m.at - at) > 52)) marks.push({ at, k });
  };
  marks.push({ at: 0, k: 0 });
  if (ref) place(ref);
  if (cut) place(cut);
  for (let k = step; k <= nyq; k += step) place(k);
  for (const m of marks) parts.push(`<text x="${m.at.toFixed(1)}" y="${H - 4}"${m.k ? ' text-anchor="middle"' : ""}>${m.k ? short(m.k) : "0 kHz"}</text>`);
  parts.push('<path class="pointed" visibility="hidden"/><circle class="pointed-dot" r="3.5" visibility="hidden"/>');
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = parts.join("");
  svg.setAttribute("class", missing ? `missing-${t.verdict}` : "");
  svg.setAttribute("aria-label", `Average spectrum from 0 to ${khz(nyq)}, the sound ${cut ? `stops at ${khz(cut)}` : "reaches the top"}`);

  const hair = svg.querySelector(".pointed"), dot = svg.querySelector(".pointed-dot");
  svg.onmousemove = (ev) => {
    const r = svg.getBoundingClientRect();
    const k = Math.min(nyq, Math.max(0, ((ev.clientX - r.left) / r.width) * nyq));
    const db = dbs[Math.min(dbs.length - 1, Math.floor((k / nyq) * dbs.length))] - ref0;
    const yy = y(Math.min(1.08, Math.max(0, 1 + db / SPAN)));
    hair.setAttribute("d", `M${x(k).toFixed(1)} 14V${ground}`);
    dot.setAttribute("cx", x(k).toFixed(1));
    dot.setAttribute("cy", yy.toFixed(1));
    hair.setAttribute("visibility", "visible");
    dot.setAttribute("visibility", "visible");
    tip.textContent = `${k.toFixed(1)} kHz, ${signed(db)} dB`;
    tip.hidden = false;
    const left = ev.clientX + 14 + tip.offsetWidth > window.innerWidth - 8 ? ev.clientX - 14 - tip.offsetWidth : ev.clientX + 14;
    tip.style.left = `${left}px`;
    tip.style.top = `${r.top + yy - tip.offsetHeight - 8}px`;
  };
  svg.onmouseleave = () => {
    hair.setAttribute("visibility", "hidden");
    dot.setAttribute("visibility", "hidden");
    tip.hidden = true;
  };
}

// ---------------------------------------------------------------- the list

export const SMALL = { w: 116, h: 22 };
const EVEN = 24, TAIL = 0.18;    // a hi-res file is drawn evenly up to 24 kHz, then narrower

// The frequency at the right end of the small spectra, the same for every listed track.
export function reach(rows, spectra) {
  const top = Math.max(0, ...rows.map((t) => (spectra[t.id]?.nyquist_hz || 0) / 1000));
  return top > EVEN + 0.5 ? Math.ceil(top / 8) * 8 : top > 22.5 || !top ? EVEN : 22;
}

export function drawSmall(t, spectrum, max) {
  const dbs = spectrum?.db;
  if (!dbs?.length) return "";
  const nyq = spectrum.nyquist_hz / 1000, { w, h } = SMALL;
  const main = max > EVEN ? w * (1 - TAIL) : w;
  const x = (k) => Math.min(w, k <= EVEN ? (k / Math.min(max, EVEN)) * main : main + ((k - EVEN) / (max - EVEN)) * (w - main));
  const y = (v) => h - 1.5 - v * (h - 3) / 1.08;
  const pairs = [];
  for (let i = 0; i < dbs.length; i += 2) pairs.push(Math.max(dbs[i], dbs[i + 1] ?? -Infinity));
  const { pts, end } = heard(pairs, nyq, t.cutoff_khz);
  const cut = t.cutoff_khz;
  const line = path([...pts, [end, pts.at(-1)[1]]], x, y);
  const gone = cut ? `<path class="gone v-${t.verdict}" d="M${x(cut).toFixed(1)} ${h - 1.5}H${x(nyq).toFixed(1)}"/>` : "";
  return `<svg class="small" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path class="line" d="${line}${cut ? `V${h - 1.5}` : ""}"/>${gone}</svg>`;
}
