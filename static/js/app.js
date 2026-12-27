/* MPC Deadlines Hub — client.
 * No dependencies. Times are converted with Intl from UTC instants computed at
 * build time (_plugins/mpc_data.rb), so no timezone database ships to the client.
 * The list is server-rendered; this module enhances it (times, countdowns,
 * status, filters, sort) and builds the table/timeline views, calendar export
 * and share menus from /data/venues.json.
 */
import { buildICS, googleLink, outlookLink, KIND_LABEL, KIND_ORDER } from "./cal.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const BASE = document.documentElement.dataset.base || "";
const SITE = "https://mpc-deadlines.github.io";
const REPO = "https://github.com/mpc-deadlines/mpc-deadlines.github.io";
const DAY = 86400000;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode / quota */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

/* ------------------------------------------------------------------ theme */
const THEMES = ["auto", "light", "dark"];
function initTheme() {
  const btn = $("#theme-toggle");
  if (!btn) return;
  const apply = (t) => {
    document.documentElement.dataset.theme = t;
    // Browser toolbar colour follows the chosen theme, not only the OS setting.
    const [mLight, mDark] = $$('meta[name="theme-color"]');
    if (mLight && mDark) {
      mLight.content = t === "dark" ? "#0e0f12" : "#fbfbfa";
      mDark.content = t === "light" ? "#fbfbfa" : "#0e0f12";
    }
    btn.setAttribute("aria-label", `Theme: ${t}. Switch theme`);
    btn.title = `Theme: ${t}`;
    btn.querySelector("use").setAttribute("href", t === "light" ? "#i-sun" : t === "dark" ? "#i-moon" : "#i-auto");
  };
  let cur = store.get("mpc:theme", "auto");
  if (!THEMES.includes(cur)) cur = "auto";
  apply(cur);
  btn.addEventListener("click", () => {
    cur = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
    store.set("mpc:theme", cur);
    apply(cur);
  });
}

/* -------------------------------------------------------------- timezones */
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
let tzMode = "local";
const fmtCache = new Map();
function tzId(mode = tzMode) {
  if (mode === "local") return LOCAL_TZ;
  if (mode === "AoE") return "Etc/GMT+12";
  return mode;
}
function validTz(id) {
  try { new Intl.DateTimeFormat("en", { timeZone: id }); return true; } catch { return false; }
}
function fmt(kind) {
  const key = `${tzMode}|${kind}`;
  if (fmtCache.has(key)) return fmtCache.get(key);
  const timeZone = tzId();
  const opts = {
    full: { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone },
    day: { weekday: "short", day: "numeric", month: "short", timeZone },
    md: { day: "numeric", month: "short", timeZone },
    time: { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone },
    zone: { timeZoneName: "short", timeZone },
    ym: { year: "numeric", month: "long", timeZone },
    ymKey: { year: "numeric", month: "2-digit", timeZone },
  }[kind];
  const f = new Intl.DateTimeFormat("en-GB", opts);
  fmtCache.set(key, f);
  return f;
}
function zoneLabel(date) {
  if (tzMode === "AoE") return "AoE";
  if (tzMode === "UTC") return "UTC";
  const p = fmt("zone").formatToParts(date).find((x) => x.type === "timeZoneName");
  return p ? p.value : tzId();
}
const fmtFull = (d) => `${fmt("full").format(d).replace(",", "").replace(/ at |, (?=\d\d:)/, ", ")} ${zoneLabel(d)}`;
const fmtTime = (d) => `${fmt("time").format(d)} ${zoneLabel(d)}`;

/* Deadline cut-off: HH:59 runs to HH:59:59 (as published), others are exact. */
const cutoff = (t) => new Date(t.utc).getTime() + (t.time && t.time.endsWith(":59") ? 59000 : 0);

function countdown(ms) {
  if (ms <= 0) return "Closed";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  if (d >= 1) return `${d}d ${p(h)}h ${p(m)}m`;
  return `${p(h)}h ${p(m)}m ${p(sec)}s`;
}
function humanLeft(ms) {
  const d = Math.floor(ms / DAY);
  if (d >= 2) return `${d} days left`;
  if (d === 1) return "1 day left";
  const h = Math.floor(ms / 3600000);
  return h >= 1 ? `Due in ${h}h` : "Due in <1h";
}

/* ---------------------------------------------------------------- status */
// Next open milestone (abstract or paper) across rounds, or null.
function nextDeadline(v, now) {
  for (const r of v.rounds) {
    for (const kind of ["abstract", "paper"]) {
      const t = r[kind];
      if (t && cutoff(t) > now) return { kind, round: r, t, end: cutoff(t) };
    }
  }
  return null;
}
function lastPaper(v) {
  const r = v.rounds[v.rounds.length - 1];
  return r ? r.paper : null;
}
function statusOf(v, now) {
  if (v.rolling) return { s: "rolling" };
  const nx = nextDeadline(v, now);
  if (!nx) return { s: "closed" };
  const left = nx.end - now;
  let s = "open";
  if (left < DAY) s = "due24";
  else if (left < 7 * DAY) s = "due7";
  else if (nx.kind === "paper" && nx.round.extended_from) s = "ext";
  else if (v.expected) s = "expected";
  return { s, nx, left };
}
const CHIP = {
  due24: (st) => ["i-clock", humanLeft(st.left)],
  due7: (st) => ["i-clock", humanLeft(st.left)],
  open: () => ["i-calendar", "Open"],
  ext: () => ["i-calendar", "Extended"],
  expected: () => ["i-calendar", "Expected"],
  closed: () => ["i-check", "Closed"],
  rolling: () => ["i-clock", "Rolling"],
};

/* ------------------------------------------------------------------ state */
const state = {
  q: "", domain: new Set(), type: new Set(), core: new Set(),
  within: false, open: false, abstract: false, starred: false, past: "show",
  sort: "deadline", view: "list",
};
const GROUPS = ["domain", "type", "core"];
let venues = [];                  // from venues.json
const byId = new Map();
const els = new Map();            // id -> article element (list view)
const slugToTag = {}, tagToSlug = {}, tagName = {};
let starred = new Set(store.get("mpc:starred", []));
const selected = new Set();
let lastStatus = new Map();
let initialised = false;

function readFilterMeta() {
  $$("#filters input[data-tag]").forEach((i) => {
    slugToTag[`${i.name}:${i.value}`] = i.dataset.tag;
    tagToSlug[i.dataset.tag] = i.value;
    tagName[i.dataset.tag] = i.nextElementSibling.textContent.trim();
  });
}

