// Puts each snapshot of a mockup page next to its design shot: compare-<name>.png in the screens directory, our
// snapshot on the left, docs/engineering/ios/shots/<shot>.png on the right, both at the same height.
// Only system frameworks (CoreGraphics, ImageIO). scripts/snapshots.sh runs it after the snapshot tests.
// Run: swift apps/ios/scripts/compare-shots.swift <screens dir> <shots dir>
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Snapshot name → mockup shot (tech spec 12.2).
let pages: [(snapshot: String, shot: String)] = [
    ("today-owner", "today"),
    ("today-employee", "today-emp"),
    ("today-end", "today-end"),
    ("quick", "quick"),
    ("record", "record"),
    ("earnings", "earnings"),
    ("closing", "closing"),
    ("insights", "insights"),
]

let arguments = CommandLine.arguments
guard arguments.count == 3 else {
    FileHandle.standardError.write(Data("usage: compare-shots.swift <screens dir> <shots dir>\n".utf8))
    exit(2)
}

let screens = URL(fileURLWithPath: arguments[1])
let shots = URL(fileURLWithPath: arguments[2])
let gap = 24
let margin = 24

func load(_ url: URL) -> CGImage? {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(source, 0, nil)
}

func save(_ image: CGImage, to url: URL) -> Bool {
    guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)
    else { return false }
    CGImageDestinationAddImage(destination, image, nil)
    return CGImageDestinationFinalize(destination)
}

/// `left` and `right` scaled to the same height, side by side on a neutral background.
func sideBySide(_ left: CGImage, _ right: CGImage) -> CGImage? {
    let height = max(left.height, right.height)
    let leftWidth = left.width * height / left.height
    let rightWidth = right.width * height / right.height
    let width = margin + leftWidth + gap + rightWidth + margin
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
          let context = CGContext(
              data: nil, width: width, height: height + 2 * margin, bitsPerComponent: 8, bytesPerRow: 0,
              space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
          )
    else { return nil }
    context.interpolationQuality = .high
    context.setFillColor(CGColor(srgbRed: 0.82, green: 0.84, blue: 0.86, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: width, height: height + 2 * margin))
    context.draw(left, in: CGRect(x: margin, y: margin, width: leftWidth, height: height))
    context.draw(right, in: CGRect(x: margin + leftWidth + gap, y: margin, width: rightWidth, height: height))
    return context.makeImage()
}

var missing: [String] = []
var written = 0
for page in pages {
    let snapshotURL = screens.appendingPathComponent("\(page.snapshot).png")
    let shotURL = shots.appendingPathComponent("\(page.shot).png")
    guard let snapshot = load(snapshotURL), let shot = load(shotURL) else {
        missing.append(page.snapshot)
        continue
    }
    let output = screens.appendingPathComponent("compare-\(page.snapshot).png")
    guard let combined = sideBySide(snapshot, shot), save(combined, to: output) else {
        FileHandle.standardError.write(Data("could not write \(output.path)\n".utf8))
        exit(1)
    }
    written += 1
}

print("compare-shots: \(written) comparison image(s) in \(screens.path)")
if !missing.isEmpty {
    print("compare-shots: no snapshot or shot for \(missing.joined(separator: ", "))")
}
