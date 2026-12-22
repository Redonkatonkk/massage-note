import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { VoiceSegments } from "./voice-segments";

function waveform(rate: number, onSegment: (wav: Blob, continues: boolean) => void) {
  const detector = new VoiceSegments(rate, onSegment);
  return {
    flush: () => detector.flush(),
    feed(frames: number, level: number) {
      const block = Float32Array.from(
        { length: rate / 50 },
        (_, index) => level * Math.sin(index * 0.11),
      );
      for (let index = 0; index < frames; index++) detector.push(block);
    },
  };
}

it("cuts at a pause without waiting six seconds and produces a self-contained mono 16 kHz WAV", async () => {
  const chunks: Blob[] = [];
  const audio = waveform(44_100, (wav) => chunks.push(wav));
  audio.feed(30, 0.002);
  audio.feed(40, 0.08);
  audio.feed(12, 0.002);
  expect(chunks).toHaveLength(0);
  audio.feed(1, 0.002);
  expect(chunks).toHaveLength(1);
  const wav = Buffer.from(await chunks[0]!.arrayBuffer());
  expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
  expect(wav.toString("ascii", 8, 16)).toBe("WAVEfmt ");
  expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
  expect(wav.readUInt16LE(22)).toBe(1);
  expect(wav.readUInt32LE(24)).toBe(16_000);
  expect(wav.readUInt16LE(34)).toBe(16);
  expect(wav.readUInt32LE(40)).toBe(35_200);
  expect(wav.readInt16LE(44 + 3_000 * 2)).not.toBe(0);
  audio.feed(150, 0.002);
  audio.flush();
  expect(chunks).toHaveLength(1);
});

it("keeps a mid-phrase hesitation together and sends sustained speech and the final partial segment", () => {
  const segments = vi.fn();
  const audio = waveform(48_000, segments);
  audio.feed(45, 0.05);
  audio.feed(10, 0.001);
  expect(segments).not.toHaveBeenCalled();
  audio.feed(170, 0.05);
  expect(segments).toHaveBeenCalledTimes(1);
  expect(segments.mock.calls[0]?.[0].size).toBe(44 + 144_000);
  expect(segments.mock.calls[0]?.[1]).toBe(true);
  audio.feed(20, 0.05);
  audio.flush();
  expect(segments).toHaveBeenCalledTimes(2);
  expect(segments.mock.calls[1]?.[1]).toBe(false);
  expect(segments.mock.calls[1]?.[0].size).toBe(44 + 12_800);
});

it("does not upload silence or a single short click", () => {
  const segments = vi.fn();
  const audio = waveform(48_000, segments);
  audio.feed(48, 0.004);
  audio.feed(1, 0.2);
  audio.feed(50, 0.004);
  audio.flush();
  expect(segments).not.toHaveBeenCalled();
});

it("moves a forced boundary into a quiet part and retains speech after it", () => {
  const segments = vi.fn();
  const audio = waveform(48_000, segments);
  audio.feed(200, 0.05);
  audio.feed(2, 0.012);
  audio.feed(23, 0.05);
  expect(segments).toHaveBeenCalledTimes(1);
  const firstSize = segments.mock.calls[0]?.[0].size as number;
  expect((firstSize - 44) / 640).toBeGreaterThanOrEqual(200);
  expect((firstSize - 44) / 640).toBeLessThan(205);
  audio.flush();
  expect(segments).toHaveBeenCalledTimes(2);
  expect(firstSize + segments.mock.calls[1]?.[0].size - 88).toBe(225 * 640);
});

it("uses the first clear break to show text sooner and gives subsequent chunks more context", () => {
  const segments = vi.fn();
  const audio = waveform(48_000, segments);
  audio.feed(88, 0.1);
  audio.feed(1, 0.007);
  expect(segments).not.toHaveBeenCalled();
  audio.feed(1, 0.007);
  expect(segments).toHaveBeenCalledTimes(1);
  expect(segments.mock.calls[0]?.[0].size).toBe(44 + 90 * 640);
  expect(segments.mock.calls[0]?.[1]).toBe(true);
  audio.feed(88, 0.1);
  audio.feed(2, 0.007);
  expect(segments).toHaveBeenCalledTimes(1);
  audio.feed(53, 0.1);
  audio.feed(2, 0.007);
  expect(segments).toHaveBeenCalledTimes(2);
  expect(segments.mock.calls[1]?.[0].size).toBe(44 + 145 * 640);
});

it("captures successive audio quanta with no gaps and posts remaining samples before finishing", () => {
  const messages: (Float32Array | string)[] = [];
  class Processor {
    port = {
      onmessage: null as ((input: { data: string }) => void) | null,
      postMessage(data: Float32Array | string, transfer: ArrayBuffer[] = []) {
        messages.push(structuredClone(data, { transfer }));
      },
    };
    declare process: (inputs: Float32Array[][]) => boolean;
  }
  let Capture!: typeof Processor;
  const code = readFileSync(new URL("../public/voice-capture.js", import.meta.url), "utf8");
  runInNewContext(code, {
    AudioWorkletProcessor: Processor,
    sampleRate: 48_000,
    Float32Array,
    registerProcessor: (_: string, worklet: typeof Processor) => {
      Capture = worklet;
    },
  });
  const capture = new Capture();
  const source = Float32Array.from({ length: 2_176 }, (_, index) => index / 2_176);
  for (let offset = 0; offset < source.length; offset += 128) {
    expect(capture.process([[source.subarray(offset, offset + 128)]])).toBe(true);
  }
  capture.port.onmessage?.({ data: "flush" });
  expect(messages.at(-1)).toBe("flushed");
  expect(messages.slice(0, -1).map((item) => item.length)).toEqual([960, 960, 256]);
  expect(messages.slice(0, -1).flatMap((item) => Array.from(item as Float32Array))).toEqual(
    Array.from(source),
  );
  expect(capture.process([[source]])).toBe(false);
});
