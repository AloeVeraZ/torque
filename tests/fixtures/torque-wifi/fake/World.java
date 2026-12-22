package fake;

import android.net.wifi.ScanResult;
import android.net.wifi.SupplicantState;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;

import java.net.InetAddress;
import java.util.AbstractCollection;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;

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
 *      COMPLETED, else "<unknown ssid>". For three looks after a joined network is replaced, Android still shows it as COMPLETED.
 *   I. A network that is not in range, or is stored with a kind of key that does not fit, stays SCANNING.
 *   J. A joined network that goes away drops the connection. When it is in range again Android finds it at its next scan, 20 seconds or
 *      more later, or at once when reconnect() is called.
 *   K. A key renewal (renewKey) shows COMPLETED, GROUP_HANDSHAKE, COMPLETED, and the address stays.
 *   L. getScanResults() has every access point in range, several of one name too, or nothing while location is off.
 *   M. addresses: 192.168.43.1 from a moment after the hotspot is on until it goes off, and the Wi-Fi address while the hub has one.
 *   O. The driving link binds the address it is given if the hub has it, and otherwise the hub's own loopback (counted in loopbacks).
 * The supplicant takes one step each time it is asked, not by the clock, so a busy computer never skips a state.
 */
public class World {
    public static class Net {
        final String name, key, flags;
        final int level;
        // key null: an open network.
        public Net(String name, String key, String flags, int level) { this.name = name; this.key = key; this.flags = flags; this.level = level; }
    }

    static final long DELAY = 30, SCAN = 20000;
    static final int SHOWN = 3;
    static final String OWN = "192.168.43.1", LOOPBACK = "127.0.0.1";
    // wanted: what Android remembers of client Wi-Fi. comesBack: the hotspot was asked for while client Wi-Fi was on.
    static boolean hotspot = true, wanted, comesBack, joinsByItself, reconnected, failed, joinedOnce, lost, renewing;
    static int wifi = WifiManager.WIFI_STATE_DISABLED, selected = -1, nextId = 1, ip, ipIn, stillShown;
    static long stoppedAt = -1, wifiAt, hotspotAt = -1, ownAddressAt, scanAt;
    static SupplicantState state = SupplicantState.DISCONNECTED;
    static WifiInfo previous;
    static final List<Net> range = new ArrayList<>();
    static final List<WifiConfiguration> stored = new ArrayList<>(), persisted = new ArrayList<>();
    static final Set<Integer> others = new HashSet<>();
    static final List<String> calls = new ArrayList<>();

