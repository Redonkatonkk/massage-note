import SwiftUI

/// The app's type scale (tech spec 10.2). System text styles only, so every size follows Dynamic Type.
/// The comment on each style gives the mockup size at the default text size.
public nonisolated enum MNFont {
    /// 24 bold: page title. Not the 34 pt large title; the title gives way to the data.
    public static let pageTitle = Font.title2.weight(.bold)
    /// 32 bold: the one answer number a screen exists to show (at most one per screen).
    public static let answer = Font.largeTitle.weight(.bold)
    /// 20 semibold: summary numbers (metric strip values).
    public static let summary = Font.title3.weight(.semibold)
    /// 16 semibold: panel titles and employee names.
    public static let panelTitle = Font.headline
    /// 15: body text and list row titles.
    public static let body = Font.subheadline
    /// 15 semibold: text buttons and emphasis.
    public static let bodyStrong = Font.subheadline.weight(.semibold)
    /// 13: labels, explanations, row subtitles.
    public static let label = Font.footnote
    /// 12: marks inside record chips and pills.
    public static let chip = Font.caption
    /// 11: chart ticks.
    public static let tick = Font.caption2

    // MARK: Additions from app.css (see docs/modules/MNDesignSystem.md)

    /// 16: text typed into an input (`.input`).
    public static let input = Font.callout
    /// 16 semibold: the full-width primary button (`.ctl.primary.big`).
    public static let button = Font.callout.weight(.semibold)
}

public extension Text {
    /// Money and counts: monospaced digits so columns and live updates do not jitter (tech spec 10.2).
    /// Nonisolated so chart axis labels and other non-view code can use it too.
    nonisolated func money() -> Text {
        monospacedDigit()
    }
}
