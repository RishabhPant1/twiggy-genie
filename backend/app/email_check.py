from __future__ import annotations

import re
from functools import lru_cache

import dns.exception
import dns.resolver

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")

BLOCKED_EMAIL_DOMAINS = {
    "example.com",
    "example.org",
    "example.net",
    "test.com",
    "fake.com",
    "invalid",
    "localhost",
    "mailinator.com",
    "tempmail.com",
    "guerrillamail.com",
    "10minutemail.com",
    "yopmail.com",
    "trashmail.com",
    "throwawaymail.com",
}

# Common typos caught immediately with a friendly hint.
_DOMAIN_TYPOS = {
    "gmail.con": "gmail.com",
    "gmail.co": "gmail.com",
    "gamil.com": "gmail.com",
    "gmial.com": "gmail.com",
    "gmal.com": "gmail.com",
    "yaho.com": "yahoo.com",
    "yahoo.con": "yahoo.com",
    "hotmial.com": "hotmail.com",
    "outlok.com": "outlook.com",
}


def _check_domain_mx(domain: str, timeout: float = 3.0) -> tuple[bool, str]:
    """Return (can_receive_email, reason). Checks real DNS MX records (rejects NXDOMAIN & Null MX)."""
    resolver = dns.resolver.Resolver()
    resolver.lifetime = timeout
    resolver.timeout = timeout
    try:
        answers = resolver.resolve(domain, "MX")
    except dns.resolver.NXDOMAIN:
        return False, f"Domain '{domain}' does not exist."
    except dns.resolver.NoAnswer:
        return False, f"Domain '{domain}' has no mail server (MX) records to receive emails."
    except dns.resolver.NoNameservers:
        return False, f"Domain '{domain}' could not be resolved (no working nameservers)."
    except dns.exception.Timeout:
        # Don't falsely lock out real users if DNS is temporarily slow; OTP still proves ownership.
        return True, "ok_dns_timeout"
    except dns.exception.DNSException:
        return True, "ok_dns_unavailable"

    records = list(answers)
    if not records:
        return False, f"Domain '{domain}' has no mail server (MX) records."

    # RFC 7505 Null MX: single record with exchange "." explicitly means "does not accept email".
    non_null = [r for r in records if str(r.exchange).strip(".") != ""]
    if not non_null:
        return False, f"Domain '{domain}' does not accept emails (Null MX)."

    return True, "ok"


@lru_cache(maxsize=512)
def cached_domain_mx_check(domain: str) -> tuple[bool, str]:
    return _check_domain_mx(domain)


def validate_email_address(raw_email: str, *, check_dns: bool = True) -> tuple[bool, str, str]:
    """Validate format, blocklist, common typos, and real DNS MX record.

    Returns (is_valid, normalized_email, error_message).
    """
    email = (raw_email or "").strip().lower()
    if not EMAIL_RE.match(email):
        return False, email, "Please enter a valid email address."

    domain = email.split("@", 1)[1]
    if domain in _DOMAIN_TYPOS:
        return False, email, f"Did you mean '@{_DOMAIN_TYPOS[domain]}'? Domain '{domain}' is invalid."
    if domain in BLOCKED_EMAIL_DOMAINS:
        return False, email, f"Email domain '{domain}' is not allowed. Please use a real email address."

    if check_dns:
        ok, reason = cached_domain_mx_check(domain)
        if not ok:
            return False, email, reason

    return True, email, ""