function readURL() {
  const p = new URLSearchParams(location.search);
  state.q = p.get("q") || "";
  for (const g of GROUPS) {
    state[g] = new Set((p.get(g) || "").split(",").filter(Boolean).filter((s) => slugToTag[`${g}:${s}`]));
  }
  state.within = p.get("within") === "30";
  state.open = p.get("open") === "1";
  state.abstract = p.get("abstract") === "1";
  state.starred = p.get("starred") === "1";
  state.past = p.get("past") === "hide" ? "hide" : "show";
  state.sort = p.get("sort") === "event" ? "event" : "deadline";
  tableSort = tableSortFor(state.sort);
  state.view = ["table", "timeline"].includes(p.get("view")) ? p.get("view") : "list";
  const tz = p.get("tz");
  if (tz && (tz === "local" || tz === "AoE" || tz === "UTC" || validTz(tz))) { tzMode = tz; fmtCache.clear(); syncTzSelect(); }
  return [...p.keys()].some((k) => k !== "tz");
}
function writeURL() {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  for (const g of GROUPS) if (state[g].size) p.set(g, [...state[g]].join(","));
  if (state.within) p.set("within", "30");
  if (state.open) p.set("open", "1");
  if (state.abstract) p.set("abstract", "1");
  if (state.starred) p.set("starred", "1");
  if (state.past === "hide") p.set("past", "hide");
  if (state.sort !== "deadline") p.set("sort", state.sort);
  if (state.view !== "list") p.set("view", state.view);
  if (tzMode !== "local") p.set("tz", tzMode);
  const qs = p.toString().replace(/%2C/g, ",");
  history.replaceState(null, "", `${location.pathname}${qs ? `?${qs}` : ""}${location.hash}`);
}
// One-time migration of the old store.js filter selection (array of tags).
function migrateLegacy() {
  const key = "mpc-deadlines.github.io";
  const old = store.get(key, null);
  if (!Array.isArray(old)) return;
  for (const tag of old) {
    const slug = tagToSlug[tag];
    const input = slug && $(`#filters input[data-tag="${tag}"]`);
    if (input) state[input.name].add(slug);
  }
  store.del(key);
}
function syncForm() {
  const f = $("#filters");
  if (!f) return;
  $("#q").value = state.q;
  $$("input[data-tag]", f).forEach((i) => { i.checked = state[i.name].has(i.value); });
  f.within.checked = state.within; f.open.checked = state.open; f.abstract.checked = state.abstract;
  f.starred.checked = state.starred; f.past.checked = state.past === "hide";
  // The table can also sort by venue or CORE from its headers; then neither button is on.
  const sort = state.view === "table" ? { next: "deadline", event: "event" }[tableSort.key] : state.sort;
  $$(".sort-btn").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sort === sort)));
  $("#sort-seg").hidden = state.view === "timeline"; // always in date order
  $$(".view-btn").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === state.view)));
}

/* -------------------------------------------------------------- matching */
const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
function matches(v, now, skip) {
  if (state.q) {
    const hay = v._hay || (v._hay = norm(v.search));
    if (!norm(state.q).split(/\s+/).filter(Boolean).every((t) => hay.includes(t))) return false;
  }
  if (skip !== "domain" && state.domain.size && !v.domains.some((d) => state.domain.has(d.slug))) return false;
  if (skip !== "type" && state.type.size && !state.type.has(v.type.slug)) return false;
  if (skip !== "core" && state.core.size && !state.core.has(tagToSlug[v.core ? v.core.tag : "COREO"])) return false;
  const st = v._st;
  if (state.open && st.s === "closed") return false;
  if (state.within && !(st.nx && st.left <= 30 * DAY)) return false;
  if (state.abstract && !(st.nx && st.nx.kind === "abstract" && st.left <= 14 * DAY)) return false;
  if (state.starred && !starred.has(v.id)) return false;
  if (state.past === "hide" && st.s === "closed") return false;
  return true;
}

function sortKeyDeadline(v) {
  const st = v._st;
  if (st.nx) return [0, st.nx.end];
  if (st.s === "rolling") return [1, 0];
  const lp = lastPaper(v);
  return [2, lp ? -cutoff(lp) : 0];
}
function sortKeyEvent(v) {
  const e = v.event ? Date.parse(v.event.start) : Infinity;
  return [v._st.s === "closed" ? 1 : 0, e];
}
function cmp(a, b) {
  const ka = state.sort === "event" ? sortKeyEvent(a) : sortKeyDeadline(a);
  const kb = state.sort === "event" ? sortKeyEvent(b) : sortKeyDeadline(b);
  return ka[0] - kb[0] || ka[1] - kb[1] || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
}

/* -------------------------------------------------------- render: entries */
function renderEntry(v, now) {
  const el = els.get(v.id);
  if (!el) return;
  const st = v._st;
  if (el.dataset.s !== st.s) el.dataset.s = st.s;
  el.classList.toggle("is-closed", st.s === "closed");

  // When block: next milestone in the chosen zone.
  const when = $(".js-when", el);
  const t = st.nx ? st.nx.t : lastPaper(v);
  if (when && t && !v.rolling) {
    const d = new Date(t.utc);
    const kind = st.nx && st.nx.kind === "abstract" ? `<span class="w-kind">Abstract</span>` : "";
    const html = `<span class="w-date">${fmt("md").format(d)}</span><span class="w-time">${fmtTime(d)}</span>${kind}`;
    if (when.dataset.h !== html) { when.innerHTML = html; when.dataset.h = html; }
  }

  // Rounds: closed / next markers, converted times.
  $$(".js-round", el).forEach((li) => {
    const r = v.rounds[Number(li.dataset.n) - 1];
    if (!r) return;
    li.classList.toggle("is-closed", cutoff(r.paper) <= now);
    li.classList.toggle("is-next", !!(st.nx && st.nx.round === r));
  });
  foldRounds(el);

  // Status column.
  const box = $(".js-status", el);
  const [icon, label] = CHIP[st.s](st);
  const key = `${st.s}|${label}`;
  if (box.dataset.k !== key) {
    box.dataset.k = key;
    box.innerHTML = `<span class="chip" data-s="${st.s}"><svg class="ic" aria-hidden="true"><use href="#${icon}"/></svg>${escapeHTML(label)}</span>` +
      (st.nx ? `<span class="count" aria-hidden="true"></span><span class="local"></span><span class="sr-only js-sr"></span>` : "");
  }
  if (st.nx) {
    const d = new Date(st.nx.t.utc);
    const what = st.nx.kind === "abstract" ? "Abstract" : (v.rounds.length > 1 ? `Paper R${st.nx.round.n}` : "Paper");
    const c = $(".count", box), l = $(".local", box), sr = $(".js-sr", box);
    const cd = countdown(st.left);
    if (c.textContent !== cd) c.textContent = cd;
    const loc = `${what} · ${fmt("day").format(d)}, ${fmtTime(d)}`;
    if (l.textContent !== loc) l.textContent = loc;
    const srText = `${what} deadline ${fmtFull(d)}`;
    if (sr.textContent !== srText) sr.textContent = srText;
  }
}

/* Rounds whose paper deadline has passed are folded behind a button, so a venue
   with monthly rounds shows what is still open. When every round has passed the
   last one stays visible. Without JavaScript all rounds are listed. */
function foldRounds(el) {
  const rounds = $$(".v-rounds.is-multi .js-round", el);
  if (!rounds.length) return;
  const past = rounds.filter((li) => li.classList.contains("is-closed"));
  const n = past.length === rounds.length ? past.length - 1 : past.length;
  if (Number(el.dataset.folded || 0) === n) return; // runs every second
  el.dataset.folded = n;
  rounds.forEach((li) => li.classList.toggle("is-folded", past.indexOf(li) >= 0 && past.indexOf(li) < n));
  let btn = $(".js-past", el);
  if (!n) { btn?.remove(); return; }
  if (!btn) {
    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "past-btn js-past";
    btn.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#i-chevron"/></svg><span></span>`;
    btn.addEventListener("click", () => { el.classList.toggle("show-past"); label(); });
    rounds[0].parentElement.before(btn);
  }
  const label = () => {
    const k = Number(el.dataset.folded);
    btn.lastChild.textContent = `${el.classList.contains("show-past") ? "Hide" : "Show"} ${k} passed round${k === 1 ? "" : "s"}`;
  };
  label();
}
// First pass from the page's own times, before venues.json arrives.
function foldFromPage() {
  const now = Date.now();
  $$(".v-rounds.is-multi .js-round").forEach((li) => {
    const t = $(".r-paper time", li);
    li.classList.toggle("is-closed", cutoff({ utc: t.getAttribute("datetime"), time: t.dataset.src.split(" ")[0] }) <= now);
  });
  for (const el of els.values()) foldRounds(el);
}

