import AVFoundation
import Foundation

/// The live microphone (tech spec 9.12): `AVAudioRecorder` writing 16 kHz mono 16-bit linear PCM to a temporary
/// `.caf` file, which is read back as raw samples and deleted. The recorder's own file is never uploaded: its header
/// is not the 44-byte WAV header the server checks (`VoiceAudio.wav` builds that one).
final class LiveVoiceRecorder {
    static let shared = LiveVoiceRecorder()

    private var recorder: AVAudioRecorder?
    private var fileURL: URL?

    private static let settings: [String: Any] = [
        AVFormatIDKey: kAudioFormatLinearPCM,
        AVSampleRateKey: Double(VoiceAudio.sampleRate),
        AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 16,
        AVLinearPCMIsFloatKey: false,
        AVLinearPCMIsBigEndianKey: false,
        AVLinearPCMIsNonInterleaved: false,
    ]

    var permission: MicrophonePermission {
        switch AVAudioApplication.shared.recordPermission {
        case .granted: .granted
        case .denied: .denied
        case .undetermined: .undetermined
        @unknown default: .undetermined
        }
    }

    func requestPermission() async -> Bool {
        await AVAudioApplication.requestRecordPermission()
    }

    func start() throws {
        cancel()
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.record, mode: .default)
            try session.setActive(true)
            let url = FileManager.default.temporaryDirectory.appending(path: "assistant-voice-\(UUID().uuidString).caf")
            fileURL = url
            let recorder = try AVAudioRecorder(url: url, settings: Self.settings)
            recorder.isMeteringEnabled = true
            self.recorder = recorder
            guard recorder.prepareToRecord(), recorder.record() else { throw VoiceCaptureError.couldNotStart }
        } catch {
            cancel()
            throw error
        }
    }

    func meter() -> VoiceMeter {
        guard let recorder else { return VoiceMeter(elapsed: 0, level: 0, isRecording: false) }
        recorder.updateMeters()
        // averagePower is in dBFS (−160…0); speech sits roughly between −50 and 0.
        let decibels = Double(recorder.averagePower(forChannel: 0))
        return VoiceMeter(
            elapsed: recorder.currentTime,
            level: min(max((decibels + 50) / 50, 0), 1),
            isRecording: recorder.isRecording,
        )
    }

    func finish() throws -> RecordedPCM {
        recorder?.stop()
        recorder = nil
        defer { releaseSessionAndFile() }
        guard let fileURL else { throw VoiceCaptureError.unreadable }
        return try Self.readPCM(fileURL)
    }

    func cancel() {
        recorder?.stop()
        recorder = nil
        releaseSessionAndFile()
    }

    private func releaseSessionAndFile() {
        if let fileURL { try? FileManager.default.removeItem(at: fileURL) }
        fileURL = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// The file's samples as 16-bit little-endian PCM.
    private static func readPCM(_ url: URL) throws -> RecordedPCM {
        let file = try AVAudioFile(forReading: url, commonFormat: .pcmFormatInt16, interleaved: true)
        let frames = AVAudioFrameCount(min(file.length, AVAudioFramePosition(VoiceAudio.maximumSamples)))
        guard frames > 0 else { return RecordedPCM(pcm: Data()) }
        guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: frames) else {
            throw VoiceCaptureError.unreadable
        }
        try file.read(into: buffer, frameCount: frames)
        guard let samples = buffer.int16ChannelData?[0] else { throw VoiceCaptureError.unreadable }
        // Every iOS device is little-endian, so the samples' memory is already the upload's byte order.
        return RecordedPCM(pcm: Data(bytes: samples, count: Int(buffer.frameLength) * VoiceAudio.bytesPerSample))
    }
}