    // What a scenario sets.
    public static volatile boolean hotspotNever, holdWifi, noAddress, noStore, noSave, locationOff;
    public static volatile SupplicantState hotspotWhen;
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
        if (hotspot && now() >= ownAddressAt) all.add(address(OWN));
        if (ip != 0) all.add(address((ip & 255) + "." + (ip >> 8 & 255) + "." + (ip >> 16 & 255) + "." + (ip >> 24 & 255)));
        return all;
    }

    static void tick() {
        if (hotspotAt >= 0 && now() >= hotspotAt) hotspotOn();
        if (stoppedAt >= 0 && now() >= stoppedAt) { stoppedAt = -1; wifi = WifiManager.WIFI_STATE_ENABLING; wifiAt = now() + DELAY; }
        if (wifi == WifiManager.WIFI_STATE_ENABLING && now() >= wifiAt && !holdWifi) {
            wifi = WifiManager.WIFI_STATE_ENABLED;
            if (joinsByItself) for (WifiConfiguration c : stored) if (selected < 0 && inRange(c) != null) { selected = c.networkId; reconnected = true; }
            joinsByItself = false;
        }
    }

    static void unlink() { state = SupplicantState.DISCONNECTED; ip = 0; failed = joinedOnce = lost = renewing = false; }

    static void clientOff() { wifi = WifiManager.WIFI_STATE_DISABLED; stoppedAt = -1; selected = -1; reconnected = joinsByItself = false; previous = null; stillShown = 0; unlink(); }

    static void clientOn() {
        wanted = true;
        if (wifi == WifiManager.WIFI_STATE_DISABLED && stoppedAt < 0) stoppedAt = now() + (hotspot ? DELAY : 0);
        hotspot = false;
        hotspotAt = -1;
    }

    static void hotspotOn() { hotspotAt = -1; if (!hotspot) ownAddressAt = now() + 2 * DELAY; hotspot = true; clientOff(); }

    // Android puts what it remembers of client Wi-Fi aside for as long as the hotspot is on.
    static void remember() { if (wanted) comesBack = true; wanted = false; }

    // ---- What a scenario does to the world.

    /** Something other than the SDK turns the hotspot on: the hub's button, or its Wi-Fi settings. */
    public static synchronized void turnOnHotspot() { tick(); remember(); hotspotOn(); }
    /** The hotspot stops without anyone asking for client Wi-Fi. */
    public static synchronized void stopHotspot() {
        tick();
        if (!hotspot) return;
        if (comesBack) { comesBack = false; clientOn(); joinsByItself = true; }
        hotspot = false;
    }
    /** The hub is switched off and on, as far as Android goes: what was not saved is lost. The app's part of a start is the scenario's. */
    public static synchronized void restartHub() {
        boolean on = wanted;
        clientOff();
        hotspot = comesBack = false;
        hotspotAt = -1;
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
    /** As an earlier start of the hub left it: stored by Torque, or by something else. */
    public static synchronized void keep(String name, String key) {
        WifiConfiguration c = new WifiConfiguration();
        c.SSID = "\"" + name + "\"";
        c.preSharedKey = "\"" + key + "\"";
        c.allowedKeyManagement.set(WifiConfiguration.KeyMgmt.WPA_PSK);
        c.networkId = nextId++;
        stored.add(c);
        persisted.add(copy(c, c.preSharedKey));
    }
    public static synchronized void keepOther(String name, String key) { keep(name, key); others.add(nextId - 1); }

    public static synchronized void forgetAll() { stored.clear(); persisted.clear(); }

    static List<String> names(List<WifiConfiguration> from) { List<String> all = new ArrayList<>(); for (WifiConfiguration c : from) all.add(c.SSID); return all; }

    // ---- The hotspot

    public static synchronized boolean hotspot() { tick(); return hotspot; }

    public static synchronized void askHotspot() {
        tick();
        calls.add("hotspot");
        if (wanted) askedWhileOn++;
        if (hotspot || hotspotNever) return;
        remember();
        if (hotspotAt < 0) hotspotAt = now() + DELAY;
    }

    // ---- The SDK's driving link and Driver Station (NetworkConnectionHandler)

    public static synchronized void closeLink() { tick(); calls.add(hotspot ? "shutdown on the hotspot" : "shutdown"); link = null; }

    public static synchronized void openLink(InetAddress at) {
        boolean has = at != null && addressesNow().contains(at);
        link = has ? at.getHostAddress() : LOOPBACK;
        if (link.equals(LOOPBACK)) loopbacks++;
        calls.add("link " + link);
    }

    /** A Driver Station tries to connect. The SDK takes one at a time, and it has to reach the address the link is bound to. */
    public static synchronized boolean driverStation() {
        if (peer || link == null || link.equals(LOOPBACK) || !addressesNow().contains(address(link))) return false;
        return peer = true;
    }

    public static synchronized void stopOpMode() { if (!"$Stop$Robot$".equals(opMode)) { stops++; opMode = "$Stop$Robot$"; } }

    // ---- WifiManager

    public static synchronized boolean setWifi(boolean on) {
        tick();
        calls.add(on ? "wifi on" : "wifi off");
        comesBack = false;
        if (!on) { wanted = false; if (!hotspot) clientOff(); return true; }
        if (wentOn == 0) wentOn = now();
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
        return n;
    }

    public static synchronized List<WifiConfiguration> configured() {
        if (!on()) return null;
        List<WifiConfiguration> all = new ArrayList<>();
        for (WifiConfiguration c : stored) all.add(copy(c, c.preSharedKey == null ? null : "*"));
        return all;
    }

    public static synchronized int addNetwork(WifiConfiguration c) {
        if (!on() || noStore || c.SSID == null || !c.SSID.matches("(?s)\".*\"")) return -1;
        for (WifiConfiguration o : stored) if (o.SSID.equals(c.SSID) && others.contains(o.networkId)) return -1;
        WifiConfiguration n = copy(c, c.preSharedKey);
        stored.removeIf(o -> o.SSID.equals(c.SSID));
        n.networkId = nextId++;
        stored.add(n);
        return n.networkId;
    }

    // The network the hub is on is replaced: Android goes on showing it for a few looks.
    static void leave() {
        if (state == SupplicantState.COMPLETED) { previous = new WifiInfo(config(selected).SSID, state, ip, selected); stillShown = SHOWN; }
        unlink();
    }

    public static synchronized boolean removeNetwork(int id) {
        if (!on() || config(id) == null || others.contains(id)) return false;
        if (selected == id) { leave(); selected = -1; }
        stored.remove(config(id));
        return true;
    }

    public static synchronized boolean enableNetwork(int id, boolean only) {
        calls.add("enable");
        if (!on() || config(id) == null) return false;
        if (!only) return true;
        if (selected != id) leave(); else unlink();
        selected = id;
        return true;
    }

    public static synchronized boolean saveConfiguration() {
        if (!on() || noSave) return false;
        persisted.clear();
        for (WifiConfiguration c : stored) persisted.add(copy(c, c.preSharedKey));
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
                    calls.add("refused");
                }
                break;
            default: state = SupplicantState.COMPLETED;
        }
        if (state == SupplicantState.COMPLETED) { joinedOnce = true; ipIn = 3; }
    }

    public static synchronized WifiInfo info() {
        tick();
        if (stillShown > 0) { stillShown--; return previous; }
        WifiConfiguration c = on() && reconnected && !failed ? config(selected) : null;
        if (c != null) {
            Net n = inRange(c);
            if (lost) {
                if (now() >= scanAt) {
                    // The whole walk at once: the helper looks once a second by now, and a real one is over between two looks.
                    if (n != null) { lost = false; state = SupplicantState.COMPLETED; ipIn = 1; } else scanAt = now() + SCAN;
                }
            } else if (n == null) { state = SupplicantState.SCANNING; ip = 0; }
            else if (renewing) renewing = false;
            else if (state != SupplicantState.COMPLETED) step(c, n);
            if (state == SupplicantState.COMPLETED && !noAddress && (ipIn == 0 || --ipIn == 0)) ip = 192 | 168 << 8 | 1 << 16 | lastOctet << 24;
            if (state == hotspotWhen) { hotspotWhen = null; turnOnHotspot(); }
        }
        boolean known = state.ordinal() >= SupplicantState.ASSOCIATING.ordinal() && state.ordinal() <= SupplicantState.COMPLETED.ordinal();
        return new WifiInfo(state == SupplicantState.COMPLETED ? c.SSID : WifiManager.UNKNOWN_SSID, state, ip, known ? selected : -1);
    }
}
