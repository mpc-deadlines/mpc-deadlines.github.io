<p align="center">
  <a href="https://mpc-deadlines.github.io"><img src="static/img/logo.svg" width="72" height="72" alt="MPC Deadlines Hub logo"></a>
</p>

<h1 align="center">MPC Deadlines Hub</h1>

<p align="center">
  Submission deadlines for cryptography, security and privacy venues, including MPC, FHE and privacy-preserving ML, shown in your time zone.
</p>

<p align="center">
  <a href="https://mpc-deadlines.github.io"><strong>mpc-deadlines.github.io</strong></a>
</p>

<p align="center">
  <a href="https://github.com/mpc-deadlines/mpc-deadlines.github.io/actions/workflows/deploy.yml"><img src="https://github.com/mpc-deadlines/mpc-deadlines.github.io/actions/workflows/deploy.yml/badge.svg" alt="Deploy status"></a>
  <a href="https://github.com/mpc-deadlines/mpc-deadlines.github.io/actions/workflows/validate.yml"><img src="https://github.com/mpc-deadlines/mpc-deadlines.github.io/actions/workflows/validate.yml/badge.svg" alt="Data validation status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/mpc-deadlines/mpc-deadlines.github.io" alt="MIT licence"></a>
  <a href="https://github.com/mpc-deadlines/mpc-deadlines.github.io/stargazers"><img src="https://img.shields.io/github/stars/mpc-deadlines/mpc-deadlines.github.io?style=flat" alt="GitHub stars"></a>
</p>

---

## Features

