from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import Any

import httpx

from backend.app.config import get_settings

# Approximate per-1M-token USD costs for honest eval reporting (free-tier keys cost $0,
# but we report equivalent published list estimates clearly labeled as estimated).
_ESTIMATED_COST_PER_1M: dict[str, tuple[float, float]] = {
    "gemini": (0.15, 0.60),       # gemini-3.5-flash-lite (input, output)
    "groq": (0.05, 0.08),         # free tier
    "cerebras": (0.0, 0.0),       # free tier
    "mistral": (0.0, 0.0),        # free experiment tier
    "nvidia": (0.0, 0.0),         # free NIM dev tier
    "openrouter": (0.0, 0.0),     # :free models
}


@dataclass(frozen=True)
class ProviderConfig:
    name: str
    base_url: str
    api_key: str
    model: str
    extra_headers: dict[str, str] = field(default_factory=dict)


@dataclass
class LLMCallResult:
    provider: str
    model: str
    message: dict[str, Any]
    prompt_tokens: int
    completion_tokens: int
    latency_ms: float
    estimated_cost_usd: float
    fallbacks_used: list[dict[str, str]] = field(default_factory=list)


class LLMUnavailableError(RuntimeError):
    """Raised when no configured LLM provider succeeds."""

    def __init__(self, message: str, attempts: list[dict[str, str]] | None = None):
        super().__init__(message)
        self.attempts = attempts or []


def _split_models(raw: str) -> list[str]:
    return [m.strip() for m in (raw or "").split(",") if m.strip()]


def build_configured_providers() -> list[ProviderConfig]:
    settings = get_settings()
    catalog: dict[str, tuple[str, str, str, dict[str, str]]] = {
        "gemini": (
            "https://generativelanguage.googleapis.com/v1beta/openai",
            settings.gemini_api_key.strip(),
            settings.gemini_model,
            {},
        ),
        "groq": (
            "https://api.groq.com/openai/v1",
            settings.groq_api_key.strip(),
            settings.groq_model,
            {},
        ),
        "cerebras": (
            "https://api.cerebras.ai/v1",
            settings.cerebras_api_key.strip(),
            settings.cerebras_model,
            {},
        ),
        "mistral": (
            "https://api.mistral.ai/v1",
            settings.mistral_api_key.strip(),
            settings.mistral_model,
            {},
        ),
        "nvidia": (
            "https://integrate.api.nvidia.com/v1",
            settings.nvidia_api_key.strip(),
            settings.nvidia_model,
            {},
        ),
        "openrouter": (
            "https://openrouter.ai/api/v1",
            settings.openrouter_api_key.strip(),
            settings.openrouter_model,
            {
                "HTTP-Referer": "https://twiggy-genie.local",
                "X-Title": "Twiggy Genie",
            },
        ),
    }
    ordered: list[ProviderConfig] = []
    for name in settings.provider_order_list:
        spec = catalog.get(name)
        if not spec:
            continue
        base_url, api_key, raw_models, headers = spec
        if not api_key:
            continue
        for model in _split_models(raw_models):
            ordered.append(
                ProviderConfig(
                    name=name,
                    base_url=base_url,
                    api_key=api_key,
                    model=model,
                    extra_headers=headers,
                )
            )
    return ordered


def _estimate_cost(provider: str, prompt_tokens: int, completion_tokens: int) -> float:
    in_rate, out_rate = _ESTIMATED_COST_PER_1M.get(provider, (0.0, 0.0))
    return round((prompt_tokens / 1_000_000) * in_rate + (completion_tokens / 1_000_000) * out_rate, 6)


def _should_fallback(status_code: int, err_snippet: str = "") -> bool:
    # Retry on auth/expired key, rate limit, quota, payload-too-large (free-tier TPM cap),
    # bad gateway/unavailable, or model-not-found.
    if status_code in {401, 402, 403, 404, 408, 413, 429, 500, 502, 503, 504}:
        return True
    # Also fail over if a provider sporadically rejects a tool-call format / thought_signature with HTTP 400.
    if status_code == 400:
        low = err_snippet.lower()
        return any(k in low for k in ("thought_signature", "function", "tool", "malformed", "schema"))
    return False


def _normalize_tool_calls(message: dict[str, Any]) -> dict[str, Any]:
    tool_calls = message.get("tool_calls") or []
    normalized = []
    for tc in tool_calls:
        fn = tc.get("function", {})
        raw_args = fn.get("arguments", "{}")
        if isinstance(raw_args, dict):
            parsed_args = raw_args
        else:
            try:
                parsed_args = json.loads(raw_args) if raw_args else {}
            except json.JSONDecodeError:
                parsed_args = {}
        entry: dict[str, Any] = {
            "id": tc.get("id") or f"call_{len(normalized)}",
            "type": "function",
            "function": {
                "name": fn.get("name", ""),
                "arguments": json.dumps(parsed_args),
            },
        }
        # Preserve provider metadata such as Gemini 3.x extra_content.google.thought_signature
        # so multi-step tool-calling round-trips succeed without HTTP 400.
        if "extra_content" in tc:
            entry["extra_content"] = tc["extra_content"]
        normalized.append(entry)
    out: dict[str, Any] = {
        "role": "assistant",
        "content": message.get("content") or "",
    }
    if normalized:
        out["tool_calls"] = normalized
    return out


