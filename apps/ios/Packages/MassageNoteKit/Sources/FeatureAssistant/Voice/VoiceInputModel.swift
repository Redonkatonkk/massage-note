import Dependencies
import Foundation
import MNAPI
import MNCore
import MNModels
import Observation

/// The microphone button next to the composer (tech spec 9.12): tap to record, tap again to stop, at most 60 s;
/// the finished recording is transcribed whole and its text goes into the draft, never sent by itself.
@MainActor
@Observable
final class VoiceInputModel {
    enum Status: Equatable {
        case idle
        /// Waiting for the microphone permission prompt; a tap cancels.
        case starting
        case recording
        case transcribing
    }

    /// How a recording ended.
    enum Outcome: Equatable {
        /// Recognized text, trimmed and not empty.
        case text(String)
        /// Nothing to add: cancelled, too short, permission just denied, or silence (`STT_EMPTY`).
        case nothing
        /// The recorder did not start.
        case couldNotStart
        /// The recording could not be read or encoded.
        case recordingLost
        /// The upload or the encoding failed.
        case failed(AppError)
    }

    private(set) var status: Status = .idle
    /// Seconds recorded so far.
    private(set) var elapsed: TimeInterval = 0
    /// The latest loudness readings (0…1), oldest first, for the level bars.
    private(set) var levels: [Double] = []
    /// The user tapped the button after denying the microphone: the view offers the Settings app.
    var showsSettingsHint = false

    /// How many level bars the view draws.
    static let levelCount = 24
    /// How often the length and loudness are read while recording.
    static let meterInterval: Duration = .milliseconds(100)

    @ObservationIgnored @Dependency(\.voiceCapture) private var capture
    @ObservationIgnored @Dependency(\.assistantClient) private var assistantClient
    @ObservationIgnored @Dependency(\.continuousClock) private var clock
    @ObservationIgnored private var stopRequested = false
    @ObservationIgnored private var cancelRequested = false

    private let storeID: String

    init(storeID: String) {
        self.storeID = storeID
    }

    var isActive: Bool {
        status != .idle
    }

    /// The longest recording, in seconds.
    var limit: TimeInterval {
        VoiceAudio.seconds(VoiceAudio.maximumSamples)
    }

    /// One recording, from the tap that starts it to its text. Returns when `stop()` is called, at 60 s, when the
    /// system interrupts the recorder, or at once when the microphone is not allowed.
    func record() async -> Outcome {
        guard status == .idle else { return .nothing }
        stopRequested = false
        cancelRequested = false
        switch capture.permission() {
        case .denied:
            showsSettingsHint = true
            return .nothing
        case .undetermined:
            status = .starting
            let granted = await capture.requestPermission()
            guard granted, !cancelRequested, !Task.isCancelled else {
                status = .idle
                return .nothing
            }
        case .granted:
            break
        }
        do {
            try capture.start()
        } catch {
            status = .idle
            return .couldNotStart
        }
        await meterUntilStopped()
        if cancelRequested || Task.isCancelled {
            capture.cancel()
            reset()
            return .nothing
        }
        status = .transcribing
        defer { reset() }
        return await transcribe()
    }

    /// Ends the recording and transcribes it.
    func stop() {
        if status == .recording { stopRequested = true }
    }

    /// Ends the recording without transcribing it (a new or another conversation, or a tap while starting).
    /// A transcription already running is stopped by cancelling the task that runs `record()`.
    func cancel() {
        if status == .starting || status == .recording { cancelRequested = true }
    }

    private func meterUntilStopped() async {
        status = .recording
        elapsed = 0
        levels = []
        while !stopRequested, !cancelRequested, !Task.isCancelled {
            let meter = capture.meter()
            elapsed = min(meter.elapsed, limit)
            levels = Array((levels + [meter.level]).suffix(Self.levelCount))
            if !meter.isRecording || meter.elapsed >= limit { return }
            try? await clock.sleep(for: Self.meterInterval)
        }
    }

    private func transcribe() async -> Outcome {
        guard let recording = try? capture.finish() else { return .recordingLost }
        do {
            let response: TranscriptionResponse
            switch VoiceAudio.route(sampleCount: recording.sampleCount) {
            case .discard:
                return .nothing
            case .segment:
                response = try await assistantClient.transcribeSegment(storeID, VoiceAudio.wav(pcm: recording.pcm))
            case let .recording(sampleCount):
                guard let audio = try? await capture.encodeM4A(recording.pcm, sampleCount) else {
                    return Task.isCancelled ? .nothing : .recordingLost
                }
                response = try await assistantClient.transcribe(storeID, audio)
            }
            let text = response.text.trimmingCharacters(in: .whitespacesAndNewlines)
            return text.isEmpty ? .nothing : .text(text)
        } catch {
            let appError = AppError(error)
            if appError.isCancellation || appError.code == "STT_EMPTY" || Task.isCancelled { return .nothing }
            return .failed(appError)
        }
    }

    private func reset() {
        status = .idle
        elapsed = 0
        levels = []
    }
}
