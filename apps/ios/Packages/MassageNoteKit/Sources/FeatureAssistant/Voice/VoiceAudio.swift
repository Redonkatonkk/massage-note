import Foundation

/// The recording rules of tech spec 9.12 and the server's audio checks (`checkedRecordingSeconds`,
/// `voiceSegmentDuration` in `apps/api/src/ai/speech-audio-values.ts`), on whole samples so no rounding decides a route.
///
/// The recorder captures 16 kHz mono 16-bit little-endian PCM. A recording of at most 6 s goes up as a WAV with a
/// standard 44-byte header (`transcribeSegment`); a longer one as AAC in `.m4a` (`transcribe`), padded with silence to
/// 6.5 s when it is shorter, so the encoded length never reads as under 6 s. Under 0.12 s is dropped (the server would
/// answer `STT_EMPTY`); past 60 s is cut (the recorder stops at 60 s anyway).
nonisolated enum VoiceAudio {
    /// Samples per second.
    static let sampleRate = 16000
    /// Bytes per mono 16-bit sample.
    static let bytesPerSample = 2
    /// `RIFF` + `fmt ` + `data` header length the server requires.
    static let wavHeaderBytes = 44
    /// 0.12 s: shorter recordings are dropped.
    static let minimumSamples = 1920
    /// 6 s: the longest WAV segment (`voiceSegmentMaxBytes` = 44 + 6 × 32 000).
    static let segmentMaximumSamples = 96000
    /// 6.5 s: what a 6–6.5 s recording is padded to before AAC encoding.
    static let paddedSamples = 104_000
    /// 60 s: the recording limit.
    static let maximumSamples = 960_000

    /// Seconds in `sampleCount` samples.
    static func seconds(_ sampleCount: Int) -> Double {
        Double(sampleCount) / Double(sampleRate)
    }

    /// Where a recording of `sampleCount` samples goes.
    static func route(sampleCount: Int) -> VoiceRoute {
        if sampleCount < minimumSamples { return .discard }
        if sampleCount <= segmentMaximumSamples { return .segment }
        return .recording(sampleCount: min(max(sampleCount, paddedSamples), maximumSamples))
    }

    /// The 44-byte header of a 16 kHz mono 16-bit PCM WAV whose sample data is `dataBytes` long.
    static func wavHeader(dataBytes: Int) -> Data {
        var header = Data(capacity: wavHeaderBytes)
        header.append(contentsOf: Array("RIFF".utf8))
        header.appendLittleEndian(UInt32(36 + dataBytes))
        header.append(contentsOf: Array("WAVEfmt ".utf8))
        header.appendLittleEndian(UInt32(16)) // fmt chunk size
        header.appendLittleEndian(UInt16(1)) // linear PCM
        header.appendLittleEndian(UInt16(1)) // mono
        header.appendLittleEndian(UInt32(sampleRate))
        header.appendLittleEndian(UInt32(sampleRate * bytesPerSample)) // bytes per second
        header.appendLittleEndian(UInt16(bytesPerSample)) // block align
        header.appendLittleEndian(UInt16(bytesPerSample * 8)) // bits per sample
        header.append(contentsOf: Array("data".utf8))
        header.appendLittleEndian(UInt32(dataBytes))
        return header
    }

    /// A WAV file of `pcm` (16 kHz mono 16-bit little-endian samples). An odd trailing byte is dropped.
    static func wav(pcm: Data) -> Data {
        let samples = pcm.prefix(pcm.count - pcm.count % bytesPerSample)
        return wavHeader(dataBytes: samples.count) + samples
    }
}

/// What happens to a finished recording.
nonisolated enum VoiceRoute: Equatable, Sendable {
    /// Under 0.12 s: nothing is uploaded.
    case discard
    /// 0.12–6 s: a WAV to `transcribeSegment`.
    case segment
    /// Over 6 s: AAC of `sampleCount` samples (padding with silence or cutting at 60 s) to `transcribe`.
    case recording(sampleCount: Int)
}

private extension Data {
    nonisolated mutating func appendLittleEndian(_ value: some FixedWidthInteger) {
        Swift.withUnsafeBytes(of: value.littleEndian) { append(contentsOf: $0) }
    }
}
