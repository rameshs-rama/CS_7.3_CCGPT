"""Small helpers that keep the reference's date and text semantics in the Python port."""
import json
import re
import unicodedata
from datetime import datetime, timedelta, timezone

IST = timedelta(hours=5, minutes=30)
_ZONED = re.compile(r"(?:Z|[+-]\d{2}:\d{2})$")
_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$")


def iso(value: datetime) -> str:
    """Date.prototype.toISOString: UTC, milliseconds, Z."""
    value = value.astimezone(timezone.utc)
    return value.strftime("%Y-%m-%dT%H:%M:%S.") + f"{value.microsecond // 1000:03d}Z"


def size(text):
    """Length as the browser and the reference count it: an emoji is two."""
    return len((text or "").encode("utf-16-le", "surrogatepass")) // 2


def storable(value):
    """A copy that PostgreSQL can keep: a NUL or half an emoji becomes the replacement character. For the record of a refusal, which must never be lost."""
    if isinstance(value, dict):
        return {storable(k): storable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [storable(v) for v in value]
    return re.sub("[\x00\ud800-\udfff]", "\ufffd", value) if isinstance(value, str) else value


def stamp(value: str) -> str:
    """Form times without a zone are IST."""
    return value if _ZONED.search(value or "") else (value or "") + "+05:30"


def ms(value):
    """Date.parse for ISO text. None when the value is not a valid date."""
    if isinstance(value, datetime):
        return int(value.timestamp() * 1000)
    if not isinstance(value, str) or not _ISO.match(value):
        return None
    try:
        if "T" not in value:
            parsed = datetime.fromisoformat(value).replace(tzinfo=timezone.utc)
        else:
            parsed = datetime.fromisoformat(stamp(value))
        parsed = parsed.astimezone(timezone.utc)
    except (ValueError, OverflowError):
        return None
    # A slip such as year 0026 is not a date anyone means, and the edges of the calendar overflow.
    return round(parsed.timestamp() * 1000) if 1000 <= parsed.year <= 9000 else None


def from_ms(value) -> str:
    return iso(datetime.fromtimestamp(value / 1000, tz=timezone.utc))


def future(hours=24, base=None) -> str:
    return from_ms(ms(base) + round(hours * 3600000))


def ist_date(value) -> str:
    return from_ms(ms(value) + 19800000)[:10]


def ist_local(value) -> str:
    """Value for a datetime-local control in IST."""
    return from_ms(ms(value) + 19800000)[:16]


def canonical(value) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def js_json(value) -> str:
    """JSON.stringify: insertion order, compact, unescaped unicode, integral floats without .0."""
    def fix(v):
        if isinstance(v, float) and v.is_integer():
            return int(v)
        if isinstance(v, dict):
            return {k: fix(x) for k, x in v.items()}
        if isinstance(v, (list, tuple)):
            return [fix(x) for x in v]
        return v
    return json.dumps(fix(value), ensure_ascii=False, separators=(",", ":"))


def pick(record, keys):
    """The named fields that exist, as JSON.stringify writes them: a missing field is left out."""
    return {k: record[k] for k in keys if k in (record or {})}


def same_json(left, right) -> bool:
    """Two saved scope strings describe the same thing. Field order carries no meaning and is not kept by the database."""
    try:
        return bool(left) and bool(right) and json.loads(left) == json.loads(right)
    except (TypeError, ValueError):
        return False


# String.prototype.trim: Unicode spaces and the byte-order mark, but not other control characters.
BLANKS = " \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


def trim(value) -> str:
    return str(value or "").strip(BLANKS)


def squash(value) -> str:
    """Trimmed, lower-case, single-spaced text used for case-insensitive comparisons."""
    return re.sub(r"\s+", " ", trim(value).lower())


# Drawn as nothing although they are not spaces: fillers, joiners of no effect and variation marks.
_UNSEEN = re.compile("[\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2800\u3164\ufe00-\ufe0f\uffa0\U00013441\U00013442\U0001d159\U000e0100-\U000e01ef]")
_JOINERS = "\u200c\u200d"


def can_be_seen(value):
    """True when at least one character shows on screen. An accent or a filler alone does not."""
    return any(unicodedata.category(c)[0] not in "CZM" and not _UNSEEN.match(c) for c in value)


def written(value) -> str:
    """The trimmed text, or nothing when no character of it can be seen."""
    text = trim(value)
    return text if can_be_seen(text) else ""


def has_hidden(value):
    """Characters nobody can see. Joiners count unless the script needs them, as in Hindi or Persian."""
    for n, c in enumerate(value):
        if c in _JOINERS:
            before, after = value[n - 1:n], value[n + 1:n + 2]
            base = next((b for b in reversed(value[:n]) if not unicodedata.combining(b)), "")  # a letter keeps its accents
            virama = 9 in [unicodedata.combining(x) for x in (before, after) if x] and before and after.strip()
            arabic = c == "\u200c" and base and after and unicodedata.bidirectional(base) == "AL" and (unicodedata.bidirectional(after) == "AL" or after.isdigit())
            if not (virama or arabic or before and unicodedata.combining(before) == 9 and not after.strip()):
                return True
        elif unicodedata.category(c) in ("Cf", "Cc", "Cn", "Co", "Cs") or _UNSEEN.match(c):
            return True
    return bool(value) and not can_be_seen(value)


_VARIANTS = str.maketrans({**dict.fromkeys("\u2010\u2011\u2012\u2013\u2014\u2015\u2212", "-"), **dict.fromkeys("\u2018\u2019\u02bc\u2032", "'"), "\u064a": "\u06cc", "\u0649": "\u06cc", "\u0643": "\u06a9"})


def same_look(value):
    """One spelling for comparing names: width, case, spacing, joiners, dashes, apostrophes and keyboard variants of a letter make no difference."""
    text = re.sub(r"\s+", " ", unicodedata.normalize("NFKC", re.sub("[\u200c\u200d]", "", trim(value))))
    return text.translate(_VARIANTS).casefold()


_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec")


def shown(value) -> str:
    """A time as the screens print it: 29 Dec 2026, 02:30 pm IST."""
    at = ms(stamp(value)) if value else None
    if at is None:
        return "Not recorded"
    t = datetime.fromtimestamp(at / 1000, tz=timezone.utc) + IST
    return f"{t.day:02d} {_MONTHS[t.month - 1]} {t.year}, {t.hour % 12 or 12:02d}:{t.minute:02d} {'pm' if t.hour >= 12 else 'am'} IST"
