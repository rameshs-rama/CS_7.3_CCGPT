"""Alphabetical order as the approved screens show it: letters before case and accents, punctuation before digits."""
import unicodedata

_BEFORE_LETTERS = {c: n for n, c in enumerate("_-‐–—,;:!?.'‘’\"“”()[]{}@*/\\&#%`^+<=>|~$")}
_LIGATURES = str.maketrans({"œ": "oe", "Œ": "OE", "æ": "ae", "Æ": "AE", "ß": "ss"})


def _base(c):
    if c.isspace():
        return (0, 0, " ")
    if c in _BEFORE_LETTERS:
        return (1, _BEFORE_LETTERS[c], c)
    if c.isdigit():
        return (3, 0, c)
    return (4, 0, c.lower()) if c.isalpha() else (2, 0, c)


def alphabetical(text):
    """Sort key close to String.localeCompare for the names used in this desk."""
    parts = unicodedata.normalize("NFD", str(text or "")).translate(_LIGATURES)
    letters = [c for c in parts if not unicodedata.combining(c)]
    return [_base(c) for c in letters], [c for c in parts if unicodedata.combining(c)], [c.isupper() for c in letters]
