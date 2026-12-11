class VoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frameLength = Math.round(sampleRate * 0.02);
    this.frame = new Float32Array(this.frameLength);
    this.used = 0;
    this.framesSent = 0;
    this.stopped = false;
    this.port.onmessage = ({ data }) => {
      if (data === "flush") this.flush();
    };
  }

  send(frame) {
    this.port.postMessage(frame, [frame.buffer]);
  }

  flush() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.used > 0) this.send(this.frame.slice(0, this.used));
    this.port.postMessage("flushed");
  }

  process(inputs) {
    if (this.stopped) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    let offset = 0;
    while (offset < channel.length) {
      const length = Math.min(this.frameLength - this.used, channel.length - offset);
      this.frame.set(channel.subarray(offset, offset + length), this.used);
      this.used += length;
      offset += length;
      if (this.used === this.frameLength) {
        this.send(this.frame);
        this.frame = new Float32Array(this.frameLength);
        this.used = 0;
        if (++this.framesSent >= 3_000) {
          this.flush();
          return false;
        }
      }
    }
    return true;
  }
}

registerProcessor("store-voice-capture", VoiceCaptureProcessor);