function renderTimes() {
  const now = Date.now();
  $$("time.js-t").forEach((t) => {
    const d = new Date(t.getAttribute("datetime"));
    const src = t.dataset.src;
    const conv = `${fmt("day").format(d)}, ${fmtTime(d)}`;
    const same = src && fmtTime(d) === src;
    let sib = t.nextElementSibling;
    if (!sib || !sib.classList.contains("r-conv")) {
      sib = document.createElement("span");
      sib.className = "r-conv";
      t.after(sib);
    }
    // A milestone is past once its own cutoff passes (HH:59 runs to HH:59:59),
    // even while the round's later milestones are still open.
    const past = d.getTime() + (src && src.includes(":59") ? 59000 : 0) <= now;
    markPast(t.closest(".r-ms") || t, past);
    // Past milestones keep only the published time.
    const txt = same || past ? "" : conv;
    if (sib.textContent !== txt) sib.textContent = txt;
    sib.hidden = !txt;
    t.title = `Published as ${t.textContent.trim()}`;
  });
  // Date-only milestones (rebuttal, early reject, notification) pass once
  // their last day has ended everywhere, i.e. at the end of that day AoE.
  $$(".r-ms[data-until]").forEach((ms) => {
    markPast(ms, Date.parse(`${ms.dataset.until}T23:59:59-12:00`) <= now);
  });
}

function markPast(ms, past) {
  ms.classList.toggle("is-past", past);
  let sr = ms.querySelector(".r-past");
  if (past && !sr) {
    sr = document.createElement("span");
    sr.className = "r-past sr-only";
    sr.textContent = " (passed)";
    ms.append(sr);
  } else if (!past && sr) sr.remove();
}

/* ------------------------------------------------------------ list + FLIP */
function flip(container, mutate) {
  const items = $$(".venue:not([hidden])", container);
  const animate = initialised && !reduceMotion.matches && items.length <= 60;
  const first = animate ? new Map(items.map((e) => [e, e.getBoundingClientRect().top])) : null;
  mutate();
  if (!animate) return;
  for (const [e, top] of first) {
    if (e.hidden) continue;
    const dy = top - e.getBoundingClientRect().top;
    if (Math.abs(dy) > 1 && Math.abs(dy) < window.innerHeight * 1.5) {
      e.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    }
  }
}

function archiveYear(v) {
  const lp = lastPaper(v);
  return lp ? lp.date.slice(0, 4) : String(v.year);
}

function applyList(now, list) {
  const listEl = $("#list");
  const archiveEl = $("#archive-groups");
  if (!listEl || !archiveEl) return;
  const upcoming = list.filter((v) => v._st.s !== "closed");
  const closed = list.filter((v) => v._st.s === "closed");
  const shown = new Set(list.filter((v) => v._show).map((v) => v.id));

  flip(listEl, () => {
    for (const v of upcoming) listEl.append(els.get(v.id));
  });

  // Archive: group closed venues by year of their last deadline (desc).
  const years = new Map();
  for (const v of closed) {
    const y = archiveYear(v);
    if (!years.has(y)) years.set(y, []);
    years.get(y).push(v);
  }
  const wanted = [...years.keys()].sort((a, b) => b.localeCompare(a));
  $$(".archive-year", archiveEl).forEach((d) => { if (!years.has(d.dataset.year)) d.remove(); });
  let prev = null;
  for (const y of wanted) {
    let d = $(`.archive-year[data-year="${y}"]`, archiveEl);
    if (!d) {
      d = document.createElement("details");
      d.className = "archive-year";
      d.dataset.year = y;
      d.innerHTML = `<summary><span>${y}</span> <span class="n"></span></summary><div class="list"></div>`;
    }
    if (prev) prev.after(d); else archiveEl.prepend(d);
    prev = d;
    const box = $(".list", d);
    const vs = years.get(y);
    for (const v of vs) box.append(els.get(v.id));
    const n = vs.filter((v) => shown.has(v.id)).length;
    $(".n", d).textContent = `${n} venue${n === 1 ? "" : "s"}`;
    d.hidden = n === 0;
  }

  for (const v of list) {
    const el = els.get(v.id);
    const show = v._show;
    if (el.hidden === show) {
      el.hidden = !show;
      if (show && initialised && !reduceMotion.matches) {
        el.classList.add("is-entering");
        el.addEventListener("animationend", () => el.classList.remove("is-entering"), { once: true });
      }
    }
  }
  const nUp = upcoming.filter((v) => v._show).length;
  const nArch = closed.filter((v) => v._show).length;
  $("#empty").hidden = nUp > 0;
  $("#archive").hidden = state.past === "hide" || nArch === 0;
  $("#archive-n").textContent = `${nArch}`;
}

/* ------------------------------------------------------------ table view */
const tableSortFor = (sort) => ({ key: sort === "event" ? "event" : "next", dir: 1 });
let tableSort = tableSortFor("deadline");
function renderTable(now, list) {
  const host = $("#view-table");
  const rows = list.filter((v) => v._show);
  const val = {
    venue: (v) => v.title.toLowerCase(),
    next: (v) => sortKeyDeadline(v)[0] * 1e15 + sortKeyDeadline(v)[1],
    event: (v) => sortKeyEvent(v)[0] * 1e15 + Math.min(sortKeyEvent(v)[1], 9e14), // closed venues last, as in the list
    core: (v) => ["COREAS", "COREA", "COREB", "COREC", "COREN", "COREU", "COREO"].indexOf(v.core ? v.core.tag : "COREO"),
  }[tableSort.key];
  rows.sort((a, b) => {
    const x = val(a), y = val(b);
    return (x < y ? -1 : x > y ? 1 : 0) * tableSort.dir || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });
  const th = (key, label, cls = "") => {
    const s = tableSort.key === key ? (tableSort.dir > 0 ? "ascending" : "descending") : "none";
    return `<th scope="col" class="${cls}" aria-sort="${s}"><button type="button" data-key="${key}">${label}</button></th>`;
  };
  const esc = escapeHTML;
  const body = rows.map((v) => {
    const st = v._st;
    const t = st.nx ? st.nx.t : lastPaper(v);
    const d = t ? new Date(t.utc) : null;
    const next = v.rolling ? "Rolling" : d ? `${fmt("day").format(d)} <span class="t-time">${esc(fmtTime(d))}${st.nx && st.nx.kind === "abstract" ? "<span class=\"t-abs\">Abstract</span>" : ""}</span>` : "—";
    const left = st.nx ? countdown(st.left) : st.s === "closed" ? "Closed" : "—";
    return `<tr class="${st.s === "closed" ? "t-closed" : ""}" data-id="${v.id}">
      <td class="t-sel"><input type="checkbox" class="js-select" value="${v.id}" ${selected.has(v.id) ? "checked" : ""} aria-label="Select ${esc(v.title)}"></td>
      <td class="t-venue"><a href="#${v.id}" class="js-jump">${esc(v.title)}</a><span class="t-sub" title="${esc(v.description)}">${esc(v.description)}</span><span class="t-mini">${esc(v.type.short)}${v.core ? ` · CORE ${esc(v.core.short)}` : ""}</span>${tableSort.key === "event" ? `<span class="t-when">${esc(v.event ? v.event.label : v.event_text || "No event date")}</span>` : ""}<a class="t-details" href="${BASE}/venue/${v.id}/">Details<span class="sr-only"> for ${esc(v.title)}</span></a></td>
      <td class="t-rank"><span class="b b-type">${esc(v.type.short)}</span></td>
      <td class="t-mono t-rank">${v.core ? esc(v.core.short) : "—"}</td>
      <td class="t-mono">${next}</td>
      <td class="t-mono" data-count="${v.id}">${left}</td>
      <td class="t-mono t-ev">${v.event ? esc(v.event.label) : esc(v.event_text || "—")}</td>
      <td class="t-loc">${v.place ? esc(v.place) : "—"}</td>
    </tr>`;
  }).join("");
  host.innerHTML = `<h2 class="sr-only">Venues table</h2><div class="tbl-wrap"><table class="tbl"><caption class="sr-only">Venues, ${rows.length} rows. Column headers sort.</caption>
    <thead><tr><th scope="col" class="t-sel"><span class="sr-only">Select</span></th>${th("venue", "Venue")}<th scope="col" class="t-rank">Type</th>${th("core", "CORE", "t-rank")}${th("next", "Next deadline")}<th scope="col">Left</th>${th("event", "Event", "t-ev")}<th scope="col" class="t-loc">Location</th></tr></thead>
    <tbody>${body || `<tr><td colspan="8">No venues match.</td></tr>`}</tbody></table></div>`;
}

