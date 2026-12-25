package fake;

import android.net.wifi.ScanResult;
import android.net.wifi.SupplicantState;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;

import org.firstinspires.ftc.robotcore.internal.network.NetworkConnectionHandler;

import java.net.InetAddress;
import java.util.AbstractCollection;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import java.util.function.Consumer;

/**
 * A Control Hub's one Wi-Fi radio, as Android 7.1.2 runs it, and the driving link the FTC SDK 12.0 opens on it. The rules were read in
 * the sources of Android 7.1.2 and in the SDK's own classes. None of them has been seen on a real hub yet.
 *   A. The hotspot is on, client Wi-Fi is on, or neither. WifiUtil.isWifiApEnabled() is true only while the hotspot is fully on.
 *   B. setWifiEnabled(true) answers true. A hotspot that is on is off at once for isWifiApEnabled(), while getWifiState() stays DISABLED
 *      until it has stopped, then goes ENABLING, then ENABLED. holdWifi: it stays ENABLING.
 *   C. setWifiEnabled(false) turns client Wi-Fi off. While the hotspot is on it only makes Android remember "off". It does not bring back
 *      a hotspot that has begun to stop.
 *   D. The hotspot is asked for through the SDK's own connection (Own) and comes on a little later. Asked for while client Wi-Fi is on
 *      (counted in askedWhileOn), it comes on too, but Android remembers that Wi-Fi was on: when that hotspot next stops, client Wi-Fi
 *      turns itself on and joins a stored network in range. hotspotNever: an ask is lost, so the hotspot has to be asked for again.
 *   E. addNetwork, removeNetwork, enableNetwork, saveConfiguration and getConfiguredNetworks work only while ENABLED (else -1, false,
 *      false, false, null). A network something else stored (keepOther) can't be removed or replaced by the helper. What changed lasts
 *      through a restart of the hub only once saveConfiguration() answered true. A saved password is never read back ("*").
 *   F. After enableNetwork(id, true) and reconnect() the supplicant walks DISCONNECTED, SCANNING, ASSOCIATING, ASSOCIATED,
 *      FOUR_WAY_HANDSHAKE, GROUP_HANDSHAKE, COMPLETED, and the address comes a little after that.
 *   G. A handshake that fails (a wrong password, or a weak signal: weakHandshakes) falls to DISCONNECTED and stays there. Only another
 *      enableNetwork(id, true) starts the walk again. Android never says that the password was wrong.
 *   H. getNetworkId() is the network's number from ASSOCIATING to COMPLETED, else -1. getSSID() is the name in double quotes while
 *      COMPLETED, else "<unknown ssid>". For three looks after a joined network is replaced or left (disconnect), Android still shows
 *      it as COMPLETED. A new network takes the highest number in use plus one, so it can get the number of one just removed.
 *   I. A network that is not in range, or is stored with a kind of key that does not fit, stays SCANNING.
 *   J. A joined network that goes away drops the connection. When it is in range again Android finds it at its next scan, 20 seconds or
 *      more later, or at once when reconnect() is called.
 *   K. A key renewal (renewKey) shows COMPLETED, GROUP_HANDSHAKE, COMPLETED, and the address stays.
 *   L. getScanResults() has every access point in range, several of one name too, or nothing while location is off.
 *   M. addresses: 192.168.43.1 from a moment after the hotspot is on until it goes off, and the Wi-Fi address while the hub has one.
 *   N. shutdown() leaves the SDK sure of its Driver Station. Two seconds after a Driver Station's address is gone while the link is
 *      open, the SDK drops it by itself and stops a running op mode.
 *   O. The driving link binds the address it is given if the hub has it, and otherwise the hub's own loopback. When the hotspot comes
 *      on the SDK opens a closed link by itself, before the address is there. loopbacks counts the loopback links the helper opened
 *      itself: one the SDK opened by itself has to be opened again, which the check of the link at the end of a scenario sees.
 * A hotspot can also never go off (stuckOn), or come long after it was asked for (hotspotAfter); the Wi-Fi's old address can stay on the
 * interfaces for a while after the hub left it (linger). cutOff counts the driving links the helper closed while a Driver Station was
 * connected and could still reach them.
 * holdAt: the walk goes no further than this state.
 *   P. The hub's own hotspot service (REV's WifiApService, read in its code and log on a Control Hub, 2026-12-22; service, on unless a
 *      scenario turns it off). It keeps whether the hotspot is wanted: yes after the hub's start. Wanted and gone in any other way (client
 *      Wi-Fi turned on), it turns client Wi-Fi off and the hotspot on again (within a second there, at once here, sooner than client Wi-Fi
 *      comes on). The broadcast FTC_AP_STOP, which arrives a little after it is sent, makes a hotspot that is on no longer wanted and takes
 *      it off; with the hotspot off it is ignored. An ask through the SDK's own connection with the hotspot off makes it wanted and turns
 *      client Wi-Fi off first. oldSystem: the broadcast means nothing to it. A scenario's stopHotspot() is no longer wanted.
 *      Stopping takes a while (about 0.55 s there): the hotspot is off at once for isWifiApEnabled() (state 10) and only later stopped
 *      (11; 12 starting, 13 on), which the sticky broadcast WIFI_AP_STATE_CHANGED says (noApNotice: it never does). A setWifiEnabled(true)
 *      in between answers true and is dropped.
 *   Q. A network can be given a fixed address (updateNetwork, which leaves a password shown as "*" alone). The hub takes it when it next
 *      joins. fixedNever: it then never gets an address.
 * The supplicant takes one step each time it is asked, not by the clock, so a busy computer never skips a state.
 * What a scenario can slow or break: ownAfter (the hotspot's address comes that long after the hotspot), interfaceAfter (the Wi-Fi's
 * address reaches the interfaces that long after they are first asked), slowOff (client Wi-Fi takes that long to go off), shown (the
 * looks in H), noSaveOnWifi (Android cannot write its networks down while on a Wi-Fi), silentAfterRefusal (the access points go quiet
 * after a failed handshake). after is told of each thing done to the radio and the link, on the thread that did it.
 */
