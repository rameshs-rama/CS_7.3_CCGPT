"""Finding the right person: contact normalising, matching and record search (reference: catalog.js, cs-records.js)."""
import re

from ..errors import Refused
from ..js import can_be_seen, trim
from .admin import normal_email

_PHONE = re.compile(r"\+?[0-9\s().-]+")
_SEARCH_PHONE = re.compile(r"[+0-9\s().-]+")
_BOTH_PREFIXES = re.compile(r"\+\s*00")
_EMAIL = re.compile(r"[^\s@]+@[^\s@]+\.[^\s@]+")
_HIDDEN = re.compile("[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]")
NATIONAL_LENGTH = {"44": 12, "33": 11, "1": 11}


def valid_email(value):
    value = normal_email(value)
    return bool(_EMAIL.fullmatch(value)) and not _HIDDEN.search(value)


def normal_phone(value):
    """Digits with the country code. UK and French numbers written with +44 (0) lose the trunk zero."""
    raw = trim(value)
    if not _PHONE.fullmatch(raw) or _BOTH_PREFIXES.match(raw):
        return ""
    digits = re.sub(r"^00", "", re.sub(r"[^0-9]", "", raw))
    return re.sub(r"^(44|33)0(?=[0-9]{9,10}\Z)", r"\1", digits)


def contact_matches(ws, value, code="auto"):
    """Every customer who uses this email or number. A match never proves two people are one."""
    raw = trim(value)
    none = lambda message: {"valid": False, "matches": [], "message": message}  # noqa: E731
    if not raw:
        return none("Paste the customer’s email ID or mobile number to check their history.")
    if "@" in raw:
        email = normal_email(raw)
        if not valid_email(email):
            return none("Paste the complete email address.")
        return {"valid": True, "matches": [c for c in ws.customers if email in emails_of(c)], "email": email}
    if _BOTH_PREFIXES.match(raw):
        return none("Use either + or 00 before the country code, not both.")
    if not _PHONE.fullmatch(raw):
        return none("Use an email address or a phone number with its country code.")
    digits, national = normal_phone(raw), not raw.startswith(("+", "00"))
    using = lambda numbers: [c for c in ws.customers if normal_phone(c.get("phone")) in numbers]  # noqa: E731
    if code == "auto" and national:
        exact = using([digits])
        if exact:
            return {"valid": True, "matches": exact, "phone": "+" + digits}
        return none("Select the country code for this local mobile number, or paste the number beginning with + and its country code.")
    if code != "auto" and national:
        # People often paste the full international number without its +.
        local = code + re.sub(r"^0", "", digits)
        if digits.startswith(code) and (len(digits) == NATIONAL_LENGTH.get(code) or using([digits])):
            return {"valid": True, "matches": using([digits, local]), "phone": "+" + digits}
        digits = local
    if digits.startswith("0") or not 8 <= len(digits) <= 15:
        return none("Paste the complete mobile number, including the country code.")
    return {"valid": True, "matches": using([digits]), "phone": "+" + digits}


def emails_of(customer):
    """The current address and every retained one. Retained addresses are for matching, never for sending."""
    return {e for e in (normal_email(v) for v in [customer.get("email"), *(customer.get("aliases") or [])]) if e}


