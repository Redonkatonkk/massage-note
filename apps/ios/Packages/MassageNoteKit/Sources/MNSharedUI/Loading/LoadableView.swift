import MNCore
import MNDesignSystem
import MNStrings
import SwiftUI

/// Draws the four states of a read (`Loadable`, tech spec 4.4). Every page that reads data uses it instead of
/// its own loading and error UI.
///
/// - First load: a skeleton in the content's shape, so numbers do not jump when data arrives. Pass `sample`
///   (any value of the right shape) and the content is drawn with it and redacted; labels the design system
///   marks `.unredacted()` stay readable. Without a sample, a generic gray panel stands in, or your own
///   `placeholder`.
/// - Reload: the previous content stays; a small spinner appears in the top-trailing corner only if the read
///   takes longer than half a second.
/// - Failure without data: the reason (`AppError.displayMessage`), the last successful update when given,
///   and 重试. Failure with data: the same notice above the previous content.
/// - Cancellation is never shown as an error.
///
/// `framed` draws the generic skeleton and the failure inside a `Panel`; set it to false when the
/// `LoadableView` already sits inside one. `lastUpdated` is shown in the environment's time zone: set
/// `.environment(\.timeZone, storeContext.timeZone)` once at the store's root view.
///
///     LoadableView(model.day, sample: .sample, lastUpdated: model.loadedAt, retry: { await model.load() }) { preview in
///         EarningsContent(preview: preview)
///     }
public struct LoadableView<Value: Sendable, Content: View, Placeholder: View>: View {
    private let state: Loadable<Value>
    private let sample: Value?
    private let lastUpdated: Date?
    private let framed: Bool
    private let retry: () async -> Void
    private let content: (Value) -> Content
    private let placeholder: Placeholder

    @State private var retryRequest = 0
    @State private var isRetrying = false
    @State private var showsProgress = false

    /// A first load that shows `placeholder`.
    public init(
        _ state: Loadable<Value>,
        lastUpdated: Date? = nil,
        framed: Bool = true,
        retry: @escaping () async -> Void,
        @ViewBuilder content: @escaping (Value) -> Content,
        @ViewBuilder placeholder: () -> Placeholder,
    ) {
        self.init(
            state: state,
            sample: nil,
            lastUpdated: lastUpdated,
            framed: framed,
            retry: retry,
            content: content,
            placeholder: placeholder(),
        )
    }

    private init(
        state: Loadable<Value>,
        sample: Value?,
        lastUpdated: Date?,
        framed: Bool,
        retry: @escaping () async -> Void,
        content: @escaping (Value) -> Content,
        placeholder: Placeholder,
    ) {
        self.state = state
        self.sample = sample
        self.lastUpdated = lastUpdated
        self.framed = framed
        self.retry = retry
        self.content = content
        self.placeholder = placeholder
    }

    public var body: some View {
        // A container that stays while the three states take turns. A modifier on a `Group` belongs to the view it
        // shows, so a `.task` on this view (a page's first read) could start again with every change of state.
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            if let value = state.value {
                // One branch with and without a failure: the content keeps its identity, so an open sheet or a typed
                // draft below it survives a failed read and the recovery from one.
                VStack(alignment: .leading, spacing: MNSpace.panel) {
                    if let error = visibleError {
                        failureNotice(error)
                    }
                    content(value)
                        .overlay(alignment: .topTrailing) {
                            if visibleError == nil { refreshIndicator }
                        }
                }
            } else if let error = visibleError {
                failureNotice(error)
            } else {
                skeleton
            }
        }
        .task(id: isRefreshing) {
            guard isRefreshing else {
                showsProgress = false
                return
            }
            try? await Task.sleep(for: .milliseconds(500))
            if !Task.isCancelled { showsProgress = true }
        }
        .task(forEachNew: retryRequest) {
            isRetrying = true
            await retry()
            isRetrying = false
        }
    }

    /// The failure to show; cancellation is not one.
    private var visibleError: AppError? {
        guard let error = state.error, !error.isCancellation else { return nil }
        return error
    }

    private var isRefreshing: Bool {
        state.isLoading && state.value != nil
    }

    private var skeleton: some View {
        Group {
            if let sample {
                content(sample)
                    .redacted(reason: .placeholder)
                    .allowsHitTesting(false)
            } else {
                placeholder
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(tr("正在加载…")))
    }

    @ViewBuilder private var refreshIndicator: some View {
        if showsProgress {
            ProgressView()
                .controlSize(.small)
                .padding(MNSpace.item)
                .accessibilityLabel(Text(tr("正在更新…")))
                .transition(.opacity)
        }
    }

    private func failureNotice(_ error: AppError) -> some View {
        LoadFailureView(error: error, lastUpdated: lastUpdated, isRetrying: isRetrying, retry: requestRetry)
            .modifier(PanelFrame(isOn: framed))
    }

    private func requestRetry() {
        retryRequest += 1
    }
}

