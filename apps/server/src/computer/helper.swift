import Foundation
import ApplicationServices
import CoreGraphics
import AppKit

struct ToolError: Error {
    let code: String
    let message: String
}

func jsonValue(_ value: Any?) -> Any {
    if value == nil { return NSNull() }
    if let string = value as? String { return string }
    if let number = value as? NSNumber { return number }
    if let bool = value as? Bool { return bool }
    return String(describing: value ?? "")
}

func axAttr(_ element: AXUIElement, _ name: String) -> AnyObject? {
    var value: AnyObject?
    let error = AXUIElementCopyAttributeValue(element, name as CFString, &value)
    return error == .success ? value : nil
}

func axString(_ element: AXUIElement, _ name: String) -> String? {
    guard let value = axAttr(element, name) else { return nil }
    if let string = value as? String { return string }
    if let number = value as? NSNumber { return number.stringValue }
    return nil
}

func axBool(_ element: AXUIElement, _ name: String) -> Bool? {
    guard let value = axAttr(element, name) else { return nil }
    if let number = value as? NSNumber { return number.boolValue }
    return nil
}

func axPoint(_ element: AXUIElement, _ name: String) -> CGPoint? {
    guard let value = axAttr(element, name) else { return nil }
    if CFGetTypeID(value) != AXValueGetTypeID() { return nil }
    var point = CGPoint.zero
    let axValue = value as! AXValue
    guard AXValueGetValue(axValue, .cgPoint, &point) else { return nil }
    return point
}

func axSize(_ element: AXUIElement, _ name: String) -> CGSize? {
    guard let value = axAttr(element, name) else { return nil }
    if CFGetTypeID(value) != AXValueGetTypeID() { return nil }
    var size = CGSize.zero
    let axValue = value as! AXValue
    guard AXValueGetValue(axValue, .cgSize, &size) else { return nil }
    return size
}

func axChildren(_ element: AXUIElement) -> [AXUIElement] {
    guard let value = axAttr(element, kAXChildrenAttribute as String) else { return [] }
    if let children = value as? [AXUIElement] { return children }
    return []
}

func axActions(_ element: AXUIElement) -> [String] {
    var names: CFArray?
    let error = AXUIElementCopyActionNames(element, &names)
    guard error == .success, let array = names as? [String] else { return [] }
    return array
}

func axWindowNumber(_ element: AXUIElement) -> Int? {
    if let number = axAttr(element, "AXWindowNumber") as? NSNumber { return number.intValue }
    return nil
}

func windowMatches(_ element: AXUIElement, _ windowID: Int, _ targetTitle: String?, _ targetBounds: CGRect?) -> Bool {
    if let number = axWindowNumber(element), number == windowID { return true }
    if let title = targetTitle, let candidate = axString(element, kAXTitleAttribute as String), !title.isEmpty, candidate == title {
        if let bounds = targetBounds, let pos = axPoint(element, kAXPositionAttribute as String), let size = axSize(element, kAXSizeAttribute as String) {
            let rect = CGRect(origin: pos, size: size)
            if abs(rect.origin.x - bounds.origin.x) < 4 && abs(rect.origin.y - bounds.origin.y) < 4 &&
               abs(rect.size.width - bounds.size.width) < 4 && abs(rect.size.height - bounds.size.height) < 4 {
                return true
            }
        } else {
            return true
        }
    }
    return false
}

struct WindowInfo {
    let id: Int
    let pid: Int
    let app: String
    let title: String
    let bounds: CGRect
    let layer: Int
    let onScreen: Bool
}

