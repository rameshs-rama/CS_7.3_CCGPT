"""The approved "Try incoming email" scenarios. They pass through the same intake as any other message."""
import uuid

from ..errors import Refused
from .access import eligible_user, terminal
from .config import STORE
from .email import latest_inbound

SCENARIOS = ["New customer enquiry", "Bank dispute or urgent safety concern", "Injury reported", "Indicator failure", "Four product questions", "8 L filter dimensions", "Ask again on latest classified email", "Safety concern on latest email",
             "Thank you on latest email", "Duplicate notification", "Automatic reply", "RAMA domestic misroute", "Reply to existing thread"]
_LATER = {
    "Ask again on latest classified email": ("Thank you. What is the height of the 6 litre filter?", "Merci. Quelle est la hauteur du filtre de 6 litres ?"),
    "Safety concern on latest email": ("My child was hospitalised. I found mould inside the filter.", "Mon fils a été hospitalisé. Je vois de la moisissure dans le filtre."),
    "Thank you on latest email": ("Thank you!", "Merci beaucoup !"),
}
_KEEP = ("mailboxId", "id", "threadId", "from", "fromName", "subject", "text", "receivedAt")


def sample_email(ws, user, scenario, mailbox_id):
    if scenario not in SCENARIOS:
        raise Refused("Unknown email sample.")
    if mailbox_id not in STORE:
        raise Refused("Choose an approved international support mailbox.")
    french, mark = mailbox_id == "fr", uuid.uuid4().hex[:12]
    values = {"id": "demo-new-" + mark, "mailboxId": mailbox_id, "threadId": "thread-new-" + mark, "from": "new.customer.demo@example.com", "fromName": "New customer (demo)", "subject": "Which filter size should I choose?",
              "text": "Hello, we are a family of four. Could you help me choose a Phoenix filter?", "receivedAt": ws.now}
    if scenario == "Bank dispute or urgent safety concern":
        values.update(subject="Bank dispute and product concern", text="I opened a chargeback. Is the leaking unit safe to use?")
    elif scenario == "Injury reported":
        values.update(subject="Problème avec le robinet" if french else "Tap issue", text="Mon enfant saigne." if french else "My child is bleeding after using the tap." if mailbox_id == "uk" else "My son burnt his hand.")
    elif scenario == "Indicator failure":
        values.update(subject="Indicator issue", text="The dispenser indicator burnt out.")
    elif scenario == "Four product questions":
        values.update(subject="Questions avant mon achat" if french else "Questions before I buy", text=(
            "Quelles tailles proposez-vous ? Quels modèles sont disponibles ? Les cartouches Coco Cop sont-elles compatibles ? Quelles options de post-traitement proposez-vous ?" if french
            else "What sizes do you offer? Which models are available? Will Coco Cop cartridges fit? What post-treatment options do you offer?"))
    elif scenario == "8 L filter dimensions":
        values.update(subject="Dimensions du filtre" if french else "Filter dimensions", text="Quelles sont les dimensions du filtre de 8 litres ?" if french else "What are the dimensions of the 8 litre filter?")
    elif scenario in _LATER:
        target = next((t for t in reversed(ws.tickets.all()) if (t.get("email") or {}).get("mailboxId") == mailbox_id and t.get("questions") and not t.get("test") and not terminal(t) and eligible_user(ws, user, "work", t)), None)
        previous = latest_inbound(ws, target["id"]) if target else None
        if not previous:
            raise Refused("First capture questions on an open email ticket in this country inbox.")
        values.update({k: previous.get(k) for k in ("threadId", "from", "fromName", "subject")}, id="reply-" + mark, text=_LATER[scenario][french])
    elif scenario in ("Duplicate notification", "Reply to existing thread"):
        base = next((m for m in ws.messages if m.get("ticketId") and m["mailboxId"] == mailbox_id and m["direction"] == "inbound" and m["state"] != "Exception"), None)
        if not base:
            raise Refused("Receive an email in the selected country first.")
        values = {k: base.get(k) for k in _KEEP}
        if scenario == "Reply to existing thread":
            values.update(id="reply-" + mark, text="Thank you. I have another question about this issue.", receivedAt=ws.now)
    elif scenario == "Automatic reply":
        values.update(autoSubmitted="auto-replied", subject="Automatic reply: out of office")
    elif scenario == "RAMA domestic misroute":
        values.update(domestic=True, business="RAMA domestic")
    return values
