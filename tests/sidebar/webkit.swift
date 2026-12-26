// サンドボックスの中でも動く描画の検査器。WebKitLegacy はページを同じプロセスで描くので、Chrome と違ってソケットも別プロセスも要らない。
// 標準入力の JSON 1 行＝1 命令、標準出力の「@」で始まる JSON 1 行＝1 応答。ページは <root>/<path>.html から、headers.json のヘッダつきで返す。
import AppKit
import WebKit
setbuf(stdout, nil)
let root = CommandLine.arguments[1]
let headers = (try? JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: root + "/headers.json")))) as? [String: String] ?? [:]

final class Pages: URLProtocol {
  override class func canInit(with r: URLRequest) -> Bool { r.url?.scheme == "https" }
  override class func canonicalRequest(for r: URLRequest) -> URLRequest { r }
  override func startLoading() {
    let u = request.url!
    let key = u.path == "/" ? "/index" : u.path
    let data = FileManager.default.contents(atPath: root + key + ".html")
    let res = HTTPURLResponse(url: u, statusCode: data == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: headers)!
    client?.urlProtocol(self, didReceive: res, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: data ?? Data("not found".utf8))
    client?.urlProtocolDidFinishLoading(self)
  }
  override func stopLoading() {}
}
URLProtocol.registerClass(Pages.self)

func reply(_ o: [String: Any]) { print("@" + String(data: try! JSONSerialization.data(withJSONObject: o), encoding: .utf8)!) }

final class Loader: NSObject, WebFrameLoadDelegate {
  var waiting = false
  func webView(_ w: WebView!, didFinishLoadFor f: WebFrame!) { if waiting { waiting = false; DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { reply(["ok": true]) } } }
}
final class KeyWindow: NSWindow { override var canBecomeKey: Bool { true }; override var isKeyWindow: Bool { true } }

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let web = WebView(frame: NSRect(x: 0, y: 0, width: 390, height: 844), frameName: nil, groupName: nil)!
web.preferences.tabsToLinks = true
let win = KeyWindow(contentRect: web.frame, styleMask: [.borderless], backing: .buffered, defer: false)
win.contentView = web
win.setFrameOrigin(NSPoint(x: -4000, y: -4000)) // 画面の外に置く（本人の画面に出さない）
win.orderFrontRegardless()
NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: win) // フォーカスの輪が出る状態にする
let loader = Loader()
web.frameLoadDelegate = loader

func axTree(_ e: Any, _ depth: Int, _ out: inout [[String: Any]]) {
  guard depth < 60, let o = e as? NSObject else { return }
  func at(_ n: String) -> Any? { (o as AnyObject).accessibilityAttributeValue?(NSAccessibility.Attribute(rawValue: n)) ?? nil }
  var row: [String: Any] = [:]
  for (k, n) in [("role", "AXRole"), ("sub", "AXSubrole"), ("title", "AXTitle"), ("desc", "AXDescription"), ("cur", "AXARIACurrent"), ("help", "AXHelp")] { if let v = at(n) as? String, !v.isEmpty { row[k] = v } }
  if let v = at("AXValue") { row["value"] = "\(v)" }
  row["depth"] = depth
  out.append(row)
  for c in (at("AXChildren") as? [Any]) ?? [] { axTree(c, depth + 1, &out) }
}

func active() {
  if win.firstResponder !== web.mainFrame.frameView.documentView { win.makeFirstResponder(web.mainFrame.frameView.documentView) }
  NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: win)
}

func run(_ c: [String: Any]) {
  switch c["cmd"] as! String {
  case "size":
    let s = NSSize(width: c["w"] as! Int, height: c["h"] as! Int)
    win.setContentSize(s); web.frame = NSRect(origin: .zero, size: s); reply(["ok": true])
  case "scheme": app.appearance = NSAppearance(named: (c["v"] as! String) == "dark" ? .darkAqua : .aqua); win.appearance = app.appearance; reply(["ok": true])
  case "load": loader.waiting = true; web.mainFrame.load(URLRequest(url: URL(string: c["url"] as! String)!, cachePolicy: .reloadIgnoringLocalCacheData))
  case "js": web.preferences.isJavaScriptEnabled = c["v"] as! Bool; reply(["ok": true])
  case "eval": reply(["v": web.stringByEvaluatingJavaScript(from: c["src"] as! String) ?? ""])
  case "key":
    let k = c["code"] as! Int, ch = c["ch"] as! String
    let m: NSEvent.ModifierFlags = (c["shift"] as? Bool ?? false) ? .shift : []
    active()
    for t in [NSEvent.EventType.keyDown, .keyUp] { win.sendEvent(NSEvent.keyEvent(with: t, location: .zero, modifierFlags: m, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: win.windowNumber, context: nil, characters: ch, charactersIgnoringModifiers: ch, isARepeat: false, keyCode: UInt16(k))!) }
    reply(["ok": true])
  case "click":
    active()
    let p = NSPoint(x: c["x"] as! Double, y: Double(web.frame.height) - (c["y"] as! Double))
    for t in [NSEvent.EventType.leftMouseDown, .leftMouseUp] { win.sendEvent(NSEvent.mouseEvent(with: t, location: p, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: win.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!) }
    reply(["ok": true])
  case "shot":
    web.display()
    let r = web.bitmapImageRepForCachingDisplay(in: web.bounds)!
    web.cacheDisplay(in: web.bounds, to: r)
    try! r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: c["out"] as! String)); reply(["ok": true])
  case "ax": var out: [[String: Any]] = []; axTree(web.mainFrame.frameView.documentView as Any, 0, &out); reply(["v": out])
  default: reply(["err": "unknown"])
  }
}
DispatchQueue.global().async {
  while let l = readLine() { let c = try! JSONSerialization.jsonObject(with: Data(l.utf8)) as! [String: Any]; DispatchQueue.main.async { run(c) } }
  exit(0)
}
app.run()
