"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError, apiBase, errorMessage } from "../lib/api";
import type { AppLocale } from "../lib/i18n";
import { appHref, isPortfolioDemo } from "../lib/demo-mode";
import { VoiceSegments } from "./voice-segments";

const recordingLimitMs = 60_000;
const maxConcurrentSegments = 3;

type VoiceStatus = "idle" | "starting" | "recording" | "finishing";

type Upload = {
  audio: Blob;
  continues: boolean;
  status: "waiting" | "sending" | "done";
  text?: string;
  error?: string;
};

type Recording = {
  storeId: string;
  conversationId: string;
  locale: AppLocale;
  abort: AbortController;
  uploads: Upload[];
  inFlight: number;
  captureEnded: boolean;
  stopping: boolean;
  hasText: boolean;
  hasError: boolean;
  timer?: ReturnType<typeof setTimeout>;
  flushTimer?: ReturnType<typeof setTimeout>;
  context?: AudioContext;
  stream?: MediaStream;
  node?: AudioWorkletNode;
  segments?: VoiceSegments;
};

function releaseMicrophone(recording: Recording) {
  clearTimeout(recording.timer);
  clearTimeout(recording.flushTimer);
  if (recording.node) {
    recording.node.port.onmessage = null;
    recording.node.port.close();
    recording.node.disconnect();
  }
  recording.stream?.getTracks().forEach((track) => track.stop());
  if (recording.context && recording.context.state !== "closed") {
    void recording.context.close().catch(() => undefined);
  }
  delete recording.node;
  delete recording.stream;
  delete recording.context;
}

async function transcribeSegment(recording: Recording, audio: Blob) {
  const abort = new AbortController();
  const cancel = () => abort.abort();
  recording.abort.signal.addEventListener("abort", cancel, { once: true });
  const deadline = setTimeout(cancel, 14_000);
  try {
    const response = await fetch(
      `${apiBase}/stores/${recording.storeId}/ai/work/transcribe-segment`,
      {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "audio/wav", "Accept-Language": recording.locale },
        body: audio,
        signal: abort.signal,
      },
    );
    const payload = (await response.json().catch(() => null)) as {
      text?: string;
      code?: string;
    } | null;
    if (payload?.code === "STT_EMPTY") return "";
    if (!response.ok) throw new ApiError(response.status, payload);
    return payload?.text?.trim() ?? "";
  } finally {
    clearTimeout(deadline);
    recording.abort.signal.removeEventListener("abort", cancel);
  }
}

