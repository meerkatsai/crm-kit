"""Deepgram's Voice Agent: the Settings it gets, and one whole call against a fake agent and a fake Plivo."""

import asyncio
import base64
import json

from config import Config
from deepgram_agent import Transcript, bridge, greeting, run_agent_call, settings
from tayra import CallState, tool_definitions
from test_voice import CFG, CTX

AGENT = Config(**{**CFG.__dict__, "llm_provider": "deepgram_agent"})


def test_settings_keep_the_phone_audio_and_hand_claude_tayras_tools():
    s = settings(AGENT, CTX)
    assert s["type"] == "Settings" and s["mip_opt_out"] is True
    assert s["audio"] == {"input": {"encoding": "mulaw", "sample_rate": 8000},
                          "output": {"encoding": "mulaw", "sample_rate": 8000, "container": "none"}}
    a = s["agent"]
    assert a["listen"]["provider"] == {"type": "deepgram", "model": "flux-general-multi", "version": "v2",
                                       "language_hints": ["en", "hi"]}
    assert a["think"]["provider"] == {"type": "anthropic", "model": "claude-haiku-5-5"}
    assert "endpoint" not in a["think"], "Deepgram's own Claude: our Anthropic key never goes to Deepgram"
    assert "Alpha Pharma" in a["think"]["prompt"] and "don't greet them again" in a["think"]["prompt"]
    fns = a["think"]["functions"]
    assert [f["name"] for f in fns] == [t["name"] for t in tool_definitions()]
    assert all(f["defer_until_eot"] and f["parameters"]["type"] == "object" for f in fns)
    assert a["speak"]["provider"] == {"type": "deepgram", "model": "aura-2-thalia-en"}
    assert a["greeting"] == greeting(CTX) and greeting(CTX).startswith("Hi Alice, this is Tayra") and "Alpha Pharma" in a["greeting"]
    assert greeting({}).startswith("Hi, this is Tayra")
    en = settings(Config(**{**AGENT.__dict__, "deepgram_listen_model": "nova-3"}), CTX)["agent"]["listen"]["provider"]
    assert en == {"type": "deepgram", "model": "nova-3", "version": "v1"}


def test_transcript_joins_a_turn_that_arrives_in_pieces():
    t = Transcript()
    for role, text in [("assistant", "Hi Alice."), ("assistant", "Is now good?"), ("user", "Haan, go ahead"), ("user", " "),
                       ("assistant", "Great.")]:
        t.add(role, text)
    assert t.lines == [{"role": "tayra", "text": "Hi Alice. Is now good?"}, {"role": "user", "text": "Haan, go ahead"},
                       {"role": "tayra", "text": "Great."}]


class FakePlivo:
    """Plivo's side: the start, some caller audio, then 'stop' once we hang up."""
    def __init__(self, hung_up: asyncio.Event):
        self.hung_up, self.sent = hung_up, []
        self.inbox = [{"event": "start", "start": {"streamId": "st-1", "callId": "call-1"}},
                      {"event": "media", "media": {"payload": base64.b64encode(b"\x7f" * 160).decode()}}]

    async def receive_text(self):
        if self.inbox:
            return json.dumps(self.inbox.pop(0))
        await self.hung_up.wait()
        return json.dumps({"event": "stop"})

    async def send_text(self, text):
        self.sent.append(json.loads(text))


class FakeAgent:
    """Deepgram's side: a scripted conversation; it stays open until the call is hung up."""
    def __init__(self, script, hung_up: asyncio.Event):
        self.script, self.hung_up, self.sent = list(script), hung_up, []

    async def send(self, data):
        self.sent.append(data)

    def __aiter__(self):
        return self

    async def __anext__(self):
        await asyncio.sleep(0)
        if self.script:
            item = self.script.pop(0)
            return item if isinstance(item, bytes) else json.dumps(item)
        await self.hung_up.wait()
        raise StopAsyncIteration


class FakeCall:
    session_id = "s1"

    def __init__(self):
        self.saved, self.events = [], []

    async def context(self):
        return CTX

    async def save(self, section, value):
        self.saved.append((section, value))
        return {}

    async def event(self, type_, transcript=None, error=None):
        self.events.append((type_, transcript, error))
        return {}

    async def aclose(self):
        pass


