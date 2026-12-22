import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SpeechToTextProvider, recordingDuration } from "../src/ai/speech-to-text.provider.js";

function box(type: string, contents: Buffer) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(contents.length + 8);
  header.write(type, 4);
  return Buffer.concat([header, contents]);
}
function audio(seconds: number) {
  const header = Buffer.alloc(24);
  header.writeUInt32BE(1000, 12);
  header.writeUInt32BE(seconds * 1000, 16);
  return Buffer.concat([box("ftyp", Buffer.from("isom")), box("moov", box("mvhd", header))]);
}

function wave(milliseconds: number) {
  const dataBytes = milliseconds * 32;
  const file = Buffer.alloc(44 + dataBytes);
  file.write("RIFF", 0);
  file.writeUInt32LE(file.length - 8, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(16_000, 24);
  file.writeUInt32LE(32_000, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(dataBytes, 40);
  return file;
}

beforeEach(() => {
  vi.stubEnv("AI_TRANSCRIPTION_PROVIDER", undefined);
  vi.stubEnv("MINIMAX_API_KEY", undefined);
  vi.stubEnv("MINIMAX_API_BASE_URL", undefined);
  vi.stubEnv("OPENAI_API_KEY", undefined);
  vi.stubEnv("OPENAI_BASE_URL", undefined);
  vi.stubEnv("OPENAI_TRANSCRIPTION_API_KEY", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("uses gpt-transcribe with the selected language as a hint and sends MP4 multipart", async () => {
  vi.stubEnv("AI_TRANSCRIPTION_PROVIDER", "openai");
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  vi.stubEnv("MINIMAX_API_KEY", "mini-key");
  const fetch = vi.fn().mockResolvedValue(Response.json({ text: "  给 Amy 记工。 " }));
  vi.stubGlobal("fetch", fetch);
  await expect(new SpeechToTextProvider().transcribe(audio(10), "en-US")).resolves.toEqual({
    text: "给 Amy 记工。",
    durationSeconds: 10,
  });
  const [url, request] = fetch.mock.calls[0]!;
  expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
  expect(request.headers).toEqual({ Authorization: "Bearer test-key" });
  expect(request.body.get("model")).toBe("gpt-transcribe");
  expect(request.body.get("prompt")).toContain("English and Mandarin");
  expect(request.body.get("file")).toMatchObject({ name: "recording.m4a", type: "audio/mp4" });
});

it("rejects a long recording before uploading", async () => {
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(recordingDuration(audio(61))).toBe(61);
  await expect(new SpeechToTextProvider().transcribe(audio(61))).rejects.toMatchObject({
    response: { code: "AUDIO_TOO_LARGE" },
  });
  expect(fetch).not.toHaveBeenCalled();
});

it("reads the sample clock of fragmented browser recordings", () => {
  const track = Buffer.alloc(24);
  track.writeUInt32BE(1, 12);
  const media = Buffer.alloc(24);
  media.writeUInt32BE(48_000, 12);
  const defaults = Buffer.alloc(24);
  defaults.writeUInt32BE(1, 4);
  defaults.writeUInt32BE(960, 12);
  const header = Buffer.alloc(8);
  header.writeUInt32BE(1, 4);
  const runs = Buffer.alloc(8);
  runs.writeUInt32BE(500, 4);
  const file = Buffer.concat([
    box("ftyp", Buffer.from("isom")),
    box(
      "moov",
      Buffer.concat([
        box("trak", Buffer.concat([box("tkhd", track), box("mdia", box("mdhd", media))])),
        box("mvex", box("trex", defaults)),
      ]),
    ),
    box("moof", box("traf", Buffer.concat([box("tfhd", header), box("trun", runs)]))),
  ]);
  expect(recordingDuration(file)).toBe(10);
});

it("uses a dedicated OpenAI voice key when the text gateway is separate", async () => {
  vi.stubEnv("OPENAI_API_KEY", "gateway-key");
  vi.stubEnv("OPENAI_BASE_URL", "https://gateway.example/v1");
  vi.stubEnv("OPENAI_TRANSCRIPTION_API_KEY", "voice-key");
  vi.stubEnv("MINIMAX_API_KEY", "mini-key");
  const fetch = vi.fn().mockResolvedValue(Response.json({ text: "Hello" }));
  vi.stubGlobal("fetch", fetch);
  await new SpeechToTextProvider().transcribe(audio(10));
  expect(fetch).toHaveBeenCalledWith(
    "https://api.openai.com/v1/audio/transcriptions",
    expect.objectContaining({
      headers: { Authorization: "Bearer voice-key" },
    }),
  );
});

it.each([
  {
    provider: undefined,
    base: undefined,
    voiceKey: undefined,
    endpoint: "https://api.minimax.cn/v1/speech_to_text",
  },
  {
    provider: "minimax",
    base: "https://api.minimaxi.com/v1/",
    voiceKey: "voice-key",
    endpoint: "https://api.minimaxi.com/v1/speech_to_text",
  },
])(
  "uses MiniMax ASR with the existing key ($endpoint)",
  async ({ provider, base, voiceKey, endpoint }) => {
    vi.stubEnv("OPENAI_API_KEY", "gateway-key");
    vi.stubEnv("OPENAI_TRANSCRIPTION_API_KEY", voiceKey);
    vi.stubEnv("AI_TRANSCRIPTION_PROVIDER", provider);
    vi.stubEnv("MINIMAX_API_BASE_URL", base);
    vi.stubEnv("MINIMAX_API_KEY", "mini-key");
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ text: "  给 Amy 记工。 ", duration: 9.9 }));
    vi.stubGlobal("fetch", fetch);
    const recording = audio(10);
    await expect(new SpeechToTextProvider().transcribe(recording, "en-US")).resolves.toEqual({
      text: "给 Amy 记工。",
      durationSeconds: 10,
    });
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe(endpoint);
    expect(request.headers).toEqual({ Authorization: "Bearer mini-key" });
    expect(request.body.get("model")).toBe("asr-1.0");
    expect(request.body.get("response_format")).toBe("json");
    const file = request.body.get("file") as File;
    expect(file).toMatchObject({ name: "recording.m4a", type: "audio/mp4" });
    expect(Buffer.from(await file.arrayBuffer())).toEqual(recording);
  },
);

it.each([
  { payload: { base_resp: { status_code: 1004 } }, status: 200, code: "STT_PROVIDER_UNAVAILABLE" },
  { payload: {}, status: 503, code: "STT_PROVIDER_UNAVAILABLE" },
  { payload: { text: " " }, status: 200, code: "STT_EMPTY" },
])("reports MiniMax ASR failures as $code", async ({ payload, status, code }) => {
  vi.stubEnv("MINIMAX_API_KEY", "mini-key");
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(payload, { status })));
  await expect(new SpeechToTextProvider().transcribe(audio(10))).rejects.toMatchObject({
    response: { code },
  });
});

