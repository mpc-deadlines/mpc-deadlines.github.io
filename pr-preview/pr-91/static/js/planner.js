/* Submission planner (/planner/).
 * Given the venue a paper goes to, lists the venues still reachable after each
 * decision it makes (early reject, notification). Runs on /data/venues.json.
 *
 * Rules:
 * - Never suggest the same venue again in the same year (its other rounds and
 *   tracks included). Next year's edition is fine.
 * - Options start at a decision, plus the chosen time to revise.
 * - Each venue series (name + type) also gets an estimated next edition: the
 *   latest edition's dates moved forward a year, until the real CFP is listed.
 * - Date-only decisions (notification, early reject) end at 23:59 AoE.
 */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const BASE = document.documentElement.dataset.base || "";
const DAY = 86400000;
const MONTH = 30.44 * DAY;
const RANK = { COREAS: 0, COREA: 1, COREB: 2, COREC: 3 };
const DEFAULT_TYPES = ["CNF", "WK", "JRN"];
const SHOW = 10; // options shown per decision before "Show all"

/* ---------------------------------------------------------------- helpers */
export const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export const cutoff = (t) => Date.parse(t.utc) + (t.time && t.time.endsWith(":59") ? 59000 : 0);
export const endOfDay = (d) => Date.parse(`${d}T23:59:59-12:00`); // the date's last moment anywhere on Earth (AoE)
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// A track gets "(Poster track)" only when its name matches its parent's.
const PARENTS = new Map();
const title = (v) => {
  const p = v.parent && PARENTS.get(v.parent);
  return p && norm(p.name) === norm(v.name) ? `${v.title} (${v.type.short} track)` : v.title;
};

// First submission step of a round: the abstract if there is one, else the paper.
export function roundOpen(r) {
  const t = r.abstract || r.paper;
  return t ? { t, kind: r.abstract ? "abstract" : "paper", at: cutoff(t) } : null;
}

function shiftISO(iso, k) {
  const d = new Date(iso);
  d.setUTCFullYear(d.getUTCFullYear() + k);
  return d.toISOString().replace(".000Z", "Z");
}
function shiftDate(day, k) {
  const [y, m, d] = day.split("-").map(Number);
  const out = new Date(Date.UTC(y + k, m - 1, d));
  if (out.getUTCMonth() !== m - 1) out.setUTCDate(0); // 29 Feb → 28 Feb
  return out.toISOString().slice(0, 10);
}
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function rangeLabel(a, b) {
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  if (a === b) return `${da} ${MON[ma - 1]} ${ya}`;
  if (ya === yb && ma === mb) return `${da}–${db} ${MON[ma - 1]} ${ya}`;
  if (ya === yb) return `${da} ${MON[ma - 1]} – ${db} ${MON[mb - 1]} ${ya}`;
  return `${da} ${MON[ma - 1]} ${ya} – ${db} ${MON[mb - 1]} ${yb}`;
}

/* ---------------------------------------------------------------- catalog */
export const seriesKey = (v) => `${norm(v.name)}|${v.type.tag}`;

// The latest edition with every date moved forward a year.
export function estimateNext(v) {
  const k = 1;
  const t = (x) => x && { ...x, utc: shiftISO(x.utc, k), date: shiftDate(x.date, k), local: x.local && `${shiftDate(x.local.slice(0, 10), k)}${x.local.slice(10)}` };
  const d = (x) => x && (x.date ? { ...x, date: shiftDate(x.date, k), label: rangeLabel(shiftDate(x.date, k), shiftDate(x.date, k)) }
    : { ...x, start: shiftDate(x.start, k), end: shiftDate(x.end, k), label: rangeLabel(shiftDate(x.start, k), shiftDate(x.end, k)) });
  const year = v.year + k;
  return {
    ...v,
    id: `${v.id}~est`,
    year,
    title: `${v.name} ${year}`,
    rounds: v.rounds.map((r) => ({
      ...r, abstract: t(r.abstract), paper: t(r.paper), extended_from: undefined,
      early_reject: d(r.early_reject), notification: d(r.notification), rebuttal: d(r.rebuttal),
    })),
    event: v.event && { ...v.event, start: shiftDate(v.event.start, k), end: shiftDate(v.event.end, k), label: rangeLabel(shiftDate(v.event.start, k), shiftDate(v.event.end, k)) },
    estimatedFrom: v,
  };
}

