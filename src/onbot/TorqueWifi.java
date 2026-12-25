// Torque manages this file: the Torque website puts it on the robot when you connect the robot to a Wi-Fi (Settings → Connect a
// robot to Wi-Fi), and takes it off again when the robot goes back to its own Wi-Fi. Please do not edit it. If OnBot Java stops
// building after an update of the Robot Controller app and names this file, delete it: the robot then only hosts its own Wi-Fi.
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.DhcpInfo;
import android.net.wifi.ScanResult;
import android.net.wifi.SupplicantState;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;

import com.qualcomm.ftccommon.FtcRobotControllerService;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManager;
import com.qualcomm.robotcore.eventloop.opmode.OpModeManagerImpl;
import com.qualcomm.robotcore.robot.RobotState;
import com.qualcomm.robotcore.util.Device;
import com.qualcomm.robotcore.util.RobotLog;
import com.qualcomm.robotcore.util.WebHandlerManager;
import com.qualcomm.robotcore.wifi.NetworkConnection;
import com.qualcomm.robotcore.wifi.NetworkType;

import org.firstinspires.ftc.ftccommon.external.WebHandlerRegistrar;
import org.firstinspires.ftc.robotcore.internal.network.ApChannel;
import org.firstinspires.ftc.robotcore.internal.network.InvalidNetworkSettingException;
import org.firstinspires.ftc.robotcore.internal.network.NetworkConnectionHandler;
import org.firstinspires.ftc.robotcore.internal.network.WifiUtil;
import org.firstinspires.ftc.robotcore.internal.system.AppAliveNotifier;
import org.firstinspires.ftc.robotcore.internal.webserver.WebHandler;

import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.URLDecoder;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Scanner;
import java.util.function.BooleanSupplier;

import fi.iki.elonen.NanoHTTPD;

/**
 * Lets a Control Hub join a Wi-Fi that is already there, instead of hosting its own. FOR PRACTICE ONLY: at an event the FTC rules
 * keep the robot on the Robot Controller's own Wi-Fi (R704), so a team goes back to it before an event.
 *
 * What it does on the robot:
 *   - Joins the Wi-Fi a person typed into Torque over the USB cable. If anything goes wrong on the way, the network is taken out of
 *     Android again and the robot goes back to its own hotspot. A Wi-Fi it joined before is forgotten first, even when the new one
 *     then does not work. (A robot switched off half way can hold the new one until it is asked to join or to go back again.)
 *   - After that, each time the robot starts, it tries that Wi-Fi first, once, as soon as the app has the robot running. The hub's
 *     system turns the robot's own hotspot on before this app starts, so that shows for a moment. A Driver Station that is connected
 *     by then, or an op mode that runs, keeps the robot there. When the Wi-Fi isn't there, or is gone for half a minute, the robot
 *     goes back to its own hotspot.
 *   - It keeps the address it first got there: when the router gives it another one later, it takes the old one back if that is free
 *     (see hold). Only the router can promise an address, by reserving it.
 *   - From its hotspot it looks for the saved Wi-Fi again by itself, while nobody is on the hotspot (see lookAgain).
 *   - It never leaves the hotspot while an op mode runs, nor a Wi-Fi that is gone while a Driver Station still runs one, and it
 *     moves nothing on the robot.
 *   - A robot that ends up with neither network is taken back to its hotspot, for as long as that takes (see watch).
 *
 * The Wi-Fi's name is kept in FILE. The password goes to Android's own saved networks and nowhere else: never a file, a log or a reply.
 *
 * How: a Control Hub has one Wi-Fi radio, so it is on its hotspot or on another Wi-Fi. The SDK waits for the hotspot at every robot
 * restart and asks for it when it is off, which would end the Wi-Fi. So while the robot is on another Wi-Fi this class stands in the
 * two places the SDK keeps its network connection (NetworkConnectionHandler and FtcRobotControllerService) and answers that the robot
 * is connected, and at which address. The SDK's own connection goes back in both the moment the robot leaves that Wi-Fi. (The app's
 * web server keeps a third copy, only to show an address: its Manage page goes on naming 192.168.43.1.)
 *
 * On another Wi-Fi the robot is driven from Torque. A REV Driver Hub looks for the robot at 192.168.43.1 only, and the app's
 * Self-Inspect shows its Wi-Fi rows as failing, until the robot is back on its own Wi-Fi.
 *
 * It answers one page, /torque/wifi, and only over the USB cable. No package, nested or anonymous class (see TorqueLink.java).
 */
@SuppressWarnings("deprecation")
public class TorqueWifi extends NetworkConnection implements WebHandler, Thread.UncaughtExceptionHandler {
    static final int VERSION = 5;
    static final String TAG = "TorqueWifi", THREAD = "Torque Wi-Fi";
    // The tests point these elsewhere, or make them short.
    static File file = new File("/sdcard/FIRST/settings/torque/wifi.properties");
    static int startMs = 90000, stopMs = 6000, switchMs = 15000, lookMs = 12000, joinMs = 35000, addressMs = 15000, backMs = 25000,
            againMs = 5000, lostMs = 30000, pauseMs = 250, soonMs = 60000, laterMs = 600000, goneMs = 10000, askMs = 5000;
    // The devices this hub has heard on its networks, as its system lists them.
    static File arp = new File("/proc/net/arp");
    // One for the app's whole life: the SDK calls attachWebServer again each time its activity binds its service.
    private static TorqueWifi instance;

    private volatile Activity app;
    private final NetworkConnectionHandler handler = NetworkConnectionHandler.getInstance();
    // The SDK's own "the Driver Station is gone" (see close). In an app that has no such thing, nothing is ever moved.
    private final Method peerGone;
    private final Object lock = new Object();
    private final List<String> log = new ArrayList<>();
    private final long began = now();
    // The SDK's connection, the robot's own hotspot, while this one stands in for it.
    private volatile NetworkConnection own;
    private volatile boolean moving, joined;
    private volatile InetAddress address;
    // name: the Wi-Fi the robot joins by itself. trying: one Android may still hold that isn't the robot's (a first try that has not
    // ended, or one on its way out). gaveUp: why the robot stays on its own hotspot until someone asks again.
    private volatile String name, trying, gaveUp = "";
    // kept: an older Wi-Fi that Android would not take out, because something else saved it (Android lets only the app that made a
    // network change it). It stays where it is and is never joined. Told to the page once; nothing is ever written down about it.
    private volatile String kept;
    private volatile String step = "", problem = "";
    private volatile List<String> seen = new ArrayList<>();
    // Tries at a start that never ended (the robot was switched off, or the app stopped, on the way), and the starts in a row at which
    // the saved Wi-Fi refused the robot.
    private int unfinished, refusals;
    // The address the robot keeps on the Wi-Fi called name. behind: the router it was taken back from, while it is a fixed one (see hold).
    private String steady;
    private InetAddress behind;
    // net: Android's number for the network the robot is joining or is on. away: seconds in a row with neither network.
    private int net = -1, away, ticks;
    // shut: the driving link is closed and waits for an address. touched: Torque has moved this robot's Wi-Fi since the app started.
    private boolean lost, shut, touched;
    // The move under way is watch() bringing back a hotspot that stays away.
    private volatile boolean guarding;
    private long lostAt;
    // When the last move ended, or a Driver Station was last on the hotspot, and how long after that the saved Wi-Fi is looked for again.
    private long ended = began;
    private int gap = soonMs;
    // The move under way is such a look, which nobody asked for.
    private boolean looking;
    // What the page asked for: what, name, password.
    private String[] asked;

