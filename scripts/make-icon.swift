// Erzeugt app/MacMCP/AppIcon.icns (einmalig bzw. bei Designänderung): swift scripts/make-icon.swift
import AppKit

func render(_ size: CGFloat) -> NSBitmapImageRep {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(size), pixelsHigh: Int(size), bitsPerSample: 8,
                             samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                             bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let inset = size * 0.1, rect = NSRect(x: inset, y: inset, width: size - 2 * inset, height: size - 2 * inset)
  let path = NSBezierPath(roundedRect: rect, xRadius: rect.width * 0.225, yRadius: rect.width * 0.225)
  NSGradient(colors: [NSColor(red: 0.16, green: 0.36, blue: 0.95, alpha: 1), NSColor(red: 0.42, green: 0.20, blue: 0.86, alpha: 1)])!
    .draw(in: path, angle: -60)
  let cfg = NSImage.SymbolConfiguration(pointSize: rect.width * 0.5, weight: .semibold)
    .applying(.init(paletteColors: [.white]))
  if let sym = NSImage(systemSymbolName: "externaldrive.connected.to.line.below", accessibilityDescription: nil)?
    .withSymbolConfiguration(cfg) {
    let s = sym.size
    sym.draw(in: NSRect(x: (size - s.width) / 2, y: (size - s.height) / 2, width: s.width, height: s.height))
  }
  NSGraphicsContext.restoreGraphicsState()
  return rep
}

let root = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().deletingLastPathComponent()
let iconset = FileManager.default.temporaryDirectory.appendingPathComponent("AppIcon.iconset")
try? FileManager.default.removeItem(at: iconset)
try! FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)
for base in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    let name = "icon_\(base)x\(base)\(scale == 2 ? "@2x" : "").png"
    try! render(CGFloat(base * scale)).representation(using: .png, properties: [:])!
      .write(to: iconset.appendingPathComponent(name))
  }
}
let out = root.appendingPathComponent("app/MacMCP/AppIcon.icns")
let p = Process()
p.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
p.arguments = ["-c", "icns", iconset.path, "-o", out.path]
try! p.run(); p.waitUntilExit()
print(p.terminationStatus == 0 ? "Icon geschrieben: \(out.path)" : "iconutil fehlgeschlagen")
