import SwiftUI

/// K1 „Orbit“: der Mac als Kern, die Bereiche als Monde, Clients rechts, externe Dienste links.
/// Jeder Aufruf ist ein Komet (Cyan lesen, Bernstein schreiben, Magenta senden/löschen), die Schutzhülle zeigt
/// Bestätigungen (Bernstein, Komet hängt fest), Not-Aus (rot, massiv) und Inhalte Dritter (grüne Wellen).
struct OrbitView: View {
  @EnvironmentObject var state: AppState
  @ObservedObject private var feed = LiveFeed.shared

  var body: some View {
    ZStack {
      LiveStyle.background
      LiveTimeline { now in
        Canvas { ctx, size in
          OrbitPainter(feed: feed, status: LiveStatus.current, now: now, size: size).draw(&ctx)
        }
      }
      OrbitOverlay()
    }
    .ignoresSafeArea()
  }
}

/// Zeichnet ein Bild der Orbit-Szene. Ohne eigenen Zustand, damit der Zeitraffer dieselbe Szene nachspielen kann.
@MainActor
struct OrbitPainter {
  let feed: LiveFeed
  let status: LiveStatus
  let now: Date
  let size: CGSize
  /// Für den Zeitraffer: diese Ereignisse statt der zuletzt angekommenen (Ankunftszeit = Abspielzeit).
  var replay: [LiveEvent]?
  /// Für den Zeitraffer: Layout des abgespielten Tages (sonst das der laufenden Sitzung).
  var layout: (modules: [String], clients: [String], externals: [String])?

  static let cometDuration: TimeInterval = 1.6

  private var t: Double { now.timeIntervalSinceReferenceDate }
  private var center: CGPoint { CGPoint(x: size.width * 0.5, y: size.height * 0.53) }
  private var radius: CGFloat { min(size.width * 0.3, size.height * 0.36) }
  private var coreRadius: CGFloat { radius * 0.2 }
  private var shellRadius: CGFloat { radius * 0.48 }

  private var modules: [String] { layout?.modules ?? feed.modules }
  private var clients: [String] { Array((layout?.clients ?? feed.clients).suffix(6)) }
  private var externals: [String] { layout?.externals ?? feed.externals }

  func moonPosition(_ module: String) -> CGPoint {
    let n = max(modules.count, 1)
    let i = modules.firstIndex(of: module) ?? 0
    let a = 2 * Double.pi * Double(i) / Double(n) + t * 0.015 - Double.pi / 2
    return CGPoint(x: center.x + radius * CGFloat(cos(a)), y: center.y + radius * 0.78 * CGFloat(sin(a)))
  }

  func clientPosition(_ client: String) -> CGPoint {
    let list = clients
    let i = list.firstIndex(of: client) ?? 0
    let step = size.height / CGFloat(list.count + 1)
    return CGPoint(x: size.width - 64, y: step * CGFloat(i + 1))
  }

  func externalPosition(_ ext: String) -> CGPoint {
    let list = externals
    let i = list.firstIndex(of: ext) ?? 0
    let step = size.height / CGFloat(list.count + 1)
    return CGPoint(x: 64, y: step * CGFloat(i + 1))
  }

  private var events: [LiveEvent] {
    replay ?? Array(feed.recent(Self.cometDuration + 0.5, now: now))
  }

  func draw(_ ctx: inout GraphicsContext) {
    drawStars(&ctx)
    drawOrbitRing(&ctx)
    drawShell(&ctx)
    drawCore(&ctx)
    drawMoons(&ctx)
    drawClients(&ctx)
    drawExternals(&ctx)
    drawComets(&ctx)
  }

  // MARK: Hintergrund

  private func drawStars(_ ctx: inout GraphicsContext) {
    var rng = SplitMix(seed: 42)
    for _ in 0..<120 {
      let x = CGFloat(rng.next()) * size.width, y = CGFloat(rng.next()) * size.height
      let tw = 0.35 + 0.35 * sin(t * (0.5 + rng.next()) + rng.next() * 6)
      ctx.fill(Path(ellipseIn: CGRect(x: x, y: y, width: 1.3, height: 1.3)), with: .color(.white.opacity(tw * 0.5)))
    }
  }

  private func drawOrbitRing(_ ctx: inout GraphicsContext) {
    let rect = CGRect(x: center.x - radius, y: center.y - radius * 0.78, width: radius * 2, height: radius * 1.56)
    ctx.stroke(Path(ellipseIn: rect), with: .color(.white.opacity(0.07)), lineWidth: 1)
  }

