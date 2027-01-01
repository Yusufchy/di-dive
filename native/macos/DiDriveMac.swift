// DI Drive Native macOS Engine (v0.1.0)
// Compiled with macOS built-in `swiftc` (Swift 5.9+, Universal2 arm64 + x86_64, zero external dependencies).
// Wire-protocol compatible with `native/windows/DiDriveNative.cs`:
//   Request  : {"id":"1","method":"ui_tree","params":{...}}
//   Response : {"id":"1","ok":true,"result":{...}} | {"id":"1","ok":false,"error":"..."}
//   Events   : {"event":"ready"|"kill_switch"|"safety_paused","data":{...}}
//
// Frameworks: Foundation, AppKit, ApplicationServices (AXUIElement), CoreGraphics (CGEvent/CGEventTap),
//             Carbon.HIToolbox, Vision (VNRecognizeTextRequest), CoreMedia, AVFoundation,
//             ScreenCaptureKit (weak-linked: SCStream audio macOS 13+, SCScreenshotManager macOS 14+).

import Foundation
import AppKit
import ApplicationServices
import CoreGraphics
import Carbon.HIToolbox
import Vision
import CoreImage
import CoreMedia
import AVFoundation
#if canImport(ScreenCaptureKit)
import ScreenCaptureKit
#endif

// MARK: - Constants & Shared Tags

private let kEngineVersion = "0.1.0"
private let kKillSwitchHotkeyLabel = "Ctrl+Opt+Shift+P"
private let kDiDriveSyntheticTag: Int64 = 0x4449_4452_4956_4501 // "DIDRIVE\x01"
private let kTakeoverDeviationPx: Double = 80.0
private let kDoubleEscWindowSec: TimeInterval = 0.45

// MARK: - Thread-Safe JSON Stdout Emitter

private final class WireEmitter {
    static let shared = WireEmitter()
    private let queue = DispatchQueue(label: "com.didrive.mac.stdout")

    func emitRaw(_ object: [String: Any]) {
        queue.sync {
            guard JSONSerialization.isValidJSONObject(object),
                  let data = try? JSONSerialization.data(withJSONObject: object, options: []),
                  var line = String(data: data, encoding: .utf8) else {
                return
            }
            line.append("\n")
            if let outData = line.data(using: .utf8) {
                FileHandle.standardOutput.write(outData)
            }
        }
    }

    func emitEvent(_ name: String, data: [String: Any]) {
        emitRaw([
            "event": name,
            "data": data
        ])
    }

    func emitOk(id: String?, result: Any?) {
        var payload: [String: Any] = ["ok": true]
        if let id = id { payload["id"] = id } else { payload["id"] = NSNull() }
        if let result = result { payload["result"] = result } else { payload["result"] = NSNull() }
        emitRaw(payload)
    }

    func emitError(id: String?, error: String) {
        var payload: [String: Any] = [
            "ok": false,
            "error": error
        ]
        if let id = id { payload["id"] = id } else { payload["id"] = NSNull() }
        emitRaw(payload)
    }
}

// MARK: - Typed Error

private struct NativeError: Error, LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

// MARK: - Parameter Helpers

private func hasNonNullParam(_ d: [String: Any], _ key: String) -> Bool {
    guard let v = d[key], !(v is NSNull) else { return false }
    return true
}

private func dictParam(_ d: [String: Any], _ key: String) -> [String: Any] {
    return (d[key] as? [String: Any]) ?? [:]
}

private func strParam(_ d: [String: Any], _ key: String, _ def: String = "") -> String {
    guard let v = d[key], !(v is NSNull) else { return def }
    if let s = v as? String { return s }
    return String(describing: v)
}

private func intParam(_ d: [String: Any], _ key: String, _ def: Int = 0) -> Int {
    guard let v = d[key], !(v is NSNull) else { return def }
    if let i = v as? Int { return i }
    if let n = v as? NSNumber { return n.intValue }
    if let s = v as? String, let i = Int(s) { return i }
    if let s = v as? String, let dv = Double(s) { return Int(dv.rounded()) }
    return def
}

private func int64Param(_ d: [String: Any], _ key: String, _ def: Int64 = 0) -> Int64 {
    guard let v = d[key], !(v is NSNull) else { return def }
    if let i = v as? Int64 { return i }
    if let i = v as? Int { return Int64(i) }
    if let n = v as? NSNumber { return n.int64Value }
    if let s = v as? String, let i = Int64(s) { return i }
    return def
}

private func doubleParam(_ d: [String: Any], _ key: String, _ def: Double = 0.0) -> Double {
    guard let v = d[key], !(v is NSNull) else { return def }
    if let dv = v as? Double { return dv }
    if let n = v as? NSNumber { return n.doubleValue }
    if let s = v as? String, let dv = Double(s) { return dv }
    return def
}

private func boolParam(_ d: [String: Any], _ key: String, _ def: Bool = false) -> Bool {
    guard let v = d[key], !(v is NSNull) else { return def }
    if let b = v as? Bool { return b }
    if let n = v as? NSNumber { return n.boolValue }
    if let s = v as? String {
        let low = s.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        if low == "true" || low == "1" || low == "yes" { return true }
        if low == "false" || low == "0" || low == "no" { return false }
    }
    return def
}

private func isoNow() -> String {
    let fmt = ISO8601DateFormatter()
    fmt.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return fmt.string(from: Date())
}

// MARK: - AXUIElement Helpers

private struct RefEntry {
    let refId: String
    let element: AXUIElement
    let x: Int
    let y: Int
    let width: Int
    let height: Int
    let name: String
    let role: String
    let identifier: String
    let value: String
    let pid: pid_t
    let windowId: Int64
}

private func axCopyAttribute(_ el: AXUIElement, _ attr: String) -> CFTypeRef? {
    var val: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(el, attr as CFString, &val)
    if err == .success { return val }
    return nil
}

private func axString(_ el: AXUIElement, _ attr: String) -> String {
    guard let raw = axCopyAttribute(el, attr) else { return "" }
    if let s = raw as? String { return s }
    return ""
}

private func axBool(_ el: AXUIElement, _ attr: String, default def: Bool = false) -> Bool {
    guard let raw = axCopyAttribute(el, attr) else { return def }
    if let b = raw as? Bool { return b }
    if let n = raw as? NSNumber { return n.boolValue }
    return def
}

private func axChildren(_ el: AXUIElement) -> [AXUIElement] {
    guard let raw = axCopyAttribute(el, kAXChildrenAttribute),
          let arr = raw as? [Any] else {
        return []
    }
    var out: [AXUIElement] = []
    out.reserveCapacity(arr.count)
    for item in arr {
        let cf = item as CFTypeRef
        if CFGetTypeID(cf) == AXUIElementGetTypeID() {
            out.append(unsafeDowncast(cf, to: AXUIElement.self))
        }
    }
    return out
}

private func axBounds(_ el: AXUIElement) -> CGRect? {
    guard let posRaw = axCopyAttribute(el, kAXPositionAttribute),
          let sizeRaw = axCopyAttribute(el, kAXSizeAttribute),
          CFGetTypeID(posRaw) == AXValueGetTypeID(),
          CFGetTypeID(sizeRaw) == AXValueGetTypeID() else {
        return nil
    }
    var pt = CGPoint.zero
    var sz = CGSize.zero
    let posVal = unsafeDowncast(posRaw, to: AXValue.self)
    let sizeVal = unsafeDowncast(sizeRaw, to: AXValue.self)
    guard AXValueGetValue(posVal, .cgPoint, &pt),
          AXValueGetValue(sizeVal, .cgSize, &sz) else {
        return nil
    }
    return CGRect(origin: pt, size: sz)
}

private func axIsSettable(_ el: AXUIElement, _ attr: String) -> Bool {
    var settable: DarwinBoolean = false
    let err = AXUIElementIsAttributeSettable(el, attr as CFString, &settable)
    return err == .success && settable.boolValue
}

private func axActionNames(_ el: AXUIElement) -> [String] {
    var arr: CFArray?
    guard AXUIElementCopyActionNames(el, &arr) == .success, let list = arr as? [String] else {
        return []
    }
    return list
}

private func normalizeInlineText(_ s: String) -> String {
    let parts = s.components(separatedBy: CharacterSet.whitespacesAndNewlines).filter { !$0.isEmpty }
    return parts.joined(separator: " ")
}

private func truncateText(_ s: String, _ maxChars: Int) -> String {
    guard maxChars > 0, s.count > maxChars else { return s }
    return String(s.prefix(maxChars))
}

private func isInteractiveRole(_ role: String) -> Bool {
    switch role {
    case "AXButton", "AXTextField", "AXTextArea", "AXCheckBox", "AXComboBox",
         "AXLink", "AXMenuItem", "AXMenuButton", "AXMenuBarItem", "AXPopUpButton",
         "AXRadioButton", "AXSlider", "AXTab", "AXRow", "AXOutlineRow",
         "AXCell", "AXIncrementor", "AXSearchField", "AXSegmentedControl",
         "AXSwitch", "AXDisclosureTriangle", "AXWebArea":
        return true
    default:
        return false
    }
}

private func isTextContainerRole(_ role: String) -> Bool {
    switch role {
    case "AXRow", "AXGroup", "AXCell", "AXOutlineRow", "AXList", "AXUnknown", "AXWebArea":
        return true
    default:
        return false
    }
}

private func extractElementLabel(_ el: AXUIElement, role: String) -> (String, Bool) {
    let candidates = [
        axString(el, kAXTitleAttribute),
        axString(el, kAXDescriptionAttribute),
        axString(el, kAXHelpAttribute)
    ]
    for c in candidates {
        let trimmed = c.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty { return (trimmed, false) }
    }
    if role == "AXStaticText" {
        let v = normalizeInlineText(axString(el, kAXValueAttribute))
        if !v.isEmpty { return (v, false) }
    }
    if isTextContainerRole(role) {
        var collected: [String] = []
        var seen = Set<String>()
        var stack: [(AXUIElement, Int)] = [(el, 0)]
        var visited = 0
        let deadline = Date().addingTimeInterval(0.015)
        while let (node, depth) = stack.popLast(), visited < 20, Date() < deadline {
            visited += 1
            if depth > 0 {
                let nRole = axString(node, kAXRoleAttribute)
                if nRole == "AXStaticText" || nRole == "AXLink" || nRole == "AXTextField" {
                    let t = normalizeInlineText(
                        !axString(node, kAXTitleAttribute).isEmpty
                            ? axString(node, kAXTitleAttribute)
                            : axString(node, kAXValueAttribute)
                    )
                    if !t.isEmpty && !seen.contains(t) {
                        seen.insert(t)
                        collected.append(t)
                        if collected.joined(separator: " | ").count >= 280 { break }
                    }
                }
            }
            if depth < 4 {
                let kids = axChildren(node)
                for child in kids.prefix(12).reversed() {
                    stack.append((child, depth + 1))
                }
            }
        }
        if !collected.isEmpty {
            return (truncateText(collected.joined(separator: " | "), 280), true)
        }
    }
    return ("", false)
}

private func friendlyRoleName(_ axRole: String) -> String {
    if axRole.hasPrefix("AX") && axRole.count > 2 {
        return String(axRole.dropFirst(2))
    }
    return axRole.isEmpty ? "Unknown" : axRole
}

// MARK: - Key Code Mapping (Carbon HIToolbox)

private func resolveMacKey(_ token: String) throws -> (CGKeyCode, CGEventFlags?) {
    let k = token.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    switch k {
    case "cmd", "command", "meta", "super", "win":
        return (CGKeyCode(kVK_Command), .maskCommand)
    case "ctrl", "control":
        return (CGKeyCode(kVK_Control), .maskControl)
    case "alt", "opt", "option":
        return (CGKeyCode(kVK_Option), .maskAlternate)
    case "shift":
        return (CGKeyCode(kVK_Shift), .maskShift)
    case "fn":
        return (CGKeyCode(kVK_Function), .maskSecondaryFn)
    case "enter", "return": return (CGKeyCode(kVK_Return), nil)
    case "tab": return (CGKeyCode(kVK_Tab), nil)
    case "esc", "escape": return (CGKeyCode(kVK_Escape), nil)
    case "space": return (CGKeyCode(kVK_Space), nil)
    case "backspace", "bs": return (CGKeyCode(kVK_Delete), nil)
    case "delete", "del", "forwarddelete": return (CGKeyCode(kVK_ForwardDelete), nil)
    case "home": return (CGKeyCode(kVK_Home), nil)
    case "end": return (CGKeyCode(kVK_End), nil)
    case "pageup", "pgup": return (CGKeyCode(kVK_PageUp), nil)
    case "pagedown", "pgdn": return (CGKeyCode(kVK_PageDown), nil)
    case "left": return (CGKeyCode(kVK_LeftArrow), nil)
    case "right": return (CGKeyCode(kVK_RightArrow), nil)
    case "up": return (CGKeyCode(kVK_UpArrow), nil)
    case "down": return (CGKeyCode(kVK_DownArrow), nil)
    case "a": return (CGKeyCode(kVK_ANSI_A), nil)
    case "b": return (CGKeyCode(kVK_ANSI_B), nil)
    case "c": return (CGKeyCode(kVK_ANSI_C), nil)
    case "d": return (CGKeyCode(kVK_ANSI_D), nil)
    case "e": return (CGKeyCode(kVK_ANSI_E), nil)
    case "f": return (CGKeyCode(kVK_ANSI_F), nil)
    case "g": return (CGKeyCode(kVK_ANSI_G), nil)
    case "h": return (CGKeyCode(kVK_ANSI_H), nil)
    case "i": return (CGKeyCode(kVK_ANSI_I), nil)
    case "j": return (CGKeyCode(kVK_ANSI_J), nil)
    case "k": return (CGKeyCode(kVK_ANSI_K), nil)
    case "l": return (CGKeyCode(kVK_ANSI_L), nil)
    case "m": return (CGKeyCode(kVK_ANSI_M), nil)
    case "n": return (CGKeyCode(kVK_ANSI_N), nil)
    case "o": return (CGKeyCode(kVK_ANSI_O), nil)
    case "p": return (CGKeyCode(kVK_ANSI_P), nil)
    case "q": return (CGKeyCode(kVK_ANSI_Q), nil)
    case "r": return (CGKeyCode(kVK_ANSI_R), nil)
    case "s": return (CGKeyCode(kVK_ANSI_S), nil)
    case "t": return (CGKeyCode(kVK_ANSI_T), nil)
    case "u": return (CGKeyCode(kVK_ANSI_U), nil)
    case "v": return (CGKeyCode(kVK_ANSI_V), nil)
    case "w": return (CGKeyCode(kVK_ANSI_W), nil)
    case "x": return (CGKeyCode(kVK_ANSI_X), nil)
    case "y": return (CGKeyCode(kVK_ANSI_Y), nil)
    case "z": return (CGKeyCode(kVK_ANSI_Z), nil)
    case "0": return (CGKeyCode(kVK_ANSI_0), nil)
    case "1": return (CGKeyCode(kVK_ANSI_1), nil)
    case "2": return (CGKeyCode(kVK_ANSI_2), nil)
    case "3": return (CGKeyCode(kVK_ANSI_3), nil)
    case "4": return (CGKeyCode(kVK_ANSI_4), nil)
    case "5": return (CGKeyCode(kVK_ANSI_5), nil)
    case "6": return (CGKeyCode(kVK_ANSI_6), nil)
    case "7": return (CGKeyCode(kVK_ANSI_7), nil)
    case "8": return (CGKeyCode(kVK_ANSI_8), nil)
    case "9": return (CGKeyCode(kVK_ANSI_9), nil)
    case "minus", "-": return (CGKeyCode(kVK_ANSI_Minus), nil)
    case "equal", "=": return (CGKeyCode(kVK_ANSI_Equal), nil)
    case "leftbracket", "[": return (CGKeyCode(kVK_ANSI_LeftBracket), nil)
    case "rightbracket", "]": return (CGKeyCode(kVK_ANSI_RightBracket), nil)
    case "semicolon", ";": return (CGKeyCode(kVK_ANSI_Semicolon), nil)
    case "quote", "'": return (CGKeyCode(kVK_ANSI_Quote), nil)
    case "comma", ",": return (CGKeyCode(kVK_ANSI_Comma), nil)
    case "period", ".": return (CGKeyCode(kVK_ANSI_Period), nil)
    case "slash", "/": return (CGKeyCode(kVK_ANSI_Slash), nil)
    case "backslash", "\\": return (CGKeyCode(kVK_ANSI_Backslash), nil)
    case "grave", "`": return (CGKeyCode(kVK_ANSI_Grave), nil)
    case "f1": return (CGKeyCode(kVK_F1), nil)
    case "f2": return (CGKeyCode(kVK_F2), nil)
    case "f3": return (CGKeyCode(kVK_F3), nil)
    case "f4": return (CGKeyCode(kVK_F4), nil)
    case "f5": return (CGKeyCode(kVK_F5), nil)
    case "f6": return (CGKeyCode(kVK_F6), nil)
    case "f7": return (CGKeyCode(kVK_F7), nil)
    case "f8": return (CGKeyCode(kVK_F8), nil)
    case "f9": return (CGKeyCode(kVK_F9), nil)
    case "f10": return (CGKeyCode(kVK_F10), nil)
    case "f11": return (CGKeyCode(kVK_F11), nil)
    case "f12": return (CGKeyCode(kVK_F12), nil)
    case "f13": return (CGKeyCode(kVK_F13), nil)
    case "f14": return (CGKeyCode(kVK_F14), nil)
    case "f15": return (CGKeyCode(kVK_F15), nil)
    case "f16": return (CGKeyCode(kVK_F16), nil)
    case "f17": return (CGKeyCode(kVK_F17), nil)
    case "f18": return (CGKeyCode(kVK_F18), nil)
    case "f19": return (CGKeyCode(kVK_F19), nil)
    case "f20": return (CGKeyCode(kVK_F20), nil)
    default:
        throw NativeError("Unsupported macOS key token: \(token)")
    }
}

