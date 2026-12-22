import SwiftUI

/// The app's colors (tech spec 10.1; values from `mockups/app.css`). Light mode only.
///
/// Defined in code, not in an asset catalog, so this file is the single source. Feature modules
/// and `MNSharedUI` must use these names; SwiftLint rejects raw `Color(red:…)` there.
public nonisolated enum MNColor {

    // MARK: Surfaces and lines (tech spec 10.1)

    /// `#F3F6F8` (`--ground`): page background.
    public static let ground = srgb(0xF3F6F8)
    /// `#FFFFFF` (`--surface`): panels, record chips, sheets; also text on the ink primary button.
    public static let surface = srgb(0xFFFFFF)
    /// `#EAF0F3` (`--raised`): record track, segmented control background, disabled buttons.
    public static let raised = srgb(0xEAF0F3)
    /// `#E2E7EB` (`--border`): panel outline and the bottom action bar's top line.
    public static let border = srgb(0xE2E7EB)
    /// `#EDF1F3` (`--rule`): hairlines between rows and metric cells.
    public static let rule = srgb(0xEDF1F3)
    /// `#C5CED4` (`--control`): outline of inputs and secondary buttons.
    public static let control = srgb(0xC5CED4)

    // MARK: Text (tech spec 10.1)

    /// `#131416` (`--text`): body text, amounts, the primary button background.
    public static let text = srgb(0x131416)
    /// `#555D63` (`--muted`): labels and explanations.
    public static let muted = srgb(0x555D63)

    // MARK: Data and state (tech spec 10.1)

    /// `#1B6C80` (`--accent`): data color only (trend line, gift card, highlight). Never fills a button.
    public static let accent = srgb(0x1B6C80)
    /// `#E5F1F3` (`--accent-soft`): gift card mark and highlighted record background.
    public static let accentSoft = srgb(0xE5F1F3)
    /// `#AECBD1` (`--accent-line`): outline of a highlighted record.
    public static let accentLine = srgb(0xAECBD1)
    /// `#21613F` (`--positive`): good change, settled, synced.
    public static let positive = srgb(0x21613F)
    /// `#A32D35` (`--negative`): bad change, delete, errors.
    public static let negative = srgb(0xA32D35)
    /// `#FFF5E8` (`--pending-bg`): pending-payment mark background.
    public static let pendingBackground = srgb(0xFFF5E8)
    /// `#784411` (`--pending-ink`): pending-payment mark text.
    public static let pendingText = srgb(0x784411)
    /// `#A64B08` (`--busy`): "in service" status text.
    public static let busy = srgb(0xA64B08)
    /// `#AEBBC3` (`--chart-muted`): non-highlighted chart bars; off-duty status dot.
    public static let chartMuted = srgb(0xAEBBC3)

    // MARK: Additions from app.css used by shared components (see docs/modules/MNDesignSystem.md)

    /// `#114C5A` (`--accent-dark`): text on `accentSoft` (gift card amount, accent pill, selected chip).
    public static let accentDark = srgb(0x114C5A)
    /// `#ECF6EE` (`.pill.ok`): positive pill background.
    public static let positiveBackground = srgb(0xECF6EE)
    /// `#153F29` (`.pill.ok`): positive pill text.
    public static let positiveText = srgb(0x153F29)
    /// `#FFF0EF` (web `--danger-soft`): negative pill background.
    public static let negativeBackground = srgb(0xFFF0EF)
    /// `#2F8A57` (`.dot.idle`): available status dot.
    public static let dotIdle = srgb(0x2F8A57)
    /// `#C98A00` (`.dot.busy`): in-service status dot.
    public static let dotBusy = srgb(0xC98A00)
    /// `#646C72` (`--faint`): placeholder text inside an empty input.
    public static let faint = srgb(0x646C72)

    /// An opaque sRGB color from a `0xRRGGBB` literal, so each value reads like the spec table.
    private static func srgb(_ hex: UInt32) -> Color {
        Color(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
        )
    }
}
