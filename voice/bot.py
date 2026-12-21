"""One onboarding call as a Pipecat pipeline, in one of two shapes (LLM_PROVIDER):

    anthropic:        Plivo in → Sarvam (speech to text) → Claude Haiku → Sarvam (text to speech) → Plivo out
                      (SPEECH_PROVIDER=deepgram swaps Sarvam for Deepgram Flux and Aura-2)
    openai_realtime:  Plivo in → OpenAI Realtime (hears and speaks) → Plivo out

(LLM_PROVIDER=deepgram_agent isn't a Pipecat pipeline: see deepgram_agent.py.)

Same prompt, same tools, same CRM calls either way, so the two can be compared call for call.

Claude saves the setup through tools as the call goes (tayra.py). When the call ends, for
whatever reason, the transcript goes to the CRM with how it ended.
"""

from __future__ import annotations

import asyncio

from fastapi import WebSocket
from loguru import logger
from pipecat.adapters.llm.schemas.function_schema import FunctionSchema
from pipecat.adapters.llm.schemas.tools_schema import ToolsSchema
from pipecat.frames.frames import EndWorkerFrame, FunctionCallResultProperties, LLMRunFrame
from pipecat.pipeline.pipeline import Pipeline
from pipecat.pipeline.worker import PipelineParams, PipelineWorker
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import LLMContextAggregatorPair, LLMUserAggregatorParams
from pipecat.runner.utils import parse_telephony_websocket
from pipecat.serializers.plivo import PlivoFrameSerializer
from pipecat.services.llm_service import FunctionCallParams
from pipecat.transports.websocket.fastapi import FastAPIWebsocketParams, FastAPIWebsocketTransport
from pipecat.workers.runner import WorkerRunner

from config import Config
from crm import CrmCall, CrmError
from tayra import CallState, handle_tool, system_prompt, tool_definitions


def make_llm(cfg: Config, system: str):
    """The brain. Claude (text in, text out; Haiku 5.5 unless TAYRA_MODEL says otherwise) or
    OpenAI Realtime (audio in, audio out)."""
    if cfg.llm_provider == "anthropic":
        from pipecat.services.anthropic.llm import AnthropicLLMService
        # Every reply re-sends the instructions, the tools and the call so far. Caching
        # bills that repeat at a tenth of the input price instead of in full.
        return AnthropicLLMService(api_key=cfg.anthropic_api_key,
                                   settings=AnthropicLLMService.Settings(
                                       model=cfg.model, system_instruction=system,
                                       enable_prompt_caching=True))
    if cfg.llm_provider == "openai_realtime":
        from pipecat.services.openai.realtime import events as rt
        from pipecat.services.openai.realtime.llm import OpenAIRealtimeLLMService
        session = rt.SessionProperties(
            audio=rt.AudioConfiguration(
                input=rt.AudioInput(
                    # The caller's words, written down for the transcript the review screen shows.
                    transcription=rt.InputAudioTranscription(language=cfg.transcribe_language or None),
                    # Waits for a finished thought, not just a pause: people stop to think on a call like this.
                    turn_detection=rt.SemanticTurnDetection(eagerness="low"),
                    noise_reduction=rt.InputAudioNoiseReduction(type="near_field")),
                output=rt.AudioOutput(voice=cfg.openai_voice)),
            reasoning=rt.Reasoning(effort=cfg.openai_reasoning) if cfg.openai_reasoning else None)
        return OpenAIRealtimeLLMService(api_key=cfg.openai_api_key, settings=OpenAIRealtimeLLMService.Settings(
            model=cfg.openai_model, system_instruction=system, session_properties=session))
    # Gemini Live would slot in like OpenAI Realtime.
    raise ValueError(f"LLM_PROVIDER={cfg.llm_provider} isn't supported; use anthropic or openai_realtime")


def make_speech(cfg: Config):
    """Claude's ears and voice: (speech to text, text to speech)."""
    if cfg.speech_provider == "sarvam":
        from pipecat.services.sarvam.stt import SarvamRealtimeSTTService
        from pipecat.services.sarvam.tts import SarvamTTSService
        from pipecat.transcriptions.language import Language
        language = Language(cfg.sarvam_language)
        # Sarvam's realtime endpoint takes the call's 8 kHz audio as it is and decides when they've finished.
        # Callers switch between Hindi and English, so it detects the language rather than expecting one:
        # held to en-IN, whole answers in Hindi came back empty and Tayra never heard them.
        stt = SarvamRealtimeSTTService(api_key=cfg.sarvam_api_key, settings=SarvamRealtimeSTTService.Settings(
            language=Language(cfg.sarvam_stt_language) if cfg.sarvam_stt_language else None,
            mode=cfg.sarvam_stt_mode))
        voice = SarvamTTSService.Settings(model="bulbul:v4-flash", language=language)
        if cfg.sarvam_voice:
            voice.voice = cfg.sarvam_voice
        return stt, SarvamTTSService(api_key=cfg.sarvam_api_key, settings=voice)
    if cfg.speech_provider == "deepgram":
        from pipecat.services.deepgram.flux.stt import DeepgramFluxSTTService
        from pipecat.services.deepgram.tts import DeepgramTTSService
        from pipecat.transcriptions.language import Language
        # Flux listens and decides when they've finished (no local voice detector needed); the multilingual
        # model with Hindi and English hinted keeps mixed answers. Aura-2 speaks.
        hints = [Language(h) for h in cfg.deepgram_language_hints] if cfg.deepgram_listen_model.endswith("-multi") else None
        stt = DeepgramFluxSTTService(api_key=cfg.deepgram_api_key, settings=DeepgramFluxSTTService.Settings(
            model=cfg.deepgram_listen_model, language_hints=hints))
        return stt, DeepgramTTSService(api_key=cfg.deepgram_api_key, settings=DeepgramTTSService.Settings(voice=cfg.deepgram_voice))
    raise ValueError(f"SPEECH_PROVIDER={cfg.speech_provider} isn't supported; use sarvam or deepgram")


