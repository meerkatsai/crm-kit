"""Tests that need no phone, speech or model accounts."""

import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from plivo.utils.signature_v3 import construct_post_url, get_signature_v3

from config import Config
from crm import CrmError
from server import create_app
from tayra import CallState, handle_tool, system_prompt, tool_definitions
from bot import OPENING

CFG = Config(public_url="https://voice.test", crm_api_url="https://crm.test", shared_secret="s" * 40,
             plivo_auth_id="MAID", plivo_auth_token="plivo-token", plivo_from="+918000000000",
             sarvam_api_key="sv", deepgram_api_key="dg", anthropic_api_key="ak")
CTX = {"person": {"firstName": "Alice", "role": "Founder", "city": "Pune"},
       "company": {"name": "Alpha Pharma", "industry": "Pharmaceuticals", "teamSize": "11-50",
                   "website": {"url": "https://alphapharma.in/", "title": "Alpha", "description": "Generic medicines."}},
       "locale": {"country": "IN", "currency": "INR", "timezone": "Asia/Kolkata", "dateFormat": "DD/MM/YYYY", "workingDays": [1, 2, 3, 4, 5, 6]},
       "draft": {"locale": {}}}


# ---------- Tayra's tools ----------
def run(coro):
    return asyncio.run(coro)


def test_tools_unwrap_lists_and_drop_empty_values():
    saved = []
    async def save(section, value):
        saved.append((section, value)); return {}
    s = CallState()
    assert run(handle_tool("save_regions", {"regions": ["Goa"]}, s, save)) == {"saved": "regions"}
    run(handle_tool("save_business", {"offering": "Medicines", "typicalDay": "", "visitLabel": "Call"}, s, save))
    run(handle_tool("save_account_types", {"account_types": [{"label": "Doctor", "fields": []}]}, s, save))
    assert saved == [("regions", ["Goa"]), ("business", {"offering": "Medicines", "visitLabel": "Call"}),
                     ("accountTypes", [{"label": "Doctor", "fields": []}])]
    assert s.saved == {"regions", "business", "accountTypes"}


def test_requests_accumulate_and_end_call_records_the_yes():
    saved = []
    async def save(section, value):
        saved.append((section, list(value))); return {}
    s = CallState()
    run(handle_tool("note_request", {"request": "Tally sync"}, s, save))
    run(handle_tool("note_request", {"request": "Hindi reports"}, s, save))
    assert saved[-1] == ("requests", ["Tally sync", "Hindi reports"])
    assert run(handle_tool("end_call", {"confirmed": True}, s, save)) == {"ending": True}
    assert s.confirmed and s.ended


def test_a_refused_save_tells_the_model_what_to_fix():
    async def save(section, value):
        raise CrmError(400, "That briefing isn't valid: time: Use HH:MM, 24-hour")
    r = run(handle_tool("save_briefing", {"time": "7.30"}, CallState(), save))
    assert "HH:MM" in r["error"] and "save_briefing" in r["error"]
    async def down(section, value):
        raise CrmError(0, "unreachable")
    assert "didn't answer" in run(handle_tool("save_briefing", {"time": "07:30"}, CallState(), down))["error"]
    assert "no tool" in run(handle_tool("delete_everything", {}, CallState(), down))["error"]


def test_every_tool_has_a_valid_schema():
    names = [t["name"] for t in tool_definitions()]
    assert len(names) == len(set(names)) == 15
    for t in tool_definitions():
        assert set(t["required"]) <= set(t["properties"]), t["name"]


def test_prompt_greets_by_name_and_skips_the_team_for_one_person():
    p = system_prompt(CTX)
    assert '"first_name": "Alice"' in p and "Generic medicines." in p and "Asia/Kolkata" in p
    assert "How is the team set up" in p
    solo = system_prompt({**CTX, "company": {**CTX["company"], "teamSize": "1"}})
    assert "How is the team set up" not in solo and "work alone" in solo
    assert "already know the company" in p, "what they typed on sign-up isn't asked again"


def test_a_call_from_just_a_number_starts_with_the_company():
    """With a call, they type only their number: Tayra asks the rest first and saves it as the company section."""
    bare = {**CTX, "company": {**CTX["company"], "name": None, "industry": None, "teamSize": None},
            "person": {**CTX["person"], "role": None}}
    p = system_prompt(bare)
    assert "1. You don't know the company's name, what it does, their role or how many people sell for them yet" in p
    assert "Skip this if they said they work alone" in p, "team size isn't known yet, so the team step waits on their answer"
    assert "the company name, headquarters" in p, "the read-back includes the name they gave"
    saved = []
    async def save(section, value): saved.append((section, value))
    out = run(handle_tool("save_company", {"name": "Alpha Pharma", "industry": "", "teamSize": "11-50"}, CallState(), save))
    assert out == {"saved": "company"} and saved == [("company", {"name": "Alpha Pharma", "teamSize": "11-50"})]


