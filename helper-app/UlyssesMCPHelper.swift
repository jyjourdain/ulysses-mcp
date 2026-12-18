import Cocoa
import Security
import ApplicationServices

// The token never passes through the model, command line or callback file.
let key: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "com.ulysses-mcp.editorial",
    kSecAttrAccount as String: NSUserName()
]
func saveToken(_ token: String) -> Bool {
    let attributes = [kSecValueData as String: Data(token.utf8)]
    let status = SecItemUpdate(key as CFDictionary, attributes as CFDictionary)
    if status == errSecItemNotFound {
        return SecItemAdd(key.merging(attributes) { _, v in v } as CFDictionary, nil) == errSecSuccess
    }
    return status == errSecSuccess
}
func token() -> String? {
    var query = key
    query[kSecReturnData as String] = true
    var value: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess,
          let data = value as? Data else { return nil }
    return String(data: data, encoding: .utf8)
}

func attribute(_ item: AXUIElement, _ name: String) -> CFTypeRef? {
    var result: CFTypeRef?
    guard AXUIElementCopyAttributeValue(item, name as CFString, &result) == .success else { return nil }
    return result
}

// Experimental. Only operate on a focused, unformatted sheet after a local confirmation.
func replaceFocused(_ from: String, _ to: String) {
    guard AXIsProcessTrusted(),
          let app = NSWorkspace.shared.frontmostApplication,
          ["com.soulmen.ulysses-setapp","com.soulmen.ulysses3"].contains(app.bundleIdentifier),
          let raw = attribute(AXUIElementCreateApplication(app.processIdentifier), kAXFocusedUIElementAttribute),
          CFGetTypeID(raw) == AXUIElementGetTypeID() else { exit(4) }
    let field = raw as! AXUIElement
    guard attribute(field, kAXIdentifierAttribute) as? String == "sheetTextView",
          attribute(field, kAXValueAttribute) as? String == from else { exit(4) }
    let alert = NSAlert()
    alert.messageText = "Replace the active Ulysses sheet?"
    alert.informativeText = "Before:\n" + String(from.prefix(250)) + "\n\nAfter:\n" + String(to.prefix(250))
    alert.addButton(withTitle: "Cancel")
    alert.addButton(withTitle: "Replace")
    guard alert.runModal() == .alertSecondButtonReturn,
          attribute(field, kAXValueAttribute) as? String == from,
          AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, to as CFString) == .success
          else { exit(4) }
}

if CommandLine.arguments.dropFirst().first == "--request" {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let fields = try? JSONDecoder().decode([String:String].self, from: input) else { exit(2) }
    if let from = fields["from"], let to = fields["to"] {
        replaceFocused(from, to)
        exit(0)
    }
    guard let raw = fields["url"], var components = URLComponents(string: raw),
          components.scheme == "ulysses", components.host == "x-callback-url" else { exit(2) }
    if fields["authenticated"] == "yes" {
        guard let secret = token() else { exit(3) }
        components.queryItems = (components.queryItems ?? []) + [URLQueryItem(name:"access-token", value:secret)]
    }
    guard let url = components.url else { exit(2) }
    let configuration = NSWorkspace.OpenConfiguration()
    configuration.activates = fields["background"] != "yes"
    NSWorkspace.shared.open(url, configuration:configuration) { _, error in exit(error == nil ? 0 : 2) }
    RunLoop.main.run()
    exit(2)
}

let directory = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Application Support/ulysses-mcp/tmp")
final class UlyssesMCPHelper: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        NSAppleEventManager.shared().setEventHandler(self,
            andSelector:#selector(receive(_:withReplyEvent:)),
            forEventClass:AEEventClass(kInternetEventClass), andEventID:AEEventID(kAEGetURL))
    }
    @objc func receive(_ event:NSAppleEventDescriptor, withReplyEvent reply:NSAppleEventDescriptor) {
        guard let raw = event.paramDescriptor(forKeyword:keyDirectObject)?.stringValue,
              let url = URLComponents(string:raw), url.scheme == "ulysses-editorial-callback",
              let host = url.host, ["x-success","x-error","x-cancel"].contains(host) else { return }
        var values = [String:String]()
        for item in url.queryItems ?? [] { values[item.name] = item.value ?? "" }
        guard let id = values["callbackId"],
              id.range(of:"^[a-z-]+-[a-f0-9]{48}$",options:.regularExpression) != nil else { return }
        let marker = directory.appendingPathComponent("pending-" + id)
        guard (try? FileManager.default.removeItem(at:marker)) != nil else { return }
        var failed = host != "x-success"
        let secret = values.removeValue(forKey:"access-token")
        if id.hasPrefix("authorize-") {
            if !failed, let secret = secret, !secret.isEmpty { failed = !saveToken(secret) }
            else { failed = true }
            values = ["authorized":failed ? "NO":"YES"]
        }
        let result:[String:Any] = ["callbackId":id,"data":failed ? [:] : values,"isError":failed]
        let path = directory.appendingPathComponent("callback-" + id + ".json")
        guard let data = try? JSONSerialization.data(withJSONObject:result) else { return }
        try? data.write(to:path,options:.atomic)
    }
}
umask(0o077)
let app = NSApplication.shared
let helper = UlyssesMCPHelper()
app.delegate = helper
app.setActivationPolicy(.accessory)
try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
try String(getpid()).write(to:directory.appendingPathComponent("editorial-helper.pid"),atomically:true,encoding:.utf8)
app.run()