func listWindows() -> [WindowInfo] {
    let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let raw = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else { return [] }
    var output: [WindowInfo] = []
    for item in raw {
        guard let number = item[kCGWindowNumber as String] as? Int,
              let pid = item[kCGWindowOwnerPID as String] as? Int,
              let boundsDict = item[kCGWindowBounds as String] as? [String: Any] else { continue }
        let app = (item[kCGWindowOwnerName as String] as? String) ?? ""
        let title = (item[kCGWindowName as String] as? String) ?? ""
        let layer = (item[kCGWindowLayer as String] as? Int) ?? 0
        let onScreen = (item[kCGWindowIsOnscreen as String] as? Bool) ?? true
        let x = (boundsDict["X"] as? NSNumber)?.doubleValue ?? 0
        let y = (boundsDict["Y"] as? NSNumber)?.doubleValue ?? 0
        let width = (boundsDict["Width"] as? NSNumber)?.doubleValue ?? 0
        let height = (boundsDict["Height"] as? NSNumber)?.doubleValue ?? 0
        let bounds = CGRect(x: x, y: y, width: width, height: height)
        if pid <= 0 || width < 80 || height < 60 { continue }
        if app.isEmpty { continue }
        // Skip system menu/dock/desktop layers; keep normal windows and common dialogs.
        if layer > 20 || layer < 0 { continue }
        output.append(WindowInfo(id: number, pid: pid, app: app, title: title, bounds: bounds, layer: layer, onScreen: onScreen))
    }
    return output
}

func findTargetWindow(pid: Int, windowID: Int?) -> WindowInfo? {
    let candidates = listWindows().filter { $0.pid == pid }
    if let id = windowID, let match = candidates.first(where: { $0.id == id }) { return match }
    return candidates.min(by: { lhs, rhs in
        // Prefer normal windows with a title and larger area.
        if lhs.layer != rhs.layer { return lhs.layer < rhs.layer }
        return lhs.bounds.width * lhs.bounds.height > rhs.bounds.width * rhs.bounds.height
    })
}

func axNode(_ element: AXUIElement, path: [Int], depth: Int, maxDepth: Int, maxNodes: inout Int, visited: inout Int) -> [String: Any] {
    visited += 1
    var node: [String: Any] = ["path": path]
    if let role = axString(element, kAXRoleAttribute as String) { node["role"] = role }
    if let subrole = axString(element, kAXSubroleAttribute as String), !subrole.isEmpty { node["subrole"] = subrole }
    if let title = axString(element, kAXTitleAttribute as String), !title.isEmpty { node["title"] = title }
    if let description = axString(element, kAXDescriptionAttribute as String), !description.isEmpty { node["description"] = description }
    if let helper = axString(element, kAXHelpAttribute as String), !helper.isEmpty { node["help"] = String(helper.prefix(200)) }
    if let identifier = axString(element, kAXIdentifierAttribute as String), !identifier.isEmpty { node["identifier"] = identifier }
    if let roleDescription = axString(element, kAXRoleDescriptionAttribute as String), !roleDescription.isEmpty { node["roleDescription"] = roleDescription }
    if let value = attrValueForJson(element) { node["value"] = value }
    if let enabled = axBool(element, kAXEnabledAttribute as String) { node["enabled"] = enabled }
    if let focused = axBool(element, kAXFocusedAttribute as String) { node["focused"] = focused }
    if let selected = axBool(element, kAXSelectedAttribute as String) { node["selected"] = selected }
    if let pos = axPoint(element, kAXPositionAttribute as String), let size = axSize(element, kAXSizeAttribute as String) {
        node["rect"] = ["x": pos.x, "y": pos.y, "width": size.width, "height": size.height]
    }
    let actions = axActions(element)
    if !actions.isEmpty { node["actions"] = actions }
    if depth < maxDepth && visited < maxNodes {
        var children: [[String: Any]] = []
        for (index, child) in axChildren(element).enumerated() {
            if visited >= maxNodes || children.count >= 80 { break }
            children.append(axNode(child, path: path + [index], depth: depth + 1, maxDepth: maxDepth, maxNodes: &maxNodes, visited: &visited))
        }
        if !children.isEmpty { node["children"] = children }
    }
    return node
}

func attrValueForJson(_ element: AXUIElement) -> Any? {
    guard let value = axAttr(element, kAXValueAttribute as String) else { return nil }
    if let string = value as? String { return String(string.prefix(300)) }
    if let number = value as? NSNumber { return number }
    if let array = value as? [Any] { return "array(\(array.count))" }
    return nil
}

func resolvePath(pid: Int, path: [Int]) -> AXUIElement? {
    let app = AXUIElementCreateApplication(pid_t(pid))
    var current: AXUIElement = app
    for index in path {
        let children = axChildren(current)
        guard index >= 0 && index < children.count else { return nil }
        current = children[index]
    }
    return current
}

