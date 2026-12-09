// Torque Wi-Fi: tells Torque the name of the Wi-Fi network this Mac is on. Since macOS 14.4 the system gives that name only to
// apps allowed to use Location Services, and an Electron app cannot ask for that, so this small app inside Torque asks instead.
// It never reads where the computer is. Built by tools/build-mac-wifi.cjs; used by src/network.cjs.
//   torque-wifi              prints {"location":"allowed|ask|denied|off","ssid":"…","rssi":-50,"channel":36}
//   torque-wifi --ask        asks for Location Services first, if it has not been asked yet, and waits for the answer
//   --out PATH               writes the line to PATH instead (a launch through `open`, which keeps no output)
import CoreLocation
import CoreWLAN
import Foundation

final class Asker: NSObject, CLLocationManagerDelegate {
    let manager = CLLocationManager()
    var heard = false, answered = false
    override init() { super.init(); manager.delegate = self }
    // Called once soon after the manager is made, with the answer macOS has; read before that, it says .notDetermined.
    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        heard = true
        if m.authorizationStatus != .notDetermined { answered = true }
    }
}

let args = CommandLine.arguments
let asker = Asker()
let wait = { (done: () -> Bool, seconds: Double) in
    let end = Date().addingTimeInterval(seconds)
    while !done() && Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.05)) }
}
wait({ asker.heard }, 2)
if args.contains("--ask") && asker.manager.authorizationStatus == .notDetermined {
    asker.manager.requestWhenInUseAuthorization()
    wait({ asker.answered }, 120)
}

var location = "denied"
if !CLLocationManager.locationServicesEnabled() { location = "off" }
else if asker.manager.authorizationStatus == .notDetermined { location = "ask" }
else if asker.manager.authorizationStatus.rawValue >= CLAuthorizationStatus.authorizedAlways.rawValue { location = "allowed" }

var line: [String: Any] = ["location": location]
if let wifi = CWWiFiClient.shared().interface() {
    if let ssid = wifi.ssid(), !ssid.isEmpty { line["ssid"] = ssid }
    line["rssi"] = wifi.rssiValue()
    if let channel = wifi.wlanChannel() { line["channel"] = channel.channelNumber }
    if let device = wifi.interfaceName { line["device"] = device }
}
let data = (try? JSONSerialization.data(withJSONObject: line)) ?? Data("{}".utf8)
if let i = args.firstIndex(of: "--out"), i + 1 < args.count {
    try? data.write(to: URL(fileURLWithPath: args[i + 1]), options: .atomic)
} else {
    FileHandle.standardOutput.write(data + Data("\n".utf8))
}