// Real editions, plus one estimated next edition per series.
export function buildCatalog(venues) {
  const latest = new Map();
  for (const v of venues) {
    const key = seriesKey(v);
    if (!latest.has(key) || latest.get(key).year < v.year) latest.set(key, v);
  }
  const out = venues.map((v) => ({ v, key: seriesKey(v) }));
  for (const [key, v] of latest) {
    if (!v.rolling && v.rounds.some((r) => r.paper)) out.push({ v: estimateNext(v), key });
  }
  return out;
}

/* ---------------------------------------------------------------- options */
// Same venue in the same year (any round or track) is never an option.
export function blockedBy(start) {
  const n = norm(start.name), y = start.year;
  const ids = new Set([start.id, start.parent].filter(Boolean));
  return (v) => (norm(v.name) === n && v.year === y) || ids.has(v.id) || (v.parent && ids.has(v.parent));
}

export function passes(v, start, opts) {
  if (!opts.types.includes(v.type.tag)) return false;
  if (opts.core) {
    if (!v.core || RANK[v.core.tag] === undefined || RANK[v.core.tag] > RANK[opts.core]) return false;
  }
  if (opts.related && start.domains.length) {
    const mine = new Set(start.domains.map((d) => d.tag));
    if (!v.domains.some((d) => mine.has(d.tag))) return false;
  }
  return true;
}

// Venues whose next submission step falls between decision + buffer and the horizon.
export function optionsAfter(decision, start, opts, catalog, now) {
  const lo = Math.max(decision + opts.buffer * DAY, now);
  const hi = decision + opts.horizon * MONTH;
  const blocked = blockedBy(start);
  const best = new Map();
  for (const { v, key } of catalog) {
    if (v.rolling || blocked(v) || !passes(v, start, opts)) continue;
    for (const r of v.rounds) {
      const o = roundOpen(r);
      if (!o || o.at < lo || o.at > hi) continue;
      const cur = best.get(key);
      if (!cur || o.at < cur.at) best.set(key, { v, r, ...o, slack: Math.floor((o.at - decision) / DAY) });
      break; // rounds are chronological: the first that fits is this edition's earliest
    }
  }
  return [...best.values()].sort((a, b) => a.at - b.at || a.v.title.localeCompare(b.v.title));
}

export function rollingOptions(start, opts, catalog) {
  const blocked = blockedBy(start);
  return catalog.filter(({ v }) => v.rolling && !v.estimatedFrom && !blocked(v) && passes(v, start, opts)).map(({ v }) => v);
}

// The decisions a round makes, in date order.
export function decisionsOf(r) {
  const out = [];
  if (r.early_reject?.date) out.push({ key: "early", label: "If rejected early", date: r.early_reject.date, at: endOfDay(r.early_reject.date) });
  if (r.notification?.date) out.push({ key: "notify", label: "If rejected at notification", date: r.notification.date, at: endOfDay(r.notification.date) });
  return out;
}

// A round can be planned while its paper deadline or its notification is ahead.
export function plannable(r, now) {
  return (r.paper && cutoff(r.paper) > now) || (r.notification?.date && endOfDay(r.notification.date) > now);
}

/* ------------------------------------------------------------- formatting */
function tzId() { return document.documentElement.dataset.tz || Intl.DateTimeFormat().resolvedOptions().timeZone; }
function tzLabel(d) {
  const mode = document.documentElement.dataset.tzMode;
  if (mode === "AoE") return "AoE";
  if (mode === "UTC") return "UTC";
  const p = new Intl.DateTimeFormat("en-GB", { timeZoneName: "short", timeZone: tzId() }).formatToParts(d).find((x) => x.type === "timeZoneName");
  return p ? p.value : tzId();
}
const fmtDay = (ms) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: tzId() }).format(ms).replace(",", "");
const fmtTime = (ms) => `${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tzId() }).format(ms)} ${tzLabel(new Date(ms))}`;
const shortDate = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fmtDate = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(",", "");
const KIND = { abstract: "Abstract", paper: "Paper" };

