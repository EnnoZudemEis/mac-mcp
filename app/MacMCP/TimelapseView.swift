import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

/// Ein abspielbarer Tag: Ereignisse mit vorab gelesenem Zeitstempel, Zeitbereich und Layout.
struct TimelapseDay {
  let day: Date
  let events: [(date: Date, event: ToolEvent)]
  let start: Date
  let end: Date
  let modules: [String]
  let clients: [String]
  let externals: [String]

  init(day: Date, events raw: [ToolEvent]) {
    self.day = day
    let sorted = raw.map { ($0.date, $0) }.sorted { $0.0 < $1.0 }
    events = sorted.map { (date: $0.0, event: $0.1) }
    let cal = Calendar.current
    let dayStart = cal.startOfDay(for: day)
    // Standard 6–22 Uhr, erweitert auf die tatsächlichen Ereignisse (volle Stunden).
    var from = dayStart.addingTimeInterval(6 * 3600), to = dayStart.addingTimeInterval(22 * 3600)
    if let first = sorted.first?.0, first < from { from = cal.dateInterval(of: .hour, for: first)?.start ?? first }
    if let last = sorted.last?.0, last > to { to = cal.dateInterval(of: .hour, for: last)?.end ?? last }
    start = from
    end = to
    var mods = LiveStyle.coreModules, cls: [String] = [], exts: [String] = []
    for (_, e) in sorted {
      if !mods.contains(e.module) { mods.append(e.module) }
      if !cls.contains(e.client) { cls.append(e.client) }
      if let x = e.ext, !exts.contains(x) { exts.append(x) }
    }
    modules = mods
    clients = cls
    externals = exts
  }

  var span: TimeInterval { max(3600, end.timeIntervalSince(start)) }
  /// Bereiche, die an diesem Tag vorkamen (Spuren), in der Reihenfolge des Orbits.
  var lanes: [String] { modules.filter { m in events.contains { $0.event.module == m } } }
}

/// K3 „Zeitraffer“: spielt einen Tag als Orbit-Szene ab, darunter die Spuren je Bereich mit Abspielkopf.
struct TimelapseView: View {
  @State private var days: [Date] = []
  @State private var data = TimelapseDay(day: Date(), events: [])
  @State private var playing = true
  @State private var speed = 1.0
  /// Abspielposition in Sekunden ab Beginn des Bereichs, und wann sie zuletzt gesetzt wurde.
  @State private var anchor: (position: TimeInterval, at: Date) = (0, Date())
  @State private var exportProgress: Double?
  @State private var exportMessage: String?

  /// Bei 1× läuft der ganze Bereich in 2 Minuten ab.
  static let baseDuration: TimeInterval = 120

  private var rate: Double { data.span / Self.baseDuration * speed }

  private func position(_ now: Date) -> TimeInterval {
    guard playing else { return anchor.position }
    let p = anchor.position + now.timeIntervalSince(anchor.at) * rate
    return p.truncatingRemainder(dividingBy: data.span)
  }

  var body: some View {
    ZStack(alignment: .top) {
      LiveStyle.background.ignoresSafeArea()
      LiveTimeline { now in
        TimelapseFrame(data: data, position: position(now), rate: rate, now: now, onSeek: { seek($0) })
      }
      controls
    }
    .foregroundStyle(.white)
    .onAppear(perform: reload)
  }

  private var controls: some View {
    HStack(spacing: 10) {
      Menu {
        ForEach(days, id: \.self) { d in
          Button(d.formatted(date: .complete, time: .omitted)) { load(d) }
        }
      } label: {
        Text(Calendar.current.isDateInToday(data.day) ? L("Heute") : data.day.formatted(date: .abbreviated, time: .omitted))
      }
      .menuStyle(.borderlessButton).fixedSize()
      Button { togglePlay() } label: { Image(systemName: playing ? "pause.fill" : "play.fill") }
        .buttonStyle(.borderless)
      Picker("", selection: Binding(get: { speed }, set: { setSpeed($0) })) {
        Text("1×").tag(1.0); Text("4×").tag(4.0); Text("16×").tag(16.0)
      }
      .pickerStyle(.segmented).labelsHidden().frame(width: 130)
      Spacer()
      if let p = exportProgress {
        ProgressView(value: p).frame(width: 90)
      } else if let m = exportMessage {
        Text(m).font(.caption).opacity(0.7)
      }
      Button(L("Als Video exportieren …")) { export() }
        .disabled(exportProgress != nil || data.events.isEmpty)
    }
    .controlSize(.small)
    .padding(.horizontal, 16).padding(.top, 30)
  }

  // MARK: Steuerung

  private func reload() {
    days = EventServer.availableDays()
    if days.isEmpty || !days.contains(where: { Calendar.current.isDateInToday($0) }) { days.insert(Date(), at: 0) }
    load(days.first ?? Date())
  }

  private func load(_ day: Date) {
    let events = Calendar.current.isDateInToday(day) ? LiveFeed.shared.today().map(\.event) : EventServer.loadDay(day)
    data = TimelapseDay(day: day, events: events)
    anchor = (0, Date())
  }