/* --------------------------------------------------------- timeline view */
function renderTimeline(now, list) {
  const host = $("#view-timeline");
  const horizon = now + 400 * DAY;
  const items = [];
  for (const v of list) {
    if (!v._show) continue;
    for (const m of v.milestones) {
      const at = m.utc ? new Date(m.utc).getTime() : Date.parse(`${m.start}T12:00:00Z`);
      const endAt = m.utc ? at : Date.parse(`${m.end}T23:59:59Z`);
      if (endAt < now - DAY || at > horizon) continue;
      items.push({ v, m, at });
    }
  }
  items.sort((a, b) => a.at - b.at || KIND_ORDER.indexOf(a.m.kind) - KIND_ORDER.indexOf(b.m.kind));
  const months = new Map();
  for (const it of items) {
    const d = new Date(it.at);
    let key = it.m.start ? it.m.start.slice(0, 7) : null;
    if (it.m.utc) {
      const parts = fmt("ymKey").formatToParts(d);
      key = `${parts.find((x) => x.type === "year").value}-${parts.find((x) => x.type === "month").value}`;
    }
    if (!months.has(key)) months.set(key, { label: it.m.utc ? fmt("ym").format(d) : new Date(`${it.m.start.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }), items: [] });
    months.get(key).items.push(it);
  }
  const esc = escapeHTML;
  const html = [...months.values()].map((mo) => `
    <div class="tl-month">
      <h3 class="tl-mh">${esc(mo.label)}</h3>
      <ol class="tl-items">${mo.items.map(({ v, m, at }) => {
        let date, s = "";
        if (m.utc) {
          const d = new Date(m.utc);
          date = `${fmt("day").format(d)} ${fmt("time").format(d)}`;
          const t = v.rounds?.find((r) => r.n === m.round)?.[m.kind];
          const left = (t?.utc ? cutoff(t) : at) - now;
          if (left > 0 && left < DAY) s = "due24"; else if (left > 0 && left < 7 * DAY) s = "due7";
        } else {
          // "Mon 7 – 11 Dec" within a month, "Wed 30 Sept – 2 Oct" across months.
          const a = new Date(`${m.start}T12:00:00Z`);
          const dm = { day: "numeric", month: "short", timeZone: "UTC" };
          const sameMonth = m.end.slice(0, 7) === m.start.slice(0, 7);
          date = m.end === m.start || !sameMonth
            ? a.toLocaleDateString("en-GB", { weekday: "short", ...dm })
            : a.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" });
          if (m.end !== m.start) date += ` – ${new Date(`${m.end}T12:00:00Z`).toLocaleDateString("en-GB", dm)}`;
        }
        const left = m.utc && at > now ? `<span class="tl-count">${countdown(at - now)}</span>` : `<span class="tl-count"></span>`;
        const rnd = m.round && v.rounds.length > 1 ? ` R${m.round}` : "";
        return `<li class="tl-item" data-k="${m.kind}" ${s ? `data-s="${s}"` : ""}>
          <span class="tl-date">${esc(date)}</span>
          <span class="tl-what"><a href="#${v.id}" class="js-jump">${esc(v.title)}</a><span class="tl-k">${KIND_LABEL[m.kind]}${rnd}</span></span>
          ${left}</li>`;
      }).join("")}</ol>
    </div>`).join("");
  host.innerHTML = `<div class="tl"><h2 class="sr-only">Timeline of milestones</h2><p class="tl-today">Today · ${esc(fmt("day").format(new Date(now)))} · times in ${esc(zoneLabel(new Date(now)))}</p>${html || `<p class="empty">No milestones in the next 13 months match.</p>`}</div>`;
}

/* --------------------------------------------------------- apply / counts */
function applyAll() {
  const now = Date.now();
  for (const v of venues) v._st = statusOf(v, now);
  for (const v of venues) v._show = matches(v, now);
  venues.sort(cmp);

  // Facet counts (each group counted with the other groups applied).
  for (const g of GROUPS) {
    $$(`#filters input[name="${g}"]`).forEach((i) => {
      const tag = i.dataset.tag;
      const n = venues.filter((v) => {
        if (!matches(v, now, g)) return false;
        if (g === "domain") return v.domains.some((d) => d.tag === tag);
        if (g === "type") return v.type.tag === tag;
        return (v.core ? v.core.tag : "COREO") === tag;
      }).length;
      const out = $(`.fcount[data-count="${tag}"]`);
      if (out) out.textContent = n;
      i.closest(".fchip").classList.toggle("is-zero", n === 0);
      i.setAttribute("aria-label", `${tagName[tag]}, ${n} venue${n === 1 ? "" : "s"}`);
    });
  }

  for (const v of venues) renderEntry(v, now);
  applyList(now, venues);
  if (state.view === "table") renderTable(now, venues);
  if (state.view === "timeline") renderTimeline(now, venues);
  $("#view-list").hidden = state.view !== "list";
  $("#view-table").hidden = state.view !== "table";
  $("#view-timeline").hidden = state.view !== "timeline";

  renderSummary();
  renderActive();
  updateBulk();
  writeURL();
  lastStatus = new Map(venues.map((v) => [v.id, v._st.s]));
}

let announceT;
function renderSummary() {
  const up = venues.filter((v) => v._show && v._st.s !== "closed").length;
  const totalUp = venues.filter((v) => v._st.s !== "closed").length;
  const arch = venues.filter((v) => v._show && v._st.s === "closed").length;
  const filtered = hasFilters();
  const txt = filtered
    ? `<b>${up}</b> of ${totalUp} open venues${state.past === "hide" ? "" : ` · <b>${arch}</b> in the archive`}`
    : `<b>${up}</b> open venues · <b>${arch}</b> in the archive`;
  $("#summary-text").innerHTML = txt;
  if (initialised) {
    clearTimeout(announceT);
    announceT = setTimeout(() => { $("#status-live").textContent = $("#summary-text").textContent; }, 700);
  }
  const nf = activeCount() - (state.q ? 1 : 0);
  setBadge($("#rail-count"), nf);
  setBadge($("#fab-n"), activeCount());
  $("#sheet-clear").disabled = nf === 0;
  $("#sheet-show").textContent = up ? `Show ${up} open venue${up === 1 ? "" : "s"}` : arch && state.past !== "hide" ? `Show ${arch} past venue${arch === 1 ? "" : "s"}` : "No venues match";
  const bf = $("#bulk-filtered");
  if (bf) bf.textContent = `(${venues.filter((v) => v._show).length})`;
}
function setBadge(el, n) {
  el.hidden = n === 0;
  el.innerHTML = `${n}<span class="sr-only"> active</span>`;
}
function activeCount() {
  return GROUPS.reduce((n, g) => n + state[g].size, 0) + (state.q ? 1 : 0) +
    ["within", "open", "abstract", "starred"].filter((k) => state[k]).length + (state.past === "hide" ? 1 : 0);
}
const hasFilters = () => activeCount() > 0;

function renderActive() {
  const ul = $("#active");
  if (!ul) return;
  const chips = [];
  if (state.q) chips.push(["q", "", "Search", `“${state.q}”`]);
  const groupLabel = { domain: "Domain", type: "Type", core: "CORE" };
  for (const g of GROUPS) for (const s of state[g]) chips.push([g, s, groupLabel[g], tagName[slugToTag[`${g}:${s}`]]]);
  const quick = { within: "Next 30 days", open: "Open for submission", abstract: "Abstract due soon", starred: "Starred" };
  for (const k of Object.keys(quick)) if (state[k]) chips.push([k, "", "", quick[k]]);
  if (state.past === "hide") chips.push(["past", "", "", "Hide passed"]);
  ul.innerHTML = chips.map(([k, s, label, val]) =>
    `<li><button type="button" data-k="${k}" data-s="${escapeHTML(s)}" aria-label="Remove filter ${escapeHTML(label)} ${escapeHTML(val)}">${label ? `<span class="a-k">${label}:</span>` : ""}${escapeHTML(val)}<svg class="ic" aria-hidden="true"><use href="#i-x"/></svg></button></li>`
  ).join("") + (chips.length > 1 ? `<li><button type="button" data-k="all">Clear all</button></li>` : "");
}

function clearFilters({ keepQuery = false } = {}) {
  if (!keepQuery) state.q = "";
  for (const g of GROUPS) state[g].clear();
  state.within = state.open = state.abstract = state.starred = false; state.past = "show";
  syncForm();
  applyAll();
}

/* ----------------------------------------- phone search and filter sheet
   Up to 900px wide the search row sits above the results. Typing, or the
   floating button once the row has scrolled away, pins it under the top bar
   with the results directly below. The filters open in a bottom sheet. */
const narrow = matchMedia("(max-width: 900px)");
const isPinned = () => document.documentElement.classList.contains("search-pinned");
function pinSearch(on) {
  if (on === isPinned()) return;
  if (on) document.documentElement.style.setProperty("--topbar-h", `${$(".topbar").offsetHeight}px`);
  document.documentElement.classList.toggle("search-pinned", on);
}
function scrollToResults() {
  const over = $(".topbar").offsetHeight + (isPinned() ? $("#search-row").offsetHeight : 0);
  scrollTo({ top: $(".toolbar").getBoundingClientRect().top + scrollY - over - 12, behavior: "instant" });
}
function openSearch() {
  if (narrow.matches && document.body.classList.contains("search-away")) pinSearch(true);
  $("#q").focus({ preventScroll: isPinned() });
}
function initPhoneSearch() {
  const sheet = $("#filter-sheet"), facets = $("#facets"), row = $("#search-row");
  const place = () => {
    if (!narrow.matches) { if (sheet.open) sheet.close(); pinSearch(false); }
    (narrow.matches ? $("#sheet-body") : $("#facets-slot")).append(facets);
  };
  place();
  narrow.addEventListener("change", place);

  // The button shows once the row's own place is above the view. A pinned row
  // returns there as soon as that place comes out from under it.
  const slot = $("#search-slot"), bar = $(".topbar");
  const track = () => {
    const r = slot.getBoundingClientRect(), h = bar.offsetHeight;
    document.body.classList.toggle("search-away", r.bottom < h);
    if (r.top > h + 24) pinSearch(false);
  };
  addEventListener("scroll", track, { passive: true });
  addEventListener("resize", track);
  track();

  $("#search-fab").addEventListener("click", openSearch);
  const done = () => { pinSearch(false); $("#q").blur(); };
  $("#search-done").addEventListener("click", done);
  row.addEventListener("keydown", (e) => {
    if (!isPinned()) return;
    if (e.key === "Escape") { e.preventDefault(); done(); }
    if (e.key === "Enter" && e.target.id === "q") e.target.blur(); // hides the on-screen keyboard
  });

  let before = "";
  $("#open-filters").addEventListener("click", () => { before = location.search; sheet.showModal(); $("#sheet-body").scrollTop = 0; });
  $("#sheet-close").addEventListener("click", () => sheet.close());
  $("#sheet-show").addEventListener("click", () => { before = null; sheet.close(); });
  $("#sheet-clear").addEventListener("click", () => { clearFilters({ keepQuery: true }); $("#sheet-show").focus(); });
  sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); });
  sheet.addEventListener("close", () => { if (narrow.matches && before !== location.search) scrollToResults(); });
  // The floating button and toasts sit above the export bar, whatever its height.
  new ResizeObserver(([e]) => {
    document.body.style.setProperty("--bulk-h", `${e.target.offsetHeight}px`);
  }).observe($(".bulkbar-in"));
}

