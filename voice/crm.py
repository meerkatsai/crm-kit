"""Talks to crm-api for one onboarding call.

Every request carries the shared secret (this service is the only caller of /voice/*) and the
call's own token, which the API issued for this call and nothing else.
"""

from __future__ import annotations

from typing import Any

import httpx


class CrmError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


class CrmCall:
    def __init__(self, base_url: str, secret: str, session_id: str, token: str, client: httpx.AsyncClient | None = None):
        self.session_id = session_id
        self._client = client or httpx.AsyncClient(timeout=15)
        self._base = base_url.rstrip("/")
        self._headers = {"x-voice-secret": secret, "authorization": f"Bearer {token}"}

    async def _send(self, method: str, path: str, body: Any = None) -> dict:
        try:
            res = await self._client.request(method, f"{self._base}/voice/onboarding/{self.session_id}{path}",
                                             headers=self._headers, json=body)
        except httpx.HTTPError as e:
            raise CrmError(0, f"couldn't reach the CRM: {e}") from e
        data = res.json() if res.headers.get("content-type", "").startswith("application/json") else {}
        if res.status_code >= 400:
            raise CrmError(res.status_code, data.get("error") or f"CRM answered {res.status_code}")
        return data

    async def context(self) -> dict:
        return await self._send("GET", "")

    async def save(self, section: str, value: Any) -> dict:
        return await self._send("PUT", f"/draft/{section}", {"value": value})

    async def event(self, type_: str, transcript: list[dict] | None = None, error: str | None = None) -> dict:
        body: dict[str, Any] = {"type": type_}
        if transcript is not None:
            body["transcript"] = transcript
        if error:
            body["error"] = error[:500]
        return await self._send("POST", "/events", body)

    async def aclose(self) -> None:
        await self._client.aclose()