func postPidKey(pid: Int, keyCode: CGKeyCode, flags: CGEventFlags, useUnicode: String? = nil) {
    guard let source = CGEventSource(stateID: .hidSystemState) else { return }
    let down = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: true)
    let up = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: false)
    down?.flags = flags
    up?.flags = flags
    if let text = useUnicode, !text.isEmpty {
        let units = Array(text.utf16)
        units.withUnsafeBufferPointer { buffer in
            down?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: buffer.baseAddress!)
            up?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: buffer.baseAddress!)
        }
    }
    if let down { down.postToPid(pid_t(pid)) }
    if let up { up.postToPid(pid_t(pid)) }
}

func keyCodeFor(_ token: String) -> CGKeyCode? {
    let value = token.lowercased()
    let map: [String: CGKeyCode] = [
        "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
        "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
        "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26,
        "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35,
        "return": 36, "enter": 36, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42,
        ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "tab": 48, "space": 49, " ": 49,
        "delete": 51, "backspace": 51, "escape": 53, "esc": 53, "home": 115, "pageup": 116,
        "forwarddelete": 117, "end": 119, "pagedown": 121, "left": 123, "right": 124,
        "down": 125, "up": 126, "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96,
        "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    ]
    return map[value]
}

func parseKeyCombo(_ combo: String) -> (CGKeyCode, CGEventFlags)? {
    let parts = combo.split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces).lowercased() }
    guard let keyToken = parts.last, let code = keyCodeFor(keyToken) else { return nil }
    var flags: CGEventFlags = []
    for part in parts.dropLast() {
        switch part {
        case "cmd", "command": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "alt", "option", "opt": flags.insert(.maskAlternate)
        case "ctrl", "control": flags.insert(.maskControl)
        case "fn": flags.insert(.maskSecondaryFn)
        default: return nil
        }
    }
    return (code, flags)
}

func emit(_ object: Any, exitCode: Int32 = 0) -> Never {
    let data: Data
    if let dict = object as? [String: Any], JSONSerialization.isValidJSONObject(dict) {
        data = (try? JSONSerialization.data(withJSONObject: dict, options: [.sortedKeys])) ?? Data("{\"ok\":false}".utf8)
    } else if JSONSerialization.isValidJSONObject(object) {
        data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("null".utf8)
    } else {
        data = Data("null".utf8)
    }
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
    exit(exitCode)
}

func fail(_ code: String, _ message: String, extra: [String: Any] = [:]) -> Never {
    var body: [String: Any] = ["ok": false, "error": code, "message": message]
    for (key, value) in extra { body[key] = value }
    emit(body, exitCode: 1)
}


func permissionStatus() -> [String: Any] {
    return [
        "ok": true,
        "accessibility": AXIsProcessTrusted(),
        "screenCapture": CGPreflightScreenCaptureAccess(),
    ]
}

/// 打开系统设置 → 隐私与安全性对应面板；系统提示不再弹出时用于动态引导授权。
func openPrivacyPane(_ modernAnchor: String) {
    if let url = URL(string: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?\(modernAnchor)"),
       NSWorkspace.shared.open(url) {
        return
    }
    if let legacy = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(modernAnchor)") {
        _ = NSWorkspace.shared.open(legacy)
    }
}

func windowsPayload() -> [String: Any] {
    let windows = listWindows().map { window -> [String: Any] in
        [
            "id": window.id,
            "pid": window.pid,
            "app": window.app,
            "title": window.title,
            "x": window.bounds.origin.x,
            "y": window.bounds.origin.y,
            "width": window.bounds.width,
            "height": window.bounds.size.height,
            "layer": window.layer,
            "onScreen": window.onScreen,
        ]
    }
    let running = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy != .prohibited }.map { app -> [String: Any] in
        [
            "pid": app.processIdentifier,
            "name": app.localizedName ?? "",
            "bundleID": app.bundleIdentifier ?? "",
            "active": app.isActive,
        ]
    }
    return [
        "ok": true,
        "frontmostPid": NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0,
        "windows": windows,
        "apps": running,
    ]
}

