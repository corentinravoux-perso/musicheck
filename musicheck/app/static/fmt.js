// Words and numbers shared by the list and the open track.

export const SEVERITY = { OK: 0, SUSPECT: 1, FAKE: 2, ERROR: 3 };
export const NAV_ORDER = ["OK", "SUSPECT", "FAKE", "ERROR"];
export const VERDICT_WORD = { OK: "Real", SUSPECT: "Doubtful", FAKE: "Fake", ERROR: "Unreadable" };

// Quality classes, worst to best, as named by musicheck's "real" field.
export const CLASSES = ["<=64k", "~96k", "~128k", "~160k", "~192k", "~256k", "~320k", "full band"];

const MINUS = "−";

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export const blank = (v) => v === null || v === undefined || v === "";
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// 16 and not 16.0, but 16.8.
export const short = (v) => String(Number(Number(v).toFixed(1)));

export function khz(v) {
  return blank(v) ? "" : `${short(v)} kHz`;
}

export function db(v, digits = 1) {
  return blank(v) ? "" : `${signed(v, digits)} dB`;
}

export function signed(v, digits = 0) {
  const n = Number(v);
  const text = Math.abs(n).toFixed(digits);
  return `${n < 0 && Number(text) ? MINUS : ""}${text}`;
}

export function duration(s) {
  if (blank(s)) return "";
  const t = Math.round(Number(s));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  const ss = String(sec).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function rate(hz) {
  return blank(hz) ? "" : `${(Number(hz) / 1000).toLocaleString("en", { maximumFractionDigits: 2 })} kHz`;
}

export function mb(v) {
  return blank(v) ? "" : `${Number(v).toLocaleString("en", { maximumFractionDigits: 1 })} MB`;
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// The hour of the last check, with the day when it is not today.
export function moment(seconds) {
  const d = new Date(seconds * 1000);
  const hour = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === new Date().toDateString()) return `at ${hour}`;
  return `on ${d.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}, ${hour}`;
}

// Where the sound stops: the top of the format when nothing is cut.
export function top(t) {
  if (t.verdict === "ERROR") return null;
  return t.cutoff_khz ?? (t.sample_rate ? Math.floor(t.sample_rate / 200) / 10 : null);
}

export const titleOf = (t) => t.title || t.file.replace(/\.[^.]+$/, "");

export const realClass = (t) => CLASSES.indexOf(t.real);
export const judged = (t) => t.verdict !== "OK" || realClass(t) >= 0;

// The class of quality in words: "~128k" is "about 128 kb/s".
export function classWord(real) {
  if (blank(real) || real === "?") return "not judged";
  if (real === "full band") return real;
  return `${real[0] === "<" ? "at most" : "about"} ${parseInt(real.replace(/\D+/, ""), 10)} kb/s`;
}

const upsampledFrom = (t) => /upsampled from (\S+ kHz)/.exec(t.issues || "")?.[1];

// What the sound of the file really is.
export function found(t) {
  if (t.verdict === "ERROR") return "";
  const source = upsampledFrom(t);
  if (source) return source;
  if (t.real === "full band") {
    if (t.lossless && t.bits && t.eff_bits && t.eff_bits < t.bits) return `${t.eff_bits} bit`;
    if (t.lossless && t.verdict === "OK") return "lossless";
  }
  return classWord(t.real);
}

// What the file claims: short for the list, in full for the open track.
export function claimed(t) {
  if (blank(t.claimed) || t.claimed.startsWith("?")) return "";
  if (t.claimed.includes("?")) return t.format;
  return t.claimed.replace(/(\d)k\b/, "$1").replace(" 16/44.1", "");   // a CD needs no figures
}

export function claimedInFull(t) {
  const parts = [t.format];
  if (t.lossless) parts.push(t.bits && `${t.bits} bit`, rate(t.sample_rate));
  else parts.push(t.bitrate && `${t.bitrate} kb/s`, t.mode !== "CBR" && t.mode);
  return parts.filter(Boolean).join(", ");
}

export function verdict(t) {
  if (!judged(t)) return '<span class="look-muted">Not judged</span>';
  const sign = t.verdict === "ERROR" ? '<svg class="icon" aria-hidden="true"><use href="/static/icons.svg#alert"/></svg>' : "";
  return `<span class="v-${esc(t.verdict)}">${sign}${VERDICT_WORD[t.verdict] || esc(t.verdict)}</span>`;
}

// What a genuine file reaches, for the drawing.
export function genuine(t, label) {
  if (label === "lossless") return "A lossless file reaches at least";
  if (label === "hi-res") return "A hi-res file reaches at least";
  if (t.lowpass_khz) return "Its encoder was set to reach";
  return `A real ${t.format}${t.bitrate ? ` at ${t.bitrate} kb/s` : ""} reaches at least`;
}

// Why a track got its verdict: what the title says after its name, the rest beside it,
// and the finding that is told by them.
export function story(t, issues) {
  const main = (issues || []).find((i) => i.level === t.verdict && t.verdict !== "OK");
  const stops = `stops at ${khz(top(t))}`;
  const from = classWord(t.real);
  const sold = t.lossless ? (t.sample_rate >= 88200 ? "hi-res" : "lossless") : t.bitrate ? `${t.bitrate} kb/s` : t.format;
  if (!main) {
    if (!judged(t)) return { lead: "is not judged", rest: "too short or too quiet to read its spectrum" };
    const claim = `${t.lossless ? `lossless ${t.format}` : t.format}${!t.lossless && t.bitrate ? ` at ${t.bitrate} kb/s` : ""}`;
    if (blank(t.cutoff_khz)) return { lead: `reaches ${khz(top(t))}`, rest: "nothing is missing" };
    return { lead: `reaches ${khz(t.cutoff_khz)}`, rest: `as a real ${claim} does` };
  }
  switch (main.code) {
    case "UNREADABLE":
      return { main, lead: "cannot be read", rest: "" };
    case "UPSAMPLED":
      return { main, lead: stops, rest: `sold as ${khz(t.sample_rate / 1000)}, upsampled from ${upsampledFrom(t) || "less"}` };
    case "NO_ULTRASONIC":
      return { main, lead: "has nothing above 24 kHz", rest: `in a file of ${khz(t.sample_rate / 1000)}: probably upsampled` };
    case "LOSSY_SOURCE":
      return t.verdict === "FAKE"
        ? { main, lead: stops, rest: `sold as ${sold}, made from ${from}` }
        : { main, lead: stops, rest: "as files made from 256 to 320 kb/s do, but some masters are cut this way" };
    case "UPCONVERTED":
      return { main, lead: stops, rest: `sold as ${sold}, ${t.verdict === "FAKE" ? "" : "maybe "}encoded again from ${from}` };
    case "PADDED_BITS":
      return { main, lead: `uses only ${t.eff_bits} of its ${t.bits} bits`, rest: `made from ${t.eff_bits} bit sound` };
    case "DECODE_ERRORS":
      return { main, lead: "is damaged", rest: `${plural(t.decode_errors, "error")} while reading it` };
    case "TRUNCATED": {
      const [, plays, says] = /to (\d+) s .* says (\d+) s/.exec(main.message) || [];
      return { main, lead: "is cut short", rest: says ? `it plays ${duration(plays)}, it should last ${duration(says)}` : main.message };
    }
    default:
      return { main, lead: `is ${VERDICT_WORD[t.verdict].toLowerCase()}`, rest: main.message };
  }
}
