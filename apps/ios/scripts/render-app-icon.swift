// Renders App/Assets.xcassets/AppIcon.appiconset/AppIcon.png from the web logo
// (apps/web/public/app-icon.svg): full-bleed #315b49 square (iOS applies the mask), white "M" stroke.
// Run: swift apps/ios/scripts/render-app-icon.swift <output.png>
import AppKit
import CoreGraphics

let size = 1024
let scale = CGFloat(size) / 512
let space = CGColorSpace(name: CGColorSpace.sRGB)!
let context = CGContext(
    data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
    space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
)!
context.translateBy(x: 0, y: CGFloat(size))
context.scaleBy(x: scale, y: -scale)
context.setFillColor(CGColor(srgbRed: 0x31 / 255, green: 0x5b / 255, blue: 0x49 / 255, alpha: 1))
context.fill(CGRect(x: 0, y: 0, width: 512, height: 512))
context.setStrokeColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
context.setLineWidth(30)
context.setLineCap(.round)
context.setLineJoin(.round)
context.move(to: CGPoint(x: 134, y: 340))
context.addLine(to: CGPoint(x: 134, y: 172))
context.addLine(to: CGPoint(x: 256, y: 294))
context.addLine(to: CGPoint(x: 378, y: 172))
context.addLine(to: CGPoint(x: 378, y: 340))
context.strokePath()
context.move(to: CGPoint(x: 256, y: 124))
context.addLine(to: CGPoint(x: 256, y: 160))
context.strokePath()
let image = context.makeImage()!
let rep = NSBitmapImageRep(cgImage: image)
let data = rep.representation(using: .png, properties: [:])!
try! data.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