public class World {
    public static class Net {
        final String name, key, flags;
        final int level;
        // key null: an open network.
        public Net(String name, String key, String flags, int level) { this.name = name; this.key = key; this.flags = flags; this.level = level; }
    }

    // eager: Android is on a stored network by itself the moment client Wi-Fi is on. cable: the Driver Station is connected over it.
    public static volatile boolean fixedNever, eager, cable;
    static final long DELAY = 30, SCAN = 20000;
    static final String OWN = "192.168.43.1", LOOPBACK = "127.0.0.1";
    // wanted: what Android remembers of client Wi-Fi. comesBack: the hotspot was asked for while client Wi-Fi was on.
    static boolean hotspot = true, wanted, comesBack, joinsByItself, reconnected, failed, joinedOnce, lost, renewing;
    static int wifi = WifiManager.WIFI_STATE_DISABLED, selected = -1, ip, ipIn, stillShown;
    static long stoppedAt = -1, wifiAt, hotspotAt = -1, ownAddressAt, scanAt, silentAt = -1, ipAt = -1, offAt = -1;
    static boolean reporting;
    static SupplicantState state = SupplicantState.DISCONNECTED;
    static WifiInfo previous;
    // The fixed address the hub took when it joined, or null (Q).
    static android.net.StaticIpConfiguration taken;
    static final List<Net> range = new ArrayList<>();
    static final List<WifiConfiguration> stored = new ArrayList<>(), persisted = new ArrayList<>();
    static final Set<Integer> others = new HashSet<>();
    static final List<String> calls = new ArrayList<>();