// MARK: - Physical Event Verification

private func isPhysicalCGEvent(_ event: CGEvent) -> Bool {
    let stateID = event.getIntegerValueField(.eventSourceStateID)
    let sourcePid = event.getIntegerValueField(.eventSourceUnixProcessID)
    let userData = event.getIntegerValueField(.eventSourceUserData)
    return stateID == Int64(CGEventSourceStateID.hidSystemState.rawValue)
        && sourcePid == 0
        && userData != kDiDriveSyntheticTag
}

// MARK: - Floating Non-Bypassable Physical Confirm Panel

private final class ConfirmPanelController: NSObject {
    private let titleText: String
    private let detailText: String
    private let riskTier: String
    private let timeoutMs: Int
    private let isSafetyTripped: () -> Bool

    private var panel: NSPanel?
    private var warningLabel: NSTextField?
    private var countdownLabel: NSTextField?
    private var timer: Timer?
    private var localMonitor: Any?
    private var confirmTap: CFMachPort?
    private var confirmTapSource: CFRunLoopSource?
    private let clockStart = Date()

    private var lastEventWasSynthetic = false
    private var lastMouseWasPhysical = false
    private var lastPhysicalClickAt: Date?
    private var lastKeyWasPhysical = false
    private var lastPhysicalApproveKeyAt: Date?

    var approved = false
    var physicalInputVerified = false
    var syntheticRejectedCount = 0
    var resultReason = "cancelled"
    var elapsedMs: Int64 = 0

    static weak var activeInstance: ConfirmPanelController?

    init(title: String, detail: String, riskTier: String, timeoutMs: Int, isSafetyTripped: @escaping () -> Bool) {
        self.titleText = title.isEmpty ? "Confirm sensitive action" : title
        self.detailText = detail.isEmpty ? "A privileged action requires your physical approval." : detail
        self.riskTier = riskTier.isEmpty ? "tier_c" : riskTier.lowercased()
        self.timeoutMs = max(3000, min(60000, timeoutMs))
        self.isSafetyTripped = isSafetyTripped
        super.init()
    }

    func runModal() {
        ConfirmPanelController.activeInstance = self
        defer {
            cleanup()
            if ConfirmPanelController.activeInstance === self {
                ConfirmPanelController.activeInstance = nil
            }
            elapsedMs = Int64(Date().timeIntervalSince(clockStart) * 1000.0)
        }

        let width: CGFloat = 468
        let height: CGFloat = 264
        let screenRect = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        let origin = NSPoint(
            x: screenRect.midX - width / 2,
            y: screenRect.midY - height / 2
        )

        let p = NSPanel(
            contentRect: NSRect(origin: origin, size: NSSize(width: width, height: height)),
            styleMask: [.titled, .nonactivatingPanel, .utilityWindow],
            backing: .buffered,
            defer: false
        )
        p.title = "DI Dive — Physical Approval Required"
        p.level = .floating
        p.isFloatingPanel = true
        p.hidesOnDeactivate = false
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        p.backgroundColor = NSColor(calibratedRed: 0.055, green: 0.082, blue: 0.137, alpha: 1.0)
        self.panel = p

        guard let content = p.contentView else {
            resultReason = "panel_unavailable"
            return
        }
        content.wantsLayer = true
        content.layer?.backgroundColor = NSColor(calibratedRed: 0.055, green: 0.082, blue: 0.137, alpha: 1.0).cgColor

        let badgeColor: NSColor
        if riskTier == "tier_b" || riskTier == "medium" {
            badgeColor = NSColor(calibratedRed: 0.96, green: 0.62, blue: 0.04, alpha: 1.0)
        } else if riskTier == "tier_a" || riskTier == "low" {
            badgeColor = NSColor(calibratedRed: 0.13, green: 0.83, blue: 0.93, alpha: 1.0)
        } else {
            badgeColor = NSColor(calibratedRed: 0.94, green: 0.27, blue: 0.27, alpha: 1.0)
        }

        let header = NSTextField(labelWithString: "DI Dive — Physical Approval Required")
        header.frame = NSRect(x: 18, y: height - 38, width: 320, height: 22)
        header.font = NSFont.boldSystemFont(ofSize: 12)
        header.textColor = NSColor(calibratedRed: 0.13, green: 0.83, blue: 0.93, alpha: 1.0)
        content.addSubview(header)

        let badge = NSTextField(labelWithString: riskTier.replacingOccurrences(of: "_", with: " ").uppercased())
        badge.frame = NSRect(x: width - 98, y: height - 38, width: 80, height: 20)
        badge.alignment = .center
        badge.font = NSFont.boldSystemFont(ofSize: 10)
        badge.textColor = badgeColor
        badge.wantsLayer = true
        badge.layer?.borderColor = badgeColor.cgColor
        badge.layer?.borderWidth = 1
        badge.layer?.cornerRadius = 4
        content.addSubview(badge)

        let titleLbl = NSTextField(wrappingLabelWithString: titleText)
        titleLbl.frame = NSRect(x: 18, y: height - 88, width: width - 36, height: 40)
        titleLbl.font = NSFont.boldSystemFont(ofSize: 14)
        titleLbl.textColor = .white
        content.addSubview(titleLbl)

        let detailLbl = NSTextField(wrappingLabelWithString: detailText)
        detailLbl.frame = NSRect(x: 18, y: height - 166, width: width - 36, height: 74)
        detailLbl.font = NSFont.systemFont(ofSize: 12)
        detailLbl.textColor = NSColor(calibratedRed: 0.80, green: 0.84, blue: 0.88, alpha: 1.0)
        content.addSubview(detailLbl)

        let warn = NSTextField(labelWithString: "Physical input guard active — synthetic clicks/keys blocked.")
        warn.frame = NSRect(x: 18, y: 62, width: width - 36, height: 18)
        warn.font = NSFont.systemFont(ofSize: 10.5)
        warn.textColor = NSColor(calibratedRed: 0.58, green: 0.64, blue: 0.72, alpha: 1.0)
        content.addSubview(warn)
        self.warningLabel = warn

        let cd = NSTextField(labelWithString: "Auto-cancel in \((timeoutMs + 999) / 1000)s")
        cd.frame = NSRect(x: 18, y: 20, width: 180, height: 26)
        cd.font = NSFont.systemFont(ofSize: 11)
        cd.textColor = NSColor(calibratedRed: 0.58, green: 0.64, blue: 0.72, alpha: 1.0)
        content.addSubview(cd)
        self.countdownLabel = cd

        let cancelBtn = NSButton(title: "Cancel (Esc)", target: self, action: #selector(handleCancel))
        cancelBtn.frame = NSRect(x: width - 252, y: 16, width: 108, height: 32)
        cancelBtn.bezelStyle = .rounded
        cancelBtn.keyEquivalent = "\u{1b}"
        content.addSubview(cancelBtn)

        let approveBtn = NSButton(title: "Approve (Enter)", target: self, action: #selector(handleApprove))
        approveBtn.frame = NSRect(x: width - 138, y: 16, width: 120, height: 32)
        approveBtn.bezelStyle = .rounded
        approveBtn.keyEquivalent = "\r"
        content.addSubview(approveBtn)

        installLocalEventMonitor()
        installTapGuard()

        let pollTimer = Timer(timeInterval: 0.15, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            let elapsed = Int(Date().timeIntervalSince(self.clockStart) * 1000.0)
            if self.isSafetyTripped() {
                self.approved = false
                self.physicalInputVerified = false
                self.resultReason = "kill_switch_tripped"
                NSApp.stopModal()
                return
            }
            if elapsed >= self.timeoutMs {
                self.approved = false
                self.physicalInputVerified = false
                self.resultReason = "timeout"
                NSApp.stopModal()
                return
            }
            let rem = max(0, Int(ceil(Double(self.timeoutMs - elapsed) / 1000.0)))
            self.countdownLabel?.stringValue = "Auto-cancel in \(rem)s"
        }
        RunLoop.main.add(pollTimer, forMode: .modalPanel)
        RunLoop.main.add(pollTimer, forMode: .common)
        self.timer = pollTimer

        p.center()
        p.makeKeyAndOrderFront(nil)
        if #available(macOS 14.0, *) {
            NSApp.activate()
        } else {
            NSApp.activate(ignoringOtherApps: true)
        }
        NSApp.runModal(for: p)
        p.orderOut(nil)
    }

    private func installLocalEventMonitor() {
        localMonitor = NSEvent.addLocalMonitorForEvents(
            matching: [.leftMouseDown, .leftMouseUp, .rightMouseDown, .keyDown]
        ) { [weak self] event in
            guard let self = self else { return event }
            guard let cgEvent = event.cgEvent else {
                self.recordSynthetic("missing_cgevent")
                return event.type == .leftMouseDown || event.type == .keyDown ? nil : event
            }
            if !isPhysicalCGEvent(cgEvent) {
                self.recordSynthetic("cgevent_source")
                if event.type == .leftMouseDown || event.type == .leftMouseUp {
                    return nil
                }
                if event.type == .keyDown && (event.keyCode == UInt16(kVK_Return) || event.keyCode == UInt16(kVK_Space)) {
                    return nil
                }
                return event
            }
            self.lastEventWasSynthetic = false
            if event.type == .leftMouseDown || event.type == .leftMouseUp {
                self.lastMouseWasPhysical = true
                self.lastPhysicalClickAt = Date()
            } else if event.type == .keyDown {
                self.lastKeyWasPhysical = true
                if event.keyCode == UInt16(kVK_Return) || event.keyCode == UInt16(kVK_Space) {
                    self.lastPhysicalApproveKeyAt = Date()
                }
            }
            return event
        }
    }

    private func installTapGuard() {
        let mask: CGEventMask =
            (1 << CGEventType.leftMouseDown.rawValue) |
            (1 << CGEventType.leftMouseUp.rawValue) |
            (1 << CGEventType.keyDown.rawValue)
        let callback: CGEventTapCallBack = { _, type, event, _ in
            guard let inst = ConfirmPanelController.activeInstance else {
                return Unmanaged.passUnretained(event)
            }
            if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                if let tap = inst.confirmTap { CGEvent.tapEnable(tap: tap, enable: true) }
                return Unmanaged.passUnretained(event)
            }
            if !isPhysicalCGEvent(event) {
                if type == .leftMouseDown || type == .leftMouseUp {
                    if let p = inst.panel {
                        let screenH = NSScreen.screens.first?.frame.height ?? 0
                        let appKitPt = NSPoint(x: event.location.x, y: screenH - event.location.y)
                        if p.frame.contains(appKitPt) {
                            inst.recordSynthetic("tap_mouse")
                            return nil
                        }
                    }
                } else if type == .keyDown {
                    let kc = event.getIntegerValueField(.keyboardEventKeycode)
                    if kc == Int64(kVK_Return) || kc == Int64(kVK_Space) {
                        inst.recordSynthetic("tap_key")
                        return nil
                    }
                }
            }
            return Unmanaged.passUnretained(event)
        }
        guard let tap = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: mask,
            callback: callback,
            userInfo: nil
        ) else {
            return
        }
        confirmTap = tap
        let src = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
        confirmTapSource = src
        CFRunLoopAddSource(CFRunLoopGetMain(), src, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
    }

    private func recordSynthetic(_ source: String) {
        syntheticRejectedCount += 1
        lastEventWasSynthetic = true
        lastMouseWasPhysical = false
        lastKeyWasPhysical = false
        let count = syntheticRejectedCount
        DispatchQueue.main.async { [weak self] in
            self?.warningLabel?.textColor = NSColor(calibratedRed: 0.98, green: 0.75, blue: 0.14, alpha: 1.0)
            self?.warningLabel?.stringValue = "Blocked synthetic input (\(count), \(source)) — use real mouse/key!"
        }
    }

    private func isRecentPhysicalApproval() -> Bool {
        if lastEventWasSynthetic { return false }
        let now = Date()
        let mouseOk = lastMouseWasPhysical && (lastPhysicalClickAt.map { now.timeIntervalSince($0) <= 1.5 } ?? false)
        let keyOk = lastKeyWasPhysical && (lastPhysicalApproveKeyAt.map { now.timeIntervalSince($0) <= 1.5 } ?? false)
        return mouseOk || keyOk
    }

    @objc private func handleApprove() {
        guard isRecentPhysicalApproval() else {
            recordSynthetic("unverified_approve")
            return
        }
        approved = true
        physicalInputVerified = true
        resultReason = "physical_approved"
        NSApp.stopModal()
    }

    @objc private func handleCancel() {
        approved = false
        physicalInputVerified = isRecentPhysicalApproval()
        resultReason = "user_cancelled"
        NSApp.stopModal()
    }

    private func cleanup() {
        timer?.invalidate()
        timer = nil
        if let monitor = localMonitor {
            NSEvent.removeMonitor(monitor)
            localMonitor = nil
        }
        if let tap = confirmTap {
            CGEvent.tapEnable(tap: tap, enable: false)
            if let src = confirmTapSource {
                CFRunLoopRemoveSource(CFRunLoopGetMain(), src, .commonModes)
            }
            confirmTap = nil
            confirmTapSource = nil
        }
    }
}

// MARK: - Thread-Safe Async Callback Waiter & Shared Capture/Clipboard Types

private final class LockedCallbackWaiter<Value>: @unchecked Sendable {
    private let lock = NSLock()
    private let semaphore = DispatchSemaphore(value: 0)
    private var completed = false
    private var value: Value?
    private var callbackError: Error?

    func complete(value: Value? = nil, error: Error? = nil) {
        lock.lock()
        if completed {
            lock.unlock()
            return
        }
        self.value = value
        self.callbackError = error
        self.completed = true
        lock.unlock()
        semaphore.signal()
    }

    func wait(timeoutSec: TimeInterval, timeoutMessage: String) throws -> (Value?, Error?) {
        let waitRes = semaphore.wait(timeout: .now() + timeoutSec)
        lock.lock()
        if waitRes == .timedOut {
            completed = true
            lock.unlock()
            throw NativeError(timeoutMessage)
        }
        let outValue = value
        let outError = callbackError
        completed = true
        lock.unlock()
        return (outValue, outError)
    }
}

private struct ClipboardItemSnapshot {
    let representations: [(type: NSPasteboard.PasteboardType, data: Data)]
}

private struct ClipboardSnapshot {
    let id: String
    let capturedAt: Date
    let initialChangeCount: Int
    var expectedChangeCount: Int
    let items: [ClipboardItemSnapshot]
    let plainText: String
    let totalBytes: Int
    let types: [String]
}

private struct ScreenCaptureResult {
    let image: CGImage
    let originX: Int
    let originY: Int
    let width: Int
    let height: Int
    let targetKey: String
    let captureEngine: String
    let captureMs: Int64
    let window: [String: Any]
}

// MARK: - ScreenCaptureKit Helpers (macOS 13+ Audio Stream & macOS 14+ Screenshot)

#if canImport(ScreenCaptureKit)
@available(macOS 13.0, *)
private final class AudioCaptureDelegate: NSObject, SCStreamOutput, SCStreamDelegate {
    private let lock = NSLock()
    var monoSamples: [Float] = []
    var srcSampleRate: Double = 48000.0
    var streamError: Error?

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sampleBuffer.isValid,
              let fmtDesc = CMSampleBufferGetFormatDescription(sampleBuffer),
              let asbdPtr = CMAudioFormatDescriptionGetStreamBasicDescription(fmtDesc) else {
            return
        }
        let asbd = asbdPtr.pointee
        let channels = max(1, Int(asbd.mChannelsPerFrame))
        let isFloat = (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0
        let isNonInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
        let bits = Int(asbd.mBitsPerChannel)
        let frameCount = CMSampleBufferGetNumSamples(sampleBuffer)
        if frameCount <= 0 { return }

        var sizeNeeded: Int = 0
        let queryStatus = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer,
            bufferListSizeNeededOut: &sizeNeeded,
            bufferListOut: nil,
            bufferListSize: 0,
            blockBufferAllocator: nil,
            blockBufferMemoryAllocator: nil,
            flags: 0,
            blockBufferOut: nil
        )
        guard queryStatus == noErr, sizeNeeded > 0 else { return }

