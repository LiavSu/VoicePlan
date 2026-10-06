import type { NextRequest } from "next/server";

import { MAX_AUDIO_BYTES, recordingFilename } from "@/lib/voiceRequest";

export const maxDuration = 40;

interface TranscribeErrorResponse {
  error: string;
}

interface TranscribeSuccessResponse {
  text: string;
  languageCode: string | null;
}

interface ElevenLabsSTTResponse {
  text?: string;
  language_code?: string;
  language_probability?: number;
}

// Stay below the hosting platform request-body limit.
const MAX_BYTES = MAX_AUDIO_BYTES;

export async function POST(request: NextRequest): Promise<Response> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "ELEVENLABS_API_KEY is not configured on the server." } satisfies TranscribeErrorResponse,
      { status: 500 }
    );
  }

  let inboundForm: FormData;
  try {
    inboundForm = await request.formData();
  } catch {
    return Response.json(
      { error: "Request body must be multipart/form-data with an 'audio' field." } satisfies TranscribeErrorResponse,
      { status: 400 }
    );
  }

  const audio = inboundForm.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) {
    return Response.json(
      { error: "Missing or empty 'audio' field." } satisfies TranscribeErrorResponse,
      { status: 400 }
    );
  }
  if (audio.size > MAX_BYTES) {
    return Response.json(
      { error: `Audio exceeds maximum size of ${MAX_BYTES} bytes.` } satisfies TranscribeErrorResponse,
      { status: 413 }
    );
  }

  // Build the ElevenLabs multipart payload. The Scribe model handles Hebrew
  // natively when language_code = "heb".
  const ttsForm = new FormData();
  ttsForm.append("model_id", "scribe_v1");
  ttsForm.append("language_code", "heb");
  ttsForm.append("file", audio, recordingFilename(audio.type));

  let upstream: Response;
  try {
    upstream = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
      method: "POST",
      headers: { "xi-api-key": apiKey },
      body: ttsForm,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error.";
    console.error("[VoicePlan] ElevenLabs STT fetch failed:", err);
    return Response.json(
      { error: `ElevenLabs request failed: ${msg}` } satisfies TranscribeErrorResponse,
      { status: 502 }
    );
  }

  if (!upstream.ok) {
    const raw = await upstream.text();
    console.error("[VoicePlan] ElevenLabs STT non-OK:", upstream.status, raw);
    return Response.json(
      { error: `ElevenLabs returned HTTP ${upstream.status}: ${raw.slice(0, 300)}` } satisfies TranscribeErrorResponse,
      { status: 502 }
    );
  }

  let parsed: ElevenLabsSTTResponse;
  try {
    parsed = (await upstream.json()) as ElevenLabsSTTResponse;
  } catch (err) {
    console.error("[VoicePlan] ElevenLabs STT JSON parse failed:", err);
    return Response.json(
      { error: "ElevenLabs returned a non-JSON response." } satisfies TranscribeErrorResponse,
      { status: 502 }
    );
  }

  const text = typeof parsed.text === "string" ? parsed.text.trim() : "";
  if (!text) {
    return Response.json(
      { error: "Empty transcription — please try recording again." } satisfies TranscribeErrorResponse,
      { status: 422 }
    );
  }

  const body: TranscribeSuccessResponse = {
    text,
    languageCode: parsed.language_code ?? null,
  };
  return Response.json(body);
}