    // What a scenario sets.
    public static volatile boolean hotspotNever, holdWifi, noAddress, noStore, noSave, noSaveOnWifi, silentAfterRefusal, locationOff;
    public static volatile int shown = 3;
    public static volatile long ownAfter = 2 * DELAY, interfaceAfter, slowOff;
    public static volatile Consumer<String> after;
    public static volatile boolean service = true, oldSystem, wifiRefuses, noApNotice, apWanted = true;
    static final long AP_BACK = 20, AP_DELIVER = 50, AP_STOP = 400;
    static long goneAt = -1, deliverAt = -1, apOffAt = -1;
    // controlHub: what Device.isRevControlHub() says.
    public static volatile boolean controlHub = true, stuckOn;
    public static volatile long hotspotAfter = DELAY, linger;
    public static volatile int cutOff;
    // Something else turned the hotspot on. left: the Wi-Fi address the hub just had, still on an interface until leftUntil.
    static boolean byOther;
    static InetAddress left;
    static long leftUntil;
    // The hub was switched off (see switchOff). closedOnWifi: driving links closed while client Wi-Fi was not off.
    public static volatile boolean off;
    public static volatile int closedOnWifi;
    // How many calls there were when a running op mode was stopped.
    public static volatile int callsAtStop;
    public static volatile SupplicantState hotspotWhen, holdAt;
    public static volatile int lastOctet = 50, weakHandshakes;
    public static volatile String opMode = "$Stop$Robot$";
    public static volatile com.qualcomm.robotcore.robot.RobotState robot = com.qualcomm.robotcore.robot.RobotState.RUNNING;
    // What it reads. link: the address the driving link is bound to, null while it is closed. stops: running op modes that were stopped.
    public static volatile int refusals, alive, waits, drops, askedWhileOn, reconnects, loopbacks, stops;
    public static volatile long wentOn;
    public static volatile boolean peer;
    public static volatile String link = OWN;
    public static final List<String> log = java.util.Collections.synchronizedList(new ArrayList<>());
    public static final WifiManager manager = new WifiManager();
    public static final Own own = new Own();
    /** The addresses the hub's interfaces have at the moment it is asked. */
    public static final Collection<InetAddress> addresses = new AbstractCollection<InetAddress>() {
        @Override public Iterator<InetAddress> iterator() { return addressesNow().iterator(); }
        @Override public int size() { return addressesNow().size(); }
    };

    public static long now() { return System.nanoTime() / 1000000L; }

    static InetAddress address(String s) { try { return InetAddress.getByName(s); } catch (java.net.UnknownHostException e) { throw new IllegalStateException(e); } }

    static synchronized List<InetAddress> addressesNow() {
        tick();
        List<InetAddress> all = new ArrayList<>();
        all.add(address(LOOPBACK));
        // Never there yet while the SDK is told of the hotspot, however long this thread was held up (unless it comes with it).
        if (hotspot && (ownAfter == 0 || !reporting && now() >= ownAddressAt)) all.add(address(OWN));
        if (ip == 0) ipAt = -1; else if (ipAt < 0) ipAt = now();
        if (ip != 0 && now() - ipAt >= interfaceAfter) all.add(wifiAddress());
        if (now() < leftUntil && !all.contains(left)) all.add(left);
        return all;
    }

    static InetAddress wifiAddress() { return address((ip & 255) + "." + (ip >> 8 & 255) + "." + (ip >> 16 & 255) + "." + (ip >> 24 & 255)); }

    // The hub's hotspot service (P).
    static void system() {
        if (!service) return;
        if (deliverAt >= 0 && now() >= deliverAt) {
            deliverAt = -1;
            if (hotspot && !oldSystem && !stuckOn) { apWanted = hotspot = false; hotspotAt = -1; apOffAt = now() + AP_STOP; }
        }
        if (apOffAt >= 0 && now() >= apOffAt) apOffAt = -1;
        if (apWanted && !hotspot && hotspotAt < 0 && goneAt >= 0 && now() >= goneAt + AP_BACK && !hotspotNever) {
            goneAt = -1;
            wanted = false;
            hotspotOn();
        }
    }

    public static synchronized void broadcast(String action) {
        tick();
        boolean stop = "org.firstinspires.ftc.intent.action.FTC_AP_STOP".equals(action);
        did(stop ? "stop hotspot" : "broadcast " + action);
        if (stop) deliverAt = now() + AP_DELIVER;
    }

    public static synchronized int apState() { tick(); return apOffAt >= 0 ? 10 : hotspot ? 13 : hotspotAt >= 0 ? 12 : 11; }

