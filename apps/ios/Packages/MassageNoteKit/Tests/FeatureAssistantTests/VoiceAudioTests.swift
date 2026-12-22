@testable import FeatureAssistant
import Foundation
import Testing

/// `VoiceAudio` (tech spec 9.12 语音): the 44-byte WAV header, the duration routes and the padding. Each WAV is
/// checked with a port of the server's `voiceSegmentDuration` (`apps/api/src/ai/speech-audio-values.ts`).
struct VoiceAudioTests {
    @Test func `the WAV header is the standard 44 bytes for 16 kHz mono 16-bit PCM`() {
        let header = VoiceAudio.wavHeader(dataBytes: 64000)

        #expect(header.count == 44)
        #expect(Array(header) == [
            0x52, 0x49, 0x46, 0x46, // "RIFF"
            0x24, 0xFA, 0x00, 0x00, // 36 + 64000
            0x57, 0x41, 0x56, 0x45, // "WAVE"
            0x66, 0x6D, 0x74, 0x20, // "fmt "
            0x10, 0x00, 0x00, 0x00, // fmt chunk: 16 bytes
            0x01, 0x00, // linear PCM
            0x01, 0x00, // mono
            0x80, 0x3E, 0x00, 0x00, // 16000 Hz
            0x00, 0x7D, 0x00, 0x00, // 32000 bytes per second
            0x02, 0x00, // block align
            0x10, 0x00, // 16 bits
            0x64, 0x61, 0x74, 0x61, // "data"
            0x00, 0xFA, 0x00, 0x00, // 64000
        ])
    }

    @Test(arguments: [1920, 32000, 96000])
    func `the server reads the WAV's length from it`(samples: Int) {
        let pcm = Data(repeating: 0x01, count: samples * 2)
        let wav = VoiceAudio.wav(pcm: pcm)

        #expect(wav.count == 44 + pcm.count)
        #expect(wav.suffix(pcm.count) == pcm)
        #expect(Self.serverSegmentDuration(wav) == Double(samples) / 16000)
    }

    @Test func `a 6 second WAV is exactly the server's segment limit`() {
        let wav = VoiceAudio.wav(pcm: Data(count: VoiceAudio.segmentMaximumSamples * 2))
        #expect(wav.count == 44 + 6 * 32000)
    }

    @Test func `an odd trailing byte is dropped`() {
        let wav = VoiceAudio.wav(pcm: Data([1, 2, 3]))
        #expect(wav.count == 46)
        #expect(Self.serverSegmentDuration(wav) == 1.0 / 16000)
    }

    @Test(arguments: [
        (0, VoiceRoute.discard),
        (1919, .discard), // under 0.12 s
        (1920, .segment), // 0.12 s
        (32000, .segment),
        (96000, .segment), // 6 s
        (96001, .recording(sampleCount: 104_000)), // just over 6 s: padded to 6.5 s
        (100_000, .recording(sampleCount: 104_000)),
        (104_000, .recording(sampleCount: 104_000)),
        (104_001, .recording(sampleCount: 104_001)),
        (480_000, .recording(sampleCount: 480_000)),
        (960_000, .recording(sampleCount: 960_000)), // 60 s
        (1_200_000, .recording(sampleCount: 960_000)), // cut at 60 s
    ])
    func `a recording is dropped, sent as a WAV segment, or encoded padded and cut`(samples: Int, route: VoiceRoute) {
        #expect(VoiceAudio.route(sampleCount: samples) == route)
    }

    @Test func `the limits are the spec's seconds`() {
        #expect(VoiceAudio.seconds(VoiceAudio.minimumSamples) == 0.12)
        #expect(VoiceAudio.seconds(VoiceAudio.segmentMaximumSamples) == 6)
        #expect(VoiceAudio.seconds(VoiceAudio.paddedSamples) == 6.5)
        #expect(VoiceAudio.seconds(VoiceAudio.maximumSamples) == 60)
    }

    /// `voiceSegmentDuration` of `apps/api/src/ai/speech-audio-values.ts`: seconds of a 16 kHz mono 16-bit PCM
    /// WAV, nil for any other layout.
    static func serverSegmentDuration(_ wav: Data) -> Double? {
        let bytes = [UInt8](wav)
        func ascii(_ start: Int, _ end: Int) -> String {
            String(bytes: bytes[start ..< min(end, bytes.count)], encoding: .ascii) ?? ""
        }
        func uint32(_ offset: Int) -> Int {
            (0 ..< 4).reduce(0) { $0 | Int(bytes[offset + $1]) << (8 * $1) }
        }
        func uint16(_ offset: Int) -> Int {
            Int(bytes[offset]) | Int(bytes[offset + 1]) << 8
        }
        guard bytes.count >= 44, ascii(0, 4) == "RIFF", ascii(8, 16) == "WAVEfmt ", ascii(36, 40) == "data" else { return nil }
        let sampleBytes = bytes.count - 44
        guard uint32(4) == bytes.count - 8, uint32(16) == 16, uint16(20) == 1, uint16(22) == 1, uint32(24) == 16000,
              uint32(28) == 32000, uint16(32) == 2, uint16(34) == 16, uint32(40) == sampleBytes, sampleBytes % 2 == 0
        else { return nil }
        return Double(sampleBytes) / 32000
    }
}
