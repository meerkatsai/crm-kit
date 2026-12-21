"""The voice service: places Tayra's onboarding calls through Plivo and runs them.

    POST /calls           crm-api asks for a call (shared secret)
    POST /plivo/answer    Plivo: the call was answered; stream its audio to /ws (Plivo signature)
    POST /plivo/hangup    Plivo: the call ended (Plivo signature)
    WS   /ws              the call's audio, both ways
    GET  /health          which settings are missing, by name

The call's CRM token never goes to Plivo: Plivo only sees a random reference that this service
maps back to the call, once, for 15 minutes.
"""

from __future__ import annotations

import hmac
import re
import secrets
import time
from dataclasses import dataclass
from html import escape
from urllib.parse import urlsplit

import httpx
from fastapi import FastAPI, HTTPException, Request, WebSocket
from fastapi.responses import JSONResponse, Response
from loguru import logger
from plivo.utils.signature_v3 import validate_v3_signature

from config import Config
from crm import CrmCall, CrmError

PENDING_TTL = 15 * 60
E164 = re.compile(r"^\+[1-9]\d{7,14}$")


@dataclass
class Pending:
    session_id: str
    token: str
    created: float
    cfg: Config | None = None     # this call's settings, with the voice agent it asked for
    answered: bool = False
    connected: bool = False


def create_app(cfg: Config | None = None, http: httpx.AsyncClient | None = None, run_call=None) -> FastAPI:
    cfg = cfg or Config.from_env()
    app = FastAPI(title="Tayra voice", docs_url=None, redoc_url=None)
    pending: dict[str, Pending] = {}
    app.state.pending = pending

    if run_call is None:
        from bot import run_call as _run  # imported lazily: the pipeline pulls in the speech libraries
        run_call = _run

    def crm_call(p: Pending) -> CrmCall:
        return CrmCall(cfg.crm_api_url, cfg.shared_secret, p.session_id, p.token)

    def sweep() -> None:
        now = time.time()
        for ref in [r for r, p in pending.items() if now - p.created > PENDING_TTL]:
            pending.pop(ref, None)

    def check_secret(request: Request) -> None:
        given = request.headers.get("x-voice-secret", "")
        if not cfg.shared_secret or not hmac.compare_digest(given.encode(), cfg.shared_secret.encode()):
            raise HTTPException(404)

    async def check_plivo(request: Request) -> dict:
        form = dict((await request.form()).items())
        url = f"{cfg.public_url}{request.url.path}" + (f"?{request.url.query}" if request.url.query else "")
        sig = request.headers.get("x-plivo-signature-v3", "")
        nonce = request.headers.get("x-plivo-signature-v3-nonce", "")
        try:
            ok = bool(sig and nonce and validate_v3_signature("POST", url, nonce, cfg.plivo_auth_token, sig, form))
        except Exception:
            ok = False
        if not ok:
            raise HTTPException(403)
        return form

    @app.get("/health")
    async def health():
        missing = cfg.missing()
        return {"ok": True, "ready": not missing, "missing": missing, "engine": cfg.engine,
                "default": cfg.engine_key, "engines": cfg.available_engines()}

    @app.post("/calls")
    async def place_call(request: Request):
        check_secret(request)
        body = await request.json()
        session_id, token, to = str(body.get("session_id", "")), str(body.get("token", "")), str(body.get("to", ""))
        if not session_id or len(token) < 20 or not E164.match(to):
            return JSONResponse({"error": "A call needs a session, its token and a number in E.164."}, 400)
        engine = body.get("engine")
        try:
            call_cfg = cfg.with_engine(str(engine)) if engine else cfg
        except KeyError:
            return JSONResponse({"error": "That voice agent doesn't exist."}, 400)
        missing = call_cfg.missing()
        if missing:
            return JSONResponse({"error": "Calls aren't set up yet on the voice service for that voice agent (missing "
                                 + ", ".join(missing) + ")."}, 503)
        if cfg.allowed_countries and not to.startswith(cfg.allowed_countries):
            return JSONResponse({"error": "Tayra can't call numbers in that country yet."}, 400)
        sweep()
        ref = secrets.token_urlsafe(24)
        pending[ref] = Pending(session_id, token, time.time(), call_cfg)
        client = http or httpx.AsyncClient(timeout=15)
        try:
            res = await client.post(f"https://api.plivo.com/v1/Account/{cfg.plivo_auth_id}/Call/",
                                    auth=(cfg.plivo_auth_id, cfg.plivo_auth_token),
                                    json={"from": cfg.plivo_from, "to": to,
                                          "answer_url": f"{cfg.public_url}/plivo/answer?ref={ref}", "answer_method": "POST",
                                          "hangup_url": f"{cfg.public_url}/plivo/hangup?ref={ref}", "hangup_method": "POST",
                                          "ring_timeout": 45, "time_limit": cfg.max_call_minutes * 60})
        except httpx.HTTPError:
            pending.pop(ref, None)
            return JSONResponse({"error": "Couldn't reach Plivo. Try again in a minute."}, 502)
        finally:
            if http is None:
                await client.aclose()
        if res.status_code not in (200, 201, 202):
            pending.pop(ref, None)
            logger.warning(f"Plivo refused the call: {res.status_code} {res.text[:300]}")
            return JSONResponse({"error": "The phone provider refused the call. Check the number and try again."}, 502)
        call_id = res.json().get("request_uuid")
        logger.info(f"calling for session {session_id} with {call_cfg.engine}")
        return {"call_id": call_id}

    @app.post("/plivo/answer")
    async def answer(request: Request, ref: str = ""):
        await check_plivo(request)
        p = pending.get(ref)
        if not p:
            return Response('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>', media_type="application/xml")
        p.answered = True
        host = urlsplit(cfg.public_url).netloc
        ws = escape(f"wss://{host}/ws?ref={ref}")
        xml = ('<?xml version="1.0" encoding="UTF-8"?><Response>'
               f'<Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-mulaw;rate=8000">{ws}</Stream>'
               '</Response>')
        return Response(xml, media_type="application/xml")

    @app.post("/plivo/hangup")
    async def hangup(request: Request, ref: str = ""):
        await check_plivo(request)
        p = pending.pop(ref, None)
        if p and not p.connected:
            # Never reached the conversation: no answer, busy, or hung up at once.
            call = crm_call(p)
            try:
                await call.event("ended")
            except CrmError as e:
                logger.warning(f"couldn't report a missed call: {e.message}")
            finally:
                await call.aclose()
        return {"ok": True}

    @app.websocket("/ws")
    async def stream(websocket: WebSocket, ref: str = ""):
        p = pending.get(ref)
        if not p or not p.answered or p.connected:
            await websocket.close(code=1008)
            return
        p.connected = True
        await websocket.accept()
        await run_call(websocket, crm_call(p), p.cfg or cfg)
        pending.pop(ref, None)

    return app


app = create_app() if __name__ != "__main__" else None

if __name__ == "__main__":
    import os

    import uvicorn

    uvicorn.run(create_app(), host="0.0.0.0", port=int(os.environ.get("PORT", "7860")))