  // MARK: Kern und Schutzhülle

  private func drawCore(_ ctx: inout GraphicsContext) {
    let pulse = 1 + 0.05 * sin(t * 2.2)
    let r = coreRadius * pulse
    let tint: Color = status.readOnly ? LiveStyle.danger : status.paused ? .gray : LiveStyle.read
    ctx.drawLayer { l in
      l.addFilter(.blur(radius: r * 0.6))
      l.fill(Path(ellipseIn: CGRect(x: center.x - r * 1.6, y: center.y - r * 1.6, width: r * 3.2, height: r * 3.2)),
             with: .color(tint.opacity(0.35)))
    }
    let core = Path(ellipseIn: CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2))
    ctx.fill(core, with: .radialGradient(Gradient(colors: [.white.opacity(0.95), tint.opacity(0.7), tint.opacity(0.15)]),
                                         center: CGPoint(x: center.x - r * 0.3, y: center.y - r * 0.3), startRadius: 0, endRadius: r * 1.3))
    ctx.stroke(core, with: .color(.white.opacity(0.4)), lineWidth: 1)
    let label = ctx.resolve(Text(status.paused ? "⏸" : "").font(.system(size: r * 0.8)))
    ctx.draw(label, at: center)
  }

  private func drawShell(_ ctx: inout GraphicsContext) {
    let r = shellRadius
    let rect = CGRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2)
    let path = Path(ellipseIn: rect)
    if status.readOnly {
      ctx.drawLayer { l in
        l.addFilter(.blur(radius: 8))
        l.stroke(path, with: .color(LiveStyle.danger.opacity(0.7)), lineWidth: 10)
      }
      ctx.stroke(path, with: .color(LiveStyle.danger), lineWidth: 4)
    } else if status.pending != nil {
      let p = 0.5 + 0.5 * sin(t * 5)
      ctx.drawLayer { l in
        l.addFilter(.blur(radius: 6))
        l.stroke(path, with: .color(LiveStyle.write.opacity(0.4 + 0.4 * p)), lineWidth: 6)
      }
      ctx.stroke(path, with: .color(LiveStyle.write.opacity(0.9)), lineWidth: 2)
    } else {
      let dash = StrokeStyle(lineWidth: 1.2, dash: [4, 7], dashPhase: CGFloat(t * 12))
      ctx.stroke(path, with: .color((status.paused ? Color.gray : LiveStyle.read).opacity(0.35)), style: dash)
    }
  }

  // MARK: Monde, Clients, externe Dienste

  private func drawMoons(_ ctx: inout GraphicsContext) {
    let recent = replay ?? Array(feed.recent(10, now: now))
    for m in modules {
      let p = moonPosition(m)
      let hits = recent.filter { $0.event.module == m }
      let heat = min(1, Double(hits.count) / 4)
      let lastKind = hits.last?.event.kind ?? "read"
      let r: CGFloat = (radius >= 170 ? 13 : 10) + CGFloat(heat) * 4
      if heat > 0 {
        ctx.drawLayer { l in
          l.addFilter(.blur(radius: 10))
          l.fill(Path(ellipseIn: CGRect(x: p.x - r * 1.6, y: p.y - r * 1.6, width: r * 3.2, height: r * 3.2)),
                 with: .color(LiveStyle.color(lastKind).opacity(0.25 + 0.4 * heat)))
        }
      }
      let disc = Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2))
      ctx.fill(disc, with: .color(Color(white: 0.12)))
      ctx.stroke(disc, with: .color(.white.opacity(0.18 + 0.5 * heat)), lineWidth: 1)
      var icon = ctx.resolve(Image(systemName: LiveStyle.symbol(m)))
      icon.shading = .color(.white.opacity(0.65 + 0.35 * heat))
      ctx.draw(icon, in: CGRect(x: p.x - 7, y: p.y - 7, width: 14, height: 14))
      // Bei wenig Platz (z. B. im Zeitraffer) nur Symbole, keine Namen.
      guard radius >= 170 else { continue }
      let name = ctx.resolve(Text(ActivityText.module(m)).font(.system(size: 10, weight: .medium)).foregroundColor(.white.opacity(0.55)))
      ctx.draw(name, at: CGPoint(x: p.x, y: p.y + r + 9))
    }
  }

  private func drawClients(_ ctx: inout GraphicsContext) {
    for c in clients {
      let p = clientPosition(c)
      let rect = CGRect(x: p.x - 46, y: p.y - 13, width: 92, height: 26)
      let shape = Path(roundedRect: rect, cornerRadius: 13)
      ctx.fill(shape, with: .color(Color(white: 0.1)))
      ctx.stroke(shape, with: .color(.white.opacity(0.25)), lineWidth: 1)
      ctx.draw(ctx.resolve(Text(c).font(.system(size: 10, weight: .semibold)).foregroundColor(.white.opacity(0.85))), at: p)
    }
  }

  private func drawExternals(_ ctx: inout GraphicsContext) {
    for x in externals {
      let p = externalPosition(x)
      let rect = CGRect(x: p.x - 46, y: p.y - 12, width: 92, height: 24)
      let shape = Path(roundedRect: rect, cornerRadius: 12)
      ctx.stroke(shape, with: .color(.white.opacity(0.4)), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
      ctx.draw(ctx.resolve(Text(x).font(.system(size: 9.5)).foregroundColor(.white.opacity(0.7))), at: p)
    }
  }

  // MARK: Kometen

  private func bezier(_ a: CGPoint, _ c: CGPoint, _ b: CGPoint, _ s: Double) -> CGPoint {
    let u = 1 - s
    return CGPoint(x: u * u * a.x + 2 * u * s * c.x + s * s * b.x, y: u * u * a.y + 2 * u * s * c.y + s * s * b.y)
  }

  private func drawComets(_ ctx: inout GraphicsContext) {
    for e in events {
      let age = now.timeIntervalSince(e.arrived)
      guard age >= 0, age <= Self.cometDuration else { continue }
      let ev = e.event
      let moon = moonPosition(ev.module)
      let client = clientPosition(ev.client)
      var from = moon, to = client
      if ev.kind != "read" { swap(&from, &to) }
      if let x = ev.ext { from = moon; to = externalPosition(x) }
      let color: Color = ev.status == "denied" || ev.status == "timeout" || ev.status == "paused" || ev.error != nil
        ? .gray : LiveStyle.color(ev.kind)
      let s = LiveStyle.ease(age / Self.cometDuration)
      let head = LiveStyle.size(bytes: ev.bytes)
      // Abgewiesen (Pause, abgelehnt, privat): prallt an der Hülle ab.
      let bounced = ev.status == "paused" || ev.status == "denied" || ev.error == "private"
      let limit = bounced ? 0.45 : 1.0
      let reach = min(s, limit) - (bounced && s > limit ? (s - limit) : 0)
      ctx.drawLayer { l in
        l.blendMode = .plusLighter
        for k in 0..<14 {
          let st = reach - Double(k) * 0.018
          guard st > 0 else { break }
          let p = bezier(from, center, to, st)
          let r = head * CGFloat(1 - Double(k) / 15)
          l.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)),
                 with: .color(color.opacity(0.85 * (1 - Double(k) / 14) * (1 - max(0, s - 0.85) / 0.15))))
        }
        l.addFilter(.blur(radius: 0.6))
      }
      // Inhalte Dritter: grüne Welle, wo der Komet die Hülle durchquert.
      if ev.untrusted == true, s > 0.15, s < 0.75 {
        let k = (s - 0.15) / 0.6
        let dir = CGPoint(x: moon.x - center.x, y: moon.y - center.y)
        let len = max(1, hypot(dir.x, dir.y))
        let p = CGPoint(x: center.x + dir.x / len * shellRadius, y: center.y + dir.y / len * shellRadius)
        let rr = 6 + 26 * k
        ctx.stroke(Path(ellipseIn: CGRect(x: p.x - rr, y: p.y - rr, width: rr * 2, height: rr * 2)),
                   with: .color(LiveStyle.untrusted.opacity(0.7 * (1 - k))), lineWidth: 1.5)
      }
    }
    // Wartende Bestätigung: Komet hängt pulsierend an der Hülle fest.
    if let pending = status.pending, replay == nil {
      let client = clientPosition(pending.client)
      let dir = CGPoint(x: client.x - center.x, y: client.y - center.y)
      let len = max(1, hypot(dir.x, dir.y))
      let p = CGPoint(x: center.x + dir.x / len * (shellRadius + 8), y: center.y + dir.y / len * (shellRadius + 8))
      let r = 6 + 2 * sin(t * 6)
      ctx.drawLayer { l in
        l.addFilter(.blur(radius: 5))
        l.fill(Path(ellipseIn: CGRect(x: p.x - r * 2, y: p.y - r * 2, width: r * 4, height: r * 4)), with: .color(LiveStyle.destructive.opacity(0.7)))
      }
      ctx.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)), with: .color(LiveStyle.destructive))
    }
  }
}

