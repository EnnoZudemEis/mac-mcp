// swift-tools-version:5.9
// Mac MCP: Menüleisten-App, EventKit-Helfer und stdio-Bridge.
// Bauen: swift build -c release --package-path app   (Paketierung: scripts/package-app.sh)
import PackageDescription

let package = Package(
  name: "MacMCP",
  platforms: [.macOS(.v14)],
  dependencies: [
    .package(url: "https://github.com/sparkle-project/Sparkle", from: "2.6.0"),
  ],
  targets: [
    .executableTarget(
      name: "MacMCP",
      dependencies: [.product(name: "Sparkle", package: "Sparkle")],
      path: "MacMCP",
      exclude: ["Info.plist", "MacMCP.entitlements", "AppIcon.icns", "Localizable.xcstrings", "en.lproj"],
      linkerSettings: [.unsafeFlags(["-Xlinker", "-rpath", "-Xlinker", "@executable_path/../Frameworks"])]
    ),
    .executableTarget(name: "mac-mcp-helper", path: "Helper"),
    .executableTarget(name: "mac-mcp-bridge", path: "Bridge"),
  ]
)