public extension LoadableView where Placeholder == LoadingSkeleton {
    /// A first load that shows `content(sample)` redacted, or the generic skeleton when `sample` is nil.
    init(
        _ state: Loadable<Value>,
        sample: Value? = nil,
        lastUpdated: Date? = nil,
        framed: Bool = true,
        retry: @escaping () async -> Void,
        @ViewBuilder content: @escaping (Value) -> Content,
    ) {
        self.init(
            state: state,
            sample: sample,
            lastUpdated: lastUpdated,
            framed: framed,
            retry: retry,
            content: content,
            placeholder: LoadingSkeleton(framed: framed),
        )
    }
}

extension View {
    /// Runs `action` once for each new `request` (counted up from 0), in a task that ends with the view. `.task(id:)`
    /// alone also runs again when the view comes back from a pushed page or another tab, with the old request: a form
    /// that was once loaded by 重试 would then be loaded again over what was typed.
    func task(forEachNew request: Int, action: @escaping () async -> Void) -> some View {
        modifier(RequestTask(request: request, action: action))
    }
}

private struct RequestTask: ViewModifier {
    let request: Int
    let action: () async -> Void
    @State private var handled = 0

    func body(content: Content) -> some View {
        content.task(id: request) {
            guard request > handled else { return }
            handled = request
            await action()
        }
    }
}

/// The generic first-load skeleton: gray bars where a label, a number and a line of text go, in a panel unless
/// `framed` is false (design doc 5.1).
public struct LoadingSkeleton: View {
    private let framed: Bool

    public init(framed: Bool = true) {
        self.framed = framed
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: MNSpace.item) {
            SkeletonBar(font: MNFont.label, characters: 6)
            SkeletonBar(font: MNFont.summary, characters: 8)
            SkeletonBar()
        }
        .padding(MNSpace.panel)
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(PanelFrame(isOn: framed))
    }
}

/// Wraps the content in a `Panel` when `isOn`.
struct PanelFrame: ViewModifier {
    let isOn: Bool

    func body(content: Content) -> some View {
        if isOn {
            Panel { content }
        } else {
            content
        }
    }
}

#Preview("LoadableView states") {
    let income: Cents = 22300
    let failure = AppError(kind: .network, code: AppError.Code.network)
    let day = { (income: Cents) in
        Panel(separated: true) {
            MetricStrip([Metric("今日已确认收入", value: Money.usdPrecise(income)), Metric("记工", value: "4", unit: "笔")], columns: 2)
            NoticeRow { Text(verbatim: "今日应发现金 $30.00") }
        }
    }
    ScrollView {
        VStack(alignment: .leading, spacing: MNSpace.panel) {
            LoadableView(Loadable<Cents>.loading(previous: nil), sample: income, retry: {}, content: day)
            LoadableView(Loadable<Cents>.idle, retry: {}, content: day)
            LoadableView(Loadable<Cents>.loading(previous: income), retry: {}, content: day)
            LoadableView(
                Loadable<Cents>.failed(failure, previous: nil),
                lastUpdated: Date().addingTimeInterval(-600),
                retry: {},
                content: day,
            )
            LoadableView(Loadable<Cents>.failed(failure, previous: income), retry: {}, content: day)
            LoadableView(Loadable<Cents>.failed(AppError(CancellationError()), previous: income), retry: {}, content: day)
        }
        .padding(MNSpace.page)
    }
    .background(MNColor.ground)
}