    @WebHandlerRegistrar
    public static void attachWebServer(Context context, WebHandlerManager manager) {
        // On a phone, where a team's code can carry this file, it does nothing: only a Control Hub hosts its own hotspot.
        if (!Device.isRevControlHub()) return;
        synchronized (TorqueWifi.class) {
            if (instance == null) {
                // After an OnBot Java build this class is loaded anew while the helper of the build before is still at work in this
                // app. Only one may move the robot's Wi-Fi: the older one carries on until the app restarts (as it does when Torque
                // puts this file on), and it is handed the activity and the page here. Its thread carries it (see uncaughtException).
                for (Thread at : Thread.getAllStackTraces().keySet()) if (THREAD.equals(at.getName()) && at.isAlive()) {
                    Object older = at.getUncaughtExceptionHandler();
                    if (!(older instanceof WebHandler)) return;
                    try {
                        Field f = older.getClass().getDeclaredField("app");
                        f.setAccessible(true);
                        f.set(older, context);
                    } catch (ReflectiveOperationException | RuntimeException e) {
                        RobotLog.ee(TAG, e, "Torque Wi-Fi could not hand the app to the helper that is running");
                    }
                    manager.register("/torque/wifi", (WebHandler) older);
                    return;
                }
                final TorqueWifi wifi = instance = new TorqueWifi((Activity) context);
                Thread t = new Thread(() -> wifi.work(), THREAD);
                t.setDaemon(true);
                t.setUncaughtExceptionHandler(wifi);
                t.start();
            } else instance.app = (Activity) context;
            manager.register("/torque/wifi", instance);
        }
    }

    TorqueWifi(Activity app) {
        super(app);
        this.app = app;
        Properties p = new Properties();
        try (InputStream in = new FileInputStream(file)) { p.load(in); } catch (IOException | IllegalArgumentException e) { p.clear(); }
        name = p.getProperty("name");
        trying = p.getProperty("trying");
        gaveUp = p.getProperty("gaveUp", "");
        steady = p.getProperty("address");
        unfinished = number(p, "unfinished");
        refusals = number(p, "refused");
        Method m = null;
        try {
            m = NetworkConnectionHandler.class.getDeclaredMethod("updatePeerStatus", boolean.class, boolean.class);
            m.setAccessible(true);
        } catch (ReflectiveOperationException | RuntimeException e) {
            RobotLog.ee(TAG, e, "Torque Wi-Fi does not know this Robot Controller app, and will not move its Wi-Fi");
        }
        peerGone = m;
    }

    // This helper rides on its thread, where a later build of this file finds it (see attachWebServer). Nothing here is meant to
    // reach this; if something does, it goes where it would have gone without this.
    @Override
    public void uncaughtException(Thread t, Throwable e) {
        Thread.UncaughtExceptionHandler all = Thread.getDefaultUncaughtExceptionHandler();
        if (all != null) all.uncaughtException(t, e);
    }

    private static int number(Properties p, String key) {
        try { return Integer.parseInt(p.getProperty(key, "0")); } catch (NumberFormatException e) { return 0; }
    }

    // Written to a second file first, and onto the disk before it takes the real name, so a robot switched off half way never finds
    // half a file. Nothing to remember: no file.
    private boolean save() {
        if (name == null && trying == null) {
            new File(file.getPath() + ".tmp").delete();
            return file.delete() || !file.exists();
        }
        Properties p = new Properties();
        if (name != null) p.setProperty("name", name);
        if (name != null && steady != null) p.setProperty("address", steady);
        if (trying != null) p.setProperty("trying", trying);
        p.setProperty("gaveUp", gaveUp);
        p.setProperty("unfinished", String.valueOf(unfinished));
        p.setProperty("refused", String.valueOf(refusals));
        File next = new File(file.getPath() + ".tmp");
        file.getParentFile().mkdirs();
        try (FileOutputStream out = new FileOutputStream(next)) {
            p.store(out, "Torque: the Wi-Fi this robot joins");
            out.getFD().sync();
        } catch (IOException e) {
            note("could not save: " + e.getMessage());
            return false;
        }
        if (next.renameTo(file)) return true;
        note("could not save");
        return false;
    }

    // ---- Moving between networks: this thread only, one thing at a time.

    private void work() {
        try { atStart(); } catch (Throwable t) { broke(t); }
        while (true) {
            String[] job;
            synchronized (lock) {
                if (asked == null) try { lock.wait(1000); } catch (InterruptedException e) { return; }
                job = asked;
                asked = null;
            }
            try {
                if (job == null) watch();
                else if ("join".equals(job[0])) join(job[1], job[2], false);
                else if ("again".equals(job[0])) join(name, null, true);
                else forget();
            } catch (Throwable t) { broke(t); }
        }
    }

    // Nothing here is meant to throw. If something does, the robot still ends up on its own hotspot: here, or from watch() after it.
    private void broke(Throwable t) {
        RobotLog.ee(TAG, t, "Torque Wi-Fi stopped on an error");
        note("error " + t);
        touched = true;
        if (moving || joined) {
            moving = true;
            try { home(); } catch (Throwable again) { RobotLog.ee(TAG, again, "Torque Wi-Fi could not go back"); }
        }
        end("error");
    }

    // The end of a move. A request that came in meanwhile was answered "moving", and it stays so until its own move has ended.
    private void end(String why) {
        synchronized (lock) {
            if (asked != null) return;
            problem = why;
            ended = now();
            moving = false;
        }
    }

    // The app asks for the robot's own hotspot at every start, as always: the hub's system restarts an app that is slow to start. The
    // saved Wi-Fi is tried the moment the robot runs, once, unless somebody is using the robot already.
    private void atStart() {
        // A hub switched off while it was on a Wi-Fi, or on its way to its first one, starts in Wi-Fi mode. Off here: a hotspot that is
        // on stays on. (Android can still begin its next start that way, when it was asked for the hotspot from Wi-Fi mode. The way
        // home ends that: there the Wi-Fi goes off first.)
        wifiManager.setWifiEnabled(false);
        if (name != null && gaveUp.isEmpty() && unfinished >= 2) { gaveUp = "unfinished"; save(); }
        if (name == null || !gaveUp.isEmpty()) {
            problem = name != null ? gaveUp : trying != null ? "leftover" : "";
            // From here on watch() looks after this robot's hotspot, whatever was moved before this start. Not before the hotspot has
            // had its time: asked for again while it is coming up, it could begin anew.
            until(startMs, () -> hotspot() || asked());
            touched = true;
            return;
        }
        touched = true;
        step("start");
        until(startMs, () -> robotUp() || asked());
        // The request decides now, and this start's own try is over: one that is then refused must not go on looking like a start.
        if (asked()) { step("own"); return; }
        if (inUse()) { problem = "in-use"; step("own"); return; }
        join(name, null, true);
        // Refused before anything moved: this start's try is over as well.
        if ("start".equals(step)) step("own");
    }