        let rawMem = UnsafeMutableRawPointer.allocate(
            byteCount: sizeNeeded,
            alignment: MemoryLayout<AudioBufferList>.alignment
        )
        defer { rawMem.deallocate() }
        let ablPtr = rawMem.bindMemory(to: AudioBufferList.self, capacity: 1)
        var blockBuffer: CMBlockBuffer?
        let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
            sampleBuffer,
            bufferListSizeNeededOut: nil,
            bufferListOut: ablPtr,
            bufferListSize: sizeNeeded,
            blockBufferAllocator: nil,
            blockBufferMemoryAllocator: nil,
            flags: UInt32(kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment),
            blockBufferOut: &blockBuffer
        )
        guard status == noErr else { return }

        let buffers = UnsafeMutableAudioBufferListPointer(ablPtr)
        var chunk = [Float](repeating: 0.0, count: frameCount)

        if isNonInterleaved {
            let activeCh = min(channels, buffers.count)
            for c in 0..<activeCh {
                guard let mData = buffers[c].mData else { continue }
                if isFloat && bits == 32 {
                    let fp = mData.assumingMemoryBound(to: Float.self)
                    let available = Int(buffers[c].mDataByteSize) / 4
                    for f in 0..<min(frameCount, available) {
                        let s = fp[f].isFinite ? fp[f] : 0.0
                        chunk[f] += s / Float(activeCh)
                    }
                } else if !isFloat && bits == 16 {
                    let sp = mData.assumingMemoryBound(to: Int16.self)
                    let available = Int(buffers[c].mDataByteSize) / 2
                    for f in 0..<min(frameCount, available) {
                        chunk[f] += (Float(sp[f]) / 32768.0) / Float(activeCh)
                    }
                }
            }
        } else if let first = buffers.first, let mData = first.mData {
            if isFloat && bits == 32 {
                let fp = mData.assumingMemoryBound(to: Float.self)
                let totalFloats = Int(first.mDataByteSize) / 4
                for f in 0..<frameCount {
                    var sum: Float = 0.0
                    for c in 0..<channels {
                        let idx = f * channels + c
                        if idx < totalFloats {
                            let s = fp[idx]
                            sum += s.isFinite ? s : 0.0
                        }
                    }
                    chunk[f] = sum / Float(channels)
                }
            } else if !isFloat && bits == 16 {
                let sp = mData.assumingMemoryBound(to: Int16.self)
                let totalSamples = Int(first.mDataByteSize) / 2
                for f in 0..<frameCount {
                    var sum: Float = 0.0
                    for c in 0..<channels {
                        let idx = f * channels + c
                        if idx < totalSamples {
                            sum += Float(sp[idx]) / 32768.0
                        }
                    }
                    chunk[f] = sum / Float(channels)
                }
            }
        }

        lock.lock()
        if asbd.mSampleRate > 0 { srcSampleRate = asbd.mSampleRate }
        monoSamples.append(contentsOf: chunk)
        lock.unlock()
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        lock.lock()
        streamError = error
        lock.unlock()
    }

    func snapshot() -> ([Float], Double, Error?) {
        lock.lock()
        defer { lock.unlock() }
        return (monoSamples, srcSampleRate, streamError)
    }
}

@available(macOS 13.0, *)
private final class SingleFrameCaptureDelegate: NSObject, SCStreamOutput {
    private let semaphore = DispatchSemaphore(value: 0)
    private let lock = NSLock()
    private var captured: CGImage?
    private var completed = false
    private var inProgress = false

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sampleBuffer.isValid,
              let imageBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
            return
        }
        lock.lock()
        if completed || inProgress {
            lock.unlock()
            return
        }
        inProgress = true
        lock.unlock()

        let ciImage = CIImage(cvPixelBuffer: imageBuffer)
        let ctx = CIContext(options: nil)
        let rect = CGRect(x: 0, y: 0, width: CVPixelBufferGetWidth(imageBuffer), height: CVPixelBufferGetHeight(imageBuffer))
        let img = ctx.createCGImage(ciImage, from: rect)

        lock.lock()
        if completed {
            lock.unlock()
            return
        }
        captured = img
        completed = true
        lock.unlock()
        semaphore.signal()
    }

    func waitForImage(timeoutSec: TimeInterval = 3.0) throws -> CGImage {
        let waitRes = semaphore.wait(timeout: .now() + timeoutSec)
        lock.lock()
        if waitRes == .timedOut {
            completed = true
            lock.unlock()
            throw NativeError("ScreenCaptureKit SCStream single-frame capture timed out after \(Int(timeoutSec.rounded()))s.")
        }
        let img = captured
        completed = true
        lock.unlock()
        guard let finalImg = img else {
            throw NativeError("ScreenCaptureKit SCStream returned an empty frame.")
        }
        return finalImg
    }
}
#endif

// MARK: - Core Daemon

private final class DiDriveDaemon {
    static let shared = DiDriveDaemon()

    private let stateLock = NSLock()
    private let cacheLock = NSLock()
    private let eventSource = CGEventSource(stateID: .privateState)

    private var paused = false
    private var killSwitchLatched = false
    private var pauseReason = ""

    private var refCache: [String: RefEntry] = [:]
    private var tileHashes: [String: [UInt64]] = [:]
    private var clipboardSnapshots: [String: ClipboardSnapshot] = [:]
    private var clipboardSnapshotOrder: [String] = []

    private func runOnMain(_ work: () -> Void) {
        if Thread.isMainThread {
            work()
        } else {
            DispatchQueue.main.sync(execute: work)
        }
    }

    // Event tap & takeover monitoring
    private var eventTap: CFMachPort?
    private var eventTapSource: CFRunLoopSource?
    private var eventTapActive = false
    private var lastEscAt: Date?

    private var isProgrammaticMove = false
    private var expectedMovePos = CGPoint.zero
    private var humanTakeoverDetected = false
    private var humanTakeoverDetail = ""

    // MARK: State Persistence

