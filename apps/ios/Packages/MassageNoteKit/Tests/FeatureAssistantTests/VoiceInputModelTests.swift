import Dependencies
@testable import FeatureAssistant
import Foundation
import MNAPI
import MNCore
import MNModels
import MNSession
import MNTestSupport
import Testing

/// `VoiceInputModel` and the voice button of `AssistantModel` (tech spec 9.12 语音) with a fake microphone: the
/// permission flow, the duration routes to `transcribeSegment` and `transcribe`, `STT_EMPTY`, and the transcript
/// going into the draft without being sent.
struct VoiceInputModelTests {
    let starts = LockIsolated(0)
    let cancels = LockIsolated(0)
    let permissionRequests = LockIsolated(0)
    let segments = LockIsolated<[Data]>([])
    let recordings = LockIsolated<[Data]>([])
    let encodings = LockIsolated<[Int]>([])

    /// A microphone that records `samples` samples and reports `meter` while recording.
    private func microphone(
        permission: MicrophonePermission = .granted,
        grant: @escaping @MainActor @Sendable () async -> Bool = { true },
        startFails: Bool = false,
        samples: Int = 32000,
        finishFails: Bool = false,
        meter: VoiceMeter = VoiceMeter(elapsed: 2, level: 0.5, isRecording: false),
    ) -> VoiceCapture {
        VoiceCapture(
            permission: { permission },
            requestPermission: { [permissionRequests] in
                permissionRequests.withValue { $0 += 1 }
                return await grant()
            },
            start: { [starts] in
                starts.withValue { $0 += 1 }
                if startFails { throw VoiceCaptureError.couldNotStart }
            },
            meter: { meter },
            finish: {
                if finishFails { throw VoiceCaptureError.unreadable }
                return RecordedPCM(pcm: Data(repeating: 0x02, count: samples * 2))
            },
            cancel: { [cancels] in cancels.withValue { $0 += 1 } },
            encodeM4A: { [encodings] _, sampleCount in
                encodings.withValue { $0.append(sampleCount) }
                return Data("m4a".utf8)
            },
        )
    }

    private func voice(
        _ capture: VoiceCapture,
        clock: any Clock<Duration> = NoWaitClock(),
        transcription: Result<TranscriptionResponse, AppError> = .success(TranscriptionResponse(text: " Cash sixty. ", durationSeconds: 2)),
    ) -> VoiceInputModel {
        withDependencies {
            install(&$0, capture: capture, clock: clock, transcription: transcription)
        } operation: {
            VoiceInputModel(storeID: "store")
        }
    }

    private func install(
        _ dependencies: inout DependencyValues,
        capture: VoiceCapture,
        clock: any Clock<Duration>,
        transcription: Result<TranscriptionResponse, AppError>,
    ) {
        dependencies.voiceCapture = capture
        dependencies.continuousClock = clock
        dependencies.assistantClient.transcribeSegment = { [segments] _, wav in
            segments.withValue { $0.append(wav) }
            return try transcription.get()
        }
        dependencies.assistantClient.transcribe = { [recordings] _, m4a in
            recordings.withValue { $0.append(m4a) }
            return try transcription.get()
        }
    }

    // MARK: Routes

    @Test func `a recording of up to 6 seconds is uploaded as a WAV segment and its text trimmed`() async {
        let model = voice(microphone(samples: 32000))

        let outcome = await model.record()

        #expect(outcome == .text("Cash sixty."))
        #expect(segments.value.count == 1)
        #expect(segments.value.first?.count == 44 + 64000)
        #expect(segments.value.first.flatMap(VoiceAudioTests.serverSegmentDuration) == 2)
        #expect(recordings.value.isEmpty)
        #expect(model.status == .idle)
    }

    @Test func `a recording under 0.12 seconds is dropped without an upload`() async {
        let model = voice(microphone(samples: 1919))

        #expect(await model.record() == .nothing)
        #expect(segments.value.isEmpty)
        #expect(recordings.value.isEmpty)
    }

    @Test(arguments: [(99200, 104_000), (200_000, 200_000), (1_000_000, 960_000)])
    func `a longer recording is encoded as AAC, padded to 6.5 seconds or cut at 60, and transcribed whole`(
        samples: Int,
        encoded: Int,
    ) async {
        let model = voice(microphone(samples: samples))

        #expect(await model.record() == .text("Cash sixty."))
        #expect(encodings.value == [encoded])
        #expect(recordings.value == [Data("m4a".utf8)])
        #expect(segments.value.isEmpty)
    }

    @Test func `STT_EMPTY is empty text, not an error`() async {
        let model = voice(microphone(), transcription: .failure(AppError(kind: .validation, code: "STT_EMPTY")))
        #expect(await model.record() == .nothing)
    }

    @Test func `silence recognized as blank text adds nothing`() async {
        let model = voice(microphone(), transcription: .success(TranscriptionResponse(text: "  ", durationSeconds: 1)))
        #expect(await model.record() == .nothing)
    }

    @Test func `another upload failure is reported`() async {
        let error = AppError(kind: .rateLimited, code: "RATE_LIMITED", message: "请求太频繁")
        let model = voice(microphone(), transcription: .failure(error))
        #expect(await model.record() == .failed(error))
    }

    @Test func `a recorder that does not start or cannot be read is reported`() async {
        #expect(await voice(microphone(startFails: true)).record() == .couldNotStart)
        #expect(await voice(microphone(finishFails: true)).record() == .recordingLost)
    }

    // MARK: Permission