func snapshotPayload(pid: Int, windowID: Int?) -> [String: Any] {
    guard AXIsProcessTrusted() else {
        fail("accessibility_permission_denied", "Accessibility access is not granted; grant it in System Settings > Privacy & Security > Accessibility.")
    }
    let app = AXUIElementCreateApplication(pid_t(pid))
    let windows = listWindows().filter { $0.pid == pid }
    var windowElements: [AXUIElement] = []
    if let attrWindows = axAttr(app, kAXWindowsAttribute as String) as? [AXUIElement] {
        windowElements = attrWindows
    }
    var targetElements: [AXUIElement] = []
    if let id = windowID, let info = findTargetWindow(pid: pid, windowID: id) {
        if let match = windowElements.first(where: { windowMatches($0, id, info.title, info.bounds) }) {
            targetElements = [match]
        } else {
            targetElements = windowElements
        }
    } else if let info = findTargetWindow(pid: pid, windowID: nil) {
        if let id = info.id as Int?, let match = windowElements.first(where: { windowMatches($0, id, info.title, info.bounds) }) {
            targetElements = [match]
        } else {
            targetElements = windowElements
        }
    } else {
        targetElements = windowElements
    }
    if targetElements.isEmpty {
        // Fall back to application children so background apps with non-standard windows still expose controls.
        targetElements = [app]
    }
    var visited = 0
    var maxNodes = 500
    let nodes = targetElements.enumerated().map { index, element -> [String: Any] in
        axNode(element, path: [index], depth: 0, maxDepth: 8, maxNodes: &maxNodes, visited: &visited)
    }
    let windowPayloads = windows.map { window -> [String: Any] in
        [
            "id": window.id,
            "app": window.app,
            "title": window.title,
            "x": window.bounds.origin.x,
            "y": window.bounds.origin.y,
            "width": window.bounds.width,
            "height": window.bounds.height,
            "layer": window.layer,
        ]
    }
    return [
        "ok": true,
        "pid": pid,
        "windowID": (windowID ?? targetWindowID(pid: pid)) as Any,
        "windows": windowPayloads,
        "roots": nodes,
    ]
}

func targetWindowID(pid: Int) -> Int? {
    return findTargetWindow(pid: pid, windowID: nil)?.id
}

func clickAt(pid: Int, point: CGPoint) -> [String: Any] {
    let app = AXUIElementCreateApplication(pid_t(pid))
    var hit: AXUIElement?
    let error = AXUIElementCopyElementAtPosition(app, Float(point.x), Float(point.y), &hit)
    if error == .success, let element = hit {
        let actions = axActions(element)
        if actions.contains(kAXPressAction as String) {
            let pressError = AXUIElementPerformAction(element, kAXPressAction as CFString)
            if pressError == .success {
                return ["ok": true, "method": "ax_press", "role": axString(element, kAXRoleAttribute as String) ?? ""]
            }
        }
        // If an element was found but is not pressable, focus it and report so caller can use snapshot/type.
        let focusError = AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        if focusError == .success {
            return ["ok": true, "method": "ax_focus", "role": axString(element, kAXRoleAttribute as String) ?? ""]
        }
    }
    guard let source = CGEventSource(stateID: .hidSystemState) else {
        return ["ok": false, "error": "event_source_unavailable", "message": "Could not create a CGEventSource"]
    }
    let down = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left)
    let up = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left)
    if let down { down.postToPid(pid_t(pid)) }
    if let up { up.postToPid(pid_t(pid)) }
    return ["ok": true, "method": "cg_event_pid"]
}

