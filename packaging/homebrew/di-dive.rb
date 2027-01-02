cask "di-dive" do
  version "0.10.0"
  # Placeholder SHA256 (64 zeros) — updated automatically from release SHA256SUMS-macos.txt on tagged releases via sync-package-manifests.js --from-release v0.10.0
  sha256 "0000000000000000000000000000000000000000000000000000000000000000"

  url "https://github.com/Yusufchy/di-dive/releases/download/v#{version}/DI-Dive-Universal.dmg",
      verified: "github.com/Yusufchy/di-dive/"
  name "DI Dive"
  desc "Open-source local desktop automation MCP server & AI command deck"
  homepage "https://digitalintelligence.review/didive"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on macos: ">= :ventura"

  app "DI Dive.app"
  binary "#{appdir}/DI Dive.app/Contents/MacOS/DI Dive", target: "di-dive"
  binary "#{appdir}/DI Dive.app/Contents/MacOS/DI Dive", target: "di-drive"

  uninstall quit: "review.digitalintelligence.didive"

  zap trash: [
    "~/.di-dive",
    "~/.di-drive",
    "~/Library/Application Support/DI Dive",
    "~/Library/Caches/review.digitalintelligence.didive",
    "~/Library/Logs/DI Dive",
    "~/Library/Preferences/review.digitalintelligence.didive.plist",
    "~/Library/Saved Application State/review.digitalintelligence.didive.savedState",
  ]

  caveats <<~EOS
    On first launch, DI Dive guides you through macOS privacy permissions:
      - Accessibility (AXUIElement inspection & actions)
      - Screen Recording (ScreenCaptureKit visual grounding fallback)
      - Microphone (optional English/Bengali voice commands)

    Node.js 18+ is used if a bundled runtime is not present in the release build.
  EOS
end
