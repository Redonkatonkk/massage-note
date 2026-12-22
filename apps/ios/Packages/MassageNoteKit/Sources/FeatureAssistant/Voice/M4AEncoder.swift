import AVFoundation
import Foundation

/// Encodes a recording longer than 6 s as AAC in an `.m4a` file for `transcribe` (tech spec 9.12). The server reads the
/// length from the file's `mvhd` box and accepts 6 to 60.5 s and at most 8 MB; 60 s of 16 kHz mono AAC is far below.
nonisolated enum M4AEncoder {
    /// `sampleCount` samples of 16 kHz mono 16-bit little-endian `pcm` as AAC; samples past the end of `pcm` are
    /// silence. The temporary file is deleted before returning. Runs off the main actor.
    static func encode(pcm: Data, sampleCount: Int) async throws -> Data {
        let url = FileManager.default.temporaryDirectory.appending(path: "assistant-voice-\(UUID().uuidString).m4a")
        defer { try? FileManager.default.removeItem(at: url) }
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatMPEG4AAC,
            AVSampleRateKey: Double(VoiceAudio.sampleRate),
            AVNumberOfChannelsKey: 1,
        ]
        let file = try AVAudioFile(forWriting: url, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
        guard
            sampleCount > 0,
            let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(sampleCount)),
            let channel = buffer.floatChannelData?[0]
        else { throw VoiceCaptureError.unreadable }
        let recorded = min(pcm.count / VoiceAudio.bytesPerSample, sampleCount)
        pcm.withUnsafeBytes { bytes in
            for index in 0 ..< recorded {
                let sample = Int16(littleEndian: bytes.loadUnaligned(fromByteOffset: index * VoiceAudio.bytesPerSample, as: Int16.self))
                channel[index] = Float(sample) / 32768 // −1 ..< 1
            }
        }
        for index in recorded ..< sampleCount {
            channel[index] = 0
        }
        buffer.frameLength = AVAudioFrameCount(sampleCount)
        try file.write(from: buffer)
        file.close()
        return try Data(contentsOf: url)
    }
}
