"""Words that route an enquiry to a person (reference: triage-signals.js, ai-assist-v7.js reviewFlags).

These signals never diagnose a cause, send advice or close a case (MD-06). The patterns are the
approved ones, plus ADDED: plain reports of an injury, a double charge or legal action that the
reference overlooks. Those can only send more messages to a person, never fewer. Accents are removed and spacing is evened out for detection only; the
original text is kept. "bank  dispute" with two spaces is therefore caught, which the reference misses.
"""
import re
import unicodedata

_MARKS = re.compile("[\u0300-\u036f]")
_SPACES = re.compile(r"\s+")


def _plain(value):
    text = _MARKS.sub("", unicodedata.normalize("NFD", str(value or "")))
    return _SPACES.sub(" ", text.replace("\ufeff", " "))


def fold(value):
    return _plain(value).lower()


def _compile(pattern, flags=0):
    return re.compile(pattern, re.ASCII | flags)


_EQUIPMENT = [_compile(p) for p in (
    r"\b(?:burn(?:s|ed|t|ing)?)\s+out\b",
    r"\b(?:burnt|burned)\s+(?:out\s+)?(?:indicator|fuse|led|bulb|wire|motor|circuit|light)\b",
    r"\b(?:voyant|indicateur|fusible|moteur|ampoule)\s+(?:(?:a|est)\s+)?brulee?\b",
)]
_INJURY = [(language, signal, _compile(p)) for language, signal, p in (
    ("French", "Bleeding", r"\b(?:saign(?:e\w*|ais|ait|ons|ant\w*)|sang|hemorragie)\b"),
    ("French", "Burn", r"\b(?:brul(?:e\w*|ure\w*|ant\w*|ait|ais)|ebouillant\w*)\b"),
    ("English", "Bleeding", r"\b(?:bleed(?:ing|s)?|bled|blood(?:y)?|ha?emorrhag\w*)\b"),
    ("English", "Burn", r"\b(?:burn(?:s|t|ed|ing)?|scald(?:ed|ing|s)?)\b"),
    ("English", "Injury", r"\b(?:hurt(?:s|ing)?|wound(?:ed|s)?|lacerat\w*|cut (?:my|his|her|our|their|the) (?:finger|hand|arm|leg|mouth|skin|lip)s?)\b"),
    ("French", "Injury", r"\b(?:bless\w*|coupure\w*|(?:me|se|s['’]est|suis|est) coupe\w*|plaie|douleur\w*)\b"),
)]
_WHOSE = r"(?:my|his|her|our|their|the|a|your)"
_BODY = r"(?:finger|thumb|toe|hand|wrist|arm|elbow|leg|knee|foot|feet|ankle|face|head|eye|ear|nose|mouth|lip|skin|neck|back)"
_ADDED_INJURY = [(language, "Injury", _compile(p)) for language, p in (
    ("English", rf"\b(?:cut|cutting|cuts|sliced|gashed|grazed|slashed) (?:my ?self|him ?self|her ?self|them ?sel(?:f|ves)|our ?selves|your ?self|{_WHOSE} (?:\w+ )?{_BODY}s?)\b"),
    ("English", rf"\b(?:cuts?|gash(?:es)?|bruis\w*|swelling|glass|shards?|splinters?) (?:\w+ ){{0,2}}(?:on|to|in|into) {_WHOSE} (?:\w+ )?{_BODY}s?\b"),
    ("English", r"\b(?:electric(?:al)? shocks?|electrocut\w*|(?:got|gets|get|gave (?:me|him|her|us|them)) (?:a |an )?(?:\w+ )?shock from|(?:explod|burst)\w* (?:in|into|on|near) (?:my|his|her|our|their) (?:face|hands?|eyes?|arms?))\b"),
    ("French", r"\b(?:choc electrique|decharge electrique|electrocut\w*|(?:explose|eclate) (?:au|dans la|dans les|sur (?:la|le|les|ma|mon|mes|sa|son|ses)) (?:visage|figure|mains?|yeux|bras)|coupe(?:e|s|es)? (?:le|la|les|au|a la|aux) (?:doigts?|pouce|mains?|bras|jambes?|pieds?|visage|levres?))\b"),
)]
_FRENCH = _compile(r"\b(?:mon|ma|mes|je|nous|fils|fille|enfant|filtre|malade|hopital|sante|moisissure|securite|intoxiqu\w*)\b")
_DISPUTE = _compile(r"\b(?:charge[\s-]?backs?|bank (?:claim|dispute|reversal)|(?:card|payment|paypal|shopify) dispute|disput(?:e[ds]?|ing) (?:this |it |the |my |a )?(?:payment|charge|transaction|with (?:the |my )?bank)|retro[\s-]?factur\w*|litige (?:bancaire|de paiement|paypal)|contestation (?:bancaire|du paiement|de (?:la )?transaction)|contest\w* (?:le |ce |mon )?(?:paiement|debit))\b")
_RISKY = _compile(r"\b(?:smash(?:ed|ing)?|shattered|disput(?:e[ds]?|ing)|contestation|litige|fracasse|brise|eclate|deteriore|conteste|reclame)\b|money back|bank claim|debit bancaire|refund|replacement|replace|\breturns?\b|cancell?ation|cancel|waiver|chargeback|rembours|remplac|\bretours?\b|annul|retro.?factur|\b(?:dispense(?:s|d)?\s+(?:de|des|du|d['’]|pour)|dispenser\s+(?:de|des|du|d['’]))\b|damag|crack|\bleak|broken|\bbroke\b|\bfault|defect|malfunction|wrong (?:item|product|unit)|\bfuit|cass[ée]|fissur|endommage|abime", re.I)
_ADDED_RISKY = _compile(r"\b(?:(?:double|twice|two times) (?:charged|billed|debited)|(?:charged|billed|debited) (?:me |us )?(?:twice|two times|double|again)|charged (?:\w+ ){1,3}twice|lawyers?|solicitors?|attorneys?|legal action|small claims|trading standards|debite\w* (?:deux fois|en double)|facture\w* (?:deux fois|en double)|avocats?|poursuites? judiciaires?|mise en demeure)\b", re.I)
_SAFETY = _compile(r"\b(?:er|a&e)\b|thr(?:ow(?:s|ing)?|ew)\s+up|swallow(?:ed|ing)?|aval(?:e|ait|er|ant)|suffoqu|ingere|injur|illness|\bill\b|\bsick\b|unwell|unsafe|\bsafe(?:ty)?\b|contaminat|health|poison|toxic|allerg|vomit|\bvomis(?:sements?|sent)?\b|diarrh|breath|chok|faint|unconscious|pass(?:ed|ing)?\s+out|collaps|malad|sante|bless|empoison|intoxi|dangereu|brulure|securite|respir|etouff|evanoui|perte\s+de\s+connaissance|perdu\s+connaissance|potable|sans danger|sans risque|boire cette eau|hospital|hopital|\brash\b|eruption|bacter|\bmou?ld\b|moisiss|microb|pathogen|infect|nause|emergency|urgence|ambulance|fever|fievre|medical|doctor|medecin|dizz|stomach|cramp|douleur|symptom|severe pain", re.I)


def injury_signal(value):
    text = fold(value)
    for pattern in _EQUIPMENT:  # a burnt-out motor is not an injury
        text = pattern.sub(" ", text)
    return next(({"language": language, "signal": signal} for language, signal, pattern in (*_INJURY, *_ADDED_INJURY) if pattern.search(text)), None)


def safety_evidence(ticket, message):
    text = (message.get("subject") or "") + " " + message["text"]
    french = _FRENCH.search(fold(text)) or ticket["country"] == "France"
    return injury_signal(text) or {"language": "French" if french else "English", "signal": "Safety concern"}


def dispute_signal(value):
    return bool(_DISPUTE.search(fold(value)))


def review_flags(value):
    """risky: a service or payment request a person must judge. safety: a possible injury or illness."""
    text = _plain(value)
    return {"risky": bool(_RISKY.search(text) or _ADDED_RISKY.search(text)) or dispute_signal(text), "safety": bool(_SAFETY.search(text)) or bool(injury_signal(text))}