# ---------- placing calls ----------
def plivo_mock(record):
    def handler(request: httpx.Request):
        record.append(request)
        return httpx.Response(201, json={"request_uuid": "call-123", "message": "call fired"})
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def no_call(*_):
    raise AssertionError("not expected")


def client(cfg=CFG, record=None):
    record = [] if record is None else record
    return TestClient(create_app(cfg, http=plivo_mock(record), run_call=no_call)), record


def test_calls_need_the_shared_secret():
    c, _ = client()
    body = {"session_id": "s1", "token": "t" * 40, "to": "+919876543210"}
    assert c.post("/calls", json=body).status_code == 404
    assert c.post("/calls", json=body, headers={"x-voice-secret": "x" * 40}).status_code == 404


def test_place_call_asks_plivo_without_sending_the_crm_token():
    c, rec = client()
    r = c.post("/calls", json={"session_id": "s1", "token": "t" * 40, "to": "+919876543210"}, headers={"x-voice-secret": "s" * 40})
    assert r.status_code == 200 and r.json() == {"call_id": "call-123"}
    sent = json.loads(rec[0].content)
    assert rec[0].url.path == "/v1/Account/MAID/Call/"
    assert sent["to"] == "+919876543210" and sent["from"] == "+918000000000"
    assert sent["answer_url"].startswith("https://voice.test/plivo/answer?ref=")
    assert "t" * 40 not in rec[0].content.decode(), "Plivo never sees the CRM token"


def test_place_call_refuses_bad_numbers_and_says_what_is_missing():
    c, _ = client()
    h = {"x-voice-secret": "s" * 40}
    assert c.post("/calls", json={"session_id": "s1", "token": "t" * 40, "to": "98765"}, headers=h).status_code == 400
    c2, _ = client(Config(shared_secret="s" * 40))
    r = c2.post("/calls", json={"session_id": "s1", "token": "t" * 40, "to": "+919876543210"}, headers=h)
    assert r.status_code == 503 and "PLIVO_AUTH_ID" in r.json()["error"] and "ANTHROPIC_API_KEY" in r.json()["error"]


def test_each_call_can_pick_a_voice_agent_that_has_its_keys():
    h = {"x-voice-secret": "s" * 40}
    body = {"session_id": "s1", "token": "t" * 40, "to": "+919876543210"}
    c, _ = client()  # Claude + Sarvam by default; no OpenAI key
    health = c.get("/health").json()
    assert health["default"] == "claude_sarvam"
    assert health["engines"] == ["claude_sarvam", "claude_deepgram", "deepgram_agent"], "only agents with every key they need"
    r = c.post("/calls", json={**body, "engine": "openai_realtime"}, headers=h)
    assert r.status_code == 503 and "OPENAI_API_KEY" in r.json()["error"]
    assert c.post("/calls", json={**body, "engine": "gemini"}, headers=h).status_code == 400
    assert c.post("/calls", json={**body, "engine": "claude_deepgram"}, headers=h).status_code == 200
    p = next(iter(c.app.state.pending.values()))
    assert p.cfg.llm_provider == "anthropic" and p.cfg.speech_provider == "deepgram"

    both = Config(**{**CFG.__dict__, "openai_api_key": "ok", "llm_provider": "openai_realtime"})
    c2, _ = client(both)
    assert c2.get("/health").json()["default"] == "openai_realtime"
    assert c2.post("/calls", json={**body, "engine": "claude_sarvam"}, headers=h).status_code == 200
    p = next(iter(c2.app.state.pending.values()))
    assert p.cfg.llm_provider == "anthropic" and p.cfg.speech_provider == "sarvam" and p.cfg.openai_api_key == "ok"
    c3, _ = client(both)
    c3.post("/calls", json=body, headers=h)
    assert next(iter(c3.app.state.pending.values())).cfg.llm_provider == "openai_realtime", "no choice: the default"


def signed(url, form, token="plivo-token", nonce="12345"):
    sig = get_signature_v3(token, construct_post_url(url, dict(form)), nonce).decode()
    return {"x-plivo-signature-v3": sig, "x-plivo-signature-v3-nonce": nonce}


def test_answer_needs_plivos_signature_and_streams_to_the_socket():
    c, _ = client()
    c.post("/calls", json={"session_id": "s1", "token": "t" * 40, "to": "+919876543210"}, headers={"x-voice-secret": "s" * 40})
    ref = next(iter(c.app.state.pending))
    form = {"CallUUID": "call-123", "From": "+918000000000"}
    url = f"https://voice.test/plivo/answer?ref={ref}"
    assert c.post(f"/plivo/answer?ref={ref}", data=form).status_code == 403
    assert c.post(f"/plivo/answer?ref={ref}", data=form, headers=signed(url, form, token="wrong")).status_code == 403
    r = c.post(f"/plivo/answer?ref={ref}", data=form, headers=signed(url, form))
    assert r.status_code == 200
    assert f"wss://voice.test/ws?ref={ref}" in r.text and "audio/x-mulaw;rate=8000" in r.text


