from __future__ import annotations

import base64

import httpx
from fastapi.testclient import TestClient

from backend.app import api as api_module
from backend.app.config import get_settings
from backend.app.lang_detect import detect_language_route
from tests.conftest import make_eval_token


def test_language_route_matrix():
    # Indian languages & Hinglish -> Sarvam AI
    assert detect_language_route("Aapke liye paneer ready hai") == ("sarvam", "hi-IN")
    assert detect_language_route("नमस्ते, मुझे पनीर दोसा चाहिए") == ("sarvam", "hi-IN")
    assert detect_language_route("मला तिखट जेवण पाहिजे") == ("sarvam", "mr-IN")
    assert detect_language_route("எனக்கு காரமான உணவு வேண்டும்") == ("sarvam", "ta-IN")
    assert detect_language_route("నాకు బిర్యానీ కావాలి") == ("sarvam", "te-IN")
    assert detect_language_route("আমার ঝাল খাবার চাই") == ("sarvam", "bn-IN")
    assert detect_language_route("મને ગુજરાતી થાળી જોઈએ છે") == ("sarvam", "gu-IN")
    assert detect_language_route("ನನಗೆ ಮಸಾಲೆ ದೋಸೆ ಬೇಕು") == ("sarvam", "kn-IN")
    assert detect_language_route("എനിക്ക് ബിരിയാണി വേണം") == ("sarvam", "ml-IN")
    assert detect_language_route("ਮੈਨੂੰ ਦਾਲ ਮਖਨੀ ਚਾਹੀਦੀ ਹੈ") == ("sarvam", "pa-IN")
    assert detect_language_route("ମୋତେ ଖାଦ୍ୟ ଦରକାର") == ("sarvam", "od-IN")

    # English & foreign languages -> Browser TTS (0 Sarvam credits!)
    assert detect_language_route("Please find spicy vegetarian food under 300.") == ("browser", "en-IN")
    assert detect_language_route("Give me a main course dish under 350.") == ("browser", "en-IN")
    assert detect_language_route("Tell me about Dosa Junction 7.") == ("browser", "en-IN")
    assert detect_language_route("Quiero comida picante sin cacahuetes.") == ("browser", "es-ES")
    assert detect_language_route("Bonjour, je veux commander sans gluten.") == ("browser", "fr-FR")
    assert detect_language_route("こんにちは、辛い食べ物を探しています") == ("browser", "ja-JP")
    assert detect_language_route("أريد طعامًا حارًا") == ("browser", "ar-SA")


def test_tts_requires_auth_and_returns_503_when_unconfigured(client: TestClient, monkeypatch):
    api_module._SARVAM_CLIENT = None
    monkeypatch.setenv("SARVAM_API_KEY", "")
    get_settings.cache_clear()

    assert client.post("/api/voice/tts", json={"text": "Namaste"}).status_code == 401

    tok = make_eval_token(client)["token"]
    resp = client.post(
        "/api/voice/tts",
        json={"text": "Namaste"},
        headers={"Authorization": f"Bearer {tok}"},
    )
    assert resp.status_code == 503
    get_settings.cache_clear()


def test_tts_detects_hinglish_blocks_foreign_and_returns_mp3(client: TestClient, monkeypatch):
    monkeypatch.setenv("SARVAM_API_KEY", "sk_fake_sarvam")
    get_settings.cache_clear()

    # Non-Indian language explicitly rejected so Sarvam credits aren't spent on English/foreign text.
    tok = make_eval_token(client)["token"]
    headers = {"Authorization": f"Bearer {tok}"}
    eng_reject = client.post(
        "/api/voice/tts",
        json={"text": "Hello world", "language_code": "en-IN"},
        headers=headers,
    )
    assert eng_reject.status_code == 400

    fake_mp3 = b"ID3FAKE_MP3_BYTES"
    captured: dict = {}

    class FakeResp:
        status_code = 200

        def json(self):
            return {"request_id": "req_1", "audios": [base64.b64encode(fake_mp3).decode("ascii")]}

    class FakeClient:
        is_closed = False

        async def post(self, url, headers=None, json=None):
            captured["url"] = url
            captured["headers"] = headers
            captured["json"] = json
            return FakeResp()

    api_module._SARVAM_CLIENT = FakeClient()

    resp = client.post(
        "/api/voice/tts",
        json={"text": "Aapke cart mein dosa add ho gaya hai"},
        headers=headers,
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("audio/mpeg")
    assert resp.headers["x-tts-provider"] == "sarvam"
    assert resp.content == fake_mp3
    assert captured["json"]["model"] == "bulbul:v4-flash"
    assert captured["json"]["speaker"] == "ishita_enhi_companion"
    assert captured["json"]["target_language_code"] == "hi-IN"

    api_module._SARVAM_CLIENT = None
    monkeypatch.setenv("SARVAM_API_KEY", "")
    get_settings.cache_clear()
