// musicheck desktop app: list, filters, open track, player, move and copy.
import { api, ApiError, DESKTOP } from "./api.js";
import { drawSmall, drawTrack, reach, SMALL } from "./chart.js";
import * as F from "./fmt.js";

const $ = (id) => document.getElementById(id);
const ICON = (name, label = "") => `<svg class="icon" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}><use href="/static/icons.svg#${name}"/></svg>`;

const COLS = [
  { key: "check", width: 30 },
  { key: "catno", label: "No.", width: 52, sortKey: "path", cls: "when-wide", hint: "The order of the files in the folder" },
  { key: "title", label: "Title" },
  { key: "artist", label: "Artist", width: 122, cls: "col-artist" },
  { key: "album", label: "Album", width: 150, cls: "when-very-wide" },
  { key: "verdict", label: "Verdict", width: 114 },
  { key: "claimed", label: "Claimed", width: 102 },
  { key: "real", label: "Found", width: 96, cls: "col-found", hint: "The quality that the sound really has" },
  { key: "sound", label: "Sound", width: SMALL.w + 16, cls: "col-sound" },
  { key: "cutoff_khz", label: "Stops at, kHz", width: 98, num: true, cls: "col-cutoff" },
  { key: "dr", label: "DR", width: 38, num: true, cls: "col-dr", hint: "Dynamic range" },
  { key: "duration", label: "Time", width: 54, num: true },
];

const S = {
  state: null,
  gen: -1,
  tracks: [],
  byId: new Map(),
  cat: new Map(),
  rows: [],
  spectra: {},
  small: new Map(),
  reach: 22,
  sort: loadJSON("musicheck.sort", [["verdict", true], ["path", false]]),
  filter: { verdict: "ALL", format: "", real: "", q: "" },
  selected: null,
  checked: new Set(),
  detail: null,
  details: new Map(),
  playing: null,
  organizeIds: [],
  more: false,
};

function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

// ---------------------------------------------------------------- messages

let messageTimer;
function say(message, error = false) {
  const el = $("message");
  el.innerHTML = `${error ? ICON("alert") : ""}<span>${F.esc(message)}</span>`;
  el.hidden = false;
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => { el.hidden = true; }, error ? 6000 : 2400);
}

function fail(err) {
  say(err instanceof ApiError ? err.message : `Something went wrong: ${err.message || err}`, true);
}

// ---------------------------------------------------------------- loading

async function poll() {
  let st;
  try {
    st = await api.state();
  } catch (err) {
    fail(err);
    setTimeout(poll, 3000);
    return;
  }
  S.state = st;
  renderFolders();
  renderScan();
  if (st.generation !== S.gen && !st.scan.running) await loadTracks();
  else if (!S.tracks.length) renderPage();
  if (st.scan.running) setTimeout(poll, 400);
}

async function loadTracks() {
  const [data, spec] = await Promise.all([api.tracks(), api.spectra()]);
  S.gen = data.generation;
  S.tracks = data.tracks;
  S.byId = new Map(S.tracks.map((t) => [t.id, t]));
  const byPath = [...S.tracks].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  S.cat = new Map(byPath.map((t, i) => [t.id, i + 1]));
  S.spectra = spec.spectra;
  S.small.clear();
  S.details.clear();
  for (const id of [...S.checked]) if (!S.byId.has(id)) S.checked.delete(id);
  renderFolders();
  renderFilters();
  applyView();
  if (!S.byId.has(S.selected)) select(S.rows[0]?.id ?? null, { scroll: true });
  else select(S.selected, { force: true });
}

// ---------------------------------------------------------------- the menu

const home = (path) => (S.state?.home && path.startsWith(`${S.state.home}/`) ? `~${path.slice(S.state.home.length)}` : path);
const base = (path) => path.split("/").filter(Boolean).pop() || path;

function renderFolders() {
  const st = S.state;
  const shown = st.roots.slice(0, 6), rest = st.roots.slice(6);
  const inside = (root) => S.tracks.filter((t) => t.abspath === root || t.abspath.startsWith(`${root.replace(/\/$/, "")}/`)).length;
  $("folders").innerHTML = shown.map((root) => `
    <button type="button" class="look-menu" title="${F.esc(home(root))}\nOpen another folder (Ctrl+O)"><span>${F.esc(base(root))}</span>${S.tracks.length ? `<small>${inside(root)}</small>` : ""}</button>`).join("") +
    (rest.length ? `<div class="look-note" title="${F.esc(rest.map(home).join("\n"))}">and ${rest.length} more</div>` : "");
  document.title = st.roots.length ? `musicheck · ${st.roots.map(home).join(", ")}` : "musicheck";
}

