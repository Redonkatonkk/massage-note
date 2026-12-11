import { BadRequestException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { openAiEndpoint, openAiKey } from "./language-model.provider.js";

function movieContents(buffer: Buffer, start: number, end: number): Array<{ type: string; start: number; end: number }> {
  const boxes: Array<{ type: string; start: number; end: number }> = [];
  for (let offset = start; offset + 8 <= end;) {
    const length = buffer.readUInt32BE(offset);
    const header = length === 1 ? 16 : 8;
    if (offset + header > end) return [];
    const size = length === 1 ? Number(buffer.readBigUInt64BE(offset + 8)) : length || end - offset;
    if (size < header || size > end - offset) return [];
    boxes.push({ type: buffer.toString("ascii", offset + 4, offset + 8), start: offset + header, end: offset + size });
    offset += size;
  }
  return boxes;
}

type MovieBox = ReturnType<typeof movieContents>[number];

function field(buffer: Buffer, box: MovieBox, offset: number, wide = false) {
  const start = box.start + offset;
  const length = wide ? 8 : 4;
  if (start + length > box.end) return undefined;
  return wide ? Number(buffer.readBigUInt64BE(start)) : buffer.readUInt32BE(start);
}

function mediaClock(buffer: Buffer, header: MovieBox) {
  const version = buffer[header.start];
  if (version !== 0 && version !== 1) return undefined;
  return {
    scale: field(buffer, header, version === 0 ? 12 : 20),
    duration: field(buffer, header, version === 0 ? 16 : 24, version === 1),
  };
}

function fragmentSeconds(buffer: Buffer, root: MovieBox[], movie: MovieBox[]) {
  const clocks = new Map<number, number>();
  const defaults = new Map<number, number>();
  const endTicks = new Map<number, number>();
  const contents = (box: MovieBox) => movieContents(buffer, box.start, box.end);
  for (const track of movie.filter(box => box.type === "trak")) {
    const boxes = contents(track);
    const trackHeader = boxes.find(box => box.type === "tkhd");
    const media = boxes.find(box => box.type === "mdia");
    const header = media && contents(media).find(box => box.type === "mdhd");
    const id = trackHeader && field(buffer, trackHeader, buffer[trackHeader.start] === 1 ? 20 : 12);
    const scale = header && mediaClock(buffer, header)?.scale;
    if (id && scale) clocks.set(id, scale);
  }
  const extensions = movie.find(box => box.type === "mvex");
  if (extensions) {
    for (const box of contents(extensions).filter(item => item.type === "trex")) {
      const track = field(buffer, box, 4);
      const duration = field(buffer, box, 12);
      if (track && duration) defaults.set(track, duration);
    }
  }
  for (const fragment of root.filter(box => box.type === "moof")) {
    for (const track of contents(fragment).filter(box => box.type === "traf")) {
      const boxes = contents(track);
      const header = boxes.find(box => box.type === "tfhd");
      if (!header) continue;
      const id = field(buffer, header, 4);
      const flags = field(buffer, header, 0) ?? 0;
      if (!id || !clocks.has(id)) continue;
      const defaultOffset = 8 + (flags & 1 ? 8 : 0) + (flags & 2 ? 4 : 0);
      const sampleDuration = (flags & 8 ? field(buffer, header, defaultOffset) : defaults.get(id)) ?? 0;
      const base = boxes.find(box => box.type === "tfdt");
      let end = (base && field(buffer, base, 4, buffer[base.start] === 1)) ?? endTicks.get(id) ?? 0;
      for (const run of boxes.filter(box => box.type === "trun")) {
        const flags = field(buffer, run, 0) ?? 0;
        const count = field(buffer, run, 4) ?? 0;
        if (!(flags & 0x100)) { end += count * sampleDuration; continue; }
        const stride = 4 * (1 + Number(Boolean(flags & 0x200)) + Number(Boolean(flags & 0x400)) + Number(Boolean(flags & 0x800)));
        const offset = 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
        if (run.start + offset + count * stride > run.end) return undefined;
        for (let index = 0; index < count; index++) end += field(buffer, run, offset + index * stride) ?? 0;
      }
      endTicks.set(id, Math.max(endTicks.get(id) ?? 0, end));
    }
  }
  const duration = Math.max(0, ...Array.from(endTicks, ([id, ticks]) => ticks / clocks.get(id)!));
  return duration || undefined;
}

export function recordingDuration(buffer: Buffer): number | undefined {
  const root = movieContents(buffer, 0, buffer.length);
  const movie = root.find(box => box.type === "moov");
  if (!movie || !root.some(box => box.type === "ftyp")) return undefined;
  const boxes = movieContents(buffer, movie.start, movie.end);
  const header = boxes.find(box => box.type === "mvhd");
  const clock = header && mediaClock(buffer, header);
  if (clock?.scale && clock.duration && !root.some(box => box.type === "moof")) return clock.duration / clock.scale;
  return fragmentSeconds(buffer, root, boxes);
}

const voiceSampleRate = 16_000;
const wavHeaderBytes = 44;
const voiceBytesPerSecond = voiceSampleRate * 2;
export const voiceSegmentMaxBytes = wavHeaderBytes + 6 * voiceBytesPerSecond;
export type VoiceSegmentOptions = { signal: AbortSignal };

function voiceSegmentDuration(buffer: Buffer) {
  if (buffer.length < wavHeaderBytes || buffer.toString("ascii", 0, 4) !== "RIFF" ||
      buffer.toString("ascii", 8, 16) !== "WAVEfmt " || buffer.toString("ascii", 36, 40) !== "data") return undefined;
  const sampleBytes = buffer.length - wavHeaderBytes;
  if (buffer.readUInt32LE(4) !== buffer.length - 8 || buffer.readUInt32LE(16) !== 16 ||
      buffer.readUInt16LE(20) !== 1 || buffer.readUInt16LE(22) !== 1 || buffer.readUInt32LE(24) !== voiceSampleRate ||
      buffer.readUInt32LE(28) !== voiceBytesPerSecond || buffer.readUInt16LE(32) !== 2 || buffer.readUInt16LE(34) !== 16 ||
      buffer.readUInt32LE(40) !== sampleBytes || sampleBytes % 2 !== 0) return undefined;
  return sampleBytes / voiceBytesPerSecond;
}

@Injectable()
export class SpeechToTextProvider {
  async transcribe(audio: Buffer, locale: "zh-CN" | "en-US" = "zh-CN", segment?: VoiceSegmentOptions) {
    const provider = process.env.AI_TRANSCRIPTION_PROVIDER?.trim();
    const ownVoiceKey = process.env.OPENAI_TRANSCRIPTION_API_KEY?.trim();
    const miniMaxKey = process.env.MINIMAX_API_KEY?.trim();
    const miniMax = provider === "minimax" || (!provider && !ownVoiceKey && Boolean(miniMaxKey));
    const key = miniMax ? miniMaxKey : ownVoiceKey || openAiKey();
    if (!key) {
      throw new ServiceUnavailableException({ code: "STT_NOT_CONFIGURED", messageZh: "语音识别尚未配置，请使用文字输入或手机键盘听写" });
    }
    if (!audio.length) throw new BadRequestException({ code: "AUDIO_EMPTY", messageZh: "没有收到录音内容" });
    const durationSeconds = segment ? voiceSegmentDuration(audio) : recordingDuration(audio);
    if (durationSeconds === undefined) {
      throw new BadRequestException(segment ?
        { code: "AUDIO_SEGMENT_UNSUPPORTED", messageZh: "录音片段必须使用 WAV 格式" } :
        { code: "AUDIO_TYPE_UNSUPPORTED", messageZh: "无法读取录音时长，请重新录音" });
    }
    if (segment && durationSeconds < 0.12) {
      throw new BadRequestException({ code: "STT_EMPTY", messageZh: "没有听清录音，请重试或使用文字输入" });
    }
    if (!segment && durationSeconds < 6) {
      throw new BadRequestException({ code: "AUDIO_TOO_SHORT", messageZh: "录音至少需要 6 秒" });
    }
    if (segment && audio.length > voiceSegmentMaxBytes) {
      throw new BadRequestException({ code: "AUDIO_SEGMENT_TOO_LARGE", messageZh: "单个录音片段不能超过 6 秒" });
    }
    if (!segment && durationSeconds > 60.5) {
      throw new BadRequestException({ code: "AUDIO_TOO_LARGE", messageZh: "录音不能超过 8 MB 或 60 秒" });
    }
    const payload = new FormData();
    const format = segment ? { mime: "audio/wav", extension: "wav" } : { mime: "audio/mp4", extension: "m4a" };
    payload.set("file", new Blob([new Uint8Array(audio)], { type: format.mime }), `recording.${format.extension}`);
    try {
      let endpoint: string;
      if (miniMax) {
        const base = process.env.MINIMAX_API_BASE_URL?.trim() || "https://api.minimax.cn";
        endpoint = `${base.replace(/\/+$/, "").replace(/\/v1$/, "")}/v1/speech_to_text`;
        payload.set("model", "asr-1.0");
        payload.set("response_format", "json");
      } else {
        endpoint = ownVoiceKey ? "https://api.openai.com/v1/audio/transcriptions" : openAiEndpoint("audio/transcriptions");
        payload.set("model", "gpt-transcribe");
        payload.set("prompt", locale === "en-US"
          ? "Transcribe the original speech. English and Mandarin may both occur. Keep employee and service names and payment amounts."
          : "按原语种转写，可包含普通话和英文。保留员工姓名、项目和收款金额。");
      }
      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        headers: { Authorization: `Bearer ${key}` },
        body: payload,
        signal: segment ? AbortSignal.any([segment.signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error("Transcription rejected");
      const result = await response.json() as { text?: string; base_resp?: { status_code?: number } };
      if (miniMax && result.base_resp?.status_code) throw new Error("Transcription rejected");
      const text = result.text?.trim();
      if (!text) throw new BadRequestException({ code: "STT_EMPTY", messageZh: "没有听清录音，请重试或使用文字输入" });
      return { text, durationSeconds };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new ServiceUnavailableException({ code: "STT_PROVIDER_UNAVAILABLE", messageZh: "语音识别暂时不可用，请使用文字输入" });
    }
  }
}
