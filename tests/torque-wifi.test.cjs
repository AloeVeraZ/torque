'use strict';
// Torque's Wi-Fi helper for a Control Hub (src/onbot/TorqueWifi.java), unchanged, under the simulator's JDK against stand-ins for the
// Android and FTC SDK 12.0 classes it uses (signatures from the android.jar and onbotjava-classes.jar OnBot Java compiles against).
// The radio they share is tests/fixtures/torque-wifi/fake/World.java: its rules were read in the sources of Android 7.1.2 and the SDK,
// not seen on a hub. The scenarios are in Check.java beside it. TORQUE_WIFI_SOURCE names another copy of the helper to run them on.
require('./no-robot.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFile,execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..'),bin=n=>path.join(root,'sim-runtime/java/bin',process.platform==='win32'?n+'.exe':n);
const source=process.env.TORQUE_WIFI_SOURCE||path.join(root,'src/onbot/TorqueWifi.java'),fixtures=path.join(__dirname,'fixtures/torque-wifi');

const NET='org/firstinspires/ftc/robotcore/internal/network/',WIFI='android/net/wifi/',OP='com/qualcomm/robotcore/eventloop/opmode/';
// Path: the class's text after its package line.
const STUBS={
  'android/content/Intent':`public class Intent { private final String action; public Intent(String action) { this.action = action; } public String getAction() { return action; }
    private String extra; private int value; public Intent with(String name, int v) { extra = name; value = v; return this; } public int getIntExtra(String name, int or) { return name.equals(extra) ? value : or; } }`,
  'android/content/IntentFilter':'public class IntentFilter { private final String action; public IntentFilter(String action) { this.action = action; } public String getAction() { return action; } }',
  'android/content/BroadcastReceiver':'public abstract class BroadcastReceiver {}',
  'android/app/Activity':`public class Activity extends android.content.Context {
    public void sendBroadcast(android.content.Intent i) { fake.World.broadcast(i.getAction()); }
    public android.content.Intent registerReceiver(android.content.BroadcastReceiver none, android.content.IntentFilter f) {
      return fake.World.noApNotice || !"android.net.wifi.WIFI_AP_STATE_CHANGED".equals(f.getAction()) ? null : new android.content.Intent(f.getAction()).with("wifi_state", fake.World.apState()); }
    public android.content.Context getApplicationContext() { return this; }
    public Object getSystemService(String name) { return "wifi".equals(name) ? fake.World.manager : null; } }`,
  'android/content/Context':'public abstract class Context { public abstract Context getApplicationContext(); public abstract Object getSystemService(String name); public abstract void sendBroadcast(Intent intent); }',
  [WIFI+'ScanResult']:'public final class ScanResult { public String SSID, BSSID, capabilities; public int level, frequency; }',
  [WIFI+'SupplicantState']:'public enum SupplicantState { DISCONNECTED, INTERFACE_DISABLED, INACTIVE, SCANNING, AUTHENTICATING, ASSOCIATING, ASSOCIATED, FOUR_WAY_HANDSHAKE, GROUP_HANDSHAKE, COMPLETED, DORMANT, UNINITIALIZED, INVALID }',
  [WIFI+'WifiConfiguration']:`public class WifiConfiguration { public static class KeyMgmt { public static final int NONE = 0, WPA_PSK = 1; } public String SSID, preSharedKey; public int networkId = -1; public java.util.BitSet allowedKeyManagement = new java.util.BitSet();
    // Hidden from apps on Android 7, as the three classes below are.
    public android.net.StaticIpConfiguration fixed; private android.net.IpConfiguration.IpAssignment how = android.net.IpConfiguration.IpAssignment.DHCP;
    public android.net.IpConfiguration.IpAssignment getIpAssignment() { return how; } public void setIpAssignment(android.net.IpConfiguration.IpAssignment h) { how = h; }
    public void setStaticIpConfiguration(android.net.StaticIpConfiguration s) { fixed = s; } }`,
  'android/net/IpConfiguration':'public class IpConfiguration { public enum IpAssignment { STATIC, DHCP, UNASSIGNED } }',
  'android/net/StaticIpConfiguration':'public class StaticIpConfiguration { public LinkAddress ipAddress; public java.net.InetAddress gateway; public final java.util.ArrayList<java.net.InetAddress> dnsServers = new java.util.ArrayList<>(); }',
  'android/net/LinkAddress':'public class LinkAddress { final java.net.InetAddress a; public final int bits; public LinkAddress(java.net.InetAddress a, int bits) { this.a = a; this.bits = bits; } public java.net.InetAddress getAddress() { return a; } }',
  'android/net/DhcpInfo':'public class DhcpInfo { public int ipAddress, gateway, netmask, dns1, dns2; }',
  [WIFI+'WifiInfo']:`public class WifiInfo { final String ssid; final SupplicantState state; final int ip, id; public WifiInfo(String ssid, SupplicantState state, int ip, int id) { this.ssid = ssid; this.state = state; this.ip = ip; this.id = id; }
    public String getSSID() { return ssid; } public SupplicantState getSupplicantState() { return state; } public int getIpAddress() { return ip; } public int getNetworkId() { return id; } }`,
  [WIFI+'WifiManager']:`public class WifiManager {
    public static final int WIFI_STATE_DISABLING = 0, WIFI_STATE_DISABLED = 1, WIFI_STATE_ENABLING = 2, WIFI_STATE_ENABLED = 3, WIFI_STATE_UNKNOWN = 4;
    public static final String UNKNOWN_SSID = "<unknown ssid>";
    public boolean setWifiEnabled(boolean on) { return fake.World.setWifi(on); } public int getWifiState() { return fake.World.wifiState(); }
    public java.util.List<WifiConfiguration> getConfiguredNetworks() { return fake.World.configured(); } public int addNetwork(WifiConfiguration c) { return fake.World.addNetwork(c); }
    public boolean removeNetwork(int id) { return fake.World.removeNetwork(id); } public boolean enableNetwork(int id, boolean only) { return fake.World.enableNetwork(id, only); }
    public boolean reconnect() { return fake.World.reconnect(); } public boolean disconnect() { return fake.World.disconnect(); } public boolean saveConfiguration() { return fake.World.saveConfiguration(); } public boolean startScan() { return true; }
    public int updateNetwork(WifiConfiguration c) { return fake.World.updateNetwork(c); } public android.net.DhcpInfo getDhcpInfo() { return fake.World.dhcp(); }
    public java.util.List<ScanResult> getScanResults() { return fake.World.scan(); } public WifiInfo getConnectionInfo() { return fake.World.info(); } }`,
  // The wait at a robot restart is FtcRobotControllerService$RobotSetupRunnable.waitForNetworkConnection, a second between its looks.
  'com/qualcomm/ftccommon/FtcRobotControllerService':`import com.qualcomm.robotcore.wifi.NetworkConnection; public class FtcRobotControllerService { private NetworkConnection networkConnection;
    public FtcRobotControllerService(NetworkConnection c) { networkConnection = c; } public NetworkConnection getNetworkConnection() { return networkConnection; }
    public void waitForNetworkConnection() { while (!networkConnection.isConnected()) { networkConnection.onWaitForConnection(); fake.World.waits++; try { Thread.sleep(20); } catch (InterruptedException e) { return; } } } }`,
  [OP+'OpModeManager']:'public interface OpModeManager { String DEFAULT_OP_MODE_NAME = "$Stop$Robot$"; }',
  [OP+'OpModeManagerImpl']:`public class OpModeManagerImpl { static final OpModeManagerImpl it = new OpModeManagerImpl(); public static OpModeManagerImpl getOpModeManagerOfActivity(android.app.Activity a) { return it; }
    public com.qualcomm.robotcore.robot.RobotState getRobotState() { return fake.World.robot; } public String getActiveOpModeName() { return fake.World.opMode; } }`,
  'com/qualcomm/robotcore/robot/RobotState':'public enum RobotState { UNKNOWN, NOT_STARTED, INIT, RUNNING, STOPPED, EMERGENCY_STOP }',
  'com/qualcomm/robotcore/util/Device':'public class Device { public static boolean isRevControlHub() { return fake.World.controlHub; } }',
  'com/qualcomm/robotcore/util/RobotLog':'public class RobotLog { public static void ii(String tag, String s) { fake.World.log.add(s); } public static void ee(String tag, Throwable t, String s) { fake.World.log.add(s + " " + t); } }',
  // The real one also has getWebServer, getRegistered and registerObserver, which the helper never calls.
  'com/qualcomm/robotcore/util/WebHandlerManager':'public interface WebHandlerManager { void register(String path, org.firstinspires.ftc.robotcore.internal.webserver.WebHandler h); }',
  'com/qualcomm/robotcore/wifi/NetworkType':'public enum NetworkType { WIFIDIRECT, LOOPBACK, SOFTAP, WIRELESSAP, RCWIRELESSAP, UNKNOWN_NETWORK_TYPE }',
  'com/qualcomm/robotcore/wifi/NetworkConnection':`import org.firstinspires.ftc.robotcore.internal.network.*; public abstract class NetworkConnection {
    public enum NetworkEvent { UNKNOWN } public enum ConnectStatus { NOT_CONNECTED, CONNECTING, CONNECTED, GROUP_OWNER, ERROR }
    public interface NetworkConnectionCallback { CallbackResult onNetworkConnectionEvent(NetworkEvent e); }
    protected android.content.Context context; protected NetworkConnectionCallback callback; protected final android.net.wifi.WifiManager wifiManager;
    public NetworkConnection(android.content.Context c) { context = c; wifiManager = (android.net.wifi.WifiManager) c.getApplicationContext().getSystemService("wifi"); }
    public NetworkConnectionCallback getCallback() { return callback; } public int getWifiChannel() { return 0; } public void setCallback(NetworkConnectionCallback c) { callback = c; }
    public abstract NetworkType getNetworkType(); public abstract String getConnectionOwnerMacAddress(); public abstract String getConnectionOwnerName(); public abstract String getDeviceName();
    public abstract String getFailureReason(); public abstract String getInfo(); public abstract String getPassphrase(); public abstract boolean isConnected(); public abstract ConnectStatus getConnectStatus();
    public abstract java.net.InetAddress getConnectionOwnerAddress(); public abstract void cancelPotentialConnections(); public abstract void connect(String a); public abstract void connect(String a, String b);
    public abstract void createConnection(); public abstract void detectWifiReset(); public abstract void disable(); public abstract void discoverPotentialConnections(); public abstract void enable();
    public abstract void onWaitForConnection(); public abstract void setNetworkSettings(String a, String b, ApChannel c) throws InvalidNetworkSettingException; }`,
  'org/firstinspires/ftc/ftccommon/external/WebHandlerRegistrar':'import java.lang.annotation.*; @Retention(RetentionPolicy.RUNTIME) @Target(ElementType.METHOD) public @interface WebHandlerRegistrar {}',
  [NET+'ApChannel']:'public enum ApChannel { UNKNOWN }',
  [NET+'CallbackResult']:'public enum CallbackResult { NOT_HANDLED, HANDLED, HANDLED_CONTINUE }',
  [NET+'InvalidNetworkSettingException']:'public class InvalidNetworkSettingException extends Exception { public InvalidNetworkSettingException(String s) { super(s); } }',
  // As the real one: the driving link opens only after a shutdown, and only while the connection says it is connected. shutdown() leaves
  // the peer flag as it is, and only the private updatePeerStatus clears it, which stops a running op mode. The two driverStation methods
  // are the harness's: a Driver Station that connects, and one that says goodbye. One whose address is gone is dropped by World.peer().
  [NET+'NetworkConnectionHandler']:`import com.qualcomm.robotcore.wifi.NetworkConnection; public class NetworkConnectionHandler { static final NetworkConnectionHandler it = new NetworkConnectionHandler();
    protected NetworkConnection networkConnection = fake.World.own; protected volatile boolean setupNeeded;
    public static NetworkConnectionHandler getInstance() { return it; } public NetworkConnection getNetworkConnection() { return networkConnection; }
    public boolean isPeerConnected() { return fake.World.peer(); } public boolean isShutDown() { return setupNeeded; } public void shutdown() { fake.World.closeLink(); setupNeeded = true; }
    public CallbackResult handleConnectionInfoAvailable() { if (networkConnection.isConnected() && setupNeeded) { setupNeeded = false; fake.World.openLink(networkConnection.getConnectionOwnerAddress()); } return CallbackResult.HANDLED; }
    private void updatePeerStatus(boolean connected, boolean other) { fake.World.peer = connected; if (!connected) fake.World.stopOpMode(); }
    public boolean driverStationConnects() { return fake.World.driverStation(); } public void driverStationLeaves() { if (!setupNeeded) updatePeerStatus(false, false); } }`,
  [NET+'WifiUtil']:'public class WifiUtil { public static boolean isWifiApEnabled() { return fake.World.hotspot(); } }',
  'org/firstinspires/ftc/robotcore/internal/system/AppAliveNotifier':'public class AppAliveNotifier { static final AppAliveNotifier it = new AppAliveNotifier(); public static AppAliveNotifier getInstance() { return it; } public void notifyAppAlive() { fake.World.alive++; } }',
  'org/firstinspires/ftc/robotcore/internal/webserver/WebHandler':'import fi.iki.elonen.NanoHTTPD; public interface WebHandler { NanoHTTPD.Response getResponse(NanoHTTPD.IHTTPSession s) throws java.io.IOException, NanoHTTPD.ResponseException; }',
  'fi/iki/elonen/NanoHTTPD':`import java.util.*; public abstract class NanoHTTPD {
    public enum Method { GET, PUT, POST, DELETE, HEAD, OPTIONS } public static final class ResponseException extends Exception {}
    public interface IHTTPSession { String getRemoteIpAddress(); Map<String, String> getHeaders(); Method getMethod(); java.io.InputStream getInputStream(); }
    public static class Response { public interface IStatus { int getRequestStatus(); }
      public enum Status implements IStatus { OK(200), BAD_REQUEST(400), FORBIDDEN(403), CONFLICT(409); final int c; Status(int c) { this.c = c; } public int getRequestStatus() { return c; } }
      public IStatus status; public byte[] data; public boolean closed; public final Map<String, String> headers = new HashMap<>();
      public void addHeader(String k, String v) { headers.put(k, v); } public void closeConnection(boolean c) { closed = c; } }
    public static Response newFixedLengthResponse(Response.IStatus s, String type, String text) { Response r = new Response(); r.status = s; r.data = text.getBytes(java.nio.charset.StandardCharsets.UTF_8); return r; } }`
};