function renderScan() {
  const { roots, scan: sc } = S.state;
  $("checking").hidden = !roots.length;
  $("rescan").hidden = sc.running;
  $("scan-gauge").hidden = $("scan-file").hidden = !sc.running;
  if (sc.running) {
    $("scan-label").textContent = sc.total ? `Checking ${sc.done} of ${sc.total}` : "Looking for music";
    $("scan-gauge").firstElementChild.style.width = `${sc.total ? (100 * sc.done) / sc.total : 0}%`;
    $("scan-file").textContent = sc.current || "";
  } else {
    $("scan-label").textContent = sc.error ? "Not checked" : sc.finished_at ? `Checked ${F.moment(sc.finished_at)}` : "";
  }
  const failed = Boolean(sc.error) && !sc.running;
  $("scan-trouble").hidden = !failed;
  $("scan-trouble").innerHTML = failed ? `<li>${ICON("alert")}<div>The folder could not be checked.<small>${F.esc(sc.error)}</small></div>
    <button type="button" class="look-button" data-act="rescan">Check again</button></li>` : "";
}

// ---------------------------------------------------------------- filters

function countBy(list, key) {
  const out = {};
  for (const t of list) out[t[key]] = (out[t[key]] || 0) + 1;
  return out;
}

function renderFilters() {
  const counts = countBy(S.tracks, "verdict");
  const items = [["ALL", "All", S.tracks.length], ...F.NAV_ORDER.map((v) => [v, F.VERDICT_WORD[v], counts[v] || 0])];
  const focused = document.activeElement?.dataset?.v;
  $("verdict-nav").innerHTML = items.map(([v, word, n]) => {
    const on = S.filter.verdict === v;
    return `<button type="button" class="look-menu${on ? " on" : ""}" data-v="${v}"${on ? ' aria-current="true"' : ""}${n === 0 && !on ? " disabled" : ""}>${word}<small>${n}</small></button>`;
  }).join("");
  if (focused) $("verdict-nav").querySelector(`[data-v="${focused}"]`)?.focus();

  const fmts = countBy(S.tracks, "format");
  const fsel = $("format-filter");
  fsel.innerHTML = `<option value="">Every format</option>` + Object.entries(fmts)
    .sort((a, b) => b[1] - a[1])
    .map(([f, n]) => `<option value="${F.esc(f)}">${F.esc(f || "unknown")} (${n})</option>`).join("");
  if (!(S.filter.format in fmts)) S.filter.format = "";
  fsel.value = S.filter.format;

  const reals = countBy(S.tracks, "real");
  const rsel = $("real-filter");
  const order = [...F.CLASSES].reverse().filter((c) => reals[c]);
  if (reals["?"]) order.push("?");
  rsel.innerHTML = `<option value="">Every quality</option>` + order
    .map((c) => `<option value="${F.esc(c)}">${c === "full band" ? "Lossless or full band" : F.cap(F.classWord(c))} (${reals[c]})</option>`).join("");
  if (!(S.filter.real in reals)) S.filter.real = "";
  rsel.value = S.filter.real;
}

function matches(t) {
  const f = S.filter;
  if (f.verdict !== "ALL" && t.verdict !== f.verdict) return false;
  if (f.format && t.format !== f.format) return false;
  if (f.real && t.real !== f.real) return false;
  if (f.q) {
    const hay = `${t.title} ${t.artist} ${t.album} ${t.path} ${t.genre}`.toLowerCase();
    return f.q.split(/\s+/).every((w) => hay.includes(w));
  }
  return true;
}

function sortValue(t, key) {
  switch (key) {
    case "verdict": return F.SEVERITY[t.verdict] ?? -1;
    case "title": return F.titleOf(t).toLowerCase();
    case "real": return F.realClass(t) < 0 ? null : F.realClass(t);
    case "claimed": return t.claimed ? t.claimed.toLowerCase() : null;
    case "cutoff_khz": return F.top(t);
    case "path": return t.path.toLowerCase();
    default: {
      const v = t[key];
      if (F.blank(v)) return null;
      return typeof v === "string" ? v.toLowerCase() : v;
    }
  }
}

function sortRows(rows) {
  const keys = S.sort;
  return rows.sort((a, b) => {
    for (const [key, desc] of keys) {
      const va = sortValue(a, key), vb = sortValue(b, key);
      if (va === vb) continue;
      if (va === null) return 1;
      if (vb === null) return -1;
      const c = va < vb ? -1 : 1;
      return desc ? -c : c;
    }
    return 0;
  });
}