def _text(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return re.sub(r"\s", "", str(value).lower())


_SHARED_REVIEW = ("ticketId", "ticketIds", "status", "orderReference", "brand", "country", "safetyTaskIds", "evidenceIds")


def value_matches(value, needle):
    if value is None:
        return False
    if isinstance(value, dict):
        return any(value_matches(v, needle) for v in value.values())
    if isinstance(value, (list, tuple)):
        return any(value_matches(v, needle) for v in value)
    return needle in _text(value)


class RecordSearch:
    """Looks through a record and what it is linked to: customer, ticket, returns and channel.

    `show_financial` is false for people without Finance access, so a search can never
    confirm a reference that the customer page withholds from them.
    """

    def __init__(self, ws, query, show_financial=True):
        self.ws, self.raw, self.show_financial = ws, trim(query), show_financial
        self.needle = re.sub(r"\s", "", self.raw.lower())
        plain = bool(_SEARCH_PHONE.fullmatch(self.raw))
        self.phone = normal_phone(self.raw) if plain else ""
        self.impossible = "+" in self.raw and "@" not in self.raw and plain and not self.phone
        self._returns, self._around = {}, {}
        if self.raw:
            for each in ws.returns:
                self._returns.setdefault(each["ticketId"], []).append(each)
        self._channels = {c["id"]: c["name"] for c in ws.master("Query Channels")}

    def _person(self, customer):
        if customer and not self.show_financial:
            return {k: v for k, v in customer.items() if k != "financialReference"}
        return customer

    def ticket(self, ticket):
        return self._found(ticket, ticket, self.ws.customers.get(ticket["customerId"]), ticket)

    def text(self, words):
        """Words that belong to no record of their own, such as one message."""
        return not self.raw or not self.impossible and value_matches(words, self.needle)

    def customer(self, customer):
        if not self.raw:
            return True
        if any(self.ticket(t) for t in self.ws.tickets.where(customerId=customer["id"]) if not t.get("test")):
            return True
        return self._found(customer, None, customer, None)

    def linked(self, record):
        """A request, return, dispute or correction: matched with its ticket and customer."""
        hidden = {"sourceStamp", "proposal"} | ({"before", "after"} if record.get("field") == "financial" and not self.show_financial else set())
        record = {k: v for k, v in record.items() if k not in hidden}
        ticket = self.ws.tickets.get(record.get("ticketId")) if record.get("ticketId") else None
        customer_id = record.get("customerId") or (ticket or {}).get("customerId")
        return self._found(record, ticket, self.ws.customers.get(customer_id) if customer_id else None, ticket)

    def task(self, task, owner):
        """A follow-up matches its own question only, never a sibling mentioned elsewhere on the ticket."""
        ticket = self.ws.tickets.get(task["ticketId"]) if task.get("ticketId") else None
        shown = ticket
        if ticket:
            questions = ticket.get("questions") or []
            exact = next((q for q in questions if q["id"].lower() == self.raw.lower()), None)
            if exact:
                return exact["id"] == task.get("questionId")
            shown = {**{k: v for k, v in ticket.items() if k not in ("questions", "events")}, "question": next((q for q in questions if q["id"] == task.get("questionId")), None)}
        record = {**task, "owner": owner}
        if not self.show_financial and task.get("paymentReview"):
            # Only what the ticket already shows everyone. A new Finance detail stays unsearchable until it is listed here.
            review = task["paymentReview"]
            record = {k: v for k, v in record.items() if k not in ("outcome", "history")}
            record["paymentReview"] = {k: review[k] for k in _SHARED_REVIEW if k in review}
        return self._found(record, ticket, self.ws.customers.get(ticket["customerId"]) if ticket else None, shown)

    def row(self, row):
        """One line of a file. Whatever it is linked to is looked at once, however many lines share it."""
        if not self.raw:
            return True
        ticket_id, task = row.get("ticketId") or row.get("ticket_id"), row.get("task_id")
        if task:
            return self.task(self.ws.tasks.get(task), row["owner"])
        if ticket_id not in self._around:
            ticket = self.ws.tickets.get(ticket_id) if ticket_id else None
            self._around[ticket_id] = bool(ticket) and self.ticket(ticket)
        if self._around[ticket_id]:
            return True
        customer_id = row.get("customerId") or row.get("customer_id")
        return self._found(row, None, self.ws.customers.get(customer_id) if customer_id else None, None)

    def _found(self, record, ticket, customer, shown):
        if not self.raw:
            return True
        if self.impossible:
            return False
        person = self._person(customer)
        if record is customer:
            record = person
        returns = self._returns.get(ticket["id"], []) if ticket else []
        channel = self._channels.get((ticket or {}).get("channelId"))
        if value_matches([record, shown, person, returns, channel], self.needle):
            return True
        if len(self.phone) < 5:
            return False
        return any(self.phone in normal_phone(v) for v in (record.get("phone"), record.get("customer_phone"), (customer or {}).get("phone")) if v)


def customer_name(value):
    # Joiners and direction marks stay: some scripts need them. Overrides could disguise a name; the rest show nothing.
    name = re.sub("[\u00ad\u200b\u2060-\u2064\ufeff\u202a-\u202e\u2066-\u2069]", "", str(value or ""))
    name = trim(re.sub(r"[\x00-\x1f\x7f-\x9f]+", " ", name))
    if not can_be_seen(name):
        raise Refused("Enter the customer name. Spaces alone are not a name.")
    return name