const SCENARIOS={
  'first-join':'a first join: on the Wi-Fi at its address, the SDK’s two places answered, the driving link opened there',
  'wrong-password':'a wrong password: taken out again, back on the hotspot, nothing left behind',
  'weak-signal':'the right password, and a first handshake lost on a weak signal: the second one joins',
  'not-in-range':'not in range: the names around are told',
  'location-off':'no scan list: not found by the supplicant alone, and joined when it is there',
  'open':'a network with no password is never joined',
  'needs-password':'a network with a password, typed without one','bad-password':'a password too short to be one',
  'sign-in':'a network that asks for a sign-in','wpa3':'WPA3 alone','wep':'WEP',
  'no-address':'joined, but no address comes','hotspot-mid-join':'something turns the hotspot on during a join','store':'Android refuses to store the network',
  'lost':'the Wi-Fi goes away for long: back on the hotspot until the next start','lost-briefly':'the Wi-Fi goes away briefly: the robot stays, asks Android to look again, and the driving link is left alone',
  'look-again':'on the hotspot because the Wi-Fi went away: it is looked for again, and joined once it is there','look-again-slower':'each look comes after twice as long',
  'look-again-someone-there':'no look while a device is on the hotspot','look-again-unreadable':'no look when the hub does not say who is on the hotspot',
  'look-again-driver-station':'no look under a Driver Station, nor soon after','look-again-ds-late':'a Driver Station that connects as a look begins keeps the robot',
  'look-again-by-hand':'a hotspot a person turned on stays on','look-again-gave-up':'no look after the Wi-Fi refused the robot twice',
  'look-again-switched-off':'switched off during a look: not counted as an unfinished start',
  'same-address':'the router gives another address at a later join: the robot takes its old one back','same-address-restart':'the same at the next start, with the router asked first',
  'same-address-taken':'another device has the old address: the robot keeps the new one','same-address-unheard':'the router does not answer, so nobody can tell whether the old address is free: the new one is kept','same-address-other-network':'the old address is not of this network: the new one is kept',
  'same-address-fails':'the old address does not work: back to the router’s, and not tried again','same-address-rubbish':'a damaged address in the state file is left out',
  'same-address-other-router':'after a short loss the robot keeps its fixed address behind the same router, and asks another router for one','same-address-other-router-ds':'the same with a Driver Station on the cable: not before it is gone','same-address-joined-early':'Android joins by itself at the old address, which another device has by now: the robot leaves it',
  'new-address':'a new address on the Wi-Fi: the driving link moves there','hotspot-by-something-else':'something else turns the hotspot on: the helper steps aside',
  'start':'a start with a saved Wi-Fi: nothing moves until the robot is up, then the saved Wi-Fi is tried at once','start-driver-station':'a start with a Driver Station connected: the robot stays',
  'start-op-mode':'a start with an op mode running: the robot stays','start-unfinished':'two unfinished tries: no third','start-leftover':'only a leftover first try in the file: nothing moves',
  'start-forgotten':'a start when Android no longer has the network','stuck':'the hotspot does not come back after a first try: it is asked for until it does',
  'stuck-saved':'the same with a saved Wi-Fi: the next start leaves it alone','again':'do=again after a start that found the robot in use',
  'forget-on-wifi':'do=forget on the Wi-Fi','forget-on-hotspot':'do=forget on the hotspot, with a saved Wi-Fi','forget-nothing':'do=forget with nothing saved: the hotspot stays on',
  'change':'from one Wi-Fi to another','change-fails':'from one Wi-Fi to another that fails: neither is kept',
  'restart-mid-move':'a robot restart during a move waits, and asks for no hotspot','page':'the page: who may ask, what it refuses, how it decodes',
  'second-activity':'a second activity: the same helper and thread, and its service is the one swapped','second-service-on-wifi':'a new service while on the Wi-Fi asks for the hotspot: the helper steps aside',
  'save-fails':'the state file cannot be written once the move has begun','save-fails-stays':'the state file cannot be written at a start: the hotspot never goes off','rubbish-file':'a state file with rubbish in it is an empty one',
  'peer-cleared':'a Driver Station connected as a join begins: the SDK is told it is gone, and another connects on the Wi-Fi',
  'op-mode-between':'an op mode starts between the page’s request and the move, join or forget: nothing moves',
  'no-open-twin':'a stronger open network of the same name never decides: the one with a password is joined','open-only':'only an open network of that name: never joined',
  'non-ascii-password':'a password with other characters, or too short: refused before anything moves','long-password':'longer than a password can be is refused; 63 characters and 64 hex digits are joined',
  'taken':'another app’s network of that name: never joined, even with the password that works',
  'kept-old-name':'an earlier Wi-Fi Android will not give up: another is still joined','save-before-move':'the state file cannot be written when a join is asked: the hotspot never drops',
  'store-not-persisted':'Android cannot write a new network down: nothing left behind',
  'save-before-first-join':'the same on a robot with no saved Wi-Fi','stored-without-password':'a network of that name stored without a password is not joined','refusals-at-starts':'a password changed at the router: two starts, then no more until asked again',
  'absent-at-starts':'a Wi-Fi that is not there is tried at every start','gaveup-cleared':'a new join clears why the robot stayed, even when it fails',
  'previous-network-shown':'Android still shows the network before: the new one is waited for','same-name-wrong-password':'the same Wi-Fi again with a wrong password: the old connection is not taken for success',
  'key-renewal':'a key renewal moves nothing','watch-under-op-mode':'the Wi-Fi goes away under an op mode: nothing moves until the SDK has stopped it',
  'watch-op-mode-alone':'an op mode with no Driver Station does not hold the robot on a Wi-Fi that is gone','no-hotspot-guard':'neither network for ten ticks: taken back to the hotspot, and again',
  'hotspot-stops-nothing-saved':'nothing saved, and the hotspot stops by itself: brought back','hotspot-restart-brief':'a hotspot that is gone for a few seconds is left alone',
  'wifi-on-at-start':'a hub switched off on the Wi-Fi: client Wi-Fi goes off first, then the start runs as usual','address-late':'the hotspot’s address comes late: the link is not opened on the loopback',
  'sdk-opened-link':'a link the SDK opened by itself is closed and opened again','address-on-interface':'the robot is on the Wi-Fi only once an interface has the address',
  'second-load':'the class loaded anew: no second worker, and the page is still answered','stand-in-transparent':'standing in while neither moving nor joined, it answers as the SDK’s own connection',
  'unknown-app':'an app that cannot be told its Driver Station is gone: nothing moves',
  'unknown-app-saved':'the same with a saved Wi-Fi, asked to join another or the saved one: the file stays as it was','unknown-app-start':'the same at a start with a saved Wi-Fi',
  'phone':'not a Control Hub: no thread, no page, Android’s Wi-Fi never touched','start-nothing-saved-wifi-mode':'nothing saved and Android in Wi-Fi mode: the start turns it off',
  'slow-hotspot':'a hotspot that is slow to come up at a start is not asked for again',
  'hotspot-stays-on':'a hotspot that never goes off: the Driver Station on it is left alone','hotspot-stays-on-forget':'the same during forget',
  'move-off-wifi':'a move that begins on a Wi-Fi closes the link only once the old address is gone',
  'guard-refused-request':'a refused request that ends the guard’s wait leaves why the robot stayed as it was',
  'hotspot-by-something-else-error':'an error while stepping aside still ends with the link open on the hotspot',
  'start-request-refused':'a request that ends a start’s wait and is refused leaves no start behind','queued-request':'a request made while a move runs is refused, and taken the moment it ends',
  'guard-takes-a-request':'the guard bringing the hotspot back lets a request in, and it runs next','handshake':'one lost handshake and then silence',
  'init-wait':'join and forget wait out a robot restart','dead-loop-op-mode':'an op mode named after the event loop died does not count',
  'home-waits-for-wifi-off':'the way home closes the link only once client Wi-Fi is off','forget-kept':'forget with a network Android will not give up says so','forget-save':'forget when the file cannot be written at the end',
  'cut-join-written':'switched off during a first join, the Wi-Fi written down','cut-join-off':'switched off during a first join, just off the hotspot: nothing left over',
  'cut-join-app-looking':'the app stops during a first join, about to look: nothing left over',
  'cut-join-stored':'switched off during a first join, the network stored','cut-join-saved':'switched off during a first join, after Android wrote the network down','cut-join-link':'switched off during a first join, as the driving link opened',
  'cut-start-written':'switched off during a start, the try written down','cut-start-off':'switched off during a start, just off the hotspot','cut-start-joining':'switched off during a start, while joining',
  'cut-start-saved':'switched off during a start, joined','cut-start-link':'switched off during a start, as the driving link opened',
  'start-ds-late':'a Driver Station that connects after the start looked at it keeps the robot',
  'unknown-app-forget':'forget in an app whose network connection the helper cannot find says so and stays on the hotspot',
  'no-join':'the handshake is never reached: said as no join','handshake-unfinished':'a handshake still going when the time is up',
  'error-mid-join':'Android throws during a first join: the network and its password are taken out again',
  'save-name-fails':'joined, but the name cannot be written down: back on the hotspot, nothing kept',
  'cut-forget':'switched off during forget: the Wi-Fi is not joined again',
  'hotspot-ask-lost':'the hotspot is asked for again when the first ask is lost',
  'address-late-on-wifi':'the hotspot turned on by something else, its address late: the driving link still moves there',
  'error-at-start':'an error at a start with nothing saved: the hotspot is still looked after',
  'way-home-order':'the SDK’s own connection goes back only once client Wi-Fi is off',
  'hotspot-during-look':'the hotspot turned on while the Wi-Fi is looked for: that is the reason said',
  'refused-twice-any-kind':'a second refusal of another kind than the password also stops the tries',
  'refused-then-absent':'a Wi-Fi that is not there ends a run of refusals','refused-then-joined':'joining ends a run of refusals',
  'same-name-new-number':'the same Wi-Fi with a wrong password, stored under a new number: the old connection is still not taken for success',
  'asks-while-on':'the app asking for its connection on a Wi-Fi does not bring the hotspot back',
  'new-address-late':'a new address on the Wi-Fi that shows late: the driving link still opens there',
  'start-op-mode-late':'an op mode that starts after the move looked for one keeps the robot',
  'rename-fails':'the state file cannot take its name: nothing moves','bad-number':'a damaged number in the state file does not stop the helper',
  'service-holds-other':'an app whose service holds another connection: nothing moves',
  'leave-by-message':'a join asks the hub’s system to stop the hotspot, and it is still off well after',
  'leave-ignored':'a hub system that does not know the message: the join says so, and the robot keeps its hotspot and driving link',
  'leave-wifi-refused':'the hotspot stops and then Wi-Fi will not come on: home again',
  'forget-leaves-by-message':'forget from the hotspot leaves it by the message too','home-wants-hotspot':'the way home asks for the hotspot, and the hub’s system wants it on again',
  'taken-saved-name':'the saved name, now another app’s network, typed again: taken, and not also told as an older Wi-Fi',
  'forget-error':'an error during forget: it does not say the Wi-Fi is gone',
  'leave-no-notice':'a hub that never says the hotspot has stopped: the whole wait, then the join',
  'stand-ins':'the radio and the SDK stand-ins themselves keep the rules in World.java'
};
// Scenarios that show a bug the helper still has, and which one. They run, and are listed as to do instead of failing.
const KNOWN={};
// TORQUE_WIFI_ONLY=name,name runs those scenarios alone.
const RUN=process.env.TORQUE_WIFI_ONLY?.split(',')||Object.keys(SCENARIOS);