function applyView() {
  S.rows = sortRows(S.tracks.filter(matches));
  const max = reach(S.rows, S.spectra);
  if (max !== S.reach) { S.reach = max; S.small.clear(); }
  renderList();
  if (!S.rows.some((t) => t.id === S.selected)) select(S.rows[0]?.id ?? null, { scroll: true });
  $("shown-count").textContent = S.rows.length === S.tracks.length ? "" : `${S.rows.length} of ${S.tracks.length}`;
  renderTicked();
}

// ---------------------------------------------------------------- list

function renderHead() {
  const [first, desc] = S.sort[0] || [];
  $("thead-row").innerHTML = COLS.map((c) => {
    const style = c.width ? ` style="width:${c.width}px"` : "";
    const cls = [c.cls, c.num ? "number" : ""].filter(Boolean).join(" ");
    if (c.key === "check") {
      return `<th scope="col"${style}><input class="look-check" type="checkbox" id="check-all" aria-label="Tick every listed track"></th>`;
    }
    if (c.key === "sound") {
      const hint = S.reach > 24 ? ` title="Even up to 24 kHz, then narrower up to ${S.reach}"` : "";
      return `<th scope="col" class="${cls}"${style}${hint}>Sound, 0 to ${S.reach} kHz</th>`;
    }
    const key = c.sortKey || c.key;
    const on = first === key;
    const aria = on ? ` aria-sort="${desc ? "descending" : "ascending"}"` : "";
    const hint = c.hint ? ` title="${c.hint}"` : "";
    return `<th scope="col" class="${cls}"${style}${aria}><button type="button" data-sort="${key}"${hint}>${c.label}${on ? ICON(desc ? "down" : "up") : ""}</button></th>`;
  }).join("");
  syncCheckAll();
}

const none = '<span class="look-muted">–</span>';

function small(t) {
  if (!S.small.has(t.id)) S.small.set(t.id, drawSmall(t, S.spectra[t.id], S.reach));
  return S.small.get(t.id);
}

function cell(t, c) {
  switch (c.key) {
    case "check": return `<td><input class="look-check" type="checkbox" data-check="${t.id}" ${S.checked.has(t.id) ? "checked" : ""} aria-label="Tick ${F.esc(F.titleOf(t))}"></td>`;
    case "catno": return `<td class="look-muted ${c.cls}">${S.cat.get(t.id)}</td>`;
    case "title": {
      const mark = S.playing === t.id ? ICON("playing", "playing") : "";
      const by = t.artist ? `<span class="by look-muted">${F.esc(t.artist)}</span>` : "";
      return `<td class="title" title="${F.esc(t.path)}">${F.esc(F.titleOf(t))}${mark}${by}</td>`;
    }
    case "artist": case "album": return `<td class="look-muted ${c.cls}" title="${F.esc(t[c.key])}">${F.esc(t[c.key])}</td>`;
    case "verdict": return `<td>${F.verdict(t)}</td>`;
    case "claimed": return `<td title="${F.esc(F.claimedInFull(t))}">${F.esc(F.claimed(t)) || none}</td>`;
    case "real": return `<td class="${c.cls}" title="${F.esc(F.found(t))}">${F.esc(F.found(t).replace(/ kb\/s$/, "")) || none}</td>`;
    case "sound": return `<td class="${c.cls}">${small(t)}</td>`;
    case "cutoff_khz": return `<td class="number ${c.cls}">${F.blank(F.top(t)) ? none : F.top(t).toFixed(1)}</td>`;
    case "dr": return `<td class="number ${c.cls}">${F.blank(t.dr) ? none : Math.round(t.dr)}</td>`;
    default: return `<td class="number">${F.duration(t.duration) || none}</td>`;
  }
}

function rowHTML(t) {
  return `<tr id="r-${t.id}" data-id="${t.id}" aria-selected="${t.id === S.selected}">${COLS.map((c) => cell(t, c)).join("")}</tr>`;
}

function renderList() {
  renderHead();
  $("tbody").innerHTML = S.rows.map(rowHTML).join("");
  renderPage();
}

