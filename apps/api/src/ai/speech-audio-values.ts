// Pure audio checks shared by the NAS speech provider and the Cloudflare Worker. Uses Uint8Array and DataView only,
// so a Node Buffer (a Uint8Array subclass) and a Worker request body are read identically.

type MovieBox = { type: string; start: number; end: number };

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Matches Node's `Buffer#toString("ascii")`, which clears the high bit of each byte. */
function ascii(bytes: Uint8Array, start: number, end: number) {
  let text = "";
  for (let index = start; index < Math.min(end, bytes.length); index++)
    text += String.fromCharCode(bytes[index]! & 0x7f);
  return text;
}

function movieContents(bytes: Uint8Array, start: number, end: number): MovieBox[] {
  const data = view(bytes);
  const boxes: MovieBox[] = [];
  for (let offset = start; offset + 8 <= end;) {
    const length = data.getUint32(offset);
    const header = length === 1 ? 16 : 8;
    if (offset + header > end) return [];
    const size = length === 1 ? Number(data.getBigUint64(offset + 8)) : length || end - offset;
    if (size < header || size > end - offset) return [];
    boxes.push({
      type: ascii(bytes, offset + 4, offset + 8),
      start: offset + header,
      end: offset + size,
    });
    offset += size;
  }
  return boxes;
}

function field(bytes: Uint8Array, box: MovieBox, offset: number, wide = false) {
  const start = box.start + offset;
  const length = wide ? 8 : 4;
  if (start + length > box.end) return undefined;
  return wide ? Number(view(bytes).getBigUint64(start)) : view(bytes).getUint32(start);
}

function mediaClock(bytes: Uint8Array, header: MovieBox) {
  const version = bytes[header.start];
  if (version !== 0 && version !== 1) return undefined;
  return {
    scale: field(bytes, header, version === 0 ? 12 : 20),
    duration: field(bytes, header, version === 0 ? 16 : 24, version === 1),
  };
}

function fragmentSeconds(bytes: Uint8Array, root: MovieBox[], movie: MovieBox[]) {
  const clocks = new Map<number, number>();
  const defaults = new Map<number, number>();
  const endTicks = new Map<number, number>();
  const contents = (box: MovieBox) => movieContents(bytes, box.start, box.end);
  for (const track of movie.filter((box) => box.type === "trak")) {
    const boxes = contents(track);
    const trackHeader = boxes.find((box) => box.type === "tkhd");
    const media = boxes.find((box) => box.type === "mdia");
    const header = media && contents(media).find((box) => box.type === "mdhd");
    const id = trackHeader && field(bytes, trackHeader, bytes[trackHeader.start] === 1 ? 20 : 12);
    const scale = header && mediaClock(bytes, header)?.scale;
    if (id && scale) clocks.set(id, scale);
  }
  const extensions = movie.find((box) => box.type === "mvex");
  if (extensions) {
    for (const box of contents(extensions).filter((item) => item.type === "trex")) {
      const track = field(bytes, box, 4);
      const duration = field(bytes, box, 12);
      if (track && duration) defaults.set(track, duration);
    }
  }
  for (const fragment of root.filter((box) => box.type === "moof")) {
    for (const track of contents(fragment).filter((box) => box.type === "traf")) {
      const boxes = contents(track);
      const header = boxes.find((box) => box.type === "tfhd");
      if (!header) continue;
      const id = field(bytes, header, 4);
      const flags = field(bytes, header, 0) ?? 0;
      if (!id || !clocks.has(id)) continue;
      const defaultOffset = 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0);
      const sampleDuration =
        (flags & 8 ? field(bytes, header, defaultOffset) : defaults.get(id)) ?? 0;
      const base = boxes.find((box) => box.type === "tfdt");
      let end = (base && field(bytes, base, 4, bytes[base.start] === 1)) ?? endTicks.get(id) ?? 0;
      for (const run of boxes.filter((box) => box.type === "trun")) {
        const flags = field(bytes, run, 0) ?? 0;
        const count = field(bytes, run, 4) ?? 0;
        if (!(flags & 0x100)) {
          end += count * sampleDuration;
          continue;
        }
        const stride =
          4 *
          (1 +
            Number(Boolean(flags & 0x200)) +
            Number(Boolean(flags & 0x400)) +
            Number(Boolean(flags & 0x800)));
        const offset = 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
        if (run.start + offset + count * stride > run.end) return undefined;
        for (let index = 0; index < count; index++)
          end += field(bytes, run, offset + index * stride) ?? 0;
      }
      endTicks.set(id, Math.max(endTicks.get(id) ?? 0, end));
    }
  }
  const duration = Math.max(0, ...Array.from(endTicks, ([id, ticks]) => ticks / clocks.get(id)!));
  return duration || undefined;
}

