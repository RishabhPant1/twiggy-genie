from __future__ import annotations

import json

import httpx
import pytest

from backend.app.agent import run_agent_turn
from backend.app.db import SessionLocal
from backend.app.llm import MultiProviderLLMRouter, ProviderConfig
from backend.app.main import create_app
from backend.app.models import User


def _json_rpc(id_: int, method: str, params: dict | None = None) -> dict:
    body: dict = {"jsonrpc": "2.0", "id": id_, "method": method}
    if params is not None:
        body["params"] = params
    return body


@pytest.mark.asyncio
async def test_mcp_streamable_http_auth_tools_and_confirmation_flow(client):
    # Obtain fresh eval token via required contract
    tok_resp = client.post(
        "/api/eval/token",
        json={"diet": "nonveg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 600},
    )
    token = tok_resp.json()["token"]
    app = create_app()

    # Run inside app lifespan so FastMCP session_manager is initialized.
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as ac:
            mcp_headers = {
                "Accept": "application/json, text/event-stream",
                "Content-Type": "application/json",
            }
            # 1. Unauthenticated /mcp must return 401 (NO 307 redirect!)
            unauth = await ac.post("/mcp", headers=mcp_headers, json=_json_rpc(1, "tools/list"))
            assert unauth.status_code == 401

            # 2. Authenticated tools/list returns exact 8 required tools
            auth_headers = {**mcp_headers, "Authorization": f"Bearer {token}"}
            listed = await ac.post("/mcp", headers=auth_headers, json=_json_rpc(2, "tools/list"))
            assert listed.status_code == 200, listed.text
            tools = {t["name"] for t in listed.json()["result"]["tools"]}
            assert tools == {
                "search_restaurants",
                "get_menu",
                "add_to_cart",
                "view_cart",
                "preview_order",
                "place_order",
                "track_order",
                "cancel_order",
            }

            # 3. Call get_menu on R001 and add_to_cart D0001 (exact README example!)
            menu_call = await ac.post(
                "/mcp",
                headers=auth_headers,
                json=_json_rpc(3, "tools/call", {"name": "get_menu", "arguments": {"restaurant_id": "R001"}}),
            )
            assert menu_call.status_code == 200
            menu_payload = json.loads(menu_call.json()["result"]["content"][0]["text"])
            assert menu_payload["ok"] is True
            assert menu_payload["data"]["restaurant"]["id"] == "R001"

            add_call = await ac.post(
                "/mcp",
                headers=auth_headers,
                json=_json_rpc(4, "tools/call", {"name": "add_to_cart", "arguments": {"dish_id": "D0001", "quantity": 1}}),
            )
            add_payload = json.loads(add_call.json()["result"]["content"][0]["text"])
            assert add_payload["ok"] is True

            # 4. place_order with invalid confirmation_id fails inside MCP tool
            bad_place = await ac.post(
                "/mcp",
                headers=auth_headers,
                json=_json_rpc(5, "tools/call", {"name": "place_order", "arguments": {"confirmation_id": "bogus"}}),
            )
            bad_payload = json.loads(bad_place.json()["result"]["content"][0]["text"])
            assert bad_payload["ok"] is False
            assert bad_payload["error"]["code"] == "INVALID_CONFIRMATION"

            # 5. preview_order -> place_order -> track_order -> cancel_order succeeds
            prev_call = await ac.post(
                "/mcp",
                headers=auth_headers,
                json=_json_rpc(6, "tools/call", {"name": "preview_order", "arguments": {}}),
            )
            conf_id = json.loads(prev_call.json()["result"]["content"][0]["text"])["data"]["confirmation_id"]

            ok_place = await ac.post(
                "/mcp",
                headers=auth_headers,
                json=_json_rpc(7, "tools/call", {"name": "place_order", "arguments": {"confirmation_id": conf_id}}),
            )
            order_id = json.loads(ok_place.json()["result"]["content"][0]["text"])["data"]["order_id"]

            track = await ac.post(
                "/mcp",
                headers=auth_headers,
                json=_json_rpc(8, "tools/call", {"name": "track_order", "arguments": {"order_id": order_id}}),
            )
            assert json.loads(track.json()["result"]["content"][0]["text"])["data"]["status"] == "PLACED"

            cancel = await ac.post(
                "/mcp",
                headers=auth_headers,
                json=_json_rpc(9, "tools/call", {"name": "cancel_order", "arguments": {"order_id": order_id}}),
            )
            assert json.loads(cancel.json()["result"]["content"][0]["text"])["data"]["status"] == "CANCELLED"


@pytest.mark.asyncio
async def test_multi_provider_llm_fallback_on_429():
    called: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        called.append(host)
        if "googleapis" in host:
            return httpx.Response(429, json={"error": "rate limit"})
        if "groq" in host:
            return httpx.Response(
                200,
                json={
                    "choices": [{"message": {"role": "assistant", "content": "Switched to Groq!"}}],
                    "usage": {"prompt_tokens": 100, "completion_tokens": 12},
                },
            )
        return httpx.Response(500, text="unexpected")

    router = MultiProviderLLMRouter(
        providers=[
            ProviderConfig("gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "k1", "gemini-2.5-flash"),
            ProviderConfig("groq", "https://api.groq.com/openai/v1", "k2", "llama-3.3-70b-versatile"),
            ProviderConfig("openrouter", "https://openrouter.ai/api/v1", "k3", "free-model"),
        ],
        transport=httpx.MockTransport(handler),
    )
    res = await router.chat_completion([{"role": "user", "content": "hi"}])
    assert res.provider == "groq"
    assert res.message["content"] == "Switched to Groq!"
    assert len(res.fallbacks_used) == 1
    assert res.fallbacks_used[0]["provider"] == "gemini"
    assert len(called) == 2


@pytest.mark.asyncio
async def test_agent_blocks_unconfirmed_place_order(client):
    tok = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 500},
    ).json()
    step = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal step
        step += 1
        if step == 1:
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "role": "assistant",
                                "content": "",
                                "tool_calls": [
                                    {
                                        "id": "call_1",
                                        "type": "function",
                                        "function": {
                                            "name": "place_order",
                                            "arguments": json.dumps({"confirmation_id": "cnf_x"}),
                                        },
                                    }
                                ],
                            }
                        }
                    ],
                    "usage": {"prompt_tokens": 50, "completion_tokens": 10},
                },
            )
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"role": "assistant", "content": "Please confirm first before I place your order."}}],
                "usage": {"prompt_tokens": 60, "completion_tokens": 12},
            },
        )

    router = MultiProviderLLMRouter(
        providers=[ProviderConfig("groq", "https://api.groq.com/openai/v1", "k", "m")],
        transport=httpx.MockTransport(handler),
    )
    db = SessionLocal()
    try:
        user = db.get(User, tok["user_id"])
        events = []
        async for ev in run_agent_turn(
            db, user, "order dosa right now", persist_history=False, router=router
        ):
            events.append(ev)
    finally:
        db.close()

    tool_results = [e for e in events if e["type"] == "tool_result"]
    assert len(tool_results) == 1
    assert tool_results[0]["ok"] is False
    assert tool_results[0]["error"]["code"] == "USER_CONFIRMATION_REQUIRED"


