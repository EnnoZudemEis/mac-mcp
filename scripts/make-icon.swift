// Erzeugt app/MacMCP/AppIcon.icns: swift scripts/make-icon.swift [vorschau.png]
// Design: dunkle Kachel, leuchtender Kern (MCP), vier Satelliten (Mail, Erinnerungen, Kalender, Notizen).
import AppKit

func color(_ hex: UInt32, _ a: CGFloat = 1) -> NSColor {
  NSColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
          blue: CGFloat(hex & 0xff) / 255, alpha: a)
}

func symbol(_ name: String, size: CGFloat, color c: NSColor, weight: NSFont.Weight = .bold) -> NSImage? {
  let cfg = NSImage.SymbolConfiguration(pointSize: size, weight: weight).applying(.init(paletteColors: [c]))
  return NSImage(systemSymbolName: name, accessibilityDescription: nil)?.withSymbolConfiguration(cfg)
}

func drawCentered(_ img: NSImage, at p: CGPoint) {
  let s = img.size
  img.draw(in: NSRect(x: p.x - s.width / 2, y: p.y - s.height / 2, width: s.width, height: s.height))
}

func render(_ px: CGFloat) -> NSBitmapImageRep {
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(px), pixelsHigh: Int(px), bitsPerSample: 8,
                             samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                             bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let ctx = NSGraphicsContext.current!.cgContext
  let detailed = px >= 64

  // Kachel nach macOS-Raster: 824/1024 mit Rand, abgerundet
  let inset = px * 100 / 1024
  let tile = NSRect(x: inset, y: inset, width: px - 2 * inset, height: px - 2 * inset)
  let w = tile.width
  let tilePath = NSBezierPath(roundedRect: tile, xRadius: w * 0.225, yRadius: w * 0.225)

  // Schatten unter der Kachel
  ctx.saveGState()
  ctx.setShadow(offset: CGSize(width: 0, height: -px * 0.012), blur: px * 0.03, color: NSColor.black.withAlphaComponent(0.45).cgColor)
  color(0x0B0F2A).setFill(); tilePath.fill()
  ctx.restoreGState()

  // Hintergrund: tiefes Nachtblau → Violett
  ctx.saveGState()
  tilePath.addClip()
  NSGradient(colors: [color(0x070A1F), color(0x1A1650), color(0x3A1C71)])!.draw(in: tile, angle: 90)
  let center = CGPoint(x: tile.midX, y: tile.midY)
  // weiches Leuchten hinter dem Kern
  NSGradient(colors: [color(0x5B6CFF, 0.55), color(0x5B6CFF, 0)])!
    .draw(fromCenter: center, radius: 0, toCenter: center, radius: w * 0.55, options: [])
  // feines Raster für Tiefe
  if detailed {
    color(0xFFFFFF, 0.035).setStroke()
    let step = w / 12
    for i in 1..<12 {
      let x = tile.minX + CGFloat(i) * step
      let v = NSBezierPath(); v.move(to: CGPoint(x: x, y: tile.minY)); v.line(to: CGPoint(x: x, y: tile.maxY)); v.lineWidth = px / 512; v.stroke()
      let h = NSBezierPath(); h.move(to: CGPoint(x: tile.minX, y: tile.minY + CGFloat(i) * step)); h.line(to: CGPoint(x: tile.maxX, y: tile.minY + CGFloat(i) * step)); h.lineWidth = px / 512; h.stroke()
    }
  }

  // Satelliten: Mail, Erinnerungen, Kalender, Notizen
  let sats: [(String, UInt32, UInt32, CGFloat)] = [
    ("envelope.fill", 0x3FA9FF, 0x1E6BFF, 135), ("checklist", 0xFFB23F, 0xFF6A3D, 45),
    ("calendar", 0xFF5C8A, 0xE0307A, 315), ("note.text", 0x5CF2C2, 0x18B98A, 225),
  ]
  let orbit = w * 0.305
  let satR = w * 0.105
  let coreR = w * (detailed ? 0.17 : 0.23)

  if detailed {
    // Orbit-Ring
    let ring = NSBezierPath(ovalIn: NSRect(x: center.x - orbit, y: center.y - orbit, width: 2 * orbit, height: 2 * orbit))
    ring.lineWidth = px * 0.006
    color(0xFFFFFF, 0.12).setStroke(); ring.stroke()

    for (_, c1, _, angle) in sats {
      let a = angle * .pi / 180
      let p = CGPoint(x: center.x + cos(a) * orbit, y: center.y + sin(a) * orbit)
      // Verbindung Kern → Satellit mit Verlauf
      ctx.saveGState()
      let line = CGMutablePath(); line.move(to: center); line.addLine(to: p)
      ctx.addPath(line); ctx.setLineWidth(px * 0.014); ctx.setLineCap(.round)
      ctx.replacePathWithStrokedPath(); ctx.clip()
      let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
                         colors: [color(0xFFFFFF, 0.9).cgColor, color(c1, 0.9).cgColor] as CFArray, locations: [0, 1])!
      ctx.drawLinearGradient(g, start: center, end: p, options: [])
      ctx.restoreGState()
    }
    for (name, c1, c2, angle) in sats {
      let a = angle * .pi / 180
      let p = CGPoint(x: center.x + cos(a) * orbit, y: center.y + sin(a) * orbit)
      let r = NSRect(x: p.x - satR, y: p.y - satR, width: 2 * satR, height: 2 * satR)
      ctx.saveGState()
      ctx.setShadow(offset: .zero, blur: px * 0.035, color: color(c1, 0.8).cgColor)
      let circle = NSBezierPath(roundedRect: r, xRadius: satR * 0.62, yRadius: satR * 0.62)
      color(c2).setFill(); circle.fill()
      ctx.restoreGState()
      NSGradient(colors: [color(c1), color(c2)])!.draw(in: NSBezierPath(roundedRect: r, xRadius: satR * 0.62, yRadius: satR * 0.62), angle: -90)
      if let img = symbol(name, size: satR * 0.95, color: .white) { drawCentered(img, at: p) }
    }
  }

  // Kern: leuchtende Kugel mit Verlauf Cyan → Magenta
  let coreRect = NSRect(x: center.x - coreR, y: center.y - coreR, width: 2 * coreR, height: 2 * coreR)
  ctx.saveGState()
  ctx.setShadow(offset: .zero, blur: px * 0.08, color: color(0x8A7DFF, 0.95).cgColor)
  color(0x6B5CFF).setFill(); NSBezierPath(ovalIn: coreRect).fill()
  ctx.restoreGState()
  NSGradient(colors: [color(0x37E0FF), color(0x6B5CFF), color(0xE04BFF)])!
    .draw(in: NSBezierPath(ovalIn: coreRect), angle: -45)
  // Glanzlicht
  let gloss = NSRect(x: coreRect.minX + coreR * 0.28, y: coreRect.midY + coreR * 0.12, width: coreR * 1.44, height: coreR * 0.78)
  NSGradient(colors: [color(0xFFFFFF, 0.55), color(0xFFFFFF, 0)])!.draw(in: NSBezierPath(ovalIn: gloss), angle: -90)
  // Symbol im Kern: Verbindung
  if let img = symbol("point.3.filled.connected.trianglepath.dotted", size: coreR * 0.95, color: .white, weight: .heavy) {
    drawCentered(img, at: center)
  }

  // Lichtkante oben
  ctx.restoreGState()
  let edge = NSBezierPath(roundedRect: tile.insetBy(dx: px * 0.002, dy: px * 0.002), xRadius: w * 0.225, yRadius: w * 0.225)
  edge.lineWidth = px * 0.004
  color(0xFFFFFF, 0.14).setStroke(); edge.stroke()

  NSGraphicsContext.restoreGraphicsState()
  return rep
}

let root = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().deletingLastPathComponent()
if CommandLine.arguments.count > 1 {
  try! render(1024).representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
  print("Vorschau: \(CommandLine.arguments[1])")
}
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
