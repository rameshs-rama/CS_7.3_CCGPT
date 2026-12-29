"""Refusals the application can explain to a person. Messages keep the approved wording."""


class Refused(Exception):
    """A business rule or permission stopped the action. Nothing was changed.

    `record` is an optional function(workspace) for a refusal that the approved rules
    require in the history, such as a self-approval attempt. It runs in its own
    transaction after the refused work has been rolled back.
    """

    status = 422
    code = "refused"

    def __init__(self, message, *, record=None, code=None, details=None):
        super().__init__(message)
        self.message = message
        self.record = record
        self.details = details or {}
        if code:
            self.code = code


class Denied(Refused):
    status = 403
    code = "denied"


class Conflict(Refused):
    status = 409
    code = "conflict"


class NotFound(Refused):
    status = 404
    code = "not_found"


class SignInRequired(Refused):
    status = 401
    code = "sign_in_required"


STALE = "This record changed while you were working. Review the current version, then save again."
