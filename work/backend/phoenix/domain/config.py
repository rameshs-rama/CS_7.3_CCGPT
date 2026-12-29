"""Fixed Phoenix configuration (reference: v7-config.js). Domestic RAMA support is out of scope."""
BRAND = "Phoenix Gravity Water Filters"
OWNER_LINE = "© Owned by RAMA Pure Water Pvt Ltd"
STORES = [
    {"id": "uk", "name": "Phoenix UK", "country": "United Kingdom", "market": "UK", "domain": "phoenixwaterfilters.co.uk", "email": "support@phoenixwaterfilters.co.uk", "currency": "GBP", "language": "English"},
    {"id": "us", "name": "Phoenix USA", "country": "United States", "market": "USA", "domain": "phoenixwaterfilters.com", "email": "hello@phoenixwaterfilters.com", "currency": "USD", "language": "English"},
    {"id": "fr", "name": "Phoenix France", "country": "France", "market": "France", "domain": "phoenixwaterfilters.fr", "email": "soutien@phoenixwaterfilters.fr", "currency": "EUR", "language": "French"},
]
COUNTRIES = [s["country"] for s in STORES]
STORE = {s["id"]: s for s in STORES}
STORE_BY_COUNTRY = {s["country"]: s for s in STORES}
GRANTS = {
    "read": "Read shared customers and tickets", "work": "Create and update tickets", "assign": "Assign and reopen tickets",
    "correction": "Approve protected corrections", "merge": "Merge reviewed customers", "importPreview": "Preview history import",
    "importPublish": "Publish reviewed imports", "logistics": "Record RMA, receipt and dispatch", "finance": "Record refund results",
    "dispute": "Record dispute work", "insights": "View Insights", "export": "Export ticket and activity data",
    "masters": "Edit master data", "accounts": "Handle invitations and resets", "users": "Create users and assign roles",
    "roles": "Create and edit custom roles", "kbRead": "Read knowledge articles", "kbEdit": "Create and edit knowledge drafts",
    "kbPublish": "Publish and archive reviewed knowledge", "aiDraft": "Generate and review AI reply drafts",
    "aiInsights": "View AI activity insights", "automationManage": "Manage AI demonstration settings",
    "developerTools": "View limited developer diagnostics", "emailSend": "Reply from approved country mailboxes",
    "shopifyRead": "Read authorised Shopify customer and order context", "reviewSend": "Prepare optional review requests",
    "integrationsManage": "Manage store and mailbox connections",
}