    // Joins this Wi-Fi and stays on it, or goes back to the robot's own hotspot and says why (problem). password null: Android has it.
    // keep: joined before, so a failure leaves it saved for the next start. A first try that fails is taken out of Android again.
    private void join(String wanted, String password, boolean keep) {
        moving = true;
        problem = "";
        kept = null;
        seen = new ArrayList<>();
        until(startMs, () -> !starting());
        // Looked at again here, a moment after it was asked: nothing is moved under a running op mode.
        if (opMode()) { end("in-use"); return; }
        // What a Wi-Fi password may be (8 to 63 plain characters, or 64 hex digits), looked at before anything moves. A Wi-Fi without
        // a password is never joined, and Android's Wi-Fi is never handed one it would refuse: it writes a refused one into the hub's log.
        if (password != null && !password.matches("[0-9A-Fa-f]{64}|[ -~]{8,63}")) { end(password.isEmpty() ? "needs-password" : "bad-password"); return; }
        // First of all, so a robot whose app keeps its network connection somewhere else is left exactly as it is.
        if (!standIn()) { end("app"); return; }
        String[] was = {name, trying, gaveUp};
        gaveUp = "";
        // Only a start's tries count: a robot is switched off in the middle of a later look often enough.
        if (keep) unfinished += looking ? 0 : 1;
        // A new Wi-Fi: the one before it stops being the robot's now, whatever happens next.
        else if (name != null) { trying = name; name = null; }
        // With none before it the new one is written, so that storage which takes no note is found out here too.
        else if (trying == null) trying = wanted;
        // Written down before anything moves, so a try that never ends is counted at the next start and a Wi-Fi on its way out is
        // never tried again. A robot that cannot write it down stays where it is.
        if (!save()) {
            name = was[0];
            trying = was[1];
            gaveUp = was[2];
            if (keep && !looking) unfinished--;
            if (!joined) stepAside();
            end("save");
            return;
        }
        // The new one is not in Android yet, and the file says so too: a robot switched off during the look has nothing left over. (If
        // that cannot be written down now, the next start calls it left over, and the way back clears it.)
        if (!keep && was[0] == null) { trying = was[1]; save(); }
        touched = true;
        String why;
        try {
            why = reach(wanted, password);
            if (why == null && !keep) {
                name = wanted;
                trying = null;
                if (!save()) { name = null; trying = wanted; why = "save"; }
            }
            // A first try that fails leaves nothing behind: the network comes out of Android while its Wi-Fi is still on.
            if (why != null && !keep && drop(trying)) trying = null;
        } catch (Throwable t) {
            RobotLog.ee(TAG, t, "Torque Wi-Fi could not join");
            note("error " + t);
            why = "error";
            // A first try leaves nothing behind here either: out it comes while Android's Wi-Fi is still on.
            try { if (!keep && drop(trying)) trying = null; } catch (Throwable again) { RobotLog.ee(TAG, again, "Torque Wi-Fi could not take the network out"); }
        }
        if (why == null) {
            lost = false;
            joined = true;
            open(5000);
            // The try counts as ended only now: an app that stops while its driving link opens is not tried at every start for ever.
            unfinished = refusals = 0;
            gap = soonMs;
            if (!keep) steady = address.getHostAddress();
            save();
            step("on");
            end("");
            return;
        }
        note("stopped: " + why);
        boolean back = home();
        if (back && keep) {
            // A saved Wi-Fi that cannot work would take the robot's own Wi-Fi away for a minute at every start. Once Android no longer
            // has it, or after it refused the robot at two tries in a row, the robot stays on its own Wi-Fi until someone asks again.
            refusals = "password".equals(why) || "security".equals(why) || "sign-in".equals(why) || "open".equals(why) ? refusals + 1 : 0;
            if ("forgotten".equals(why) || refusals >= 2) gaveUp = why;
            save();
        }
        end(back ? why : "stuck");
    }

    // Off the robot's own hotspot, with Android's Wi-Fi on instead. A Control Hub's system looks after its hotspot: one that goes off in
    // any other way is on again within a second (seen on a Control Hub, 2026-12-22). Asked like this it takes the hotspot off itself and
    // leaves it off, until the SDK's connection asks for it again (see home). An older system that does not know this message leaves the
    // hotspot on: turning Wi-Fi on takes it off then, and if the hub brings it back, the robot stays on it.
    private boolean leave() {
        if (hotspot()) {
            app.sendBroadcast(new Intent("org.firstinspires.ftc.intent.action.FTC_AP_STOP"));
        }
        // Asked for before the hotspot has stopped for good, Wi-Fi never comes on: Android 7 drops the request and says nothing
        // (seen on a Control Hub, 2026-12-22). Its own notice says when it has stopped (11, WIFI_AP_STATE_DISABLED).
        until(stopMs, () -> {
            Intent state = app.registerReceiver(null, new IntentFilter("android.net.wifi.WIFI_AP_STATE_CHANGED"));
            return !hotspot() && state != null && state.getIntExtra("wifi_state", 0) == 11;
        });
        return wifiManager.setWifiEnabled(true) && until(switchMs, () -> wifiManager.getWifiState() == WifiManager.WIFI_STATE_ENABLED && !hotspot());
    }

    // Off the hotspot and onto this Wi-Fi: null once the robot has an address there, else what stopped it.
    private String reach(String wanted, String password) {
        boolean unasked = looking || "start".equals(step);
        step("leave");
        net = -1;
        behind = null;
        // Nobody asked for a start's own try, or for a later look: a Driver Station that came since the last look at it keeps the robot.
        if (unasked && inUse()) return "in-use";
        boolean off = leave();
        // A hotspot that never went off still carries whoever is on it: their driving link is left alone.
        if (!off && hotspot()) return "switch";
        // Off the Wi-Fi the robot may still be on, and seen to be off it. A new network can get the number of the one that is taken out,
        // and Android goes on showing the old connection for a moment.
        if (joined || password != null) {
            final InetAddress old = address;
            wifiManager.disconnect();
            until(5000, () -> { WifiInfo i = wifiManager.getConnectionInfo(); return !has(old) && (i == null || i.getSupplicantState() != SupplicantState.COMPLETED); });
        }
        // The driving link is bound to the address the robot had. It closes only now that nothing reaches the robot there: a packet on
        // its way in while the SDK closes it can end the app. It opens again on whichever network comes next.
        close();
        // A robot that was on a Wi-Fi counts as off it only now, with the link closed: a way home that starts before this still
        // knows that the link has to open again (see home).
        joined = false;
        address = null;
        if (!off) return "switch";
        if (password != null) {
            // One Wi-Fi at a time: what Torque saved before leaves Android first. One that Android still lists and will not give up
            // is something else's (see kept): it stays where it is, and must not keep the robot off every other Wi-Fi.
            if (!drop(trying)) {
                if (saved(trying) < 0) return hotspot() ? "hotspot" : "kept";
                if (!trying.equals(wanted)) kept = trying;
            }
            trying = null;
        }
        step("look");
        ScanResult found = look(wanted);
        // Something turned the robot's own hotspot on meanwhile: Android no longer answers for its saved networks.
        if (hotspot()) return "hotspot";
        if (found == null && !seen.isEmpty()) return "not-found";
        // No list to look in (Android hides it while location is off): it is joined as a Wi-Fi with a password, the only kind allowed.
        String asks = found != null ? asks(found.capabilities) : "password";
        // "open": no password. Everyone in reach of such a Wi-Fi could drive the robot and change its code, and anyone could put up
        // another of the same name for the robot to join at a start. A Control Hub is never put on one.
        if (!"password".equals(asks)) return asks;
        step("join");
        if (password != null) {
            // "taken": Android holds a Wi-Fi of this name that it will not give up (see kept), so the password typed now cannot be put
            // in. It is not joined as it is: whoever saved it could have an access point of that name, and the robot would be theirs.
            if (!drop(wanted)) return hotspot() ? "hotspot" : wifiManager.getConfiguredNetworks() == null ? "switch" : saved(wanted) >= 0 ? "taken" : "store";
            // Written down before Android gets it, so a network Torque put there is never left behind unknown.
            trying = wanted;
            if (!save()) return "save";
        }
        int id = password == null ? saved(wanted) : store(wanted, password);
        if (id < 0) return hotspot() ? "hotspot" : wifiManager.getConfiguredNetworks() == null ? "switch" : password == null ? "forgotten" : "store";
        // The router is always asked first, so it knows the robot and nothing here outlives a change of router.
        if (password == null && !fix(id, null, 0, null)) note("Android kept the fixed address");
        net = id;
        // Android can have joined a saved one by itself by now, at the address it had before: off it first.
        String why = password == null ? again(wanted, id) : arrive(wanted, id);
        if (why == null && password == null) why = hold(wanted, id);
        if (why != null) return why;
        // Android keeps a new network through a restart of the hub only once it is asked to.
        if (!wifiManager.saveConfiguration() && password != null) return "store";
        return null;
    }

