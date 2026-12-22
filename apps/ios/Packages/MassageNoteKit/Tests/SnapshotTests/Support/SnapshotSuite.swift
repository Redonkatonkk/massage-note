import MNStrings
import SwiftUI
import Testing
import UIKit

/// The snapshot tests of tech spec 12.2: every page drawn with `SampleData` at 390×844 and compared with the
/// reference images in `__Snapshots__` (apps/ios/docs/MODULES.md, "Snapshot tests"). One page at a time, only inside
/// the SnapshotHost app; `scripts/snapshots.sh` runs them once in Chinese and once in English.
@Suite(.serialized, .enabled(if: SnapshotHost.isRunning, "drawn only inside SnapshotHost: run scripts/snapshots.sh"))
struct Snapshots {}

extension Trait where Self == ConditionTrait {
    /// The process runs in Chinese (`-testLanguage zh-Hans`).
    static var chinese: Self { .enabled(if: MNStrings.isChinese, "the Chinese run draws these") }
    /// The process runs in English (`-testLanguage en`).
    static var english: Self { .enabled(if: !MNStrings.isChinese, "the English run draws these") }
}

/// Shows `content`, runs `body` with its window, then closes it.
@MainActor
func withSnapshotWindow(
    _ content: some View,
    contentSize: UIContentSizeCategory = .large,
    _ body: (SnapshotWindow) async throws -> Void,
) async throws {
    let page = try SnapshotWindow(content, contentSize: contentSize)
    do {
        try await body(page)
    } catch {
        await page.close()
        throw error
    }
    await page.close()
}

/// Presents `item` as a sheet over `content` once it is set, the way the sales panels present their forms.
@MainActor
@Observable
final class SheetTrigger<Item: Identifiable> {
    var item: Item?
}

struct PresentingSheet<Content: View, Item: Identifiable, Sheet: View>: View {
    let content: Content
    @Bindable var trigger: SheetTrigger<Item>
    @ViewBuilder let sheet: (Item) -> Sheet

    var body: some View {
        content.sheet(item: $trigger.item, content: sheet)
    }
}
