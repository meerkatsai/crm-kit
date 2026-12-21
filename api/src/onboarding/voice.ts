// The voice service (voice/ in this repo) places Tayra's calls through Plivo and runs the
// conversation. The API only asks it to call someone, with a token good for that one call.

export interface VoiceService {
  placeCall(call: { sessionId: string; token: string; to: string }): Promise<{ callId: string | null }>;
}

export class VoiceError extends Error {}

export class HttpVoiceService implements VoiceService {
  constructor(private readonly opts: { baseUrl: string; secret: string; fetchImpl?: typeof fetch }) {}

  async placeCall(call: { sessionId: string; token: string; to: string }) {
    const f = this.opts.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await f(`${this.opts.baseUrl.replace(/\/$/, "")}/calls`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-voice-secret": this.opts.secret },
        body: JSON.stringify({ session_id: call.sessionId, token: call.token, to: call.to }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new VoiceError("Couldn't reach the calling service. Try again in a minute.");
    }
    const body = (await res.json().catch(() => ({}))) as { call_id?: string; detail?: string; error?: string };
    if (!res.ok) throw new VoiceError(body.error || body.detail || `The calling service refused the call (${res.status}).`);
    return { callId: body.call_id ?? null };
  }
}