    // Onto this network, up to an address there: null, or what stopped it.
    private String arrive(String wanted, int id) {
        wifiManager.enableNetwork(id, true);
        wifiManager.reconnect();
        String why = associate(wanted, id);
        if (why != null) return why;
        step("address");
        // Its address, and on the hub's own interface too: the driving link opens on it the moment the robot counts as joined.
        if (!until(addressMs, () -> has(addressOn(wanted)))) return hotspot() ? "hotspot" : "no-address";
        address = addressOn(wanted);
        return address == null ? "no-address" : null;
    }

    // The router gave the robot another address than it had here: it takes the old one back, if that belongs to this network and nobody
    // answers at it, and the router can be reached from it. Otherwise it keeps the new one. null, or why the robot is on neither.
    private String hold(String wanted, int id) {
        String now = address.getHostAddress(), old = steady;
        DhcpInfo d = wifiManager.getDhcpInfo();
        int bits = bits(address);
        // Numbers only: anything else in the file would be looked up as a name.
        if (old == null || !old.matches("\\d{1,3}(\\.\\d{1,3}){3}")) { steady = now; return null; }
        if (old.equals(now) || d == null || d.gateway == 0 || bits < 8 || bits > 30) return null;
        InetAddress at, router = address(d.gateway);
        try { at = InetAddress.getByName(old); } catch (UnknownHostException e) { return null; }
        int rest = -1 >>> bits, host = number(at) & rest;
        if (((number(at) ^ number(address)) & ~rest) != 0 || host == 0 || host == rest || at.equals(router)) { note("its address before is not of this network"); steady = now; return null; }
        // The router first: only a robot that hears it could hear another device at that address.
        if (!answers(router.getHostAddress(), false)) { note("the router does not answer"); return null; }
        if (answers(old, true)) { note("another device has its address"); steady = now; return null; }
        note("takes its address back");
        if (fix(id, at, bits, d) && again(wanted, id) == null && at.equals(address) && answers(router.getHostAddress(), false)) { behind = router; return null; }
        note("its address before does not work here");
        // Not tried again at the next join.
        steady = now;
        fix(id, null, 0, null);
        return again(wanted, id);
    }

    // Off this network and on it again, as Android takes a changed address only then.
    private String again(String wanted, int id) {
        final InetAddress old = address;
        wifiManager.disconnect();
        until(5000, () -> { WifiInfo i = wifiManager.getConnectionInfo(); return !has(old) && (i == null || i.getSupplicantState() != SupplicantState.COMPLETED); });
        return arrive(wanted, id);
    }

    // Gives Android's saved network this fixed address, or (null) one from the router. Android 7 can do it; what does it is hidden from
    // apps. The network's password stays: Android shows it as "*", and leaves it alone when it gets that back.
    @SuppressWarnings({"unchecked", "rawtypes"})
    private boolean fix(int id, InetAddress at, int bits, DhcpInfo d) {
        try {
            List<android.net.wifi.WifiConfiguration> all = wifiManager.getConfiguredNetworks();
            if (all != null) for (android.net.wifi.WifiConfiguration c : all) if (c.networkId == id) {
                if (at == null && !"STATIC".equals(String.valueOf(c.getClass().getMethod("getIpAssignment").invoke(c)))) return true;
                Class kind = Class.forName("android.net.IpConfiguration$IpAssignment"), fixed = Class.forName("android.net.StaticIpConfiguration");
                Object s = null;
                if (at != null) {
                    s = fixed.getConstructor().newInstance();
                    fixed.getField("ipAddress").set(s, Class.forName("android.net.LinkAddress").getConstructor(InetAddress.class, int.class).newInstance(at, bits));
                    fixed.getField("gateway").set(s, address(d.gateway));
                    for (int dns : new int[]{d.dns1, d.dns2}) if (dns != 0) ((List) fixed.getField("dnsServers").get(s)).add(address(dns));
                }
                c.getClass().getMethod("setStaticIpConfiguration", fixed).invoke(c, s);
                c.getClass().getMethod("setIpAssignment", kind).invoke(c, Enum.valueOf(kind, at == null ? "DHCP" : "STATIC"));
                return wifiManager.updateNetwork(c) == id;
            }
        } catch (ReflectiveOperationException | RuntimeException e) { note("error " + e); }
        return false;
    }

    // The strongest access point with this name, from up to lookMs of scans. seen: the names around, strongest first.
    private ScanResult look(String wanted) {
        long end = now() + lookMs, scan = now();
        ScanResult found = null;
        for (; now() < end; pause()) {
            if (now() >= scan) { wifiManager.startScan(); scan = now() + 4000; }
            List<ScanResult> all = wifiManager.getScanResults();
            if (all == null) continue;
            all = new ArrayList<>(all);
            Collections.sort(all, (a, b) -> b.level - a.level);
            List<String> names = new ArrayList<>();
            ScanResult best = null;
            for (ScanResult r : all) {
                if (r.SSID == null || r.SSID.isEmpty()) continue;
                if (!names.contains(r.SSID) && names.size() < 12) names.add(r.SSID);
                // Among access points of this name, the strongest that asks for a password: a stronger one without, put up beside the
                // team's Wi-Fi, is not what Android will join, and must not decide what the robot is told.
                if (r.SSID.equals(wanted) && (best == null || !"password".equals(asks(best.capabilities)) && "password".equals(asks(r.capabilities)))) best = r;
            }
            if (!names.isEmpty()) seen = names;
            if (best != null) found = best;
            // One that asks for a password ends the look. Any other kind is the answer only when the time is up: one scan can miss
            // the team's own access point beside it.
            if (found != null && "password".equals(asks(found.capabilities))) break;
        }
        if (found == null) note("not in " + seen.size() + " names");
        else note("found, " + found.frequency + " MHz, " + found.level + " dBm, " + found.capabilities);
        return found;
    }

