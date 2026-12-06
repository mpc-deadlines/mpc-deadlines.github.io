"""
Edition rollover rules in yaml_handler.apply_change.

Run from the bot folder:  python -m unittest discover -s tests -v

Dates are relative to today, so the tests keep working as time passes.
"""
import os
import sys
import unittest
from datetime import date, timedelta

import yaml

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from yaml_handler import apply_change  # noqa: E402


def day(offset: int) -> str:
    return (date.today() + timedelta(days=offset)).isoformat()


def at(offset: int) -> str:
    return f"{day(offset)} 23:59"


def ccs_file(*, main_deadline, event_start, event_end, poster_deadline=None, main_tags=None):
    main_tags = main_tags or ["PRACT", "APPLIED", "CNF", "COREAS"]
    out = f"""# CORE A*

- name: ACM CCS
  id: acm-ccs-2027
  description: ACM Conference on Computer and Communications Security
  year: 2027
  link: "https://www.sigsac.org/ccs/CCS2027/"
  deadline: ["{main_deadline}"]
  start: "{event_start}"
  end: "{event_end}"
  place: "Atlanta, USA"
  tags: [{", ".join(main_tags)}]

- name: ZZZ Other
  id: zzz-other-2027
  description: Unrelated venue
  year: 2027
  link: "https://example.org/zzz"
  deadline: ["{at(30)}"]
  tags: [THEORY, CNF, COREAS]

# Posters
"""
    if poster_deadline:
        out += f"""
- name: ACM CCS
  id: acm-ccs-2027-posters
  description: ACM CCS poster track
  year: 2027
  link: "https://www.sigsac.org/ccs/CCS2027/posters"
  deadline: ["{poster_deadline}"]
  parent: acm-ccs-2027
  tags: [PRACT, PS]
"""
    return out


def ccs_2028(tags=None):
    return {
        "name": "ACM CCS",
        "id": "acm-ccs-2028",
        "year": 2028,
        "link": "https://www.sigsac.org/ccs/CCS2028/",
        "deadline": [at(60)],
        "tags": tags or ["PRACT", "APPLIED", "CNF", "COREAS"],
    }


def ids(content: str) -> list:
    return [e["id"] for e in yaml.safe_load(content)]


def by_id(content: str) -> dict:
    return {e["id"]: e for e in yaml.safe_load(content)}


class Rollover(unittest.TestCase):
    def test_poster_still_open_keeps_previous_edition(self):
        """Paper deadline passed, 2028 CFP out, 2027 posters still open:
        2028 is added and 2027 stays, with its poster track still linked."""
        src = ccs_file(main_deadline=at(-200), event_start=day(60), event_end=day(64),
                       poster_deadline=at(20))
        out, action = apply_change(src, ccs_2028())
        got = by_id(out)
        self.assertIn("acm-ccs-2027", got)
        self.assertIn("acm-ccs-2028", got)
        self.assertEqual(got["acm-ccs-2027-posters"]["parent"], "acm-ccs-2027")
        self.assertTrue(action.startswith("insert"))
        self.assertIn("kept", action)

    def test_event_not_over_keeps_previous_edition(self):
        """No tracks, but the 2027 event has not happened yet."""
        src = ccs_file(main_deadline=at(-200), event_start=day(10), event_end=day(14))
        out, _ = apply_change(src, ccs_2028())
        self.assertIn("acm-ccs-2027", ids(out))
        self.assertIn("acm-ccs-2028", ids(out))

    def test_finished_edition_is_replaced_with_its_tracks(self):
        """Event over and poster closed: 2028 replaces 2027 in place and the
        2027 poster track is removed with it."""
        src = ccs_file(main_deadline=at(-300), event_start=day(-20), event_end=day(-16),
                       poster_deadline=at(-90))
        out, action = apply_change(src, ccs_2028())
        got = ids(out)
        self.assertNotIn("acm-ccs-2027", got)
        self.assertNotIn("acm-ccs-2027-posters", got)
        self.assertIn("acm-ccs-2028", got)
        self.assertIn("zzz-other-2027", got)
        self.assertLess(got.index("acm-ccs-2028"), got.index("zzz-other-2027"),
                        "replaced in place, not appended")
        self.assertIn("1 track", action)
        self.assertNotIn("parent: acm-ccs-2027\n", out)
        self.assertIn("# Posters", out, "section comments are kept")

    def test_new_edition_drops_last_years_event_dates(self):
        src = ccs_file(main_deadline=at(-300), event_start=day(-20), event_end=day(-16))
        out, _ = apply_change(src, ccs_2028())
        new = by_id(out)["acm-ccs-2028"]
        self.assertNotIn("start", new)
        self.assertNotIn("end", new)
        self.assertEqual(new["place"], "Atlanta, USA")

    def test_previous_year_placeholder_is_superseded(self):
        src = ccs_file(main_deadline=at(-10), event_start=day(200), event_end=day(204),
                       main_tags=["PRACT", "APPLIED", "CNF", "COREAS", "EXP"])
        out, _ = apply_change(src, ccs_2028())
        self.assertNotIn("acm-ccs-2027", ids(out))
        self.assertIn("acm-ccs-2028", ids(out))

    def test_placeholder_with_open_track_is_kept(self):
        src = ccs_file(main_deadline=at(-10), event_start=day(200), event_end=day(204),
                       poster_deadline=at(15),
                       main_tags=["PRACT", "APPLIED", "CNF", "COREAS", "EXP"])
        out, _ = apply_change(src, ccs_2028())
        self.assertIn("acm-ccs-2027", ids(out))

    def test_poster_cfp_is_not_a_duplicate_of_main(self):
        """Main CCS 2027 is fully tracked; a 2027 poster CFP shares its name and
        year but is a different type, so it is added, not reported as duplicate."""
        src = ccs_file(main_deadline=at(30), event_start=day(200), event_end=day(204))
        poster = {"name": "ACM CCS", "id": "acm-ccs-2027-posters", "year": 2027,
                  "link": "https://www.sigsac.org/ccs/CCS2027/posters",
                  "deadline": [at(150)], "tags": ["PRACT", "PS"]}
        out, action = apply_change(src, poster)
        self.assertNotEqual(action, "duplicate")
        self.assertIn("acm-ccs-2027-posters", ids(out))
        self.assertIn("acm-ccs-2027", ids(out))

    def test_main_rollover_never_touches_a_poster_of_the_same_year(self):
        """Replacing main 2027 must not edit the 2027 poster entry, which has the
        same name and year."""
        src = ccs_file(main_deadline=at(-300), event_start=day(-20), event_end=day(-16),
                       poster_deadline=at(40))
        out, _ = apply_change(src, ccs_2028())
        got = by_id(out)
        self.assertIn("acm-ccs-2027-posters", got)  # open track blocks retirement
        self.assertIn("acm-ccs-2027", got)

    def test_single_string_deadline(self):
        src = ccs_file(main_deadline=at(-300), event_start=day(-20), event_end=day(-16))
        src = src.replace(f'deadline: ["{at(-300)}"]', f'deadline: "{at(-300)}"')
        out, _ = apply_change(src, ccs_2028())
        self.assertNotIn("acm-ccs-2027", ids(out))


if __name__ == "__main__":
    unittest.main()