/* -------------------------------------------------------------- rendering */
function venueHref(v) {
  const real = v.estimatedFrom || v;
  return `${BASE}/venue/${real.id}/`;
}
function badges(v) {
  const b = [`<li class="b b-type">${esc(v.type.short)}</li>`];
  if (v.core) b.push(`<li class="b b-core"><span class="b-k">CORE</span> ${esc(v.core.short)}</li>`);
  if (v.estimatedFrom) b.push(`<li class="b b-status" title="Dates from ${esc(v.estimatedFrom.title)}, moved forward a year">Estimated</li>`);
  else if (v.expected === "EXP") b.push(`<li class="b b-status" title="Dates follow the previous edition">Expected</li>`);
  else if (v.expected === "EXPCFP") b.push(`<li class="b b-status" title="Event confirmed; the call for papers is not out yet">CFP pending</li>`);
  return `<ul class="v-badges pl-badges" aria-label="Classification">${b.join("")}</ul>`;
}
function slackOf(days) {
  const s = days < 30 ? "tight" : days < 75 ? "ok" : "roomy";
  return `<span class="pl-slack" data-s="${s}"><b>${days}</b> days<span class="sr-only"> after the decision</span></span>`;
}
function eventLine(v) {
  const bits = [];
  if (v.event) bits.push(v.event.label);
  if (v.place) bits.push(v.place);
  return bits.length ? `<p class="pl-sub">${esc(bits.join(" · "))}</p>` : "";
}

export function optionRow(o, hidden = false) {
  const v = o.v;
  const est = v.estimatedFrom ? `<span class="sr-only"> (estimated from ${esc(v.estimatedFrom.title)})</span>` : "";
  const round = v.rounds.length > 1 ? ` · round ${o.r.n}` : "";
  return `<li class="pl-opt" data-id="${esc(v.id)}" data-at="${o.at}"${hidden ? " hidden" : ""}>
    <div class="pl-when"><time class="pl-date" datetime="${new Date(o.at).toISOString()}">${esc(fmtDay(o.at))}</time><span class="pl-time">${esc(fmtTime(o.at))}</span><span class="pl-time">${KIND[o.kind]}${round}</span></div>
    <div class="pl-main"><a class="pl-name" href="${venueHref(v)}">${esc(title(v))}</a>${est}${badges(v)}${eventLine(v)}</div>
    ${slackOf(o.slack)}
  </li>`;
}

function startCard(v, r) {
  const rows = [];
  const add = (k, val) => rows.push(`<div class="pl-kv"><dt>${k}</dt><dd>${val}</dd></div>`);
  if (r.abstract) add("Abstract", `<time>${esc(fmtDay(cutoff(r.abstract)))}, ${esc(fmtTime(cutoff(r.abstract)))}</time>`);
  if (r.paper) add("Paper", `<time>${esc(fmtDay(cutoff(r.paper)))}, ${esc(fmtTime(cutoff(r.paper)))}</time>`);
  if (r.rebuttal) add("Rebuttal", esc(r.rebuttal.label));
  if (r.early_reject) add("Early reject", esc(fmtDate(r.early_reject.date)));
  if (r.notification) add("Notification", esc(fmtDate(r.notification.date)));
  if (v.event) add("Event", esc(v.event.label + (v.place ? ` · ${v.place}` : "")));
  const round = v.rounds.length > 1 ? `<span class="pl-round">Round ${r.n} of ${v.rounds.length}</span>` : "";
  return `<div class="pl-card">
    <div class="pl-card-h"><a class="pl-name" href="${venueHref(v)}">${esc(title(v))}</a>${round}</div>
    ${badges(v)}
    <dl class="pl-kvs">${rows.join("")}</dl>
  </div>`;
}