test('the Wi-Fi helper is marked as Torque’s and has no package',()=>{
  const text=fs.readFileSync(source,'utf8');
  assert.ok(text.startsWith('// Torque manages this file'));
  assert.doesNotMatch(text,/^\s*package\s/m);
  // What no scenario sees, as they set their own times and folder and have no power cut with a disk's cache: the shipped values.
  for(const kept of ['File("/sdcard/FIRST/settings/torque/wifi.properties")','startMs = 90000, stopMs = 6000, switchMs = 15000, lookMs = 12000, joinMs = 35000, addressMs = 15000, backMs = 25000','againMs = 5000, lostMs = 30000, pauseMs = 250, soonMs = 60000, laterMs = 600000, goneMs = 10000, askMs = 5000','out.getFD().sync();'])assert.ok(text.includes(kept),kept);
});

test('the Wi-Fi helper on a stand-in Control Hub',{timeout:420000},async t=>{
  if(!fs.existsSync(bin('javac')))return t.skip('the simulator’s JDK is not built here');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-wifi-')),out=path.join(dir,'out');
  try{
    for(const [name,text] of Object.entries(STUBS)){const f=path.join(dir,'src',name+'.java');fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,`package ${path.posix.dirname(name).replaceAll('/','.')}; ${text}`);}
    // The compiler wants the class's own file name, whatever the copy is called.
    const helper=path.join(dir,'TorqueWifi.java');fs.copyFileSync(source,helper);
    try{execFileSync(bin('javac'),['-nowarn','-encoding','UTF-8','-proc:none','-sourcepath',[path.join(dir,'src'),fixtures].join(path.delimiter),'-d',out,path.join(fixtures,'Check.java'),helper],{stdio:'pipe'});}
    catch(e){assert.fail('the Java does not compile: '+String(e.stderr||e.message).slice(0,2500));}
    assert.deepEqual(fs.readdirSync(out).filter(f=>f.startsWith('TorqueWifi')),['TorqueWifi.class'],'one class: Sinister crashes the Robot Controller on a nested or anonymous one');
    // An older Robot Controller app, with no updatePeerStatus(boolean, boolean): that one class compiled aside, for one scenario.
    const handler=NET+'NetworkConnectionHandler',old=path.join(dir,'old',handler+'.java');fs.mkdirSync(path.dirname(old),{recursive:true});
    fs.writeFileSync(old,`package ${path.posix.dirname(handler).replaceAll('/','.')}; ${STUBS[handler].replace('updatePeerStatus(boolean connected, boolean other)','updatePeerStatus(boolean connected)').replace('updatePeerStatus(false, false)','updatePeerStatus(false)')}`);
    execFileSync(bin('javac'),['-nowarn','-encoding','UTF-8','-proc:none','-classpath',out,'-d',out+'-old',old],{stdio:'pipe'});
    // A scenario that never ends fails alone: the others have said their line by then.
    let failed='';
    const said=await new Promise(resolve=>execFile(bin('java'),['-cp',out,'Check',out,path.join(dir,'hub'),...RUN],{encoding:'utf8',timeout:300000},(e,stdout,stderr)=>{failed=e?`${e.message}\n${stderr}`:'';resolve(stdout);}));
    const lines=Object.fromEntries(said.trim().split(/\r?\n/).map(l=>l.split('\t')).map(([name,...rest])=>[name,rest]));
    for(const [name,title] of RUN.map(n=>[n,SCENARIOS[n]]))await t.test(`${name}: ${title}`,{todo:KNOWN[name]},()=>{
      assert.equal(lines[name]?.[0]??`no answer ${failed}`,'ok');
      const status=JSON.parse(lines[name][1]);
      assert.deepEqual(Object.keys(status),['version','state','step','problem','gaveUp','name','trying','kept','address','hotspot','ready','peer','opMode','seen','log']);
      if(name==='page'){assert.equal(status.name,'Café "Home"+1 网');assert.deepEqual(status.seen,['Café "Home"+1 网']);}
    });
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
