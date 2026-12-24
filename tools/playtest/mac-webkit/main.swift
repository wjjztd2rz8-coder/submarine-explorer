// The Mac's own WebKit (Safari's engine) in a plain window: loads a page with a script injected first, saves what it posts.
import Cocoa
import WebKit
let a = CommandLine.arguments // url, script file, output file, width, height, timeout s
let plain = a.count > 7 && a[7] == "plain"
/// A dark strip over the seen edge of a test window, so that macOS counts that window as covered.
func strip() -> NSWindow {
  let sc = NSScreen.main!.frame
  let c = NSWindow(contentRect: NSRect(x: sc.maxX - 70, y: sc.minY, width: 70, height: sc.height), styleMask: [.borderless], backing: .buffered, defer: false)
  c.isOpaque = true; c.backgroundColor = .black; c.level = .statusBar; c.ignoresMouseEvents = true
  c.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]; c.orderFrontRegardless(); return c
}
class D: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
  var w: NSWindow!, v: WKWebView!, link: CADisplayLink!, n = 0, long = 0, last = 0.0
  @objc func beat(_ l: CADisplayLink) { n += 1; let t = CACurrentMediaTime(); if last > 0 && t - last > 0.025 { long += 1 }; last = t }
  func note() {
    let p = ProcessInfo.processInfo
    v.evaluateJavaScript("window.__mp && (__mp.native ??= []).push([performance.now(), \(p.thermalState.rawValue), \(p.isLowPowerModeEnabled), \(n), \(long), \(w.occlusionState.contains(.visible)), \(w.isKeyWindow)])", completionHandler: nil)
    n = 0; long = 0
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.note() }
  }
  func applicationDidFinishLaunching(_ n: Notification) {
    let c = WKWebViewConfiguration()
    c.websiteDataStore = .nonPersistent()
    c.preferences.inactiveSchedulingPolicy = .none
    c.mediaTypesRequiringUserActionForPlayback = []
    let u = c.userContentController
    u.addUserScript(WKUserScript(source: try! String(contentsOfFile: a[2], encoding: .utf8), injectionTime: .atDocumentStart, forMainFrameOnly: false))
    u.add(self, name: "out")
    let f = NSRect(x: 0, y: 0, width: Double(a[4])!, height: Double(a[5])!)
    v = WKWebView(frame: f, configuration: c); v.navigationDelegate = self
    let sel = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
    if v.responds(to: sel) { typealias F = @convention(c) (NSObject, Selector, Bool) -> Void
      unsafeBitCast(v.method(for: sel), to: F.self)(v, sel, false) } else { print("no occlusion switch") }
    // `plain`: an ordinary window of an ordinary app, which macOS slows once others cover it.
    w = NSWindow(contentRect: f, styleMask: plain ? [.titled] : [.borderless], backing: .buffered, defer: false)
    w.title = "Bathyline test (muted)"; w.contentView = v; let sc = NSScreen.main!.frame
    if plain { w.center(); w.orderFrontRegardless() } else {
      // A strip at the right edge, above other windows and deaf to the mouse: seen by macOS, out of the way.
      w.setFrameOrigin(NSPoint(x: sc.maxX - 60, y: sc.minY + 60)); w.level = .floating; w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]; w.ignoresMouseEvents = true; w.orderFrontRegardless()
    }
    link = v.displayLink(target: self, selector: #selector(beat)); link.add(to: .main, forMode: .common); note()
    v.load(URLRequest(url: URL(string: a[1])!))
    DispatchQueue.main.asyncAfter(deadline: .now() + Double(a[6])!) {
      self.v.evaluateJavaScript("JSON.stringify({timeout:true,url:location.href,ready:!!window.__gameReady,mp:!!window.__mp,errors:window.__mp&&__mp.errors,line:document.querySelector('.line')&&document.querySelector('.line').className,descent:document.body.dataset.descent||null,vis:document.visibilityState,n:window.__mp&&__mp.frames.length,marks:window.__mp&&__mp.marks})") { r, e in
        try? ((r as? String) ?? "{\"timeout\":true,\"e\":\"\(String(describing: e))\"}").write(toFile: a[3], atomically: true, encoding: .utf8); exit(2) } }
  }
  func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) {
    // Behind whatever else is open. The window list says whether that hides it: see `visible` in the notes.
    if m.body as! String == "cover" { w.level = .normal; w.orderBack(nil); return }
    if m.body as! String == "uncover" { if !plain { w.level = .floating }; w.orderFrontRegardless(); return }
    try? (m.body as! String).write(toFile: a[3], atomically: true, encoding: .utf8); exit(0)
  }
}
let act = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleDisplaySleepDisabled], reason: "measuring")
let app = NSApplication.shared; app.setActivationPolicy(plain ? .regular : .accessory)
var held: NSWindow?
if a[1] == "cover" { // cover <seconds>: only the strip, for another browser's window
  held = strip(); DispatchQueue.main.asyncAfter(deadline: .now() + Double(a[2])!) { exit(0) }; app.run()
}
let d = D(); app.delegate = d; app.run()