/* ------------------------------------------------------------- selection */
function setSelected(id, on) {
  if (on) selected.add(id); else selected.delete(id);
  $$(`.js-select[value="${CSS.escape(id)}"]`).forEach((c) => { c.checked = on; });
  const el = els.get(id);
  if (el) el.classList.toggle("is-selected", on);
  updateBulk();
}
function updateBulk() {
  const bar = $("#bulkbar");
  if (!bar) return;
  const n = selected.size;
  $("#bulk-n").textContent = `${n} selected`;
  if (n && bar.hidden) {
    bar.classList.remove("is-leaving");
    bar.hidden = false;
    document.body.classList.add("has-bulk");
  } else if (!n && !bar.hidden && !bar.classList.contains("is-leaving")) {
    if (reduceMotion.matches) { bar.hidden = true; document.body.classList.remove("has-bulk"); return; }
    bar.classList.add("is-leaving");
    $(".bulkbar-in", bar).addEventListener("animationend", () => {
      if (bar.classList.contains("is-leaving")) { bar.hidden = true; bar.classList.remove("is-leaving"); document.body.classList.remove("has-bulk"); }
    }, { once: true });
  }
}

/* --------------------------------------------------------------- starred */
function renderStars() {
  $$(".js-star").forEach((b) => {
    const on = starred.has(b.dataset.id);
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? "Starred: remove from watchlist" : "Star: add to watchlist";
  });
  const ex = $("#export-starred");
  if (ex) {
    ex.disabled = starred.size === 0;
    ex.lastChild.textContent = starred.size ? `Export Starred (${starred.size})` : "Export Starred";
  }
}