// What the page shows when there is no track to open, and which parts of it are there.
function renderPage() {
  const st = S.state;
  const any = S.tracks.length > 0, rows = S.rows.length > 0;
  $("filters").hidden = !any;
  $("table-wrap").hidden = !rows;
  let title = "", html = "";
  const open = (word) => `<button type="button" class="look-button main" data-act="open">${word}</button>`;
  if (!st || rows) {
    // the open track says it, see showDetail
  } else if (!st.roots.length) {
    title = "No folder yet";
    html = `<p>Open a folder of music: musicheck reads every file, finds where its sound really stops, and compares that with what the file claims to be. A folder opened once opens again in a second.</p>${open("Open a folder…")}`;
  } else if (!any && (st.scan.running || (S.gen < 0 && !st.scan.error))) {
    title = `Checking ${base(st.roots[0])}`;
    html = "<p>Each file is read once, about a second for a track. The list appears when all of them are done. Files that were already checked are not read again.</p>";
  } else if (!any && st.scan.error) {
    title = `Nothing to show for ${base(st.roots[0])}`;
  } else if (!any) {
    title = `No music in ${base(st.roots[0])}`;
    html = `<p>musicheck looks for MP3, FLAC, AAC and ALAC, Opus, Vorbis, WAV, AIFF, WavPack, APE and WMA files, in this folder and in the folders inside it.</p>${open("Open another folder…")}`;
  } else {
    title = "No such track";
    html = '<p>No track of this folder has this verdict, format, quality and these words together.</p><button type="button" class="look-button" data-act="clear-filters">Show every track</button>';
  }
  $("empty").innerHTML = html;
  $("empty").hidden = !html;
  if (!rows) showTitle("", title, "");
}

function rowEl(id) {
  return id ? document.getElementById(`r-${id}`) : null;
}

function refreshRow(id) {
  const t = S.byId.get(id), el = rowEl(id);
  if (t && el) el.outerHTML = rowHTML(t);
}