    static void tick() {
        system();
        if (hotspotAt >= 0 && now() >= hotspotAt) hotspotOn();
        if (offAt >= 0 && now() >= offAt) clientOff();
        if (stoppedAt >= 0 && now() >= stoppedAt) { stoppedAt = -1; wifi = WifiManager.WIFI_STATE_ENABLING; wifiAt = now() + DELAY; }
        if (wifi == WifiManager.WIFI_STATE_ENABLING && now() >= wifiAt && !holdWifi) {
            wifi = WifiManager.WIFI_STATE_ENABLED;
            if (joinsByItself || eager) for (WifiConfiguration c : stored) if (selected < 0 && inRange(c) != null) { selected = c.networkId; reconnected = true; }
            joinsByItself = false;
            if (eager && selected >= 0) { state = SupplicantState.COMPLETED; joinedOnce = true; taken = config(selected).fixed; ip = given(); }
        }
    }

    static void unlink() { state = SupplicantState.DISCONNECTED; ip = 0; failed = joinedOnce = lost = renewing = false; }

    static void clientOff() { wifi = WifiManager.WIFI_STATE_DISABLED; stoppedAt = offAt = -1; selected = -1; reconnected = joinsByItself = false; previous = null; stillShown = 0; unlink(); }

    static void clientOn() {
        wanted = true;
        byOther = false;
        offAt = -1;
        if (wifi == WifiManager.WIFI_STATE_DISABLED && stoppedAt < 0) stoppedAt = now() + (hotspot ? DELAY : 0);
        hotspot = false;
        hotspotAt = -1;
        goneAt = now();
    }

    static void hotspotOn() {
        boolean came = !hotspot;
        hotspotAt = apOffAt = -1;
        if (came) ownAddressAt = now() + ownAfter;
        hotspot = true;
        clientOff();
        // The SDK's own connection reports its hotspot, and the SDK opens a closed driving link by itself.
        if (came) {
            reporting = true;
            NetworkConnectionHandler.getInstance().handleConnectionInfoAvailable();
            reporting = false;
        }
    }

    // Android puts what it remembers of client Wi-Fi aside for as long as the hotspot is on.
    static void remember() { if (wanted) comesBack = true; wanted = false; }

    // ---- What a scenario does to the world.

    static void did(String call) {
        calls.add(call);
        Consumer<String> a = after;
        if (a != null) a.accept(call);
    }
    /** The hub is switched off under the thread that calls this: it does nothing more, ever. Waiting here lets go of the world. */
    public static synchronized void switchOff() {
        after = null;
        off = true;
        Thread.currentThread().setName("switched off");
        while (true) try { World.class.wait(); } catch (InterruptedException e) { /* still off */ }
    }
    /** The hub was switched off while its client Wi-Fi was on: restartHub() starts it that way. */
    public static synchronized void leftOn() { wanted = true; }

    /** Something other than the SDK turns the hotspot on: the hub's button, or its Wi-Fi settings. */
    public static synchronized void turnOnHotspot() { tick(); remember(); byOther = true; apWanted = true; hotspotOn(); }
    /** The hub has only just begun to start: no hotspot yet. */
    public static synchronized void noHotspotYet() { hotspot = false; apWanted = false; }
    /** The system is no longer asked to keep the hotspot: whatever takes it off next, it stays off until it is asked for. */
    public static synchronized void stopAp() { apWanted = false; }
    /** The hotspot stops without anyone asking for client Wi-Fi. */
    public static synchronized void stopHotspot() {
        tick();
        if (!hotspot) return;
        if (comesBack) { comesBack = false; clientOn(); joinsByItself = true; }
        hotspot = false;
        apWanted = false;
    }
    /** The hub is switched off and on, as far as Android goes: what was not saved is lost. The app's part of a start is the scenario's. */
    public static synchronized void restartHub() {
        boolean on = wanted;
        clientOff();
        hotspot = comesBack = false;
        hotspotAt = deliverAt = apOffAt = -1;
        apWanted = true;
        goneAt = now();
        stored.clear();
        for (WifiConfiguration c : persisted) stored.add(copy(c, c.preSharedKey));
        if (on) { clientOn(); joinsByItself = true; }
    }
    public static synchronized void add(Net n) { range.add(n); }
    /** Every access point of this name goes away. */
    public static synchronized void gone(String name) {
        range.removeIf(n -> n.name.equals(name));
        WifiConfiguration c = config(selected);
        if (c != null && joinedOnce && inRange(c) == null) lose();
    }
    public static synchronized void renewKey() { if (state == SupplicantState.COMPLETED) { state = SupplicantState.GROUP_HANDSHAKE; renewing = true; } }
    public static synchronized boolean remembersWifi() { return wanted || comesBack; }
    public static synchronized List<String> calls() { return new ArrayList<>(calls); }
    public static synchronized List<String> stored() { return names(stored); }
    public static synchronized List<String> persisted() { return names(persisted); }
    /** As an earlier start of the hub left it: stored by Torque, or by something else. key null: stored without a password. */
    public static synchronized void keep(String name, String key) {
        WifiConfiguration c = new WifiConfiguration();
        c.SSID = "\"" + name + "\"";
        c.preSharedKey = key == null ? null : "\"" + key + "\"";
        c.allowedKeyManagement.set(key == null ? WifiConfiguration.KeyMgmt.NONE : WifiConfiguration.KeyMgmt.WPA_PSK);
        c.networkId = freeId();
        stored.add(c);
        persisted.add(copy(c, c.preSharedKey));
    }
    public static synchronized void keepOther(String name, String key) { keep(name, key); others.add(stored.get(stored.size() - 1).networkId); }

