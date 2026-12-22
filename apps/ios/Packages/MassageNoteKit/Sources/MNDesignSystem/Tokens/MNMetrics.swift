import CoreGraphics

/// Spacing (tech spec 10.3). The whole app uses this one set; feature code never writes a spacing number.
public nonisolated enum MNSpace {
    /// 16: page left and right margin; horizontal padding of full-width sections and the bottom bar.
    public static let page: CGFloat = 16
    /// 12: panel inner padding and the gap between panels.
    public static let panel: CGFloat = 12
    /// 8: between record chips and between inline elements.
    public static let item: CGFloat = 8
    /// 4: inside marks and between tight elements.
    public static let tight: CGFloat = 4

    // MARK: Additions from app.css (see docs/modules/MNDesignSystem.md)

    /// 6: field label to its control, icon to text inside a control, pill side padding (`.field`, `.ctl`, `.pill`).
    public static let label: CGFloat = 6
    /// 10: metric cell and record card vertical padding, bottom bar vertical padding (`.strip`, `.myrec`, `.bottombar`).
    public static let inset: CGFloat = 10
}

/// Corner radii (tech spec 10.3).
public nonisolated enum MNRadius {
    /// 8: panels and record chips.
    public static let card: CGFloat = 8
    /// 6: buttons and inputs.
    public static let control: CGFloat = 6
    /// 4: marks (pills, card payment box).
    public static let chip: CGFloat = 4
}

/// Fixed sizes (tech spec 10.3). Visible heights scale with Dynamic Type inside the components.
public nonisolated enum MNSize {
    /// 44: minimum height (and width) of anything tappable.
    public static let touch: CGFloat = 44
    /// 36: visible height of a secondary button (its hit area is still 44).
    public static let control: CGFloat = 36
    /// 48: height of the full-width primary button.
    public static let primary: CGFloat = 48
    /// 148: width of the owner board's record chip.
    public static let chipWidth: CGFloat = 148

    // MARK: Additions from app.css (see docs/modules/MNDesignSystem.md)

    /// 100: minimum height of a record chip and of the add tile beside it (`.rec`, `.add`); grows with text.
    public static let chipHeight: CGFloat = 100
    /// 76: width of the dashed `记一笔` tile at the end of a record track (`.add`).
    public static let addTileWidth: CGFloat = 76
    /// 68: minimum height of a choice tile, e.g. a quick-record duration (`.dur button`).
    public static let tile: CGFloat = 68
}
