import ImageIO
import MNDesignSystem
import MNModels
import MNSharedUI
import MNStrings
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The bottom bar: microphone, the draft (up to five lines, then it scrolls) and the send button, the screen's one
/// ink button. While recording it shows the length and a level meter; the character count appears once the draft
/// has text, as on the web.
struct ComposerView: View {
    @Bindable var model: AssistantModel
    var isFocused: FocusState<Bool>.Binding
    @State private var photo: PhotosPickerItem?
    @State private var photoError = false

    var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.item) {
            if model.voice.isActive {
                VoiceStatusRow(voice: model.voice)
            } else if model.offersSendRetry {
                AdaptiveStack(spacing: MNSpace.item) {
                    Text(tr("网络不稳定，结果未确认"))
                        .font(MNFont.label)
                        .foregroundStyle(MNColor.pendingText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    TextButton(tr("重试")) { Task { await model.send() } }
                        .disabled(!model.canSend)
                        .requiresNetwork()
                }
            }
            if model.isLoadingImage {
                WorkingRow(text: tr("正在读取图片…"))
            } else if model.image != nil {
                HStack {
                    Label(tr("附有图片"), systemImage: "photo")
                        .font(MNFont.label)
                    Spacer()
                    Button(tr("移除图片")) { model.image = nil }
                        .buttonStyle(.mnText)
                        .disabled(model.isLocked)
                }
            }
            if photoError {
                Text(tr("图片读取失败，请重新选择一张清晰的照片。"))
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.negative)
            }
            HStack(alignment: .bottom, spacing: MNSpace.item) {
                PhotosPicker(selection: $photo, matching: .images) {
                    Image(systemName: "photo")
                        .accessibilityLabel(Text(tr("添加图片")))
                }
                .buttonStyle(.mnSecondary)
                .disabled(model.isLocked || model.isLoadingImage || model.voice.isActive)
                VoiceButton(model: model)
                TextField(tr("给 AI 助手的消息"), text: $model.draft, axis: .vertical)
                    .font(MNFont.input)
                    .lineLimit(1 ... 5)
                    .focused(isFocused)
                    .inputChrome(isFocused: isFocused.wrappedValue)
                Button { Task { await model.send() } } label: {
                    Image(systemName: "arrow.up")
                        .accessibilityLabel(Text(tr("发送")))
                }
                .buttonStyle(.mnPrimary(fullWidth: false))
                .disabled(!model.canSend)
                .requiresNetwork()
            }
            if !model.draft.isEmpty {
                Text(verbatim: "\(AssistantDraft.length(model.draft).formatted())/\(AssistantDraft.maxLength.formatted())")
                    .font(MNFont.chip)
                    .foregroundStyle(MNColor.muted)
                    .money()
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, MNSpace.page)
        .padding(.vertical, MNSpace.inset)
        .background(MNColor.surface)
        .overlay(alignment: .top) { Hairline(color: MNColor.border) }
        .task(id: photo) {
            guard let selected = photo else { return }
            model.isLoadingImage = true
            photoError = false
            defer {
                model.isLoadingImage = false
                photo = nil
            }
            do {
                guard let data = try await selected.loadTransferable(type: Data.self) else {
                    photoError = true
                    return
                }
                let image = await Task.detached { Self.encodePhoto(data) }.value
                guard !Task.isCancelled else { return }
                if let image {
                    model.image = image
                } else {
                    photoError = true
                }
            } catch {
                if !Task.isCancelled { photoError = true }
            }
        }
    }

    private nonisolated static func encodePhoto(_ data: Data) -> StoreAiImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true,
                  kCGImageSourceCreateThumbnailWithTransform: true,
                  kCGImageSourceThumbnailMaxPixelSize: 4_096,
              ] as CFDictionary) else { return nil }
        for quality in [0.92, 0.8, 0.65] {
            let jpeg = NSMutableData()
            guard let destination = CGImageDestinationCreateWithData(jpeg, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
            CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
            if CGImageDestinationFinalize(destination), jpeg.length <= StoreAiImage.maxBytes {
                return StoreAiImage(jpeg: jpeg as Data)
            }
        }
        return nil
    }
}

/// The microphone button: start, stop, or cancel while the permission prompt is up; busy while transcribing.
private struct VoiceButton: View {
    let model: AssistantModel

    var body: some View {
        Button { model.toggleVoice() } label: {
            Group {
                switch model.voice.status {
                case .idle: Image(systemName: "mic")
                case .starting: Image(systemName: "xmark")
                case .recording: Image(systemName: "stop.fill").foregroundStyle(MNColor.negative)
                case .transcribing: ProgressView().controlSize(.small)
                }
            }
            .accessibilityLabel(Text(label))
        }
        .buttonStyle(.mnSecondary)
        .disabled(model.voice.status == .transcribing || (model.isLocked && !model.voice.isActive))
        .requiresNetwork()
    }

    private var label: String {
        switch model.voice.status {
        case .idle: tr("语音输入")
        case .starting: tr("取消录音")
        case .recording: tr("停止录音")
        case .transcribing: tr("正在转写…")
        }
    }
}

/// `正在录音 0:12 / 1:00` with level bars, or `正在转写…`.
private struct VoiceStatusRow: View {
    let voice: VoiceInputModel

    var body: some View {
        HStack(spacing: MNSpace.item) {
            switch voice.status {
            case .recording:
                Text(tr("正在录音"))
                    .font(MNFont.label.weight(.medium))
                    .foregroundStyle(MNColor.negative)
                Text(verbatim: "\(clock(voice.elapsed)) / \(clock(voice.limit))")
                    .font(MNFont.label)
                    .foregroundStyle(MNColor.muted)
                    .money()
                LevelBars(levels: voice.levels)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityHidden(true)
            case .transcribing:
                WorkingRow(text: tr("正在转写…"))
            case .starting, .idle:
                WorkingRow(text: tr("正在打开麦克风…"))
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func clock(_ seconds: TimeInterval) -> String {
        Duration.seconds(seconds.rounded(.down)).formatted(.time(pattern: .minuteSecond))
    }
}

/// The latest loudness readings as bars, newest on the right.
private struct LevelBars: View {
    let levels: [Double]
    @ScaledMetric(relativeTo: .footnote) private var height = MNSpace.panel * 2

    var body: some View {
        HStack(alignment: .center, spacing: MNSpace.tight / 2) {
            ForEach(Array(levels.enumerated()), id: \.offset) { _, level in
                Capsule()
                    .fill(MNColor.muted)
                    .frame(width: MNSpace.tight / 2 + 1, height: max(MNSpace.tight / 2, height * level))
            }
        }
        .frame(height: height)
    }
}
