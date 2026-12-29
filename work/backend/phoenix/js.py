"""Small helpers that keep the reference's date and text semantics in the Python port."""
import json
import re
from datetime import datetime, timedelta, timezone

IST = timedelta(hours=5, minutes=30)
_ZONED = re.compile(r"(?:Z|[+-]\d{2}:\d{2})$")
_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$")


def iso(value: datetime) -> str:
    """Date.prototype.toISOString: UTC, milliseconds, Z."""
    value = value.astimezone(timezone.utc)
    return value.strftime("%Y-%m-%dT%H:%M:%S.") + f"{value.microsecond // 1000:03d}Z"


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
    except ValueError:
        return None
    return round(parsed.timestamp() * 1000)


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


# String.prototype.trim: Unicode spaces and the byte-order mark, but not other control characters.
_BLANKS = " \t\n\r\v\f\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


def trim(value) -> str:
    return str(value or "").strip(_BLANKS)


def squash(value) -> str:
    """Trimmed, lower-case, single-spaced text used for case-insensitive comparisons."""
    return re.sub(r"\s+", " ", trim(value).lower())
