import { afterEach, expect, it, vi } from "vitest";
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

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("uses gpt-transcribe with the selected language as a hint and sends MP4 multipart", async () => {
  vi.stubEnv("OPENAI_API_KEY", "test-key");
  const fetch = vi.fn().mockResolvedValue(Response.json({ text: "  给 Amy 记工。 " }));
  vi.stubGlobal("fetch", fetch);
  await expect(new SpeechToTextProvider().transcribe(audio(10), "en-US")).resolves.toEqual({ text: "给 Amy 记工。", durationSeconds: 10 });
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
  await expect(new SpeechToTextProvider().transcribe(audio(61))).rejects.toMatchObject({ response: { code: "AUDIO_TOO_LARGE" } });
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
    box("moov", Buffer.concat([
      box("trak", Buffer.concat([box("tkhd", track), box("mdia", box("mdhd", media))])),
      box("mvex", box("trex", defaults)),
    ])),
    box("moof", box("traf", Buffer.concat([box("tfhd", header), box("trun", runs)]))),
  ]);
  expect(recordingDuration(file)).toBe(10);
});

it("uses a dedicated OpenAI voice key when the text gateway is separate", async () => {
  vi.stubEnv("OPENAI_API_KEY", "gateway-key");
  vi.stubEnv("OPENAI_BASE_URL", "https://gateway.example/v1");
  vi.stubEnv("OPENAI_TRANSCRIPTION_API_KEY", "voice-key");
  const fetch = vi.fn().mockResolvedValue(Response.json({ text: "Hello" }));
  vi.stubGlobal("fetch", fetch);
  await new SpeechToTextProvider().transcribe(audio(10));
  expect(fetch).toHaveBeenCalledWith("https://api.openai.com/v1/audio/transcriptions", expect.objectContaining({
    headers: { Authorization: "Bearer voice-key" },
  }));
});

it("supports the existing MiniMax transcription independently of the text key", async () => {
  vi.stubEnv("OPENAI_API_KEY", "gateway-key");
  vi.stubEnv("AI_TRANSCRIPTION_PROVIDER", "minimax");
  vi.stubEnv("MINIMAX_API_KEY", "mini-key");
  const fetch = vi.fn().mockResolvedValue(Response.json({ formatted_lyrics: "[Verse]\n你好" }));
  vi.stubGlobal("fetch", fetch);
  await expect(new SpeechToTextProvider().transcribe(audio(10))).resolves.toEqual({ text: "你好", durationSeconds: 10 });
  expect(fetch).toHaveBeenCalledWith("https://api.minimaxi.com/v1/music_cover_preprocess", expect.objectContaining({
    headers: expect.objectContaining({ Authorization: "Bearer mini-key" }),
  }));
});