/* ---------------------------------------------------------------- toasts */
function toast(msg) {
  const region = $("#toast");
  if (!region) return;
  const t = document.createElement("div");
  t.className = "toast";
  t.innerHTML = `<svg class="ic" aria-hidden="true"><use href="#i-check"/></svg><span></span>`;
  t.lastChild.textContent = msg;
  region.append(t);
  setTimeout(() => {
    if (reduceMotion.matches) { t.remove(); return; }
    t.classList.add("is-leaving");
    t.addEventListener("animationend", () => t.remove(), { once: true });
  }, 2600);
}
async function copy(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.append(ta); ta.select();
    try { document.execCommand("copy"); } catch { /* ignore */ }
    ta.remove();
  }
  toast(msg);
}
function escapeHTML(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* --------------------------------------------------------------- popover */
let openPop = null;
function closePop(returnFocus = true) {
  if (!openPop) return;
  const { el, trigger } = openPop;
  openPop = null;
  trigger.setAttribute("aria-expanded", "false");
  const done = () => el.remove();
  if (reduceMotion.matches) done();
  else { el.classList.add("is-leaving"); el.addEventListener("animationend", done, { once: true }); setTimeout(done, 200); }
  if (returnFocus) trigger.focus({ preventScroll: true });
}
function showPop(trigger, el) {
  closePop(false);
  // Only content inside an open modal dialog is visible and usable.
  const modal = trigger.closest("dialog[open]");
  (modal || document.body).append(el);
  el.classList.toggle("is-fixed", !!modal);
  const sx = modal ? 0 : scrollX, sy = modal ? 0 : scrollY;
  const r = trigger.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight;
  let left = r.right + sx - w;
  left = Math.max(12 + sx, Math.min(left, sx + document.documentElement.clientWidth - w - 12));
  const below = r.bottom + 6 + h < innerHeight || r.top < h + 12;
  const top = below ? r.bottom + sy + 6 : r.top + sy - h - 6;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  el.style.setProperty("--origin", `${below ? "top" : "bottom"} ${r.right + sx - left > w / 2 ? "right" : "left"}`);
  trigger.setAttribute("aria-expanded", "true");
  openPop = { el, trigger };
  const first = el.querySelector("input, button, a, [tabindex]");
  if (first) first.focus({ preventScroll: true });
}
document.addEventListener("pointerdown", (e) => {
  if (openPop && !openPop.el.contains(e.target) && !openPop.trigger.contains(e.target)) closePop(false);
});
document.addEventListener("keydown", (e) => {
  if (!openPop) return;
  if (e.key === "Escape") { e.preventDefault(); closePop(); return; }
  const items = $$('[role="menuitem"]', openPop.el);
  if (items.length && ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    const n = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items[n].focus();
  }
  if (e.key === "Tab" && items.length) closePop(false);
});
document.addEventListener("focusin", (e) => {
  if (openPop && !openPop.el.contains(e.target) && !openPop.trigger.contains(e.target)) closePop(false);
});

/* ------------------------------------------------------- calendar export */
function scopeVenues(trigger) {
  const scope = trigger.dataset.scope;
  if (scope === "selected") return venues.filter((v) => selected.has(v.id));
  if (scope === "filtered") return venues.filter((v) => v._show);
  if (scope === "starred") return venues.filter((v) => starred.has(v.id));
  const v = byId.get(trigger.dataset.id);
  return v ? [v] : [];
}
function download(name, text) {
  const blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function calPopover(trigger) {
  const list = scopeVenues(trigger);
  if (!list.length) { toast("Nothing to export"); return; }
  const single = list.length === 1 && !trigger.dataset.scope;
  const counts = {};
  for (const v of list) for (const m of v.milestones) counts[m.kind] = (counts[m.kind] || 0) + 1;
  const kinds = KIND_ORDER.filter((k) => counts[k]);
  const saved = store.get("mpc:calkinds", ["abstract", "paper"]);
  const alarms = store.get("mpc:calalarms", false);
  const title = single ? list[0].title : `${list.length} venues`;
  const el = document.createElement("div");
  el.className = "pop";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", `Add ${title} to calendar`);
  const v0 = list[0];
  el.innerHTML = `
    <div class="pop-h">Milestones · ${escapeHTML(title)}</div>
    ${kinds.map((k) => `<label class="pop-check"><input type="checkbox" name="k" value="${k}" ${saved.includes(k) ? "checked" : ""}>${KIND_LABEL[k]}<span class="pc-n">${counts[k]}</span></label>`).join("")}
    <div class="pop-sep"></div>
    <label class="pop-check"><input type="checkbox" name="alarms" ${alarms ? "checked" : ""}>Reminders 7 days &amp; 1 day before</label>
    <div class="pop-row"><button type="button" class="btn-sm btn-primary js-dl"><svg class="ic" aria-hidden="true"><use href="#i-download"/></svg>Download .ics</button></div>
    ${single ? `<div class="pop-sep"></div><div class="pop-h">Add one milestone</div>
      <div class="pop-links">${v0.milestones.map((m) => `
        <a href="${escapeHTML(googleLink(m))}" target="_blank" rel="noopener"><span>${KIND_LABEL[m.kind]}${m.round && v0.rounds.length > 1 ? ` R${m.round}` : ""}</span><span class="pl-k">Google ↗</span></a>
        <a href="${escapeHTML(outlookLink(m))}" target="_blank" rel="noopener"><span>${KIND_LABEL[m.kind]}${m.round && v0.rounds.length > 1 ? ` R${m.round}` : ""}</span><span class="pl-k">Outlook ↗</span></a>`).join("")}
      </div>
      <div class="pop-sep"></div>
      <button type="button" class="pop-item js-sub-venue"><svg class="ic" aria-hidden="true"><use href="#i-rss"/></svg>Copy subscription URL for ${escapeHTML(v0.title)}</button>` : ""}`;
  el.addEventListener("change", () => {
    store.set("mpc:calkinds", $$('input[name="k"]:checked', el).map((i) => i.value));
    store.set("mpc:calalarms", $('input[name="alarms"]', el).checked);
  });
  $(".js-dl", el).addEventListener("click", () => {
    const ks = $$('input[name="k"]:checked', el).map((i) => i.value);
    if (!ks.length) { toast("Pick at least one milestone"); return; }
    const al = $('input[name="alarms"]', el).checked ? ["P7D", "P1D"] : [];
    const ics = buildICS(list, { kinds: ks, alarms: al, name: single ? v0.title : "MPC Deadlines Hub — selection" });
    $("#filter-sheet[open]")?.close(); // so the confirmation is visible
    download(single ? `${v0.id}.ics` : `mpc-deadlines-${list.length}-venues.ics`, ics);
    closePop();
    toast(`Calendar file downloaded (${single ? v0.title : `${list.length} venues`})`);
  });
  const sub = $(".js-sub-venue", el);
  if (sub) sub.addEventListener("click", () => { copy(`${location.origin}${BASE}/calendar/venue/${v0.id}.ics`, "Subscription URL copied"); closePop(); });
  showPop(trigger, el);
}

/* --------------------------------------------------------------- sharing */
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const srcDate = (iso) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
function shareText(v) {
  const st = v._st || statusOf(v, Date.now());
  const t = st.nx ? st.nx.t : null;
  if (t) {
    const d = new Date(t.utc);
    const what = st.nx.kind === "abstract" ? "abstract deadline" : "deadline";
    const mine = tzMode === "local" ? "your time" : zoneLabel(d);
    return `${v.title} ${what}: ${srcDate(t.date)} ${t.time} ${t.zone} (${fmt("day").format(d)}, ${fmt("time").format(d)} ${mine})`;
  }
  return `${v.title}${v.event_text ? ` · ${v.event_text}` : ""}${v.place ? ` · ${v.place}` : ""}`;
}
function sharePopover(trigger) {
  const v = byId.get(trigger.dataset.id);
  if (!v) return;
  const url = `${SITE}${BASE}/venue/${v.id}/`;
  const deep = `${location.origin}${BASE}/#${v.id}`;
  const text = shareText(v);
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    navigator.share({ title: v.title, text, url }).catch(() => {});
    return;
  }
  const enc = encodeURIComponent;
  const items = [
    ["copy", "i-link", "Copy link", null],
    ["copytext", "i-copy", "Copy text with link", null],
    ["x", "i-xlogo", "Post on X", `https://x.com/intent/post?text=${enc(text)}&url=${enc(url)}`],
    ["li", "i-linkedin", "Share on LinkedIn", `https://www.linkedin.com/sharing/share-offsite/?url=${enc(url)}`],
    ["bsky", "i-bluesky", "Post on Bluesky", `https://bsky.app/intent/compose?text=${enc(`${text} ${url}`)}`],
    ["masto", "i-mastodon", "Post on Mastodon…", null],
    ["mail", "i-mail", "Email", `mailto:?subject=${enc(`${v.title} deadline`)}&body=${enc(`${text}\n\n${url}`)}`],
  ];
  const el = document.createElement("div");
  el.className = "pop";
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", `Share ${v.title}`);
  el.innerHTML = `<div class="pop-preview" aria-hidden="true">${escapeHTML(text)}\n${escapeHTML(url)}</div>` + items.map(([k, ic, label, href]) =>
    href ? `<a role="menuitem" class="pop-item" data-k="${k}" href="${escapeHTML(href)}" target="_blank" rel="noopener" tabindex="-1"><svg class="ic" aria-hidden="true"><use href="#${ic}"/></svg>${label}</a>`
         : `<button role="menuitem" type="button" class="pop-item" data-k="${k}" tabindex="-1"><svg class="ic" aria-hidden="true"><use href="#${ic}"/></svg>${label}</button>`
  ).join("");
  el.addEventListener("click", (e) => {
    const it = e.target.closest("[data-k]");
    if (!it) return;
    const k = it.dataset.k;
    if (k === "copy") { copy(deep, "Link copied"); closePop(); }
    else if (k === "copytext") { copy(`${text}\n${url}`, "Text and link copied"); closePop(); }
    else if (k === "masto") {
      const prev = store.get("mpc:mastodon", "");
      const inst = (window.prompt("Your Mastodon instance (e.g. mastodon.social)", prev) || "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      if (inst && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(inst)) {
        store.set("mpc:mastodon", inst);
        window.open(`https://${inst}/share?text=${enc(`${text} ${url}`)}`, "_blank", "noopener");
      }
      closePop();
    } else closePop(false);
  });
  showPop(trigger, el);
}

/* "More" menu on phone cards: share, edit and selecting for export. */
function morePopover(trigger) {
  const id = trigger.dataset.id;
  const edit = $(".js-edit", els.get(id));
  const item = (k, ic, label) => `<button role="menuitem" type="button" class="pop-item" data-k="${k}" tabindex="-1"><svg class="ic" aria-hidden="true"><use href="#${ic}"/></svg>${label}</button>`;
  const el = document.createElement("div");
  el.className = "pop";
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", `More for ${byId.get(id)?.title || id}`);
  el.innerHTML = item("share", "i-share", "Share") +
    `<a role="menuitem" class="pop-item" data-k="edit" href="${escapeHTML(edit.href)}" target="_blank" rel="noopener" tabindex="-1"><svg class="ic" aria-hidden="true"><use href="#i-edit"/></svg>Suggest an edit</a>` +
    ($("#bulkbar") ? item("select", "i-check", selected.has(id) ? "Deselect" : "Select for calendar export") : "");
  el.addEventListener("click", (e) => {
    const k = e.target.closest("[data-k]")?.dataset.k;
    if (!k) return;
    closePop(k !== "edit");
    if (k === "share") sharePopover(trigger);
    if (k === "select") setSelected(id, !selected.has(id));
  });
  showPop(trigger, el);
}

/* ---------------------------------------------------------------- dialogs */
function initSubscribe() {
  const dlg = $("#subscribe");
  const btn = $("#open-subscribe");
  if (!dlg || !btn) return;
  const abs = (p) => `${location.origin}${BASE}${p}`;
  $$(".feed-url", dlg).forEach((c) => { c.textContent = abs(c.dataset.path); });
  $$(".js-webcal", dlg).forEach((a) => { if (location.protocol === "https:") a.href = `webcal://${location.host}${BASE}${a.dataset.path}`; });
  $$(".js-gcal-sub", dlg).forEach((a) => { a.href = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(`webcal://${location.host}${BASE}${a.dataset.path}`)}`; });
  dlg.addEventListener("click", (e) => {
    const b = e.target.closest(".js-copy-feed");
    if (b) copy(abs(b.dataset.path), "Subscription URL copied");
    if (e.target === dlg) dlg.close();
  });
  btn.addEventListener("click", () => dlg.showModal());
  dlg.addEventListener("close", () => btn.focus());
}

function syncTzSelect() {
  const sel = $("#tz-select");
  if (!sel) return;
  let opt = $$("option", sel).find((o) => o.value === tzMode);
  if (!opt) {
    opt = new Option(tzMode.replace(/_/g, " "), tzMode);
    sel.insertBefore(opt, sel.lastElementChild);
  }
  sel.value = tzMode;
  // Other page scripts (the planner) read the active zone from here.
  document.documentElement.dataset.tz = tzId();
  document.documentElement.dataset.tzMode = tzMode;
}
function initTz() {
  const sel = $("#tz-select");
  if (!sel) return;
  tzMode = store.get("mpc:tz", "local");
  if (!(tzMode === "local" || tzMode === "AoE" || tzMode === "UTC" || validTz(tzMode))) tzMode = "local";
  const city = LOCAL_TZ.split("/").pop().replace(/_/g, " ");
  sel.options[0].textContent = innerWidth < 640 ? "Local" : `Local · ${city}`;
  sel.options[0].title = `Local time (${LOCAL_TZ})`;
  const ensure = syncTzSelect;
  ensure();
  const dlg = $("#tz-dialog"), input = $("#tz-input"), err = $("#tz-err");
  const set = (mode) => {
    tzMode = mode;
    fmtCache.clear();
    store.set("mpc:tz", mode);
    ensure();
    if (els.size) { renderTimes(); applyAll(); }
    document.dispatchEvent(new CustomEvent("mpc:tzchange"));
    const live = $("#status-live") || $("#pl-live");
    if (live) live.textContent = `Times now shown in ${mode === "local" ? `local time (${LOCAL_TZ})` : mode}`;
  };
  sel.addEventListener("change", () => {
    if (sel.value !== "custom") { set(sel.value); return; }
    sel.value = tzMode;
    if (!dlg) return;
    const dl = $("#tz-options");
    if (!dl.childElementCount && Intl.supportedValuesOf) {
      dl.innerHTML = Intl.supportedValuesOf("timeZone").map((z) => `<option value="${z}"></option>`).join("");
    }
    input.value = ""; err.hidden = true;
    dlg.showModal();
    input.focus();
  });
  dlg?.addEventListener("close", () => {
    if (dlg.returnValue === "ok") {
      const z = input.value.trim();
      if (validTz(z)) set(z);
    }
    sel.focus();
  });
  $("#tz-ok")?.addEventListener("click", (e) => {
    if (!validTz(input.value.trim())) { e.preventDefault(); err.hidden = false; input.focus(); }
  });
}

/* -------------------------------------------------------------- deep link */
function goTo(id, { pulse = true } = {}) {
  const el = els.get(id);
  if (!el) return false;
  if (state.view !== "list") { state.view = "list"; syncForm(); }
  const v = byId.get(id);
  if (v && !matches(v, Date.now())) {
    clearFilters();
    toast(`Filters cleared to show ${v.title}`);
  } else applyAll();
  const yearBox = el.closest("details");
  if (yearBox) yearBox.open = true;
  el.setAttribute("tabindex", "-1");
  el.scrollIntoView({ block: "center", behavior: reduceMotion.matches ? "auto" : "smooth" });
  el.focus({ preventScroll: true });
  if (pulse) {
    el.classList.remove("is-target");
    void el.offsetWidth;
    el.classList.add("is-target");
    setTimeout(() => el.classList.remove("is-target"), 3000);
  }
  return true;
}
function handleHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (id && byId.has(id)) goTo(id);
}

/* ------------------------------------------------------------------ init */
function bind() {
  const f = $("#filters");
  if (f) {
    let tq;
    $("#q").addEventListener("input", (e) => {
      clearTimeout(tq);
      tq = setTimeout(() => {
        state.q = e.target.value.trim();
        applyAll();
        if (narrow.matches && (state.q || isPinned())) { pinSearch(true); scrollToResults(); }
      }, 80);
    });
    f.addEventListener("change", (e) => {
      const i = e.target;
      if (i.dataset.tag) { if (i.checked) state[i.name].add(i.value); else state[i.name].delete(i.value); }
      else if (i.name === "within") state.within = i.checked;
      else if (i.name === "open") state.open = i.checked;
      else if (i.name === "abstract") state.abstract = i.checked;
      else if (i.name === "starred") state.starred = i.checked;
      else if (i.name === "past") state.past = i.checked ? "hide" : "show";
      else return;
      applyAll();
    });
    $("#clear-filters").addEventListener("click", () => clearFilters());
    $("#empty-clear")?.addEventListener("click", () => clearFilters());
    $("#export-starred")?.addEventListener("click", (e) => { e.currentTarget.dataset.scope = "starred"; calPopover(e.currentTarget); });
  }
  $$(".sort-btn").forEach((b) => b.addEventListener("click", () => { state.sort = b.dataset.sort; tableSort = tableSortFor(state.sort); syncForm(); applyAll(); }));
  $$(".view-btn").forEach((b) => b.addEventListener("click", () => { state.view = b.dataset.view; syncForm(); applyAll(); }));
  $("#active")?.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const { k, s } = b.dataset;
    if (k === "all") { clearFilters(); (narrow.matches ? $("#summary") : $("#q")).focus({ preventScroll: true }); return; }
    if (k === "q") state.q = "";
    else if (GROUPS.includes(k)) state[k].delete(s);
    else if (k === "past") state.past = "show";
    else state[k] = false;
    syncForm();
    applyAll();
    $("#summary")?.focus?.();
  });
  $("#view-table")?.addEventListener("click", (e) => {
    const b = e.target.closest("th button");
    if (!b) return;
    const key = b.dataset.key;
    tableSort = { key, dir: tableSort.key === key ? -tableSort.dir : 1 };
    if (key === "next" || key === "event") state.sort = key === "event" ? "event" : "deadline";
    syncForm();
    applyAll();
    $(`#view-table th button[data-key="${key}"]`)?.focus();
  });

  document.addEventListener("click", (e) => {
    const cal = e.target.closest(".js-cal");
    if (cal) {
      if (openPop && openPop.trigger === cal) { closePop(); return; }
      calPopover(cal); return;
    }
    const sh = e.target.closest(".js-share");
    if (sh) {
      if (openPop && openPop.trigger === sh) { closePop(); return; }
      sharePopover(sh); return;
    }
    const more = e.target.closest(".js-more");
    if (more) {
      if (openPop && openPop.trigger === more) closePop(); else morePopover(more);
      return;
    }
    const star = e.target.closest(".js-star");
    if (star) {
      const id = star.dataset.id;
      if (starred.has(id)) starred.delete(id); else starred.add(id);
      store.set("mpc:starred", [...starred]);
      renderStars();
      toast(starred.has(id) ? `${byId.get(id)?.title || id} starred` : "Removed from starred");
      if (state.starred) applyAll();
      return;
    }
    const jump = e.target.closest("a.js-jump");
    if (jump) {
      const id = jump.getAttribute("href").slice(1);
      if (els.has(id)) {
        e.preventDefault();
        history.pushState(null, "", `${location.pathname}${location.search}#${id}`);
        goTo(id);
      }
    }
  });
  document.addEventListener("change", (e) => {
    const c = e.target.closest(".js-select");
    if (c) setSelected(c.value, c.checked);
  });
  $("#bulk-clear")?.addEventListener("click", () => { [...selected].forEach((id) => setSelected(id, false)); });

  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      if (!/INPUT|TEXTAREA|SELECT/.test(tag) && $("#q")) { e.preventDefault(); openSearch(); }
    }
  });
  window.addEventListener("hashchange", handleHash);
  reduceMotion.addEventListener?.("change", () => {});
}