    public static synchronized void forgetAll() { stored.clear(); persisted.clear(); others.clear(); }

    static int freeId() { int id = 0; for (WifiConfiguration c : stored) id = Math.max(id, c.networkId + 1); return id; }

    static List<String> names(List<WifiConfiguration> from) { List<String> all = new ArrayList<>(); for (WifiConfiguration c : from) all.add(c.SSID); return all; }

    // ---- The hotspot

    public static synchronized boolean hotspot() { tick(); return hotspot; }

    public static synchronized void askHotspot() {
        tick();
        did("hotspot");
        if (wanted) askedWhileOn++;
        if (hotspot || hotspotNever) return;
        if (service) {
            apWanted = true;
            if (wanted || wifi != WifiManager.WIFI_STATE_DISABLED || stoppedAt >= 0) { wanted = false; clientOff(); }
        }
        remember();
        if (hotspotAt < 0) hotspotAt = now() + hotspotAfter;
    }

    // ---- The SDK's driving link and Driver Station (NetworkConnectionHandler)

    public static synchronized void closeLink() {
        tick();
        if (peer && !(hotspot && byOther) && link != null && !link.equals(LOOPBACK) && addressesNow().contains(address(link))
                && Thread.currentThread().getName().startsWith("Torque Wi-Fi")) cutOff++;
        link = null;
        if (!hotspot && wifi != WifiManager.WIFI_STATE_DISABLED) closedOnWifi++;
        did(hotspot ? "shutdown on the hotspot" : "shutdown");
    }

    public static synchronized void openLink(InetAddress at) {
        boolean has = at != null && addressesNow().contains(at);
        link = has ? at.getHostAddress() : LOOPBACK;
        if (link.equals(LOOPBACK) && !reporting) loopbacks++;
        did("link " + link);
    }

    /** A Driver Station tries to connect. The SDK takes one at a time, and it has to reach the address the link is bound to. */
    public static synchronized boolean driverStation() {
        if (peer || link == null || link.equals(LOOPBACK) || !addressesNow().contains(address(link))) return false;
        return peer = true;
    }

    /** The SDK's peer flag. Its own timeout drops a Driver Station that has been silent for two seconds, and runs only while the link is open. */
    // The robot restarts right after the helper's own thread has looked for a Driver Station, once.
    public static volatile boolean restartOnceLooked;
    public static synchronized boolean peer() {
        if (restartOnceLooked && Thread.currentThread().getName().startsWith("Torque Wi-Fi")) { restartOnceLooked = false; robot = com.qualcomm.robotcore.robot.RobotState.INIT; }
        if (!peer || cable || link == null || addressesNow().contains(address(link))) silentAt = -1;
        else if (silentAt < 0) silentAt = now();
        else if (now() - silentAt >= 2000) { peer = false; stopOpMode(); }
        return peer;
    }

    public static synchronized void stopOpMode() { if (!"$Stop$Robot$".equals(opMode)) { callsAtStop = calls.size(); stops++; opMode = "$Stop$Robot$"; } }

    // ---- WifiManager

