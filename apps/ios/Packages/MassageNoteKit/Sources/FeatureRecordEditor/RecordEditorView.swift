import MNCore
import MNDesignSystem
import MNSession
import MNSharedUI
import MNStrings
import SwiftUI

/// The record editor (tech spec 9.6, design doc 5.3, `shots/record.png`), presented full screen by the caller:
///
///     .fullScreenCover(item: $route) { route in
///         RecordEditorView(route: route) { outcome in … }
///             .environment(storeContext).environment(toasts)
///     }
///
/// Reads `StoreContext` and `ToastCenter` from the environment and brings its own `NavigationStack` (title,
/// 关闭, and pushed 礼物卡付款 / 接手分成 pages). On a successful save it shows `记工已保存` / `记工修改已保存` itself
/// before calling `onFinish(.saved)`; after `.deleted` the caller shows the undo toast.
public struct RecordEditorView: View {
    private let route: RecordRoute
    private let onFinish: @MainActor (RecordEditorOutcome?) -> Void

    @Environment(StoreContext.self) private var context
    @Environment(ToastCenter.self) private var toasts

    public init(route: RecordRoute, onFinish: @escaping @MainActor (RecordEditorOutcome?) -> Void) {
        self.route = route
        self.onFinish = onFinish
    }

    public var body: some View {
        // `RecordEditorScreen` keeps the first model in `@State`; later evaluations of this body build none that
        // is used, so the store is read once, when the editor opens.
        RecordEditorScreen(model: RecordEditorModel(
            route: route,
            store: RecordEditorStore(context),
            toasts: toasts,
            finish: onFinish,
        ))
        .environment(\.timeZone, context.timeZone)
    }
}

/// The editor's stack: the form once the record is known, a skeleton while a `.recordID` route reads it.
struct RecordEditorScreen: View {
    @State private var model: RecordEditorModel

    init(model: RecordEditorModel) {
        _model = State(initialValue: model)
    }

    var body: some View {
        NavigationStack {
            LoadableView(model.form, retry: { await model.load() }) { form in
                RecordFormView(model: form)
            }
            .padding(model.form.value == nil ? MNSpace.page : 0)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .background(MNColor.ground)
            .toolbar {
                if model.form.value == nil {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(tr("关闭")) { model.close() }
                    }
                }
            }
        }
        .offlineNotice()
        .task { await model.load() }
    }
}