/** Seconds of a browser MP4/M4A recording, from `mvhd` or the fragment sample tables; undefined if unreadable. */
export function recordingDuration(bytes: Uint8Array): number | undefined {
  const root = movieContents(bytes, 0, bytes.length);
  const movie = root.find((box) => box.type === "moov");
  if (!movie || !root.some((box) => box.type === "ftyp")) return undefined;
  const boxes = movieContents(bytes, movie.start, movie.end);
  const header = boxes.find((box) => box.type === "mvhd");
  const clock = header && mediaClock(bytes, header);
  if (clock?.scale && clock.duration && !root.some((box) => box.type === "moof"))
    return clock.duration / clock.scale;
  return fragmentSeconds(bytes, root, boxes);
}

const voiceSampleRate = 16_000;
const wavHeaderBytes = 44;
const voiceBytesPerSecond = voiceSampleRate * 2;
export const voiceSegmentMaxBytes = wavHeaderBytes + 6 * voiceBytesPerSecond;
export const voiceRecordingMaxBytes = 8 * 1024 * 1024;

/** Seconds of a 16 kHz mono 16-bit PCM WAV segment; undefined for any other layout. */
export function voiceSegmentDuration(bytes: Uint8Array) {
  if (
    bytes.length < wavHeaderBytes ||
    ascii(bytes, 0, 4) !== "RIFF" ||
    ascii(bytes, 8, 16) !== "WAVEfmt " ||
    ascii(bytes, 36, 40) !== "data"
  )
    return undefined;
  const data = view(bytes);
  const sampleBytes = bytes.length - wavHeaderBytes;
  if (
    data.getUint32(4, true) !== bytes.length - 8 ||
    data.getUint32(16, true) !== 16 ||
    data.getUint16(20, true) !== 1 ||
    data.getUint16(22, true) !== 1 ||
    data.getUint32(24, true) !== voiceSampleRate ||
    data.getUint32(28, true) !== voiceBytesPerSecond ||
    data.getUint16(32, true) !== 2 ||
    data.getUint16(34, true) !== 16 ||
    data.getUint32(40, true) !== sampleBytes ||
    sampleBytes % 2 !== 0
  )
    return undefined;
  return sampleBytes / voiceBytesPerSecond;
}

/** A rejected recording; the NAS maps it to `BadRequestException`, the Worker to a 400 `ApiHttpError`. */
export class SpeechInputError extends Error {
  constructor(readonly details: { code: string; messageZh: string }) {
    super(details.messageZh);
  }
}

export const speechErrors = {
  notConfigured: {
    code: "STT_NOT_CONFIGURED",
    messageZh: "语音识别尚未配置，请使用文字输入或手机键盘听写",
  },
  unavailable: {
    code: "STT_PROVIDER_UNAVAILABLE",
    messageZh: "语音识别暂时不可用，请使用文字输入",
  },
  empty: { code: "STT_EMPTY", messageZh: "没有听清录音，请重试或使用文字输入" },
  tooLarge: { code: "AUDIO_TOO_LARGE", messageZh: "录音不能超过 8 MB 或 60 秒" },
  segmentTooLarge: { code: "AUDIO_SEGMENT_TOO_LARGE", messageZh: "单个录音片段不能超过 6 秒" },
  segmentUnsupported: { code: "AUDIO_SEGMENT_UNSUPPORTED", messageZh: "录音片段必须使用 WAV 格式" },
  typeUnsupported: { code: "AUDIO_TYPE_UNSUPPORTED", messageZh: "录音必须使用浏览器 MP4/AAC 格式" },
};