it("forwards a short WAV segment to MiniMax with cancellation and keeps the legacy MP4 requirement", async () => {
  vi.stubEnv("MINIMAX_API_KEY", "mini-key");
  const fetch = vi.fn().mockResolvedValue(Response.json({ text: "现金六十。" }));
  vi.stubGlobal("fetch", fetch);
  const controller = new AbortController();
  const audio = wave(740);
  await expect(new SpeechToTextProvider().transcribe(audio, "zh-CN", controller)).resolves.toEqual({
    text: "现金六十。",
    durationSeconds: 0.74,
  });
  const [, options] = fetch.mock.calls[0]!;
  expect(options.body.get("file")).toMatchObject({ type: "audio/wav", name: "recording.wav" });
  expect(options.body.get("model")).toBe("asr-1.0");
  controller.abort();
  expect(options.signal.aborted).toBe(true);
  await expect(new SpeechToTextProvider().transcribe(audio)).rejects.toMatchObject({
    response: { code: "AUDIO_TYPE_UNSUPPORTED" },
  });
});

it.each([
  { input: Buffer.from("not a wave file"), code: "AUDIO_SEGMENT_UNSUPPORTED" },
  { input: wave(100), code: "STT_EMPTY" },
  { input: wave(6001), code: "AUDIO_SEGMENT_TOO_LARGE" },
])("rejects a segment with $code before calling the provider", async ({ input, code }) => {
  vi.stubEnv("MINIMAX_API_KEY", "mini-key");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await expect(
    new SpeechToTextProvider().transcribe(input, "zh-CN", new AbortController()),
  ).rejects.toMatchObject({ response: { code } });
  expect(fetch).not.toHaveBeenCalled();
});
