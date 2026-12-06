# 🚀 MPC Deadlines Hub

Welcome to the **MPC Deadlines Hub**, your one-stop destination for keeping track of the latest deadlines for top Multi-Party Computation (MPC) conferences, journals, and workshops! 📅✨

## 🤔 What is MPC?

Secure Multi-party Computation (MPC) allows a set of mutually distrusting parties to perform a joint computation over their private inputs while preserving the privacy of their individual inputs. Curious to learn more? Check out this **[MPC overview](https://eprint.iacr.org/2020/300)**! 🔍🔐

## 🚀 Adding/updating a conference

Want to contribute? Awesome! Here’s how:

* **Easiest:** open an issue with one of the [guided forms](https://github.com/mpc-deadlines/mpc-deadlines.github.io/issues/new/choose) (Add a venue, Update/extend a deadline, Report an error). Every entry on the site also has a ✎ **Suggest an edit** link that opens the update form with the venue already filled in.
* **Pull request:** edit `_data/conferences.yml` following the [data schema](_data/SCHEMA.md), run `bundle exec ruby scripts/validate.rb`, and send a pull request. 🎉 CI validates the data and posts a preview link.
* Time zones: write times exactly as the CFP states them and set `timezone:` (`AoE` is the default; use IANA names like `America/Los_Angeles`, or `UTC+7`). No more inverted `Etc/GMT` signs. 🙌

💡 **Too lazy to create a pull request?** No worries! Drop a message on our **[Telegram Group](https://t.me/+sm414tMmhGhhNTA0)** 📢, and we’ll update the entries for you! 😎🚀

### ✅ Is my entry in scope?

This page is meant to host academic conferences, journals, workshops, and related event deadlines.

Ask yourself these questions before adding an entry:

- 📝 Is there a "Call For Papers"? A submission link? Formatting guidelines (page limits, style guides, etc.)?
- 🔐 Does it mention 'secure multi-party computation', 'MPC', or 'privacy-preserving computing' in its topics?
- 🧐 Is there a peer-review process? Are there named general/program chairs or a program committee?

If you answered **YES** to all of the above, congratulations! Your conference/workshop is a great fit! 🎯

### 🏆 Conference entry record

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

📌 Every field, the ordering rules and the time-zone formats are documented in **[`_data/SCHEMA.md`](_data/SCHEMA.md)**. Keep entries alphabetical within their `# section` comment, and quote all dates.

### 📅 Calendar feeds

Everything is generated from `conferences.yml` at build time. Never edit `.ics` files by hand.

* All deadlines: `https://mpc-deadlines.github.io/calendar/all.ics`
* Per publication type / research domain / CORE rank: `/calendar/type/conferences.ics`, `/calendar/domain/theory.ics`, `/calendar/core/a-star.ics`, …
* Per venue: `/calendar/venue/<id>.ics`

Use **Subscribe** on the site for copy buttons and Google/Apple/Outlook instructions.

### 🛠️ Running locally

```bash
bundle install
bundle exec ruby scripts/validate.rb   # data checks
bundle exec jekyll serve               # http://localhost:4000
```

### 🏷️ Tags - Shortlisting Made Easy! 🚀

We use three sets of tags that act as filters to help you quickly find relevant entries. 

- **First filter**: Research Domain (e.g., THEORY, PRACT, APPLIED, etc.)
- **Second filter**: Publication Type (e.g., CNF, JRN, WK, PS, etc.)
- **Third filter**: [CORE](https://portal.core.edu.au/conf-ranks/) Ranking (e.g., COREAS, COREA, COREB, etc.)

For the full list of tags, check out [`/_data/filters.yml`](https://github.com/mpc-deadlines/mpc-deadlines.github.io/blob/main/_data/filters.yml). 🏷️

#### 🔥 Special Case: `EXP` Tag

For an event that has been **announced** but the Call for Papers is **not yet available**, you can still add an entry! Just make sure to:
- Include the `EXP` tag.
- Fill in details based on the **previous year’s** event.
- This will internally set some of the fields to default placeholder values (e.g., `comment: "CFP yet to be announced"`).

#### 🔥 Special Case: `EXPCFP` Tag

Sometimes, an event is already **confirmed** and has public details like **dates, location, and venue**, but the **CFP hasn't been published yet**. In this case, use the `EXPCFP` tag.

- This is a more specific version of the `EXP` tag.
- Use `EXPCFP` when the event is definitely happening, but the CFP is **not yet available**.
- As with `EXP`, base your entry on the most recent available details.

This helps signal to others that the event is expected, even though submission details are still pending. 🔍

🔥 **Let's make MPC deadlines easy to track—together!** 🚀


## 🙏 Acknowledgements

Thanks to the amazing **[sec-deadlines](https://sec-deadlines.github.io)** page, which inspired the initial version of this hub. 🙌