export function useAiVoiceInput({
  storeId,
  conversationId,
  locale,
  onText,
  onError,
}: {
  storeId: string;
  conversationId: string;
  locale: AppLocale;
  onText: (text: string) => void;
  onError: (message: string) => void;
}) {
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const session = useRef<Recording | null>(null);
  const current = useRef({ storeId, conversationId, onText, onError });
  current.current = { storeId, conversationId, onText, onError };

  function isCurrent(recording: Recording) {
    return (
      session.current === recording &&
      current.current.storeId === recording.storeId &&
      current.current.conversationId === recording.conversationId
    );
  }

  function dispose() {
    const recording = session.current;
    session.current = null;
    if (!recording) return;
    recording.abort.abort();
    recording.uploads.length = 0;
    releaseMicrophone(recording);
  }

  function cancelRecording() {
    dispose();
    setStatus("idle");
  }

  useEffect(() => {
    setStatus("idle");
    return dispose;
  }, [storeId, conversationId]);

  function publish(recording: Recording) {
    if (!isCurrent(recording)) return;
    // Keep results in speech order even when later segments finish first.
    while (recording.uploads[0]?.status === "done") {
      const result = recording.uploads.shift()!;
      const text = result.continues
        ? result.text?.replace(/[.,!?;:，。！？；：、]+$/u, "")
        : result.text;
      if (text) {
        recording.hasText = true;
        current.current.onText(text);
      } else if (result.error && !recording.hasError) {
        recording.hasError = true;
        current.current.onError(result.error);
      }
    }
    if (recording.captureEnded && recording.uploads.length === 0) {
      if (!recording.hasText && !recording.hasError) {
        current.current.onError(errorMessage(new Error("没有听清录音，请重试或使用文字输入")));
      }
      cancelRecording();
    }
  }

  async function recognize(recording: Recording, upload: Upload) {
    try {
      try {
        upload.text = await transcribeSegment(recording, upload.audio);
      } catch (error) {
        const retryable =
          error instanceof TypeError ||
          (error instanceof ApiError && [502, 504].includes(error.status));
        if (!retryable || !isCurrent(recording)) throw error;
        upload.text = await transcribeSegment(recording, upload.audio);
      }
    } catch (error) {
      if (
        isCurrent(recording) &&
        error instanceof ApiError &&
        ["STT_NOT_CONFIGURED", "RATE_LIMITED", "SESSION_REQUIRED"].includes(error.code)
      ) {
        current.current.onError(errorMessage(error));
        cancelRecording();
        return;
      }
      upload.error = errorMessage(new Error("有一段录音未转写，请检查输入框并补录"));
    } finally {
      recording.inFlight--;
      upload.status = "done";
      publish(recording);
      pump(recording);
    }
  }

  function pump(recording: Recording) {
    if (!isCurrent(recording)) return;
    while (recording.inFlight < maxConcurrentSegments) {
      const upload = recording.uploads.find((item) => item.status === "waiting");
      if (!upload) break;
      upload.status = "sending";
      recording.inFlight++;
      void recognize(recording, upload);
    }
  }

  function endCapture(recording: Recording) {
    if (!isCurrent(recording) || recording.captureEnded) return;
    setStatus("finishing");
    releaseMicrophone(recording);
    recording.segments?.flush();
    delete recording.segments;
    recording.captureEnded = true;
    publish(recording);
  }

  function stopCapture(recording: Recording) {
    if (!isCurrent(recording) || recording.stopping || !recording.node) return;
    recording.stopping = true;
    setStatus("finishing");
    recording.node.port.postMessage("flush");
    recording.flushTimer = setTimeout(() => endCapture(recording), 200);
  }

  async function startRecording() {
    if (isPortfolioDemo || !storeId || session.current) return;
    current.current.onError("");
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === "undefined" ||
      typeof AudioWorkletNode === "undefined"
    ) {
      current.current.onError(
        errorMessage(new Error("当前浏览器不支持录音，请使用文字输入或手机键盘听写")),
      );
      return;
    }
    const recording: Recording = {
      storeId,
      conversationId,
      locale,
      abort: new AbortController(),
      uploads: [],
      inFlight: 0,
      captureEnded: false,
      stopping: false,
      hasText: false,
      hasError: false,
    };
    session.current = recording;
    setStatus("starting");
    try {
      const context = new AudioContext();
      recording.context = context;
      // Request playback permission in the button gesture, before waiting for the microphone prompt.
      const resume = context.resume();
      void resume.catch(() => undefined);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      recording.stream = stream;
      if (!isCurrent(recording)) {
        releaseMicrophone(recording);
        return;
      }
      await Promise.all([context.audioWorklet.addModule(appHref("/voice-capture.js")), resume]);
      if (!isCurrent(recording)) return;
      const segments = new VoiceSegments(context.sampleRate, (audio, continues) => {
        if (!isCurrent(recording)) return;
        recording.uploads.push({ audio, continues, status: "waiting" });
        pump(recording);
      });
      recording.segments = segments;
      const node = new AudioWorkletNode(context, "store-voice-capture", {
        channelCount: 1,
        channelCountMode: "explicit",
        outputChannelCount: [1],
      });
      recording.node = node;
      node.port.onmessage = ({ data }: MessageEvent<Float32Array | "flushed">) => {
        if (!isCurrent(recording)) return;
        if (data === "flushed") endCapture(recording);
        else segments.push(data);
      };
      node.onprocessorerror = () => {
        if (!isCurrent(recording)) return;
        recording.hasError = true;
        current.current.onError(errorMessage(new Error("录音已中断，请检查输入框后重试")));
        setStatus("finishing");
        endCapture(recording);
      };
      const source = context.createMediaStreamSource(stream);
      source.connect(node).connect(context.destination);
      for (const track of stream.getAudioTracks())
        track.addEventListener("ended", () => stopCapture(recording), { once: true });
      recording.timer = setTimeout(() => stopCapture(recording), recordingLimitMs);
      setStatus("recording");
    } catch (error) {
      if (!isCurrent(recording)) return;
      current.current.onError(
        errorMessage(
          error instanceof DOMException && error.name === "NotAllowedError"
            ? new Error("没有获得麦克风权限，请在浏览器设置中允许后重试")
            : new Error("无法启动录音，请使用文字输入或手机键盘听写"),
        ),
      );
      cancelRecording();
    }
  }

  function stopRecording() {
    const recording = session.current;
    if (recording) stopCapture(recording);
  }

  return { status, startRecording, stopRecording, cancelRecording };
}
