import Foundation
import MNStrings

// The microphone button of `AssistantModel` (tech spec 9.12). The recording itself is `VoiceInputModel`.

extension AssistantModel {
    /// The microphone button: start, stop (then transcribe), or cancel a recording that is still starting.
    func toggleVoice() {
        switch voice.status {
        case .idle:
            startVoice()
        case .starting:
            cancelVoice()
        case .recording:
            voice.stop()
        case .transcribing:
            break
        }
    }

    /// Starts a recording. The member's consent comes first, before the system asks for the microphone: they have to know
    /// where the recording goes to answer that.
    func startVoice() {
        guard voice.status == .idle, !isLocked else { return }
        guard hasConsent else { return askForConsent(before: .voice) }
        voiceTask = Task { await runVoice() }
    }

    /// Drops a recording or a transcription in progress (new or other conversation).
    func cancelVoice() {
        voice.cancel()
        voiceTask?.cancel()
        voiceTask = nil
    }

    /// The tab is left while recording: the recording ends and is transcribed into the draft as usual.
    func stopVoiceOnLeave() {
        if voice.status == .starting { cancelVoice() } else { voice.stop() }
    }

    /// One recording; its text is appended to the draft and never sent by itself.
    func runVoice() async {
        switch await voice.record() {
        case let .text(text):
            draft = AssistantDraft.appendingVoiceText(text, to: draft)
        case .nothing:
            break
        case .couldNotStart:
            toasts.show(tr("无法启动录音，请使用文字输入或手机键盘听写"), style: .error)
        case .recordingLost:
            toasts.show(tr("录音已中断，请检查输入框后重试"), style: .error)
        case let .failed(error):
            toasts.show(error)
        }
    }
}