/// Kleiner, deterministischer Zufallsgenerator (Sterne bleiben an ihrem Platz).
struct SplitMix {
  var state: UInt64
  init(seed: UInt64) { state = seed }
  mutating func next() -> Double {
    state &+= 0x9E37_79B9_7F4A_7C15
    var z = state
    z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
    z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
    return Double((z ^ (z >> 31)) >> 11) / Double(1 << 53)
  }
}

/// Kennzahlen, Legende, wartende Bestätigung und die letzten Aufrufe über der Orbit-Szene.
struct OrbitOverlay: View {
  @EnvironmentObject var state: AppState

  var body: some View {
    VStack(alignment: .leading) {
      HStack(alignment: .top) {
        LiveStats()
        Spacer()
      }
      Spacer()
      HStack(alignment: .bottom) {
        LiveTicker()
        Spacer()
        if let p = state.pendingConfirmation { PendingCard(pending: p) }
        else { LiveLegend() }
      }
    }
    .padding(.horizontal, 18).padding(.top, 30).padding(.bottom, 16)
    .foregroundStyle(.white)
  }
}

/// Heute: Aufrufe, pro Minute, Anteil lokal. Einmal pro Sekunde aktualisiert.
struct LiveStats: View {
  @EnvironmentObject var state: AppState

  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { _ in
      let today = LiveFeed.shared.today()
      let external = today.filter { $0.event.ext != nil }.count
      let perMinute = LiveFeed.shared.recent(60).count
      VStack(alignment: .leading, spacing: 2) {
        Text("MAC MCP LIVE").font(.system(size: 11, weight: .bold, design: .rounded)).tracking(3).opacity(0.6)
        HStack(spacing: 16) {
          stat("\(today.count)", L("Aufrufe heute"))
          stat("\(perMinute)", L("pro Minute"))
          stat(today.isEmpty ? "–" : "\(100 - external * 100 / today.count) %", L("auf dem Mac"))
        }
        if state.readOnly {
          Text(L("NOT-AUS · nur lesen")).font(.caption.bold()).foregroundStyle(LiveStyle.danger)
        } else if state.isPaused {
          Text(L("PAUSIERT")).font(.caption.bold()).foregroundStyle(.gray)
        }
      }
    }
  }

  private func stat(_ value: String, _ label: String) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(value).font(.system(size: 22, weight: .semibold, design: .rounded)).monospacedDigit()
      Text(label).font(.system(size: 9.5)).opacity(0.55)
    }
  }
}