let lastMinute = 0;
function tick() {
  const now = Date.now();
  const minute = Math.floor(now / 60000);
  if (minute !== lastMinute) { lastMinute = minute; if (initialised) renderTimes(); }
  let changed = false;
  for (const v of venues) {
    v._st = statusOf(v, now);
    if (lastStatus.get(v.id) !== v._st.s) changed = true;
  }
  if (changed) { applyAll(); return; }
  for (const v of venues) if (v._st.nx && !els.get(v.id)?.hidden) renderEntry(v, now);
  if (state.view === "table") {
    $$("#view-table [data-count]").forEach((td) => {
      const v = byId.get(td.dataset.count);
      if (v && v._st.nx) td.textContent = countdown(v._st.left);
    });
  }
}

/* GitHub star count for the intro button. The build writes the count into the
   page; the browser only asks the API when that number is missing or more than
   3 days old. Results (and failures) are cached so a visitor on a shared,
   rate-limited IP (60 unauthenticated requests/hour) doesn't retry every load. */
async function initStar() {
  const btn = $("#gh-star");
  if (!btn) return;
  // The accessible name is built from visible text plus sr-only words
  // ("Star MPC Deadlines Hub on GitHub – 30 stars"), so it contains what sighted
  // and voice-control users see: "Star 30".
  const out = btn.querySelector(".gh-count");
  const show = (n) => {
    btn.querySelector(".gh-n").textContent = n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, "")}k` : String(n);
    btn.querySelector(".gh-unit").textContent = n === 1 ? " star" : " stars";
    out.hidden = false;
  };
  const now = Date.now();
  const baked = Number(btn.dataset.stars) || 0;
  const builtAt = Number(btn.dataset.built) * 1000 || 0;
  const key = "mpc:stars";
  const hit = store.get(key, null);
  const best = Math.max(baked, hit?.n || 0);
  if (best) show(best);
  if (baked && now - builtAt < 3 * 86400e3) return;
  if (hit && now - hit.at < (hit.n ? 6 : 1) * 3600e3) return;
  try {
    const res = await fetch(`https://api.github.com/repos/${btn.dataset.repo}`, { headers: { Accept: "application/vnd.github+json" } });
    const n = res.ok ? (await res.json()).stargazers_count : null;
    if (typeof n !== "number") throw new Error(String(res.status));
    store.set(key, { n, at: now });
    show(n);
  } catch {
    store.set(key, { n: hit?.n || 0, at: now }); // back off for an hour
  }
}

