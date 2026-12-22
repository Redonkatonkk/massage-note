import {
  checkedRecordingSeconds,
  SpeechInputError,
  speechErrors,
  speechProvider,
  transcriptionRequest,
  transcriptionText,
} from "../../api/src/ai/speech-audio-values.ts";
import { ApiHttpError, type ApiContext } from "./api-http.mts";
import { aiSetting, openAiEndpoint, openAiKey } from "./ai-model.mts";

// Port of apps/api/src/ai/speech-to-text.provider.ts. The recording never leaves this invocation except in the
// single provider upload; nothing is stored in D1.

function badRequest(details: { code: string; messageZh: string }): never {
  throw new ApiHttpError(400, details.code, details.messageZh);
}

/** Streams a raw request body into memory and stops as soon as it exceeds `maximumBytes`. */
export async function readVoiceRecording(
  request: Request,
  maximumBytes: number,
  limitError: { code: string; messageZh: string },
) {
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > maximumBytes) badRequest(limitError);
  if (!request.body) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        await reader.cancel().catch(() => undefined);
        badRequest(limitError);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const audio = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    audio.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return audio;
}

export function voiceLocale(acceptLanguage: string | null) {
  return acceptLanguage?.toLowerCase().startsWith("en") ? "en-US" : "zh-CN";
}

// A segment upload also stops when the client disconnects, like the NAS response "close" listener.
function abortSignal(segment: { signal?: AbortSignal | undefined } | undefined) {
  if (!segment) return AbortSignal.timeout(30_000);
  const timeout = AbortSignal.timeout(12_000);
  return segment.signal ? AbortSignal.any([segment.signal, timeout]) : timeout;
}

/** Sends one checked recording to OpenAI or MiniMax and returns `{ text, durationSeconds }`. */
export async function transcribeRecording(
  context: ApiContext,
  audio: Uint8Array,
  locale: "zh-CN" | "en-US",
  segment: { signal?: AbortSignal | undefined } | undefined,
) {
  const settings = {
    provider: aiSetting(context, "AI_TRANSCRIPTION_PROVIDER"),
    ownVoiceKey: aiSetting(context, "OPENAI_TRANSCRIPTION_API_KEY"),
    miniMaxKey: aiSetting(context, "MINIMAX_API_KEY"),
    miniMaxBaseUrl: aiSetting(context, "MINIMAX_API_BASE_URL"),
    openAiKey: openAiKey(context),
  };
  const { miniMax, key } = speechProvider(settings);
  if (!key)
    throw new ApiHttpError(
      503,
      speechErrors.notConfigured.code,
      speechErrors.notConfigured.messageZh,
    );
  let durationSeconds: number;
  try {
    durationSeconds = checkedRecordingSeconds(audio, Boolean(segment));
  } catch (error) {
    if (error instanceof SpeechInputError) badRequest(error.details);
    throw error;
  }
  try {
    const { endpoint, payload } = transcriptionRequest(
      settings,
      miniMax,
      audio,
      locale,
      Boolean(segment),
      () => openAiEndpoint(context, "audio/transcriptions"),
    );
    const response = await fetch(endpoint, {
      method: "POST",
      // workerd throws a TypeError for `redirect: "error"` unless the fetch_redirect_error compatibility flag is on (its
      // default date is later than this Worker's 2026-12-15), which would turn every upload into
      // STT_PROVIDER_UNAVAILABLE. A manual redirect is a non-OK 3xx response, which `transcriptionText` rejects
      // exactly like the NAS redirect error.
      redirect: "manual",
      headers: { Authorization: `Bearer ${key}` },
      body: payload,
      signal: abortSignal(segment),
    });
    return { text: await transcriptionText(response, miniMax), durationSeconds };
  } catch (error) {
    if (error instanceof SpeechInputError) badRequest(error.details);
    throw new ApiHttpError(503, speechErrors.unavailable.code, speechErrors.unavailable.messageZh);
  }
}
