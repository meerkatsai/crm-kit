"""One onboarding call on Deepgram's Voice Agent API (LLM_PROVIDER=deepgram_agent).

    Plivo in ──μ-law──▶ Deepgram agent (Flux listens, Claude Haiku thinks, Aura-2 speaks) ──μ-law──▶ Plivo out

Deepgram runs the whole conversation; this module only carries audio between the two sockets, runs
Tayra's tools when the agent asks (the same tools, prompt and CRM calls as the Pipecat calls), and
hangs up after the goodbye. Both sides speak 8 kHz μ-law, so the audio passes through untouched.
"""

from __future__ import annotations

import asyncio
import base64
import json
import time
from typing import Any, Awaitable, Callable

import httpx
from loguru import logger

from config import Config
from crm import CrmCall, CrmError
from tayra import CallState, handle_tool, system_prompt, tool_definitions

AGENT_URL = "wss://agent.deepgram.com/v1/agent/converse"
BYTES_PER_SECOND = 8000  # μ-law, 8 kHz, one byte a sample


def greeting(ctx: dict) -> str:
    """Deepgram speaks a fixed greeting the moment the call connects; Claude takes it from there."""
    person, company = ctx.get("person") or {}, ctx.get("company") or {}
    name = (person.get("firstName") or "").strip()
    about = f" for {company['name']}" if company.get("name") else ""
    return (f"Hi{' ' + name if name else ''}, this is Tayra from Field CRM. This call sets up your CRM{about} "
            "in about ten minutes. Is now a good time?")


def settings(cfg: Config, ctx: dict) -> dict:
    """The agent's one Settings message: audio formats, ears, brain, tools, voice and greeting."""
    prompt = system_prompt(ctx) + ("\n\nYou have already greeted them and asked if now is a good time (your first "
                                   "message). Carry on from their answer; don't greet them again.")
    listen: dict[str, Any] = {"type": "deepgram", "model": cfg.deepgram_listen_model,
                              "version": "v2" if cfg.deepgram_listen_model.startswith("flux") else "v1"}
    if cfg.deepgram_listen_model.endswith("-multi") and cfg.deepgram_language_hints:
        listen["language_hints"] = list(cfg.deepgram_language_hints)
    functions = [{"name": t["name"], "description": t["description"],
                  "parameters": {"type": "object", "properties": t["properties"], "required": t["required"]},
                  # The agent starts answering before it's sure they've finished. Saves and the hang-up wait
                  # until it is, so nothing is saved twice or cut off mid-sentence.
                  "defer_until_eot": True}
                 for t in tool_definitions()]
    return {
        "type": "Settings",
        "tags": ["tayra-onboarding"],
        "mip_opt_out": cfg.deepgram_mip_opt_out,
        "audio": {"input": {"encoding": "mulaw", "sample_rate": 8000},
                  "output": {"encoding": "mulaw", "sample_rate": 8000, "container": "none"}},
        "agent": {
            "listen": {"provider": listen},
            # Deepgram's own Claude: billed by Deepgram with the call, no Anthropic key involved.
            "think": {"provider": {"type": "anthropic", "model": cfg.model}, "prompt": prompt, "functions": functions},
            "speak": {"provider": {"type": "deepgram", "model": cfg.deepgram_voice}},
            "greeting": greeting(ctx),
        },
    }


class Transcript:
    """What was said, as [{role, text}]: the agent reports each side as it goes."""

    def __init__(self) -> None:
        self.lines: list[dict] = []

    def add(self, role: str, text: str) -> None:
        who = "tayra" if role == "assistant" else "user"
        text = (text or "").strip()
        if not text:
            return
        if self.lines and self.lines[-1]["role"] == who:  # one turn can arrive sentence by sentence
            self.lines[-1]["text"] = (self.lines[-1]["text"] + " " + text)[:4000]
        else:
            self.lines.append({"role": who, "text": text[:4000]})
        del self.lines[:-2000]


async def plivo_start(plivo) -> dict:
    """Plivo's first messages: wait for 'start', which names the stream and the call."""
    while True:
        msg = json.loads(await plivo.receive_text())
        if msg.get("event") == "start":
            start = msg.get("start") or {}
            return {"stream_id": start.get("streamId"), "call_id": start.get("callId")}


async def hang_up(cfg: Config, call_id: str | None, http: httpx.AsyncClient | None = None) -> None:
    if not call_id:
        return
    client = http or httpx.AsyncClient(timeout=10)
    try:
        res = await client.delete(f"https://api.plivo.com/v1/Account/{cfg.plivo_auth_id}/Call/{call_id}/",
                                  auth=(cfg.plivo_auth_id, cfg.plivo_auth_token))
        if res.status_code not in (204, 404):
            logger.warning(f"Plivo didn't hang up: {res.status_code}")
    except httpx.HTTPError as e:
        logger.warning(f"couldn't reach Plivo to hang up: {e}")
    finally:
        if http is None:
            await client.aclose()


