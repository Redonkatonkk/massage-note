import Dependencies
import Foundation

/// The microphone and the AAC encoder behind the assistant's voice button, as a dependency so `VoiceInputModel` is
/// tested without audio hardware. Live: `LiveVoiceRecorder` (AVAudioRecorder) and `M4AEncoder` (AVAudioFile).
nonisolated struct VoiceCapture: Sendable {
    /// Whether the app may record.
    var permission: @MainActor @Sendable () -> MicrophonePermission
    /// Shows the system prompt (first use only); true when recording is allowed.
    var requestPermission: @MainActor @Sendable () async -> Bool
    /// Starts recording 16 kHz mono 16-bit PCM into a temporary file.
    var start: @MainActor @Sendable () throws -> Void
    /// The running recording's length and loudness.
    var meter: @MainActor @Sendable () -> VoiceMeter
    /// Stops, reads the samples and deletes the temporary file.
    var finish: @MainActor @Sendable () throws -> RecordedPCM
    /// Stops and deletes the temporary file without reading it.
    var cancel: @MainActor @Sendable () -> Void
    /// AAC in an `.m4a` container of `sampleCount` samples of `pcm`, padded with silence (no file is kept).
    var encodeM4A: @Sendable (_ pcm: Data, _ sampleCount: Int) async throws -> Data
}

/// The microphone permission (`AVAudioApplication.recordPermission`).
nonisolated enum MicrophonePermission: Equatable, Sendable {
    case undetermined
    case denied
    case granted
}

/// A snapshot of the running recording.
nonisolated struct VoiceMeter: Equatable, Sendable {
    /// Seconds recorded so far.
    var elapsed: TimeInterval
    /// Loudness from 0 (silence) to 1.
    var level: Double
    /// False once the system stopped the recorder (an interruption such as a call).
    var isRecording: Bool
}

/// A finished recording: 16 kHz mono 16-bit little-endian samples.
nonisolated struct RecordedPCM: Equatable, Sendable {
    var pcm: Data
    var sampleCount: Int { pcm.count / VoiceAudio.bytesPerSample }
}

/// The recorder could not start or its file could not be read.
nonisolated enum VoiceCaptureError: Error, Equatable {
    case couldNotStart
    case unreadable
}

nonisolated extension VoiceCapture: DependencyKey {
    static let liveValue = VoiceCapture(
        permission: { LiveVoiceRecorder.shared.permission },
        requestPermission: { await LiveVoiceRecorder.shared.requestPermission() },
        start: { try LiveVoiceRecorder.shared.start() },
        meter: { LiveVoiceRecorder.shared.meter() },
        finish: { try LiveVoiceRecorder.shared.finish() },
        cancel: { LiveVoiceRecorder.shared.cancel() },
        encodeM4A: { pcm, sampleCount in try await M4AEncoder.encode(pcm: pcm, sampleCount: sampleCount) },
    )

    static let testValue = VoiceCapture(
        permission: unimplemented("VoiceCapture.permission", placeholder: .granted),
        requestPermission: unimplemented("VoiceCapture.requestPermission", placeholder: false),
        start: unimplemented("VoiceCapture.start"),
        meter: unimplemented("VoiceCapture.meter", placeholder: VoiceMeter(elapsed: 0, level: 0, isRecording: false)),
        finish: unimplemented("VoiceCapture.finish", placeholder: RecordedPCM(pcm: Data())),
        cancel: unimplemented("VoiceCapture.cancel"),
        encodeM4A: unimplemented("VoiceCapture.encodeM4A", placeholder: Data()),
    )

    static let previewValue = VoiceCapture(
        permission: { .granted },
        requestPermission: { true },
        start: {},
        meter: { VoiceMeter(elapsed: 3, level: 0.4, isRecording: true) },
        finish: { RecordedPCM(pcm: Data()) },
        cancel: {},
        encodeM4A: { _, _ in Data() },
    )
}

nonisolated extension DependencyValues {
    /// The assistant's microphone and encoder.
    var voiceCapture: VoiceCapture {
        get { self[VoiceCapture.self] }
        set { self[VoiceCapture.self] = newValue }
    }
}
