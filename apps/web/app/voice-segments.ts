const leadFrames = 9;
const tailFrames = 6;
const pauseFrames = 13;
const quietVoiceFrames = 7;
const firstTargetFrames = 90;
const targetFrames = 145;
const longestSegmentFrames = 225;
const boundarySearchFrames = 48;
const minimumVoiceFrames = 5;
const wavRate = 16_000;

function energyOf(frame: Float32Array) {
  let energy = 0;
  for (const sample of frame) energy += sample * sample;
  return energy / frame.length;
}

export class VoiceSegments {
  private lead: Float32Array[] = [];
  private frames: Float32Array[] = [];
  private noiseFloor = 0.002;
  private peakLevel = 0;
  private voiced = 0;
  private quiet = 0;
  private valley = 0;
  private sentSegment = false;

  constructor(
    private readonly sampleRate: number,
    private readonly onSegment: (wav: Blob, continues: boolean) => void,
  ) {}

  push(frame: Float32Array) {
    const level = Math.sqrt(energyOf(frame));
    // Start above the background, then use a lower threshold for quiet syllables.
    const speaking = this.voiced && this.quiet < quietVoiceFrames;
    const speech =
      level > Math.max(speaking ? 0.0035 : 0.006, this.noiseFloor * (speaking ? 1.9 : 3));
    if (!speech) this.noiseFloor += (level - this.noiseFloor) * 0.04;
    this.peakLevel = Math.max(level, this.peakLevel * 0.97);

    if (!this.frames.length) {
      if (!speech) {
        this.lead.push(frame);
        if (this.lead.length > leadFrames) this.lead.shift();
        return;
      }
      this.frames = this.lead;
      this.lead = [];
    }

    this.frames.push(frame);
    this.quiet = speech ? 0 : this.quiet + 1;
    const lowLevel = level <= Math.max(this.noiseFloor * 3, this.peakLevel * 0.11);
    this.valley = lowLevel ? this.valley + 1 : 0;
    if (speech) this.voiced++;
    const minimumFrames = this.sentSegment ? targetFrames : firstTargetFrames;
    if (this.quiet >= pauseFrames) this.flush();
    else if (this.frames.length >= minimumFrames && this.valley >= 2) this.flush(true);
    else if (this.frames.length >= longestSegmentFrames) this.splitContinuousSpeech();
  }

  private splitContinuousSpeech() {
    // A hard wall-clock cut can land in the middle of an amount or a name. Look back for a quieter boundary.
    const end = this.frames.length;
    const start = end - boundarySearchFrames;
    const quietness = this.frames.slice(start).map(energyOf);
    let cut = end;
    let best = (quietness.at(-1)! + quietness.at(-2)!) * 0.45;
    for (let index = 1; index < quietness.length; index++) {
      const score = quietness[index - 1]! + quietness[index]!;
      if (score < best) {
        cut = start + index;
        best = score;
      }
    }
    const remainder = this.frames.splice(cut);
    this.quiet = 0;
    this.flush(true);
    for (const frame of remainder) this.push(frame);
  }

  flush(continues = false) {
    const retained = this.frames.length - Math.max(this.quiet - tailFrames, 0);
    const spokenFrames = this.frames.slice(0, retained);
    const hasSpeech = this.voiced >= minimumVoiceFrames;
    this.lead = this.frames.slice(Math.max(retained, this.frames.length - leadFrames));
    this.frames = [];
    this.voiced = 0;
    this.quiet = 0;
    this.valley = 0;
    if (!hasSpeech) return;
    this.sentSegment = true;
    this.onSegment(encodeVoiceSegment(spokenFrames, this.sampleRate), continues);
  }
}

function encodeVoiceSegment(frames: Float32Array[], sampleRate: number) {
  const samples = new Float32Array(frames.reduce((total, frame) => total + frame.length, 0));
  let offset = 0;
  for (const frame of frames) {
    samples.set(frame, offset);
    offset += frame.length;
  }

  const step = sampleRate / wavRate;
  const length = Math.floor(samples.length / step);
  const data = new ArrayBuffer(44 + length * 2);
  const view = new DataView(data);
  view.setUint32(0, 0x52494646); // RIFF
  view.setUint32(4, data.byteLength - 8, true);
  view.setUint32(8, 0x57415645); // WAVE
  view.setUint32(12, 0x666d7420); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, wavRate, true);
  view.setUint32(28, wavRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461); // data
  view.setUint32(40, length * 2, true);

  for (let index = 0; index < length; index++) {
    const start = index * step;
    const end = Math.min((index + 1) * step, samples.length);
    let sum = 0;
    // Weight the original samples by their coverage of this 16 kHz sample.
    for (let source = Math.floor(start); source < end; source++) {
      sum += samples[source]! * (Math.min(end, source + 1) - Math.max(start, source));
    }
    const sample = Math.max(-1, Math.min(1, sum / step));
    view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32_768 : 32_767)), true);
  }
  return new Blob([data], { type: "audio/wav" });
}
