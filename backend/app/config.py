from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]
DEFAULT_DATASET_DIR = ROOT_DIR / "twiggy_genie_v1"
DEFAULT_SQLITE_URL = f"sqlite:///{(ROOT_DIR / 'twiggy.db').as_posix()}"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    database_url: str = DEFAULT_SQLITE_URL
    token_pepper: str = "twiggy-dev-pepper-change-in-production"
    cors_origins: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:8000,http://127.0.0.1:8000"
    )
    dataset_dir: str = str(DEFAULT_DATASET_DIR)

    # Multi-provider LLM fallback chain (Groq first for ultra-fast LPU latency in live chat!)
    llm_provider_order: str = "groq,gemini,nvidia,openrouter,cerebras,mistral"
    llm_timeout_seconds: float = 15.0

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite,gemini-flash-lite-latest"

    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b,qwen/qwen3.8-27b"

    cerebras_api_key: str = ""
    cerebras_model: str = "llama-3.3-70b"

    mistral_api_key: str = ""
    mistral_model: str = "mistral-small-latest"

    nvidia_api_key: str = ""
    nvidia_model: str = "nvidia/nemotron-3.5-lightning-30b-a3b,nvidia/nemotron-3-ultra-550b-a55b"

    openrouter_api_key: str = ""
    openrouter_model: str = "nvidia/nemotron-3.5-lightning:free,google/gemma-4-31b-it:free"

    # Order lifecycle & confirmation settings
    order_sim_step_seconds: float = 6.0
    confirmation_ttl_seconds: int = 300
    high_value_threshold_inr: int = 2000
    delivery_fee_inr: int = 35
    enable_order_simulator: bool = True

    # Optional Clerk (Google / Gmail Sign-In)
    # Leave blank to run zero-config local auth & demo accounts without Clerk.
    clerk_secret_key: str = ""
    clerk_issuer: str = ""  # e.g. https://your-app.clerk.accounts.dev
    clerk_jwks_url: str = ""  # optional override; defaults to {clerk_issuer}/.well-known/jwks.json

    # Optional Gmail SMTP OTP sender (sends 6-digit signup OTPs directly from e.g. genietwiggy@gmail.com)
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 465
    smtp_user: str = ""
    smtp_app_password: str = ""
    smtp_from_name: str = "Twiggy Genie"
    otp_ttl_seconds: int = 600
    otp_max_attempts: int = 5
    otp_resend_cooldown_seconds: int = 60

    # Optional Sarvam AI TTS (natural Hinglish / Indian voices via bulbul:v4-flash)
    # Leave blank to use zero-cost browser Web Speech API fallback.
    sarvam_api_key: str = ""
    sarvam_tts_model: str = "bulbul:v4-flash"
    sarvam_tts_speaker: str = "ishita_enhi_companion"
    sarvam_tts_max_chars: int = 350

    @property
    def sarvam_tts_enabled(self) -> bool:
        return bool(self.sarvam_api_key.strip())

    @property
    def clerk_enabled(self) -> bool:
        return bool(self.clerk_issuer.strip() and (self.clerk_secret_key.strip() or self.clerk_jwks_url.strip()))

    @property
    def smtp_otp_enabled(self) -> bool:
        return bool(self.smtp_user.strip() and self.smtp_app_password.strip())

    @property
    def resolved_clerk_jwks_url(self) -> str:
        if self.clerk_jwks_url.strip():
            return self.clerk_jwks_url.strip()
        return f"{self.clerk_issuer.strip().rstrip('/')}/.well-known/jwks.json"

    @property
    def normalized_database_url(self) -> str:
        url = (self.database_url or DEFAULT_SQLITE_URL).strip()
        if url.startswith("postgres://"):
            return url.replace("postgres://", "postgresql+psycopg://", 1)
        if url.startswith("postgresql://") and "+psycopg" not in url:
            return url.replace("postgresql://", "postgresql+psycopg://", 1)
        return url

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def provider_order_list(self) -> list[str]:
        return [p.strip().lower() for p in self.llm_provider_order.split(",") if p.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
