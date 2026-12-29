"""The shared customer directory (reference: portal.js addCustomer, mergeReview, importHistory)."""
from ..errors import Denied, NotFound, Refused
from ..js import trim
from .access import can, require_action
from .admin import admin_log, normal_email
from .catalog import capture_snapshot
from .config import BRAND
from .contacts import contact_matches, customer_name, emails_of, normal_phone, valid_email
from .tickets import ticket_log

NO_ACCESS = "Customer records are not available for your current role."


def require_read(ws, user):
    if not can(ws, user, "read"):
        raise Denied(NO_ACCESS)


def find_customer(ws, customer_id):
    customer = ws.customers.get(customer_id)
    if not customer:
        raise NotFound("Customer not found.")
    return customer


def country_choices(ws):
    """Active markets, and paused ones whose contacts go to a monitored review."""
    return [c["name"] for c in ws.master("Countries") if c["active"] or c.get("routing")]


def paused_markets(ws):
    return any(not c["active"] and c.get("routing") for c in ws.master("Countries"))


def add_customer(ws, user, values):
    country = values.get("country")
    if country not in country_choices(ws):
        raise Refused("Choose the customer country from the approved list.")
    require_action(ws, user, "work", {"country": country}, allow_terminal=True)
    name = customer_name(values.get("name"))
    typed_email, typed_phone = trim(values.get("email")), trim(values.get("phone"))
    if typed_email and not valid_email(typed_email):
        raise Refused("Enter a valid complete email address.")
    if not typed_email and not typed_phone:
        raise Refused("Enter an email or phone number.")
    if typed_phone and (not typed_phone.startswith(("+", "00")) or not contact_matches(ws, typed_phone)["valid"]):
        raise Refused("Enter a phone number beginning with + and the country code, for example +44 7700 900001.")
    email, phone = normal_email(typed_email), "+" + normal_phone(typed_phone) if typed_phone else ""
    known = [c for c in ws.customers if email and email in emails_of(c) or phone and normal_phone(c.get("phone")) == phone[1:]]
    if known and values.get("differentPerson") is not True:
        raise Refused("Existing customer found: " + ", ".join(c["name"] for c in known) + ". Review the past tickets before adding another customer.")
    return ws.customers.add({"name": name, "email": email, "phone": phone, "country": country, "id": "CUS-" + str(ws.next_id()), "aliases": [], "version": 1})


def possible_duplicates(ws, user, customer_id):
    """Shared contact details are a reason to look, never a reason to merge."""
    if not can(ws, user, "merge"):
        raise Denied("Only staff who may merge reviewed customers can open this review.")
    c = find_customer(ws, customer_id)
    email, phone = normal_email(c.get("email")), normal_phone(c.get("phone"))
    return [x for x in ws.customers if x["id"] != c["id"] and not x.get("mergedInto") and (email and email == normal_email(x.get("email")) or phone and phone == normal_phone(x.get("phone")))]


def keep_separate(ws, user, customer_id):
    possible_duplicates(ws, user, customer_id)
    admin_log(ws, user, "Kept separate customer identities after review: " + customer_id)


IMPORT_ROWS = [["LEGACY-901 · CUS-104", "Exact customer ID", "Import historical ticket with source date"],
               ["CUS-104 · older contact", "Portal edit is newer", "Skip overwrite; preserve current version"],
               ["Shared household email", "Two possible customers", "Hold for manual identity review"]]


def publish_sample_import(ws, user):
    """The approved three-row sample: one safe row, one stale row skipped, one ambiguous row held."""
    if not can(ws, user, "importPublish"):
        raise Denied("Publish imports is not available for your current role.")
    if ws.tickets.get("LEGACY-901"):
        return None
    channel = ws.master("Query Channels").get("QUE-1")
    ticket = {"customerId": "CUS-104", "country": "United Kingdom", "brand": BRAND, "channel": (channel or {}).get("name") or "Email", "channelId": "QUE-1", "status": "Resolved",
              "owner": "Rithika", "ownerId": "U2", "worker": "", "workerId": "", "creator": "Legacy import", "order": "UK-LEGACY-901", "type": "Enquiry", "queryTypeId": "QUE-2",
              "categoryId": "CAT-11", "category": "Enquiry > Product > Compatibility", "evidence": [], "resolutionDue": "2026-08-15T10:00:00+05:30", "due": None, "test": False,
              "id": "LEGACY-901", "subject": "Historical order enquiry", "created": "2026-08-12T10:00:00+05:30", "received": "2026-08-12T09:30:00+05:30",
              "resolvedAt": "2026-08-13T10:00:00+05:30", "recorded": ws.now, "events": [], "source": "Legacy import", "lastEditor": user["name"], "version": 1}
    capture_snapshot(ws, ticket, legacy=True)
    ticket_log(ws, ticket, user, "Imported", "Original source dates preserved; manual customer edits retained.")
    ws.tickets.add(ticket)
    ws.import_batches.add({"id": "DEMO-BATCH-1", "imported": 1, "skipped": 1, "held": 1})
    admin_log(ws, user, "Demo import: 1 imported, 1 stale update skipped, 1 identity conflict held.")
    return ticket