async def bridge(plivo, agent, call: CrmCall, cfg: Config, ctx: dict, stream_id: str | None,
                 state: CallState, transcript: Transcript, hang: Callable[[], Awaitable[None]]) -> str | None:
    """Runs the conversation until someone hangs up. Returns an error to report, or None."""
    await agent.send(json.dumps(settings(cfg, ctx)))
    played_until = 0.0   # when Plivo will have finished playing what we've sent it
    speaking = False
    ending: asyncio.Task | None = None
    error: str | None = None

    async def say_goodbye_then_hang_up():
        # The goodbye comes before end_call; the agent may add a last line after it. Let it all play.
        await asyncio.sleep(1.0)
        for _ in range(100):
            if not speaking:
                break
            await asyncio.sleep(0.1)
        await asyncio.sleep(max(0.0, played_until - time.monotonic()) + 0.4)
        await hang()

    async def from_plivo():
        while True:
            msg = json.loads(await plivo.receive_text())
            event = msg.get("event")
            if event == "media":
                await agent.send(base64.b64decode((msg.get("media") or {}).get("payload", "")))
            elif event == "stop":
                return

    async def from_agent():
        nonlocal played_until, speaking, ending, error
        async for raw in agent:
            if isinstance(raw, (bytes, bytearray)):
                now = time.monotonic()
                played_until = max(played_until, now) + len(raw) / BYTES_PER_SECOND
                await plivo.send_text(json.dumps({"event": "playAudio", "streamId": stream_id, "media": {
                    "contentType": "audio/x-mulaw", "sampleRate": 8000, "payload": base64.b64encode(raw).decode()}}))
                continue
            msg = json.loads(raw)
            kind = msg.get("type")
            if kind == "ConversationText":
                transcript.add(msg.get("role", ""), msg.get("content", ""))
            elif kind == "UserStartedSpeaking":
                # They talked over Tayra: drop what Plivo hasn't played yet.
                played_until = 0.0
                await plivo.send_text(json.dumps({"event": "clearAudio", "streamId": stream_id}))
            elif kind == "AgentStartedSpeaking":
                speaking = True
            elif kind == "AgentAudioDone":
                speaking = False
            elif kind == "FunctionCallRequest":
                for fn in msg.get("functions") or []:
                    if not fn.get("client_side", True):
                        continue
                    try:
                        args = json.loads(fn.get("arguments") or "{}")
                    except json.JSONDecodeError:
                        args = {}
                    result = await handle_tool(fn.get("name", ""), args if isinstance(args, dict) else {}, state, call.save)
                    await agent.send(json.dumps({"type": "FunctionCallResponse", "id": fn.get("id"),
                                                 "name": fn.get("name"), "content": json.dumps(result)}))
                    if fn.get("name") == "end_call" and ending is None:
                        if state.confirmed:
                            await call.event("confirmed")
                        ending = asyncio.create_task(say_goodbye_then_hang_up())
            elif kind == "Error":
                logger.error(f"Deepgram agent error {msg.get('code')}: {msg.get('description')}")
                error = "The voice agent stopped working."
                return
            elif kind == "Warning":
                logger.warning(f"Deepgram agent warning {msg.get('code')}: {msg.get('description')}")
            elif kind == "Welcome":
                logger.info(f"Deepgram agent session {msg.get('request_id')}")

    tasks = [asyncio.create_task(from_plivo()), asyncio.create_task(from_agent())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for t in tasks + ([ending] if ending else []):
            if not t.done():
                t.cancel()
        for t in tasks:
            if t.done() and not t.cancelled() and t.exception():
                exc = t.exception()
                # The caller hanging up closes Plivo's socket: that's an ending, not a failure.
                if type(exc).__name__ not in ("WebSocketDisconnect", "ConnectionClosedOK"):
                    logger.opt(exception=exc).error("call bridge failed")
                    error = error or "The call failed on our side."
    return error


async def run_agent_call(websocket, call: CrmCall, cfg: Config, connect=None) -> None:
    """Same contract as bot.run_call: runs the call, then reports how it ended with the transcript."""
    import websockets

    connect = connect or (lambda: websockets.connect(
        AGENT_URL, additional_headers={"Authorization": f"Token {cfg.deepgram_api_key}"}, max_size=None))
    state, transcript = CallState(), Transcript()
    error: str | None = None
    call_id: str | None = None
    try:
        start = await plivo_start(websocket)
        call_id = start["call_id"]
        ctx = await call.context()
        await call.event("answered")
        logger.info(f"call {call.session_id} on {cfg.engine}")
        async with connect() as agent:
            error = await asyncio.wait_for(
                bridge(websocket, agent, call, cfg, ctx, start["stream_id"], state, transcript,
                       lambda: hang_up(cfg, call_id)),
                timeout=cfg.max_call_minutes * 60)
    except asyncio.TimeoutError:
        error = "The call ran past the time limit."
    except CrmError as e:
        error = f"CRM: {e.message}"
    except Exception as e:  # anything else ends the call; the CRM hears why
        logger.exception("call failed")
        error = "The call failed on our side."
        if str(e):
            logger.error(str(e))
    finally:
        if error:
            await hang_up(cfg, call_id)  # don't leave them listening to silence
        try:
            await call.event("failed" if error and not state.confirmed else "ended",
                             transcript=transcript.lines, error=error)
        except CrmError as e:
            logger.warning(f"couldn't report the end of the call: {e.message}")
        await call.aclose()