async function main() {
  initTheme();
  initStar();
  $$(".venue").forEach((el) => els.set(el.dataset.id, el));
  if (!els.size) {
    if ($("[data-planner]")) initTz(); // the planner renders its own content
    return;
  }
  foldFromPage();
  readFilterMeta();
  initTz();
  let data;
  try {
    const res = await fetch(`${BASE}/data/venues.json`, { cache: "no-cache" });
    data = await res.json();
  } catch {
    return; // server-rendered page stays usable
  }
  venues = data.venues.filter((v) => els.has(v.id));
  for (const v of venues) byId.set(v.id, v);

  const onHome = !!$("#filters");
  if (onHome) {
    const hadParams = readURL();
    if (!hadParams) migrateLegacy();
    syncForm();
    initPhoneSearch();
    $("#archive-groups .archive-year[data-year='build']")?.remove();
    initSubscribe();
  }
  bind();
  renderStars();
  renderTimes();
  if (onHome) applyAll();
  else {
    const now = Date.now();
    for (const v of venues) { v._st = statusOf(v, now); renderEntry(v, now); }
  }
  initialised = true;
  if (onHome) handleHash();
  setInterval(() => {
    if (onHome) tick();
    else {
      const now = Date.now();
      for (const v of venues) { v._st = statusOf(v, now); renderEntry(v, now); }
      const minute = Math.floor(now / 60000);
      if (minute !== lastMinute) { lastMinute = minute; renderTimes(); }
    }
  }, 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && onHome) applyAll(); });
}

main();