function scrollToRow(id) {
  const el = rowEl(id), wrap = $("table-wrap");
  if (!el) return;
  const head = wrap.querySelector("thead").offsetHeight;
  const top = el.offsetTop - head, bottom = el.offsetTop + el.offsetHeight;
  if (top < wrap.scrollTop) wrap.scrollTop = top;
  else if (bottom > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = bottom - wrap.clientHeight;
}

// ---------------------------------------------------------------- selection

async function select(id, { scroll = false, force = false } = {}) {
  const prev = S.selected;
  if (id === prev && !force) return;
  S.selected = id;
  rowEl(prev)?.setAttribute("aria-selected", "false");
  rowEl(id)?.setAttribute("aria-selected", "true");
  if (id) $("table-wrap").setAttribute("aria-activedescendant", `r-${id}`);
  if (scroll) scrollToRow(id);
  if (!$("organize").hidden) return;
  await showDetail(id);
}

function moveSelection(delta) {
  if (!S.rows.length) return;
  $("table-wrap").focus({ preventScroll: true });   // the ring shows which row the keys move
  const i = S.rows.findIndex((t) => t.id === S.selected);
  const j = Math.min(S.rows.length - 1, Math.max(0, (i < 0 ? 0 : i + delta)));
  select(S.rows[j].id, { scroll: true });
}

function toggleCheck(id, on) {
  if (on ?? !S.checked.has(id)) S.checked.add(id); else S.checked.delete(id);
  const box = document.querySelector(`input[data-check="${id}"]`);
  if (box) box.checked = S.checked.has(id);
  renderTicked();
}

function visibleChecked() {
  return S.rows.filter((t) => S.checked.has(t.id)).map((t) => t.id);
}

function renderTicked() {
  const n = visibleChecked().length;
  const left = S.checked.size - n;
  $("ticked").hidden = S.checked.size === 0;
  $("sel-organize").hidden = n === 0;
  $("sel-organize").textContent = n === 1 ? "Move the ticked one…" : `Move the ${n} ticked…`;
  $("ticked-hidden").textContent = left ? `${left} ticked, not shown` : "";
  syncCheckAll();
}

function syncCheckAll() {
  const box = $("check-all");
  if (!box) return;
  const shown = S.rows.filter((t) => S.checked.has(t.id)).length;
  box.checked = shown > 0 && shown === S.rows.length;
  box.indeterminate = shown > 0 && shown < S.rows.length;
}

// ---------------------------------------------------------------- open track

function showTitle(name, lead, rest) {
  $("title-name").textContent = name;
  $("title-lead").textContent = name ? ` ${lead}` : lead;
  $("title-rest").textContent = rest;
}

async function showDetail(id) {
  if (!id) {
    S.detail = null;
    $("detail").hidden = $("track-actions").hidden = true;
    renderPage();
    return;
  }
  let d = S.details.get(id);
  if (!d) {
    try {
      d = await api.track(id);
    } catch (err) {
      if (S.selected !== id) return;
      S.detail = null;
      $("detail").hidden = $("track-actions").hidden = true;
      showTitle(F.titleOf(S.byId.get(id)), "cannot be shown", err.message);
      return;
    }
    S.details.set(id, d);
  }
  if (S.selected !== id) return;
  S.detail = d;
  renderDetail(d);
}

function facts(title, rows) {
  const said = rows.filter(([, v]) => !F.blank(v));
  return `<h2 class="look-section">${title}</h2>` + (said.length
    ? `<dl class="look-facts">${said.map(([k, v, code]) => `<dt>${k}</dt><dd${code ? ' class="look-code"' : ""}>${F.esc(v)}</dd>`).join("")}</dl>`
    : '<div class="look-muted">None</div>');
}

function renderDetail(d) {
  const t = d.track;
  const told = F.story(t, d.issues);
  const others = d.issues.filter((i) => i !== told.main && i.code !== "TOO_QUIET");
  showTitle(F.titleOf(t), told.lead, told.rest);
  $("title-name").title = [F.titleOf(t), t.artist].filter(Boolean).join(", ");
  $("detail").hidden = $("track-actions").hidden = false;

  const drawn = d.spectrum.db.length > 0;
  $("chart").toggleAttribute("hidden", !drawn);
  $("unreadable").hidden = drawn;
  $("unreadable").innerHTML = drawn ? "" : `<li>${ICON("alert")}<div>No sound could be read from this file.
    <small>It may be damaged or only partly downloaded: get it again.</small><small>${F.esc(told.main?.message || "")}</small></div></li>`;

  const wrong = (t.verdict === "FAKE" || t.verdict === "SUSPECT") && F.realClass(t) >= 0 ? ` class="v-${t.verdict}"` : "";
  const line = [["Claimed", F.claimedInFull(t)], ["Found", F.found(t), wrong], ["Range", F.blank(t.dr) ? "" : `DR ${Math.round(t.dr)}`], ["Size", F.mb(t.size_mb), ' class="size"']];
  $("facts").innerHTML = line.filter(([, v]) => v).map(([k, v, c = ""]) => `<span${c}><span>${k}</span>${F.esc(v)}</span>`).join("") +
    `<button type="button" class="look-link" id="more-btn" aria-expanded="${S.more}" aria-controls="more"></button>`;
  renderMore(d, others);
  syncMore(others.length);
  if (drawn) drawTrack($("chart"), $("tip"), d);
  syncPlayer();
}

function syncMore(others = S.others) {
  S.others = others;
  $("more").hidden = !S.more;
  const rest = "tags, signal and file";
  $("more-btn").setAttribute("aria-expanded", S.more);
  $("more-btn").textContent = S.more ? `Hide ${rest}` : others ? `${F.plural(others, "more finding")}, ${rest}` : F.cap(rest);
}

function renderMore(d, others) {
  const t = d.track, x = d.extra;
  const bits = t.bits ? `${t.bits} bit${t.eff_bits && t.eff_bits !== t.bits ? `, ${t.eff_bits} used` : ""}` : "";
  const encoder = [t.encoder, x.lame_vbr_quality != null ? `V${x.lame_vbr_quality}` : ""].filter(Boolean).join(" ");
  const ref = d.spectrum.reference_khz;
  const findings = others.map((i) => `<li>${i.level === "INFO" ? "" : `<span class="v-${i.level}">${F.VERDICT_WORD[i.level]}:</span> `}${F.esc(i.level === "INFO" ? F.cap(i.message) : i.message)}.</li>`).join("");
  $("more").innerHTML = `
    ${findings ? `<h2 class="look-section">Also found</h2><ul class="findings">${findings}</ul>` : ""}
    <div class="more-parts">
      <div>${facts("Quality", [
        ["Stops at", t.verdict === "ERROR" ? "" : t.cutoff_khz ? F.khz(t.cutoff_khz) : "nothing is cut"],
        ["Should reach", F.khz(ref)], ["Encoder", encoder],
        ["LAME low-pass", F.khz(t.lowpass_khz)], ["Bitrate", t.mode]])}</div>
      <div>${facts("Signal", [
        ["Sample rate", F.rate(t.sample_rate)], ["Bit depth", bits],
        ["Channels", t.channels === 1 ? "1, mono" : t.channels === 2 ? "2, stereo" : t.channels],
        ["Peak", F.db(t.peak_db, 2)], ["RMS", F.db(t.rms_db)],
        ["Clipped", F.blank(t.clip_pct) ? "" : `${t.clip_pct} %`], ["Side / mid", F.db(t.stereo_db)],
        ["Errors", t.decode_errors ? `${t.decode_errors} while reading` : ""]])}</div>
      <div>${d.has_cover ? `<img class="cover" src="${api.coverUrl(t.id)}" alt="Cover of ${F.esc(t.album || F.titleOf(t))}">` : ""}${facts("Tags", [
        ["Title", t.title], ["Artist", t.artist], ["Album", t.album], ["Track", t.track], ["Year", t.year],
        ["Genre", t.genre], ["BPM", t.bpm], ["Key", t.key]])}</div>
      <div>${facts("File", [
        ["Format", t.format], ["Codec", t.codec], ["Size", F.mb(t.size_mb)], ["Time", F.duration(t.duration)],
        ["Folder", t.folder === "." ? "" : t.folder, true], ["File", t.file, true]])}
        <button type="button" class="look-link" id="copy-path" title="Copy the full path">Copy the path</button></div>
    </div>`;
}

// ---------------------------------------------------------------- player

const audio = $("audio");

function play(id) {
  if (!id) return;
  if (S.playing === id) {
    if (audio.paused) audio.play().catch(playError); else audio.pause();
    return;
  }
  const prev = S.playing;
  S.playing = id;
  audio.src = api.audioUrl(id);
  audio.play().catch(playError);
  refreshRow(prev);
  refreshRow(id);
}

function playError(err) {
  if (err && err.name === "AbortError") return;
  const t = S.byId.get(S.playing);
  const what = t ? `${t.format || t.ext} file` : "file";
  say(`This ${what} cannot be played here: the system may lack the GStreamer decoder for it.`, true);
  const was = S.playing;
  S.playing = null;
  refreshRow(was);
  syncPlayer();
}

function syncPlayer() {
  const t = S.detail?.track;
  if (!t) return;
  const mine = S.playing === t.id;
  $("listen").textContent = mine && !audio.paused ? "Pause" : "Play";
  $("position").hidden = !mine;
  if (!mine) return;
  const seek = $("seek");
  if (audio.duration && !seek.matches(":active")) seek.value = Math.round((1000 * audio.currentTime) / audio.duration);
  $("seek-time").textContent = `${F.duration(audio.currentTime)} of ${F.duration(audio.duration || t.duration)}`;
}

for (const ev of ["play", "pause", "timeupdate", "ended", "loadedmetadata"]) audio.addEventListener(ev, syncPlayer);
audio.addEventListener("error", () => { if (S.playing) playError(audio.error); });
audio.addEventListener("ended", () => { const was = S.playing; S.playing = null; refreshRow(was); syncPlayer(); });

// ---------------------------------------------------------------- actions

async function openFolder() {
  let path = null;
  try {
    if (DESKTOP) {
      path = (await api.pickFolder()).path;
    } else {
      path = window.prompt("Folder to open", S.state?.roots[0] || S.state?.home || "");
    }
    if (!path) return;
    S.selected = null;
    S.checked.clear();
    renderTicked();
    S.state = await api.open(path);
    S.gen = -1;
    S.tracks = []; S.rows = [];
    renderFilters();
    applyView();
    showDetail(null);
    poll();
  } catch (err) {
    fail(err);
  }
}

async function rescan() {
  if (!S.state?.roots.length || S.state.scan.running) return;
  try {
    await api.scan();
    poll();
  } catch (err) {
    fail(err);
  }
}

async function copyPath(t) {
  try {
    await navigator.clipboard.writeText(t.abspath);
  } catch {
    const area = document.createElement("textarea");
    area.value = t.abspath;
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  say("Path copied");
}

// ---------------------------------------------------------------- organize

function suggestDest() {
  const saved = localStorage.getItem("musicheck.dest");
  if (saved) return saved;
  const root = S.state?.root || S.state?.home || "";
  return root ? `${root.replace(/\/+$/, "")}-sorted` : "";
}

function openOrganize(ids) {
  if (!ids.length) return;
  S.organizeIds = ids;
  const n = ids.length;
  $("org-title").innerHTML = n === 1 ? `<span>Move or copy </span><span class="name">${F.esc(F.titleOf(S.byId.get(ids[0])))}</span>` : `Move or copy ${n} tracks`;
  if (!$("org-dest").value) $("org-dest").value = suggestDest();
  $("org-browse").hidden = !DESKTOP;
  hidePlan();
  planError("");
  $("list-page").hidden = true;
  $("organize").hidden = false;
  $("org-dest").focus();
}

function closeOrganize() {
  $("organize").hidden = true;
  $("list-page").hidden = false;
  showDetail(S.selected);
  scrollToRow(S.selected);
}

// One main button at a time: the plan first, then the move itself.
function hidePlan() {
  $("org-plan").hidden = $("org-trouble").hidden = true;
  $("org-preview").classList.add("main");
}

function planError(message) {
  $("org-error").textContent = message;
  $("org-error").hidden = !message;
}

function orgRequest() {
  const tpl = $("org-template").value;
  return {
    ids: S.organizeIds,
    dest: $("org-dest").value.trim(),
    template: tpl === "custom" ? $("org-custom").value.trim() : tpl,
    mode: document.querySelector('input[name="mode"]:checked').value,
    keep_tree: $("org-keep").checked,
  };
}

const VERB = { move: "Move", copy: "Copy", link: "Link", hardlink: "Hard-link" };
const PAST = { move: "moved", copy: "copied", link: "linked", hardlink: "hard-linked" };

async function previewPlan(ev) {
  ev?.preventDefault();
  const req = orgRequest();
  planError("");
  try {
    const plan = await api.plan(req);
    const dest = req.dest.replace(/\/+$/, "");
    const rel = (p) => (p.startsWith(`${dest}/`) ? p.slice(dest.length + 1) : p);
    $("plan-list").innerHTML = plan.moves.map((m) => `
      <tr${m.skip ? ' class="skip"' : ""}><td title="${F.esc(m.src)}">${F.esc(base(m.src))}</td>
      <td title="${F.esc(m.dst)}">${m.skip ? `left where it is: ${F.esc(m.skip)}` : F.esc(rel(m.dst))}</td></tr>`).join("");
    const skipped = plan.moves.length - plan.todo;
    $("plan-sum").textContent = `${F.plural(plan.todo, "file")} will be ${PAST[plan.mode]} into ${dest}` +
      (skipped ? `, ${skipped} left where ${skipped === 1 ? "it is" : "they are"}` : "");
    $("org-apply").textContent = `${VERB[plan.mode]} ${F.plural(plan.todo, "file")}`;
    $("org-apply").disabled = plan.todo === 0;
    $("org-trouble").hidden = true;
    $("org-preview").classList.remove("main");
    $("org-plan").hidden = false;
    $("org-apply").scrollIntoView({ block: "nearest" });
    S.lastPlan = JSON.stringify(req);
  } catch (err) {
    hidePlan();
    planError(`${F.cap(err.message)}.`);
  }
}

function moveTrouble(text, details = []) {
  $("org-trouble").innerHTML = `<li>${ICON("alert")}<div>${F.esc(text)}${details.map((e) => `<small>${F.esc(e)}</small>`).join("")}</div></li>`;
  $("org-trouble").hidden = false;
}

async function applyPlan() {
  const req = orgRequest();
  if (JSON.stringify(req) !== S.lastPlan) { previewPlan(); return; }
  const btn = $("org-apply");
  btn.disabled = true;
  try {
    const res = await api.apply(req);
    localStorage.setItem("musicheck.dest", req.dest);
    const done = `${F.plural(res.done, "file")} ${PAST[res.mode]}`;
    if (req.mode === "move") for (const id of req.ids) S.checked.delete(id);
    renderTicked();
    if (res.errors.length) {
      moveTrouble(`${done}, ${res.errors.length} could not be.`, res.errors.length > 5 ? [...res.errors.slice(0, 5), `and ${res.errors.length - 5} more`] : res.errors);
    } else {
      say(done);
      closeOrganize();
    }
    poll();
  } catch (err) {
    moveTrouble(`${F.cap(err.message)}.`);
  } finally {
    btn.disabled = false;
  }
}

// ---------------------------------------------------------------- wiring

$("folder-btn").addEventListener("click", openFolder);
$("folders").addEventListener("click", (e) => { if (e.target.closest("button")) openFolder(); });
$("scan-trouble").addEventListener("click", (e) => { if (e.target.closest("button")) rescan(); });
$("rescan").addEventListener("click", rescan);
$("search").addEventListener("input", (e) => {
  S.filter.q = e.target.value.trim().toLowerCase();
  applyView();
});
$("format-filter").addEventListener("change", (e) => { S.filter.format = e.target.value; applyView(); });
$("real-filter").addEventListener("change", (e) => { S.filter.real = e.target.value; applyView(); });
$("verdict-nav").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-v]");
  if (!b || b.disabled) return;
  if (!$("organize").hidden) closeOrganize();
  S.filter.verdict = b.dataset.v;
  renderFilters();
  applyView();
});