    public static synchronized boolean setWifi(boolean on) {
        tick();
        did(on ? "wifi on" : "wifi off");
        comesBack = false;
        if (!on) {
            wanted = false;
            if (!hotspot && slowOff > 0 && wifi != WifiManager.WIFI_STATE_DISABLED) { wifi = WifiManager.WIFI_STATE_DISABLING; offAt = now() + slowOff; }
            else if (!hotspot) clientOff();
            return true;
        }
        if (wifiRefuses) return false;
        if (apOffAt >= 0) return true;
        if (wentOn == 0) wentOn = now();
        if (stuckOn && hotspot) return true;
        if (hotspot) drops++;
        clientOn();
        return true;
    }

    public static synchronized int wifiState() { tick(); return wifi; }

    static boolean on() { return wifiState() == WifiManager.WIFI_STATE_ENABLED; }

    static WifiConfiguration config(int id) { for (WifiConfiguration c : stored) if (c.networkId == id) return c; return null; }

    static WifiConfiguration copy(WifiConfiguration c, String key) {
        WifiConfiguration n = new WifiConfiguration();
        n.SSID = c.SSID;
        n.networkId = c.networkId;
        n.preSharedKey = key;
        n.allowedKeyManagement.or(c.allowedKeyManagement);
        n.setIpAssignment(c.getIpAssignment());
        n.setStaticIpConfiguration(c.fixed);
        return n;
    }

    public static synchronized int updateNetwork(WifiConfiguration c) {
        WifiConfiguration mine = config(c.networkId);
        if (!on() || mine == null || others.contains(c.networkId)) return -1;
        did(c.fixed == null ? "from the router" : "fixed " + c.fixed.ipAddress.getAddress().getHostAddress());
        if (!"*".equals(c.preSharedKey)) mine.preSharedKey = c.preSharedKey;
        mine.setIpAssignment(c.getIpAssignment());
        mine.setStaticIpConfiguration(c.fixed);
        return c.networkId;
    }

    static int number(String a) { byte[] b = address(a).getAddress(); return b[0] & 255 | (b[1] & 255) << 8 | (b[2] & 255) << 16 | (b[3] & 255) << 24; }

    public static synchronized android.net.DhcpInfo dhcp() { android.net.DhcpInfo d = new android.net.DhcpInfo(); d.ipAddress = ip; d.gateway = d.dns1 = number("192.168.1.1"); return d; }

    public static synchronized List<WifiConfiguration> configured() {
        if (!on()) return null;
        List<WifiConfiguration> all = new ArrayList<>();
        for (WifiConfiguration c : stored) all.add(copy(c, c.preSharedKey == null ? null : "*"));
        return all;
    }

    public static synchronized int addNetwork(WifiConfiguration c) {
        did("add");
        if (!on() || noStore || c.SSID == null || !c.SSID.matches("(?s)\".*\"")) return -1;
        for (WifiConfiguration o : stored) if (o.SSID.equals(c.SSID) && others.contains(o.networkId)) return -1;
        WifiConfiguration n = copy(c, c.preSharedKey);
        stored.removeIf(o -> o.SSID.equals(c.SSID));
        n.networkId = freeId();
        stored.add(n);
        return n.networkId;
    }

    // The network the hub is on is replaced: Android goes on showing it for a few looks.
    static void leave() {
        if (state == SupplicantState.COMPLETED) { previous = new WifiInfo(config(selected).SSID, state, ip, selected); stillShown = shown; }
        if (ip != 0 && linger > 0) { left = wifiAddress(); leftUntil = now() + linger; }
        unlink();
    }

    public static synchronized boolean removeNetwork(int id) {
        if (!on() || config(id) == null || others.contains(id)) return false;
        if (selected == id) { leave(); selected = -1; }
        stored.remove(config(id));
        return true;
    }

    public static synchronized boolean enableNetwork(int id, boolean only) {
        did("enable");
        if (!on() || config(id) == null) return false;
        if (!only) return true;
        // The supplicant leaves a network it is on already as it is.
        if (selected != id) leave(); else if (state != SupplicantState.COMPLETED) unlink();
        selected = id;
        return true;
    }

    // Off the network, and not back on any until reconnect().
    public static synchronized boolean disconnect() {
        if (on()) { leave(); reconnected = false; }
        return true;
    }