def make_aggregators(cfg: Config, context: LLMContext) -> LLMContextAggregatorPair:
    """Collects what each side said into the context. Sarvam decides when the caller has finished,
    but its service also needs a local voice detector in the pipeline to time its replies.

    With separate ears (Claude), the caller is muted until Tayra's greeting has played: otherwise their
    "hello" as they pick up starts a second greeting on top of the first."""
    if cfg.llm_provider != "anthropic":
        return LLMContextAggregatorPair(context)
    from pipecat.turns.user_mute.mute_until_first_bot_complete_user_mute_strategy import (
        MuteUntilFirstBotCompleteUserMuteStrategy)
    params = LLMUserAggregatorParams(user_mute_strategies=[MuteUntilFirstBotCompleteUserMuteStrategy()])
    if cfg.speech_provider == "sarvam":
        from pipecat.audio.vad.silero import SileroVADAnalyzer
        params.vad_analyzer = SileroVADAnalyzer()
    return LLMContextAggregatorPair(context, user_params=params)


def make_pipeline(cfg: Config, transport, llm, user_agg, assistant_agg) -> Pipeline:
    """Speech-to-speech models take the call's audio directly; Claude needs ears and a voice around it."""
    if cfg.llm_provider == "openai_realtime":
        return Pipeline([transport.input(), user_agg, llm, transport.output(), assistant_agg])
    stt, tts = make_speech(cfg)
    return Pipeline([transport.input(), stt, user_agg, llm, tts, transport.output(), assistant_agg])


# Tayra speaks first, but a model answers messages, and Claude refuses an empty history. This note
# starts every call; it never reaches the transcript.
OPENING = "[The call has just connected and they said hello. Greet them as the instructions say.]"


def make_tools() -> ToolsSchema:
    return ToolsSchema(standard_tools=[
        FunctionSchema(name=t["name"], description=t["description"], properties=t["properties"], required=t["required"])
        for t in tool_definitions()])


def transcript_of(context: LLMContext) -> list[dict]:
    """What was said, as [{role, text}], without tool calls or results."""
    out = []
    for m in context.get_messages():
        role = m.get("role") if isinstance(m, dict) else None
        if role not in ("user", "assistant"):
            continue
        content = m.get("content")
        if isinstance(content, list):
            content = " ".join(p.get("text", "") for p in content if isinstance(p, dict) and p.get("type") == "text")
        if isinstance(content, str) and content.strip() and content != OPENING:
            out.append({"role": "tayra" if role == "assistant" else "user", "text": content.strip()[:4000]})
    return out[-2000:]


async def run_call(websocket: WebSocket, call: CrmCall, cfg: Config) -> None:
    if cfg.llm_provider == "deepgram_agent":
        from deepgram_agent import run_agent_call
        return await run_agent_call(websocket, call, cfg)
    state = CallState()
    context = LLMContext(messages=[{"role": "user", "content": OPENING}], tools=make_tools())
    error: str | None = None
    try:
        transport_type, call_data = await parse_telephony_websocket(websocket)
        if transport_type != "plivo":
            raise ValueError(f"expected a Plivo stream, got {transport_type}")
        transport = FastAPIWebsocketTransport(websocket=websocket, params=FastAPIWebsocketParams(
            audio_in_enabled=True, audio_out_enabled=True, add_wav_header=False,
            serializer=PlivoFrameSerializer(stream_id=call_data["stream_id"], call_id=call_data["call_id"],
                                            auth_id=cfg.plivo_auth_id, auth_token=cfg.plivo_auth_token)))

        ctx = await call.context()
        llm = make_llm(cfg, system_prompt(ctx))
        user_agg, assistant_agg = make_aggregators(cfg, context)
        pipeline = make_pipeline(cfg, transport, llm, user_agg, assistant_agg)
        logger.info(f"call {call.session_id} on {cfg.engine}")
        worker = PipelineWorker(pipeline, params=PipelineParams(audio_in_sample_rate=8000, audio_out_sample_rate=8000))
        runner = WorkerRunner(handle_sigint=False)
        await runner.add_workers(worker)

        async def on_tool(params: FunctionCallParams):
            result = await handle_tool(params.function_name, dict(params.arguments or {}), state, call.save)
            if params.function_name != "end_call":
                await params.result_callback(result)
                return
            if state.confirmed:
                await call.event("confirmed")
            # The goodbye was spoken before this tool call; let it play out, then hang up.
            await params.result_callback(result, properties=FunctionCallResultProperties(run_llm=False))
            await params.llm.push_frame(EndWorkerFrame())

        llm.register_function(None, on_tool)

        @transport.event_handler("on_client_connected")
        async def on_connected(_transport, _client):
            await call.event("answered")
            await worker.queue_frames([LLMRunFrame()])  # Tayra speaks first

        @transport.event_handler("on_client_disconnected")
        async def on_disconnected(_transport, _client):
            await runner.cancel()

        await asyncio.wait_for(runner.run(), timeout=cfg.max_call_minutes * 60)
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
        transcript = transcript_of(context)
        try:
            await call.event("failed" if error and not state.confirmed else "ended", transcript=transcript, error=error)
        except CrmError as e:
            logger.warning(f"couldn't report the end of the call: {e.message}")
        await call.aclose()
