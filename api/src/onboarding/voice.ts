// The voice service (voice/ in this repo) places Tayra's calls through Plivo and runs the
// conversation. The API only asks it to call someone, with a token good for that one call.

/** The voice agents a call can use; the voice service's settings pick the default. */
export const ENGINES = ["openai_realtime", "claude_sarvam", "claude_deepgram", "deepgram_agent"] as const;
export type Engine = (typeof ENGINES)[number];

export interface PlaceCall { sessionId: string; token: string; to: string; engine?: Engine | null }

export interface VoiceService {
  placeCall(call: PlaceCall): Promise<{ callId: string | null }>;
  /** Which voice agents have their keys set, and the default. */
  engines?(): Promise<{ default: string | null; engines: string[] }>;
}

export class VoiceError extends Error {}

export class HttpVoiceService implements VoiceService {
  constructor(private readonly opts: { baseUrl: string; secret: string; fetchImpl?: typeof fetch }) {}

  async placeCall(call: PlaceCall) {
    const f = this.opts.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await f(`${this.opts.baseUrl.replace(/\/$/, "")}/calls`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-voice-secret": this.opts.secret },
        body: JSON.stringify({ session_id: call.sessionId, token: call.token, to: call.to, ...(call.engine ? { engine: call.engine } : {}) }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new VoiceError("Couldn't reach the calling service. Try again in a minute.");
    }
    const body = (await res.json().catch(() => ({}))) as { call_id?: string; detail?: string; error?: string };
    if (!res.ok) throw new VoiceError(body.error || body.detail || `The calling service refused the call (${res.status}).`);
    return { callId: body.call_id ?? null };
  }

  async engines() {
    const f = this.opts.fetchImpl ?? fetch;
    try {
      const res = await f(`${this.opts.baseUrl.replace(/\/$/, "")}/health`, { signal: AbortSignal.timeout(10_000) });
      const body = (await res.json()) as { default?: string | null; engines?: string[] };
      return { default: body.default ?? null, engines: Array.isArray(body.engines) ? body.engines : [] };
    } catch {
      throw new VoiceError("Couldn't reach the calling service. Try again in a minute.");
    }
  }
}
