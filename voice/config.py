"""Settings for the voice service, all from the environment. Secrets are never logged."""

from __future__ import annotations

import os
from dataclasses import dataclass, field, replace

# The voice agents a call can use. The service's own settings pick the default; Meerkats staff can
# pick another per call to compare them. Each needs its own keys (see Config.missing).
ENGINES: dict[str, dict[str, str]] = {
    "openai_realtime": {"llm_provider": "openai_realtime"},
    "claude_sarvam": {"llm_provider": "anthropic", "speech_provider": "sarvam"},
    "claude_deepgram": {"llm_provider": "anthropic", "speech_provider": "deepgram"},
    "deepgram_agent": {"llm_provider": "deepgram_agent"},
}


@dataclass(frozen=True)
class Config:
    # This service and the CRM API
    public_url: str = ""          # https address Plivo reaches this service at
    crm_api_url: str = ""
    shared_secret: str = ""       # same as crm-api's VOICE_SHARED_SECRET
    # Phone calls
    plivo_auth_id: str = ""
    plivo_auth_token: str = ""
    plivo_from: str = ""          # a Plivo number in E.164, e.g. +918035000000
    # Who runs the call: Claude here with separate ears and voice (anthropic), OpenAI Realtime, which
    # hears and speaks, or Deepgram's Voice Agent, which runs Claude, its ears and its voice for us
    llm_provider: str = "anthropic"   # or openai_realtime, deepgram_agent
    anthropic_api_key: str = ""
    model: str = "claude-haiku-5-5"
    # Claude's ears and voice (SPEECH_PROVIDER): Sarvam for both, or Deepgram for both
    speech_provider: str = "sarvam"   # or deepgram
    sarvam_api_key: str = ""
    sarvam_language: str = "en-IN"    # the language Tayra speaks; hi-IN etc. also work
    # What Sarvam listens for: empty detects each utterance's language, since callers mix Hindi and English.
    sarvam_stt_language: str = ""
    sarvam_stt_mode: str = "codemix"  # keeps mixed Hindi-English as spoken; or transcribe, translate
    sarvam_voice: str = ""            # a bulbul:v4-flash voice; empty = Sarvam's default
    # Deepgram, for speech_provider=deepgram and for its Voice Agent. Flux multilingual listens for the
    # languages hinted, so answers that mix Hindi and English aren't lost; Aura-2 speaks.
    deepgram_api_key: str = ""
    deepgram_listen_model: str = "flux-general-multi"
    deepgram_language_hints: tuple[str, ...] = ("en", "hi")
    deepgram_voice: str = "aura-2-thalia-en"
    deepgram_mip_opt_out: bool = True  # keep customers' calls out of Deepgram's model training
    openai_api_key: str = ""
    openai_model: str = "gpt-realtime-2.1"
    openai_voice: str = "marin"
    openai_reasoning: str = "low"     # minimal, low, medium, high; lower answers faster
    transcribe_language: str = "en"   # what the caller's words are transcribed as, for the transcript
    max_call_minutes: int = 25
    allowed_countries: tuple[str, ...] = field(default_factory=tuple)  # E.164 prefixes Tayra may call; empty = any

    @staticmethod
    def from_env(env: dict[str, str] | None = None) -> "Config":
        e = os.environ if env is None else env
        g = lambda k, d="": (e.get(k) or d).strip()
        return Config(
            public_url=g("PUBLIC_URL").rstrip("/"), crm_api_url=g("CRM_API_URL").rstrip("/"), shared_secret=g("VOICE_SHARED_SECRET"),
            plivo_auth_id=g("PLIVO_AUTH_ID"), plivo_auth_token=g("PLIVO_AUTH_TOKEN"), plivo_from=g("PLIVO_FROM_NUMBER"),
            llm_provider=g("LLM_PROVIDER", "anthropic"), anthropic_api_key=g("ANTHROPIC_API_KEY"), model=g("TAYRA_MODEL", "claude-haiku-5-5"),
            speech_provider=g("SPEECH_PROVIDER", "sarvam"), sarvam_api_key=g("SARVAM_API_KEY"),
            sarvam_language=g("SARVAM_LANGUAGE", "en-IN"), sarvam_voice=g("SARVAM_VOICE"),
            sarvam_stt_language=g("SARVAM_STT_LANGUAGE"), sarvam_stt_mode=g("SARVAM_STT_MODE", "codemix"),
            deepgram_api_key=g("DEEPGRAM_API_KEY"), deepgram_listen_model=g("DEEPGRAM_LISTEN_MODEL", "flux-general-multi"),
            deepgram_language_hints=tuple(h.strip() for h in g("DEEPGRAM_LANGUAGE_HINTS", "en,hi").split(",") if h.strip()),
            deepgram_voice=g("DEEPGRAM_VOICE", "aura-2-thalia-en"),
            deepgram_mip_opt_out=g("DEEPGRAM_MIP_OPT_OUT", "true").lower() not in ("false", "0", "no"),
            openai_api_key=g("OPENAI_API_KEY"), openai_model=g("OPENAI_REALTIME_MODEL", "gpt-realtime-2.1"),
            openai_voice=g("OPENAI_VOICE", "marin"), openai_reasoning=g("OPENAI_REASONING_EFFORT", "low"),
            transcribe_language=g("TRANSCRIBE_LANGUAGE", "en"),
            max_call_minutes=int(g("MAX_CALL_MINUTES", "25")),
            allowed_countries=tuple(p.strip() for p in g("ALLOWED_CALL_PREFIXES").split(",") if p.strip()),
        )

    def missing(self) -> list[str]:
        """Names of the settings a call needs that aren't set (names only, never values)."""
        need = {
            "PUBLIC_URL": self.public_url, "CRM_API_URL": self.crm_api_url, "VOICE_SHARED_SECRET": self.shared_secret,
            "PLIVO_AUTH_ID": self.plivo_auth_id, "PLIVO_AUTH_TOKEN": self.plivo_auth_token, "PLIVO_FROM_NUMBER": self.plivo_from,
        }
        if self.llm_provider == "anthropic":
            need["ANTHROPIC_API_KEY"] = self.anthropic_api_key
            if self.speech_provider == "sarvam":
                # Sarvam listens and speaks; Claude thinks.
                need["SARVAM_API_KEY"] = self.sarvam_api_key
            elif self.speech_provider == "deepgram":
                need["DEEPGRAM_API_KEY"] = self.deepgram_api_key
            else:
                need["SPEECH_PROVIDER"] = ""
        elif self.llm_provider == "openai_realtime":
            # One service hears and speaks.
            need["OPENAI_API_KEY"] = self.openai_api_key
        elif self.llm_provider == "deepgram_agent":
            # Deepgram runs Claude itself and bills it with the call: no Anthropic key.
            need["DEEPGRAM_API_KEY"] = self.deepgram_api_key
        else:
            need["LLM_PROVIDER"] = ""
        return [k for k, v in need.items() if not v]

    def with_engine(self, key: str) -> "Config":
        """These settings with another voice agent for one call. Raises KeyError for an unknown one."""
        return replace(self, **ENGINES[key])

    @property
    def engine_key(self) -> str | None:
        """The default voice agent, as one of ENGINES' keys."""
        for key, over in ENGINES.items():
            if all(getattr(self, k) == v for k, v in over.items()):
                return key
        return None

    def available_engines(self) -> list[str]:
        """The voice agents that have every key they need."""
        return [k for k in ENGINES if not self.with_engine(k).missing()]

    @property
    def engine(self) -> str:
        """Which brain answers the phone, for logs and /health."""
        if self.llm_provider == "openai_realtime":
            return f"openai_realtime:{self.openai_model}"
        if self.llm_provider == "deepgram_agent":
            return f"deepgram_agent:{self.model}"
        return f"anthropic:{self.model}+{self.speech_provider}"