  private func togglePlay() {
    anchor = (position(Date()), Date())
    playing.toggle()
  }

  private func setSpeed(_ s: Double) {
    anchor = (position(Date()), Date())
    speed = s
  }

  func seek(_ fraction: Double) {
    anchor = (max(0, min(1, fraction)) * data.span, Date())
  }

  // MARK: Export

  /// Rendert den Tag mit der aktuellen Geschwindigkeit als H.264-Video (1280×720, 30 fps, höchstens 60 s).
  private func export() {
    let panel = NSSavePanel()
    panel.allowedContentTypes = [.mpeg4Movie]
    let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"
    panel.nameFieldStringValue = "Mac-MCP-Zeitraffer-\(f.string(from: data.day)).mp4"
    panel.directoryURL = FileManager.default.urls(for: .moviesDirectory, in: .userDomainMask).first
    guard panel.runModal() == .OK, let url = panel.url else { return }
    let snapshot = data, rate = self.rate
    exportMessage = nil
    exportProgress = 0
    Task { @MainActor in
      do {
        try await TimelapseExporter.export(snapshot, rate: rate, to: url) { exportProgress = $0 }
        exportMessage = L("Gespeichert")
        NSWorkspace.shared.activateFileViewerSelecting([url])
      } catch {
        exportMessage = error.localizedDescription
      }
      exportProgress = nil
    }
  }
}

/// Ein Bild des Zeitraffers: Orbit-Szene oben, Spuren unten. Wird live und beim Export gezeichnet.
struct TimelapseFrame: View {
  let data: TimelapseDay
  let position: TimeInterval
  let rate: Double
  let now: Date
  var onSeek: ((Double) -> Void)?

  private var playhead: Date { data.start.addingTimeInterval(position) }

  /// Ereignisse um den Abspielkopf als Kometen: Ankunftszeit so gewählt, dass das Alter dem Abstand in Abspielzeit entspricht.
  private var replay: [LiveEvent] {
    let window = OrbitPainter.cometDuration * rate
    let from = playhead.addingTimeInterval(-window)
    return data.events.lazy.filter { $0.date > from && $0.date <= playhead }.map { e in
      LiveEvent(event: e.event, date: e.date, arrived: now.addingTimeInterval(-playhead.timeIntervalSince(e.date) / rate))
    }
  }

  var body: some View {
    GeometryReader { g in
      VStack(spacing: 0) {
        Canvas { ctx, size in
          var painter = OrbitPainter(feed: LiveFeed.shared, status: LiveStatus(readOnly: false, paused: false, pending: nil),
                                     now: now, size: size, replay: replay)
          painter.layout = (data.modules, data.clients, data.externals)
          painter.draw(&ctx)
        }
        .frame(height: g.size.height * 0.62)
        .overlay(alignment: .bottomLeading) { counters.padding(14) }
        Canvas { ctx, size in drawLanes(&ctx, size: size) }
          .frame(height: g.size.height * 0.38)
          .contentShape(Rectangle())
          .gesture(DragGesture(minimumDistance: 0).onChanged { v in
            onSeek?(Double((v.location.x - laneLeft) / max(1, g.size.width - laneLeft - 20)))
          })
      }
    }
    .foregroundStyle(.white)
  }

  /// Gleicher linker Rand wie in drawLanes (für das Spulen mit der Maus).
  private var laneLeft: CGFloat {
    // Nach der längsten Spurbeschriftung (z. B. „Apple Intelligence“), ca. 5,8 pt pro Zeichen bei 9,5 pt.
    let widest = data.lanes.map { CGFloat(ActivityText.module($0).count) * 5.8 }.max() ?? 60
    return max(70, widest + 18)
  }

  private var counters: some View {
    let done = data.events.filter { $0.date <= playhead }
    let external = done.filter { $0.event.ext != nil }.count
    return HStack(spacing: 18) {
      VStack(alignment: .leading, spacing: 0) {
        Text(playhead.formatted(date: .omitted, time: .shortened)).font(.system(size: 26, weight: .semibold, design: .rounded)).monospacedDigit()
        Text(data.day.formatted(date: .abbreviated, time: .omitted)).font(.system(size: 10)).opacity(0.6)
      }
      counter("\(done.count)", L("Aufrufe"))
      counter("\(done.count - external)", L("auf dem Mac"))
      counter("\(external)", L("ins Internet"))
      counter("\(done.filter { $0.event.kind != "read" }.count)", L("Änderungen"))
    }
  }