def test_the_socket_only_opens_for_an_answered_call():
    c, _ = client()
    with pytest.raises(Exception):
        with c.websocket_connect("/ws?ref=nope"):
            pass


def test_smoke_the_real_pipeline_parts_build():
    """Builds the actual Pipecat services with dummy keys: catches wrong setting names without calling anyone."""
    from bot import make_llm, make_tools, transcript_of
    from pipecat.processors.aggregators.llm_context import LLMContext
    make_llm(CFG, system_prompt(CTX))
    ctx = LLMContext(tools=make_tools())
    ctx.add_messages([{"role": "assistant", "content": "Hi Alice"}, {"role": "user", "content": [{"type": "text", "text": "Hello"}]},
                      {"role": "tool", "content": "{}", "tool_call_id": "x"}])
    assert transcript_of(ctx) == [{"role": "tayra", "text": "Hi Alice"}, {"role": "user", "text": "Hello"}]
    ctx.add_message({"role": "user", "content": OPENING})
    assert len(transcript_of(ctx)) == 2, "the opening note stays out of the transcript"
    with pytest.raises(ValueError):
        make_llm(Config(llm_provider="gemini_live"), "x")


def test_claude_rereads_the_call_from_cache():
    """Each reply re-sends the instructions, tools and call so far: the request must mark them for caching."""
    from bot import make_llm, make_tools
    from pipecat.processors.aggregators.llm_context import LLMContext
    llm = make_llm(CFG, system_prompt(CTX))
    st = llm._settings
    assert st.enable_prompt_caching is True
    ctx = LLMContext(messages=[{"role": "user", "content": OPENING}], tools=make_tools())
    ctx.add_messages([{"role": "assistant", "content": "Hi Alice"}, {"role": "user", "content": "Hello"},
                      {"role": "assistant", "content": "Which city is head office in?"}, {"role": "user", "content": "Pune"}])
    params = run(llm.get_llm_adapter().get_llm_invocation_params(
        ctx, enable_prompt_caching=st.enable_prompt_caching, system_instruction=st.system_instruction,
        ensure_last_message_is_user=False, system_prompt_cache_ttl=st.system_prompt_cache_ttl))
    assert params["system"][-1]["cache_control"]["type"] == "ephemeral", "instructions and tools are cached"
    marked = [m for m in params["messages"] if isinstance(m["content"], list)
              and any("cache_control" in block for block in m["content"])]
    assert marked, "the conversation so far is cached too"


def test_haiku_with_sarvam_ears_and_voice():
    """The default Claude engine with dummy keys: Haiku thinks, Sarvam hears and speaks Indian English."""
    from bot import make_aggregators, make_llm, make_pipeline
    from pipecat.processors.aggregators.llm_context import LLMContext
    from pipecat.services.sarvam.stt import SarvamRealtimeSTTService
    from pipecat.services.sarvam.tts import SarvamTTSService
    assert Config.from_env({}).engine == "anthropic:claude-haiku-5-5+sarvam", "the default engine"
    llm = make_llm(CFG, system_prompt(CTX))
    assert llm._settings.model == "claude-haiku-5-5" and llm._settings.enable_prompt_caching is True

    class FakeTransport:
        def input(self): return _Pass("in")
        def output(self): return _Pass("out")
    user_agg, assistant_agg = make_aggregators(CFG, LLMContext())
    assert user_agg._params.vad_analyzer is not None, "Sarvam's service needs a local voice detector"
    def ears_and_voice(cfg):
        procs = make_pipeline(cfg, FakeTransport(), llm, user_agg, assistant_agg).processors
        names = [type(p).__name__ for p in procs]
        assert names.index("SarvamRealtimeSTTService") < names.index("AnthropicLLMService") < names.index("SarvamTTSService")
        return (next(p for p in procs if isinstance(p, SarvamRealtimeSTTService)),
                next(p for p in procs if isinstance(p, SarvamTTSService)))
    stt, tts = ears_and_voice(CFG)
    # Callers mix Hindi and English: Sarvam detects the language and keeps the mix, Tayra speaks English.
    assert stt._settings.language is None and stt._settings.mode == "codemix"
    assert tts._settings.model == "bulbul:v4-flash" and str(tts._settings.language) == "en-IN"
    voiced = Config(**{**CFG.__dict__, "sarvam_voice": "some_v4_voice", "sarvam_language": "hi-IN",
                       "sarvam_stt_language": "hi-IN", "sarvam_stt_mode": "transcribe"})
    stt, tts = ears_and_voice(voiced)
    assert tts._settings.voice == "some_v4_voice" and str(tts._settings.language) == "hi-IN"
    assert str(stt._settings.language) == "hi-IN" and stt._settings.mode == "transcribe"
    from pipecat.turns.user_mute.mute_until_first_bot_complete_user_mute_strategy import (
        MuteUntilFirstBotCompleteUserMuteStrategy)
    assert any(isinstance(s, MuteUntilFirstBotCompleteUserMuteStrategy) for s in user_agg._params.user_mute_strategies), \
        "the caller's hello mustn't start a second greeting"

    dg = Config(**{**CFG.__dict__, "speech_provider": "deepgram"})
    procs = make_pipeline(dg, FakeTransport(), llm, user_agg, assistant_agg).processors
    from pipecat.services.deepgram.flux.stt import DeepgramFluxSTTService
    from pipecat.services.deepgram.tts import DeepgramTTSService
    flux = next(p for p in procs if isinstance(p, DeepgramFluxSTTService))
    aura = next(p for p in procs if isinstance(p, DeepgramTTSService))
    assert flux._settings.model == "flux-general-multi" and [str(h) for h in flux._settings.language_hints] == ["en", "hi"]
    assert aura._settings.voice == "aura-2-thalia-en"
    dg_user, _ = make_aggregators(dg, LLMContext())
    assert dg_user._params.vad_analyzer is None, "Flux decides when they've finished"
    assert dg_user._params.user_mute_strategies, "Deepgram path also waits for the greeting"


