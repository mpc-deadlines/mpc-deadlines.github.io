/* Calendar helpers: RFC 5545 iCalendar output plus Google / Outlook links.
 * Mirrors MPC.ics in _plugins/mpc_data.rb (same UIDs), so a downloaded file and
 * a subscribed feed update each other instead of duplicating events.
 * Timed milestones are written in UTC (…Z); date milestones are all-day with
 * an exclusive DTEND, per RFC 5545 §3.6.1.
 */

export const KIND_ORDER = ["abstract", "paper", "rebuttal", "early_reject", "notification", "event"];
export const KIND_LABEL = {
  abstract: "Abstract deadline",
  paper: "Paper deadline",
  rebuttal: "Rebuttal window",
  early_reject: "Early reject",
  notification: "Notification",
  event: "Event",
};

const pad = (n) => String(n).padStart(2, "0");
export function utcStamp(iso) {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}
const dateStamp = (iso) => iso.replace(/-/g, "");
function nextDay(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
export function escapeText(s) {
  return String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}
// Fold at 75 octets without splitting a UTF-8 sequence (RFC 5545 §3.1).
export function fold(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  let out = "", cur = "", size = 0, limit = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > limit) { out += `${cur}\r\n `; cur = ""; size = 0; limit = 74; }
    cur += ch; size += n;
  }
  return out + cur;
}

export function buildICS(venues, { kinds = KIND_ORDER, alarms = [], name = "MPC Deadlines Hub" } = {}) {
  const now = new Date();
  const stamp = utcStamp(now.toISOString());
  const seq = Math.floor(now.getTime() / 60000);
  const L = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MPC Deadlines Hub//mpc-deadlines.github.io//EN",
    "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${escapeText(name)}`,
  ];
  for (const v of venues) {
    for (const m of v.milestones) {
      if (!kinds.includes(m.kind)) continue;
      L.push("BEGIN:VEVENT", `UID:${m.uid}`, `DTSTAMP:${stamp}`, `SEQUENCE:${seq}`);
      if (m.utc) {
        L.push(`DTSTART:${utcStamp(m.utc)}`, `DTEND:${utcStamp(m.utc)}`);
      } else {
        L.push(`DTSTART;VALUE=DATE:${dateStamp(m.start)}`, `DTEND;VALUE=DATE:${dateStamp(nextDay(m.end))}`);
      }
      L.push(`SUMMARY:${escapeText(m.summary)}`, `DESCRIPTION:${escapeText(m.description)}`);
      if (m.location) L.push(`LOCATION:${escapeText(m.location)}`);
      L.push(`URL:${v.url}`, `CATEGORIES:${escapeText(v.type.name)}`,
        `STATUS:${v.expected ? "TENTATIVE" : "CONFIRMED"}`, "TRANSP:TRANSPARENT");
      if (m.utc) {
        for (const a of alarms) {
          L.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escapeText(m.summary)}`, `TRIGGER:-${a}`, "END:VALARM");
        }
      }
      L.push("END:VEVENT");
    }
  }
  L.push("END:VCALENDAR");
  return `${L.map(fold).join("\r\n")}\r\n`;
}

export function googleLink(m) {
  const dates = m.utc ? `${utcStamp(m.utc)}/${utcStamp(m.utc)}` : `${dateStamp(m.start)}/${dateStamp(nextDay(m.end))}`;
  const p = new URLSearchParams({ action: "TEMPLATE", text: m.summary, dates, details: m.description });
  if (m.location) p.set("location", m.location);
  return `https://calendar.google.com/calendar/render?${p}`;
}

export function outlookLink(m) {
  const p = new URLSearchParams({ path: "/calendar/action/compose", rru: "addevent", subject: m.summary, body: m.description });
  if (m.utc) {
    const iso = new Date(m.utc).toISOString().replace(".000", "");
    p.set("startdt", iso); p.set("enddt", iso);
  } else {
    p.set("startdt", m.start); p.set("enddt", nextDay(m.end)); p.set("allday", "true");
  }
  if (m.location) p.set("location", m.location);
  return `https://outlook.live.com/calendar/0/action/compose?${p}`;
}