export function planHTML(v, r, opts, catalog, now) {
  const steps = [];
  const counts = [];
  for (const d of decisionsOf(r)) {
    const head = `<h2 class="pl-h2"><span class="pl-k">${d.label}</span> <time datetime="${d.date}">${esc(fmtDate(d.date))}</time></h2>`;
    if (d.at < now) {
      steps.push(`<li class="pl-step is-past" data-k="${d.key}">${head}<p class="pl-step-sub">This decision has already been made.</p></li>`);
      continue;
    }
    const opt = optionsAfter(d.at, v, opts, catalog, now);
    counts.push(`${opt.length} after ${d.key === "early" ? "early reject" : "notification"}`);
    const from = fmtDate(new Date(d.at + opts.buffer * DAY).toISOString().slice(0, 10));
    const to = fmtDate(new Date(d.at + opts.horizon * MONTH).toISOString().slice(0, 10));
    const sub = `<p class="pl-step-sub">${opt.length} ${opt.length === 1 ? "venue" : "venues"} with a deadline between ${esc(from)} and ${esc(to)}</p>`;
    const listId = `pl-list-${d.key}`;
    const more = opt.length > SHOW
      ? `<button type="button" class="btn-sm pl-more" aria-expanded="false" aria-controls="${listId}">Show all ${opt.length}</button>`
      : "";
    const list = opt.length
      ? `<ul class="pl-opts" id="${listId}">${opt.map((o, i) => optionRow(o, i >= SHOW)).join("")}</ul>${more}`
      : `<p class="empty pl-empty">No matching venue has a deadline in this window. Try looking further ahead, or loosen the filters.</p>`;
    steps.push(`<li class="pl-step" data-k="${d.key}">${head}${sub}${list}</li>`);
  }
  if (!decisionsOf(r).length) {
    steps.push(`<li class="pl-step" data-k="notify"><h2 class="pl-h2"><span class="pl-k">If rejected</span></h2><p class="pl-step-sub">This venue hasn't announced a notification date yet, so the planner can't place the decision. Check back once it is listed.</p></li>`);
  }
  steps.push(`<li class="pl-step" data-k="accepted"><h2 class="pl-h2"><span class="pl-k">If accepted</span>${v.event ? ` <time datetime="${v.event.start}">${esc(v.event.label)}</time>` : ""}</h2><p class="pl-step-sub">${v.event ? `Present it at ${esc(title(v))}${v.place ? ` in ${esc(v.place)}` : ""}.` : "Event dates are not listed yet."}</p></li>`);

  const rolling = rollingOptions(v, opts, catalog);
  const roll = rolling.length
    ? `<section class="pl-rolling" aria-labelledby="pl-roll-h"><h2 class="pl-h2" id="pl-roll-h"><span class="pl-k">Open all year</span></h2><p class="pl-step-sub">Journals that take submissions at any time.</p><ul class="pl-roll">${rolling.map((j) => `<li><a href="${venueHref(j)}">${esc(j.name)}</a> <span class="pl-sub-inline">${esc(j.description || "")}</span></li>`).join("")}</ul></section>`
    : "";

  return {
    html: `<section class="pl-start" aria-labelledby="pl-start-h"><h2 class="pl-h2" id="pl-start-h"><span class="pl-k">Your submission</span></h2>${startCard(v, r)}</section>
      <ol class="pl-steps">${steps.join("")}</ol>${roll}`,
    summary: counts.join(", "),
  };
}