func openApplication(query: String) -> [String: Any] {
    var url: URL?
    if query.contains("://"), let parsed = URL(string: query) {
        url = parsed
    } else if let found = NSWorkspace.shared.urlForApplication(withBundleIdentifier: query) {
        url = found
    } else {
        let dirs = ["/Applications", "/System/Applications", NSHomeDirectory() + "/Applications"]
        let needle = query.lowercased()
        for dir in dirs {
            guard let entries = try? FileManager.default.contentsOfDirectory(at: URL(fileURLWithPath: dir), includingPropertiesForKeys: nil) else { continue }
            if let match = entries.first(where: {
                let name = $0.lastPathComponent.lowercased()
                return $0.pathExtension == "app" && (name == needle + ".app" || name.contains(needle))
            }) {
                url = match
                break
            }
        }
    }
    guard let target = url else {
        return ["ok": false, "error": "application_not_found", "message": "Application not found: \(query)"]
    }
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = false
    configuration.createsNewApplicationInstance = false
    var pid: pid_t = 0
    var result: [String: Any] = ["ok": true, "path": target.path]
    let semaphore = DispatchSemaphore(value: 0)
    var openError: Error?
    NSWorkspace.shared.openApplication(at: target, configuration: configuration) { app, error in
        pid = app?.processIdentifier ?? 0
        openError = error
        semaphore.signal()
    }
    _ = semaphore.wait(timeout: .now() + 5)
    if let error = openError {
        return ["ok": false, "error": "open_failed", "message": error.localizedDescription]
    }
    result["pid"] = Int(pid)
    return result
}