    @Test func `a denied microphone shows the settings hint and records nothing`() async {
        let model = voice(microphone(permission: .denied))

        #expect(await model.record() == .nothing)
        #expect(model.showsSettingsHint)
        #expect(permissionRequests.value == 0)
        #expect(starts.value == 0)
    }

    @Test func `the first tap asks for the microphone; a refusal records nothing and shows no hint`() async {
        let model = voice(microphone(permission: .undetermined, grant: { false }))

        #expect(await model.record() == .nothing)
        #expect(permissionRequests.value == 1)
        #expect(starts.value == 0)
        #expect(!model.showsSettingsHint)
    }

    /// Ported from store-ai-voice.test.tsx: releases a late microphone grant after the user cancels startup.
    @Test func `cancelling while the permission prompt is up records nothing, even when it is granted later`() async {
        let (answers, answer) = AsyncStream<Bool>.makeStream()
        let model = voice(microphone(permission: .undetermined, grant: {
            for await granted in answers {
                return granted
            }
            return false
        }))

        let recording = Task { await model.record() }
        while model.status != .starting {
            await Task.yield()
        }
        model.cancel()
        answer.yield(true)

        #expect(await recording.value == .nothing)
        #expect(starts.value == 0)
        #expect(segments.value.isEmpty)
        #expect(model.status == .idle)
    }

    // MARK: Recording

    @Test func `stop ends the recording, which is then transcribed`() async {
        let model = voice(
            microphone(meter: VoiceMeter(elapsed: 3, level: 0.4, isRecording: true)),
            clock: NoWaitClock(),
        )

        let recording = Task { await model.record() }
        while model.elapsed != 3 {
            await Task.yield()
        }
        #expect(model.status == .recording)
        #expect(model.levels.first == 0.4)
        model.stop()

        #expect(await recording.value == .text("Cash sixty."))
        #expect(segments.value.count == 1)
    }

    @Test func `the recording stops by itself at 60 seconds`() async {
        let model = voice(microphone(samples: 960_000, meter: VoiceMeter(elapsed: 60, level: 0, isRecording: true)))

        #expect(await model.record() == .text("Cash sixty."))
        #expect(encodings.value == [960_000])
        #expect(model.limit == 60)
    }

    // MARK: Consent

    /// A person who does not know where the recording goes cannot answer the system's microphone prompt.
    @Test func `the first tap asks for the consent before the system's prompt, and agreeing starts the recording`() async {
        let model = await unconsentedModel()

        model.toggleVoice()
        #expect(model.isConsentPresented)
        #expect(model.voiceTask == nil)
        #expect(permissionRequests.value == 0)
        #expect(starts.value == 0)

        model.giveConsent()
        await model.consentSheetClosed()
        await model.voiceTask?.value
        #expect(permissionRequests.value == 1)
        #expect(starts.value == 1)
        #expect(segments.value.count == 1)
        #expect(model.draft == "Details: Cash sixty.")
    }

    @Test func `not now records nothing and does not ask for the microphone`() async {
        let model = await unconsentedModel()

        model.toggleVoice()
        model.isConsentPresented = false
        await model.consentSheetClosed()

        #expect(model.voiceTask == nil)
        #expect(permissionRequests.value == 0)
        #expect(starts.value == 0)
        #expect(model.draft == "Details:")
    }

    /// The assistant page of a member who has neither agreed nor been asked for the microphone.
    private func unconsentedModel() async -> AssistantModel {
        let server = FakeAssistantServer()
        server.opening(turns: [])
        let model = AssistantTest.model {
            server.install(into: &$0)
            install(
                &$0,
                capture: microphone(permission: .undetermined),
                clock: NoWaitClock(),
                transcription: .success(TranscriptionResponse(text: "Cash sixty.", durationSeconds: 2)),
            )
            $0.assistantConsent = .inMemory()
        }
        await model.load()
        model.draft = "Details:"
        return model
    }

    // MARK: Into the draft

    @Test func `a transcript is appended to the draft and never sent`() async {
        let server = FakeAssistantServer()
        server.opening(turns: [])
        let model = AssistantTest.model {
            server.install(into: &$0)
            install(
                &$0,
                capture: microphone(),
                clock: NoWaitClock(),
                transcription: .success(TranscriptionResponse(text: "Cash sixty.", durationSeconds: 2)),
            )
        }
        await model.load()
        model.draft = "Details:"

        model.toggleVoice()
        await model.voiceTask?.value

        #expect(model.draft == "Details: Cash sixty.")
        #expect(server.sends.value.isEmpty)
        #expect(model.canSend)
    }

    /// Ported from store-ai-voice.test.tsx: discards outstanding uploads on a store change.
    @Test func `a recording in progress is dropped when a new conversation starts`() async {
        let server = FakeAssistantServer()
        server.opening(turns: [])
        server.open(.success(AssistantConversationRef(id: AssistantTest.otherConversationID)))
        let model = AssistantTest.model {
            server.install(into: &$0)
            install(
                &$0,
                capture: microphone(meter: VoiceMeter(elapsed: 1, level: 0.2, isRecording: true)),
                clock: NoWaitClock(),
                transcription: .success(TranscriptionResponse(text: "旧对话的转写", durationSeconds: 1)),
            )
        }
        await model.load()

        model.toggleVoice()
        while model.voice.status != .recording {
            await Task.yield()
        }
        #expect(!model.canSend)
        let recording = model.voiceTask
        await model.startNewConversation()
        await recording?.value

        #expect(cancels.value == 1)
        #expect(segments.value.isEmpty)
        #expect(model.draft.isEmpty)
        #expect(model.voice.status == .idle)
    }
}