/* ------------------------------------------------------------------- page */
async function main() {
  const root = $("[data-planner]");
  if (!root) return;
  const out = $("#pl-out"), live = $("#pl-live");
  const sel = $("#pl-venue"), rsel = $("#pl-round"), rwrap = $("#pl-round-wrap");
  const form = $("#pl-form");

  let data;
  try {
    data = await (await fetch(`${BASE}/data/venues.json`, { cache: "no-cache" })).json();
  } catch {
    out.innerHTML = `<p class="empty">Couldn't load the venue data. Reload the page to try again.</p>`;
    return;
  }
  const venues = data.venues;
  const byId = new Map(venues.map((v) => [v.id, v]));
  for (const v of venues) PARENTS.set(v.id, v);
  const catalog = buildCatalog(venues);
  const now = () => Date.now();

  // Venue choices: deadline ahead, then under review (notification ahead).
  const t0 = now();
  const nextOpen = (v) => Math.min(...v.rounds.map((r) => (r.paper && cutoff(r.paper) > t0 ? roundOpen(r).at : Infinity)));
  const nextNote = (v) => Math.min(...v.rounds.map((r) => (r.notification?.date && endOfDay(r.notification.date) > t0 ? endOfDay(r.notification.date) : Infinity)));
  const ahead = venues.filter((v) => !v.rolling && nextOpen(v) < Infinity).sort((a, b) => nextOpen(a) - nextOpen(b));
  const review = venues.filter((v) => !v.rolling && nextOpen(v) === Infinity && nextNote(v) < Infinity).sort((a, b) => nextNote(a) - nextNote(b));
  const optHTML = (v, when) => `<option value="${esc(v.id)}">${esc(title(v))} · ${esc(when)}</option>`;
  const short = (ms) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  sel.insertAdjacentHTML("beforeend",
    `<optgroup label="Deadline ahead">${ahead.map((v) => optHTML(v, `due ${short(nextOpen(v))}`)).join("")}</optgroup>` +
    (review.length ? `<optgroup label="Under review now">${review.map((v) => optHTML(v, `decision ${short(nextNote(v))}`)).join("")}</optgroup>` : ""));

  // State from the URL.
  const p = new URLSearchParams(location.search);
  const want = p.get("v");
  if (want && byId.has(want) && !sel.querySelector(`option[value="${CSS.escape(want)}"]`)) {
    const v = byId.get(want);
    sel.insertAdjacentHTML("beforeend", `<optgroup label="Closed">${optHTML(v, "closed")}</optgroup>`);
  }
  if (want && byId.has(want)) sel.value = want;
  if (p.get("buffer")) $("#pl-buffer").value = p.get("buffer");
  if (p.get("horizon")) $("#pl-horizon").value = p.get("horizon");
  if (p.get("core") !== null) $("#pl-core").value = p.get("core") || "";
  if (p.get("types")) {
    const ts = p.get("types").split(",");
    $$("input[name=types]").forEach((i) => { i.checked = ts.includes(i.value); });
  }
  if (p.get("related") === "0") $("#pl-related").checked = false;

  const fillRounds = (keep) => {
    const v = byId.get(sel.value);
    if (!v || v.rounds.length < 2) { rwrap.hidden = true; rsel.innerHTML = ""; return; }
    const t = now();
    const rounds = v.rounds.filter((r) => plannable(r, t));
    const list = rounds.length ? rounds : v.rounds;
    rsel.innerHTML = list.map((r) => `<option value="${r.n}">Round ${r.n}${r.paper ? ` · paper ${esc(shortDate(r.paper.date))}` : ""}</option>`).join("");
    if (keep && list.some((r) => String(r.n) === keep)) rsel.value = keep;
    rwrap.hidden = false;
  };
  fillRounds(p.get("r"));

  const readOpts = () => ({
    buffer: Number($("#pl-buffer").value) || 14,
    horizon: Number($("#pl-horizon").value) || 6,
    core: $("#pl-core").value,
    types: $$("input[name=types]:checked").map((i) => i.value),
    related: $("#pl-related").checked,
  });
  const writeURL = (opts) => {
    const q = new URLSearchParams();
    if (sel.value) q.set("v", sel.value);
    if (!rwrap.hidden && rsel.value) q.set("r", rsel.value);
    if (opts.buffer !== 14) q.set("buffer", opts.buffer);
    if (opts.horizon !== 6) q.set("horizon", opts.horizon);
    if (opts.core) q.set("core", opts.core);
    if (opts.types.join(",") !== DEFAULT_TYPES.join(",")) q.set("types", opts.types.join(","));
    if (!opts.related) q.set("related", "0");
    const qs = q.toString().replace(/%2C/g, ",");
    history.replaceState(null, "", `${location.pathname}${qs ? `?${qs}` : ""}`);
  };

  const render = (announce) => {
    const opts = readOpts();
    writeURL(opts);
    const v = byId.get(sel.value);
    if (!v) {
      out.innerHTML = `<p class="empty">Choose a venue to see your options.</p>`;
      return;
    }
    const r = (!rwrap.hidden && v.rounds.find((x) => String(x.n) === rsel.value)) || v.rounds.find((x) => plannable(x, now())) || v.rounds[0];
    if (!r) { out.innerHTML = `<p class="empty">${esc(title(v))} has no deadlines listed.</p>`; return; }
    const { html, summary } = planHTML(v, r, opts, catalog, now());
    out.innerHTML = html;
    if (announce) live.textContent = `Plan for ${title(v)}${summary ? `: ${summary}` : ""}.`;
  };

  sel.addEventListener("change", () => { fillRounds(); render(true); });
  form.addEventListener("change", (e) => { if (e.target !== sel) render(true); });
  form.addEventListener("submit", (e) => e.preventDefault());
  out.addEventListener("click", (e) => {
    const btn = e.target.closest(".pl-more");
    if (!btn) return;
    const list = document.getElementById(btn.getAttribute("aria-controls"));
    const open = btn.getAttribute("aria-expanded") !== "true";
    $$(".pl-opt", list).forEach((li, i) => { if (i >= SHOW) li.hidden = !open; });
    btn.setAttribute("aria-expanded", String(open));
    btn.textContent = open ? "Show fewer" : `Show all ${list.children.length}`;
    if (open) $$(".pl-opt", list)[SHOW]?.querySelector("a")?.focus();
  });
  document.addEventListener("mpc:tzchange", () => render(false));
  render(false);
}

main();