    private func resolveStateDir() -> URL {
        if let env = ProcessInfo.processInfo.environment["DI_DIVE_STATE_DIR"] ?? ProcessInfo.processInfo.environment["DI_DRIVE_STATE_DIR"],
           !env.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return URL(fileURLWithPath: env, isDirectory: true)
        }
        let primary = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".di-dive", isDirectory: true)
        let legacy = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".di-drive", isDirectory: true)
        if !FileManager.default.fileExists(atPath: primary.path) && FileManager.default.fileExists(atPath: legacy.path) {
            return legacy
        }
        return primary
    }

    private func safetyStateURL() -> URL {
        return resolveStateDir().appendingPathComponent("safety-state.json")
    }

    private func syncSharedSafetyState() {
        let url = safetyStateURL()
        guard let data = try? Data(contentsOf: url),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return
        }
        stateLock.lock()
        if let p = obj["paused"] as? Bool { paused = p }
        if let k = obj["killSwitchLatched"] as? Bool { killSwitchLatched = k }
        if let r = obj["pauseReason"] as? String { pauseReason = r }
        stateLock.unlock()
    }

    private func persistSharedSafetyState() {
        let dir = resolveStateDir()
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        stateLock.lock()
        let payload: [String: Any] = [
            "paused": paused,
            "killSwitchLatched": killSwitchLatched,
            "pauseReason": pauseReason,
            "updatedAt": isoNow()
        ]
        stateLock.unlock()
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []) else { return }
        let target = safetyStateURL()
        let tmp = dir.appendingPathComponent("safety-state.tmp.\(getpid()).json")
        do {
            try data.write(to: tmp, options: .atomic)
            _ = try? FileManager.default.removeItem(at: target)
            try FileManager.default.moveItem(at: tmp, to: target)
        } catch {
            try? FileManager.default.removeItem(at: tmp)
        }
    }

    private func ensureNotKillSwitched() throws {
        syncSharedSafetyState()
        stateLock.lock()
        let latched = killSwitchLatched
        let reason = pauseReason
        stateLock.unlock()
        if latched {
            throw NativeError("[HARD KILL SWITCH OFF] DI Drive is turned OFF (\(reason)). Turn DI Drive back ON in the HUD to resume.")
        }
    }

    private func ensureNotPaused() throws {
        syncSharedSafetyState()
        stateLock.lock()
        let latched = killSwitchLatched
        let isPaused = paused
        let reason = pauseReason
        stateLock.unlock()
        if latched {
            throw NativeError("[HARD KILL SWITCH OFF] DI Drive is turned OFF (\(reason)). Turn DI Drive back ON in the HUD to resume.")
        }
        if isPaused {
            throw NativeError("DI Drive is currently PAUSED (\(reason)). Resume via desktop_safety(action='resume') or the HUD.")
        }
    }

    // MARK: Startup & Global CGEventTap

    func start() {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        syncSharedSafetyState()
        _ = installGlobalEventTap()

        let readyData: [String: Any] = [
            "platform": "darwin",
            "version": kEngineVersion,
            "pid": Int(getpid()),
            "virtualScreen": getVirtualScreenDict(),
            "killSwitchHotkey": kKillSwitchHotkeyLabel,
            "permissions": buildPermissionsSummary(promptAx: false, promptScreen: false, promptInput: false)
        ]
        WireEmitter.shared.emitEvent("ready", data: readyData)

        let ioQueue = DispatchQueue(label: "com.didrive.mac.stdin", qos: .userInitiated)
        ioQueue.async { [weak self] in
            while let line = readLine(strippingNewline: true) {
                let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty { continue }
                self?.handleLine(trimmed)
            }
            DispatchQueue.main.async {
                NSApp.terminate(nil)
            }
        }

        app.run()
    }

    private func installGlobalEventTap() -> Bool {
        stateLock.lock()
        let alreadyActive = eventTapActive && eventTap != nil
        stateLock.unlock()
        if alreadyActive { return true }

        let mask: CGEventMask =
            (1 << CGEventType.keyDown.rawValue) |
            (1 << CGEventType.mouseMoved.rawValue) |
            (1 << CGEventType.leftMouseDragged.rawValue) |
            (1 << CGEventType.leftMouseDown.rawValue) |
            (1 << CGEventType.rightMouseDown.rawValue)

        let callback: CGEventTapCallBack = { _, type, event, _ in
            let daemon = DiDriveDaemon.shared
            if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                daemon.stateLock.lock()
                let tap = daemon.eventTap
                daemon.stateLock.unlock()
                if let tap = tap { CGEvent.tapEnable(tap: tap, enable: true) }
                return Unmanaged.passUnretained(event)
            }
            if type == .keyDown {
                let keyCode = Int(event.getIntegerValueField(.keyboardEventKeycode))
                let isRepeat = event.getIntegerValueField(.keyboardEventAutorepeat) != 0
                let flags = event.flags
                let isKillChord = flags.contains(.maskControl)
                    && flags.contains(.maskAlternate)
                    && flags.contains(.maskShift)
                    && keyCode == kVK_ANSI_P
                if isKillChord && !isRepeat {
                    daemon.triggerKillSwitch(reason: "hotkey_ctrl_opt_shift_p")
                } else if keyCode == kVK_Escape && !isRepeat && isPhysicalCGEvent(event) {
                    let now = Date()
                    daemon.stateLock.lock()
                    let prev = daemon.lastEscAt
                    daemon.lastEscAt = now
                    daemon.stateLock.unlock()
                    if let prev = prev, now.timeIntervalSince(prev) <= kDoubleEscWindowSec {
                        daemon.triggerKillSwitch(reason: "double_escape")
                    }
                }
            } else if type == .mouseMoved || type == .leftMouseDragged {
                if isPhysicalCGEvent(event) {
                    daemon.stateLock.lock()
                    let moving = daemon.isProgrammaticMove
                    let expected = daemon.expectedMovePos
                    daemon.stateLock.unlock()
                    if moving {
                        let cur = event.location
                        let dev = hypot(cur.x - expected.x, cur.y - expected.y)
                        if dev > kTakeoverDeviationPx {
                            daemon.stateLock.lock()
                            daemon.humanTakeoverDetected = true
                            daemon.humanTakeoverDetail = "deviation=\(Int(dev.rounded()))"
                            daemon.stateLock.unlock()
                        }
                    }
                }
            }
            return Unmanaged.passUnretained(event)
        }

        var createdTap: CFMachPort?
        let attachBlock = {
            if let tap = CGEvent.tapCreate(
                tap: .cgSessionEventTap,
                place: .headInsertEventTap,
                options: .listenOnly,
                eventsOfInterest: mask,
                callback: callback,
                userInfo: nil
            ) {
                let src = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0)
                CFRunLoopAddSource(CFRunLoopGetMain(), src, .commonModes)
                CGEvent.tapEnable(tap: tap, enable: true)
                createdTap = tap
                self.stateLock.lock()
                self.eventTap = tap
                self.eventTapSource = src
                self.eventTapActive = true
                self.stateLock.unlock()
            } else {
                self.stateLock.lock()
                self.eventTapActive = false
                self.stateLock.unlock()
            }
        }
        if Thread.isMainThread {
            attachBlock()
        } else {
            DispatchQueue.main.sync(execute: attachBlock)
        }
        return createdTap != nil
    }

    private func triggerKillSwitch(reason: String) {
        stateLock.lock()
        paused = true
        killSwitchLatched = true
        pauseReason = reason
        stateLock.unlock()
        persistSharedSafetyState()
        WireEmitter.shared.emitEvent("kill_switch", data: [
            "paused": true,
            "killSwitchLatched": true,
            "reason": reason,
            "platform": "darwin",
            "ts": isoNow()
        ])
    }

    private func pauseOnHumanTakeover(detail: String) {
        stateLock.lock()
        paused = true
        pauseReason = "human_mouse_takeover"
        humanTakeoverDetected = false
        humanTakeoverDetail = ""
        let latched = killSwitchLatched
        stateLock.unlock()
        persistSharedSafetyState()
        WireEmitter.shared.emitEvent("safety_paused", data: [
            "paused": true,
            "killSwitchLatched": latched,
            "reason": "human_mouse_takeover",
            "detail": detail,
            "platform": "darwin",
            "ts": isoNow()
        ])
    }

    // MARK: JSON-RPC Line Handling & Dispatch

    private func handleLine(_ line: String) {
        var reqId: String?
        do {
            guard let data = line.data(using: .utf8),
                  let req = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return
            }
            if let rawId = req["id"], !(rawId is NSNull) {
                reqId = String(describing: rawId)
            }
            let method = strParam(req, "method")
            let params = dictParam(req, "params")
            let result = try dispatch(method: method, params: params)
            WireEmitter.shared.emitOk(id: reqId, result: result)
        } catch {
            WireEmitter.shared.emitError(id: reqId, error: error.localizedDescription)
        }
    }

    private func dispatch(method: String, params p: [String: Any]) throws -> Any {
        switch method {
        case "ping": return handlePing()
        case "safety": return handleSafety(p)
        case "check_permissions": return handleCheckPermissions(p)
        case "open_tcc_settings": return try handleOpenTccSettings(p)
        case "list_windows": return try handleListWindows(p)
        case "get_active_window": return getActiveWindowInfo() ?? NSNull()
        case "focus_window": return try handleFocusWindow(p)
        case "launch_app": return try handleLaunchApp(p)
        case "ui_tree": return try handleUiTree(p)
        case "find_elements": return try handleFindElements(p)
        case "invoke": return try handleInvoke(p)
        case "set_value": return try handleSetValue(p)
        case "select_file_dialog": return try handleSelectFileDialog(p)
        case "move": return try handleMove(p)
        case "click": return try handleClick(p)
        case "drag": return try handleDrag(p)
        case "type_text": return try handleTypeText(p)
        case "hotkey": return try handleHotkey(p)
        case "scroll": return try handleScroll(p)
        case "screenshot": return try handleScreenshot(p)
        case "clipboard": return try handleClipboard(p)
        case "request_confirm": return handleRequestConfirm(p)
        case "ocr_region": return try handleOcrRegion(p)
        case "capture_system_audio": return try handleCaptureSystemAudio(p)
        case "annotate":
            return [
                "ok": true,
                "supported": false,
                "platform": "darwin",
                "note": "Click-through annotation overlay pending Stage II Tauri HUD integration."
            ]
        case "dock_companion":
            return [
                "ok": true,
                "supported": false,
                "platform": "darwin",
                "note": "Companion dock pending Stage II Tauri menu-bar integration."
            ]
        default:
            throw NativeError("Unknown native method: \(method)")
        }
    }

    // MARK: Screen & Permission Helpers

    private func getVirtualScreenDict() -> [String: Any] {
        var displayCount: UInt32 = 0
        CGGetActiveDisplayList(0, nil, &displayCount)
        if displayCount == 0 {
            let main = CGDisplayBounds(CGMainDisplayID())
            return [
                "x": Int(main.origin.x),
                "y": Int(main.origin.y),
                "width": Int(main.size.width),
                "height": Int(main.size.height)
            ]
        }
        var displays = [CGDirectDisplayID](repeating: 0, count: Int(displayCount))
        CGGetActiveDisplayList(displayCount, &displays, &displayCount)
        var unionRect = CGDisplayBounds(displays[0])
        for id in displays.dropFirst() {
            unionRect = unionRect.union(CGDisplayBounds(id))
        }
        return [
            "x": Int(unionRect.origin.x.rounded()),
            "y": Int(unionRect.origin.y.rounded()),
            "width": max(1, Int(unionRect.size.width.rounded())),
            "height": max(1, Int(unionRect.size.height.rounded()))
        ]
    }

    private func currentCursorPos() -> CGPoint {
        return CGEvent(source: nil)?.location ?? .zero
    }

    private func tccSettingsUrls() -> [String: String] {
        return [
            "accessibility": "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
            "screenRecording": "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
            "inputMonitoring": "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"
        ]
    }

    private func buildPermissionsSummary(promptAx: Bool, promptScreen: Bool, promptInput: Bool) -> [String: Any] {
        let axKey = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        let axGranted = AXIsProcessTrustedWithOptions([axKey: promptAx] as CFDictionary)

        var screenGranted = CGPreflightScreenCaptureAccess()
        if promptScreen && !screenGranted {
            screenGranted = CGRequestScreenCaptureAccess()
        }

        var inputGranted = CGPreflightListenEventAccess()
        if promptInput && !inputGranted {
            inputGranted = CGRequestListenEventAccess()
        }

        if axGranted && inputGranted {
            _ = installGlobalEventTap()
        }
        stateLock.lock()
        let tapActive = eventTapActive
        stateLock.unlock()

        #if arch(arm64)
        let arch = "arm64"
        #elseif arch(x86_64)
        let arch = "x86_64"
        #else
        let arch = "unknown"
        #endif

        return [
            "accessibility": axGranted,
            "screenRecording": screenGranted,
            "inputMonitoring": inputGranted,
            "allGranted": axGranted && screenGranted && inputGranted,
            "eventTapActive": tapActive,
            "macOSVersion": ProcessInfo.processInfo.operatingSystemVersionString,
            "architecture": arch,
            "settingsUrls": tccSettingsUrls()
        ]
    }

    // MARK: Core Handlers — Ping / Safety / TCC

    private func handlePing() -> [String: Any] {
        syncSharedSafetyState()
        let pt = currentCursorPos()
        stateLock.lock()
        let isPaused = paused
        let latched = killSwitchLatched
        let reason = pauseReason
        stateLock.unlock()

        cacheLock.lock()
        let refCount = refCache.count
        cacheLock.unlock()

        return [
            "platform": "darwin",
            "version": kEngineVersion,
            "pid": Int(getpid()),
            "paused": isPaused,
            "killSwitchLatched": latched,
            "pauseReason": reason,
            "virtualScreen": getVirtualScreenDict(),
            "cursor": ["x": Int(pt.x.rounded()), "y": Int(pt.y.rounded())],
            "activeWindow": getActiveWindowInfo() ?? NSNull(),
            "cachedRefCount": refCount,
            "permissions": buildPermissionsSummary(promptAx: false, promptScreen: false, promptInput: false)
        ]
    }

    private func handleSafety(_ p: [String: Any]) -> [String: Any] {
        syncSharedSafetyState()
        let action = strParam(p, "action", "status").lowercased()
        stateLock.lock()
        if action == "kill" || action == "off" || action == "hard_stop" {
            paused = true
            killSwitchLatched = true
            pauseReason = strParam(p, "reason", "user_kill_switch")
        } else if action == "pause" {
            paused = true
            pauseReason = strParam(p, "reason", "manual_pause")
        } else if action == "resume" || action == "on" || action == "clear_kill_switch" {
            paused = false
            killSwitchLatched = false
            pauseReason = ""
            humanTakeoverDetected = false
            humanTakeoverDetail = ""
        }
        let isPaused = paused
        let latched = killSwitchLatched
        let reason = pauseReason
        stateLock.unlock()

        if action != "status" {
            persistSharedSafetyState()
        }
        let tapActive = installGlobalEventTap()
        return [
            "platform": "darwin",
            "paused": isPaused,
            "killSwitchLatched": latched,
            "pauseReason": reason,
            "killSwitchHotkey": kKillSwitchHotkeyLabel,
            "eventTapActive": tapActive
        ]
    }

    private func handleCheckPermissions(_ p: [String: Any]) -> [String: Any] {
        let promptAll = boolParam(p, "prompt", false)
        let promptAx = boolParam(p, "promptAccessibility", promptAll)
        let promptScreen = boolParam(p, "promptScreenRecording", promptAll)
        let promptInput = boolParam(p, "promptInputMonitoring", promptAll)
        return buildPermissionsSummary(promptAx: promptAx, promptScreen: promptScreen, promptInput: promptInput)
    }

    private func handleOpenTccSettings(_ p: [String: Any]) throws -> [String: Any] {
        let pane = strParam(p, "pane", strParam(p, "permission", "accessibility")).lowercased()
        let urlString: String
        switch pane {
        case "screen", "screen_recording", "screencapture", "privacy_screencapture":
            urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
        case "input", "input_monitoring", "listen_event", "privacy_listenevent":
            urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"
        case "privacy", "security":
            urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy"
        default:
            urlString = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
        }
        guard let url = URL(string: urlString) else {
            throw NativeError("Invalid TCC settings URL: \(urlString)")
        }
        var opened = false
        let openBlock = { opened = NSWorkspace.shared.open(url) }
        if Thread.isMainThread { openBlock() } else { DispatchQueue.main.sync(execute: openBlock) }
        return [
            "ok": opened,
            "opened": opened,
            "pane": pane,
            "url": urlString
        ]
    }

    // MARK: Window Enumeration & Focus

    private func displayScale(for rect: CGRect) -> Double {
        let mainH = NSScreen.screens.first?.frame.height ?? 0
        for screen in NSScreen.screens {
            let f = screen.frame
            let quartzFrame = CGRect(x: f.origin.x, y: mainH - f.origin.y - f.height, width: f.width, height: f.height)
            if quartzFrame.intersects(rect) {
                return Double(screen.backingScaleFactor)
            }
        }
        return Double(NSScreen.main?.backingScaleFactor ?? 1.0)
    }

    private func enumerateVisibleWindows() -> [[String: Any]] {
        let myPid = getpid()
        let frontPid = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1
        let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let rawList = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else {
            return []
        }

        var results: [[String: Any]] = []
        for dict in rawList {
            let layer = (dict[kCGWindowLayer as String] as? Int) ?? 0
            if layer != 0 { continue }
            guard let pidNum = dict[kCGWindowOwnerPID as String] as? NSNumber else { continue }
            let pid = pid_t(pidNum.int32Value)
            if pid == myPid { continue }

            let winId = (dict[kCGWindowNumber as String] as? NSNumber)?.int64Value ?? 0
            guard let boundsDict = dict[kCGWindowBounds as String] as? NSDictionary,
                  let rect = CGRect(dictionaryRepresentation: boundsDict) else {
                continue
            }
            if rect.width < 40 || rect.height < 24 { continue }

            let ownerName = (dict[kCGWindowOwnerName as String] as? String) ?? ""
            let windowTitle = (dict[kCGWindowName as String] as? String) ?? ""
            let title = windowTitle.isEmpty ? ownerName : windowTitle
            let scale = displayScale(for: rect)
            let dpi = Int((96.0 * scale).rounded())

            results.append([
                "hwnd": winId,
                "hwndHex": String(format: "0x%X", winId),
                "windowId": winId,
                "title": title,
                "processName": ownerName,
                "pid": Int(pid),
                "dpi": dpi,
                "dpiScale": (scale * 1000.0).rounded() / 1000.0,
                "isForeground": pid == frontPid,
                "isMinimized": false,
                "isMaximized": false,
                "bounds": [
                    "x": Int(rect.origin.x.rounded()),
                    "y": Int(rect.origin.y.rounded()),
                    "width": Int(rect.size.width.rounded()),
                    "height": Int(rect.size.height.rounded())
                ]
            ])
        }
        return results
    }

    private func getActiveWindowInfo() -> [String: Any]? {
        guard let front = NSWorkspace.shared.frontmostApplication else { return nil }
        let frontPid = front.processIdentifier
        let wins = enumerateVisibleWindows()
        if let match = wins.first(where: { ($0["pid"] as? Int) == Int(frontPid) }) {
            return match
        }
        return [
            "hwnd": 0,
            "hwndHex": "0x0",
            "windowId": 0,
            "title": front.localizedName ?? "",
            "processName": front.localizedName ?? "",
            "pid": Int(frontPid),
            "dpi": Int((96.0 * Double(NSScreen.main?.backingScaleFactor ?? 1.0)).rounded()),
            "dpiScale": Double(NSScreen.main?.backingScaleFactor ?? 1.0),
            "isForeground": true,
            "isMinimized": false,
            "isMaximized": false,
            "bounds": ["x": 0, "y": 0, "width": 0, "height": 0]
        ]
    }

    private func handleListWindows(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotKillSwitched()
        let filter = strParam(p, "filter").lowercased()
        var wins = enumerateVisibleWindows()
        if !filter.isEmpty {
            wins = wins.filter { w in
                let t = (w["title"] as? String ?? "").lowercased()
                let pn = (w["processName"] as? String ?? "").lowercased()
                return t.contains(filter) || pn.contains(filter)
            }
        }
        return [
            "count": wins.count,
            "windows": wins
        ]
    }

    private func resolveTargetWindow(_ p: [String: Any]) throws -> [String: Any] {
        let hwndVal = int64Param(p, "hwnd", int64Param(p, "windowId", 0))
        let titleContains = strParam(p, "titleContains", strParam(p, "title")).lowercased()
        let procFilter = strParam(p, "processName").lowercased()
        let wins = enumerateVisibleWindows()

        if hwndVal != 0 {
            if let match = wins.first(where: { ($0["hwnd"] as? Int64) == hwndVal }) {
                return match
            }
            if titleContains.isEmpty && procFilter.isEmpty {
                throw NativeError("Target window handle (windowId=\(hwndVal)) is no longer open. Call desktop_list_windows or omit hwnd.")
            }
        }

        if !titleContains.isEmpty || !procFilter.isEmpty {
            if let match = wins.first(where: { w in
                let t = (w["title"] as? String ?? "").lowercased()
                let pn = (w["processName"] as? String ?? "").lowercased()
                let okT = titleContains.isEmpty || t.contains(titleContains)
                let okP = procFilter.isEmpty || pn.contains(procFilter)
                return okT && okP
            }) {
                return match
            }
            throw NativeError("Window not found matching filter.")
        }

        if let active = getActiveWindowInfo() {
            return active
        }
        throw NativeError("No foreground or matching window available.")
    }

    private func findAxWindow(for pid: pid_t, titleHint: String = "") -> AXUIElement? {
        let appEl = AXUIElementCreateApplication(pid)
        if let rawWin = axCopyAttribute(appEl, kAXFocusedWindowAttribute),
           CFGetTypeID(rawWin) == AXUIElementGetTypeID() {
            let win = unsafeDowncast(rawWin, to: AXUIElement.self)
            if titleHint.isEmpty || axString(win, kAXTitleAttribute).lowercased().contains(titleHint.lowercased()) {
                return win
            }
        }
        if let rawArr = axCopyAttribute(appEl, kAXWindowsAttribute) as? [Any] {
            var firstWin: AXUIElement?
            for item in rawArr {
                let cf = item as CFTypeRef
                guard CFGetTypeID(cf) == AXUIElementGetTypeID() else { continue }
                let win = unsafeDowncast(cf, to: AXUIElement.self)
                if firstWin == nil { firstWin = win }
                if !titleHint.isEmpty && axString(win, kAXTitleAttribute).lowercased().contains(titleHint.lowercased()) {
                    return win
                }
            }
            return firstWin
        }
        return nil
    }

    private func setAxWindowFrame(_ win: AXUIElement, rect: CGRect) {
        var pt = rect.origin
        var sz = rect.size
        if let posVal = AXValueCreate(.cgPoint, &pt) {
            AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, posVal)
        }
        if let sizeVal = AXValueCreate(.cgSize, &sz) {
            AXUIElementSetAttributeValue(win, kAXSizeAttribute as CFString, sizeVal)
        }
    }

    private func activateApplication(pid: pid_t) -> Bool {
        guard let app = NSRunningApplication(processIdentifier: pid) else { return false }
        var ok = false
        if #available(macOS 14.0, *) {
            ok = app.activate()
        } else {
            ok = app.activate(options: [.activateIgnoringOtherApps])
        }
        for _ in 0..<15 {
            if NSWorkspace.shared.frontmostApplication?.processIdentifier == pid { return true }
            Thread.sleep(forTimeInterval: 0.02)
        }
        return ok || (NSWorkspace.shared.frontmostApplication?.processIdentifier == pid)
    }

    private func handleFocusWindow(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        let winInfo = try resolveTargetWindow(p)
        guard let pidInt = winInfo["pid"] as? Int else {
            throw NativeError("Target window has no valid PID.")
        }
        let pid = pid_t(pidInt)
        let action = strParam(p, "action", "focus").lowercased()
        let titleHint = strParam(p, "titleContains", winInfo["title"] as? String ?? "")
        let axWin = findAxWindow(for: pid, titleHint: titleHint)

        if action == "minimize" {
            if let axWin = axWin {
                AXUIElementSetAttributeValue(axWin, kAXMinimizedAttribute as CFString, kCFBooleanTrue)
            }
        } else if action == "close" {
            if let axWin = axWin,
               let closeRef = axCopyAttribute(axWin, kAXCloseButtonAttribute),
               CFGetTypeID(closeRef) == AXUIElementGetTypeID() {
                AXUIElementPerformAction(unsafeDowncast(closeRef, to: AXUIElement.self), kAXPressAction as CFString)
            }
        } else if action == "maximize" || action == "snap_left" || action == "snap_right" || action == "center" {
            let mainScreen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
            let primaryH = NSScreen.screens.first?.frame.height ?? mainScreen.height
            let quartzTop = primaryH - mainScreen.maxY
            let targetRect: CGRect
            if action == "maximize" {
                targetRect = CGRect(x: mainScreen.minX, y: quartzTop, width: mainScreen.width, height: mainScreen.height)
            } else if action == "snap_left" {
                targetRect = CGRect(x: mainScreen.minX, y: quartzTop, width: mainScreen.width / 2, height: mainScreen.height)
            } else if action == "snap_right" {
                targetRect = CGRect(x: mainScreen.minX + mainScreen.width / 2, y: quartzTop, width: mainScreen.width / 2, height: mainScreen.height)
            } else {
                let cw = mainScreen.width * 0.72
                let ch = mainScreen.height * 0.78
                targetRect = CGRect(
                    x: mainScreen.minX + (mainScreen.width - cw) / 2,
                    y: quartzTop + (mainScreen.height - ch) / 2,
                    width: cw,
                    height: ch
                )
            }
            if let axWin = axWin {
                AXUIElementSetAttributeValue(axWin, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
                setAxWindowFrame(axWin, rect: targetRect)
                AXUIElementSetAttributeValue(axWin, kAXMainAttribute as CFString, kCFBooleanTrue)
                AXUIElementPerformAction(axWin, kAXRaiseAction as CFString)
            }
            _ = activateApplication(pid: pid)
        } else {
            if let axWin = axWin {
                AXUIElementSetAttributeValue(axWin, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
                AXUIElementSetAttributeValue(axWin, kAXMainAttribute as CFString, kCFBooleanTrue)
                AXUIElementPerformAction(axWin, kAXRaiseAction as CFString)
            }
            _ = activateApplication(pid: pid)
        }

        let refreshed = enumerateVisibleWindows().first(where: { ($0["hwnd"] as? Int64) == (winInfo["hwnd"] as? Int64) }) ?? winInfo
        return [
            "action": action,
            "verified": action != "close",
            "window": refreshed
        ]
    }

    private func handleLaunchApp(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        let target = strParam(p, "target", strParam(p, "command"))
        if target.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw NativeError("Parameter 'target' is required.")
        }
        let argsStr = strParam(p, "arguments")

        if target.hasSuffix(".app") || target.hasPrefix("/Applications/") {
            let url = URL(fileURLWithPath: target)
            let cfg = NSWorkspace.OpenConfiguration()
            if !argsStr.isEmpty {
                cfg.arguments = argsStr.split(separator: " ").map(String.init)
            }
            let openWaiter = LockedCallbackWaiter<pid_t>()
            NSWorkspace.shared.openApplication(at: url, configuration: cfg) { app, err in
                openWaiter.complete(value: app?.processIdentifier ?? 0, error: err)
            }
            let (launchedPidOpt, openErr) = try openWaiter.wait(
                timeoutSec: 8.0,
                timeoutMessage: "NSWorkspace openApplication timed out after 8s for \(target)."
            )
            if let err = openErr { throw NativeError(err.localizedDescription) }
            return ["launched": true, "target": target, "pid": Int(launchedPidOpt ?? 0)]
        }

        if let url = URL(string: target), let scheme = url.scheme, scheme == "http" || scheme == "https" {
            let ok = NSWorkspace.shared.open(url)
            return ["launched": ok, "target": target, "pid": 0]
        }

        let proc = Process()
        if FileManager.default.isExecutableFile(atPath: target) {
            proc.executableURL = URL(fileURLWithPath: target)
            if !argsStr.isEmpty { proc.arguments = argsStr.split(separator: " ").map(String.init) }
        } else {
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
            var openArgs = ["-a", target]
            if !argsStr.isEmpty {
                openArgs.append("--args")
                openArgs.append(contentsOf: argsStr.split(separator: " ").map(String.init))
            }
            proc.arguments = openArgs
        }
        try proc.run()
        return [
            "launched": true,
            "target": target,
            "pid": Int(proc.processIdentifier)
        ]
    }

    // MARK: Accessibility Tree Traversal, Invoke & SetValue

    private func handleUiTree(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotKillSwitched()
        guard AXIsProcessTrusted() else {
            throw NativeError("macOS Accessibility permission is required for ui_tree. Call check_permissions / open_tcc_settings(pane='accessibility').")
        }
        let startTime = Date()
        let winInfo = try resolveTargetWindow(p)
        guard let pidInt = winInfo["pid"] as? Int else {
            throw NativeError("Resolved window has no PID.")
        }
        let pid = pid_t(pidInt)
        let winId = (winInfo["hwnd"] as? Int64) ?? 0
        let maxDepth = max(1, min(16, intParam(p, "maxDepth", 8)))
        let maxElements = max(10, min(400, intParam(p, "maxElements", 160)))
        let includeText = boolParam(p, "includeText", true)

        let root: AXUIElement = findAxWindow(for: pid, titleHint: strParam(p, "titleContains")) ?? AXUIElementCreateApplication(pid)

        var elements: [[String: Any]] = []
        var newCache: [String: RefEntry] = [:]
        var formatted = ""
        var refCounter = 0
        var deepTextRecovered = 0

        var stack: [(AXUIElement, Int)] = [(root, 0)]
        let deadline = startTime.addingTimeInterval(1.5)

        while let (el, depth) = stack.popLast(), elements.count < maxElements, Date() < deadline {
            let axRole = axString(el, kAXRoleAttribute)
            let roleName = friendlyRoleName(axRole)
            let interactive = isInteractiveRole(axRole)
            let enabled = axBool(el, kAXEnabledAttribute, default: true)
            let identifier = axString(el, kAXIdentifierAttribute)

            if let bounds = axBounds(el), bounds.width >= 2, bounds.height >= 2 {
                if interactive || (includeText && axRole == "AXStaticText") {
                    let (label, recovered) = extractElementLabel(el, role: axRole)
                    if recovered { deepTextRecovered += 1 }
                    if interactive || !label.isEmpty {
                        refCounter += 1
                        let refId = "u_\(refCounter)"
                        let val = interactive ? truncateText(axString(el, kAXValueAttribute), 160) : ""
                        let rx = Int(bounds.origin.x.rounded())
                        let ry = Int(bounds.origin.y.rounded())
                        let rw = Int(bounds.size.width.rounded())
                        let rh = Int(bounds.size.height.rounded())

                        newCache[refId] = RefEntry(
                            refId: refId,
                            element: el,
                            x: rx,
                            y: ry,
                            width: rw,
                            height: rh,
                            name: label,
                            role: roleName,
                            identifier: identifier,
                            value: val,
                            pid: pid,
                            windowId: winId
                        )

                        let nameCap = recovered ? 280 : 120
                        let fmtCap = recovered ? 160 : 72
                        elements.append([
                            "ref": refId,
                            "role": roleName,
                            "name": truncateText(label, nameCap),
                            "automationId": identifier,
                            "value": val,
                            "enabled": enabled,
                            "interactive": interactive,
                            "bounds": ["x": rx, "y": ry, "width": rw, "height": rh],
                            "center": ["x": rx + rw / 2, "y": ry + rh / 2]
                        ])

                        let shortName = label.count > fmtCap ? (String(label.prefix(fmtCap)) + "...") : label
                        formatted += "[\(refId)] \(roleName) \"\(shortName)\""
                        if !val.isEmpty {
                            formatted += " val=\"\(truncateText(val, 40))\""
                        }
                        formatted += " @(\(rx),\(ry),\(rw)x\(rh))\n"
                    }
                }
            }

            if depth < maxDepth {
                let kids = axChildren(el)
                for child in kids.prefix(120).reversed() {
                    stack.append((child, depth + 1))
                }
            }
        }

        cacheLock.lock()
        refCache = newCache
        cacheLock.unlock()

        let elapsedMs = Int64(Date().timeIntervalSince(startTime) * 1000.0)
        return [
            "window": winInfo,
            "elementCount": elements.count,
            "deepTextRecovered": deepTextRecovered,
            "elapsedMs": elapsedMs,
            "formattedTree": formatted,
            "elements": elements
        ]
    }

    private func handleFindElements(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotKillSwitched()
        cacheLock.lock()
        let isEmpty = refCache.isEmpty
        cacheLock.unlock()
        if boolParam(p, "refresh", true) || isEmpty {
            _ = try handleUiTree(p)
        }
        let query = strParam(p, "query", strParam(p, "name")).lowercased()
        let roleFilter = strParam(p, "role", strParam(p, "controlType")).lowercased()
        let autoIdFilter = strParam(p, "automationId").lowercased()

        var matches: [[String: Any]] = []
        cacheLock.lock()
        let entries = Array(refCache.values)
        cacheLock.unlock()

        for e in entries {
            let okQ = query.isEmpty || e.name.lowercased().contains(query) || e.value.lowercased().contains(query)
            let okR = roleFilter.isEmpty || e.role.lowercased().contains(roleFilter)
            let okA = autoIdFilter.isEmpty || e.identifier.lowercased().contains(autoIdFilter)
            if okQ && okR && okA {
                matches.append([
                    "ref": e.refId,
                    "role": e.role,
                    "name": e.name,
                    "automationId": e.identifier,
                    "value": e.value,
                    "center": ["x": e.x + e.width / 2, "y": e.y + e.height / 2],
                    "bounds": ["x": e.x, "y": e.y, "width": e.width, "height": e.height]
                ])
            }
        }
        return [
            "count": matches.count,
            "matches": matches
        ]
    }

    private func lookupRef(_ p: [String: Any]) throws -> RefEntry? {
        let refId = strParam(p, "ref")
        if !refId.isEmpty {
            cacheLock.lock()
            let entry = refCache[refId]
            cacheLock.unlock()
            if let entry = entry { return entry }
            throw NativeError("AX ref not found in cache: \(refId). Call desktop_ui_tree first.")
        }
        let query = strParam(p, "name", strParam(p, "query")).lowercased()
        if !query.isEmpty {
            cacheLock.lock()
            let isEmpty = refCache.isEmpty
            cacheLock.unlock()
            if isEmpty { _ = try handleUiTree(p) }
            cacheLock.lock()
            let entry = refCache.values.first(where: { $0.name.lowercased().contains(query) })
            cacheLock.unlock()
            if let entry = entry { return entry }
            throw NativeError("No AX element matched name: \(query)")
        }
        return nil
    }

    private func handleInvoke(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        guard let entry = try lookupRef(p) else {
            throw NativeError("Provide 'ref' or 'name' to invoke.")
        }
        let actions = axActionNames(entry.element)
        let preferred = [kAXPressAction, kAXConfirmAction, "AXOpen"]
        for action in preferred {
            if actions.contains(action) || action == kAXPressAction {
                let err = AXUIElementPerformAction(entry.element, action as CFString)
                if err == .success {
                    return [
                        "invoked": true,
                        "pointerMoved": false,
                        "pattern": action,
                        "ref": entry.refId,
                        "name": entry.name
                    ]
                }
            }
        }
        if boolParam(p, "fallbackClick", true) {
            _ = activateApplication(pid: entry.pid)
            let cx = entry.x + entry.width / 2
            let cy = entry.y + entry.height / 2
            _ = try handleClick([
                "x": cx,
                "y": cy,
                "smooth": boolParam(p, "smooth", true)
            ])
            return [
                "invoked": true,
                "pattern": "CoordinateClickFallback",
                "ref": entry.refId,
                "name": entry.name
            ]
        }
        throw NativeError("Target AX element does not support kAXPressAction.")
    }

    private func handleSetValue(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        guard let entry = try lookupRef(p) else {
            throw NativeError("Provide 'ref' or 'name' to set_value.")
        }
        let value = strParam(p, "value", strParam(p, "text"))
        var mode = "kAXValueAttribute"
        if axIsSettable(entry.element, kAXValueAttribute) {
            let err = AXUIElementSetAttributeValue(entry.element, kAXValueAttribute as CFString, value as CFString)
            if err != .success {
                throw NativeError("AXUIElementSetAttributeValue(kAXValueAttribute) failed (AXError \(err.rawValue)).")
            }
        } else {
            mode = "FocusAndCGEventFallback"
            _ = activateApplication(pid: entry.pid)
            AXUIElementSetAttributeValue(entry.element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
            Thread.sleep(forTimeInterval: 0.03)
            try sendKeyChord("cmd+a")
            Thread.sleep(forTimeInterval: 0.025)
            sendUnicodeText(value)
        }
        if boolParam(p, "submit", false) {
            try sendKeyChord("enter")
        }
        return [
            "updated": true,
            "pointerMoved": false,
            "mode": mode,
            "ref": entry.refId,
            "length": value.count
        ]
    }

    // MARK: Native File Dialog (NSOpenPanel / NSSavePanel)

    private func axAttachedSheets(of container: AXUIElement) -> [AXUIElement] {
        var sheets: [AXUIElement] = []
        // 1. Standard "AXSheets" attribute literal (macOS SDK has no named constant for this attribute)
        if let rawSheets = axCopyAttribute(container, "AXSheets") as? [Any] {
            for sItem in rawSheets {
                let scf = sItem as CFTypeRef
                if CFGetTypeID(scf) == AXUIElementGetTypeID() {
                    sheets.append(unsafeDowncast(scf, to: AXUIElement.self))
                }
            }
        }
        // 2. Direct kAXChildrenAttribute children with kAXRoleAttribute == kAXSheetRole
        //    (Required on macOS 15 Sequoia / macOS 26 Tahoe where modal sheets appear as AXSheet children)
        for child in axChildren(container) {
            if axString(child, kAXRoleAttribute) == kAXSheetRole {
                let alreadyFound = sheets.contains { CFEqual($0 as CFTypeRef, child as CFTypeRef) }
                if !alreadyFound {
                    sheets.append(child)
                }
            }
        }
        return sheets
    }

    private func findOpenFileSheet(titleFilter: String) -> (AXUIElement, pid_t)? {
        let lowerFilter = titleFilter.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        var candidates: [NSRunningApplication] = []
        if let front = NSWorkspace.shared.frontmostApplication { candidates.append(front) }
        for app in NSWorkspace.shared.runningApplications where app.activationPolicy == .regular && app.processIdentifier != candidates.first?.processIdentifier {
            candidates.append(app)
        }

        for app in candidates {
            let appEl = AXUIElementCreateApplication(app.processIdentifier)
            guard let wins = axCopyAttribute(appEl, kAXWindowsAttribute) as? [Any] else { continue }
            for item in wins {
                let cf = item as CFTypeRef
                guard CFGetTypeID(cf) == AXUIElementGetTypeID() else { continue }
                let win = unsafeDowncast(cf, to: AXUIElement.self)
                // Check attached sheets first via both "AXSheets" and direct AXSheet children
                for sheet in axAttachedSheets(of: win) {
                    if isLikelyFileDialog(sheet, titleFilter: lowerFilter) {
                        return (sheet, app.processIdentifier)
                    }
                }
                if isLikelyFileDialog(win, titleFilter: lowerFilter) {
                    return (win, app.processIdentifier)
                }
            }
        }
        return nil
    }

    private func isLikelyFileDialog(_ el: AXUIElement, titleFilter: String) -> Bool {
        let role = axString(el, kAXRoleAttribute)
        let subrole = axString(el, kAXSubroleAttribute)
        let title = axString(el, kAXTitleAttribute).lowercased()
        let identifier = axString(el, kAXIdentifierAttribute).lowercased()

        if !titleFilter.isEmpty && !title.contains(titleFilter) {
            return false
        }
        if identifier.contains("open-panel") || identifier.contains("save-panel") {
            return true
        }
        if role == kAXSheetRole || subrole == "AXDialog" || subrole == "AXStandardDialog" || title == "open" || title == "save" {
            // Confirm it has an Open/Save button or file browser outline
            return findButton(in: el, names: ["open", "save", "choose", "upload", "select"]) != nil
        }
        return false
    }

    private func findButton(in root: AXUIElement, names: [String]) -> AXUIElement? {
        var stack: [(AXUIElement, Int)] = [(root, 0)]
        var visited = 0
        while let (el, depth) = stack.popLast(), visited < 220 {
            visited += 1
            let role = axString(el, kAXRoleAttribute)
            if role == "AXButton" {
                let title = axString(el, kAXTitleAttribute).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                if names.contains(title) { return el }
            }
            if depth < 8 {
                for kid in axChildren(el).reversed() {
                    stack.append((kid, depth + 1))
                }
            }
        }
        return nil
    }

    private func findTextField(in root: AXUIElement, identifierContains: String = "") -> AXUIElement? {
        var stack: [(AXUIElement, Int)] = [(root, 0)]
        var visited = 0
        while let (el, depth) = stack.popLast(), visited < 220 {
            visited += 1
            let role = axString(el, kAXRoleAttribute)
            if role == "AXTextField" || role == "AXComboBox" {
                if identifierContains.isEmpty { return el }
                let id = axString(el, kAXIdentifierAttribute).lowercased()
                let desc = axString(el, kAXDescriptionAttribute).lowercased()
                if id.contains(identifierContains) || desc.contains(identifierContains) {
                    return el
                }
            }
            if depth < 8 {
                for kid in axChildren(el).reversed() {
                    stack.append((kid, depth + 1))
                }
            }
        }
        return nil
    }

    private func handleSelectFileDialog(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        let filePath = strParam(p, "filePath", strParam(p, "path"))
        if filePath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw NativeError("Parameter 'filePath' is required.")
        }
        let titleContains = strParam(p, "dialogTitleContains", strParam(p, "titleContains"))
        let confirm = boolParam(p, "confirm", true)

        guard let (dialogEl, pid) = findOpenFileSheet(titleFilter: titleContains) else {
            let suffix = titleContains.isEmpty ? "" : " matching '\(titleContains)'"
            throw NativeError("No visible macOS NSOpenPanel/NSSavePanel dialog found\(suffix).")
        }
        _ = activateApplication(pid: pid)
        Thread.sleep(forTimeInterval: 0.06)

        let dirPath = (filePath as NSString).deletingLastPathComponent
        let fileName = (filePath as NSString).lastPathComponent
        let isSavePanel = axString(dialogEl, kAXIdentifierAttribute).lowercased().contains("save-panel")
            || axString(dialogEl, kAXTitleAttribute).lowercased() == "save"

        var setMode = "GoToFolderShortcut"
        if isSavePanel, let nameField = findTextField(in: dialogEl, identifierContains: "saveas") ?? findTextField(in: dialogEl) {
            if !dirPath.isEmpty {
                try sendKeyChord("cmd+shift+g")
                Thread.sleep(forTimeInterval: 0.16)
                sendUnicodeText(dirPath)
                try sendKeyChord("enter")
                Thread.sleep(forTimeInterval: 0.16)
            }
            if axIsSettable(nameField, kAXValueAttribute) {
                AXUIElementSetAttributeValue(nameField, kAXValueAttribute as CFString, fileName as CFString)
                setMode = "AXValueAttribute"
            } else {
                AXUIElementSetAttributeValue(nameField, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                try sendKeyChord("cmd+a")
                sendUnicodeText(fileName)
                setMode = "FocusAndSendUnicode"
            }
        } else {
            // NSOpenPanel: Cmd+Shift+G accepts the full path directly
            try sendKeyChord("cmd+shift+g")
            Thread.sleep(forTimeInterval: 0.18)
            var goToField: AXUIElement?
            for sheet in axAttachedSheets(of: dialogEl) {
                if let field = findTextField(in: sheet) {
                    goToField = field
                    break
                }
            }
            if let pathInput = goToField {
                if axIsSettable(pathInput, kAXValueAttribute) {
                    AXUIElementSetAttributeValue(pathInput, kAXValueAttribute as CFString, filePath as CFString)
                    setMode = "AXGoToFolderField"
                } else {
                    AXUIElementSetAttributeValue(pathInput, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                    sendUnicodeText(filePath)
                }
            } else {
                sendUnicodeText(filePath)
            }
            try sendKeyChord("enter")
            Thread.sleep(forTimeInterval: 0.18)
        }

        let confirmationRequested = confirm
        var buttonInvoked = false
        var dialogClosed = findOpenFileSheet(titleFilter: titleContains) == nil
        if confirmationRequested && !dialogClosed {
            if let confirmBtn = findButton(in: dialogEl, names: ["open", "save", "choose", "upload", "select"]) {
                let pressErr = AXUIElementPerformAction(confirmBtn, kAXPressAction as CFString)
                if pressErr == .success {
                    buttonInvoked = true
                } else {
                    try sendKeyChord("enter")
                }
            } else {
                try sendKeyChord("enter")
            }
            let deadline = Date().addingTimeInterval(1.5)
            while Date() < deadline {
                if findOpenFileSheet(titleFilter: titleContains) == nil {
                    dialogClosed = true
                    break
                }
                Thread.sleep(forTimeInterval: 0.05)
            }
        }

        let selectionVerified = dialogClosed
        let ok = !confirmationRequested || dialogClosed

        return [
            "ok": ok,
            "dialogHwnd": Int64(pid),
            "confirmationRequested": confirmationRequested,
            "buttonInvoked": buttonInvoked,
            "dialogClosed": dialogClosed,
            "selectionVerified": selectionVerified,
            "confirmed": confirmationRequested && dialogClosed,
            "filePath": filePath,
            "setMode": setMode
        ]
    }

    // MARK: Pointer & Keyboard Motion (CGEvent / Cubic-Bezier Glide)

    private func postMouseEvent(type: CGEventType, at point: CGPoint, button: CGMouseButton = .left, clickState: Int64 = 1) throws {
        guard let ev = CGEvent(mouseEventSource: eventSource, mouseType: type, mouseCursorPosition: point, mouseButton: button) else {
            throw NativeError("Failed to create CGEvent for mouse action.")
        }
        ev.setIntegerValueField(.mouseEventClickState, value: clickState)
        ev.setIntegerValueField(.eventSourceUserData, value: kDiDriveSyntheticTag)
        ev.post(tap: .cghidEventTap)
    }

    private func moveMouseAbsolute(_ x: Double, _ y: Double) throws {
        try postMouseEvent(type: .mouseMoved, at: CGPoint(x: x, y: y))
    }

    private func smoothMoveTo(targetX: Int, targetY: Int, durationMs: Int, checkHumanTakeover: Bool) throws {
        let start = currentCursorPos()
        let tx = Double(targetX)
        let ty = Double(targetY)
        let dx = tx - start.x
        let dy = ty - start.y
        let dist = hypot(dx, dy)
        if dist < 4.0 || durationMs == 0 {
            try ensureNotPaused()
            try moveMouseAbsolute(tx, ty)
            return
        }

        let effectiveMs = durationMs > 0
            ? max(200, min(900, durationMs))
            : Int(max(300.0, min(540.0, (220.0 + dist * 0.22).rounded())))
        let steps = max(16, min(56, Int((Double(effectiveMs) * 0.060).rounded())))

        let arcOffset = min(26.0, max(4.0, dist * 0.045))
        let normDist = max(1.0, dist)
        let cx1 = start.x + dx * 0.30 - (dy / normDist) * arcOffset
        let cy1 = start.y + dy * 0.30 + (dx / normDist) * arcOffset
        let cx2 = start.x + dx * 0.70 + (dy / normDist) * (arcOffset * 0.35)
        let cy2 = start.y + dy * 0.70 - (dx / normDist) * (arcOffset * 0.35)

        stateLock.lock()
        isProgrammaticMove = true
        expectedMovePos = start
        humanTakeoverDetected = false
        humanTakeoverDetail = ""
        stateLock.unlock()
        defer {
            stateLock.lock()
            isProgrammaticMove = false
            stateLock.unlock()
        }

        let startTime = Date()
        let frameMs = Double(effectiveMs) / Double(steps)
        var i = 1
        while i <= steps {
            try ensureNotPaused()
            if checkHumanTakeover {
                stateLock.lock()
                let takenOver = humanTakeoverDetected
                let detail = humanTakeoverDetail
                stateLock.unlock()
                if takenOver {
                    pauseOnHumanTakeover(detail: detail)
                    throw NativeError("Human mouse takeover detected (>80px cursor deviation). Automation paused safely.")
                }
            }
            let elapsedMs = Date().timeIntervalSince(startTime) * 1000.0
            let rawT = min(1.0, max(Double(i) / Double(steps), elapsedMs / Double(effectiveMs)))
            let t = rawT * rawT * rawT * (10.0 + rawT * (-15.0 + 6.0 * rawT))
            let u = 1.0 - t
            let px = u * u * u * start.x + 3 * u * u * t * cx1 + 3 * u * t * t * cx2 + t * t * t * tx
            let py = u * u * u * start.y + 3 * u * u * t * cy1 + 3 * u * t * t * cy2 + t * t * t * ty

            stateLock.lock()
            expectedMovePos = CGPoint(x: px, y: py)
            stateLock.unlock()
            try moveMouseAbsolute(px, py)

            i = max(i, min(steps - 1, Int(floor(elapsedMs / frameMs)))) + 1
            let targetElapsed = Double(min(steps, i - 1)) * frameMs
            let remainMs = targetElapsed - (Date().timeIntervalSince(startTime) * 1000.0)
            if remainMs > 2.0 {
                Thread.sleep(forTimeInterval: remainMs / 1000.0)
            }
        }
        try ensureNotPaused()
        try moveMouseAbsolute(tx, ty)
    }

    private func resolveCoordinates(_ p: [String: Any]) throws -> (Int, Int, String) {
        if p["ref"] != nil || p["name"] != nil {
            if let entry = try lookupRef(p) {
                let cx = entry.x + entry.width / 2
                let cy = entry.y + entry.height / 2
                return (cx, cy, "\(entry.refId) \(entry.name)")
            }
        }
        guard p["x"] != nil && p["y"] != nil else {
            throw NativeError("Provide either AX 'ref'/'name' or screen ('x', 'y') coordinates.")
        }
        return (intParam(p, "x"), intParam(p, "y"), "")
    }

    private func handleMove(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        let (x, y, _) = try resolveCoordinates(p)
        let smooth = boolParam(p, "smooth", true)
        let durationMs = p["durationMs"] != nil ? intParam(p, "durationMs", 150) : -1
        if smooth {
            try smoothMoveTo(targetX: x, targetY: y, durationMs: durationMs, checkHumanTakeover: boolParam(p, "takeoverGuard", true))
        } else {
            try moveMouseAbsolute(Double(x), Double(y))
        }
        return ["x": x, "y": y, "smooth": smooth, "aiCursor": false, "verified": true]
    }

    private func handleClick(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        let (x, y, _) = try resolveCoordinates(p)
        let smooth = boolParam(p, "smooth", true)
        let buttonStr = strParam(p, "button", "left").lowercased()
        let clicks = max(1, min(3, intParam(p, "clicks", boolParam(p, "doubleClick", false) ? 2 : 1)))

        if smooth {
            let dur = p["durationMs"] != nil ? intParam(p, "durationMs", 360) : -1
            try smoothMoveTo(targetX: x, targetY: y, durationMs: dur, checkHumanTakeover: true)
        } else {
            try moveMouseAbsolute(Double(x), Double(y))
        }

        let button: CGMouseButton
        let downType: CGEventType
        let upType: CGEventType
        if buttonStr == "right" {
            button = .right; downType = .rightMouseDown; upType = .rightMouseUp
        } else if buttonStr == "middle" {
            button = .center; downType = .otherMouseDown; upType = .otherMouseUp
        } else {
            button = .left; downType = .leftMouseDown; upType = .leftMouseUp
        }

        let pt = CGPoint(x: Double(x), y: Double(y))
        for i in 1...clicks {
            try ensureNotPaused()
            try postMouseEvent(type: downType, at: pt, button: button, clickState: Int64(i))
            try postMouseEvent(type: upType, at: pt, button: button, clickState: Int64(i))
            if i < clicks { Thread.sleep(forTimeInterval: 0.035) }
        }
        return ["clicked": true, "x": x, "y": y, "button": buttonStr, "clicks": clicks, "aiCursor": false]
    }

    private func handleDrag(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        let fromX = intParam(p, "fromX")
        let fromY = intParam(p, "fromY")
        let toX = intParam(p, "toX")
        let toY = intParam(p, "toY")
        let durationMs = max(120, min(1500, intParam(p, "durationMs", 220)))

        try smoothMoveTo(targetX: fromX, targetY: fromY, durationMs: 200, checkHumanTakeover: true)
        try postMouseEvent(type: .leftMouseDown, at: CGPoint(x: fromX, y: fromY), button: .left)
        Thread.sleep(forTimeInterval: 0.035)
        defer {
            try? postMouseEvent(type: .leftMouseUp, at: CGPoint(x: toX, y: toY), button: .left)
        }

        let steps = max(12, min(48, durationMs / 16))
        for i in 1...steps {
            try ensureNotPaused()
            let t = Double(i) / Double(steps)
            let px = Double(fromX) + (Double(toX - fromX) * t)
            let py = Double(fromY) + (Double(toY - fromY) * t)
            try postMouseEvent(type: .leftMouseDragged, at: CGPoint(x: px, y: py), button: .left)
            Thread.sleep(forTimeInterval: Double(durationMs) / Double(steps) / 1000.0)
        }
        return ["dragged": true, "fromX": fromX, "fromY": fromY, "toX": toX, "toY": toY]
    }

    private func sendUnicodeText(_ text: String) {
        if text.isEmpty { return }
        let normalized = text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        let chunks = normalized.components(separatedBy: "\n")
        for (lineIdx, chunk) in chunks.enumerated() {
            if !chunk.isEmpty {
                let utf16 = Array(chunk.utf16)
                var offset = 0
                let maxUnitChunk = 16
                while offset < utf16.count {
                    let end = min(utf16.count, offset + maxUnitChunk)
                    let slice = Array(utf16[offset..<end])
                    if let down = CGEvent(keyboardEventSource: eventSource, virtualKey: 0, keyDown: true),
                       let up = CGEvent(keyboardEventSource: eventSource, virtualKey: 0, keyDown: false) {
                        slice.withUnsafeBufferPointer { buf in
                            if let base = buf.baseAddress {
                                down.keyboardSetUnicodeString(stringLength: slice.count, unicodeString: base)
                                up.keyboardSetUnicodeString(stringLength: slice.count, unicodeString: base)
                            }
                        }
                        down.setIntegerValueField(.eventSourceUserData, value: kDiDriveSyntheticTag)
                        up.setIntegerValueField(.eventSourceUserData, value: kDiDriveSyntheticTag)
                        down.post(tap: .cghidEventTap)
                        up.post(tap: .cghidEventTap)
                    }
                    offset = end
                }
            }
            if lineIdx < chunks.count - 1 {
                if let kd = CGEvent(keyboardEventSource: eventSource, virtualKey: CGKeyCode(kVK_Return), keyDown: true),
                   let ku = CGEvent(keyboardEventSource: eventSource, virtualKey: CGKeyCode(kVK_Return), keyDown: false) {
                    kd.setIntegerValueField(.eventSourceUserData, value: kDiDriveSyntheticTag)
                    ku.setIntegerValueField(.eventSourceUserData, value: kDiDriveSyntheticTag)
                    kd.post(tap: .cghidEventTap)
                    ku.post(tap: .cghidEventTap)
                }
            }
        }
    }

    private func handleTypeText(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        let text = strParam(p, "text")
        if boolParam(p, "clearFirst", false) {
            try sendKeyChord("cmd+a")
            Thread.sleep(forTimeInterval: 0.025)
            try sendKeyChord("backspace")
            Thread.sleep(forTimeInterval: 0.025)
        }
        sendUnicodeText(text)
        if boolParam(p, "pressEnter", false) {
            Thread.sleep(forTimeInterval: 0.025)
            try sendKeyChord("enter")
        }
        return ["typed": true, "length": text.count]
    }

    private func sendKeyChord(_ chord: String) throws {
        let parts = chord.split(separator: "+").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        if parts.isEmpty { throw NativeError("Empty hotkey chord.") }

        var modFlags: CGEventFlags = []
        var modKeys: [CGKeyCode] = []
        var mainKeys: [CGKeyCode] = []

        for part in parts {
            let (kc, flag) = try resolveMacKey(part)
            if let flag = flag {
                modFlags.insert(flag)
                modKeys.append(kc)
            } else {
                mainKeys.append(kc)
            }
        }

        for mk in modKeys {
            if let ev = CGEvent(keyboardEventSource: eventSource, virtualKey: mk, keyDown: true) {
                ev.flags = modFlags
                ev.setIntegerValueField(.eventSourceUserData, value: kDiDriveSyntheticTag)
                ev.post(tap: .cghidEventTap)
            }
        }
        for key in mainKeys {
            if let ev = CGEvent(keyboardEventSource: eventSource, virtualKey: key, keyDown: true) {
                ev.flags = modFlags
                ev.setIntegerValueField(.eventSourceUserData, value: kDiDriveSyntheticTag)
                ev.post(tap: .cghidEventTap)
            }
        }
        for key in mainKeys.reversed() {
            if let ev = CGEvent(keyboardEventSource: eventSource, virtualKey: key, keyDown: false) {
                ev.flags = modFlags
                ev.setIntegerValueField(.eventSourceUserData, value: kDiDriveSyntheticTag)
                ev.post(tap: .cghidEventTap)
            }
        }
        for mk in modKeys.reversed() {
            if let ev = CGEvent(keyboardEventSource: eventSource, virtualKey: mk, keyDown: false) {
                ev.setIntegerValueField(.eventSourceUserData, value: kDiDriveSyntheticTag)
                ev.post(tap: .cghidEventTap)
            }
        }
    }

    private func handleHotkey(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        let keys = strParam(p, "keys", strParam(p, "chord"))
        try sendKeyChord(keys)
        return ["sent": true, "keys": keys]
    }

    private func handleScroll(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        if p["x"] != nil || p["ref"] != nil {
            let (x, y, _) = try resolveCoordinates(p)
            try smoothMoveTo(targetX: x, targetY: y, durationMs: 220, checkHumanTakeover: true)
        }
        let amount = intParam(p, "amount", -360)
        let horizontal = boolParam(p, "horizontal", false)
        let wheel1: Int32 = horizontal ? 0 : Int32(amount)
        let wheel2: Int32 = horizontal ? Int32(amount) : 0
        guard let ev = CGEvent(
            scrollWheelEvent2Source: eventSource,
            units: .pixel,
            wheelCount: 2,
            wheel1: wheel1,
            wheel2: wheel2,
            wheel3: 0
        ) else {
            throw NativeError("Failed to create CGEvent scroll wheel event.")
        }
        ev.setIntegerValueField(.eventSourceUserData, value: kDiDriveSyntheticTag)
        ev.post(tap: .cghidEventTap)
        return ["scrolled": true, "amount": amount, "horizontal": horizontal]
    }

    // MARK: Screenshot Capture (ScreenCaptureKit) + 8x8 FNV-1a Tile Delta Hashing

    private func compute8x8TileHashes(cgImage: CGImage) -> [UInt64] {
        let g = 8
        var hashes = [UInt64](repeating: 14695981039346656037, count: g * g)
        let w = cgImage.width
        let h = cgImage.height
        let bytesPerPixel = 4
        let bytesPerRow = w * bytesPerPixel
        var raw = [UInt8](repeating: 0, count: h * bytesPerRow)
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(
                  data: &raw,
                  width: w,
                  height: h,
                  bitsPerComponent: 8,
                  bytesPerRow: bytesPerRow,
                  space: space,
                  bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
              ) else {
            return hashes
        }
        ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: w, height: h))

        let stepY = max(1, h / 128)
        let stepX = max(1, w / 128)
        var y = 0
        while y < h {
            let ty = min(g - 1, (y * g) / max(1, h))
            let rowOff = y * bytesPerRow
            var x = 0
            while x < w {
                let tx = min(g - 1, (x * g) / max(1, w))
                let off = rowOff + x * bytesPerPixel
                if off + 2 < raw.count {
                    var hv = hashes[ty * g + tx]
                    hv ^= UInt64(raw[off] >> 3); hv = hv &* 1099511628211
                    hv ^= UInt64(raw[off + 1] >> 3); hv = hv &* 1099511628211
                    hv ^= UInt64(raw[off + 2] >> 3); hv = hv &* 1099511628211
                    hashes[ty * g + tx] = hv
                }
                x += stepX
            }
            y += stepY
        }
        return hashes
    }

    private func cropCGImage(_ image: CGImage, rect: CGRect) -> CGImage {
        return image.cropping(to: rect) ?? image
    }

    private func resizeCGImage(_ image: CGImage, width: Int, height: Int) -> CGImage {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(
                  data: nil,
                  width: width,
                  height: height,
                  bitsPerComponent: 8,
                  bytesPerRow: width * 4,
                  space: space,
                  bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
              ) else {
            return image
        }
        ctx.interpolationQuality = .high
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return ctx.makeImage() ?? image
    }

    private func drawSetOfMarks(on image: CGImage, originX: Int, originY: Int, logicalW: Int, logicalH: Int) -> CGImage {
        cacheLock.lock()
        let entries = Array(refCache.values)
        cacheLock.unlock()
        if entries.isEmpty { return image }

        let pw = image.width
        let ph = image.height
        let sx = Double(pw) / Double(max(1, logicalW))
        let sy = Double(ph) / Double(max(1, logicalH))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(
                  data: nil,
                  width: pw,
                  height: ph,
                  bitsPerComponent: 8,
                  bytesPerRow: pw * 4,
                  space: space,
                  bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
              ) else {
            return image
        }
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: pw, height: ph))
        ctx.setStrokeColor(red: 0.024, green: 0.714, blue: 0.831, alpha: 0.9)
        ctx.setLineWidth(2.0)

        var drawn = 0
        for e in entries {
            if drawn >= 90 { break }
            let rx = Double(e.x - originX) * sx
            let ryTop = Double(e.y - originY) * sy
            let rw = Double(e.width) * sx
            let rh = Double(e.height) * sy
            if rx + rw < 0 || ryTop + rh < 0 || rx > Double(pw) || ryTop > Double(ph) { continue }
            let cgY = Double(ph) - ryTop - rh
            ctx.stroke(CGRect(x: rx, y: cgY, width: rw, height: rh))
            drawn += 1
        }
        return ctx.makeImage() ?? image
    }

    private func buildWindowMetadata(windowId: Int64, title: String, processName: String, pid: Int) -> [String: Any] {
        return [
            "hwnd": windowId,
            "windowId": windowId,
            "title": title,
            "processName": processName,
            "pid": pid
        ]
    }

    private func normalizeWindowMetadata(_ info: [String: Any]?) -> [String: Any] {
        guard let info = info else {
            return buildWindowMetadata(windowId: 0, title: "", processName: "", pid: 0)
        }
        let wid = (info["windowId"] as? Int64)
            ?? (info["hwnd"] as? Int64)
            ?? Int64((info["windowId"] as? Int) ?? (info["hwnd"] as? Int) ?? 0)
        let title = (info["title"] as? String) ?? ""
        let proc = (info["processName"] as? String) ?? ""
        let pid = (info["pid"] as? Int) ?? 0
        return buildWindowMetadata(windowId: wid, title: title, processName: proc, pid: pid)
    }

    private func resolveWindowForRegion(_ rect: CGRect) -> [String: Any]? {
        let wins = enumerateVisibleWindows()
        let center = CGPoint(x: rect.midX, y: rect.midY)
        var firstIntersecting: [String: Any]?
        for w in wins {
            guard let b = w["bounds"] as? [String: Any] else { continue }
            let wx = Double(b["x"] as? Int ?? 0)
            let wy = Double(b["y"] as? Int ?? 0)
            let ww = Double(b["width"] as? Int ?? 0)
            let wh = Double(b["height"] as? Int ?? 0)
            let wRect = CGRect(x: wx, y: wy, width: ww, height: wh)
            if wRect.contains(center) {
                return w
            }
            if firstIntersecting == nil && wRect.intersects(rect) {
                firstIntersecting = w
            }
        }
        return firstIntersecting ?? getActiveWindowInfo()
    }

    private func captureWithScreenCaptureKit(_ p: [String: Any]) throws -> ScreenCaptureResult {
        guard CGPreflightScreenCaptureAccess() else {
            throw NativeError("macOS Screen Recording permission is required. Call check_permissions / open_tcc_settings(pane='screen_recording').")
        }
        #if canImport(ScreenCaptureKit)
        if #available(macOS 13.0, *) {
            let capStart = Date()
            var targetWindowId: CGWindowID = 0
            var targetKey = "screen"
            var originX = 0
            var originY = 0
            var capW = 0
            var capH = 0
            var regionRect: CGRect?
            var resolvedWinInfo: [String: Any]?

            if p["hwnd"] != nil || p["windowId"] != nil || p["titleContains"] != nil || p["processName"] != nil || boolParam(p, "activeWindowOnly", false) {
                let winInfo = try resolveTargetWindow(p)
                resolvedWinInfo = winInfo
                if let wid = winInfo["hwnd"] as? Int64, wid > 0 {
                    targetWindowId = CGWindowID(wid)
                    targetKey = "hwnd_\(wid)"
                }
                if let b = winInfo["bounds"] as? [String: Any] {
                    originX = b["x"] as? Int ?? 0
                    originY = b["y"] as? Int ?? 0
                    capW = b["width"] as? Int ?? 0
                    capH = b["height"] as? Int ?? 0
                }
            } else if p["region"] != nil {
                let reg = dictParam(p, "region")
                originX = intParam(reg, "x", 0)
                originY = intParam(reg, "y", 0)
                capW = max(16, intParam(reg, "width", 800))
                capH = max(16, intParam(reg, "height", 600))
                let rr = CGRect(x: originX, y: originY, width: capW, height: capH)
                regionRect = rr
                resolvedWinInfo = resolveWindowForRegion(rr)
                targetKey = "region"
            } else {
                resolvedWinInfo = getActiveWindowInfo()
            }

            let contentWaiter = LockedCallbackWaiter<SCShareableContent>()
            SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true) { content, err in
                contentWaiter.complete(value: content, error: err)
            }
            let (shareable, contentErr) = try contentWaiter.wait(
                timeoutSec: 5.0,
                timeoutMessage: "ScreenCaptureKit SCShareableContent timed out after 5s."
            )
            if let err = contentErr {
                throw NativeError("SCShareableContent failed: \(err.localizedDescription)")
            }
            guard let content = shareable else {
                throw NativeError("SCShareableContent returned nil (permission denied or unavailable).")
            }

            let filter: SCContentFilter
            let cfg = SCStreamConfiguration()
            cfg.pixelFormat = kCVPixelFormatType_32BGRA
            cfg.showsCursor = false

            var verifiedWindow = normalizeWindowMetadata(resolvedWinInfo)

            if targetWindowId != 0, let scWin = content.windows.first(where: { $0.windowID == targetWindowId }) {
                filter = SCContentFilter(desktopIndependentWindow: scWin)
                let frame = scWin.frame
                let scale = displayScale(for: frame)
                originX = Int(frame.origin.x.rounded())
                originY = Int(frame.origin.y.rounded())
                capW = max(1, Int(frame.size.width.rounded()))
                capH = max(1, Int(frame.size.height.rounded()))
                cfg.width = max(1, Int((frame.size.width * scale).rounded()))
                cfg.height = max(1, Int((frame.size.height * scale).rounded()))

                let scProc = (scWin.owningApplication?.applicationName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let scTitle = (scWin.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let scPid = Int(scWin.owningApplication?.processID ?? 0)
                let fallbackProc = (verifiedWindow["processName"] as? String) ?? ""
                let fallbackTitle = (verifiedWindow["title"] as? String) ?? ""
                let fallbackPid = (verifiedWindow["pid"] as? Int) ?? 0
                let finalProc = !scProc.isEmpty ? scProc : fallbackProc
                let finalTitle = !scTitle.isEmpty ? scTitle : (!fallbackTitle.isEmpty ? fallbackTitle : finalProc)
                let finalPid = scPid > 0 ? scPid : fallbackPid
                verifiedWindow = buildWindowMetadata(
                    windowId: Int64(scWin.windowID),
                    title: finalTitle,
                    processName: finalProc,
                    pid: finalPid
                )
            } else {
                if let resolvedWid = verifiedWindow["windowId"] as? Int64, resolvedWid > 0,
                   let scWin = content.windows.first(where: { Int64($0.windowID) == resolvedWid }) {
                    let scProc = (scWin.owningApplication?.applicationName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                    let scTitle = (scWin.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                    let scPid = Int(scWin.owningApplication?.processID ?? 0)
                    let fallbackProc = (verifiedWindow["processName"] as? String) ?? ""
                    let fallbackTitle = (verifiedWindow["title"] as? String) ?? ""
                    let fallbackPid = (verifiedWindow["pid"] as? Int) ?? 0
                    let finalProc = !scProc.isEmpty ? scProc : fallbackProc
                    let finalTitle = !scTitle.isEmpty ? scTitle : (!fallbackTitle.isEmpty ? fallbackTitle : finalProc)
                    let finalPid = scPid > 0 ? scPid : fallbackPid
                    verifiedWindow = buildWindowMetadata(
                        windowId: Int64(scWin.windowID),
                        title: finalTitle,
                        processName: finalProc,
                        pid: finalPid
                    )
                }

                let targetDisplay: SCDisplay
                if let reg = regionRect, let d = content.displays.first(where: { $0.frame.intersects(reg) }) {
                    targetDisplay = d
                } else if let main = content.displays.first(where: { $0.displayID == CGMainDisplayID() }) {
                    targetDisplay = main
                } else if let first = content.displays.first {
                    targetDisplay = first
                } else {
                    throw NativeError("No active SCDisplay found for ScreenCaptureKit capture.")
                }
                filter = SCContentFilter(display: targetDisplay, excludingWindows: [])
                let scale = displayScale(for: targetDisplay.frame)
                if let reg = regionRect {
                    let localRect = CGRect(
                        x: max(0, reg.origin.x - targetDisplay.frame.origin.x),
                        y: max(0, reg.origin.y - targetDisplay.frame.origin.y),
                        width: min(targetDisplay.frame.width, reg.width),
                        height: min(targetDisplay.frame.height, reg.height)
                    )
                    cfg.sourceRect = localRect
                    cfg.width = max(1, Int((localRect.width * scale).rounded()))
                    cfg.height = max(1, Int((localRect.height * scale).rounded()))
                } else {
                    originX = Int(targetDisplay.frame.origin.x.rounded())
                    originY = Int(targetDisplay.frame.origin.y.rounded())
                    capW = max(1, Int(targetDisplay.frame.size.width.rounded()))
                    capH = max(1, Int(targetDisplay.frame.size.height.rounded()))
                    cfg.width = max(1, Int((targetDisplay.frame.width * scale).rounded()))
                    cfg.height = max(1, Int((targetDisplay.frame.height * scale).rounded()))
                }
            }

            if #available(macOS 14.0, *) {
                let imgWaiter = LockedCallbackWaiter<CGImage>()
                SCScreenshotManager.captureImage(contentFilter: filter, configuration: cfg) { img, err in
                    imgWaiter.complete(value: img, error: err)
                }
                let (outImg, imgErr) = try imgWaiter.wait(
                    timeoutSec: 5.0,
                    timeoutMessage: "ScreenCaptureKit SCScreenshotManager.captureImage timed out after 5s."
                )
                if let err = imgErr {
                    throw NativeError("SCScreenshotManager.captureImage failed: \(err.localizedDescription)")
                }
                guard let finalImg = outImg else {
                    throw NativeError("SCScreenshotManager returned empty image.")
                }
                let captureMs = Int64(Date().timeIntervalSince(capStart) * 1000.0)
                return ScreenCaptureResult(
                    image: finalImg,
                    originX: originX,
                    originY: originY,
                    width: capW,
                    height: capH,
                    targetKey: targetKey,
                    captureEngine: "screencapturekit_screenshot",
                    captureMs: captureMs,
                    window: verifiedWindow
                )
            } else {
                // macOS 13 fallback using single-frame SCStream (no deprecated CGWindowListCreateImage)
                let delegate = SingleFrameCaptureDelegate()
                let stream = SCStream(filter: filter, configuration: cfg, delegate: nil)
                let q = DispatchQueue(label: "com.didrive.mac.scstream.frame")
                try stream.addStreamOutput(delegate, type: .screen, sampleHandlerQueue: q)

                let startWaiter = LockedCallbackWaiter<Void>()
                stream.startCapture { err in
                    startWaiter.complete(value: (), error: err)
                }
                let (_, startErr) = try startWaiter.wait(
                    timeoutSec: 3.0,
                    timeoutMessage: "ScreenCaptureKit SCStream startCapture timed out after 3s."
                )
                if let err = startErr {
                    throw NativeError("SCStream startCapture failed: \(err.localizedDescription)")
                }

                var frameImg: CGImage?
                var frameErr: Error?
                do {
                    frameImg = try delegate.waitForImage(timeoutSec: 3.0)
                } catch {
                    frameErr = error
                }

                let stopWaiter = LockedCallbackWaiter<Void>()
                stream.stopCapture { err in
                    stopWaiter.complete(value: (), error: err)
                }
                if let err = frameErr {
                    _ = try? stopWaiter.wait(
                        timeoutSec: 2.0,
                        timeoutMessage: "ScreenCaptureKit SCStream stopCapture timed out after 2s."
                    )
                    throw err
                }
                _ = try stopWaiter.wait(
                    timeoutSec: 2.0,
                    timeoutMessage: "ScreenCaptureKit SCStream stopCapture timed out after 2s."
                )
                guard let finalImg = frameImg else {
                    throw NativeError("ScreenCaptureKit SCStream single-frame capture returned empty image.")
                }
                let captureMs = Int64(Date().timeIntervalSince(capStart) * 1000.0)
                return ScreenCaptureResult(
                    image: finalImg,
                    originX: originX,
                    originY: originY,
                    width: capW,
                    height: capH,
                    targetKey: targetKey,
                    captureEngine: "screencapturekit_stream_frame",
                    captureMs: captureMs,
                    window: verifiedWindow
                )
            }
        }
        #endif
        throw NativeError("ScreenCaptureKit requires macOS 13.0 or newer.")
    }

    private func handleScreenshot(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotKillSwitched()
        let startTime = Date()
        let capture = try captureWithScreenCaptureKit(p)
        var rawImg = capture.image
        var originX = capture.originX
        var originY = capture.originY
        var capW = capture.width
        var capH = capture.height
        let targetKey = capture.targetKey
        let captureEngine = capture.captureEngine
        let captureMs = capture.captureMs

        let curHashes = compute8x8TileHashes(cgImage: rawImg)
        cacheLock.lock()
        let prev = tileHashes[targetKey]
        tileHashes[targetKey] = curHashes
        cacheLock.unlock()

        var changedCount = 64
        var minTx = 0, minTy = 0, maxTx = 7, maxTy = 7
        let hadPrev = prev != nil
        if let prev = prev {
            changedCount = 0
            minTx = 8; minTy = 8; maxTx = -1; maxTy = -1
            for ty in 0..<8 {
                for tx in 0..<8 {
                    if curHashes[ty * 8 + tx] != prev[ty * 8 + tx] {
                        changedCount += 1
                        if tx < minTx { minTx = tx }
                        if ty < minTy { minTy = ty }
                        if tx > maxTx { maxTx = tx }
                        if ty > maxTy { maxTy = ty }
                    }
                }
            }
        }

        var dirtyRect: [String: Any]?
        if changedCount > 0 && changedCount < 64 {
            let dx = max(0, (minTx * capW) / 8 - 16)
            let dy = max(0, (minTy * capH) / 8 - 16)
            let dr = min(capW, ((maxTx + 1) * capW) / 8 + 16)
            let db = min(capH, ((maxTy + 1) * capH) / 8 + 16)
            dirtyRect = [
                "x": originX + dx,
                "y": originY + dy,
                "width": max(1, dr - dx),
                "height": max(1, db - dy),
                "relX": dx,
                "relY": dy
            ]
        }

        if boolParam(p, "annotateSom", false) {
            rawImg = drawSetOfMarks(on: rawImg, originX: originX, originY: originY, logicalW: capW, logicalH: capH)
        }

        var workImg = rawImg
        var croppedDelta = false
        if boolParam(p, "deltaOnly", false), let dirty = dirtyRect {
            let relX = dirty["relX"] as? Int ?? 0
            let relY = dirty["relY"] as? Int ?? 0
            let dw = dirty["width"] as? Int ?? capW
            let dh = dirty["height"] as? Int ?? capH
            let pxScaleX = Double(rawImg.width) / Double(max(1, capW))
            let pxScaleY = Double(rawImg.height) / Double(max(1, capH))
            let cropRect = CGRect(
                x: Double(relX) * pxScaleX,
                y: Double(relY) * pxScaleY,
                width: Double(dw) * pxScaleX,
                height: Double(dh) * pxScaleY
            ).integral
            workImg = cropCGImage(rawImg, rect: cropRect)
            originX = dirty["x"] as? Int ?? originX
            originY = dirty["y"] as? Int ?? originY
            capW = dw
            capH = dh
            croppedDelta = true
        }

        let maxWidth = max(256, min(3840, intParam(p, "maxWidth", 1280)))
        var finalImg = workImg
        if workImg.width > maxWidth {
            let newH = max(1, Int((Double(workImg.height) * Double(maxWidth) / Double(workImg.width)).rounded()))
            finalImg = resizeCGImage(workImg, width: maxWidth, height: newH)
        }

        var format = strParam(p, "format", "jpeg").lowercased()
        let quality = max(30, min(100, intParam(p, "quality", 82)))
        let rep = NSBitmapImageRep(cgImage: finalImg)
        let imgData: Data?
        if format == "png" {
            imgData = rep.representation(using: .png, properties: [:])
        } else {
            format = "jpeg"
            imgData = rep.representation(using: .jpeg, properties: [.compressionFactor: Double(quality) / 100.0])
        }
        guard let encoded = imgData else {
            throw NativeError("Failed to encode screenshot as \(format).")
        }

        var copiedToClipboard = false
        if boolParam(p, "copyToClipboard", false) {
            let nsImg = NSImage(cgImage: finalImg, size: NSSize(width: finalImg.width, height: finalImg.height))
            DispatchQueue.main.sync {
                let pb = NSPasteboard.general
                pb.clearContents()
                copiedToClipboard = pb.writeObjects([nsImg])
            }
        }

        let elapsedMs = Int64(Date().timeIntervalSince(startTime) * 1000.0)
        return [
            "format": format,
            "mimeType": format == "png" ? "image/png" : "image/jpeg",
            "width": finalImg.width,
            "height": finalImg.height,
            "physicalWidth": capW,
            "physicalHeight": capH,
            "originX": originX,
            "originY": originY,
            "scaleX": Double(capW) / Double(max(1, finalImg.width)),
            "scaleY": Double(capH) / Double(max(1, finalImg.height)),
            "captureEngine": captureEngine,
            "captureMs": captureMs,
            "elapsedMs": elapsedMs,
            "byteLength": encoded.count,
            "copiedToClipboard": copiedToClipboard,
            "delta": [
                "hadPreviousFrame": hadPrev,
                "changedTiles": changedCount,
                "totalTiles": 64,
                "changeRatio": ((Double(changedCount) / 64.0) * 10000.0).rounded() / 10000.0,
                "croppedToDirtyRect": croppedDelta,
                "dirtyRect": dirtyRect ?? NSNull()
            ],
            "base64": encoded.base64EncodedString()
        ]
    }

    // MARK: Clipboard (NSPasteboard.general — Rich Multi-Representation Snapshot/Restore)

    private func capturePasteboardSnapshot() -> ClipboardSnapshot {
        var capturedChangeCount = 0
        var plainText = ""
        var capturedItems: [ClipboardItemSnapshot] = []
        var allTypes: [String] = []
        var seenTypes = Set<String>()
        var totalBytes = 0

        runOnMain {
            let pb = NSPasteboard.general
            capturedChangeCount = pb.changeCount
            plainText = pb.string(forType: .string) ?? ""

            if let pbItems = pb.pasteboardItems, !pbItems.isEmpty {
                for item in pbItems {
                    var reps: [(type: NSPasteboard.PasteboardType, data: Data)] = []
                    var seenItemTypes = Set<NSPasteboard.PasteboardType>()
                    for pbType in item.types {
                        if seenItemTypes.contains(pbType) { continue }
                        seenItemTypes.insert(pbType)
                        var rawData = item.data(forType: pbType)
                        if rawData == nil, let strVal = item.string(forType: pbType) {
                            rawData = strVal.data(using: .utf8)
                        }
                        if rawData == nil, let plist = item.propertyList(forType: pbType),
                           PropertyListSerialization.propertyList(plist, isValidFor: .xml) {
                            rawData = try? PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
                        }
                        if let bytes = rawData {
                            reps.append((type: pbType, data: bytes))
                            totalBytes += bytes.count
                            if !seenTypes.contains(pbType.rawValue) {
                                seenTypes.insert(pbType.rawValue)
                                allTypes.append(pbType.rawValue)
                            }
                        }
                    }
                    if !reps.isEmpty {
                        capturedItems.append(ClipboardItemSnapshot(representations: reps))
                    }
                }
            }

            // Legacy pasteboard fallback if pasteboardItems returned no direct data
            if capturedItems.isEmpty, let pbTypes = pb.types, !pbTypes.isEmpty {
                var reps: [(type: NSPasteboard.PasteboardType, data: Data)] = []
                var seenItemTypes = Set<NSPasteboard.PasteboardType>()
                for pbType in pbTypes {
                    if seenItemTypes.contains(pbType) { continue }
                    seenItemTypes.insert(pbType)
                    var rawData = pb.data(forType: pbType)
                    if rawData == nil, let strVal = pb.string(forType: pbType) {
                        rawData = strVal.data(using: .utf8)
                    }
                    if rawData == nil, let plist = pb.propertyList(forType: pbType),
                       PropertyListSerialization.propertyList(plist, isValidFor: .xml) {
                        rawData = try? PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
                    }
                    if let bytes = rawData {
                        reps.append((type: pbType, data: bytes))
                        totalBytes += bytes.count
                        if !seenTypes.contains(pbType.rawValue) {
                            seenTypes.insert(pbType.rawValue)
                            allTypes.append(pbType.rawValue)
                        }
                    }
                }
                if !reps.isEmpty {
                    capturedItems.append(ClipboardItemSnapshot(representations: reps))
                }
            }
        }

        return ClipboardSnapshot(
            id: UUID().uuidString,
            capturedAt: Date(),
            initialChangeCount: capturedChangeCount,
            expectedChangeCount: capturedChangeCount,
            items: capturedItems,
            plainText: plainText,
            totalBytes: totalBytes,
            types: allTypes
        )
    }

    private func advanceMatchingSnapshotChangeCounts(previous: Int, current: Int, explicitSnapId: String) {
        cacheLock.lock()
        if !explicitSnapId.isEmpty {
            if var snap = clipboardSnapshots[explicitSnapId], snap.expectedChangeCount == previous {
                snap.expectedChangeCount = current
                clipboardSnapshots[explicitSnapId] = snap
            }
        } else {
            for key in clipboardSnapshotOrder {
                if var snap = clipboardSnapshots[key], snap.expectedChangeCount == previous {
                    snap.expectedChangeCount = current
                    clipboardSnapshots[key] = snap
                }
            }
        }
        cacheLock.unlock()
    }

    private func handleClipboard(_ p: [String: Any]) throws -> [String: Any] {
        let action = strParam(p, "action", "get").lowercased()

        if action == "snapshot" {
            let snap = capturePasteboardSnapshot()
            let repCount = snap.items.reduce(0) { $0 + $1.representations.count }
            cacheLock.lock()
            clipboardSnapshots[snap.id] = snap
            clipboardSnapshotOrder.append(snap.id)
            while clipboardSnapshotOrder.count > 8 {
                let oldest = clipboardSnapshotOrder.removeFirst()
                clipboardSnapshots.removeValue(forKey: oldest)
            }
            cacheLock.unlock()

            return [
                "ok": true,
                "action": action,
                "snapshotId": snap.id,
                "changeCount": snap.initialChangeCount,
                "sequenceNumber": snap.initialChangeCount,
                "itemCount": snap.items.count,
                "representationCount": repCount,
                "types": snap.types,
                "formats": snap.types,
                "formatCount": snap.types.count,
                "byteLength": snap.totalBytes,
                "hadData": !snap.items.isEmpty,
                "isEmpty": snap.items.isEmpty,
                "text": snap.plainText,
                "length": snap.plainText.count
            ]
        }

        if action == "restore_snapshot" || action == "restore" {
            try ensureNotKillSwitched()
            let requestedId = strParam(p, "snapshotId", strParam(p, "id"))
            let keepSnapshot = boolParam(p, "keepSnapshot", boolParam(p, "keep", false))
            let forceRestore = boolParam(p, "force", false)

            cacheLock.lock()
            let targetId: String? = !requestedId.isEmpty ? requestedId : clipboardSnapshotOrder.last
            let snapOpt: ClipboardSnapshot? = targetId.flatMap { clipboardSnapshots[$0] }
            cacheLock.unlock()

            guard let snap = snapOpt else {
                let suffix = requestedId.isEmpty ? "" : ": \(requestedId)"
                throw NativeError("Clipboard snapshot not found\(suffix).")
            }

            let hasExplicitExpected = hasNonNullParam(p, "expectedChangeCount")
                || hasNonNullParam(p, "expectedSequenceNumber")
            let hasExplicitCount = hasNonNullParam(p, "changeCount")
                || hasNonNullParam(p, "sequenceNumber")
            let explicitExpected = intParam(
                p,
                "expectedChangeCount",
                intParam(p, "expectedSequenceNumber", snap.expectedChangeCount)
            )
            let explicitCount = intParam(
                p,
                "changeCount",
                intParam(p, "sequenceNumber", snap.expectedChangeCount)
            )
            let expectedChangeCount = hasExplicitExpected ? explicitExpected : snap.expectedChangeCount

            var currentChangeCount = 0
            var restored = false
            var skipped = false
            var clipboardChangedDuringPaste = false
            var finalChangeCount = 0
            var restoredItemCount = 0
            var restoredRepCount = 0

            runOnMain {
                let pb = NSPasteboard.general
                currentChangeCount = pb.changeCount
                finalChangeCount = currentChangeCount

                let countMatches: Bool
                if hasExplicitExpected {
                    countMatches = (currentChangeCount == explicitExpected)
                } else if hasExplicitCount {
                    countMatches = (currentChangeCount == explicitCount)
                        || (explicitCount == snap.initialChangeCount && currentChangeCount == snap.expectedChangeCount)
                } else {
                    countMatches = (currentChangeCount == snap.expectedChangeCount)
                }
                clipboardChangedDuringPaste = !countMatches

                if clipboardChangedDuringPaste && !forceRestore {
                    skipped = true
                    restored = false
                    return
                }

                _ = pb.clearContents()
                if snap.items.isEmpty {
                    restored = true
                } else {
                    var newItems: [NSPasteboardItem] = []
                    newItems.reserveCapacity(snap.items.count)
                    for itemSnap in snap.items {
                        let newItem = NSPasteboardItem()
                        var writtenForItem = 0
                        for rep in itemSnap.representations {
                            if newItem.setData(rep.data, forType: rep.type) {
                                writtenForItem += 1
                            }
                        }
                        if writtenForItem > 0 {
                            newItems.append(newItem)
                            restoredRepCount += writtenForItem
                        }
                    }
                    if !newItems.isEmpty {
                        restored = pb.writeObjects(newItems)
                        restoredItemCount = restored ? newItems.count : 0
                    } else {
                        restored = false
                    }
                }
                finalChangeCount = pb.changeCount
            }

            if !keepSnapshot {
                cacheLock.lock()
                clipboardSnapshots.removeValue(forKey: snap.id)
                clipboardSnapshotOrder.removeAll { $0 == snap.id }
                cacheLock.unlock()
            }

            var resp: [String: Any] = [
                "ok": skipped ? true : restored,
                "action": action,
                "snapshotId": snap.id,
                "restored": restored,
                "skipped": skipped,
                "clipboardChangedDuringPaste": clipboardChangedDuringPaste,
                "initialChangeCount": snap.initialChangeCount,
                "expectedChangeCount": expectedChangeCount,
                "currentChangeCount": currentChangeCount,
                "changeCount": finalChangeCount,
                "sequenceNumber": finalChangeCount,
                "itemCount": skipped ? snap.items.count : restoredItemCount,
                "representationCount": restoredRepCount,
                "types": snap.types,
                "formats": snap.types,
                "formatsRestored": restored ? snap.types : [String](),
                "text": snap.plainText,
                "length": snap.plainText.count
            ]
            if skipped {
                resp["reason"] = "clipboard_changed_during_paste"
            }
            return resp
        }

        var resultText = ""
        var changeCount = 0
        var previousChangeCount = 0
        if action == "set" || action == "clear" {
            try ensureNotPaused()
            let val = action == "clear" ? "" : strParam(p, "text")
            runOnMain {
                let pb = NSPasteboard.general
                previousChangeCount = pb.changeCount
                _ = pb.clearContents()
                if !val.isEmpty {
                    _ = pb.setString(val, forType: .string)
                }
                changeCount = pb.changeCount
            }
            resultText = val
            advanceMatchingSnapshotChangeCounts(
                previous: previousChangeCount,
                current: changeCount,
                explicitSnapId: strParam(p, "snapshotId")
            )

            return [
                "ok": true,
                "action": action,
                "text": resultText,
                "length": resultText.count,
                "changeCount": changeCount,
                "previousChangeCount": previousChangeCount,
                "sequenceNumber": changeCount,
                "previousSequenceNumber": previousChangeCount
            ]
        } else {
            runOnMain {
                let pb = NSPasteboard.general
                changeCount = pb.changeCount
                resultText = pb.string(forType: .string) ?? ""
            }
            return [
                "action": action,
                "text": resultText,
                "length": resultText.count,
                "changeCount": changeCount,
                "sequenceNumber": changeCount
            ]
        }
    }

    // MARK: Non-Bypassable Physical Confirmation

    private func handleRequestConfirm(_ p: [String: Any]) -> [String: Any] {
        if boolParam(p, "dryRun", false) {
            return [
                "ok": true,
                "approved": false,
                "dryRun": true,
                "physicalInputGuardActive": true,
                "syntheticCheck": "CGEventSourceStateID.hidSystemState+eventSourceUnixProcessID"
            ]
        }
        syncSharedSafetyState()
        stateLock.lock()
        let latched = killSwitchLatched
        stateLock.unlock()
        if latched {
            return [
                "ok": true,
                "approved": false,
                "physicalInputVerified": false,
                "syntheticRejectedCount": 0,
                "reason": "kill_switch_latched",
                "elapsedMs": 0
            ]
        }

        let title = strParam(p, "title", "Confirm Action")
        let detail = strParam(p, "detail", "Please verify this action with a physical mouse click or Enter key.")
        let riskTier = strParam(p, "riskTier", "tier_c")
        let timeoutMs = max(3000, min(60000, intParam(p, "timeoutMs", 20000)))

        var approved = false
        var verified = false
        var rejected = 0
        var reason = "cancelled"
        var elapsedMs: Int64 = 0

        let runBlock = {
            let ctrl = ConfirmPanelController(
                title: title,
                detail: detail,
                riskTier: riskTier,
                timeoutMs: timeoutMs,
                isSafetyTripped: { [weak self] in
                    guard let self = self else { return true }
                    self.syncSharedSafetyState()
                    self.stateLock.lock()
                    defer { self.stateLock.unlock() }
                    return self.killSwitchLatched || self.paused
                }
            )
            ctrl.runModal()
            approved = ctrl.approved
            verified = ctrl.physicalInputVerified
            rejected = ctrl.syntheticRejectedCount
            reason = ctrl.resultReason
            elapsedMs = ctrl.elapsedMs
        }
        if Thread.isMainThread { runBlock() } else { DispatchQueue.main.sync(execute: runBlock) }

        return [
            "ok": true,
            "approved": approved,
            "physicalInputVerified": verified,
            "syntheticRejectedCount": rejected,
            "reason": reason,
            "elapsedMs": elapsedMs
        ]
    }

    // MARK: On-Device Local OCR (Apple Vision VNRecognizeTextRequest)

    private func handleOcrRegion(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotKillSwitched()
        let startTime = Date()
        let requestedLang = strParam(p, "language").trimmingCharacters(in: .whitespacesAndNewlines)
        let capture = try captureWithScreenCaptureKit(p)

        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        if !requestedLang.isEmpty {
            request.recognitionLanguages = [requestedLang]
        }

        let handler = VNImageRequestHandler(cgImage: capture.image, options: [:])
        try handler.perform([request])

        let observations = request.results ?? []
        var lines: [String] = []
        lines.reserveCapacity(observations.count)
        for obs in observations {
            if let top = obs.topCandidates(1).first {
                let s = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
                if !s.isEmpty { lines.append(s) }
            }
        }
        let elapsedMs = Int64(Date().timeIntervalSince(startTime) * 1000.0)
        return [
            "ok": true,
            "window": capture.window,
            "text": lines.joined(separator: "\n"),
            "lines": lines,
            "language": requestedLang.isEmpty ? "auto" : requestedLang,
            "elapsedMs": elapsedMs,
            "engine": "apple_vision_ocr"
        ]
    }

    // MARK: System Audio Loopback (ScreenCaptureKit SCStream, macOS 13+)

    private func writeMono16kWav(path: String, samples: [Int16]) throws {
        let url = URL(fileURLWithPath: path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let sampleRate: UInt32 = 16000
        let channels: UInt16 = 1
        let bitsPerSample: UInt16 = 16
        let blockAlign: UInt16 = channels * (bitsPerSample / 8)
        let byteRate: UInt32 = sampleRate * UInt32(blockAlign)
        let dataBytes: UInt32 = UInt32(samples.count * 2)

        var data = Data(capacity: 44 + Int(dataBytes))
        func appendLE<T: FixedWidthInteger>(_ v: T) {
            var le = v.littleEndian
            withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
        }
        data.append(contentsOf: "RIFF".utf8)
        appendLE(UInt32(36) &+ dataBytes)
        data.append(contentsOf: "WAVE".utf8)
        data.append(contentsOf: "fmt ".utf8)
        appendLE(UInt32(16))
        appendLE(UInt16(1)) // PCM
        appendLE(channels)
        appendLE(sampleRate)
        appendLE(byteRate)
        appendLE(blockAlign)
        appendLE(bitsPerSample)
        data.append(contentsOf: "data".utf8)
        appendLE(dataBytes)
        for s in samples {
            appendLE(s)
        }
        try data.write(to: url, options: .atomic)
    }

    private func handleCaptureSystemAudio(_ p: [String: Any]) throws -> [String: Any] {
        try ensureNotPaused()
        #if canImport(ScreenCaptureKit)
        if #available(macOS 13.0, *) {
            guard CGPreflightScreenCaptureAccess() else {
                throw NativeError("macOS Screen Recording permission is required for ScreenCaptureKit system audio capture.")
            }
            var durationSec = doubleParam(p, "durationSec", 10.0)
            durationSec = max(1.0, min(60.0, durationSec))

            var outputPath = strParam(p, "outputPath")
            if outputPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let df = DateFormatter()
                df.dateFormat = "yyyyMMdd_HHmmss_SSS"
                df.timeZone = TimeZone(secondsFromGMT: 0)
                let stamp = df.string(from: Date())
                outputPath = resolveStateDir()
                    .appendingPathComponent("voice", isDirectory: true)
                    .appendingPathComponent("loopback_\(stamp).wav").path
            }

            let contentWaiter = LockedCallbackWaiter<SCShareableContent>()
            SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { content, err in
                contentWaiter.complete(value: content, error: err)
            }
            let (shareable, contentErr) = try contentWaiter.wait(
                timeoutSec: 5.0,
                timeoutMessage: "ScreenCaptureKit SCShareableContent timed out after 5s."
            )
            if let err = contentErr {
                throw NativeError("SCShareableContent failed: \(err.localizedDescription)")
            }
            guard let display = shareable?.displays.first else {
                throw NativeError("No active display available for ScreenCaptureKit audio capture.")
            }

            let filter = SCContentFilter(display: display, excludingWindows: [])
            let cfg = SCStreamConfiguration()
            cfg.capturesAudio = true
            cfg.excludesCurrentProcessAudio = true
            cfg.sampleRate = 48000
            cfg.channelCount = 2
            // Minimal video geometry required by ScreenCaptureKit even for audio-only capture
            cfg.width = 2
            cfg.height = 2
            cfg.minimumFrameInterval = CMTime(value: 1, timescale: 1)

            let delegate = AudioCaptureDelegate()
            let stream = SCStream(filter: filter, configuration: cfg, delegate: delegate)
            let audioQueue = DispatchQueue(label: "com.didrive.mac.audio.loopback")
            try stream.addStreamOutput(delegate, type: .audio, sampleHandlerQueue: audioQueue)

            let startWaiter = LockedCallbackWaiter<Void>()
            stream.startCapture { err in
                startWaiter.complete(value: (), error: err)
            }
            let (_, startErr) = try startWaiter.wait(
                timeoutSec: 4.0,
                timeoutMessage: "ScreenCaptureKit audio startCapture timed out after 4s."
            )
            if let err = startErr {
                throw NativeError("ScreenCaptureKit audio startCapture failed: \(err.localizedDescription)")
            }

            let endAt = Date().addingTimeInterval(durationSec)
            var abortedByKillSwitch = false
            while Date() < endAt {
                syncSharedSafetyState()
                stateLock.lock()
                let stop = paused || killSwitchLatched
                stateLock.unlock()
                if stop {
                    abortedByKillSwitch = true
                    break
                }
                Thread.sleep(forTimeInterval: 0.05)
            }

            let stopWaiter = LockedCallbackWaiter<Void>()
            stream.stopCapture { err in
                stopWaiter.complete(value: (), error: err)
            }
            _ = try stopWaiter.wait(
                timeoutSec: 3.0,
                timeoutMessage: "ScreenCaptureKit audio stopCapture timed out after 3s."
            )

            let (monoSrc, srcRate, streamErr) = delegate.snapshot()
            if let err = streamErr, monoSrc.isEmpty {
                throw NativeError("ScreenCaptureKit audio stream error: \(err.localizedDescription)")
            }

            let targetRate = 16000.0
            let maxOut = Int((durationSec * targetRate).rounded())
            var outCount = monoSrc.isEmpty ? 0 : Int((Double(monoSrc.count) * targetRate / max(1.0, srcRate)).rounded())
            if !abortedByKillSwitch && outCount > maxOut { outCount = maxOut }

            var pcmOut = [Int16](repeating: 0, count: outCount)
            var sumSq: Double = 0.0
            var peak: Double = 0.0
            for i in 0..<outCount {
                let pos = Double(i) * srcRate / targetRate
                let idx0 = min(monoSrc.count - 1, max(0, Int(floor(pos))))
                let idx1 = min(monoSrc.count - 1, idx0 + 1)
                let frac = Float(pos - Double(idx0))
                let raw = monoSrc[idx0] + (monoSrc[idx1] - monoSrc[idx0]) * frac
                let clamped = max(-1.0, min(1.0, raw))
                let absV = Double(abs(clamped))
                if absV > peak { peak = absV }
                sumSq += Double(clamped * clamped)
                pcmOut[i] = Int16((clamped * 32767.0).rounded())
            }
            let rms = outCount > 0 ? sqrt(sumSq / Double(outCount)) : 0.0
            try writeMono16kWav(path: outputPath, samples: pcmOut)
            let attrs = try? FileManager.default.attributesOfItem(atPath: outputPath)
            let fileBytes = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
            let durationMs = Int64((Double(outCount) * 1000.0 / targetRate).rounded())

            return [
                "ok": true,
                "path": outputPath,
                "durationMs": durationMs,
                "sampleRate": 16000,
                "channels": 1,
                "bytes": fileBytes,
                "rmsLevel": (rms * 1_000_000.0).rounded() / 1_000_000.0,
                "peakLevel": (peak * 1_000_000.0).rounded() / 1_000_000.0,
                "silent": peak < 0.005,
                "abortedByKillSwitch": abortedByKillSwitch,
                "engine": "screencapturekit_audio"
            ]
        }
        #endif
        throw NativeError("System audio loopback via ScreenCaptureKit requires macOS 13.0 or newer.")
    }
}

// MARK: - Entry Point

DiDriveDaemon.shared.start()
