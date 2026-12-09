"""
Use Groq (Llama 3.3 70B) to extract structured conference data from a scraped page.
When a prior-year entry exists in conferences.yml, it is passed in so the model
can inherit stable fields (domain tags, type, CORE rank) rather than guessing.
"""
import json
import re
import yaml
from openai import OpenAI
from config import GROQ_API_KEY

_client = OpenAI(
    api_key=GROQ_API_KEY,
    base_url="https://api.groq.com/openai/v1",
)
_MODEL = "llama-3.3-70b-versatile"

# ── Tool schema (OpenAI function-calling format) ───────────────────────────────

_TOOL: dict = {
    "type": "function",
    "function": {
    "name": "submit_conference_entry",
    "description": "Submit extracted and validated conference deadline data.",
    "parameters": {
        "type": "object",
        "required": ["in_scope"],
        "properties": {
            # Scope gate
            "in_scope": {
                "type": "boolean",
                "description": (
                    "True if the page is a CFP or conference/workshop page AND topics include any of: "
                    "MPC / secure multi-party computation / privacy-preserving computing / "
                    "cryptography / trusted execution environments / trusted computing / "
                    "TEEs / secure enclaves / security and privacy / privacy-enhancing. "
                    "A CFP page with topics listed is sufficient even if the submission link is not yet live."
                ),
            },
            "out_of_scope_reason": {
                "type": ["string", "null"],
                "description": "Required when in_scope is false. Explain which criterion failed. null when in_scope is true.",
            },
            # Core fields
            "name": {
                "type": "string",
                "description": "Short conference name WITHOUT year (e.g. ACM CCS, CRYPTO, WAHC).",
            },
            "description": {"type": "string", "description": "Full conference name."},
            "year": {"type": "integer", "description": "Year the event takes place."},
            "link": {"type": "string", "description": "Official event homepage URL."},
            # Deadline fields
            "deadline": {
                "type": ["array", "null"],
                "items": {"type": "string"},
                "description": (
                    "Submission deadline(s) as 'YYYY-MM-DD HH:MM' strings "
                    "(24 h, no timezone suffix — that goes in the timezone field). "
                    "null when not yet published."
                ),
            },
            "abstract": {
                "type": ["array", "null"],
                "items": {"type": ["string", "null"]},
                "description": (
                    "Abstract / registration deadline per submission round as 'YYYY-MM-DD HH:MM' "
                    "(same timezone as `deadline`; null for rounds without one). null if none."
                ),
            },
            "rebuttal": {
                "type": ["array", "null"],
                "items": {"type": "array", "items": {"type": "string"}},
                "description": "Rebuttal window per round as [start, end] pairs of 'YYYY-MM-DD'. null if none.",
            },
            "early_reject": {
                "type": ["array", "null"],
                "items": {"type": "string"},
                "description": "Early-reject notification date per round, 'YYYY-MM-DD'. null if none.",
            },
            "notification": {
                "type": ["array", "null"],
                "items": {"type": "string"},
                "description": "Final notification date per round, 'YYYY-MM-DD'. null if none.",
            },
            "timezone": {
                "type": ["string", "null"],
                "description": (
                    "Timezone the deadlines are stated in: 'AoE', 'UTC', 'UTC+7', or an IANA name "
                    "such as 'America/Los_Angeles' (never abbreviations like PT/EDT). "
                    "null means AoE (UTC-12), which is the default."
                ),
            },
            "start": {"type": ["string", "null"], "description": "First day of the event, 'YYYY-MM-DD'."},
            "end": {"type": ["string", "null"], "description": "Last day of the event, 'YYYY-MM-DD'."},
            "place": {"type": ["string", "null"], "description": "City, Country."},
            "comment": {
                "type": ["string", "null"],
                "description": "Notable notes: notification dates, multiple rounds, etc.",
            },
            "conference": {
                "type": ["string", "null"],
                "description": (
                    "If this is a workshop co-located with a main conference, "
                    "the short name of that conference (e.g. 'CCS'). null otherwise."
                ),
            },
            # Tags
            "domain_tags": {
                "type": "array",
                "items": {
                    "type": "string",
                    "enum": ["THEORY", "PRACT", "APPLIED", "PPML", "HW", "SOK", "POS", "IND"],
                },
                "description": "Pick ALL that apply. See system prompt for definitions.",
            },
            "type_tag": {
                "type": "string",
                "enum": ["CNF", "JRN", "WK", "PS", "CRS", "MISC"],
                "description": "Pick exactly one publication / event type.",
            },
            "core_tag": {
                "type": "string",
                "enum": ["COREAS", "COREA", "COREB", "COREC", "COREN", "COREU", "COREO"],
                "description": (
                    "CORE portal ranking. If a prior entry is supplied, copy its "
                    "CORE tag — rankings rarely change year to year."
                ),
            },
            "status": {
                "type": "string",
                "enum": ["FULL", "EXPCFP", "EXP"],
                "description": (
                    "FULL = submission deadline dates are on the page. "
                    "EXPCFP = dates/venue confirmed but CFP deadline not yet published. "
                    "EXP = event announced only; no dates or CFP yet."
                ),
            },
        },
        "required": [
            "in_scope", "name", "year", "link",
            "domain_tags", "type_tag", "core_tag", "status",
        ],
        # Note: outer required is just ["in_scope"] — these inner fields are
        # required when in_scope=true but Groq validates at schema level so
        # we rely on the prompt to instruct the model to fill them.
    },
    },
}