$("thead-row").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-sort]");
  if (b) {
    const key = b.dataset.sort;
    const [k0, d0] = S.sort[0] || [];
    const desc = k0 === key ? !d0 : ["verdict", "cutoff_khz", "dr", "duration"].includes(key);
    S.sort = [[key, desc], ...S.sort.filter(([k]) => k !== key)].slice(0, 3);
    localStorage.setItem("musicheck.sort", JSON.stringify(S.sort));
    applyView();
    scrollToRow(S.selected);
  }
});
$("thead-row").addEventListener("change", (e) => {
  if (e.target.id !== "check-all") return;
  const on = e.target.checked;
  for (const t of S.rows) if (on) S.checked.add(t.id); else S.checked.delete(t.id);
  for (const box of document.querySelectorAll("input[data-check]")) box.checked = S.checked.has(box.dataset.check);
  renderTicked();
});

$("tbody").addEventListener("click", (e) => {
  const box = e.target.closest("input[data-check]");
  if (box) { toggleCheck(box.dataset.check, box.checked); return; }
  const tr = e.target.closest("tr[data-id]");
  if (tr) select(tr.dataset.id);
});
$("tbody").addEventListener("dblclick", (e) => {
  const tr = e.target.closest("tr[data-id]");
  if (tr && !e.target.closest("input")) play(tr.dataset.id);
});