    // What a network asks for, from its scan flags: "open", "password", or what keeps a Control Hub off it.
    static String asks(String flags) {
        String f = flags == null ? "" : flags;
        if (f.contains("PSK")) return "password";
        if (f.contains("EAP")) return "sign-in";
        // WEP, and WPA3 or OWE alone, which Android 7 can't join.
        if (f.contains("WEP") || f.contains("WPA") || f.contains("RSN") || f.contains("SAE") || f.contains("OWE")) return "security";
        return "open";
    }

    // Waits for the robot to be on this network (Android's number for it: id), or says why it isn't.
    private String associate(String wanted, int id) {
        SupplicantState last = null;
        boolean met = false, going = false, shaking = false;
        int refused = 0;
        for (long end = now() + joinMs; now() < end; pause()) {
            WifiInfo i = wifiManager.getConnectionInfo();
            SupplicantState s = i == null ? null : i.getSupplicantState();
            if (s != last) { note(String.valueOf(s)); last = s; }
            // This network and no other: for a moment Android can still show the one the robot was on before, or try another it holds.
            boolean mine = i != null && i.getNetworkId() == id;
            if (mine && s == SupplicantState.COMPLETED && quoted(wanted).equals(i.getSSID())) return null;
            if (hotspot()) return "hotspot";
            boolean shake = mine && (s == SupplicantState.FOUR_WAY_HANDSHAKE || s == SupplicantState.GROUP_HANDSHAKE);
            boolean on = shake || mine && (s == SupplicantState.ASSOCIATING || s == SupplicantState.ASSOCIATED || s == SupplicantState.AUTHENTICATING);
            met |= on;
            // A try that ends before the robot is on the network is not made again by Android for a long while, so it is asked to. The
            // password is proved in the handshake: a try that ends there was refused, or was lost on a weak signal, and a second one
            // that ends there is the answer.
            if (going && !on && s != SupplicantState.COMPLETED) {
                if (shaking && ++refused >= 2) return "password";
                wifiManager.enableNetwork(id, true);
            }
            going = on;
            shaking = shake;
        }
        // One handshake that ended, or one still going on when the time was up: the password or the signal, and nothing says which.
        return refused > 0 || shaking ? "handshake" : met ? "no-join" : "not-found";
    }

    // Back to the robot's own hotspot: true once it is on.
    private boolean home() {
        step("back");
        boolean rebind = shut || joined;
        address = null;
        net = -1;
        // The connection the hotspot is asked from, still known after it is back in its two places.
        final NetworkConnection sdk = sdk();
        // Off first, and remembered as off, so the hub's next start is the hotspot alone; a hotspot that is on stays on. Only then does
        // the SDK's own connection go back: a robot restart that is waiting asks for the hotspot the moment it does, and a hotspot
        // asked for while Android's Wi-Fi is on makes Android turn that Wi-Fi on again when the hotspot next stops.
        wifiManager.setWifiEnabled(false);
        stepAside();
        // Once its Wi-Fi is off nothing reaches the robot: the driving link closes then, and opens below on the hotspot's address.
        until(switchMs, () -> hotspot() || wifiManager.getWifiState() == WifiManager.WIFI_STATE_DISABLED);
        if (rebind && !shut) close();
        // Cleared only here: a way home that stops on an error above is made again, and still knows the link has to open again.
        joined = false;
        // A request over the cable ends the guard's wait (see watch): the person may be asking for the way out.
        for (long end = now() + backMs; now() < end && !hotspot() && !(guarding && asked()); ) {
            if (sdk != null) sdk.createConnection();
            until(againMs, () -> hotspot() || guarding && asked());
        }
        boolean back = hotspot();
        note(back ? "own hotspot on" : "own hotspot did not come back");
        // A hotspot that didn't come back does after the robot is switched off and on, so the next start leaves it alone. Until then
        // watch() goes on asking for it.
        // (Not when a request ended the wait: nothing failed then.)
        if (!back && !(guarding && asked())) gaveUp = "stuck";
        unfinished = 0;
        save();
        if (back && shut) open(5000);
        step("own");
        return back;
    }

    // The robot's own Wi-Fi only, as it came: the saved network leaves Android, and nothing is tried at the next start.
    private void forget() {
        moving = true;
        problem = "";
        kept = null;
        until(startMs, () -> !starting());
        if (opMode()) { end("in-use"); return; }
        touched = true;
        // First, so a robot switched off on the way still starts as it came.
        String[] both = {name, trying};
        name = null;
        if (trying == null) trying = both[0];
        gaveUp = "";
        save();
        boolean gone = true, app = true;
        try {
            if (trying != null) {
                // Android gives up a saved network only while its Wi-Fi is on. An app that keeps its network connection somewhere else
                // is left as it is, and the network stays in Android: "app".
                app = joined || standIn();
                if (!joined && app) {
                    step("leave");
                    leave();
                    // As in reach: a hotspot that never went off keeps its driving link.
                    if (!hotspot()) close();
                }
                // One that Android will not give up stays written down, and the page says so.
                String left = null;
                for (String n : both) if (!drop(n)) left = n;
                gone = left == null;
                trying = left;
            }
        } catch (Throwable t) {
            RobotLog.ee(TAG, t, "Torque Wi-Fi could not forget");
            note("error " + t);
            gone = false;
        }
        boolean back = home();
        end(!back ? "stuck" : !gone ? app ? "kept" : "app" : save() ? "" : "save");
    }

    // Between jobs, about once a second.
    private void watch() {
        ticks++;
        if (!joined) {
            // Only a robot whose Wi-Fi Torque has moved, or holds a Wi-Fi for, is looked after.
            if (!touched && name == null && trying == null) return;
            if (hotspot()) {
                away = 0;
                // Its address came later than the hotspot did.
                if (shut) open(0);
                if ("stuck".equals(problem)) end("");
                lookAgain();
                return;
            }
            // Neither on a Wi-Fi nor on its hotspot. A way back can fail half way, and once Torque has moved the Wi-Fi, Android goes
            // to Wi-Fi mode whenever the hotspot stops by itself, whatever it was told to remember, until the hub restarts. Only this
            // brings the hotspot back then: ten seconds without it (a hotspot changing its channel takes less), and the robot is
            // taken home again, for as long as it takes.
            if (++away < 10) return;
            away = 0;
            note("no hotspot");
            String was = "stuck".equals(problem) ? "" : problem;
            // Unlike any other move, this one lets a request in (see ask): it can go on for as long as the hotspot stays away.
            guarding = moving = true;
            boolean back = false;
            try { back = home(); } finally { guarding = false; }
            end(back ? was : "stuck");
            return;
        }
        if (shut) open(0);
        // While a Driver Station runs an op mode nothing is moved and the driving link is left alone. Once it is cut off the SDK
        // stops the op mode within two seconds, and this carries on. An op mode with no Driver Station (one started by a dashboard,
        // or left behind by an event loop that died) never holds the robot on a Wi-Fi that is gone.
        if (opMode() && handler.isPeerConnected()) return;
        // On the Wi-Fi: something else can turn the robot's own hotspot on (the robot's Wi-Fi settings, or the hub's button).
        if (hotspot()) {
            note("own hotspot turned on by something else");
            // Remembered as off: it leaves the hotspot alone.
            wifiManager.setWifiEnabled(false);
            stepAside();
            joined = false;
            address = null;
            net = -1;
            open(5000);
            problem = "hotspot";
            step("own");
            return;
        }
        InetAddress at = addressOn(name);
        if (at == null) {
            if (!lost) { lost = true; lostAt = now(); note("Wi-Fi lost"); }
            // Android looks for it again only every twenty seconds or more: it is asked to look now.
            if (ticks % 5 == 0) wifiManager.reconnect();
            if (now() - lostAt > lostMs) { moving = true; end(home() ? "lost" : "stuck"); }
            return;
        }
        if (lost) {
            // A fixed address is good only behind the router it was taken back from. On another network of this name nobody would reach
            // the robot there, so it asks the router there for an address. Not under a Driver Station (over the cable, say): once it is gone.
            if (behind != null && !answers(behind.getHostAddress(), false)) {
                if (handler.isPeerConnected()) { lostAt = now(); return; }
                note("not the router it had");
                if (!fix(net, null, 0, null)) { moving = true; end(home() ? "lost" : "stuck"); return; }
                behind = null;
                wifiManager.disconnect();
                wifiManager.reconnect();
                lostAt = now();
                return;
            }
            lost = false;
            note("Wi-Fi back");
        }
        // The driving link is bound to the address the robot had, so it opens again on a new one. An address that has not changed is
        // left alone: a moment without Wi-Fi never cuts a Driver Station off.
        if (!at.equals(address)) { note("new address"); address = at; open(5000); }
    }