    public static synchronized boolean saveConfiguration() {
        if (!on() || noSave || noSaveOnWifi && state == SupplicantState.COMPLETED) return false;
        persisted.clear();
        for (WifiConfiguration c : stored) persisted.add(copy(c, c.preSharedKey));
        did(state == SupplicantState.COMPLETED ? "save on the Wi-Fi" : "save");
        return true;
    }

    public static synchronized boolean reconnect() {
        reconnects++;
        reconnected = on();
        if (lost && inRange(config(selected)) != null) scanAt = now();
        return reconnected;
    }

    public static synchronized List<ScanResult> scan() {
        List<ScanResult> all = new ArrayList<>();
        if (on() && !locationOff) for (Net n : range) { ScanResult r = new ScanResult(); r.SSID = n.name; r.capabilities = n.flags; r.level = n.level; r.frequency = 2437; all.add(r); }
        return all;
    }

    // The strongest access point this stored network can join: its name, and a kind of key that fits.
    static Net inRange(WifiConfiguration c) {
        Net best = null;
        boolean asks = c.allowedKeyManagement.get(WifiConfiguration.KeyMgmt.WPA_PSK);
        for (Net n : range) if (c.SSID.equals("\"" + n.name + "\"") && (asks ? n.key != null && n.flags.contains("PSK") : n.key == null) && (best == null || n.level > best.level)) best = n;
        return best;
    }

    static void lose() { lost = true; renewing = false; scanAt = now() + SCAN; state = SupplicantState.SCANNING; ip = 0; }

    static void step(WifiConfiguration c, Net n) {
        switch (state) {
            case DISCONNECTED: state = SupplicantState.SCANNING; break;
            case SCANNING: state = SupplicantState.ASSOCIATING; break;
            case ASSOCIATING: state = SupplicantState.ASSOCIATED; break;
            case ASSOCIATED: state = n.key == null ? SupplicantState.COMPLETED : SupplicantState.FOUR_WAY_HANDSHAKE; break;
            case FOUR_WAY_HANDSHAKE:
                // 64 hex digits are the key itself, and Android takes them without quotes.
                boolean right = (n.key.length() == 64 ? n.key : "\"" + n.key + "\"").equals(c.preSharedKey);
                if (right && weakHandshakes == 0) state = SupplicantState.GROUP_HANDSHAKE;
                else {
                    if (right) weakHandshakes--;
                    state = SupplicantState.DISCONNECTED;
                    failed = true;
                    refusals++;
                    if (silentAfterRefusal) range.removeIf(a -> a.name.equals(n.name));
                    did("refused");
                }
                break;
            default: state = SupplicantState.COMPLETED;
        }
        if (state == SupplicantState.COMPLETED) { joinedOnce = true; ipIn = 3; taken = c.fixed; }
    }

    static int given() { return taken != null ? number(taken.ipAddress.getAddress().getHostAddress()) : 192 | 168 << 8 | 1 << 16 | lastOctet << 24; }

    public static synchronized WifiInfo info() {
        tick();
        if (stillShown > 0) { stillShown--; return previous; }
        WifiConfiguration c = on() && reconnected && !failed ? config(selected) : null;
        if (c != null) {
            Net n = inRange(c);
            if (lost) {
                if (now() >= scanAt) {
                    // The whole walk at once: the helper looks once a second by now, and a real one is over between two looks.
                    if (n != null) { lost = false; state = SupplicantState.COMPLETED; ipIn = 1; taken = c.fixed; } else scanAt = now() + SCAN;
                }
            } else if (n == null) { state = SupplicantState.SCANNING; ip = 0; }
            else if (renewing) renewing = false;
            else if (state != SupplicantState.COMPLETED && state != holdAt) step(c, n);
            if (state == SupplicantState.COMPLETED && !noAddress && !(fixedNever && taken != null) && (ipIn == 0 || --ipIn == 0)) ip = given();
            if (state == hotspotWhen) { hotspotWhen = null; turnOnHotspot(); }
        }
        boolean known = state.ordinal() >= SupplicantState.ASSOCIATING.ordinal() && state.ordinal() <= SupplicantState.COMPLETED.ordinal();
        return new WifiInfo(state == SupplicantState.COMPLETED ? c.SSID : WifiManager.UNKNOWN_SSID, state, ip, known ? selected : -1);
    }
}
