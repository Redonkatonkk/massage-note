import { BadRequestException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { openAiEndpoint, openAiKey } from "./language-model.provider.js";
import {
  checkedRecordingSeconds,
  SpeechInputError,
  speechErrors,
  speechProvider,
  transcriptionRequest,
  transcriptionText,
} from "./speech-audio-values.js";

export { recordingDuration, voiceSegmentMaxBytes } from "./speech-audio-values.js";
export type VoiceSegmentOptions = { signal: AbortSignal };

@Injectable()
export class SpeechToTextProvider {
  async transcribe(
    audio: Buffer,
    locale: "zh-CN" | "en-US" = "zh-CN",
    segment?: VoiceSegmentOptions,
  ) {
    const settings = {
      provider: process.env.AI_TRANSCRIPTION_PROVIDER?.trim(),
      ownVoiceKey: process.env.OPENAI_TRANSCRIPTION_API_KEY?.trim(),
      miniMaxKey: process.env.MINIMAX_API_KEY?.trim(),
      miniMaxBaseUrl: process.env.MINIMAX_API_BASE_URL?.trim(),
      openAiKey: openAiKey(),
    };
    const { miniMax, key } = speechProvider(settings);
    if (!key) throw new ServiceUnavailableException(speechErrors.notConfigured);
    let durationSeconds: number;
    try {
      durationSeconds = checkedRecordingSeconds(audio, Boolean(segment));
    } catch (error) {
      if (error instanceof SpeechInputError) throw new BadRequestException(error.details);
      throw error;
    }
    try {
      const { endpoint, payload } = transcriptionRequest(
        settings,
        miniMax,
        audio,
        locale,
        Boolean(segment),
        () => openAiEndpoint("audio/transcriptions"),
      );
      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        headers: { Authorization: `Bearer ${key}` },
        body: payload,
        signal: segment
          ? AbortSignal.any([segment.signal, AbortSignal.timeout(12_000)])
          : AbortSignal.timeout(30_000),
      });
      return { text: await transcriptionText(response, miniMax), durationSeconds };
    } catch (error) {
      if (error instanceof SpeechInputError) throw new BadRequestException(error.details);
      throw new ServiceUnavailableException(speechErrors.unavailable);
    }
  }
}