def _sanitize_messages_for_provider(messages: list[dict[str, Any]], provider_name: str) -> list[dict[str, Any]]:
    """Strip Gemini-specific thought_signature metadata when calling non-Gemini providers."""
    if provider_name == "gemini":
        return messages
    cleaned: list[dict[str, Any]] = []
    for msg in messages:
        tcs = msg.get("tool_calls")
        if tcs:
            msg_copy = dict(msg)
            msg_copy["tool_calls"] = [
                {k: v for k, v in tc.items() if k != "extra_content"} for tc in tcs
            ]
            cleaned.append(msg_copy)
        else:
            cleaned.append(msg)
    return cleaned


class MultiProviderLLMRouter:
    """Calls Gemini -> Groq -> OpenRouter with automatic failover on errors/rate limits."""

    def __init__(
        self,
        providers: list[ProviderConfig] | None = None,
        timeout_seconds: float | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ):
        self.providers = providers if providers is not None else build_configured_providers()
        self.timeout_seconds = timeout_seconds or get_settings().llm_timeout_seconds
        self.transport = transport

    def status_summary(self) -> dict[str, Any]:
        unique_names = list(dict.fromkeys(p.name for p in self.providers))
        return {
            "configured_providers": [
                {"provider": p.name, "model": p.model} for p in self.providers
            ],
            "active_fallback_order": unique_names,
            "active_slots": len(self.providers),
        }

    async def chat_completion(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        temperature: float = 0.2,
    ) -> LLMCallResult:
        if not self.providers:
            raise LLMUnavailableError(
                "No LLM API key is configured. Add GEMINI_API_KEY, GROQ_API_KEY, "
                "or OPENROUTER_API_KEY in .env (the /mcp server and Commerce API work without keys).",
                attempts=[],
            )

        attempts: list[dict[str, str]] = []
        async with httpx.AsyncClient(
            timeout=self.timeout_seconds,
            transport=self.transport,
        ) as client:
            for provider in self.providers:
                url = f"{provider.base_url.rstrip('/')}/chat/completions"
                headers = {
                    "Authorization": f"Bearer {provider.api_key}",
                    "Content-Type": "application/json",
                    **provider.extra_headers,
                }
                payload: dict[str, Any] = {
                    "model": provider.model,
                    "messages": _sanitize_messages_for_provider(messages, provider.name),
                    "temperature": temperature,
                }
                if tools:
                    payload["tools"] = tools
                    payload["tool_choice"] = "auto"

                started = time.perf_counter()
                try:
                    resp = await client.post(url, headers=headers, json=payload)
                    latency_ms = round((time.perf_counter() - started) * 1000, 1)
                except (httpx.TimeoutException, httpx.TransportError) as exc:
                    attempts.append({"provider": provider.name, "reason": f"network_error: {exc.__class__.__name__}"})
                    continue

                if resp.status_code != 200:
                    err_snippet = resp.text[:180].replace("\n", " ")
                    attempts.append(
                        {"provider": provider.name, "reason": f"http_{resp.status_code}: {err_snippet}"}
                    )
                    if _should_fallback(resp.status_code, err_snippet):
                        continue
                    raise LLMUnavailableError(
                        f"Provider {provider.name} returned HTTP {resp.status_code}: {err_snippet}",
                        attempts=attempts,
                    )

                try:
                    data = resp.json()
                    raw_msg = data["choices"][0]["message"]
                except (KeyError, IndexError, ValueError) as exc:
                    attempts.append({"provider": provider.name, "reason": f"bad_payload: {exc}"})
                    continue

                usage = data.get("usage") or {}
                prompt_tokens = int(usage.get("prompt_tokens") or 0)
                completion_tokens = int(usage.get("completion_tokens") or 0)
                return LLMCallResult(
                    provider=provider.name,
                    model=provider.model,
                    message=_normalize_tool_calls(raw_msg),
                    prompt_tokens=prompt_tokens,
                    completion_tokens=completion_tokens,
                    latency_ms=latency_ms,
                    estimated_cost_usd=_estimate_cost(provider.name, prompt_tokens, completion_tokens),
                    fallbacks_used=attempts,
                )

        reasons = "; ".join(f"{a['provider']} ({a['reason']})" for a in attempts)
        all_rate_limited = bool(attempts) and all("http_429" in a["reason"] for a in attempts)
        if all_rate_limited:
            raise LLMUnavailableError(
                "All configured AI providers are temporarily rate-limited (429). "
                "Please wait ~30 seconds and retry (Browse Menu and /mcp remain available).",
                attempts=attempts,
            )
        raise LLMUnavailableError(f"All configured LLM providers failed: {reasons}", attempts=attempts)