$("empty").addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (act === "open") openFolder();
  if (act === "clear-filters") {
    S.filter = { verdict: "ALL", format: "", real: "", q: "" };
    $("search").value = "";
    renderFilters();
    applyView();
  }
});

$("listen").addEventListener("click", () => play(S.selected));
$("reveal").addEventListener("click", () => api.reveal(S.selected).catch(fail));
$("move-one").addEventListener("click", () => openOrganize([S.selected]));
$("detail").addEventListener("click", (e) => {
  const id = e.target.closest("button")?.id;
  if (id === "more-btn") { S.more = !S.more; syncMore(); }
  if (id === "copy-path") copyPath(S.detail.track);
});
$("seek").addEventListener("input", (e) => {
  if (audio.duration) audio.currentTime = (e.target.value / 1000) * audio.duration;
});
// The drawing follows the size of the window.
let chartTimer;
new ResizeObserver(() => {
  clearTimeout(chartTimer);
  chartTimer = setTimeout(() => { if (S.detail?.spectrum.db.length && $("chart").clientWidth) drawTrack($("chart"), $("tip"), S.detail); }, 40);
}).observe($("chart"));

$("sel-organize").addEventListener("click", () => openOrganize(visibleChecked()));
$("sel-clear").addEventListener("click", () => {
  S.checked.clear();
  for (const box of document.querySelectorAll("input[data-check]")) box.checked = false;
  renderTicked();
});
$("org-close").addEventListener("click", closeOrganize);
$("org-form").addEventListener("submit", previewPlan);
$("org-form").addEventListener("input", () => { hidePlan(); planError(""); });
$("org-template").addEventListener("change", (e) => { $("org-custom").hidden = e.target.value !== "custom"; });
$("org-apply").addEventListener("click", applyPlan);
$("org-browse").addEventListener("click", async () => {
  try {
    const { path } = await api.pickFolder();
    if (path) { $("org-dest").value = path; hidePlan(); planError(""); }
  } catch (err) { fail(err); }
});