    // The saved Wi-Fi may be back (its router restarted, or the robot was carried home): it is looked for a minute after the robot went
    // to its hotspot, then after twice as long each time, up to ten minutes. A look takes the hotspot away for some twenty seconds, so
    // there is none while anyone is on it, none for ten minutes after a Driver Station was, and none once a person turned the hotspot on.
    private void lookAgain() {
        if (!robotUp()) return;
        if (inUse()) { ended = now(); gap = laterMs; }
        if (name == null || !gaveUp.isEmpty() || "hotspot".equals(problem) || now() - ended < gap) return;
        if (someone()) { if (!asked()) ended = now(); return; }
        gap = Math.min(gap * 2, laterMs);
        looking = true;
        try { join(name, null, true); } finally { looking = false; }
    }

    // Whether any device is on the robot's own hotspot. The system goes on listing one that has left until something is sent to it: then
    // it is asked for, and off the list some eight seconds later. A list that can't be read counts as someone.
    private boolean someone() {
        List<String> there = heard("192.168.43.");
        if (there != null) for (String at : there) poke(at);
        until(there == null || there.isEmpty() ? 0 : goneMs, () -> { List<String> still = heard("192.168.43."); return still != null && still.isEmpty() || asked() || inUse(); });
        there = heard("192.168.43.");
        return there == null || !there.isEmpty() || asked() || inUse();
    }

    // The addresses that start like this at which a device answered (flag 2), or null when the system does not say.
    private static List<String> heard(String start) {
        List<String> all = new ArrayList<>();
        try (Scanner in = new Scanner(arp, "UTF-8")) {
            while (in.hasNextLine()) {
                String[] c = in.nextLine().trim().split("\\s+");
                if (c.length > 3 && c[0].startsWith(start) && c[2].startsWith("0x") && (Integer.parseInt(c[2].substring(2), 16) & 2) != 0) all.add(c[0]);
            }
            return in.ioException() == null ? all : null;
        } catch (IOException | NumberFormatException e) { return null; }
    }

    // Whether a device has this address on the robot's Wi-Fi. unsure: the answer when the list can't be read, or no question ever left the
    // hub. Asked all the while: just after a join the hub cannot send yet (seen on a Control Hub, 2026-12-24).
    private boolean answers(String at, boolean unsure) {
        final boolean[] sent = {false};
        if (until(askMs, () -> { sent[0] |= poke(at); List<String> all = heard(at); return all != null && all.contains(at); })) return true;
        return unsure && (!sent[0] || heard(at) == null);
    }

    // One byte to a port nobody listens on (9, discard), so the system has to find out who has this address. false: it could not be sent.
    private static boolean poke(String at) {
        if (addresses != null) return true;
        try (DatagramSocket s = new DatagramSocket()) { s.send(new DatagramPacket(new byte[1], 1, InetAddress.getByName(at), 9)); return true; } catch (IOException e) { return false; }
    }

    // ---- Android's saved networks

    private static String quoted(String s) { return "\"" + s + "\""; }

    // Android's number for the saved network of this name that has a password, the only kind Torque stores or joins; -1 without one.
    private int saved(String wanted) {
        List<android.net.wifi.WifiConfiguration> all = wifiManager.getConfiguredNetworks();
        if (all != null) for (android.net.wifi.WifiConfiguration c : all)
            if (quoted(wanted).equals(c.SSID) && c.allowedKeyManagement.get(android.net.wifi.WifiConfiguration.KeyMgmt.WPA_PSK)) return c.networkId;
        return -1;
    }

    private int store(String wanted, String password) {
        android.net.wifi.WifiConfiguration c = new android.net.wifi.WifiConfiguration();
        c.SSID = quoted(wanted);
        c.allowedKeyManagement.set(android.net.wifi.WifiConfiguration.KeyMgmt.WPA_PSK);
        c.preSharedKey = password.matches("[0-9A-Fa-f]{64}") ? password : quoted(password);
        return wifiManager.addNetwork(c);
    }

    // Takes a network and its password out of Android: true once Android no longer lists it. Android only answers while its Wi-Fi is on.
    private boolean drop(String wanted) {
        if (wanted == null) return true;
        if (wifiManager.getWifiState() != WifiManager.WIFI_STATE_ENABLED) return false;
        for (int i = 0; i < 5; i++) {
            if (wifiManager.getConfiguredNetworks() == null) return false;
            int id = saved(wanted);
            // Gone for good only once Android has written that down: until then it comes back when the hub restarts.
            if (id < 0) return wifiManager.saveConfiguration();
            wifiManager.removeNetwork(id);
        }
        note("Android kept the network");
        return false;
    }

    // The robot's address on this Wi-Fi, or null while it isn't on it.
    private InetAddress addressOn(String wanted) {
        WifiInfo i = wifiManager.getConnectionInfo();
        if (i == null || wanted == null || i.getSupplicantState() != SupplicantState.COMPLETED || i.getNetworkId() != net || !quoted(wanted).equals(i.getSSID())) return null;
        return i.getIpAddress() == 0 ? null : address(i.getIpAddress());
    }

    // Android writes an address as a number with its first part lowest.
    private static InetAddress address(int a) {
        try { return InetAddress.getByAddress(new byte[]{(byte) a, (byte) (a >> 8), (byte) (a >> 16), (byte) (a >> 24)}); } catch (UnknownHostException e) { throw new IllegalStateException(e); }
    }

    // An address as a number with its first part highest, and how many of its bits name the network (Android 7 does not tell its apps
    // through DhcpInfo; the interface does).
    private static int number(InetAddress a) { int n = 0; for (byte b : a.getAddress()) n = n << 8 | b & 255; return n; }

