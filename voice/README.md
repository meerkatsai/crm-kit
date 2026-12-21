# Tayra voice

The phone side of voice onboarding. crm-api asks this service to call a new customer; Tayra runs
the setup conversation over a Plivo call and saves each answer to the CRM as a draft. Nothing in the CRM changes until
the customer presses Apply on the review screen.

```
crm-api ──POST /calls──▶ voice ──REST──▶ Plivo ──rings──▶ customer
                           ▲                 │ answered
                           └──── /plivo/answer (XML: stream audio to /ws)
             audio ⇄ /ws ⇄ the engine (its tools save to crm-api)
```

## Three engines, one setting

`LLM_PROVIDER` picks what answers the phone. The prompt, the save tools and the CRM side are the
same, so calls can be compared like for like.

| `LLM_PROVIDER` | Pipeline | Keys | Rough cost, 10-min call |
| --- | --- | --- | --- |
| `anthropic` (default) | Sarvam (speech to text) → Claude Haiku 5.5 → Sarvam Bulbul (text to speech) | `ANTHROPIC_API_KEY`, `SARVAM_API_KEY` | ~$0.15 |
| `openai_realtime` | OpenAI Realtime (`gpt-realtime-2.1`) hears and speaks in one step | `OPENAI_API_KEY` | ~$0.50 |
| `deepgram_agent` | Deepgram's Voice Agent runs the call: Flux listens, its own Claude Haiku 5.5 thinks, Aura-2 speaks (`deepgram_agent.py`, no Pipecat) | `DEEPGRAM_API_KEY` | ~$0.75 |

Plus Plivo's call, about ₹3.80 (₹0.38/min), whichever engine runs. Costs are estimates from list
prices in December 2026, not bills.

Claude's pipeline is cheaper, lets you pick the voice and the transcription separately, and Sarvam
is built for Indian accents and languages. Realtime usually answers faster, sounds more natural and
handles people talking over it better. Switch the setting and redeploy to try the other; `/health`
and each call's log line say which engine ran.

`SPEECH_PROVIDER=deepgram` swaps Sarvam for Deepgram: Flux multilingual listens, Aura-2 speaks
(about $0.05 more a call). `TAYRA_MODEL=claude-sonnet-5-5` swaps Haiku for Sonnet if Haiku
struggles with the save tools (about $0.10 more a call). Claude's prompt is cached, so each reply
re-reads the call so far at a tenth of the price.

| File | What it does |
| --- | --- |
| `server.py` | `/calls` (from crm-api, shared secret), Plivo's answer and hangup webhooks (Plivo signature), the audio WebSocket |
| `bot.py` | One call as a Pipecat pipeline; reports how it ended and the transcript |
| `tayra.py` | What Tayra says (system prompt) and her save tools; no phone or model needed to test |
| `crm.py` | The calls to crm-api for one onboarding session, using that call's own token |
| `config.py` | Settings from the environment |

## Settings

| Variable | |
| --- | --- |
| `PUBLIC_URL` | This service's https address, which Plivo calls back, e.g. `https://tayra-voice.onrender.com` |
| `CRM_API_URL` | crm-api's address |
| `VOICE_SHARED_SECRET` | Same value as crm-api's `VOICE_SHARED_SECRET` (32+ characters) |
| `PLIVO_AUTH_ID`, `PLIVO_AUTH_TOKEN` | Plivo console → API keys |
| `PLIVO_FROM_NUMBER` | A Plivo voice number in E.164. Calling Indian mobiles needs an Indian number, which needs Plivo's KYC |
| `LLM_PROVIDER` | `anthropic` (default), `openai_realtime` or `deepgram_agent`. Gemini Live would slot in like Realtime |
| `ANTHROPIC_API_KEY` | For `anthropic`. `TAYRA_MODEL` defaults to `claude-haiku-5-5` |
| `SPEECH_PROVIDER` | For `anthropic`: `sarvam` (default) or `deepgram` |
| `SARVAM_API_KEY` | For `sarvam`: speech to text (saaras:v4, realtime) and text to speech (bulbul:v4-flash) |
| `SARVAM_LANGUAGE` | The language Tayra speaks. Default `en-IN`; e.g. `hi-IN` for Hindi |
| `SARVAM_STT_LANGUAGE` | What Sarvam listens for. Empty (default) detects it per answer, since callers mix Hindi and English |
| `SARVAM_STT_MODE` | `codemix` (default) keeps mixed Hindi-English as spoken; `transcribe` or `translate` also work |
| `SARVAM_VOICE` | Optional bulbul:v4-flash voice name from Sarvam's docs; empty uses Sarvam's default |
| `DEEPGRAM_API_KEY` | For `SPEECH_PROVIDER=deepgram` and `LLM_PROVIDER=deepgram_agent` |
| `DEEPGRAM_LISTEN_MODEL`, `DEEPGRAM_LANGUAGE_HINTS` | How Deepgram listens. Default `flux-general-multi` hinted `en,hi`, so mixed Hindi-English answers aren't lost |
| `DEEPGRAM_VOICE` | Tayra's Deepgram voice. Default `aura-2-thalia-en` |
| `DEEPGRAM_MIP_OPT_OUT` | `true` (default) keeps calls out of Deepgram's model training |
| `OPENAI_API_KEY` | For `openai_realtime` |
| `OPENAI_REALTIME_MODEL` | Default `gpt-realtime-2.1` |
| `OPENAI_VOICE` | Default `marin` |
| `OPENAI_REASONING_EFFORT` | `minimal`, `low` (default), `medium`, `high`: lower answers faster |
| `TRANSCRIBE_LANGUAGE` | Language the caller's words are transcribed in for the review screen's transcript. Default `en` |
| `MAX_CALL_MINUTES` | Default 25 |
| `ALLOWED_CALL_PREFIXES` | Optional, e.g. `+91,+971`: refuse other countries |

`GET /health` says which settings are missing (names only).

crm-api needs `VOICE_SERVICE_URL` (this service's address) and the same `VOICE_SHARED_SECRET`.

## Run and test

```bash
uv sync
uv run pytest -q
uv run uvicorn server:app --port 7860
```

Locally, Plivo can't reach `localhost`: use a tunnel (e.g. `cloudflared tunnel --url http://localhost:7860`) and set `PUBLIC_URL` to it.

## Deploy (Render)

Web service, root directory `voice`, an always-on plan (calls can't wait for a sleeping service):

- Build: `pip install uv && uv sync --frozen --no-dev`
- Start: `uv run --no-dev uvicorn server:app --host 0.0.0.0 --port $PORT`
- Health check path: `/health`

One process holds calls in memory between Plivo's webhooks and the audio stream, so run one instance.
