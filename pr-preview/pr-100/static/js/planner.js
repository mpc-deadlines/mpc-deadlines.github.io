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

import { buildICS, KIND_LABEL } from "./cal.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const BASE = document.documentElement.dataset.base || "";
const SITE = "https://mpc-deadlines.github.io";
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

// What is due next in a round: once the abstract deadline passes, that is the paper.
export function nextStep(r, now = Date.now()) {
  const o = roundOpen(r);
  if (o && o.kind === "abstract" && o.at <= now && r.paper && cutoff(r.paper) > now) return { t: r.paper, kind: "paper", at: cutoff(r.paper) };
  return o;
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
    milestones: [],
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
// Takes one venue or every venue already in the plan.
export function blockedBy(avoid) {
  const tests = (Array.isArray(avoid) ? avoid : [avoid]).map((s) => {
    const n = norm(s.name), y = s.year;
    const ids = new Set([s.id, s.parent, s.estimatedFrom?.id].filter(Boolean));
    return (v) => (norm(v.name) === n && v.year === y) || ids.has(v.id) || (v.parent && ids.has(v.parent));
  });
  return (v) => tests.some((t) => t(v));
}

// SoK, position and industry mark a kind of track, not a research area.
const TRACK_TAGS = new Set(["SOK", "POS", "IND"]);
const areas = (v) => v.domains.map((d) => d.tag).filter((t) => !TRACK_TAGS.has(t));

export function passes(v, start, opts) {
  if (!opts.types.includes(v.type.tag)) return false;
  if (opts.core) {
    if (!v.core || RANK[v.core.tag] === undefined || RANK[v.core.tag] > RANK[opts.core]) return false;
  }
  if (opts.related) {
    const mine = new Set(areas(start));
    if (mine.size && !areas(v).some((t) => mine.has(t))) return false;
  }
  return true;
}

// Venues whose next submission step falls between decision + buffer and the horizon.
// `start` is the paper's first venue (its research areas drive the filter);
// `avoid` lists every venue already in the plan.
export function optionsAfter(decision, start, opts, catalog, now, avoid = [start]) {
  const lo = Math.max(decision + opts.buffer * DAY, now);
  const hi = decision + opts.horizon * MONTH;
  const blocked = blockedBy(avoid);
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

export function rollingOptions(avoid, opts, catalog, start = Array.isArray(avoid) ? avoid[0] : avoid) {
  const blocked = blockedBy(avoid);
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

export function optionRow(o, hidden = false, choose = null) {
  const v = o.v;
  const est = v.estimatedFrom ? `<span class="sr-only"> (estimated from ${esc(v.estimatedFrom.title)})</span>` : "";
  const round = v.rounds.length > 1 ? ` · round ${o.r.n}` : "";
  return `<li class="pl-opt${choose?.chosen ? " is-chosen" : ""}" data-id="${esc(v.id)}" data-at="${o.at}"${hidden ? " hidden" : ""}>
    <div class="pl-when"><time class="pl-date" datetime="${new Date(o.at).toISOString()}">${esc(fmtDay(o.at))}</time><span class="pl-time">${esc(fmtTime(o.at))}</span><span class="pl-time">${KIND[o.kind]}${round}</span></div>
    <div class="pl-main"><a class="pl-name" href="${venueHref(v)}">${esc(title(v))}</a>${est}${badges(v)}${eventLine(v)}</div>
    <div class="pl-side">${slackOf(o.slack)}${choose ? `<button type="button" class="btn-sm pl-choose" aria-pressed="${choose.chosen}" data-level="${choose.level}" data-id="${esc(v.id)}" data-r="${o.r.n}" data-after="${choose.after}"${choose.from ? ` data-from="${choose.from.side}" data-from-id="${esc(choose.from.v.id)}" data-from-r="${choose.from.r.n}"` : ""}>${choose.chosen ? "In your plan" : "Plan next"}<span class="sr-only">: ${esc(title(v))}${choose.from ? ` after ${esc(title(choose.from.v))}` : ""}</span></button>` : ""}</div>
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

/* ------------------------------------------------------------------ plans */
export const MAX_VENUES = 3; // the submission plus two fallbacks
const DECISION = { early: "early reject", notify: "notification" };

// Rebuild a plan from wanted steps, keeping each step only while it is still a
// valid option (filters or dates may have changed since the link was made).
export function resolvePlan(v, r, wanted, opts, catalog, now) {
  const path = [{ v, r }];
  for (const w of wanted) {
    if (path.length >= MAX_VENUES) break;
    const prev = path[path.length - 1];
    const d = decisionsOf(prev.r).find((x) => x.key === w.after);
    if (!d || d.at < now) break;
    const hit = optionsAfter(d.at, v, opts, catalog, now, path.map((p) => p.v))
      .find((o) => o.v.id === w.id && String(o.r.n) === String(w.r));
    if (!hit) break;
    path.push({ v: hit.v, r: hit.r, after: w.after, at: hit.at, kind: hit.kind, decision: d });
  }
  return path;
}

function stepsHTML(level, path, ctx) {
  const { opts, catalog, now, ns } = ctx;
  const show = ctx.show || SHOW;
  const { v, r } = path[level];
  const root = path[0].v;
  const chosen = path[level + 1];
  const canChoose = level < MAX_VENUES - 1;
  const origin = ctx.compare ? { side: ctx.side, v, r } : null;
  const steps = [], counts = [];
  for (const d of decisionsOf(r)) {
    const head = `<h3 class="pl-h2"><span class="pl-k">${d.label}</span> <time datetime="${d.date}">${esc(fmtDate(d.date))}</time></h3>`;
    if (d.at < now) {
      steps.push(`<li class="pl-step is-past" data-k="${d.key}">${head}<p class="pl-step-sub">This decision has already been made.</p></li>`);
      continue;
    }
    const opt = optionsAfter(d.at, root, opts, catalog, now, path.slice(0, level + 1).map((p) => p.v));
    counts.push(`${opt.length} after ${DECISION[d.key]}`);
    const from = fmtDate(new Date(d.at + opts.buffer * DAY).toISOString().slice(0, 10));
    const to = fmtDate(new Date(d.at + opts.horizon * MONTH).toISOString().slice(0, 10));
    const sub = `<p class="pl-step-sub">${opt.length} ${opt.length === 1 ? "venue" : "venues"} with a deadline between ${esc(from)} and ${esc(to)}</p>`;
    const listId = `${ns}-list-${level}-${d.key}`;
    const isChosen = (o) => chosen && chosen.after === d.key && chosen.v.id === o.v.id && chosen.r.n === o.r.n;
    const rows = opt.map((o, i) => optionRow(o, i >= show && !isChosen(o), canChoose ? { level, after: d.key, chosen: isChosen(o), from: origin } : null));
    const more = opt.length > show
      ? `<button type="button" class="btn-sm pl-more" aria-expanded="false" aria-controls="${listId}">Show all ${opt.length}</button>`
      : "";
    const list = opt.length
      ? `<ul class="pl-opts" id="${listId}" data-show="${show}">${rows.join("")}</ul>${more}`
      : `<p class="empty pl-empty">No matching venue has a deadline in this window. Try looking further ahead, or loosen the filters.</p>`;
    steps.push(`<li class="pl-step" data-k="${d.key}">${head}${sub}${list}</li>`);
  }
  if (!decisionsOf(r).length) {
    steps.push(`<li class="pl-step" data-k="notify"><h3 class="pl-h2"><span class="pl-k">If rejected</span></h3><p class="pl-step-sub">${esc(title(v))} hasn't announced a notification date yet, so the planner can't place the decision.</p></li>`);
  }
  steps.push(`<li class="pl-step" data-k="accepted"><h3 class="pl-h2"><span class="pl-k">If accepted</span>${v.event ? ` <time datetime="${v.event.start}">${esc(v.event.label)}</time>` : ""}</h3><p class="pl-step-sub">${v.event ? `Present it at ${esc(title(v))}${v.place ? ` in ${esc(v.place)}` : ""}.` : "Event dates are not listed yet."}</p></li>`);
  return { html: `<ol class="pl-steps">${steps.join("")}</ol>`, counts };
}

function chainHTML(path, ns) {
  const items = [];
  path.forEach((p, i) => {
    const o = nextStep(p.r);
    const est = p.v.estimatedFrom ? ` <span class="b b-status">Estimated</span>` : "";
    if (o) items.push(`<li data-k="submit"><time class="pl-chain-d" datetime="${new Date(o.at).toISOString()}">${esc(fmtDay(o.at))}</time><span>Submit to <a href="${venueHref(p.v)}">${esc(title(p.v))}</a> (${KIND[o.kind].toLowerCase()}${p.v.rounds.length > 1 ? `, round ${p.r.n}` : ""})${est}</span></li>`);
    const next = path[i + 1];
    const d = next ? next.decision : decisionsOf(p.r).slice(-1)[0];
    if (d) items.push(`<li data-k="decision"><time class="pl-chain-d" datetime="${d.date}">${esc(fmtDate(d.date))}</time><span>${esc(title(p.v))} ${d.key === "early" ? "early reject" : "notification"}${next ? ": if rejected, go on to the next venue" : ""}</span></li>`);
    if (!next && p.v.event) items.push(`<li data-k="event"><time class="pl-chain-d" datetime="${p.v.event.start}">${esc(p.v.event.label)}</time><span>If accepted, ${esc(title(p.v))}${p.v.place ? ` in ${esc(p.v.place)}` : ""}</span></li>`);
  });
  return `<section class="pl-plan" aria-labelledby="${ns}-plan-h">
    <div class="pl-plan-head"><h2 class="pl-h2" id="${ns}-plan-h" tabindex="-1"><span class="pl-k">Your plan</span></h2>
      <div class="pl-plan-actions">
        <button type="button" class="btn-sm" data-act="ics"><svg class="ic" aria-hidden="true"><use href="#i-download"/></svg>Download plan (.ics)</button>
        <button type="button" class="btn-sm" data-act="copy"><svg class="ic" aria-hidden="true"><use href="#i-link"/></svg>Copy link</button>
        <button type="button" class="btn-sm" data-act="clear">Clear plan</button>
      </div></div>
    <ol class="pl-chain">${items.join("")}</ol>
  </section>`;
}

export function planHTML(path, ctx) {
  const { ns } = ctx;
  const { v, r } = path[0];
  const parts = [];
  if (path.length > 1) parts.push(chainHTML(path, ns));
  const s0 = stepsHTML(0, path, ctx);
  parts.push(`<section class="pl-start" aria-labelledby="${ns}-start-h"><h2 class="pl-h2" id="${ns}-start-h"><span class="pl-k">Your submission</span></h2>${startCard(v, r)}</section>${s0.html}`);
  for (let i = 1; i < path.length; i++) {
    const p = path[i], prev = path[i - 1];
    const o = roundOpen(p.r);
    parts.push(`<section class="pl-level" aria-labelledby="${ns}-level-${i}-h">
      <h2 class="pl-h2 pl-level-h" id="${ns}-level-${i}-h" tabindex="-1"><span class="pl-k">Then: ${esc(title(p.v))}</span></h2>
      <p class="pl-step-sub">If ${esc(title(prev.v))} rejects it at ${DECISION[p.after]}, submit to ${esc(title(p.v))} by ${esc(fmtDay(o.at))}.</p>
      ${startCard(p.v, p.r)}${stepsHTML(i, path, ctx).html}
    </section>`);
  }
  const rolling = rollingOptions(path.map((x) => x.v), ctx.opts, ctx.catalog, v);
  if (rolling.length) {
    parts.push(`<section class="pl-rolling" aria-labelledby="${ns}-roll-h"><h2 class="pl-h2" id="${ns}-roll-h"><span class="pl-k">Open all year</span></h2><p class="pl-step-sub">Journals that take submissions at any time.</p><ul class="pl-roll">${rolling.map((j) => `<li><a href="${venueHref(j)}">${esc(j.name)}</a> <span class="pl-sub-inline">${esc(j.description || "")}</span></li>`).join("")}</ul></section>`);
  }
  return { html: parts.join(""), summary: s0.counts.join(", ") };
}

/* ------------------------------------------------------- calendar export */
const PLAN_KINDS = ["abstract", "paper", "early_reject", "notification"];
// Submission and decision milestones of one venue round, for the plan's .ics.
// Real venues keep their published UIDs, so the file and the site's feeds
// update the same events. Estimated venues get their own UIDs.
export function planMilestones(v, r) {
  if (!v.estimatedFrom) return v.milestones.filter((m) => m.round === r.n && PLAN_KINDS.includes(m.kind));
  const src = v.estimatedFrom;
  const base = `${src.id}-next`;
  const note = `Estimated from ${src.title}: the same date a year later. Check the call for papers when it is out.\nDetails: ${SITE}/venue/${src.id}/`;
  const out = [];
  for (const kind of PLAN_KINDS) {
    const x = r[kind];
    if (!x) continue;
    const m = { kind, round: r.n, uid: `${base}-${kind}-r${r.n}@mpc-deadlines.github.io`, summary: `${v.title} · ${KIND_LABEL[kind]} (estimated)`, description: note };
    if (x.utc) m.utc = x.utc; else { m.start = x.date; m.end = x.date; }
    out.push(m);
  }
  return out;
}
export function planICS(path) {
  const venues = path.map(({ v, r }) => ({ ...v, url: `${SITE}/venue/${(v.estimatedFrom || v).id}/`, expected: v.estimatedFrom ? "EST" : v.expected, milestones: planMilestones(v, r) }));
  return buildICS(venues, { kinds: PLAN_KINDS, name: `Plan: ${path.map((p) => title(p.v)).join(" → ")}` });
}
/* ---------------------------------------------------------------- compare */
export const COMPARE_SHOW = 5; // options shown per decision in each column

// What one side of a comparison offers: its decisions and the options after each.
export function sideOf(v, r, ctx) {
  const decisions = decisionsOf(r).map((d) => ({
    ...d,
    opts: d.at < ctx.now ? null : optionsAfter(d.at, v, ctx.opts, ctx.catalog, ctx.now),
  }));
  return { v, r, decisions };
}

// Series open after the notification of both sides.
export function sharedAfter(a, b) {
  const keys = (s) => new Set((s.decisions.find((d) => d.key === "notify")?.opts || []).map((o) => seriesKey(o.v)));
  const ka = keys(a), kb = keys(b);
  return [...ka].filter((k) => kb.has(k)).length;
}

function glanceHTML(a, b, ns) {
  const cell = (s, f) => `<td>${f(s)}</td>`;
  const dash = `<span class="pl-none">None</span>`;
  const sub = (s) => { const o = nextStep(s.r); return o ? `<time datetime="${new Date(o.at).toISOString()}">${esc(fmtDay(o.at))}</time> <span class="pl-cmp-k">${KIND[o.kind].toLowerCase()}</span>` : dash; };
  const dec = (key) => (s) => { const d = s.decisions.find((x) => x.key === key); return d ? `<time datetime="${d.date}">${esc(fmtDate(d.date))}</time>` : dash; };
  const count = (key) => (s) => {
    const d = s.decisions.find((x) => x.key === key);
    if (!d) return dash;
    if (!d.opts) return `<span class="pl-none">Already made</span>`;
    return `<b class="pl-cmp-n">${d.opts.length}</b> ${d.opts.length === 1 ? "venue" : "venues"}`;
  };
  const first = (s) => {
    const o = s.decisions.find((x) => x.key === "notify")?.opts?.[0];
    return o ? `<a href="${venueHref(o.v)}">${esc(title(o.v))}</a><br><time datetime="${new Date(o.at).toISOString()}">${esc(fmtDay(o.at))}</time>` : dash;
  };
  const ev = (s) => (s.v.event ? `${esc(s.v.event.label)}${s.v.place ? `<br><span class="pl-cmp-k">${esc(s.v.place)}</span>` : ""}` : dash);
  const rows = [
    ["Submit by", sub],
    ["Early reject", dec("early")],
    ["Notification", dec("notify")],
    ["Event", ev],
    ["Options after early reject", count("early")],
    ["Options after notification", count("notify")],
    ["Soonest option after notification", first],
  ];
  const shared = sharedAfter(a, b);
  return `<section class="pl-glance" aria-labelledby="${ns}-glance-h">
    <h2 class="pl-h2" id="${ns}-glance-h"><span class="pl-k">At a glance</span></h2>
    <div class="pl-table-wrap"><table class="pl-cmp">
      <thead><tr><td></td><th scope="col">${esc(title(a.v))}${a.v.rounds.length > 1 ? ` <span class="pl-round">Round ${a.r.n}</span>` : ""}</th><th scope="col">${esc(title(b.v))}${b.v.rounds.length > 1 ? ` <span class="pl-round">Round ${b.r.n}</span>` : ""}</th></tr></thead>
      <tbody>${rows.map(([h, f]) => `<tr><th scope="row">${h}</th>${cell(a, f)}${cell(b, f)}</tr>`).join("")}</tbody>
    </table></div>
    <p class="pl-step-sub">${shared} ${shared === 1 ? "venue is" : "venues are"} open after both notifications.</p>
  </section>`;
}

export function compareHTML(a, b, ctx) {
  const A = sideOf(a.v, a.r, ctx), B = sideOf(b.v, b.r, ctx);
  const col = (s, ns) => {
    const c = { ...ctx, ns, compare: true, side: ns === "pla" ? "a" : "b", show: COMPARE_SHOW };
    return `<section class="pl-col" aria-labelledby="${ns}-start-h">
      <h2 class="pl-h2" id="${ns}-start-h"><span class="pl-k">If you submit to ${esc(title(s.v))}</span></h2>
      ${startCard(s.v, s.r)}${stepsHTML(0, [{ v: s.v, r: s.r }], c).html}
    </section>`;
  };
  const n = (s) => s.decisions.find((d) => d.key === "notify")?.opts?.length ?? 0;
  return {
    html: `${glanceHTML(A, B, "plc")}<p class="pl-note pl-cmp-note">${ctx.hasPlan ? "Your plan is kept: remove the comparison to see it again. <strong>Plan next</strong> in a column starts a new plan from that venue and ends the comparison." : "<strong>Plan next</strong> in a column starts a plan from that venue and ends the comparison."}</p><div class="pl-compare">${col(A, "pla")}${col(B, "plb")}</div>`,
    summary: `Comparing ${title(a.v)} and ${title(b.v)}: ${n(A)} and ${n(B)} options after notification`,
  };
}

/* ------------------------------------------------------------------- page */
const parsePlan = (s) => (s || "").split(",").filter(Boolean).map((x) => {
  const [id, r, after] = x.split(":");
  return { id, r, after };
}).filter((w) => w.id && w.r && (w.after === "early" || w.after === "notify"));

async function main() {
  const root = $("[data-planner]");
  if (!root) return;
  const out = $("#pl-out"), live = $("#pl-live");
  const sel = $("#pl-venue"), rsel = $("#pl-round"), rwrap = $("#pl-round-wrap");
  const vsel = $("#pl-vs"), vrsel = $("#pl-vs-round"), vrwrap = $("#pl-vs-round-wrap");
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
  const nextOpen = (v) => Math.min(...v.rounds.map((r) => (r.paper && cutoff(r.paper) > t0 ? nextStep(r, t0).at : Infinity)));
  const nextNote = (v) => Math.min(...v.rounds.map((r) => (r.notification?.date && endOfDay(r.notification.date) > t0 ? endOfDay(r.notification.date) : Infinity)));
  const ahead = venues.filter((v) => !v.rolling && nextOpen(v) < Infinity).sort((a, b) => nextOpen(a) - nextOpen(b));
  const review = venues.filter((v) => !v.rolling && nextOpen(v) === Infinity && nextNote(v) < Infinity).sort((a, b) => nextNote(a) - nextNote(b));
  const optHTML = (v, when) => `<option value="${esc(v.id)}">${esc(title(v))} · ${esc(when)}</option>`;
  const short = (ms) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const groups =
    `<optgroup label="Deadline ahead">${ahead.map((v) => optHTML(v, `due ${short(nextOpen(v))}`)).join("")}</optgroup>` +
    (review.length ? `<optgroup label="Under review now">${review.map((v) => optHTML(v, `decision ${short(nextNote(v))}`)).join("")}</optgroup>` : "");
  sel.insertAdjacentHTML("beforeend", groups);
  vsel.insertAdjacentHTML("beforeend", groups);

  // State from the URL.
  const p = new URLSearchParams(location.search);
  const selectVenue = (s, want) => {
    if (!want || !byId.has(want)) return;
    if (!s.querySelector(`option[value="${CSS.escape(want)}"]`)) s.insertAdjacentHTML("beforeend", `<optgroup label="Closed">${optHTML(byId.get(want), "closed")}</optgroup>`);
    s.value = want;
  };
  selectVenue(sel, p.get("v"));
  selectVenue(vsel, p.get("vs"));
  if (p.get("buffer")) $("#pl-buffer").value = p.get("buffer");
  if (p.get("horizon")) $("#pl-horizon").value = p.get("horizon");
  if (p.get("core") !== null) $("#pl-core").value = p.get("core") || "";
  if (p.get("types")) {
    const ts = p.get("types").split(",");
    $$("input[name=types]").forEach((i) => { i.checked = ts.includes(i.value); });
  }
  if (p.get("related") === "0") $("#pl-related").checked = false;
  let wanted = parsePlan(p.get("plan"));
  let path = [];

  const fillRounds = (keep, s = sel, rsel = $("#pl-round"), rwrap = $("#pl-round-wrap")) => {
    const v = byId.get(s.value);
    if (!v || v.rounds.length < 2) { rwrap.hidden = true; rsel.innerHTML = ""; return; }
    const t = now();
    const rounds = v.rounds.filter((r) => plannable(r, t));
    const list = rounds.length ? rounds : v.rounds;
    rsel.innerHTML = list.map((r) => `<option value="${r.n}">Round ${r.n}${r.paper ? ` · paper ${esc(shortDate(r.paper.date))}` : ""}</option>`).join("");
    // Start on the round the venue list names: the next one still open.
    const open = rounds.filter((r) => r.paper && cutoff(r.paper) > t).sort((a, b) => nextStep(a, t).at - nextStep(b, t).at)[0];
    if (keep && list.some((r) => String(r.n) === keep)) rsel.value = keep;
    else if (open) rsel.value = String(open.n);
    rwrap.hidden = false;
  };
  fillRounds(p.get("r"));
  const fillVsRounds = (keep) => fillRounds(keep, vsel, vrsel, vrwrap);
  fillVsRounds(p.get("vsr"));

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
    // Phones fold these options away: show how many differ from the defaults.
    const changed = ["buffer", "horizon", "core", "types", "related"].filter((k) => q.has(k)).length;
    $("#pl-adv-n").hidden = !changed;
    $("#pl-adv-n").innerHTML = `${changed}<span class="sr-only"> changed</span>`;
    if (vsel.value) {
      q.set("vs", vsel.value);
      if (!vrwrap.hidden && vrsel.value) q.set("vsr", vrsel.value);
    }
    if (wanted.length) q.set("plan", wanted.map((w) => `${w.id}:${w.r}:${w.after}`).join(","));
    const qs = q.toString().replace(/%2C/g, ",").replace(/%3A/g, ":").replace(/%7E/g, "~");
    history.replaceState(null, "", `${location.pathname}${qs ? `?${qs}` : ""}`);
  };

  const render = (announce) => {
    const opts = readOpts();
    const v = byId.get(sel.value);
    if (!v) {
      wanted = []; path = [];
      writeURL(opts);
      out.innerHTML = `<p class="empty">Choose a venue to see your options.</p>`;
      return;
    }
    const roundOf = (v, wrap, rs) => (!wrap.hidden && v.rounds.find((x) => String(x.n) === rs.value)) || v.rounds.find((x) => plannable(x, now())) || v.rounds[0];
    const r = roundOf(v, rwrap, rsel);
    if (!r) { out.innerHTML = `<p class="empty">${esc(title(v))} has no deadlines listed.</p>`; return; }
    const w = byId.get(vsel.value);
    if (w) {
      writeURL(opts);
      if (w.id === v.id) {
        out.innerHTML = `<p class="empty">Pick a different venue to compare with.</p>`;
        if (announce) live.textContent = "Pick a different venue to compare with.";
        return;
      }
      const wr = roundOf(w, vrwrap, vrsel);
      if (!wr) { out.innerHTML = `<p class="empty">${esc(title(w))} has no deadlines listed.</p>`; return; }
      path = [{ v, r }];
      const { html, summary } = compareHTML({ v, r }, { v: w, r: wr }, { opts, catalog, now: now(), hasPlan: wanted.length > 0 });
      out.innerHTML = html;
      if (announce) live.textContent = `${summary}.`;
      return;
    }
    path = resolvePlan(v, r, wanted, opts, catalog, now());
    wanted = path.slice(1).map((x) => ({ id: x.v.id, r: String(x.r.n), after: x.after }));
    writeURL(opts);
    const { html, summary } = planHTML(path, { opts, catalog, now: now(), ns: "pl" });
    out.innerHTML = html;
    if (announce) live.textContent = `Plan for ${title(v)}${summary ? `: ${summary}` : ""}.`;
  };

  sel.addEventListener("change", () => { wanted = []; fillRounds(); render(true); });
  vsel.addEventListener("change", () => { fillVsRounds(); render(true); });
  form.addEventListener("change", (e) => {
    if (e.target === sel || e.target === vsel) return;
    if (e.target === rsel) wanted = [];
    render(true);
  });
  $("#pl-adv-btn").addEventListener("click", (e) => {
    e.currentTarget.setAttribute("aria-expanded", String(form.classList.toggle("show-adv")));
  });
  form.addEventListener("submit", (e) => e.preventDefault());
  out.addEventListener("click", async (e) => {
    const more = e.target.closest(".pl-more");
    if (more) {
      const list = document.getElementById(more.getAttribute("aria-controls"));
      const open = more.getAttribute("aria-expanded") !== "true";
      const n = Number(list.dataset.show) || SHOW;
      $$(".pl-opt", list).forEach((li, i) => { if (i >= n && li.querySelector(".pl-choose")?.getAttribute("aria-pressed") !== "true") li.hidden = !open; });
      more.setAttribute("aria-expanded", String(open));
      more.textContent = open ? "Show fewer" : `Show all ${list.children.length}`;
      if (open) $$(".pl-opt", list)[n]?.querySelector("a")?.focus();
      return;
    }
    const pick = e.target.closest(".pl-choose");
    if (pick?.dataset.from) {
      // From a comparison column: plan from that column's venue.
      const fromId = pick.dataset.fromId;
      selectVenue(sel, fromId);
      fillRounds(pick.dataset.fromR);
      vsel.value = "";
      fillVsRounds();
      wanted = [{ id: pick.dataset.id, r: pick.dataset.r, after: pick.dataset.after }];
      render(false);
      const name = byId.get(pick.dataset.id)?.title || catalog.find((c) => c.v.id === pick.dataset.id)?.v.title || "";
      live.textContent = `Comparison closed. Plan from ${byId.get(fromId)?.title || ""}: ${name} added.`;
      $("#pl-level-1-h")?.focus();
      return;
    }
    if (pick) {
      const level = Number(pick.dataset.level);
      const on = pick.getAttribute("aria-pressed") !== "true";
      wanted = wanted.slice(0, level);
      if (on) wanted.push({ id: pick.dataset.id, r: pick.dataset.r, after: pick.dataset.after });
      render(false);
      const name = byId.get(pick.dataset.id)?.title || catalog.find((c) => c.v.id === pick.dataset.id)?.v.title || "";
      live.textContent = on ? `${name} added to your plan.` : `${name} removed from your plan.`;
      if (on) $(`#pl-level-${level + 1}-h`)?.focus();
      else $(`.pl-choose[data-level="${level}"][data-after="${pick.dataset.after}"][data-id="${CSS.escape(pick.dataset.id)}"]`)?.focus();
      return;
    }
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (act === "clear") {
      wanted = [];
      render(false);
      live.textContent = "Plan cleared.";
      $("#pl-start-h")?.scrollIntoView({ block: "start" });
      sel.focus();
    } else if (act === "copy") {
      try { await navigator.clipboard.writeText(location.href); live.textContent = "Link to this plan copied."; } catch { live.textContent = "Couldn't copy the link."; }
    } else if (act === "ics") {
      const blob = new Blob([planICS(path)], { type: "text/calendar;charset=utf-8" });
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `plan-${path[0].v.id}.ics` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      live.textContent = "Plan calendar downloaded.";
    }
  });
  document.addEventListener("mpc:tzchange", () => render(false));
  render(false);
}

main();