    private static int bits(InetAddress a) {
        if (addresses != null) return 24;
        try { for (InterfaceAddress i : NetworkInterface.getByInetAddress(a).getInterfaceAddresses()) if (a.equals(i.getAddress())) return i.getNetworkPrefixLength(); } catch (IOException | RuntimeException e) { /* not told */ }
        return 0;
    }

    private static boolean hotspot() { return WifiUtil.isWifiApEnabled(); }

    // The tests name the addresses the hub has; null on a hub, which is asked.
    static java.util.Collection<InetAddress> addresses;

    private static boolean has(InetAddress a) {
        java.util.Collection<InetAddress> named = addresses;
        try { return a != null && (named != null ? named.contains(a) : NetworkInterface.getByInetAddress(a) != null); } catch (IOException e) { return false; }
    }

    // ---- The Robot Controller app

    private boolean robotUp() {
        OpModeManagerImpl m = OpModeManagerImpl.getOpModeManagerOfActivity(app);
        return m != null && m.getRobotState() == RobotState.RUNNING && handler.getNetworkConnection() != null && !handler.isShutDown();
    }

    // An op mode runs only in a running robot: after an event loop has died the SDK goes on naming the op mode it stopped.
    private boolean opMode() {
        OpModeManagerImpl m = OpModeManagerImpl.getOpModeManagerOfActivity(app);
        String active = m == null || m.getRobotState() != RobotState.RUNNING ? null : m.getActiveOpModeName();
        return active != null && !OpModeManager.DEFAULT_OP_MODE_NAME.equals(active);
    }

    // A robot restart that is building its hardware. It holds the SDK's lock on the event loop meanwhile, and a driving link closed
    // under a Driver Station's command that waits for that lock ends the app: a move waits it out first.
    private boolean starting() {
        OpModeManagerImpl m = OpModeManagerImpl.getOpModeManagerOfActivity(app);
        return m != null && m.getRobotState() == RobotState.INIT;
    }

    // Someone is driving or about to: a Driver Station (or Torque) is connected, or an op mode runs.
    private boolean inUse() { return opMode() || handler.isPeerConnected(); }

    private static Field field(Class<?> c, Class<?> type) {
        for (; c != null; c = c.getSuperclass())
            for (Field f : c.getDeclaredFields()) if (f.getType() == type) { f.setAccessible(true); return f; }
        return null;
    }

    // The app's service, which keeps one of the two copies of the robot's network connection.
    private Object service() throws ReflectiveOperationException {
        Field holder = field(app.getClass(), FtcRobotControllerService.class);
        return holder == null ? null : holder.get(app);
    }

    // Takes the SDK's connection's place in both of its places, or in neither.
    private boolean standIn() {
        if (own != null) return true;
        NetworkConnection sdk = handler.getNetworkConnection();
        // Only a Control Hub's own hotspot is stood in for.
        if (peerGone == null || sdk == null || sdk == this || "TorqueWifi".equals(sdk.getClass().getName()) || sdk.getNetworkType() != NetworkType.RCWIRELESSAP) return false;
        try {
            Object service = service();
            Field a = field(FtcRobotControllerService.class, NetworkConnection.class), b = field(NetworkConnectionHandler.class, NetworkConnection.class);
            if (service == null || a == null || b == null || a.get(service) != sdk || b.get(handler) != sdk) {
                note("this app keeps its network connection somewhere else");
                return false;
            }
            own = sdk;
            a.set(service, this);
            b.set(handler, this);
            return true;
        } catch (ReflectiveOperationException e) {
            note("error " + e);
            stepAside();
            return false;
        }
    }

    // Gives each place back to the SDK's own connection, wherever this one still stands.
    private void stepAside() {
        NetworkConnection sdk = own;
        if (sdk == null) return;
        try {
            Field b = field(NetworkConnectionHandler.class, NetworkConnection.class);
            if (b != null && b.get(handler) == this) b.set(handler, sdk);
            Field a = field(FtcRobotControllerService.class, NetworkConnection.class);
            Object service = service();
            if (service != null && a != null && a.get(service) == this) a.set(service, sdk);
            own = null;
        } catch (ReflectiveOperationException e) {
            note("error " + e);
        }
    }

    // Closes the driving link (UDP 20884) the way the SDK's own two-second timeout does when a Driver Station goes away. Its shutdown()
    // alone stops that timeout and leaves the SDK sure that a Driver Station is still connected: it would refuse every Driver Station
    // until the app restarts, and an op mode would run on with nobody able to stop it. Told that its Driver Station is gone, the SDK
    // stops a running op mode and lets the next Driver Station in.
    private void close() {
        shut = true;
        handler.shutdown();
        try {
            if (peerGone != null && handler.isPeerConnected()) peerGone.invoke(handler, false, false);
        } catch (ReflectiveOperationException | RuntimeException e) {
            RobotLog.ee(TAG, e, "Torque Wi-Fi could not tell the app that its Driver Station is gone");
            note("error " + e);
        }
    }

    // Opens the driving link on the address the robot has now, once an interface really has it (waiting up to ms for that): opened
    // sooner, the SDK binds the hub's own loopback, where no Driver Station reaches it and nothing opens it again. false: watch() tries again.
    private boolean open(int ms) {
        if (!shut) close();
        final NetworkConnection c = handler.getNetworkConnection();
        if (c != null && until(ms, () -> has(c.getConnectionOwnerAddress()))) {
            // The SDK opens the link by itself the moment the hotspot comes on, which can be before its address is there.
            if (!handler.isShutDown()) close();
            handler.handleConnectionInfoAvailable();
            shut = handler.isShutDown();
        }
        if (shut && ms > 0) note("the driving link waits for an address");
        return !shut;
    }

    // Not the clock: a Control Hub's jumps when a Driver Station sets it.
    private static long now() { return System.nanoTime() / 1000000L; }