/** Validates a recording before upload and returns its duration. */
export function checkedRecordingSeconds(audio: Uint8Array, segment: boolean) {
  if (!audio.length)
    throw new SpeechInputError({ code: "AUDIO_EMPTY", messageZh: "没有收到录音内容" });
  const durationSeconds = segment ? voiceSegmentDuration(audio) : recordingDuration(audio);
  if (durationSeconds === undefined) {
    throw new SpeechInputError(
      segment
        ? speechErrors.segmentUnsupported
        : { code: "AUDIO_TYPE_UNSUPPORTED", messageZh: "无法读取录音时长，请重新录音" },
    );
  }
  if (segment && durationSeconds < 0.12) throw new SpeechInputError(speechErrors.empty);
  if (!segment && durationSeconds < 6)
    throw new SpeechInputError({ code: "AUDIO_TOO_SHORT", messageZh: "录音至少需要 6 秒" });
  if (segment && audio.length > voiceSegmentMaxBytes)
    throw new SpeechInputError(speechErrors.segmentTooLarge);
  if (!segment && durationSeconds > 60.5) throw new SpeechInputError(speechErrors.tooLarge);
  return durationSeconds;
}

export interface SpeechSettings {
  provider?: string | undefined;
  ownVoiceKey?: string | undefined;
  miniMaxKey?: string | undefined;
  miniMaxBaseUrl?: string | undefined;
  openAiKey?: string | undefined;
}

/** Chooses MiniMax or OpenAI exactly as the NAS provider does; `key` is undefined when speech is not configured. */
export function speechProvider(settings: SpeechSettings) {
  const miniMax =
    settings.provider === "minimax" ||
    (!settings.provider && !settings.ownVoiceKey && Boolean(settings.miniMaxKey));
  return {
    miniMax,
    key: miniMax ? settings.miniMaxKey : settings.ownVoiceKey || settings.openAiKey,
  };
}

/** Multipart body and endpoint of the transcription call; `openAiEndpoint` runs only for the shared OpenAI gateway. */
export function transcriptionRequest(
  settings: SpeechSettings,
  miniMax: boolean,
  audio: Uint8Array,
  locale: "zh-CN" | "en-US",
  segment: boolean,
  openAiEndpoint: () => string,
) {
  const payload = new FormData();
  const format = segment
    ? { mime: "audio/wav", extension: "wav" }
    : { mime: "audio/mp4", extension: "m4a" };
  payload.set(
    "file",
    new Blob([new Uint8Array(audio)], { type: format.mime }),
    `recording.${format.extension}`,
  );
  let endpoint: string;
  if (miniMax) {
    const base = settings.miniMaxBaseUrl || "https://api.minimax.cn";
    endpoint = `${base.replace(/\/+$/, "").replace(/\/v1$/, "")}/v1/speech_to_text`;
    payload.set("model", "asr-1.0");
    payload.set("response_format", "json");
  } else {
    endpoint = settings.ownVoiceKey
      ? "https://api.openai.com/v1/audio/transcriptions"
      : openAiEndpoint();
    payload.set("model", "gpt-transcribe");
    payload.set(
      "prompt",
      locale === "en-US"
        ? "Transcribe the original speech. English and Mandarin may both occur. Keep employee and service names and payment amounts."
        : "按原语种转写，可包含普通话和英文。保留员工姓名、项目和收款金额。",
    );
  }
  return { endpoint, payload };
}

/** Text of a provider reply; throws a plain Error for a provider-side rejection and `SpeechInputError` for silence. */
export async function transcriptionText(response: Response, miniMax: boolean) {
  if (!response.ok) throw new Error("Transcription rejected");
  const result = (await response.json()) as { text?: string; base_resp?: { status_code?: number } };
  if (miniMax && result.base_resp?.status_code) throw new Error("Transcription rejected");
  const text = result.text?.trim();
  if (!text) throw new SpeechInputError(speechErrors.empty);
  return text;
}