def test_openai_realtime_builds_one_service_for_hearing_and_speaking():
    """The realtime brain with dummy keys: model, voice, transcription and turn-taking reach the session."""
    from bot import make_llm, make_pipeline
    from pipecat.processors.aggregators.llm_context import LLMContext
    from pipecat.processors.aggregators.llm_response_universal import LLMContextAggregatorPair
    from pipecat.services.openai.realtime.llm import OpenAIRealtimeLLMService
    cfg = Config(**{**CFG.__dict__, "llm_provider": "openai_realtime", "openai_api_key": "sk-test"})
    llm = make_llm(cfg, system_prompt(CTX))
    assert isinstance(llm, OpenAIRealtimeLLMService)
    st = llm._settings
    assert st.model == "gpt-realtime-2.1" and "Alice" in st.system_instruction
    sp = st.session_properties
    assert sp.audio.output.voice == "marin" and sp.audio.input.transcription.language == "en"
    assert sp.audio.input.turn_detection.type == "semantic_vad" and sp.reasoning.effort == "low"

    class FakeTransport:
        def input(self): return _Pass("in")
        def output(self): return _Pass("out")
    user_agg, assistant_agg = LLMContextAggregatorPair(LLMContext())
    pipe = make_pipeline(cfg, FakeTransport(), llm, user_agg, assistant_agg)
    names = [type(p).__name__ for p in pipe.processors]
    assert not any("Deepgram" in n or "ElevenLabs" in n for n in names), names
    assert "OpenAIRealtimeLLMService" in names


def test_each_engine_asks_only_for_its_own_keys():
    base = {k: v for k, v in CFG.__dict__.items() if not k.endswith("api_key")}
    rt = Config(**{**base, "llm_provider": "openai_realtime"})
    assert rt.missing() == ["OPENAI_API_KEY"] and rt.engine == "openai_realtime:gpt-realtime-2.1"
    claude = Config(**{**base, "llm_provider": "anthropic"})
    assert set(claude.missing()) == {"ANTHROPIC_API_KEY", "SARVAM_API_KEY"}
    assert claude.engine == "anthropic:claude-haiku-5-5+sarvam"
    dg = Config(**{**base, "llm_provider": "anthropic", "speech_provider": "deepgram"})
    assert set(dg.missing()) == {"DEEPGRAM_API_KEY", "ANTHROPIC_API_KEY"}, "Deepgram listens and speaks: no ElevenLabs"
    agent = Config(**{**base, "llm_provider": "deepgram_agent"})
    assert agent.missing() == ["DEEPGRAM_API_KEY"], "Deepgram runs Claude itself: no Anthropic key"
    assert agent.engine == "deepgram_agent:claude-haiku-5-5"
    assert "SPEECH_PROVIDER" in Config(**{**base, "speech_provider": "nope"}).missing()
    assert Config(**{**base, "llm_provider": "nope"}).missing() == ["LLM_PROVIDER"]


def _Pass(name):
    from pipecat.processors.frame_processor import FrameProcessor
    return FrameProcessor(name=name)