func runCli(_ args: [String]) -> Never {
    guard let command = args.first else { fail("missing_command", "Usage: helper <status|request-permissions|windows|snapshot|press|set-value|focus|type|key|click-at|scroll|open-app>") }

    switch command {
    case "status":
        emit(permissionStatus())
    case "request-permissions":
        var accessibility = AXIsProcessTrusted()
        var screenCapture = CGPreflightScreenCaptureAccess()
        var prompted = false
        if !accessibility {
            let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
            _ = AXIsProcessTrustedWithOptions(options)
            prompted = true
            accessibility = AXIsProcessTrusted()
        }
        if !screenCapture {
            _ = CGRequestScreenCaptureAccess()
            prompted = true
            screenCapture = CGPreflightScreenCaptureAccess()
        }
        var settingsOpened: [String] = []
        // AI 的普通权限请求只触发系统授权提示，不自动拉起系统设置；
        // 只有用户显式点击「请求权限」（带 open-settings）时才打开对应面板，
        // 避免权限尚未生效时每次调用都弹系统设置窗口。
        let openSettings = args.contains("open-settings")
        if openSettings && !accessibility {
            openPrivacyPane("Privacy_Accessibility")
            settingsOpened.append("accessibility")
        }
        if openSettings && !screenCapture {
            openPrivacyPane("Privacy_ScreenCapture")
            settingsOpened.append("screenCapture")
        }
        emit([
            "ok": true,
            "accessibility": accessibility,
            "screenCapture": screenCapture,
            "prompted": prompted,
            "settingsOpened": settingsOpened,
        ])
    case "windows":
        emit(windowsPayload())
    case "snapshot":
        guard args.count >= 2, let pid = Int32(args[1]) else { fail("invalid_args", "snapshot <pid> [windowID]") }
        let windowID = args.count >= 3 ? Int(args[2]) : nil
        emit(snapshotPayload(pid: Int(pid), windowID: windowID))
    case "press":
        guard args.count >= 3, let pid = Int32(args[1]), let path = parsePath(args[2]) else { fail("invalid_args", "press <pid> <path>") }
        guard AXIsProcessTrusted() else { fail("accessibility_permission_denied", "Accessibility access is not granted; grant it in System Settings > Privacy & Security > Accessibility.") }
        guard let element = resolvePath(pid: Int(pid), path: path) else { fail("element_not_found", "Element path not found") }
        let actions = axActions(element)
        let preferred = [kAXPressAction as String, kAXConfirmAction as String, kAXPickAction as String, kAXShowMenuAction as String].first { actions.contains($0) }
        guard let action = preferred else { fail("action_unavailable", "Element has no press action", extra: ["actions": actions]) }
        let error = AXUIElementPerformAction(element, action as CFString)
        if error != .success { fail("action_failed", "AX action failed (\(error.rawValue))", extra: ["actions": actions]) }
        emit(["ok": true, "action": action, "actions": actions])
    case "set-value":
        guard args.count >= 4, let pid = Int32(args[1]), let path = parsePath(args[2]) else { fail("invalid_args", "set-value <pid> <path> <text>") }
        guard AXIsProcessTrusted() else { fail("accessibility_permission_denied", "Accessibility access is not granted; grant it in System Settings > Privacy & Security > Accessibility.") }
        guard let element = resolvePath(pid: Int(pid), path: path) else { fail("element_not_found", "Element path not found") }
        let text = args[3...].joined(separator: " ")
        let error = AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, text as CFString)
        if error != .success { fail("set_value_failed", "AX set value failed (\(error.rawValue))") }
        emit(["ok": true])
    case "focus":
        guard args.count >= 3, let pid = Int32(args[1]), let path = parsePath(args[2]) else { fail("invalid_args", "focus <pid> <path>") }
        guard AXIsProcessTrusted() else { fail("accessibility_permission_denied", "Accessibility access is not granted; grant it in System Settings > Privacy & Security > Accessibility.") }
        guard let element = resolvePath(pid: Int(pid), path: path) else { fail("element_not_found", "Element path not found") }
        let focusError = AXUIElementSetAttributeValue(element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        if focusError != .success { fail("focus_failed", "AX focus failed (\(focusError.rawValue))") }
        emit(["ok": true])
    case "type":
        guard args.count >= 3, let pid = Int32(args[1]) else { fail("invalid_args", "type <pid> <text>") }
        let text = args[2...].joined(separator: " ")
        for scalar in text {
            let units = Array(String(scalar).utf16)
            units.withUnsafeBufferPointer { buffer in
                guard let source = CGEventSource(stateID: .hidSystemState),
                      let down = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true),
                      let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false) else { return }
                down.keyboardSetUnicodeString(stringLength: units.count, unicodeString: buffer.baseAddress!)
                up.keyboardSetUnicodeString(stringLength: units.count, unicodeString: buffer.baseAddress!)
                down.postToPid(pid)
                up.postToPid(pid)
            }
            usleep(6_000)
        }
        emit(["ok": true, "characters": text.count])
    case "key":
        guard args.count >= 3, let pid = Int32(args[1]) else { fail("invalid_args", "key <pid> <combo>") }
        guard let parsed = parseKeyCombo(args[2]) else { fail("unknown_key", "Unknown key combo: \(args[2])") }
        postPidKey(pid: Int(pid), keyCode: parsed.0, flags: parsed.1)
        emit(["ok": true])
    case "click-at":
        guard args.count >= 4, let pid = Int32(args[1]), let x = Double(args[2]), let y = Double(args[3]) else { fail("invalid_args", "click-at <pid> <x> <y>") }
        guard AXIsProcessTrusted() else { fail("accessibility_permission_denied", "Accessibility access is not granted; grant it in System Settings > Privacy & Security > Accessibility.") }
        emit(clickAt(pid: Int(pid), point: CGPoint(x: x, y: y)))
    case "scroll":
        guard args.count >= 4, let pid = Int32(args[1]), let deltaY = Int32(args[2]), let deltaX = Int32(args[3]) else { fail("invalid_args", "scroll <pid> <deltaY> <deltaX>") }
        guard let source = CGEventSource(stateID: .hidSystemState),
              let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 2, wheel1: deltaY, wheel2: deltaX, wheel3: 0) else {
            fail("event_source_unavailable", "Could not create scroll event")
        }
        event.postToPid(pid)
        emit(["ok": true])
    case "open-app":
        guard args.count >= 2 else { fail("invalid_args", "open-app <bundle-id-or-name-or-path>") }
        emit(openApplication(query: args[1...].joined(separator: " ")))
    default:
        fail("unknown_command", "Unknown command: \(command)")
    }
}

@_cdecl("orange_computer_helper_run")
public func orangeComputerHelperRun(_ argc: Int32, _ argv: UnsafePointer<UnsafePointer<CChar>?>?) -> Int32 {
    var values: [String] = []
    if let argv = argv {
        for index in 0..<Int(argc) {
            if let value = argv[index] { values.append(String(cString: value)) }
        }
    }
    runCli(values.count > 1 ? Array(values.dropFirst()) : [])
}

func parsePath(_ raw: String) -> [Int]? {
    if raw.isEmpty || raw == "root" { return [] }
    return raw.split(separator: ".").compactMap { Int($0) }
}