def fn(id_, name, args):
    return {"type": "FunctionCallRequest", "functions": [{"id": id_, "name": name, "arguments": json.dumps(args), "client_side": True}]}


SCRIPT = [
    {"type": "Welcome", "request_id": "r1"},
    {"type": "SettingsApplied"},
    {"type": "AgentStartedSpeaking"},
    {"type": "ConversationText", "role": "assistant", "content": "Hi Alice, this is Tayra from Field CRM."},
    b"\xff" * 800,
    {"type": "AgentAudioDone"},
    {"type": "UserStartedSpeaking"},
    {"type": "ConversationText", "role": "user", "content": "Haan, now is fine."},
    fn("f1", "save_company", {"name": "Progen", "industry": "Weight loss supplements"}),
    {"type": "Warning", "code": "SLOW_THINK_REQUEST", "description": "slow"},
    {"type": "ConversationText", "role": "assistant", "content": "All set. Goodbye!"},
    fn("f2", "end_call", {"confirmed": True}),
]


def test_a_whole_call_saves_as_it_goes_and_hangs_up_after_the_goodbye():
    async def go():
        hung_up = asyncio.Event()
        plivo, agent, call = FakePlivo(hung_up), FakeAgent(SCRIPT, hung_up), FakeCall()
        state, transcript = CallState(), Transcript()

        async def hang():
            hung_up.set()

        start = json.loads(await plivo.receive_text())["start"]
        err = await asyncio.wait_for(bridge(plivo, agent, call, AGENT, CTX, start["streamId"], state, transcript, hang), 10)
        return err, plivo, agent, call, state, transcript

    err, plivo, agent, call, state, transcript = asyncio.run(go())
    assert err is None
    first = json.loads(agent.sent[0])
    assert first["type"] == "Settings", "Settings go first, before any audio"
    assert b"\x7f" * 160 in agent.sent, "the caller's audio reaches the agent untouched"
    played = [m for m in plivo.sent if m["event"] == "playAudio"]
    assert played and base64.b64decode(played[0]["media"]["payload"]) == b"\xff" * 800
    assert played[0]["streamId"] == "st-1" and played[0]["media"]["contentType"] == "audio/x-mulaw"
    assert {"event": "clearAudio", "streamId": "st-1"} in plivo.sent, "talking over Tayra stops her"
    assert call.saved == [("company", {"name": "Progen", "industry": "Weight loss supplements"})]
    replies = [json.loads(m) for m in agent.sent[1:] if isinstance(m, str)]
    assert [(r["id"], r["name"], json.loads(r["content"])) for r in replies] == [
        ("f1", "save_company", {"saved": "company"}), ("f2", "end_call", {"ending": True})]
    assert state.confirmed and ("confirmed", None, None) in call.events
    assert transcript.lines == [{"role": "tayra", "text": "Hi Alice, this is Tayra from Field CRM."},
                                {"role": "user", "text": "Haan, now is fine."},
                                {"role": "tayra", "text": "All set. Goodbye!"}]


def test_an_agent_error_ends_the_call_and_reports_it_with_the_transcript():
    async def go():
        hung_up = asyncio.Event()
        plivo = FakePlivo(hung_up)
        script = [{"type": "ConversationText", "role": "assistant", "content": "Hi Alice."},
                  {"type": "Error", "code": "FAILED_TO_THINK", "description": "no"}]
        agent, call = FakeAgent(script, hung_up), FakeCall()

        class Conn:
            async def __aenter__(self): return agent
            async def __aexit__(self, *a): return False

        import deepgram_agent
        hangs = []

        async def fake_hang_up(cfg, call_id, http=None):
            hangs.append(call_id)
            hung_up.set()
        orig = deepgram_agent.hang_up
        deepgram_agent.hang_up = fake_hang_up
        try:
            await asyncio.wait_for(run_agent_call(plivo, call, AGENT, connect=lambda: Conn()), 10)
        finally:
            deepgram_agent.hang_up = orig
        return call, hangs

    call, hangs = asyncio.run(go())
    assert hangs == ["call-1"], "a broken agent doesn't leave them listening to silence"
    assert call.events[0] == ("answered", None, None)
    kind, transcript, error = call.events[-1]
    assert kind == "failed" and error == "The voice agent stopped working."
    assert transcript == [{"role": "tayra", "text": "Hi Alice."}]