# ── System prompt ──────────────────────────────────────────────────────────────

_SYSTEM = """\
You extract academic conference information for the MPC Deadlines Hub, which tracks \
deadlines for Multi-Party Computation (MPC), cryptography, privacy-preserving computing, \
and closely related security/theory venues.

SCOPE — an event is in-scope when BOTH are true:
  1. The page is a CFP or conference/workshop page with academic topics listed.
     A CFP page is sufficient even if the submission link or formatting guidelines
     are not yet live — many conferences post the call before the submission system opens.
  2. Topics include any of: MPC / secure multi-party computation /
     privacy-preserving computing / cryptography / trusted execution environments /
     trusted computing / TEEs / secure enclaves / security and privacy / privacy-enhancing

Only mark in_scope=false if the page is clearly not a research venue (e.g. a product page,
a blog post, a company announcement, or completely unrelated to security/cryptography).

DOMAIN TAGS (pick all that apply):
  THEORY  – theoretical / foundational research
  PRACT   – practical MPC systems and protocols
  APPLIED – applied cryptography (not purely theoretical)
  PPML    – privacy-preserving machine learning
  HW      – hardware security / implementations
  SOK     – systematization-of-knowledge papers track
  POS     – position papers track
  IND     – industry / industrial / applied data science paper track (use only when the page is that track's own call)

TYPE TAG (pick exactly one):
  CNF  – conference
  JRN  – journal
  WK   – workshop
  PS   – poster session
  CRS  – crypto school / summer school
  MISC – anything else

CORE RANK (pick one):
  COREAS  A* | COREA  A | COREB  B | COREC  C | COREN  National | COREU  Unranked | COREO  Not classified
  If a prior entry is given → copy its CORE tag unchanged unless you have strong evidence it changed.
  IMPORTANT: Workshops (WK), poster sessions (PS), crypto schools (CRS), and MISC events do NOT have a CORE ranking — still provide core_tag as COREO, it will be dropped automatically.
  For conferences and journals, use COREO if you are not certain — the rank will be verified against the CORE portal automatically.

STATUS RULES:
  FULL    → the page has actual submission deadline date(s)
  EXPCFP  → event is confirmed (dates + venue known) but submission deadline not yet published
  EXP     → event only announced; no dates, no CFP yet

For EXP and EXPCFP entries, fill in as many fields as possible from the page or prior year.

DATES: give every date with its full year. Times exactly as the CFP states them, \
with the zone in `timezone` (IANA name, 'UTC+7' style offset, or null for AoE). \
Per-round lists must have one item per submission deadline, in the same order.
"""


# ── Public API ─────────────────────────────────────────────────────────────────

