import MNDesignSystem
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI
import UIKit

/// The assistant page (design doc section 6): the store line and title with `新对话` and `历史对话`, the
/// conversation, and the composer pinned at the bottom.
struct AssistantView: View {
    @State private var model: AssistantModel
    @State private var showsHistory = false
    @FocusState private var composerFocused: Bool
    @Environment(\.openURL) private var openURL
    @Environment(\.isOffline) private var isOffline

    init(model: AssistantModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        VStack(spacing: 0) {
            header
                .padding(.horizontal, MNSpace.page)
                .padding(.bottom, MNSpace.item)
            Hairline(color: MNColor.border)
            ConversationView(model: model) { prompt in
                model.useExample(prompt)
                composerFocused = true
            }
        }
        .background(MNColor.ground)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ComposerView(model: model, isFocused: $composerFocused)
        }
        .toolbar(.hidden, for: .navigationBar)
        .task { await model.start() }
        .onDisappear { model.stopVoiceOnLeave() }
        .onChange(of: isOffline) { _, isOffline in
            if isOffline { model.cancelVoice() }
        }
        .sheet(isPresented: $showsHistory) {
            ConversationHistorySheet(model: model)
                .offlineNotice()
        }
        .sheet(isPresented: $model.isConsentPresented, onDismiss: { Task { await model.consentSheetClosed() } }) {
            AssistantConsentSheet(site: model.siteURL) { model.giveConsent() }
        }
        .alert(tr("没有获得麦克风权限"), isPresented: settingsHint) {
            Button(tr("去设置")) {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
            Button(tr("取消"), role: .cancel) {}
        } message: {
            Text(tr("请在系统设置中允许 Massage Note 使用麦克风，然后再试。"))
        }
    }

    private var settingsHint: Binding<Bool> {
        Binding(get: { model.voice.showsSettingsHint }, set: { model.voice.showsSettingsHint = $0 })
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 0) {
            PageContext { Text(model.context.storeName) }
            PageHeader(tr("AI 助手")) {
                HStack(spacing: MNSpace.tight) {
                    Button(tr("新对话")) { Task { await model.startNewConversation() } }
                        .buttonStyle(.mnText)
                        .requiresNetwork()
                    Button(tr("历史对话")) { showsHistory = true }
                        .buttonStyle(.mnText)
                }
                .disabled(!model.canSwitchConversation)
            }
        }
    }
}

// The sample data is `#if DEBUG`, so the previews are too (a Release build compiles `#Preview` bodies).
#if DEBUG
    #Preview("AssistantView") {
        AssistantPreviewData.page(turns: AssistantPreviewData.turns)
    }

    #Preview("AssistantView · empty") {
        AssistantPreviewData.page(turns: [])
    }

    #Preview("AssistantView · large text") {
        AssistantPreviewData.page(turns: AssistantPreviewData.turns)
            .dynamicTypeSize(.accessibility2)
    }
#endif
