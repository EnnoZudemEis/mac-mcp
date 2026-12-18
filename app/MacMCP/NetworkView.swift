import SwiftUI

/// K4 „Netz“: rotierende 3D-Konstellation aus Clients (außen), Bereichen (Mitte) und Tools (innen).
/// Jeder Aufruf lässt die Synapsen Client → Tool → Bereich aufleuchten.
/// Zeigt nur Namen von Clients, Bereichen und Tools, nie Inhalte (die kennt die App gar nicht).
struct NetworkView: View {
  @ObservedObject private var feed = LiveFeed.shared
  @State private var drag: CGSize = .zero
  @State private var tilt: Double = 0.35
  @State private var labels = true

  var body: some View {
    ZStack(alignment: .topLeading) {
      LiveStyle.background.ignoresSafeArea()
      LiveTimeline { now in
        Canvas { ctx, size in
          NetworkPainter(feed: feed, now: now, size: size, tilt: tilt, spin: Double(drag.width) / 200, labels: labels).draw(&ctx)
        }
      }
      .gesture(DragGesture().onChanged { v in
        drag = v.translation
        tilt = max(-1.2, min(1.2, 0.35 + Double(v.translation.height) / 300))
      })
      VStack(alignment: .leading, spacing: 4) {
        Text("MAC MCP · NETZ").font(.system(size: 11, weight: .bold, design: .rounded)).tracking(3).opacity(0.6)
        Text(L("\(feed.clients.count) Clients · \(feed.tools.count) Tools heute")).font(.system(size: 11)).opacity(0.5)
        Toggle(L("Namen"), isOn: $labels).toggleStyle(.checkbox).font(.system(size: 10.5))
      }
      .foregroundStyle(.white)
      .padding(.horizontal, 18).padding(.top, 30)
    }
  }
}

@MainActor
struct NetworkPainter {
  let feed: LiveFeed
  let now: Date
  let size: CGSize
  let tilt: Double
  let spin: Double
  let labels: Bool

  struct Node {
    let id: String
    let name: String
    let kind: Kind
    let p: SIMD3<Double>
    enum Kind { case client, module, tool }
  }

  /// Punkte auf einer Kugel (Fibonacci-Gitter), drei Schalen nach Art.
  private var nodes: [Node] {
    var out: [Node] = []
    func shell(_ ids: [String], radius: Double, kind: Node.Kind, offset: Double) {
      let n = max(ids.count, 1)
      for (i, id) in ids.enumerated() {
        let y = 1 - (Double(i) + 0.5) / Double(n) * 2
        let r = (1 - y * y).squareRoot()
        let a = Double(i) * 2.399963 + offset
        let name = kind == .module ? ActivityText.module(id) : id
        out.append(Node(id: "\(kind)-\(id)", name: name, kind: kind, p: SIMD3(cos(a) * r, y, sin(a) * r) * radius))
      }
    }
    shell(feed.clients, radius: 1.0, kind: .client, offset: 0.5)
    shell(Array(Set(feed.tools.values)).sorted(), radius: 0.72, kind: .module, offset: 1.3)
    shell(feed.tools.keys.sorted(), radius: 0.46, kind: .tool, offset: 2.1)
    return out
  }

  private func project(_ p: SIMD3<Double>) -> (CGPoint, Double) {
    let a = now.timeIntervalSinceReferenceDate * 0.12 + spin
    let x1 = p.x * cos(a) + p.z * sin(a), z1 = -p.x * sin(a) + p.z * cos(a)
    let y2 = p.y * cos(tilt) - z1 * sin(tilt), z2 = p.y * sin(tilt) + z1 * cos(tilt)
    let scale = min(size.width, size.height) * 0.62
    let persp = 1 / (1.9 - z2 * 0.55)
    return (CGPoint(x: size.width / 2 + x1 * scale * persp * 1.5, y: size.height / 2 + y2 * scale * persp * 1.5), z2)
  }

  func draw(_ ctx: inout GraphicsContext) {
    let all = nodes
    var pos: [String: (CGPoint, Double)] = [:]
    for n in all { pos[n.id] = project(n.p) }

    // Feste Verbindungen Tool → Bereich (schwach).
    for (tool, module) in feed.tools {
      guard let a = pos["tool-\(tool)"], let b = pos["module-\(module)"] else { continue }
      ctx.stroke(Path { $0.move(to: a.0); $0.addLine(to: b.0) }, with: .color(.white.opacity(0.05 + 0.05 * (a.1 + 1))), lineWidth: 0.6)
    }

    // Synapsen: Aufrufe der letzten 4 Sekunden leuchten auf.
    ctx.drawLayer { l in
      l.blendMode = .plusLighter
      for e in feed.recent(4, now: now) {
        let age = now.timeIntervalSince(e.arrived)
        let k = max(0, 1 - age / 4)
        let color = LiveStyle.color(e.event.kind)
        guard let c = pos["client-\(e.event.client)"], let t = pos["tool-\(e.event.tool)"], let m = pos["module-\(e.event.module)"] else { continue }
        let path = Path { $0.move(to: c.0); $0.addLine(to: t.0); $0.addLine(to: m.0) }
        l.stroke(path, with: .color(color.opacity(0.9 * k)), lineWidth: 1.6)
        // Impuls wandert vom Client über das Tool zum Bereich.
        let s = min(1, age / 0.9)
        let p = s < 0.5 ? lerp(c.0, t.0, s * 2) : lerp(t.0, m.0, (s - 0.5) * 2)
        l.fill(Path(ellipseIn: CGRect(x: p.x - 4, y: p.y - 4, width: 8, height: 8)), with: .color(color.opacity(k)))
      }
      l.addFilter(.blur(radius: 0.8))
    }

    // Knoten, hintere zuerst.
    let hot = Set(feed.recent(4, now: now).flatMap { ["client-\($0.event.client)", "tool-\($0.event.tool)", "module-\($0.event.module)"] })
    for n in all.sorted(by: { (pos[$0.id]?.1 ?? 0) < (pos[$1.id]?.1 ?? 0) }) {
      guard let (p, z) = pos[n.id] else { continue }
      let depth = (z + 1) / 2
      let base: CGFloat = n.kind == .client ? 7 : n.kind == .module ? 5 : 2.6
      let r = base * CGFloat(0.6 + 0.6 * depth)
      let isHot = hot.contains(n.id)
      let color: Color = n.kind == .client ? .white : n.kind == .module ? LiveStyle.read : Color(white: 0.8)
      if isHot {
        ctx.drawLayer { l in
          l.addFilter(.blur(radius: 6))
          l.fill(Path(ellipseIn: CGRect(x: p.x - r * 2.5, y: p.y - r * 2.5, width: r * 5, height: r * 5)), with: .color(color.opacity(0.6)))
        }
      }
      ctx.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)),
               with: .color(color.opacity(0.35 + 0.6 * depth + (isHot ? 0.3 : 0))))
      if labels && (n.kind != .tool || isHot) {
        let text = ctx.resolve(Text(n.name).font(.system(size: n.kind == .client ? 11 : 9.5, weight: n.kind == .client ? .semibold : .regular))
          .foregroundColor(.white.opacity(0.35 + 0.55 * depth)))
        ctx.draw(text, at: CGPoint(x: p.x, y: p.y + r + 8))
      }
    }
  }

  private func lerp(_ a: CGPoint, _ b: CGPoint, _ s: Double) -> CGPoint {
    CGPoint(x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s)
  }
}