- **Live countdowns** to the next action for each venue. If the abstract is due before the paper, the countdown follows the abstract.
- **Any time zone.** Deadlines are stored as the CFP states them (AoE, UTC offsets or IANA zones) and shown in your local time, AoE, UTC or a zone you pick.
- **Filters** by research domain, publication type and [CORE](https://portal.core.edu.au/conf-ranks/) rank, plus search, quick filters and sorting by deadline or event date.
- **List, table and timeline** views. Filters, sort, view and time zone are kept in the URL, so every view can be shared.
- **Calendar export and subscriptions.** Download an `.ics` for one venue with the milestones you need, or subscribe to a feed that updates when dates change.
- **Watchlist.** Star venues to keep them at hand and export them in one calendar file.
- **A page per venue** at `/venue/<id>/`, with every round, rebuttal and notification date.
- **Accessible.** Keyboard support, screen-reader text for countdowns, WCAG AA contrast, and light and dark themes.

## Calendar feeds

All feeds are generated at build time from [`_data/conferences.yml`](_data/conferences.yml). Event UIDs are stable, so a date change updates the existing event in your calendar instead of adding a copy.

| Feed | URL |
|---|---|
| All deadlines | `https://mpc-deadlines.github.io/calendar/all.ics` |
| Publication type | `/calendar/type/<conferences \| journals \| workshops \| posters \| schools \| misc>.ics` |
| Research domain | `/calendar/domain/<theory \| practical \| applied \| ml \| hardware \| sok \| position \| industry>.ics` |
| CORE rank | `/calendar/core/<a-star \| a \| b \| c \| national \| unranked \| not-classified>.ics` |
| Single venue | `/calendar/venue/<id>.ics` |

The **Subscribe** button on the site has copy buttons and instructions for Google Calendar, Apple Calendar and Outlook. Venue data is also available as JSON at [`/data/venues.json`](https://mpc-deadlines.github.io/data/venues.json).

## Scope

The hub lists academic conferences, journals, workshops, poster tracks and schools in cryptography, security and privacy, with a focus on secure multi-party computation (MPC) and related areas such as FHE and privacy-preserving machine learning. An entry should have:

- a published call for papers with a submission process and formatting guidelines;
- topics that include MPC, privacy-preserving computation or a closely related area;
- peer review, with named chairs or a programme committee.

New to MPC? [A Pragmatic Introduction to Secure Multi-Party Computation](https://eprint.iacr.org/2020/300) is a good starting point.

## Contributing

Additions and corrections are welcome. Pick whichever route suits you.

1. **Open an issue.** The [issue forms](https://github.com/mpc-deadlines/mpc-deadlines.github.io/issues/new/choose) cover adding a venue, updating or extending a deadline, and reporting an error. Each entry on the site has a **Suggest an edit** link that opens the update form with the venue filled in.
2. **Send a pull request.** Edit [`_data/conferences.yml`](_data/conferences.yml) following the [data schema](_data/SCHEMA.md), then run the validator. Each pull request is validated in CI and gets a preview link.
3. **Post in the [Telegram group](https://t.me/+sm414tMmhGhhNTA0).** Share the CFP link and a maintainer, helped by the [bot](bot/README.md), will open the pull request.

### Entry format

```yaml
- name: ACM CCS
  id: acm-ccs-2027
  description: ACM Conference on Computer and Communications Security
  year: 2027
  link: "https://www.sigsac.org/ccs/CCS2027/"
  abstract:
    - "2027-01-07 23:59"
    - "2027-04-22 23:59"
  deadline:
    - "2027-01-14 23:59"
    - "2027-04-29 23:59"
  rebuttal:
    - ["2027-03-17", "2027-03-20"]
    - ["2027-06-29", "2027-07-01"]
  notification: ["2027-04-09", "2027-07-17"]
  start: "2027-11-15"
  end: "2027-11-19"
  place: "Atlanta, USA"
  tags: [PRACT, APPLIED, CNF, COREAS]
```

A few rules:

- Write times exactly as the CFP gives them and set `timezone` (`AoE` by default, an IANA name such as `America/Los_Angeles`, or `UTC+7`).
- Quote every date.
- Keep entries in alphabetical order within their `# section` comment.
- The `id` is permanent: it is used for deep links and calendar UIDs. Each edition gets its own (`acm-ccs-2027`, `acm-ccs-2028`).
- Add a new edition as a new entry, next to the old one. Remove the old edition, together with its poster or industry tracks, only once its event is over and its tracks are closed. See [Rolling to a new edition](_data/SCHEMA.md#rolling-to-a-new-edition).

### Tags

Every entry has one publication type (`CNF`, `JRN`, `WK`, `PS`, `CRS`, `MISC`). Conferences, journals, workshops and posters also need at least one research domain (`THEORY`, `PRACT`, `APPLIED`, `PPML`, `HW`, `SOK`, `POS`, `IND`), and conferences need one CORE rank (`COREAS`, `COREA`, `COREB`, `COREC`, `COREN`, `COREU`, `COREO`). Two status tags cover venues without a CFP yet:

- `EXP`: announced, CFP not out yet. Dates follow the previous edition.
- `EXPCFP`: event confirmed with dates and location, CFP pending.

The full list is in [`_data/filters.yml`](_data/filters.yml), and every field, ordering rule and validator check is in [`_data/SCHEMA.md`](_data/SCHEMA.md).

## Running locally

Requires Ruby 3.1 or later and Bundler.

```bash
bundle install
bundle exec ruby scripts/validate.rb   # check the data
bundle exec jekyll serve               # http://localhost:4000
```

`jekyll serve` does not reload `_plugins/`, so restart it after changing them.

## How it is built

- **Static site.** [Jekyll](https://jekyllrb.com/) with custom plugins in [`_plugins/`](_plugins) that normalise the data, convert time zones, and generate venue pages, calendar feeds and JSON. The browser code is plain JavaScript with no framework or dependencies.
- **Single source of truth.** All content comes from [`_data/conferences.yml`](_data/conferences.yml).
- **CI.** [`validate.yml`](.github/workflows/validate.yml) runs the validator, the build and an iCalendar check on every pull request. [`preview.yml`](.github/workflows/preview.yml) publishes a preview for each pull request. [`deploy.yml`](.github/workflows/deploy.yml) publishes `main` to GitHub Pages.

## Acknowledgements

Maintained by [Ajith Suresh](https://ajithsuresh.github.io/). The first version of this hub was inspired by [sec-deadlines](https://sec-deadlines.github.io). Fonts are [IBM Plex](https://github.com/IBM/plex), under the SIL Open Font License.

## Licence

[MIT](LICENSE)