document.addEventListener("keydown", (e) => {
  const typing = e.target.matches("input[type=text], input[type=search], select, textarea");
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === "o") { e.preventDefault(); openFolder(); return; }
  if ((ctrl && e.key.toLowerCase() === "r") || e.key === "F5") { e.preventDefault(); rescan(); return; }
  if (ctrl && e.key.toLowerCase() === "f") { e.preventDefault(); if (!$("organize").hidden) closeOrganize(); $("search").focus(); $("search").select(); return; }
  if (e.key === "Escape") {
    if (!$("organize").hidden) { closeOrganize(); return; }
    if (e.target.id === "search" && e.target.value) { e.target.value = ""; S.filter.q = ""; applyView(); return; }
    if (typing) { e.target.blur(); return; }
    if (S.checked.size) { $("sel-clear").click(); }
    return;
  }
  if (typing) return;
  if (e.target.matches("input[type=range], button") && (e.key === " " || e.key === "Enter")) return;
  if (!$("organize").hidden && (e.key !== " " || e.target.closest("#organize"))) return;
  switch (e.key) {
    case "ArrowDown": case "j": e.preventDefault(); moveSelection(1); break;
    case "ArrowUp": case "k": e.preventDefault(); moveSelection(-1); break;
    case "PageDown": e.preventDefault(); moveSelection(10); break;
    case "PageUp": e.preventDefault(); moveSelection(-10); break;
    case "Home": e.preventDefault(); moveSelection(-1e9); break;
    case "End": e.preventDefault(); moveSelection(1e9); break;
    case " ": e.preventDefault(); play(S.selected); break;
    case "x": if (S.selected) toggleCheck(S.selected); break;
    case "/": e.preventDefault(); $("search").focus(); break;
    case "m": {
      const ticked = visibleChecked();
      const ids = ticked.length ? ticked : S.selected ? [S.selected] : [];
      openOrganize(ids);
      break;
    }
    default:
  }
});

renderFilters();
poll();