def test_thought_signature_preserved_for_gemini_only():
    from backend.app.llm import _normalize_tool_calls, _sanitize_messages_for_provider

    raw = {
        "role": "assistant",
        "content": "",
        "tool_calls": [
            {
                "id": "call_1",
                "type": "function",
                "function": {"name": "search_restaurants", "arguments": '{"city":"Pune"}'},
                "extra_content": {"google": {"thought_signature": "sig_abc"}},
            }
        ],
    }
    norm = _normalize_tool_calls(raw)
    assert norm["tool_calls"][0]["extra_content"]["google"]["thought_signature"] == "sig_abc"

    gem_msgs = _sanitize_messages_for_provider([norm], "gemini")
    assert "extra_content" in gem_msgs[0]["tool_calls"][0]

    groq_msgs = _sanitize_messages_for_provider([norm], "groq")
    assert "extra_content" not in groq_msgs[0]["tool_calls"][0]


@pytest.mark.asyncio
async def test_multi_model_expansion_and_friendly_429(monkeypatch):
    from backend.app.config import get_settings
    from backend.app.llm import LLMUnavailableError, build_configured_providers

    monkeypatch.setenv("LLM_PROVIDER_ORDER", "gemini,groq,cerebras,mistral,nvidia,openrouter")
    monkeypatch.setenv("GEMINI_API_KEY", "k_gem")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite,gemini-flash-lite-latest")
    monkeypatch.setenv("GROQ_API_KEY", "k_groq")
    monkeypatch.setenv("GROQ_MODEL", "openai/gpt-oss-120b,qwen/qwen3.8-27b")
    monkeypatch.setenv("CEREBRAS_API_KEY", "k_cer")
    monkeypatch.setenv("MISTRAL_API_KEY", "")
    monkeypatch.setenv("NVIDIA_API_KEY", "")
    monkeypatch.setenv("OPENROUTER_API_KEY", "")
    get_settings.cache_clear()

    slots = build_configured_providers()
    assert [(p.name, p.model) for p in slots] == [
        ("gemini", "gemini-3.5-flash-lite"),
        ("gemini", "gemini-flash-lite-latest"),
        ("groq", "openai/gpt-oss-120b"),
        ("groq", "qwen/qwen3.8-27b"),
        ("cerebras", "llama-3.3-70b"),
    ]

    # When every slot returns HTTP 429, error message is clean and user-friendly (no raw JSON dump).
    router = MultiProviderLLMRouter(
        providers=slots[:2],
        transport=httpx.MockTransport(lambda _req: httpx.Response(429, json={"error": "quota"})),
    )
    with pytest.raises(LLMUnavailableError, match="temporarily rate-limited"):
        await router.chat_completion([{"role": "user", "content": "hi"}])

    # HTTP 413 (Groq free-tier TPM payload cap) must also fail over cleanly to the next slot.
    seen = []

    def handler_413(req: httpx.Request) -> httpx.Response:
        seen.append(req.url.host)
        if "groq" in req.url.host:
            return httpx.Response(413, json={"error": {"message": "Request too large"}})
        return httpx.Response(
            200,
            json={
                "choices": [{"message": {"role": "assistant", "content": "Recovered on NVIDIA!"}}],
                "usage": {"prompt_tokens": 20, "completion_tokens": 5},
            },
        )

    r413 = MultiProviderLLMRouter(
        providers=[
            ProviderConfig("groq", "https://api.groq.com/openai/v1", "k1", "qwen/qwen3.8-27b"),
            ProviderConfig("nvidia", "https://integrate.api.nvidia.com/v1", "k2", "nvidia/nemotron-3.5-lightning-30b-a3b"),
        ],
        transport=httpx.MockTransport(handler_413),
    )
    res413 = await r413.chat_completion([{"role": "user", "content": "dessert under 150"}])
    assert res413.provider == "nvidia"
    assert res413.message["content"] == "Recovered on NVIDIA!"

    get_settings.cache_clear()