    // A move can hold up a robot restart for longer than the hub's system waits for a sign of life from the app, so it gets one here.
    private void pause() {
        if (moving) AppAliveNotifier.getInstance().notifyAppAlive();
        try { Thread.sleep(pauseMs); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    private boolean until(int ms, BooleanSupplier done) {
        for (long end = now() + ms; now() < end; pause()) if (done.getAsBoolean()) return true;
        return done.getAsBoolean();
    }

    private void step(String s) { step = s; note(s); }

    // What the robot did, for the page to show when it goes wrong. Never a Wi-Fi's name or password.
    private void note(String s) {
        String radio;
        try { radio = "hotspot " + (hotspot() ? "on" : "off") + ", wifi " + wifiManager.getWifiState(); } catch (RuntimeException e) { radio = "radio " + e; }
        String line = String.format(Locale.US, "%.1f %s (%s)", (now() - began) / 1000.0, s, radio);
        RobotLog.ii(TAG, line);
        synchronized (log) { log.add(line); if (log.size() > 60) log.remove(0); }
    }

    private boolean asked() { synchronized (lock) { return asked != null; } }

    // ---- /torque/wifi: GET says how it stands. POST do=join&name=…&password=…, do=again or do=forget starts a move and answers at once.

    @Override
    public NanoHTTPD.Response getResponse(NanoHTTPD.IHTTPSession session) throws IOException, NanoHTTPD.ResponseException {
        NanoHTTPD.Response r;
        // Only over the USB cable, which comes in as this hub itself and names it as the host. A web page always names its Origin, and
        // one that reaches this port by another name (through a port forwarded to a laptop) names that as the host.
        if (!"127.0.0.1".equals(session.getRemoteIpAddress()) || session.getHeaders().get("origin") != null || !"127.0.0.1:8080".equals(session.getHeaders().get("host")))
            r = text(NanoHTTPD.Response.Status.FORBIDDEN, "Plug the Control Hub in with USB-C to change its Wi-Fi.");
        else if (session.getMethod() == NanoHTTPD.Method.POST) r = ask(session);
        else r = text(NanoHTTPD.Response.Status.OK, status());
        r.addHeader("Cache-Control", "no-store");
        r.closeConnection(true);
        return r;
    }

    private NanoHTTPD.Response ask(NanoHTTPD.IHTTPSession session) throws IOException {
        int size;
        try { size = Integer.parseInt(String.valueOf(session.getHeaders().get("content-length")).trim()); } catch (NumberFormatException e) { size = -1; }
        if (size < 0 || size > 4096) return text(NanoHTTPD.Response.Status.BAD_REQUEST, "Bad length.");
        byte[] body = new byte[size];
        new DataInputStream(session.getInputStream()).readFully(body);
        Map<String, String> q = new HashMap<>();
        try {
            for (String part : new String(body, "UTF-8").split("&")) {
                int e = part.indexOf('=');
                if (e > 0) q.put(part.substring(0, e), URLDecoder.decode(part.substring(e + 1), "UTF-8"));
            }
        } catch (IllegalArgumentException e) {
            return text(NanoHTTPD.Response.Status.BAD_REQUEST, "Bad form.");
        }
        String what = q.get("do"), wanted = q.get("name"), password = q.get("password");
        if ("join".equals(what)) {
            if (wanted == null || wanted.isEmpty() || wanted.getBytes("UTF-8").length > 32 || password == null) return text(NanoHTTPD.Response.Status.BAD_REQUEST, "Name the Wi-Fi.");
        } else if ("again".equals(what)) {
            if (name == null) return text(NanoHTTPD.Response.Status.BAD_REQUEST, "No Wi-Fi is saved on this robot.");
        } else if (!"forget".equals(what)) return text(NanoHTTPD.Response.Status.BAD_REQUEST, "Ask for join, again or forget.");
        if (opMode()) return text(NanoHTTPD.Response.Status.CONFLICT, "op-mode");
        synchronized (lock) {
            if (moving && !guarding || asked != null) return text(NanoHTTPD.Response.Status.CONFLICT, "moving");
            asked = new String[]{what, wanted, password};
            // From this answer on the page hears that the robot is moving, never how it stood before.
            moving = true;
            problem = "";
            lock.notifyAll();
        }
        return text(NanoHTTPD.Response.Status.OK, status());
    }

    private String status() {
        InetAddress at = address;
        StringBuilder b = new StringBuilder("{\"version\":").append(VERSION);
        b.append(",\"state\":\"").append(moving ? "moving" : joined ? "on" : "own").append('"');
        b.append(",\"step\":").append(json(step)).append(",\"problem\":").append(json(problem)).append(",\"gaveUp\":").append(json(gaveUp));
        b.append(",\"name\":").append(json(name)).append(",\"trying\":").append(json(trying)).append(",\"kept\":").append(json(kept));
        b.append(",\"address\":").append(json(at == null ? null : at.getHostAddress()));
        b.append(",\"hotspot\":").append(hotspot()).append(",\"ready\":").append(robotUp());
        b.append(",\"peer\":").append(handler.isPeerConnected()).append(",\"opMode\":").append(opMode());
        b.append(",\"seen\":").append(json(seen));
        synchronized (log) { b.append(",\"log\":").append(json(log)); }
        return b.append('}').toString();
    }

    private static String json(List<String> all) {
        StringBuilder b = new StringBuilder("[");
        for (String s : all) b.append(b.length() > 1 ? "," : "").append(json(s));
        return b.append(']').toString();
    }

    private static String json(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < ' ' || c > '~') b.append(String.format("\\u%04x", (int) c));
            else b.append(c);
        }
        return b.append('"').toString();
    }

    private static NanoHTTPD.Response text(NanoHTTPD.Response.Status status, String text) { return NanoHTTPD.newFixedLengthResponse(status, "text/plain", text); }

    // ---- The SDK's network connection. While the robot moves it is connected to nothing; on the Wi-Fi it is connected, at its address there.

    // The SDK's own connection: the one this stands in for, else the one in place.
    private NetworkConnection sdk() {
        NetworkConnection o = own;
        if (o != null) return o;
        o = handler.getNetworkConnection();
        return o == this ? null : o;
    }

    // Neither moving nor on the Wi-Fi, this answers as the SDK's own connection would, should it ever be left standing in.
    @Override public boolean isConnected() { return joined || !moving && sdk().isConnected(); }

    @Override public ConnectStatus getConnectStatus() { return joined ? ConnectStatus.CONNECTED : moving ? ConnectStatus.NOT_CONNECTED : sdk().getConnectStatus(); }

    @Override public InetAddress getConnectionOwnerAddress() { InetAddress a = address; return a != null ? a : sdk().getConnectionOwnerAddress(); }

    // A robot restart asks for the hotspot here while it waits. It waits instead: the move ends by itself, on the Wi-Fi or the hotspot.
    @Override public void onWaitForConnection() { if (!moving && !joined) sdk().onWaitForConnection(); }

    @Override public void createConnection() { if (!moving && !joined) sdk().createConnection(); }

    @Override public NetworkType getNetworkType() { return sdk().getNetworkType(); }

    @Override public void enable() { sdk().enable(); }

    @Override public void disable() { sdk().disable(); }

    @Override public void discoverPotentialConnections() { sdk().discoverPotentialConnections(); }

    @Override public void cancelPotentialConnections() { sdk().cancelPotentialConnections(); }

    @Override public void connect(String deviceAddress) { sdk().connect(deviceAddress); }

    @Override public void connect(String deviceAddress, String passphrase) { sdk().connect(deviceAddress, passphrase); }

    @Override public void detectWifiReset() { sdk().detectWifiReset(); }

    @Override public String getConnectionOwnerName() { return sdk().getConnectionOwnerName(); }

    @Override public String getConnectionOwnerMacAddress() { return sdk().getConnectionOwnerMacAddress(); }

    @Override public String getDeviceName() { return sdk().getDeviceName(); }

    @Override public String getInfo() { return sdk().getInfo(); }

    @Override public String getFailureReason() { return sdk().getFailureReason(); }

    @Override public String getPassphrase() { return sdk().getPassphrase(); }

    // The robot's own name, password or channel changed: the SDK's connection takes it, which turns the hotspot on (see watch).
    @Override public void setNetworkSettings(String deviceName, String password, ApChannel channel) throws InvalidNetworkSettingException { sdk().setNetworkSettings(deviceName, password, channel); }

    @Override public void setCallback(NetworkConnectionCallback c) { sdk().setCallback(c); }

    @Override public NetworkConnectionCallback getCallback() { return sdk().getCallback(); }

    @Override public int getWifiChannel() { return sdk().getWifiChannel(); }
}
