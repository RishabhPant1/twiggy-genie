from __future__ import annotations

from types import SimpleNamespace

import dns.resolver
from fastapi.testclient import TestClient

from backend.app import email_check


def test_validate_email_blocks_typos_and_disposable():
    ok, _, msg = email_check.validate_email_address("user@gmail.con", check_dns=False)
    assert ok is False
    assert "gmail.com" in msg

    ok2, _, msg2 = email_check.validate_email_address("x@example.com", check_dns=False)
    assert ok2 is False
    assert "example.com" in msg2

    ok3, _, msg3 = email_check.validate_email_address("bad-email", check_dns=False)
    assert ok3 is False
    assert "valid email" in msg3.lower()


def test_validate_email_mx_rejects_nonexistent_and_null_mx(client: TestClient, monkeypatch):
    email_check.cached_domain_mx_check.cache_clear()

    def fake_resolve(domain: str, rdtype: str):
        assert rdtype == "MX"
        if domain == "doesnotexist-xyz-999.com":
            raise dns.resolver.NXDOMAIN()
        if domain == "parked-no-mail.com":
            raise dns.resolver.NoAnswer()
        if domain == "null-mx.com":
            return [SimpleNamespace(exchange=".")]
        if domain == "real-mail.org":
            return [SimpleNamespace(exchange="mx1.real-mail.org.")]
        raise AssertionError(f"Unexpected domain {domain}")

    monkeypatch.setattr(dns.resolver.Resolver, "resolve", lambda self, d, t: fake_resolve(d, t))

    assert client.post("/api/auth/validate-email", json={"email": "u@doesnotexist-xyz-999.com"}).status_code == 400
    assert client.post("/api/auth/validate-email", json={"email": "u@parked-no-mail.com"}).status_code == 400
    assert client.post("/api/auth/validate-email", json={"email": "u@null-mx.com"}).status_code == 400

    ok_resp = client.post("/api/auth/validate-email", json={"email": "u@real-mail.org"})
    assert ok_resp.status_code == 200
    assert ok_resp.json()["valid"] is True

    email_check.cached_domain_mx_check.cache_clear()