def extract(page_text: str, url: str, prior_entry: dict | None = None) -> dict:
    """
    Call Claude to extract a structured conference entry.
    *prior_entry* is the most recent existing entry for this conference (if any).
    Returns Claude's tool-call input dict.
    """
    prior_block = ""
    if prior_entry:
        prior_yaml = yaml.dump(prior_entry, default_flow_style=False, allow_unicode=True)
        prior_block = (
            "\n\nPRIOR YEAR ENTRY — inherit domain_tags, type_tag, core_tag "
            "unless the page clearly contradicts them:\n"
            f"```yaml\n{prior_yaml}```\n"
        )

    response = _client.chat.completions.create(
        model=_MODEL,
        tools=[_TOOL],
        tool_choice={"type": "function", "function": {"name": "submit_conference_entry"}},
        messages=[
            {"role": "system", "content": _SYSTEM},
            {
                "role": "user",
                "content": (
                    f"URL: {url}"
                    f"{prior_block}"
                    f"\n\nPAGE TEXT:\n{page_text}"
                ),
            },
        ],
    )

    tool_calls = response.choices[0].message.tool_calls
    if tool_calls and tool_calls[0].function.name == "submit_conference_entry":
        return json.loads(tool_calls[0].function.arguments)

    raise RuntimeError("Groq did not invoke the extraction tool")


_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_DT_RE = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$")
_SUFFIX = {"PS": "posters", "WK": "workshop", "CRS": "school", "MISC": "misc", "JRN": "journal"}


def make_id(name: str, year: int, type_tag: str = "", taken: set | None = None) -> str:
    """Stable venue id, e.g. 'ACM CCS' 2027 -> 'acm-ccs-2027' (see _data/SCHEMA.md)."""
    s = name.lower().replace("&", "").replace("@", "-at-").replace("+", "-")
    base = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    vid = f"{base}-{year}"
    if taken and vid in taken:
        vid = f"{vid}-{_SUFFIX.get(type_tag, 'track')}"
    return vid


def _clean_list(vals, pattern):
    """Keep a per-round list only if every non-null item matches *pattern*."""
    if not vals:
        return None
    vals = [v.strip() if isinstance(v, str) else v for v in vals]
    if all(v is None or (isinstance(v, str) and pattern.match(v)) for v in vals) and any(vals):
        return vals
    return None


def to_entry(data: dict) -> dict:
    """
    Convert Groq's raw output dict into a conferences.yml-ready dict,
    with fields in the canonical order and correct tag list.
    """
    # Guard against empty enum values when LLM couldn't determine them
    type_tag = data.get("type_tag") or "CNF"
    core_tag = data.get("core_tag") or "COREO"

    # Workshops, poster sessions, crypto schools and misc events have no CORE ranking
    _unranked_types = {"WK", "PS", "CRS", "MISC"}
    if type_tag in _unranked_types:
        tags = list(data.get("domain_tags") or []) + [type_tag]
    else:
        tags = list(data.get("domain_tags") or []) + [type_tag, core_tag]
    status = data.get("status") or "FULL"
    if status == "EXP":
        tags.append("EXP")
    elif status == "EXPCFP":
        tags.append("EXPCFP")

    entry: dict = {}

    for key in ("name", "description", "year", "link"):
        if data.get(key) is not None:
            entry[key] = data[key]
    if entry.get("name") and entry.get("year"):
        entry["id"] = make_id(entry["name"], entry["year"], type_tag)

    if data.get("deadline"):
        entry["deadline"] = data["deadline"]

    if data.get("timezone"):
        entry["timezone"] = data["timezone"]

    ab = _clean_list(data.get("abstract"), _DT_RE)
    if ab:
        entry["abstract"] = ab
    reb = data.get("rebuttal")
    if reb and all(isinstance(p, list) and len(p) == 2 and all(_DATE_RE.match(str(x)) for x in p) for p in reb):
        entry["rebuttal"] = reb
    for key in ("early_reject", "notification"):
        vals = _clean_list(data.get(key), _DATE_RE)
        if vals:
            entry[key] = vals

    if data.get("start") and _DATE_RE.match(str(data["start"])):
        entry["start"] = data["start"]
        if data.get("end") and _DATE_RE.match(str(data["end"])):
            entry["end"] = data["end"]

    if data.get("place"):
        entry["place"] = data["place"]

    if data.get("comment"):
        entry["comment"] = data["comment"]
    elif data["status"] == "EXP":
        entry["comment"] = "CFP yet to be announced"
    elif data["status"] == "EXPCFP":
        entry["comment"] = "Submission details TBA"

    # Only add `conference` for actual workshops — never for conferences/journals
    if data.get("conference") and data["type_tag"] == "WK":
        entry["conference"] = data["conference"]

    entry["tags"] = tags
    return entry