/// Die letzten Aufrufe als Zeilen.
struct LiveTicker: View {
  var body: some View {
    TimelineView(.periodic(from: .now, by: 0.5)) { _ in
      VStack(alignment: .leading, spacing: 3) {
        ForEach(Array(LiveFeed.shared.events.suffix(4).reversed())) { e in
          HStack(spacing: 6) {
            Circle().fill(LiveStyle.color(e.event.kind)).frame(width: 6, height: 6)
            Text("\(e.event.client) · \(ActivityText.sentence(e.event))").lineLimit(1)
          }
          .font(.system(size: 10.5)).opacity(0.75)
        }
      }
      .frame(maxWidth: 380, alignment: .leading)
    }
  }
}

struct LiveLegend: View {
  var body: some View {
    HStack(spacing: 12) {
      dot(LiveStyle.read, L("lesen"))
      dot(LiveStyle.write, L("schreiben"))
      dot(LiveStyle.destructive, L("senden/löschen"))
      dot(LiveStyle.untrusted, L("Inhalte Dritter"))
    }
    .font(.system(size: 10)).opacity(0.7)
  }

  private func dot(_ c: Color, _ s: String) -> some View {
    HStack(spacing: 4) { Circle().fill(c).frame(width: 7, height: 7); Text(s) }
  }
}

/// Wartende Bestätigung mit Knöpfen; beantwortet denselben Dialog wie das Fenster von Mac MCP.
struct PendingCard: View {
  let pending: PendingConfirmation

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(L("\(pending.client) möchte:")).font(.caption).opacity(0.7)
      Text(pending.title).font(.system(size: 14, weight: .semibold))
      HStack {
        Button(L("Ablehnen")) { ConfirmServer.answer(allow: false) }
        Button(L("Erlauben")) { ConfirmServer.answer(allow: true) }.buttonStyle(.borderedProminent).tint(LiveStyle.write)
      }
      .controlSize(.small)
    }
    .padding(12)
    .background(RoundedRectangle(cornerRadius: 12).fill(.black.opacity(0.7)))
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(LiveStyle.write.opacity(0.8), lineWidth: 1))
  }
}
