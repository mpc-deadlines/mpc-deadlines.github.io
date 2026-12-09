# Data schema: `_data/conferences.yml`

`_data/conferences.yml` is the **single source of truth**. The list on the page,
the venue pages (`/venue/<id>/`), `/data/venues.json` and every calendar file
(`/calendar/…`) are generated from it at build time by
[`_plugins/mpc_generator.rb`](../_plugins/mpc_generator.rb). Never edit a calendar
file by hand.

Check your change locally before opening a pull request:

```bash
bundle exec ruby scripts/validate.rb
```

CI runs the same check on every pull request (`.github/workflows/validate.yml`).

## Example

```yaml
- name: ACM CCS
  id: acm-ccs-2027
  description: ACM Conference on Computer and Communications Security
  year: 2027
  link: "https://www.sigsac.org/ccs/CCS2027/"
  timezone: AoE                 # optional, AoE is the default
  abstract:                     # one per round, same zone as deadline
    - "2027-01-07 23:59"
    - "2027-04-22 23:59"
  deadline:                     # one per round, chronological
    - "2027-01-14 23:59"
    - "2027-04-29 23:59"
  rebuttal:
    - ["2027-03-17", "2027-03-20"]
    - ["2027-06-29", "2027-07-01"]
  notification:
    - "2027-04-09"
    - "2027-07-17"
  start: "2027-11-15"
  end: "2027-11-19"
  place: "Atlanta, USA"
  tags: [PRACT, APPLIED, CNF, COREAS]
```

**Quote every date and time** (`"2027-01-14"`). YAML would otherwise turn
unquoted dates into date objects, and the validator rejects that.

## Fields

| Field | Required | Format | Notes |
|---|---|---|---|
| `name` | yes | text | Short name without the year. Must stay the **first** field (the Telegram bot relies on it). |
| `id` | yes | `kebab-case` | Stable and unique, e.g. `acm-ccs-2027`. It is the deep link (`/#acm-ccs-2027`), the venue page and the calendar UID prefix, so **never change it** once published. Tracks of the same venue add a suffix (`acm-ccs-2027-posters`). |
| `description` | yes | text | Full name. |
| `year` | yes | integer | Year the event takes place. Deadlines must fall in `year`, or up to two years before it. |
| `link` | yes | URL | Call for papers / homepage. |
| `portal` | no | URL | Journals: submission portal (defaults to `link`). |
| `timezone` | no | `AoE`, `UTC±H[:MM]` or IANA | Zone of **every** time in the entry. Default `AoE` (UTC−12). Use IANA names such as `America/Los_Angeles` or `Europe/Berlin` so daylight saving is handled; abbreviations like `PT`/`EDT` are rejected. |
| `rolling` | no | `true` | Submissions accepted all year (journals). Omit `deadline`. |
| `deadline` | yes* | `"YYYY-MM-DD HH:MM"` or list | Paper deadline per round, chronological. *Not with `rolling`. Times ending in `:59` count down to `:59:59`. |
| `abstract` | no | same as `deadline` | Abstract/registration deadline. A list must have one item per round (`null` for rounds without one). Must be on or before that round's paper deadline, at most 60 days earlier. |
| `extended_from` | no | same as `deadline` | Previous deadline of an extended round; shown as "Extended". |
| `rebuttal` | no | `["YYYY-MM-DD", "YYYY-MM-DD"]` or list of pairs | Rebuttal window per round. |
| `early_reject` | no | `"YYYY-MM-DD"` or list | |
| `notification` | no | `"YYYY-MM-DD"` or list | |
| `start`, `end` | no | `"YYYY-MM-DD"` | Event dates (inclusive). Use `date` instead only when the dates are unknown. |
| `date` | no | text | Free-text event date when `start`/`end` are unknown, e.g. `TBA likely May 2027`. |
| `place` | no | text | City, country. Linked to a map. |
| `conference` | no | text | Workshops: the host conference (linked when it is listed). |
| `parent` | no | id | A track of another entry, e.g. a poster track: `parent: acm-ccs-2027`. Both entries link to each other. |
| `comment` | no | text | Anything that does not fit a field. |
| `tags` | yes | list | See below. |

A milestone field (`abstract`, `rebuttal`, `early_reject`, `notification`,
`extended_from`) is either **one value that applies to every round** or **a list
with exactly one entry per round**.

## Tags

Defined in [`filters.yml`](filters.yml):

- **Research domain**, at least one for conferences, journals, workshops and posters: `THEORY`, `PRACT`, `APPLIED`, `PPML`, `HW`, `SOK`, `POS`, `IND`
- **Publication type**, exactly one: `CNF`, `JRN`, `WK`, `PS`, `CRS`, `MISC`
- **CORE rank**, at most one, required for `CNF`: `COREAS` (A*), `COREA`, `COREB`, `COREC`, `COREN` (National), `COREU` (Unranked), `COREO` (Not classified). Entries without one are filtered as "Not classified".
- **Status**, optional:
  - `EXP`: announced, CFP not out yet. Dates follow the previous edition.
  - `EXPCFP`: event confirmed, CFP pending. Shown as "Expected" and exported as `STATUS:TENTATIVE`.

## Rolling to a new edition

Each edition is its own entry with its own `id` (`acm-ccs-2027`, then `acm-ccs-2028`). An `id` is never reused or renamed.

1. **Add the new edition alongside the old one.** When the next CFP is out, add a new entry. Don't edit the old entry into the new year.
2. **Keep the old edition until it is finished.** That means its deadlines have passed, its event has ended, and none of its tracks has an open deadline. A poster track often closes after next year's CFP is out, and its `parent` must keep pointing at its own edition until then. The site shows both editions: the new one under upcoming deadlines, the old one in the archive.
3. **Retire an edition together with its tracks.** Remove the main entry and every entry whose `parent` is its `id` in the same change, or leave them all in the archive. A track's next edition gets its own entry, with `parent` set to the new main id (`acm-ccs-2028-posters`, `parent: acm-ccs-2028`).

The Telegram bot follows these rules. It replaces an earlier edition in place only once that edition is finished, and removes its tracks with it. Otherwise it adds the new edition next to the old one.

A retired edition's page stays reachable at its old `/venue/<id>/` address, because the deploy keeps existing files on `gh-pages`.

## What the validator checks

- required fields, known field names, `id` format and uniqueness
- date/time formats and real calendar dates
- a valid time zone
- ordering: abstract ≤ paper ≤ early reject ≤ notification, rebuttal inside that window, rounds in chronological order, and the event after the last deadline/notification
- one item per round in per-round lists
- valid tag values and the exactly-one / at-most-one rules
- `parent` points to an existing entry, with no duplicate name + year + type
- stale entries:
  - **error** when `year` doesn't match the deadlines
  - **warning** when every deadline closed more than a year ago (roll the entry forward to the next edition, or leave it in the archive)

## Calendar feeds

- UIDs are `<id>-<milestone>[-r<round>]@mpc-deadlines.github.io`, e.g. `acm-ccs-2027-paper-r2@…`. Changing a date keeps the UID, so subscribed calendars **update** the event instead of duplicating it.
- Timed deadlines are written in UTC, converted from the entry's zone; AoE is UTC−12.
- Other milestones are all-day events.
- Feeds: `/calendar/all.ics`, `/calendar/type/<slug>.ics`, `/calendar/domain/<slug>.ics`, `/calendar/core/<slug>.ics` and `/calendar/venue/<id>.ics`.