  private func counter(_ v: String, _ label: String) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(v).font(.system(size: 17, weight: .semibold, design: .rounded)).monospacedDigit()
      Text(label).font(.system(size: 9.5)).opacity(0.55)
    }
  }

  private func drawLanes(_ ctx: inout GraphicsContext, size: CGSize) {
    let lanes = data.lanes
    let left: CGFloat = laneLeft, right: CGFloat = 20, top: CGFloat = 10, bottom: CGFloat = 22
    let width = size.width - left - right
    let laneH = (size.height - top - bottom) / CGFloat(max(lanes.count, 1))
    func x(_ d: Date) -> CGFloat { left + width * CGFloat(d.timeIntervalSince(data.start) / data.span) }

    // Stundenraster
    let cal = Calendar.current
    var hour = cal.dateInterval(of: .hour, for: data.start)?.start ?? data.start
    while hour <= data.end {
      let hx = x(hour)
      ctx.stroke(Path { $0.move(to: CGPoint(x: hx, y: top)); $0.addLine(to: CGPoint(x: hx, y: size.height - bottom)) },
                 with: .color(.white.opacity(0.06)), lineWidth: 1)
      ctx.draw(ctx.resolve(Text(hour.formatted(.dateTime.hour())).font(.system(size: 9)).foregroundColor(.white.opacity(0.4))),
               at: CGPoint(x: hx, y: size.height - 10))
      hour = hour.addingTimeInterval(3600)
    }
    for (i, m) in lanes.enumerated() {
      let y = top + laneH * (CGFloat(i) + 0.5)
      ctx.draw(ctx.resolve(Text(ActivityText.module(m)).font(.system(size: 9.5)).foregroundColor(.white.opacity(0.55))),
               at: CGPoint(x: left - 8, y: y), anchor: .trailing)
      ctx.stroke(Path { $0.move(to: CGPoint(x: left, y: y)); $0.addLine(to: CGPoint(x: left + width, y: y)) },
                 with: .color(.white.opacity(0.05)), lineWidth: 1)
    }
    let ph = x(playhead)
    ctx.drawLayer { l in
      l.blendMode = .plusLighter
      for e in data.events {
        guard let i = lanes.firstIndex(of: e.event.module) else { continue }
        let y = top + laneH * (CGFloat(i) + 0.5)
        let ex = x(e.date)
        let past = e.date <= playhead
        let near = abs(ex - ph) < 6
        let r: CGFloat = (near ? 4 : 2.2) + min(2, LiveStyle.size(bytes: e.event.bytes) / 4)
        l.fill(Path(ellipseIn: CGRect(x: ex - r, y: y - r, width: r * 2, height: r * 2)),
               with: .color(LiveStyle.color(e.event.kind).opacity(past ? (near ? 1 : 0.75) : 0.18)))
      }
    }
    ctx.drawLayer { l in
      l.addFilter(.blur(radius: 4))
      l.stroke(Path { $0.move(to: CGPoint(x: ph, y: top)); $0.addLine(to: CGPoint(x: ph, y: size.height - bottom)) },
               with: .color(LiveStyle.read.opacity(0.8)), lineWidth: 3)
    }
    ctx.stroke(Path { $0.move(to: CGPoint(x: ph, y: top)); $0.addLine(to: CGPoint(x: ph, y: size.height - bottom)) },
               with: .color(.white), lineWidth: 1)
  }
}

/// Schreibt den Zeitraffer als Video (AVAssetWriter, Bilder über ImageRenderer).
enum TimelapseExporter {
  static let size = CGSize(width: 1280, height: 720)
  static let fps: Int32 = 30

  @MainActor
  static func export(_ data: TimelapseDay, rate: Double, to url: URL, progress: (Double) -> Void) async throws {
    try? FileManager.default.removeItem(at: url)
    let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: Int(size.width), AVVideoHeightKey: Int(size.height),
    ])
    input.expectsMediaDataInRealTime = false
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB,
      kCVPixelBufferWidthKey as String: Int(size.width), kCVPixelBufferHeightKey as String: Int(size.height),
    ])
    writer.add(input)
    guard writer.startWriting() else { throw writer.error ?? CocoaError(.fileWriteUnknown) }
    writer.startSession(atSourceTime: .zero)

    let seconds = min(60, data.span / rate)
    let frames = Int(seconds * Double(fps))
    let clockStart = Date(timeIntervalSinceReferenceDate: 0)
    for i in 0..<frames {
      let t = Double(i) / Double(fps)
      let frame = TimelapseFrame(data: data, position: t * rate, rate: rate, now: clockStart.addingTimeInterval(t))
        .frame(width: size.width, height: size.height)
        .background(LiveStyle.background)
        .environment(\.colorScheme, .dark)
      let renderer = ImageRenderer(content: frame)
      renderer.proposedSize = ProposedViewSize(size)
      guard let image = renderer.cgImage, let pool = adaptor.pixelBufferPool else { continue }
      var buffer: CVPixelBuffer?
      CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer)
      guard let buffer else { continue }
      CVPixelBufferLockBaseAddress(buffer, [])
      if let cg = CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: Int(size.width), height: Int(size.height),
                            bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
                            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue) {
        cg.draw(image, in: CGRect(origin: .zero, size: size))
      }
      CVPixelBufferUnlockBaseAddress(buffer, [])
      while !input.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 5_000_000) }
      adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: fps))
      if i % 10 == 0 {
        progress(Double(i) / Double(frames))
        await Task.yield()
      }
    }
    input.markAsFinished()
    await writer.finishWriting()
    if writer.status != .completed { throw writer.error ?? CocoaError(.fileWriteUnknown) }
  }
}
