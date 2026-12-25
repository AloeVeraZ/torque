import android.app.Activity;
import android.net.wifi.SupplicantState;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;

import com.qualcomm.ftccommon.FtcRobotControllerService;
import com.qualcomm.robotcore.robot.RobotState;
import com.qualcomm.robotcore.util.WebHandlerManager;
import com.qualcomm.robotcore.wifi.NetworkConnection;
import com.qualcomm.robotcore.wifi.NetworkType;

import org.firstinspires.ftc.robotcore.internal.network.NetworkConnectionHandler;
import org.firstinspires.ftc.robotcore.internal.webserver.WebHandler;

import fake.World;
import fi.iki.elonen.NanoHTTPD;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.InetAddress;
import java.net.URL;
import java.net.URLClassLoader;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// The Robot Controller app's activity: the helper finds the service in it by its type.
class RobotActivity extends Activity { protected FtcRobotControllerService controllerService = new FtcRobotControllerService(World.own); }

class Ask implements NanoHTTPD.IHTTPSession {
    final String from; final NanoHTTPD.Method method; final byte[] body; final Map<String, String> headers = new HashMap<>();
    Ask(String from, String method, String body) { this.from = from; this.method = NanoHTTPD.Method.valueOf(method); this.body = body.getBytes(StandardCharsets.UTF_8); headers.put("content-length", "" + this.body.length); headers.put("host", "127.0.0.1:8080"); }
    public String getRemoteIpAddress() { return from; }
    public Map<String, String> getHeaders() { return headers; }
    public NanoHTTPD.Method getMethod() { return method; }
    public InputStream getInputStream() { return new ByteArrayInputStream(body); }
}

/**
 * Check CLASSES FOLDER SCENARIO...: runs the scenarios at the same time (they mostly wait), each in its own class loader, so each has its
 * own helper, world and timings. One line each: name, tab, "ok" or what was wrong, tab, the page's last status.
 */
public class Check {
    static final String HOME = "Home", KEY = "made-up-pass-1", PSK = "[WPA2-PSK-CCMP][ESS]", CABLE = "127.0.0.1", OWN = "192.168.43.1", THREAD = "Torque Wi-Fi";
    static final List<String> wrong = new ArrayList<>(), secrets = new ArrayList<>();
    static final StringBuffer replies = new StringBuffer();
    static final Map<String, WebHandler> routes = new HashMap<>();
    static final List<WebHandler> registered = new ArrayList<>();
    static final NetworkConnectionHandler handler = NetworkConnectionHandler.getInstance();
    static final WebHandlerManager manager = (path, h) -> { routes.put(path, h); registered.add(h); };
    static RobotActivity activity = new RobotActivity();
    static NanoHTTPD.Response last;
    // What a scenario expects at its end instead of none (see epilogue): asks for the hotspot while client Wi-Fi was on, op modes stopped.
    static int asksWhileOn, stops;
    // Networks another app stored, which are still in Android when Torque has nothing left there.
    static String theirs = "[]";

    public static void main(String[] a) throws Exception {
        URL[] classes = {new File(a[0]).toURI().toURL()};
        URL older = new File(a[0] + "-old").toURI().toURL();
        List<Thread> all = new ArrayList<>();
        for (String name : Arrays.copyOfRange(a, 2, a.length)) {
            // A group each, so a scenario can count its own threads.
            Thread t = new Thread(new ThreadGroup(name), () -> {
                String said;
                // One scenario is an older Robot Controller app: its classes, compiled aside, come first.
                try { said = (String) new URLClassLoader(name.startsWith("unknown-app") ? new URL[]{older, classes[0]} : classes, ClassLoader.getPlatformClassLoader()).loadClass("Check").getMethod("run", String.class, File.class).invoke(null, name, new File(a[1], name)); }
                catch (Throwable e) { said = e + "\t"; }
                synchronized (System.out) { System.out.println(name + "\t" + said); }
            });
            all.add(t);
            t.start();
        }
        for (Thread t : all) t.join();
        System.exit(0);
    }

    public static String run(String name, File dir) {
        TorqueWifi.file = new File(dir, "settings/torque/wifi.properties");
        // Long, so a busy computer never runs one out; a scenario shortens the one it waits for.
        TorqueWifi.addresses = World.addresses;
        TorqueWifi.startMs = TorqueWifi.switchMs = TorqueWifi.lookMs = TorqueWifi.joinMs = TorqueWifi.addressMs = TorqueWifi.backMs = TorqueWifi.lostMs = 30000;
        TorqueWifi.againMs = 200;
        TorqueWifi.pauseMs = 25;
        try { set(TorqueWifi.class, null, "askMs", 200); } catch (NoSuchFieldException e) { /* an earlier helper */ } catch (Exception e) { throw new IllegalStateException(e); }
        hear(dir);
        stopMs(30000);
        String status = "";
        try {
            scenario(name);
            status = get();
            epilogue(dir);
        } catch (Throwable t) { wrong.add(String.valueOf(t)); }
        return (wrong.isEmpty() ? "ok" : String.join(" | ", wrong).replaceAll("[^ -~]", "?")) + "\t" + status;
    }

    // The hub's list of the devices it has heard, with the flag each has there (0x2: it answered).
    static File heard;

    static void hear(File dir, String... lines) {
        dir.mkdirs();
        heard = new File(dir, "arp");
        hear(lines);
        try { set(TorqueWifi.class, null, "arp", heard); } catch (NoSuchFieldException e) { /* an earlier helper */ } catch (Exception e) { throw new IllegalStateException(e); }
    }

    // Replaced whole, as the helper may be reading it.
    static void hear(String... lines) {
        StringBuilder b = new StringBuilder("IP address       HW type     Flags       HW address            Mask     Device\n");
        for (String l : lines) b.append(l.replace(" ", "     0x1         ")).append("         02:00:00:00:00:01     *        wlan0\n");
        try {
            File next = new File(heard + ".new");
            Files.write(next.toPath(), b.toString().getBytes(StandardCharsets.UTF_8));
            Files.move(next.toPath(), heard.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
        } catch (java.io.IOException e) { throw new IllegalStateException(e); }
    }

    // The Wi-Fi goes away and the robot is on its own hotspot, where it looks again after soon ms. Its looks are short.
    static void fallBack(int soon) {
        TorqueWifi.soonMs = soon;
        joinHome();
        TorqueWifi.lostMs = 300;
        TorqueWifi.lookMs = 200;
        range("Other", KEY, PSK);
        World.gone(HOME);
        until("back on the hotspot", () -> field("problem").equals("lost") && field("state").equals("own"));
    }

    // Nothing moves for this long.
    static void quiet(String what, int ms) { int before = World.calls().size(); sleep(ms); is(what, before, World.calls().size()); }

    // By name: an earlier helper, which these scenarios also run, has no such time.
    static void stopMs(int ms) {
        try { set(TorqueWifi.class, null, "stopMs", ms); } catch (NoSuchFieldException e) { /* none */ } catch (Exception e) { throw new IllegalStateException(e); }
    }

    // What holds at the end of every scenario, whatever happened in it.
    static void epilogue(File dir) throws Exception {
        String state = field("state");
        is("the helper's move has ended", true, state.equals("own") || state.equals("on"));
        is("driving links the helper opened on the hub's own loopback", 0, World.loopbacks);
        is("asks for the hotspot while client Wi-Fi was on", asksWhileOn, World.askedWhileOn);
        is("op modes stopped", stops, World.stops);
        is("driving links closed under a Driver Station that could still reach them", 0, World.cutOff);
        if (state.equals("own")) {
            is("at the end, the hotspot", true, World.hotspot());
            is("at the end, client Wi-Fi", WifiManager.WIFI_STATE_DISABLED, World.wifiState());
            is("Android remembers client Wi-Fi as on", false, World.remembersWifi());
            is("at the end, the driving link", OWN, World.link);
            places(World.own);
        } else {
            is("at the end, the driving link", field("address"), World.link);
            places(helper());
        }
        is("at the end, the driving link is shut", false, handler.isShutDown());
        is("one helper thread", 1, threads());
        for (String s : secrets) if (!s.isEmpty()) for (String key : new String[]{s, encoded(s)}) {
            is("a password in the robot's log", false, World.log.toString().contains(key));
            is("a password in a reply", false, replies.toString().contains(key));
            is("a password in a thread's name", false, Thread.getAllStackTraces().keySet().toString().contains(key));
            // A properties file puts a backslash before some characters.
            if (dir.exists()) for (Object f : Files.walk(dir.toPath()).filter(Files::isRegularFile).toArray())
                is("a password in " + f, false, new String(Files.readAllBytes((java.nio.file.Path) f), StandardCharsets.ISO_8859_1).replace("\\", "").contains(key));
        }
        boolean nothing = field("name").equals("null") && field("trying").equals("null");
        is("a Driver Station can connect", true, handler.driverStationConnects());
        if (nothing) is("Android's networks after a restart of the hub", theirs, World.persisted());
    }

    // ---- Tools

    static void is(String what, Object expected, Object got) { if (!String.valueOf(expected).equals(String.valueOf(got))) wrong.add(what + ": expected " + expected + ", got " + got); }

    static void until(String what, BooleanSupplier done) {
        for (long end = World.now() + 45000; World.now() < end; sleep(10)) if (done.getAsBoolean()) return;
        throw new IllegalStateException("never: " + what + " " + get());
    }

    static void sleep(int ms) { try { Thread.sleep(ms); } catch (InterruptedException e) { throw new IllegalStateException(e); } }

    // The helper starts no second worker while a thread of its name is alive anywhere in this Java, and the other scenarios run beside this
    // one: each worker gets its scenario's name added, before the next scenario attaches. System.out is one object for all of them.
    static void attach() {
        synchronized (System.out) {
            TorqueWifi.attachWebServer(activity, manager);
            for (Thread t : mine()) if (t.getName().equals(THREAD)) t.setName(THREAD + " of " + t.getThreadGroup().getName());
        }
    }

    static List<Thread> mine() {
        Thread[] all = new Thread[100];
        return Arrays.asList(all).subList(0, Thread.currentThread().getThreadGroup().enumerate(all));
    }

    static int threads() { int n = 0; for (Thread t : mine()) if (t.getName().startsWith(THREAD)) n++; return n; }

    static String send(Ask a) {
        try { last = routes.get("/torque/wifi").getResponse(a); } catch (Exception e) { throw new IllegalStateException(e); }
        String text = new String(last.data, StandardCharsets.UTF_8);
        replies.append(text).append('\n');
        return text;
    }

    static int code() { return last.status.getRequestStatus(); }
    static String get() { return send(new Ask(CABLE, "GET", "")); }
    static int post(String body) { send(new Ask(CABLE, "POST", body)); return code(); }

    // One value of the status, as its JSON text without the quotes.
    static String field(String key) {
        Matcher m = Pattern.compile("\"" + key + "\":(\\[.*?\\]|\"(?:[^\"\\\\]|\\\\.)*\"|[^,}]*)").matcher(get());
        return m.find() ? m.group(1).replaceAll("^\"|\"$", "") : "no " + key;
    }

    static String encoded(String s) { try { return URLEncoder.encode(s, "UTF-8"); } catch (java.io.UnsupportedEncodingException e) { throw new IllegalStateException(e); } }

    static void settle() { until("the move ends", () -> !field("state").equals("moving")); }

    static void ask(String body) {
        is(body.replaceAll("&.*", "") + " is taken", 200, post(body));
        // A move that is refused at once can be over before the reply is put together: the reply then has its result.
        is("the answer says it moves, unless it is over", true, new String(last.data, StandardCharsets.UTF_8).contains("\"state\":\"moving\"") || !field("state").equals("moving"));
    }

    static void join(String name, String key) { secrets.add(key); ask("do=join&name=" + encoded(name) + "&password=" + encoded(key)); settle(); }

    static void range(String name, String key, String flags) { World.add(new World.Net(name, key, flags, -50)); }

    static void joinHome() { range(HOME, KEY, PSK); attach(); join(HOME, KEY); on(HOME, "192.168.1.50"); }

    // The hub as an earlier start left it: the file, and the network in Android.
    static void before(String... pairs) {
        Properties p = new Properties();
        for (int i = 0; i < pairs.length; i += 2) p.setProperty(pairs[i], pairs[i + 1]);
        write(p);
    }

    static void write(Properties p) {
        TorqueWifi.file.getParentFile().mkdirs();
        try (java.io.OutputStream out = new java.io.FileOutputStream(TorqueWifi.file)) { p.store(out, null); } catch (java.io.IOException e) { throw new IllegalStateException(e); }
    }

    static void savedHome() { range(HOME, KEY, PSK); World.keep(HOME, KEY); secrets.add(KEY); before("name", HOME, "gaveUp", "", "unfinished", "0"); }

    static String file(String key) {
        Properties p = new Properties();
        try (InputStream in = new FileInputStream(TorqueWifi.file)) { p.load(in); } catch (java.io.IOException e) { return "no file"; }
        return String.valueOf(p.getProperty(key));
    }

    // The tries to join, in order: Android asked for the network, and a handshake that ended without it.
    static List<String> tries() { List<String> all = World.calls(); all.removeIf(c -> !c.equals("enable") && !c.equals("refused")); return all; }

    static int count(String call) { int n = 0; for (String c : World.calls()) if (c.equals(call)) n++; return n; }

    static void places(NetworkConnection c) {
        is("the service holds the right connection", true, activity.controllerService.getNetworkConnection() == c);
        is("the handler holds the right connection", true, handler.getNetworkConnection() == c);
    }

    static NetworkConnection helper() { return (NetworkConnection) routes.get("/torque/wifi"); }

    static void on(String name, String address) {
        is("state", "on", field("state"));
        is("step", "on", field("step"));
        is("problem", "", field("problem"));
        is("address", address, field("address"));
        is("name", name, field("name"));
        is("trying", "null", field("trying"));
        is("hotspot", "false", field("hotspot"));
        places(helper());
        is("the helper is connected", true, helper().isConnected());
        is("its network type", NetworkType.RCWIRELESSAP, helper().getNetworkType());
        is("the driving link", address, World.link);
        is("the file's name", name, file("name"));
        is("the file's trying", "null", file("trying"));
        is("the file's unfinished", "0", file("unfinished"));
        is("Android keeps the network through a restart of the hub", World.stored(), World.persisted());
        is("no half file", false, new File(TorqueWifi.file + ".tmp").exists());
    }

    // On its own hotspot, with the SDK's own connection back and the driving link open there.
    static void own(String problem) {
        is("state", "own", field("state"));
        is("problem", problem, field("problem"));
        is("address", "null", field("address"));
        is("hotspot", "true", field("hotspot"));
        places(World.own);
        is("the helper answers as the SDK's own connection", true, helper().isConnected());
        is("the driving link", OWN, World.link);
    }

    // As the robot came: nothing in Android, no file.
    static void clean(String problem) {
        own(problem);
        is("Android's networks", "[]", World.stored());
        is("Android's networks after a restart of the hub", "[]", World.persisted());
        is("no file", false, TorqueWifi.file.exists());
        is("name", "null", field("name"));
        is("trying", "null", field("trying"));
    }

    // said: what Android was told. Every start says "wifi off" first, which leaves a hotspot that is on alone.
    static void still(String problem, String said) { sleep(1300); own(problem); is("nothing moved", said, World.calls()); is("the hotspot never went off", 0, World.drops); }

    static void fails(String key, String flags, String typed, String problem) { range(HOME, key, flags); attach(); join(HOME, typed); clean(problem); }

    // A network the robot cannot use is the answer only when the look's time is up (see look), so that time is short.
    static void unusable(String flags, String problem) { TorqueWifi.lookMs = 200; fails(KEY, flags, KEY, problem); }

    // A password that cannot be one is refused before anything moves.
    static void unmoved(String typed, String problem) { fails(KEY, PSK, typed, problem); is("nothing moved", "[wifi off]", World.calls()); }

    static String bytes() throws Exception { return Arrays.toString(Files.readAllBytes(TorqueWifi.file.toPath())); }

    // In an app the helper does not know: the radio, the link, the saved Wi-Fi and the file stay as they were.
    static void untouched(String was) throws Exception {
        still("app", "[wifi off]");
        is("name", HOME, field("name"));
        is("the file, byte for byte", was, bytes());
    }

    // ---- The scenarios. The names are in tests/torque-wifi.test.cjs.

    static void scenario(String name) throws Exception {
        switch (name) {
            case "first-join":
                joinHome();
                // Closed while the hotspot is still on, it would cut off a Driver Station that is sending.
                is("the driving link closed once the hotspot was off", "[wifi off, stop hotspot, wifi on, shutdown]", World.calls().subList(0, 4));
                is("Android's networks", "[\"Home\"]", World.stored());
                break;
            case "wrong-password":
                fails(KEY, PSK, "made-up-wrong", "password");
                is("asked once more after the first refusal", "[enable, refused, enable, refused]", tries());
                break;
            case "weak-signal":
                World.weakHandshakes = 1;
                joinHome();
                is("asked once more after the lost handshake", "[enable, refused, enable]", tries());
                break;
            case "not-in-range":
                TorqueWifi.lookMs = 200;
                World.add(new World.Net("Far", KEY, PSK, -80));
                World.add(new World.Net("Near", KEY, PSK, -40));
                attach();
                join(HOME, KEY);
                clean("not-found");
                is("seen, strongest first", "[\"Near\",\"Far\"]", field("seen"));
                is("its password was never handed to Android", 0, count("add"));
                // The names that look saw are not held against the next one, which sees none.
                World.locationOff = true;
                TorqueWifi.lookMs = 100;
                joinHome();
                break;
            case "location-off":
                TorqueWifi.lookMs = 100;
                TorqueWifi.joinMs = 300;
                World.locationOff = true;
                attach();
                join(HOME, KEY);
                clean("not-found");
                is("seen", "[]", field("seen"));
                // The same with the network there: joined without a list.
                TorqueWifi.joinMs = 30000;
                joinHome();
                break;
            case "open":
                TorqueWifi.lookMs = 200;
                range("Cafe", null, "[ESS]");
                attach();
                join("Cafe", KEY);
                clean("open");
                is("Android was never asked to join it", 0, count("enable"));
                break;
            case "needs-password": unmoved("", "needs-password"); break;
            case "bad-password": unmoved("abc12", "bad-password"); break;
            case "sign-in": unusable("[WPA2-EAP-CCMP][ESS]", "sign-in"); break;
            case "wpa3": unusable("[RSN-SAE-CCMP][ESS]", "security"); break;
            case "wep": unusable("[WEP][ESS]", "security"); break;
            case "no-address":
                TorqueWifi.addressMs = 200;
                World.noAddress = true;
                fails(KEY, PSK, KEY, "no-address");
                break;
            case "hotspot-mid-join":
                World.hotspotWhen = SupplicantState.ASSOCIATING;
                range(HOME, KEY, PSK);
                attach();
                join(HOME, KEY);
                own("hotspot");
                // Client Wi-Fi is off by then, so Android can't give the network up: the page says it may still hold it.
                is("trying", HOME, field("trying"));
                is("the file's trying", HOME, file("trying"));
                is("the file's name", "null", file("name"));
                break;
            case "store":
                World.noStore = true;
                fails(KEY, PSK, KEY, "store");
                break;
            case "lost": {
                joinHome();
                TorqueWifi.lostMs = 1500;
                World.gone(HOME);
                until("back on the hotspot", () -> field("problem").equals("lost") && field("state").equals("own"));
                own("lost");
                is("the file's name", HOME, file("name"));
                is("the file's gaveUp", "", file("gaveUp"));
                is("Android's networks", "[\"Home\"]", World.stored());
                int before = World.calls().size();
                sleep(1300);
                is("it stays there until the next start", before, World.calls().size());
                break;
            }
            case "same-address":
                hear("192.168.1.1 0x2", "192.168.1.60 0x2", "192.168.1.5 0x2");
                joinHome();
                is("the file's address", "192.168.1.50", file("address"));
                World.lastOctet = 60;
                ask("do=again");
                settle();
                on(HOME, "192.168.1.50");
                is("the file's address after", "192.168.1.50", file("address"));
                is("the address was fixed once", 1, count("fixed 192.168.1.50"));
                break;
            case "same-address-restart": {
                hear("192.168.1.1 0x2");
                joinHome();
                World.lastOctet = 60;
                for (int i = 0; i < 2; i++) { boot(); until("it joins", () -> field("state").equals("on")); on(HOME, "192.168.1.50"); }
                is("the router was asked again after a fixed address", 1, count("from the router"));
                World.lastOctet = 50;
                boot();
                until("it joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                is("nothing to fix when the router gives the same", 2, count("fixed 192.168.1.50"));
                break;
            }
            case "same-address-taken":
                hear("192.168.1.1 0x2", "192.168.1.50 0x2");
                joinHome();
                World.lastOctet = 60;
                ask("do=again");
                settle();
                on(HOME, "192.168.1.60");
                is("nothing was fixed", 0, count("fixed 192.168.1.50"));
                is("the file's address", "192.168.1.60", file("address"));
                break;
            case "same-address-unheard":
                joinHome();
                World.lastOctet = 60;
                ask("do=again");
                settle();
                on(HOME, "192.168.1.60");
                is("nothing was fixed", 0, count("fixed 192.168.1.50"));
                is("the old address is tried again at a later join", "192.168.1.50", file("address"));
                break;
            case "same-address-other-router":
                hear("192.168.1.1 0x2");
                joinHome();
                World.lastOctet = 60;
                ask("do=again");
                settle();
                on(HOME, "192.168.1.50");
                for (String at : new String[]{"192.168.1.50", "192.168.1.60"}) {
                    World.gone(HOME);
                    until("it is lost", () -> get().lastIndexOf("Wi-Fi lost") > get().lastIndexOf("Wi-Fi back"));
                    if (at.endsWith("60")) hear();
                    range(HOME, KEY, PSK);
                    until("it is back at " + at, () -> get().lastIndexOf("Wi-Fi back") > get().lastIndexOf("Wi-Fi lost") && field("address").equals(at));
                    on(HOME, at);
                }
                is("the other router was asked once", 1, count("from the router"));
                break;
            case "same-address-other-router-ds":
                hear("192.168.1.1 0x2");
                joinHome();
                World.lastOctet = 60;
                ask("do=again");
                settle();
                World.gone(HOME);
                until("it is lost", () -> get().contains("Wi-Fi lost"));
                hear();
                // Connected over the cable: its address is there whatever the Wi-Fi does.
                World.cable = World.peer = true;
                range(HOME, KEY, PSK);
                until("Android is on it again", () -> World.addresses.contains(address("192.168.1.50")));
                sleep(2500);
                is("nothing moves under a Driver Station", 0, count("from the router"));
                is("it is still connected", "true", field("peer"));
                World.cable = World.peer = false;
                until("then the other router is asked", () -> "192.168.1.60".equals(field("address")));
                on(HOME, "192.168.1.60");
                break;
            case "same-address-joined-early":
                hear("192.168.1.1 0x2");
                joinHome();
                World.lastOctet = 60;
                ask("do=again");
                settle();
                on(HOME, "192.168.1.50");
                hear("192.168.1.1 0x2", "192.168.1.50 0x2");
                World.eager = true;
                boot();
                until("it joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.60");
                break;
            case "same-address-other-network":
                hear("192.168.1.1 0x2");
                savedHome();
                before("name", HOME, "address", "10.0.0.7");
                attach();
                until("it joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                is("the file's address", "192.168.1.50", file("address"));
                break;
            case "same-address-fails":
                TorqueWifi.addressMs = 400;
                hear("192.168.1.1 0x2");
                World.fixedNever = true;
                joinHome();
                World.lastOctet = 60;
                ask("do=again");
                settle();
                on(HOME, "192.168.1.60");
                is("the address was tried once", 1, count("fixed 192.168.1.50"));
                ask("do=again");
                settle();
                on(HOME, "192.168.1.60");
                is("and not again", 1, count("fixed 192.168.1.50"));
                break;
            case "same-address-rubbish":
                savedHome();
                before("name", HOME, "address", "example.com");
                attach();
                until("it joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                break;
            case "look-again":
                fallBack(1500);
                until("it looks and does not find it", () -> field("problem").equals("not-found"));
                own("not-found");
                is("a look is no unfinished start", "0", file("unfinished"));
                is("the file's gaveUp", "", file("gaveUp"));
                range(HOME, KEY, PSK);
                until("it looks again and joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                break;
            case "look-again-slower":
                TorqueWifi.laterMs = 100000;
                fallBack(1000);
                until("the first look", () -> field("problem").equals("not-found"));
                quiet("the second look comes after twice as long", 1500);
                until("the second look", () -> World.calls().lastIndexOf("stop hotspot") > World.calls().indexOf("stop hotspot") && count("stop hotspot") == 3);
                settle();
                own("not-found");
                break;
            case "look-again-someone-there":
                fallBack(1200);
                TorqueWifi.goneMs = 300;
                hear("192.168.43.20 0x2", "192.168.43.21 0x0");
                range(HOME, KEY, PSK);
                quiet("nothing moves while a laptop is on the hotspot", 3500);
                own("lost");
                hear("192.168.43.20 0x0", "192.168.1.9 0x2");
                until("it joins once the laptop has left", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                break;
            case "look-again-unreadable":
                fallBack(500);
                heard.delete();
                range(HOME, KEY, PSK);
                quiet("nothing moves when nobody can say who is on the hotspot", 2500);
                own("lost");
                break;
            case "look-again-driver-station": {
                TorqueWifi.laterMs = 2500;
                fallBack(1500);
                range(HOME, KEY, PSK);
                is("a Driver Station connects", true, handler.driverStationConnects());
                quiet("nothing moves under a Driver Station", 3500);
                handler.driverStationLeaves();
                quiet("nor soon after it left", 1500);
                until("it joins later", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                break;
            }
            case "look-again-ds-late": {
                fallBack(500);
                range(HOME, KEY, PSK);
                // A Driver Station that connects after the look's own last look at it.
                World.restartOnceLooked = true;
                until("the move has begun", () -> field("state").equals("moving"));
                is("a Driver Station connects", true, handler.driverStationConnects());
                World.robot = RobotState.RUNNING;
                settle();
                own("in-use");
                is("it is still connected", "true", field("peer"));
                handler.driverStationLeaves();
                break;
            }
            case "look-again-by-hand": {
                TorqueWifi.soonMs = 300;
                joinHome();
                World.turnOnHotspot();
                until("the helper steps aside", () -> field("problem").equals("hotspot"));
                quiet("a hotspot a person turned on stays", 2500);
                own("hotspot");
                break;
            }
            case "look-again-gave-up": {
                TorqueWifi.soonMs = 300;
                savedHome();
                before("name", HOME, "gaveUp", "password", "unfinished", "0");
                attach();
                until("the start's own wifi off", () -> count("wifi off") == 1);
                quiet("a robot that gave up does not look", 2500);
                own("password");
                break;
            }
            case "look-again-switched-off": {
                fallBack(500);
                range(HOME, KEY, PSK);
                World.after = c -> { if (c.equals("enable")) World.switchOff(); };
                cut();
                is("a robot switched off during a look has no unfinished start", "0", file("unfinished"));
                World.after = null;
                boot();
                until("the next start joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                break;
            }
            case "lost-briefly": {
                joinHome();
                World.gone(HOME);
                until("the loss is noticed", () -> get().contains("Wi-Fi lost"));
                is("it stays", "on", field("state"));
                int looks = World.reconnects;
                World.add(new World.Net(HOME, KEY, PSK, -50));
                until("the Wi-Fi is back", () -> get().contains("Wi-Fi back"));
                on(HOME, "192.168.1.50");
                is("Android was asked to look for it", true, World.reconnects > looks);
                is("the driving link was opened once", 1, count("link 192.168.1.50"));
                is("the driving link was closed once", 1, count("shutdown"));
                is("the hotspot was not asked for", 0, count("hotspot"));
                break;
            }
            case "new-address":
                joinHome();
                World.lastOctet = 177;
                until("the link opens at the new address", () -> "192.168.1.177".equals(World.link));
                on(HOME, "192.168.1.177");
                break;
            case "hotspot-by-something-else":
                joinHome();
                World.turnOnHotspot();
                until("the helper steps aside", () -> field("problem").equals("hotspot"));
                own("hotspot");
                is("the file's name", HOME, file("name"));
                is("the helper asked for no hotspot", 0, count("hotspot"));
                break;
            case "start": {
                savedHome();
                World.robot = RobotState.INIT;
                attach();
                sleep(700);
                own("");
                is("it waits for the robot", "start", field("step"));
                is("nothing moved", "[wifi off]", World.calls());
                // Nothing else is waited for: the saved Wi-Fi is the first thing the running robot tries.
                World.robot = RobotState.RUNNING;
                until("it joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                break;
            }
            case "start-driver-station":
                savedHome();
                World.robot = RobotState.INIT;
                attach();
                sleep(200);
                is("a Driver Station connects", true, handler.driverStationConnects());
                World.robot = RobotState.RUNNING;
                until("it stays", () -> field("problem").equals("in-use"));
                still("in-use", "[wifi off]");
                is("the file's name", HOME, file("name"));
                is("it is still connected", "true", field("peer"));
                handler.driverStationLeaves();
                break;
            case "start-op-mode":
                savedHome();
                World.opMode = "Drive";
                attach();
                until("it stays", () -> field("problem").equals("in-use"));
                still("in-use", "[wifi off]");
                break;
            case "start-unfinished":
                savedHome();
                before("name", HOME, "gaveUp", "", "unfinished", "2");
                attach();
                until("it gives up", () -> field("gaveUp").equals("unfinished"));
                still("unfinished", "[wifi off]");
                is("the file's gaveUp", "unfinished", file("gaveUp"));
                break;
            case "start-leftover":
                World.keep(HOME, KEY);
                before("trying", HOME);
                attach();
                until("it says so", () -> field("problem").equals("leftover"));
                still("leftover", "[wifi off]");
                is("trying", HOME, field("trying"));
                break;
            case "start-forgotten":
                range(HOME, KEY, PSK);
                before("name", HOME);
                attach();
                until("it gives up", () -> field("problem").equals("forgotten") && field("state").equals("own"));
                own("forgotten");
                is("the file's name", HOME, file("name"));
                is("the file's gaveUp", "forgotten", file("gaveUp"));
                break;
            case "stuck":
                TorqueWifi.lookMs = 100;
                range("Other", KEY, PSK);
                attach();
                stuck(() -> join(HOME, KEY));
                break;
            case "stuck-saved":
                savedHome();
                World.gone(HOME);
                range("Other", KEY, PSK);
                before("name", HOME, "gaveUp", "unfinished", "unfinished", "2");
                TorqueWifi.lookMs = 100;
                attach();
                stuck(() -> { ask("do=again"); settle(); });
                is("the next start leaves it alone", "stuck", file("gaveUp"));
                is("the file's name", HOME, file("name"));
                break;
            case "again":
                savedHome();
                is("a Driver Station connects", true, handler.driverStationConnects());
                attach();
                until("it stays", () -> field("problem").equals("in-use"));
                ask("do=again");
                settle();
                on(HOME, "192.168.1.50");
                break;
            case "forget-on-wifi": joinHome(); ask("do=forget"); settle(); clean(""); break;
            case "forget-on-hotspot":
                savedHome();
                before("name", HOME, "gaveUp", "unfinished", "unfinished", "2");
                attach();
                ask("do=forget");
                settle();
                clean("");
                is("Wi-Fi came on once, to remove the network", 1, count("wifi on"));
                is("why the robot stayed is forgotten too", "", field("gaveUp"));
                break;
            case "forget-nothing":
                attach();
                ask("do=forget");
                settle();
                clean("");
                is("Wi-Fi never came on", 0, count("wifi on"));
                is("the hotspot never went off", 0, World.drops);
                break;
            case "change":
                joinHome();
                range("Shop", "made-up-pass-2", PSK);
                join("Shop", "made-up-pass-2");
                on("Shop", "192.168.1.50");
                is("Android's networks", "[\"Shop\"]", World.stored());
                break;
            case "change-fails":
                joinHome();
                range("Shop", "made-up-pass-2", PSK);
                join("Shop", "made-up-wrong");
                clean("password");
                break;
            case "restart-mid-move": restart(); break;
            case "page": page(); break;
            case "second-activity": {
                attach();
                RobotActivity first = activity;
                activity = new RobotActivity();
                attach();
                is("registered twice", 2, registered.size());
                is("the same helper", true, registered.get(0) == registered.get(1));
                is("one helper thread", 1, threads());
                joinHome();
                is("the first service keeps the SDK's", true, first.controllerService.getNetworkConnection() == World.own);
                break;
            }
            case "second-service-on-wifi":
                joinHome();
                // FtcRobotControllerService.onBind: a new service takes the SDK's own connection and asks for the hotspot.
                activity = new RobotActivity();
                World.own.createConnection();
                asksWhileOn = 1;
                attach();
                until("the helper steps aside", () -> field("problem").equals("hotspot"));
                own("hotspot");
                break;
            case "save-fails":
                // Once the move has begun a folder stands where the second file goes, so nothing more can be written.
                World.after = call -> { if (call.equals("wifi on")) new File(TorqueWifi.file + ".tmp/in-the-way").mkdirs(); };
                fails(KEY, PSK, KEY, "save");
                is("Android was handed nothing", 0, count("add"));
                break;
            case "save-fails-stays":
                // With a saved Wi-Fi there is something to write down before anything moves. A first join has nothing yet (save-fails).
                savedHome();
                new File(TorqueWifi.file + ".tmp/in-the-way").mkdirs();
                attach();
                until("it says so", () -> field("problem").equals("save"));
                still("save", "[wifi off]");
                is("step", "own", field("step"));
                is("the file's unfinished", "0", file("unfinished"));
                break;
            case "rubbish-file":
                TorqueWifi.file.getParentFile().mkdirs();
                Files.write(TorqueWifi.file.toPath(), "name=Home\nunfinished=lots\ntrying=\\u00zz\n\u0000\u0001".getBytes(StandardCharsets.UTF_8));
                attach();
                still("", "[wifi off]");
                is("name", "null", field("name"));
                is("trying", "null", field("trying"));
                joinHome();
                break;
            case "peer-cleared":
                range(HOME, KEY, PSK);
                attach();
                is("a Driver Station connects", true, handler.driverStationConnects());
                join(HOME, KEY);
                on(HOME, "192.168.1.50");
                is("the link closed once the hotspot was off", 1, count("shutdown"));
                is("the SDK was told its Driver Station is gone", "false", field("peer"));
                is("a Driver Station connects on the Wi-Fi", true, handler.driverStationConnects());
                handler.driverStationLeaves();
                break;
            case "op-mode-between":
                savedHome();
                before("name", HOME, "gaveUp", "unfinished");
                range("Shop", "made-up-pass-2", PSK);
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                secrets.add("made-up-pass-2");
                for (String body : new String[]{"do=join&name=Shop&password=made-up-pass-2", "do=forget"}) {
                    // A robot restart is under way, so the move waits; the op mode is running by the time it looks.
                    World.robot = RobotState.INIT;
                    ask(body);
                    World.opMode = "Drive";
                    World.robot = RobotState.RUNNING;
                    settle();
                    still("in-use", "[wifi off]");
                    is("the file's name", HOME, file("name"));
                    is("the file's gaveUp", "unfinished", file("gaveUp"));
                    is("Android's networks", "[\"Home\"]", World.stored());
                    World.opMode = "$Stop$Robot$";
                }
                break;
            case "no-open-twin":
                // The open one is there first and is stronger: the look must not end on it.
                World.add(new World.Net(HOME, null, "[ESS]", -20));
                attach();
                secrets.add(KEY);
                ask("do=join&name=Home&password=" + KEY);
                sleep(400);
                is("still looking", "moving", field("state"));
                is("Android was not asked to join", 0, count("enable"));
                range(HOME, KEY, PSK);
                settle();
                on(HOME, "192.168.1.50");
                is("Android's networks", "[\"Home\"]", World.stored());
                is("stored as one with a password", true, World.manager.getConfiguredNetworks().get(0).allowedKeyManagement.get(WifiConfiguration.KeyMgmt.WPA_PSK));
                break;
            case "open-only":
                TorqueWifi.lookMs = 200;
                range(HOME, null, "[ESS]");
                attach();
                join(HOME, KEY);
                clean("open");
                is("Android was handed nothing", 0, count("add"));
                break;
            case "non-ascii-password":
                refusedPasswords("made-up-p\u00e4ss", "made-up\tpass", "abc1234");
                break;
            case "long-password": {
                String plain = "~ " + "made-up-pass".repeat(5) + "x", hex = "0123456789abcdefABCDEF".repeat(3).substring(0, 64);
                refusedPasswords("x".repeat(65), "g".repeat(64));
                is("63 characters", 63, plain.length());
                range("Shop", plain, PSK);
                join("Shop", plain);
                on("Shop", "192.168.1.50");
                // The world takes 64 hex digits only as the key itself, without quotes.
                range("Lab", hex, PSK);
                join("Lab", hex);
                on("Lab", "192.168.1.50");
                break;
            }
            case "taken":
                // Another app's network of the name, with the very password typed: it is still never joined.
                range(HOME, KEY, PSK);
                World.keepOther(HOME, KEY);
                theirs = "[\"Home\"]";
                attach();
                join(HOME, KEY);
                own("taken");
                is("Android was never asked to join it", "[]", tries());
                is("Android was handed nothing", 0, count("add"));
                is("the network is still there", "[\"Home\"]", World.stored());
                is("name", "null", field("name"));
                is("trying", "null", field("trying"));
                is("kept", "null", field("kept"));
                is("no file", false, TorqueWifi.file.exists());
                break;
            case "kept-old-name":
                range("Shop", "made-up-pass-2", PSK);
                World.keepOther(HOME, KEY);
                before("name", HOME, "gaveUp", "unfinished");
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                join("Shop", "made-up-pass-2");
                on("Shop", "192.168.1.50");
                is("kept", HOME, field("kept"));
                is("Android's networks", "[\"Home\", \"Shop\"]", World.stored());
                // Told once.
                ask("do=again");
                settle();
                on("Shop", "192.168.1.50");
                is("kept at the next move", "null", field("kept"));
                break;
            case "save-before-move":
                savedHome();
                before("name", HOME, "gaveUp", "unfinished");
                new File(TorqueWifi.file + ".tmp/in-the-way").mkdirs();
                range("Shop", "made-up-pass-2", PSK);
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                join("Shop", "made-up-pass-2");
                still("save", "[wifi off]");
                is("name", HOME, field("name"));
                is("trying", "null", field("trying"));
                is("gaveUp", "unfinished", field("gaveUp"));
                is("the file's name", HOME, file("name"));
                is("the file's gaveUp", "unfinished", file("gaveUp"));
                break;
            case "store-not-persisted":
                World.noSaveOnWifi = true;
                fails(KEY, PSK, KEY, "store");
                is("it had joined", 1, count("enable"));
                break;
            case "refusals-at-starts": {
                // The router's password was changed: the hub still has the old one.
                range(HOME, "made-up-new", PSK);
                World.keep(HOME, KEY);
                secrets.add(KEY);
                before("name", HOME);
                attach();
                until("the first start is refused", () -> field("problem").equals("password"));
                own("password");
                is("gaveUp after one", "", field("gaveUp"));
                is("the file's name", HOME, file("name"));
                boot();
                until("the second start is refused", () -> field("problem").equals("password") && handlerUp());
                own("password");
                is("gaveUp after two", "password", file("gaveUp"));
                int on = count("wifi on");
                boot();
                until("the third start stays", () -> field("problem").equals("password") && handlerUp());
                sleep(1300);
                own("password");
                is("the third start moves nothing", on, count("wifi on"));
                World.gone(HOME);
                range(HOME, KEY, PSK);
                ask("do=again");
                settle();
                on(HOME, "192.168.1.50");
                is("gaveUp after do=again", "", field("gaveUp"));
                break;
            }
            case "absent-at-starts":
                TorqueWifi.lookMs = 200;
                range("Other", KEY, PSK);
                World.keep(HOME, KEY);
                secrets.add(KEY);
                before("name", HOME);
                for (int i = 0; i < 3; i++) {
                    if (i == 0) attach(); else boot();
                    until("not there", () -> field("problem").equals("not-found") && handlerUp());
                    own("not-found");
                    is("gaveUp", "", field("gaveUp"));
                    is("the file's unfinished", "0", file("unfinished"));
                }
                range(HOME, KEY, PSK);
                boot();
                until("it joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                break;
            case "gaveup-cleared":
                World.keep(HOME, KEY);
                before("name", HOME, "gaveUp", "password");
                range("Shop", "made-up-pass-2", PSK);
                attach();
                until("the start is over", () -> field("problem").equals("password"));
                secrets.add("made-up-wrong");
                World.holdWifi = true;
                ask("do=join&name=Shop&password=made-up-wrong");
                until("the move has begun", () -> count("wifi on") == 1);
                is("the file's gaveUp during the move", "", file("gaveUp"));
                World.holdWifi = false;
                settle();
                clean("password");
                is("gaveUp", "", field("gaveUp"));
                break;
            case "previous-network-shown":
                joinHome();
                // Longer than the helper waits after disconnect(), so it is still shown once the new network is enabled. An address
                // step entered on that would be given up on long before the new network is joined.
                World.shown = 300;
                TorqueWifi.addressMs = 1500;
                range("Shop", "made-up-pass-2", PSK);
                join("Shop", "made-up-pass-2");
                on("Shop", "192.168.1.50");
                is("Android's networks", "[\"Shop\"]", World.stored());
                break;
            case "same-name-wrong-password":
                // The new network gets the old one's number, and Android goes on showing the old connection for a moment.
                joinHome();
                TorqueWifi.addressMs = 1000;
                join(HOME, "made-up-wrong");
                clean("password");
                break;
            case "key-renewal":
                joinHome();
                World.renewKey();
                until("the renewal is seen", () -> get().contains("Wi-Fi lost"));
                until("it is over", () -> get().contains("Wi-Fi back"));
                World.renewKey();
                sleep(2500);
                on(HOME, "192.168.1.50");
                is("the driving link was opened once", 1, count("link 192.168.1.50"));
                is("the driving link was closed once", 1, count("shutdown"));
                break;
            case "watch-under-op-mode": {
                joinHome();
                TorqueWifi.lostMs = 100;
                is("a Driver Station connects", true, handler.driverStationConnects());
                World.opMode = "Drive";
                int calls = World.calls().size();
                World.gone(HOME);
                // The SDK drops a Driver Station whose Wi-Fi is gone after two seconds, and stops the op mode. The helper is woken all
                // the while, so it looks many times in those two seconds however busy the computer is.
                Object lock = get(helper(), "lock");
                until("the SDK stops the op mode", () -> { synchronized (lock) { lock.notifyAll(); } handler.isPeerConnected(); return World.stops == 1; });
                is("nothing moved while the op mode ran", calls, World.callsAtStop);
                stops = 1;
                until("then it goes home", () -> field("problem").equals("lost") && field("state").equals("own"));
                own("lost");
                break;
            }
            case "watch-op-mode-alone":
                joinHome();
                TorqueWifi.lostMs = 300;
                World.opMode = "Drive";
                World.gone(HOME);
                until("it goes home", () -> field("problem").equals("lost") && field("state").equals("own"));
                own("lost");
                is("the op mode is left running", "Drive", World.opMode);
                break;
            case "no-hotspot-guard": {
                fails(KEY, PSK, "made-up-wrong", "password");
                TorqueWifi.backMs = 300;
                World.hotspotNever = true;
                int asked = count("hotspot"), off = count("wifi off");
                // Client Wi-Fi comes on and the hotspot goes: nothing but the guard brings it back.
                World.stopAp();
                World.manager.setWifiEnabled(true);
                long gone = World.now();
                until("it is taken home", () -> count("hotspot") > asked);
                // A tick can land just before the clock is read, so a little under ten seconds is allowed.
                is("not before ten ticks", true, World.now() - gone >= 8500);
                until("and again later", () -> count("wifi off") >= off + 2);
                is("state", "stuck", field("problem"));
                World.hotspotNever = false;
                // With its address, which a Driver Station needs and which comes a moment after the hotspot.
                until("the hotspot is back", () -> field("problem").equals("") && field("state").equals("own") && World.addresses.contains(address(OWN)));
                own("");
                break;
            }
            case "hotspot-stops-nothing-saved":
                attach();
                sleep(300);
                World.stopHotspot();
                until("it is brought back", () -> World.addresses.contains(address(OWN)) && field("state").equals("own"));
                own("");
                break;
            case "hotspot-restart-brief": {
                fails(KEY, PSK, "made-up-wrong", "password");
                List<String> calls = World.calls();
                // Twice six seconds: the count of seconds without a hotspot starts over each time it is back.
                for (int i = 0; i < 2; i++) {
                    World.stopHotspot();
                    sleep(6000);
                    World.turnOnHotspot();
                    sleep(2500);
                }
                is("nothing was done", calls, World.calls());
                own("password");
                break;
            }
            case "wifi-on-at-start": {
                savedHome();
                World.leftOn();
                boot();
                until("it joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                List<String> calls = World.calls();
                is("client Wi-Fi goes off before any ask for the hotspot (the system may need none)", true, !calls.contains("hotspot") || calls.indexOf("wifi off") < calls.indexOf("hotspot"));
                break;
            }
            case "address-late": {
                // Longer than the five seconds the way home waits, so watch() opens the link.
                World.ownAfter = 6500;
                tried(KEY, PSK, "made-up-wrong");
                is("state", "own", field("state"));
                is("the helper opened nothing on the loopback", 0, World.loopbacks);
                is("the link is where the SDK itself put it", "127.0.0.1", World.link);
                is("and waits", true, get().contains("the driving link waits for an address"));
                until("it opens once the address is there", () -> OWN.equals(World.link));
                clean("password");
                break;
            }
            case "sdk-opened-link": {
                fails(KEY, PSK, "made-up-wrong", "password");
                List<String> calls = World.calls();
                is("the SDK's own link is closed and opened again", "[link 127.0.0.1, shutdown on the hotspot, link 192.168.43.1]", calls.subList(calls.size() - 3, calls.size()));
                break;
            }
            case "address-on-interface": {
                World.interfaceAfter = 600000;
                TorqueWifi.addressMs = 500;
                fails(KEY, PSK, KEY, "no-address");
                World.interfaceAfter = 1500;
                TorqueWifi.addressMs = 30000;
                long from = World.now();
                joinHome();
                is("on only once the interface has it", true, World.now() - from >= 1500);
                break;
            }
            case "second-load": {
                attach();
                Object first = routes.get("/torque/wifi");
                activity = new RobotActivity();
                loadAgain();
                is("the older helper answers the page", true, routes.get("/torque/wifi") == first);
                is("registered twice", 2, registered.size());
                is("one helper thread", 1, threads());
                // The new activity's service is the one the older helper stands in. No attach() here: it would hand the activity over itself.
                range(HOME, KEY, PSK);
                join(HOME, KEY);
                on(HOME, "192.168.1.50");
                break;
            }
            case "stand-in-transparent": {
                fails(KEY, PSK, "made-up-wrong", "password");
                is("standing in", true, call(helper(), "standIn"));
                places(helper());
                is("connected, as the hotspot is", true, helper().isConnected());
                is("the SDK's own status", World.own.getConnectStatus(), helper().getConnectStatus());
                int asked = count("hotspot");
                helper().createConnection();
                helper().onWaitForConnection();
                is("both ask the SDK's own", asked + 2, count("hotspot"));
                World.stopHotspot();
                is("not connected, as the hotspot is not", false, helper().isConnected());
                is("the SDK's own status without it", World.own.getConnectStatus(), helper().getConnectStatus());
                helper().createConnection();
                until("the hotspot is back", () -> World.addresses.contains(address(OWN)));
                // What the app sets while the helper stands in reaches the SDK's own connection.
                NetworkConnection.NetworkConnectionCallback heard = event -> null;
                helper().setCallback(heard);
                is("the callback", true, World.own.getCallback() == heard);
                is("the hotspot's password, as the app shows it", "made-up-hotspot", helper().getPassphrase());
                int before = count("hotspot");
                helper().setNetworkSettings("name", "made-up-pass-3", org.firstinspires.ftc.robotcore.internal.network.ApChannel.UNKNOWN);
                is("new settings reach it", before + 1, count("hotspot"));
                until("the hotspot is there", () -> World.addresses.contains(address(OWN)));
                call(helper(), "stepAside");
                places(World.own);
                break;
            }
            case "unknown-app":
                fails(KEY, PSK, KEY, "app");
                still("app", "[wifi off]");
                break;
            case "unknown-app-saved": {
                savedHome();
                before("name", HOME, "gaveUp", "unfinished");
                String was = bytes();
                range("Shop", "made-up-pass-2", PSK);
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                join("Shop", "made-up-pass-2");
                untouched(was);
                ask("do=again");
                settle();
                untouched(was);
                // Forget changes what is written down, and still moves nothing.
                ask("do=forget");
                settle();
                is("Wi-Fi never came on", 0, count("wifi on"));
                is("the hotspot never went off", 0, World.drops);
                is("the driving link was never closed", 0, count("shutdown on the hotspot") + count("shutdown"));
                break;
            }
            case "unknown-app-start": {
                savedHome();
                String was = bytes();
                attach();
                until("it says so", () -> field("problem").equals("app"));
                untouched(was);
                is("step", "own", field("step"));
                break;
            }
            case "phone":
                World.controlHub = false;
                attach();
                sleep(1500);
                is("no page is registered", 0, registered.size());
                is("no thread starts", 0, threads());
                is("Android's Wi-Fi is not touched", "[]", World.calls());
                // The same code on a Control Hub starts.
                World.controlHub = true;
                attach();
                break;
            case "start-nothing-saved-wifi-mode":
                // Android begins this start in Wi-Fi mode, and nothing was ever written down.
                World.leftOn();
                boot();
                until("on the hotspot", () -> handlerUp() && World.hotspot());
                sleep(1300);
                own("");
                is("client Wi-Fi goes off before any ask for the hotspot (the system may need none)", true, World.calls().contains("wifi off") && (!World.calls().contains("hotspot") || World.calls().indexOf("wifi off") < World.calls().indexOf("hotspot")));
                // By the start itself, not by watch() taking the robot home after ten seconds without a hotspot.
                is("watch() was not needed", false, World.log.toString().contains("no hotspot"));
                break;
            case "slow-hotspot":
                // The SDK's one ask takes longer than the ten seconds watch() gives a hotspot that is gone.
                World.noHotspotYet();
                World.hotspotAfter = 14000;
                World.own.createConnection();
                attach();
                until("the hotspot is up", World::hotspot);
                sleep(1300);
                is("asked for by the SDK alone", 1, count("hotspot"));
                own("");
                break;
            case "hotspot-stays-on":
                // A hotspot that does not go off when asked: whoever is on it keeps their driving link.
                World.stuckOn = true;
                TorqueWifi.switchMs = 200;
                range(HOME, KEY, PSK);
                attach();
                is("a Driver Station connects", true, handler.driverStationConnects());
                join(HOME, KEY);
                clean("switch");
                is("the driving link was never closed", 0, count("shutdown on the hotspot") + count("shutdown"));
                is("it is still connected", "true", field("peer"));
                handler.driverStationLeaves();
                break;
            case "hotspot-stays-on-forget":
                savedHome();
                before("name", HOME, "gaveUp", "unfinished");
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                World.stuckOn = true;
                TorqueWifi.switchMs = 200;
                is("a Driver Station connects", true, handler.driverStationConnects());
                ask("do=forget");
                settle();
                own("kept");
                is("the driving link was never closed", 0, count("shutdown on the hotspot") + count("shutdown"));
                is("it is still connected", "true", field("peer"));
                is("Android's networks", "[\"Home\"]", World.stored());
                is("trying", HOME, field("trying"));
                handler.driverStationLeaves();
                break;
            case "move-off-wifi":
                // A move that begins on a Wi-Fi: the old address stays on the interface a while, and a Driver Station is on it.
                joinHome();
                World.linger = 600;
                range("Shop", "made-up-pass-2", PSK);
                is("a Driver Station connects", true, handler.driverStationConnects());
                join("Shop", "made-up-pass-2");
                on("Shop", "192.168.1.50");
                is("a Driver Station connects again", true, handler.driverStationConnects());
                ask("do=again");
                settle();
                on("Shop", "192.168.1.50");
                break;
            case "guard-refused-request": {
                savedHome();
                before("name", HOME, "gaveUp", "unfinished");
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                World.hotspotNever = true;
                int asked = count("hotspot");
                World.stopAp();
                World.manager.setWifiEnabled(true);
                until("the guard is asking for the hotspot", () -> count("hotspot") > asked);
                // Refused before it moves anything, so what the guard left behind shows.
                ask("do=join&name=Home&password=abc");
                settle();
                is("problem", "bad-password", field("problem"));
                is("gaveUp", "unfinished", field("gaveUp"));
                is("the file's gaveUp", "unfinished", file("gaveUp"));
                World.hotspotNever = false;
                until("the hotspot is back", () -> World.addresses.contains(address(OWN)) && field("state").equals("own"));
                own("bad-password");
                break;
            }
            case "hotspot-by-something-else-error":
                joinHome();
                // Android throws the first time it is told that its Wi-Fi is off.
                World.after = call -> {
                    if (!call.equals("wifi off") || !Thread.currentThread().getName().startsWith(THREAD)) return;
                    World.after = null;
                    throw new IllegalStateException("made up");
                };
                World.turnOnHotspot();
                until("back, and said", () -> field("problem").equals("error") && field("state").equals("own"));
                own("error");
                is("the file's name", HOME, file("name"));
                break;
            case "start-request-refused":
                savedHome();
                World.robot = RobotState.INIT;
                attach();
                until("the start waits", () -> field("step").equals("start"));
                ask("do=join&name=Home&password=abc");
                World.robot = RobotState.RUNNING;
                settle();
                still("bad-password", "[wifi off]");
                is("step", "own", field("step"));
                is("the file's name", HOME, file("name"));
                break;
            case "queued-request": {
                range(HOME, KEY, PSK);
                range("Shop", "made-up-pass-2", PSK);
                attach();
                // A request that got in as a move was ending keeps the robot "moving": the move before it says nothing over it.
                sleep(300);
                synchronized (get(helper(), "lock")) {
                    set(helper(), "asked", new String[]{"forget", null, null});
                    set(helper(), "moving", true);
                    Method end = TorqueWifi.class.getDeclaredMethod("end", String.class);
                    end.setAccessible(true);
                    end.invoke(helper(), "the move before");
                    is("still moving", true, get(helper(), "moving"));
                    is("no result over it", "", get(helper(), "problem"));
                    set(helper(), "asked", null);
                    set(helper(), "moving", false);
                }
                secrets.add("made-up-wrong");
                secrets.add("made-up-pass-2");
                ask("do=join&name=Home&password=made-up-wrong");
                // Asked again and again: refused while the first move runs, and taken the moment it ends.
                int refused = 0;
                while (post("do=join&name=Shop&password=made-up-pass-2") == 409 && refused < 10000) {
                    is("a move runs", "moving", new String(last.data, StandardCharsets.UTF_8));
                    refused++;
                    sleep(5);
                }
                is("taken in the end", 200, code());
                is("refused while the first ran", true, refused > 0);
                settle();
                on("Shop", "192.168.1.50");
                break;
            }
            case "guard-takes-a-request": {
                fails(KEY, PSK, "made-up-wrong", "password");
                range("Shop", "made-up-pass-2", PSK);
                World.hotspotNever = true;
                int asked = count("hotspot");
                World.stopAp();
                World.manager.setWifiEnabled(true);
                until("the guard is asking for the hotspot", () -> count("hotspot") > asked);
                is("state", "moving", field("state"));
                long from = World.now();
                secrets.add("made-up-pass-2");
                ask("do=join&name=Shop&password=made-up-pass-2");
                is("the answer does not carry the old reason", true, new String(last.data, StandardCharsets.UTF_8).contains("\"problem\":\"\""));
                is("only one waits", 409, post("do=forget"));
                settle();
                is("the guard's wait ended at once", true, World.now() - from < 10000);
                on("Shop", "192.168.1.50");
                break;
            }
            case "handshake":
                TorqueWifi.joinMs = 6000;
                World.weakHandshakes = 1;
                World.silentAfterRefusal = true;
                fails(KEY, PSK, KEY, "handshake");
                is("asked again after the lost handshake", "[enable, refused, enable]", tries());
                break;
            case "init-wait": {
                range(HOME, KEY, PSK);
                attach();
                World.robot = RobotState.INIT;
                secrets.add(KEY);
                ask("do=join&name=Home&password=" + KEY);
                sleep(700);
                is("it waits", "moving", field("state"));
                is("nothing moved", "[wifi off]", World.calls());
                World.robot = RobotState.RUNNING;
                settle();
                on(HOME, "192.168.1.50");
                World.robot = RobotState.INIT;
                List<String> calls = World.calls();
                ask("do=forget");
                sleep(700);
                is("forget waits", "moving", field("state"));
                is("and moves nothing", calls, World.calls());
                World.robot = RobotState.RUNNING;
                settle();
                clean("");
                break;
            }
            case "dead-loop-op-mode":
                // After an event loop has died the SDK goes on naming the op mode it stopped.
                World.robot = RobotState.EMERGENCY_STOP;
                World.opMode = "Drive";
                joinHome();
                is("no op mode runs", "false", field("opMode"));
                break;
            case "home-waits-for-wifi-off": {
                joinHome();
                World.slowOff = 1500;
                int closed = World.closedOnWifi;
                ask("do=forget");
                settle();
                clean("");
                is("the link is not closed while Wi-Fi is still on", closed, World.closedOnWifi);
                break;
            }
            case "forget-kept":
                World.keepOther(HOME, KEY);
                before("name", HOME, "gaveUp", "unfinished");
                attach();
                ask("do=forget");
                settle();
                own("kept");
                is("name", "null", field("name"));
                is("trying", HOME, field("trying"));
                is("the file's trying", HOME, file("trying"));
                is("the file's name", "null", file("name"));
                is("Android's networks", "[\"Home\"]", World.stored());
                break;
            case "forget-save":
                savedHome();
                before("name", HOME, "gaveUp", "unfinished");
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                // A folder with something in it where the file was: it can be neither replaced nor deleted.
                is("the file is out of the way", true, TorqueWifi.file.delete());
                new File(TorqueWifi.file, "in-the-way").mkdirs();
                ask("do=forget");
                settle();
                own("save");
                is("Android's networks", "[]", World.stored());
                is("Android's networks after a restart of the hub", "[]", World.persisted());
                break;
            case "stored-without-password":
                // Something else stored the name without a password, beside an open access point of that name: not the robot's Wi-Fi.
                World.add(new World.Net(HOME, null, "[ESS]", -20));
                range(HOME, KEY, PSK);
                World.keepOther(HOME, null);
                before("name", HOME);
                attach();
                until("the start is over", () -> field("problem").equals("forgotten") && field("state").equals("own") || field("state").equals("on"));
                own("forgotten");
                is("never joined", 0, count("enable"));
                break;
            case "save-before-first-join":
                new File(TorqueWifi.file + ".tmp/in-the-way").mkdirs();
                fails(KEY, PSK, KEY, "save");
                is("Wi-Fi never came on", 0, count("wifi on"));
                is("the hotspot never went off", 0, World.drops);
                break;
            case "cut-join-written": cutJoin("add", false, true); break;
            case "cut-join-off": cutJoin("shutdown", null, true); break;
            // The app stops, the hub does not: Android is still in Wi-Fi mode, about to look for the network.
            case "cut-join-app-looking": cutJoin("shutdown", null, false); break;
            case "cut-join-stored": cutJoin("enable", false, true); break;
            case "cut-join-saved": cutJoin("save on the Wi-Fi", false, true); break;
            case "cut-join-link": cutJoin("link 192.168.1.50", true, true); break;
            case "cut-start-written": cutStart("wifi on"); break;
            case "cut-start-off": cutStart("shutdown"); break;
            case "cut-start-joining": cutStart("enable"); break;
            case "cut-start-saved": cutStart("save on the Wi-Fi"); break;
            case "cut-start-link": cutStart("link 192.168.1.50"); break;
            case "start-ds-late": {
                savedHome();
                // A robot restart holds the move up after the start's own last look at the Driver Station.
                World.restartOnceLooked = true;
                attach();
                until("the move has begun", () -> field("state").equals("moving"));
                is("a Driver Station connects", true, handler.driverStationConnects());
                World.robot = RobotState.RUNNING;
                settle();
                still("in-use", "[wifi off, wifi off]");
                is("it is still connected", "true", field("peer"));
                is("name", HOME, field("name"));
                is("the file's unfinished", "0", file("unfinished"));
                handler.driverStationLeaves();
                break;
            }
            case "unknown-app-forget":
                savedHome();
                attach();
                until("the start is over", () -> field("problem").equals("app"));
                ask("do=forget");
                settle();
                own("app");
                is("name", "null", field("name"));
                is("trying", HOME, field("trying"));
                is("the file's trying", HOME, file("trying"));
                is("Android's networks", "[\"Home\"]", World.stored());
                is("Wi-Fi never came on", 0, count("wifi on"));
                is("the hotspot never went off", 0, World.drops);
                break;
            case "no-join": held(SupplicantState.ASSOCIATED, "no-join"); break;
            case "handshake-unfinished": held(SupplicantState.FOUR_WAY_HANDSHAKE, "handshake"); break;
            case "error-mid-join":
                throwOnce("enable");
                fails(KEY, PSK, KEY, "error");
                break;
            case "save-name-fails":
                // The robot is on the Wi-Fi, and its name cannot be written down.
                World.after = call -> { if (call.equals("save on the Wi-Fi")) new File(TorqueWifi.file + ".tmp/in-the-way").mkdirs(); };
                tried(KEY, PSK, KEY);
                own("save");
                is("name", "null", field("name"));
                is("trying", "null", field("trying"));
                is("Android's networks", "[]", World.stored());
                break;
            case "cut-forget": {
                savedHome();
                before("name", HOME, "gaveUp", "unfinished");
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                cutAt("wifi on");
                ask("do=forget");
                cut();
                boot();
                until("it says so", () -> field("problem").equals("leftover") && handlerUp());
                sleep(1300);
                own("leftover");
                is("name", "null", field("name"));
                is("it was not joined", 0, count("enable"));
                ask("do=forget");
                settle();
                clean("");
                break;
            }
            case "hotspot-ask-lost": {
                TorqueWifi.backMs = 3000;
                World.hotspotNever = true;
                int[] asks = {0};
                // Set as the second ask is made, which is then heard.
                World.after = call -> { if (call.equals("hotspot") && ++asks[0] == 2) World.hotspotNever = false; };
                fails(KEY, PSK, "made-up-wrong", "password");
                is("gaveUp", "", field("gaveUp"));
                break;
            }
            case "address-late-on-wifi":
                // Something else turns the hotspot on, and its address takes longer than the helper waits.
                joinHome();
                World.ownAfter = 6500;
                World.turnOnHotspot();
                until("the link moves to the hotspot", () -> OWN.equals(World.link));
                own("hotspot");
                break;
            case "error-at-start":
                throwOnce("wifi off");
                attach();
                until("it says so", () -> field("problem").equals("error"));
                World.stopHotspot();
                until("it is brought back", () -> World.addresses.contains(address(OWN)) && field("state").equals("own"));
                own("error");
                break;
            case "way-home-order": {
                range(HOME, KEY, PSK);
                attach();
                until("the start is over", () -> count("wifi off") == 1);
                sleep(300);
                List<Boolean> back = new ArrayList<>();
                // A robot restart asks whatever stands in the handler for the hotspot: not the SDK's own while client Wi-Fi is still on.
                World.after = call -> { if (call.equals("wifi off")) back.add(handler.getNetworkConnection() == World.own); };
                join(HOME, "made-up-wrong");
                clean("password");
                is("the SDK's own connection was back before Wi-Fi was off", "[false]", back);
                break;
            }
            case "hotspot-during-look":
                TorqueWifi.lookMs = 3000;
                range("Other", KEY, PSK);
                attach();
                secrets.add(KEY);
                ask("do=join&name=Home&password=" + KEY);
                until("it has looked", () -> field("seen").contains("Other"));
                World.turnOnHotspot();
                settle();
                clean("hotspot");
                break;
            case "refused-twice-any-kind":
                // Refused once already, and now the router asks for WPA3.
                TorqueWifi.lookMs = 200;
                World.keep(HOME, KEY);
                secrets.add(KEY);
                before("name", HOME, "refused", "1");
                range(HOME, KEY, "[RSN-SAE-CCMP][ESS]");
                attach();
                until("it gives up", () -> field("gaveUp").equals("security") && field("state").equals("own"));
                own("security");
                break;
            case "refused-then-absent":
                TorqueWifi.lookMs = 200;
                World.keep(HOME, KEY);
                secrets.add(KEY);
                before("name", HOME, "refused", "1");
                range("Other", KEY, PSK);
                attach();
                until("not there", () -> field("problem").equals("not-found") && field("state").equals("own"));
                own("not-found");
                is("not two refusals in a row any more", "0", file("refused"));
                break;
            case "refused-then-joined":
                savedHome();
                before("name", HOME, "refused", "1");
                attach();
                until("it joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                is("the count starts over", "0", file("refused"));
                break;
            case "same-name-new-number":
                // Another app's network has a higher number, so the Wi-Fi typed again gets a new one, while Android still shows the old.
                joinHome();
                World.keepOther("Lab", KEY);
                theirs = "[\"Lab\"]";
                World.shown = 300;
                TorqueWifi.addressMs = 1000;
                join(HOME, "made-up-wrong");
                own("password");
                is("Android's networks", "[\"Lab\"]", World.stored());
                is("name", "null", field("name"));
                is("trying", "null", field("trying"));
                break;
            case "asks-while-on":
                // The app asking for its connection while the robot is on a Wi-Fi does not bring the hotspot back.
                joinHome();
                helper().createConnection();
                helper().onWaitForConnection();
                is("the hotspot was not asked for", 0, count("hotspot"));
                sleep(1300);
                on(HOME, "192.168.1.50");
                break;
            case "new-address-late": {
                joinHome();
                TorqueWifi.addresses = new ArrayList<>();
                World.lastOctet = 177;
                until("the link waits", () -> get().contains("the driving link waits for an address"));
                TorqueWifi.addresses = World.addresses;
                until("the link opens at the new address", () -> "192.168.1.177".equals(World.link));
                on(HOME, "192.168.1.177");
                break;
            }
            case "start-op-mode-late":
                // An op mode that starts after the move's own look for one, with no Driver Station: as the try is written down.
                savedHome();
                TorqueWifi.file = new File(TorqueWifi.file.getPath()) { @Override public File getParentFile() { World.opMode = "Drive"; return super.getParentFile(); } };
                attach();
                until("it stays", () -> field("problem").equals("in-use"));
                still("in-use", "[wifi off, wifi off]");
                break;
            case "rename-fails":
                // A folder where the file goes: the second file is written, and cannot take its name.
                new File(TorqueWifi.file, "in-the-way").mkdirs();
                range(HOME, KEY, PSK);
                attach();
                join(HOME, KEY);
                own("save");
                is("Wi-Fi never came on", 0, count("wifi on"));
                break;
            case "bad-number":
                savedHome();
                before("name", HOME, "unfinished", "lots", "refused", "many");
                attach();
                until("it joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                break;
            case "service-holds-other":
                range(HOME, KEY, PSK);
                attach();
                sleep(300);
                set(FtcRobotControllerService.class, activity.controllerService, "networkConnection", null);
                join(HOME, KEY);
                is("problem", "app", field("problem"));
                is("Wi-Fi never came on", 0, count("wifi on"));
                set(FtcRobotControllerService.class, activity.controllerService, "networkConnection", World.own);
                clean("app");
                break;
            case "leave-by-message":
                TorqueWifi.switchMs = 1000;
                List<Integer> stopped = new ArrayList<>();
                World.after = call -> { if (call.equals("wifi on")) stopped.add(World.apState()); };
                joinHome();
                is("Wi-Fi was asked for once the hotspot had stopped for good", "[11]", stopped);
                sleep(1500);
                is("asked to stop once", 1, count("stop hotspot"));
                on(HOME, "192.168.1.50");
                is("the hub's system leaves it off", false, World.apWanted);
                break;
            case "leave-ignored":
                World.oldSystem = true;
                stopMs(300);
                TorqueWifi.switchMs = 500;
                range(HOME, KEY, PSK);
                attach();
                is("a Driver Station connects", true, handler.driverStationConnects());
                join(HOME, KEY);
                clean("switch");
                is("asked to stop once", 1, count("stop hotspot"));
                is("Android was handed nothing", 0, count("add"));
                is("the driving link was never closed", 0, count("shutdown on the hotspot") + count("shutdown"));
                is("it is still connected", "true", field("peer"));
                handler.driverStationLeaves();
                break;
            case "leave-wifi-refused":
                World.wifiRefuses = true;
                fails(KEY, PSK, KEY, "switch");
                is("asked to stop once", 1, count("stop hotspot"));
                is("the hotspot was asked for again", true, count("hotspot") > 0);
                is("and is wanted", true, World.apWanted);
                break;
            case "forget-leaves-by-message":
                TorqueWifi.switchMs = 1000;
                savedHome();
                before("name", HOME, "gaveUp", "unfinished");
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                ask("do=forget");
                settle();
                clean("");
                is("asked to stop once", 1, count("stop hotspot"));
                is("and then Wi-Fi came on", 1, count("wifi on"));
                break;
            case "home-wants-hotspot":
                joinHome();
                is("not wanted on the Wi-Fi", false, World.apWanted);
                ask("do=forget");
                settle();
                clean("");
                is("asked for on the way home", true, count("hotspot") > 0);
                is("and is wanted again", true, World.apWanted);
                break;
            case "taken-saved-name":
                // The saved Wi-Fi's name is now another app's network, and it is typed again: said once, as taken.
                range(HOME, KEY, PSK);
                World.keepOther(HOME, KEY);
                theirs = "[\"Home\"]";
                before("name", HOME, "gaveUp", "unfinished");
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                join(HOME, KEY);
                own("taken");
                is("kept", "null", field("kept"));
                break;
            case "forget-error":
                savedHome();
                before("name", HOME, "gaveUp", "unfinished");
                attach();
                until("the start is over", () -> field("problem").equals("unfinished"));
                // Android throws as it is asked to write down that the network is gone.
                throwOnce("save");
                ask("do=forget");
                settle();
                own("kept");
                is("trying", HOME, field("trying"));
                is("the file's trying", HOME, file("trying"));
                break;
            case "leave-no-notice": {
                World.noApNotice = true;
                stopMs(1500);
                long[] at = {0, 0};
                World.after = call -> { if (call.equals("stop hotspot")) at[0] = World.now(); if (call.equals("wifi on")) at[1] = World.now(); };
                joinHome();
                is("Wi-Fi only after the whole wait: " + (at[1] - at[0]) + " ms", true, at[1] - at[0] >= 1500);
                break;
            }
            case "stand-ins": standIns(); break;
            default: throw new IllegalArgumentException(name);
        }
    }

    static InetAddress address(String s) { try { return InetAddress.getByName(s); } catch (java.net.UnknownHostException e) { throw new IllegalStateException(e); } }

    // As fails(), for a scenario that looks at the robot before the helper's link is where it belongs.
    static void tried(String key, String flags, String typed) { range(HOME, key, flags); attach(); join(HOME, typed); }

    // The supplicant gets this far and no further.
    static void held(SupplicantState at, String problem) { TorqueWifi.joinMs = 500; World.holdAt = at; fails(KEY, PSK, KEY, problem); }

    // Android throws the first time the helper does this (one of World's calls).
    static void throwOnce(String at) {
        World.after = call -> {
            if (!call.equals(at) || !Thread.currentThread().getName().startsWith(THREAD)) return;
            World.after = null;
            throw new IllegalStateException("made up");
        };
    }

    // Refused before anything moves, on a robot that has a Wi-Fi saved: it, the file and the hotspot stay as they were.
    static void refusedPasswords(String... typed) {
        savedHome();
        before("name", HOME, "gaveUp", "unfinished");
        attach();
        until("the start is over", () -> field("problem").equals("unfinished"));
        for (String key : typed) {
            join("Shop", key);
            still("bad-password", "[wifi off]");
            is("name", HOME, field("name"));
            is("gaveUp", "unfinished", field("gaveUp"));
            is("the file's gaveUp", "unfinished", file("gaveUp"));
        }
    }

    static void set(Class<?> c, Object o, String name, Object value) throws Exception { Field f = c.getDeclaredField(name); f.setAccessible(true); f.set(o, value); }
    static Object get(Object helper, String name) throws Exception { Field f = TorqueWifi.class.getDeclaredField(name); f.setAccessible(true); return f.get(helper); }
    static void set(Object helper, String name, Object value) throws Exception { set(TorqueWifi.class, helper, name, value); }
    static Object call(Object o, String name) throws Exception { Method m = TorqueWifi.class.getDeclaredMethod(name); m.setAccessible(true); return m.invoke(o); }

    static boolean handlerUp() { return OWN.equals(World.link) && World.robot == RobotState.RUNNING; }

    // The hub is switched off and on. The app's thread is gone, Android keeps what it saved, and the app starts anew: the helper is
    // attached, and the robot's setup waits for a network the way the SDK's does.
    static void boot() throws Exception { boot(true); }

    // hub false: only the app starts anew, and Android stays as it was.
    static void boot(boolean hub) throws Exception {
        for (Thread t : mine()) if (t.getName().startsWith(THREAD)) {
            t.interrupt();
            t.join(10000);
            is("the old helper is gone", false, t.isAlive());
        }
        set(TorqueWifi.class, null, "instance", null);
        handler.shutdown();
        set(NetworkConnectionHandler.class, handler, "networkConnection", World.own);
        World.peer = false;
        World.opMode = "$Stop$Robot$";
        World.robot = RobotState.INIT;
        // At the app's own start the hotspot's address is there with it.
        World.ownAfter = 0;
        activity = new RobotActivity();
        int off = count("wifi off");
        if (hub) World.restartHub();
        attach();
        // The helper is at work long before the robot's setup asks: it turns client Wi-Fi off first, at every start.
        until("the helper looks", () -> count("wifi off") > off);
        RobotActivity app = activity;
        Thread setup = new Thread(() -> {
            app.controllerService.waitForNetworkConnection();
            handler.handleConnectionInfoAvailable();
            World.robot = RobotState.RUNNING;
        });
        setup.setDaemon(true);
        setup.start();
    }

    // The hub is switched off the moment the helper does this (one of World's calls).
    static void cutAt(String call) {
        World.off = false;
        World.after = done -> { if (done.equals(call) && Thread.currentThread().getName().startsWith(THREAD)) World.switchOff(); };
    }

    static void cut() { until("the hub is switched off", () -> World.off); }

    // Switched off during a first join. joins true: the next start finds the Wi-Fi saved. false: it is left over, and forget takes it
    // out. null: nothing had reached Android, so the next start has nothing left over.
    static void cutJoin(String at, Boolean joins, boolean hub) throws Exception {
        range(HOME, KEY, PSK);
        attach();
        secrets.add(KEY);
        cutAt(at);
        ask("do=join&name=Home&password=" + KEY);
        cut();
        int tried = count("enable");
        if (joins == null) is("no file at the cut", false, TorqueWifi.file.exists());
        boot(hub);
        if (joins == null) {
            until("on the hotspot", () -> handlerUp() && World.hotspot() && field("state").equals("own"));
            sleep(1300);
            clean("");
            is("it was not tried", tried, count("enable"));
            return;
        }
        if (joins) {
            until("it joins", () -> field("state").equals("on"));
            on(HOME, "192.168.1.50");
            return;
        }
        until("it says so", () -> field("problem").equals("leftover") && handlerUp());
        sleep(1300);
        own("leftover");
        is("name", "null", field("name"));
        is("trying", HOME, field("trying"));
        is("the file's trying", HOME, file("trying"));
        is("it was not tried again", tried, count("enable"));
        ask("do=forget");
        settle();
        clean("");
    }

    // Switched off during a start: the next one tries again. Switched off at two starts in a row, the third moves nothing.
    static void cutStart(String at) throws Exception {
        savedHome();
        cutAt(at);
        attach();
        cut();
        boot();
        until("it joins", () -> field("state").equals("on"));
        on(HOME, "192.168.1.50");
        for (int i = 0; i < 2; i++) {
            cutAt(at);
            boot();
            cut();
        }
        int on = count("wifi on");
        boot();
        until("it gives up", () -> field("problem").equals("unfinished") && handlerUp());
        sleep(1300);
        own("unfinished");
        is("the file's gaveUp", "unfinished", file("gaveUp"));
        is("the third start moves nothing", on, count("wifi on"));
    }

    // An OnBot Java build: the helper's class alone is loaded anew, everything of the app is shared, and the hook is called again.
    static void loadAgain() throws Exception {
        ClassLoader here = Check.class.getClassLoader();
        ClassLoader anew = new ClassLoader(here) {
            @Override protected Class<?> loadClass(String n, boolean resolve) throws ClassNotFoundException {
                if (!n.equals("TorqueWifi")) return super.loadClass(n, resolve);
                Class<?> c = findLoadedClass(n);
                if (c != null) return c;
                try (InputStream in = here.getResourceAsStream(n + ".class")) { byte[] b = in.readAllBytes(); return defineClass(n, b, 0, b.length); }
                catch (java.io.IOException e) { throw new ClassNotFoundException(n, e); }
            }
        };
        Class<?> fresh = anew.loadClass("TorqueWifi");
        is("a second class of the helper", true, fresh != TorqueWifi.class);
        Method hook = fresh.getMethod("attachWebServer", android.content.Context.class, WebHandlerManager.class);
        // On a hub the thread has its own name, which is what the hook looks for; no other scenario attaches meanwhile.
        synchronized (System.out) {
            List<Thread> workers = new ArrayList<>(mine());
            workers.removeIf(t -> !t.getName().startsWith(THREAD));
            String named = workers.get(0).getName();
            workers.get(0).setName(THREAD);
            hook.invoke(null, activity, manager);
            workers.get(0).setName(named);
            for (Thread t : mine()) if (t.getName().equals(THREAD)) t.setName(THREAD + " again");
        }
    }

    static void stuck(Runnable move) {
        TorqueWifi.backMs = 300;
        World.hotspotNever = true;
        move.run();
        is("state", "own", field("state"));
        is("problem", "stuck", field("problem"));
        is("gaveUp", "stuck", field("gaveUp"));
        is("hotspot", "false", field("hotspot"));
        places(World.own);
        int asked = count("hotspot");
        is("it asked for the hotspot", true, asked > 0);
        // Ten looks, a second apart, before it is taken home again.
        until("it keeps asking", () -> count("hotspot") > asked);
        is("the driving link has nowhere to open", null, World.link);
        World.hotspotNever = false;
        until("the driving link opens again", () -> OWN.equals(World.link));
        settle();
        // The page stops saying so once the hotspot is back; the next start still leaves the Wi-Fi alone.
        own("");
        is("gaveUp", "stuck", field("gaveUp"));
    }

    static void restart() throws Exception {
        range(HOME, KEY, PSK);
        attach();
        sleep(300);
        is("no sign of life while idle", 0, World.alive);
        World.holdWifi = true;
        secrets.add(KEY);
        ask("do=join&name=Home&password=" + KEY);
        until("the hotspot is off", () -> count("wifi on") == 1);
        Thread waiting = new Thread(() -> activity.controllerService.waitForNetworkConnection());
        waiting.setDaemon(true);
        waiting.start();
        until("the restart waits", () -> World.waits >= 3);
        is("not connected while it moves", false, activity.controllerService.getNetworkConnection().isConnected());
        is("nor by its status", NetworkConnection.ConnectStatus.NOT_CONNECTED, activity.controllerService.getNetworkConnection().getConnectStatus());
        activity.controllerService.getNetworkConnection().createConnection();
        is("the restart asked for no hotspot", 0, count("hotspot"));
        is("the hotspot", false, World.hotspot());
        is("a sign of life during the move", true, World.alive > 0);
        World.holdWifi = false;
        settle();
        on(HOME, "192.168.1.50");
        waiting.join(20000);
        is("the restart goes on", false, waiting.isAlive());
        int alive = World.alive;
        sleep(1300);
        is("no sign of life after the move", alive, World.alive);
    }

    static void refused(String what, int code, Ask a) { String said = send(a); is(what, code, code()); is(what + " shows no status", false, said.contains("\"state\"")); }

    static void page() {
        String name = "Caf\u00e9 \"Home\"+1 \u7f51", key = "p+ss w&rd=1%";
        range(name, key, PSK);
        attach();
        for (String method : new String[]{"GET", "POST"}) {
            refused(method + " over the hotspot", 403, new Ask("192.168.43.5", method, "do=forget"));
            Ask site = new Ask(CABLE, method, "do=forget");
            site.headers.put("origin", "http://127.0.0.1:8787");
            refused(method + " with an Origin", 403, site);
            for (String host : new String[]{null, "127.0.0.1", "127.0.0.1:8081", "localhost:8080", "192.168.43.1:8080", "robot.example:8080"}) {
                Ask other = new Ask(CABLE, method, "do=forget");
                if (host == null) other.headers.remove("host"); else other.headers.put("host", host);
                refused(method + " with the host " + host, 403, other);
            }
        }
        is("a refusal ends the connection", true, last.closed);
        get();
        is("the status", 200, code());
        is("it is never kept", "no-store", last.headers.get("Cache-Control"));
        String good = "do=join&name=Home&password=" + KEY;
        secrets.add(KEY);
        World.opMode = "Drive";
        is("an op mode runs", 409, post(good));
        is("and is named", "op-mode", new String(last.data, StandardCharsets.UTF_8));
        World.opMode = "$Stop$Robot$";
        String accents = encoded("\u00e9");
        String[] bad = {"", "name=Home&password=" + KEY, "do=dance", "do=again", "do=join&password=" + KEY, "do=join&name=&password=" + KEY,
                "do=join&name=Home", "do=join&name=" + "x".repeat(33) + "&password=" + KEY, "do=join&name=" + accents.repeat(17) + "&password=" + KEY,
                "do=join&name=Home%zz&password=" + KEY, "do=join&name=Home&password=100%"};
        for (String body : bad) refused("400 for " + body, 400, new Ask(CABLE, "POST", body));
        for (String length : new String[]{"5000", "99999999999", "-1", "x", null}) {
            Ask a = new Ask(CABLE, "POST", good);
            a.headers.put("content-length", length);
            refused("400 for length " + length, 400, a);
        }
        still("", "[wifi off]");
        World.holdWifi = true;
        secrets.add(key);
        // A space as %20 and as a plus sign, a plus sign as %2B.
        ask("do=join&name=Caf%C3%A9%20%22Home%22%2B1+%E7%BD%91&password=p%2Bss+w%26rd%3D1%25");
        for (String body : new String[]{good, "do=forget"}) { is("a move runs", 409, post(body)); is("and is named", "moving", new String(last.data, StandardCharsets.UTF_8)); }
        World.holdWifi = false;
        settle();
        is("the name in Android", "[\"" + name + "\"]", World.stored());
        is("the file's name", name, file("name"));
        // The world only lets the right password in.
        is("state", "on", field("state"));
    }

    // ---- The stand-ins against their own rules (the letters are World's). The helper is attached only at the end, so the radio is the scenario's alone.

    static String look() { WifiInfo i = World.manager.getConnectionInfo(); return i.getSupplicantState() + " " + i.getNetworkId() + " " + i.getSSID() + " " + (i.getIpAddress() != 0); }

    static void looks(String what, String... expected) { for (String e : expected) is(what, e, look()); }

    static void wifi(int state) { until("Wi-Fi state " + state, () -> World.manager.getWifiState() == state); }

    static int add(String name, String key) {
        WifiConfiguration c = new WifiConfiguration();
        c.SSID = "\"" + name + "\"";
        c.preSharedKey = "\"" + key + "\"";
        c.allowedKeyManagement.set(WifiConfiguration.KeyMgmt.WPA_PSK);
        return World.manager.addNetwork(c);
    }

    static void standIns() throws Exception {
        WifiManager m = World.manager;
        // The radio alone first (A to O), then the hub's hotspot service (P).
        World.service = false;
        InetAddress own = InetAddress.getByName(OWN), there = InetAddress.getByName("192.168.1.50");
        String un = "<unknown ssid>", none = "DISCONNECTED -1 " + un + " false", scanning = "SCANNING -1 " + un + " false";
        range(HOME, KEY, PSK);
        range("Shop", KEY, PSK);
        World.add(new World.Net("Shop", null, "[ESS]", -20));
        // N: a Driver Station whose address is gone is dropped by the SDK after two seconds, and its op mode stopped.
        is("a Driver Station connects", true, handler.driverStationConnects());
        World.opMode = "Drive";
        World.link = "192.168.1.9";
        long silent = World.now();
        until("the SDK drops it", () -> !handler.isPeerConnected());
        is("not before two seconds", true, World.now() - silent >= 2000);
        is("its op mode was stopped", 1, World.stops);
        stops = 1;
        World.link = OWN;
        // E: nothing answers while client Wi-Fi is off, or on its way.
        is("addNetwork while off", -1, add(HOME, KEY));
        is("the list while off", null, m.getConfiguredNetworks());
        is("saving while off", false, m.saveConfiguration());
        is("192.168.43.1 with the hotspot", true, World.addresses.contains(own));
        World.keepOther("Shop", KEY);
        // B
        is("Wi-Fi on", true, m.setWifiEnabled(true));
        is("the hotspot is off at once", false, World.hotspot());
        is("192.168.43.1 is gone with it", false, World.addresses.contains(own));
        wifi(WifiManager.WIFI_STATE_ENABLED);
        // L
        is("three access points", 3, m.getScanResults().size());
        // E
        int shop = m.getConfiguredNetworks().get(0).networkId;
        is("the password is never read back", "*", m.getConfiguredNetworks().get(0).preSharedKey);
        is("another's network is not removed", false, m.removeNetwork(shop));
        is("another's network is not replaced", -1, add("Shop", KEY));
        int home = add(HOME, KEY);
        is("not saved yet", "[\"Shop\"]", World.persisted());
        World.noSave = true;
        is("saving fails", false, m.saveConfiguration());
        World.noSave = false;
        // F, G, H: a lost handshake stays down through a reconnect, until the network is enabled again.
        World.weakHandshakes = 1;
        m.enableNetwork(home, true);
        m.reconnect();
        String at = " " + home + " ";
        looks("the first walk", scanning, "ASSOCIATING" + at + un + " false", "ASSOCIATED" + at + un + " false", "FOUR_WAY_HANDSHAKE" + at + un + " false", none, none);
        m.reconnect();
        looks("a lost handshake stays down", none, none);
        m.enableNetwork(home, true);
        String done = "COMPLETED" + at + "\"Home\" ";
        looks("the second walk", scanning, "ASSOCIATING" + at + un + " false", "ASSOCIATED" + at + un + " false", "FOUR_WAY_HANDSHAKE" + at + un + " false",
                "GROUP_HANDSHAKE" + at + un + " false", done + false, done + false, done + true);
        is("the Wi-Fi address", true, World.addresses.contains(there));
        // K
        World.renewKey();
        looks("a key renewal", "GROUP_HANDSHAKE" + at + un + " true", done + true);
        // J
        World.gone(HOME);
        looks("gone", scanning);
        is("its address is gone", false, World.addresses.contains(there));
        m.reconnect();
        range(HOME, KEY, PSK);
        looks("back, and not looked for yet", scanning, scanning);
        m.reconnect();
        looks("looked for", done + true);
        // H: after disconnect() the network left is shown for three looks more, and nothing is joined until reconnect().
        m.disconnect();
        looks("after disconnect", done + true, done + true, done + true, none, none);
        m.reconnect();
        looks("joined again", scanning, "ASSOCIATING" + at + un + " false", "ASSOCIATED" + at + un + " false", "FOUR_WAY_HANDSHAKE" + at + un + " false",
                "GROUP_HANDSHAKE" + at + un + " false", done + false, done + false, done + true);
        // H: the network before is shown for three looks more. L: of two access points the one whose key fits is joined.
        m.enableNetwork(shop, true);
        looks("the network before", done + true, done + true, done + true, scanning, "ASSOCIATING " + shop + " " + un + " false");
        // I
        World.gone("Shop");
        World.add(new World.Net("Shop", null, "[ESS]", -20));
        looks("a key that does not fit", scanning, scanning);
        // N, O: shutdown leaves the peer flag, and an address the hub does not have binds the loopback.
        is("a Driver Station connects", false, handler.driverStationConnects());
        World.peer = true;
        handler.shutdown();
        is("still sure of its Driver Station", true, handler.isPeerConnected());
        handler.handleConnectionInfoAvailable();
        is("no link while it is not connected", null, World.link);
        World.openLink(own);
        is("the link is on the loopback", 1, World.loopbacks);
        World.closeLink();
        World.peer = false;
        World.loopbacks = 0;
        // D: asked for while client Wi-Fi is on, the hotspot brings it back when it stops, and a stored network is joined. Then a restart
        // of the hub has only what was saved, and client Wi-Fi as it was.
        World.own.createConnection();
        until("the hotspot is on", World::hotspot);
        // O: the SDK opened the closed link by itself, before the address was there.
        is("the link the SDK opened by itself", "127.0.0.1", World.link);
        is("which the helper did not open", 0, World.loopbacks);
        handler.shutdown();
        is("asked while on", 1, World.askedWhileOn);
        is("client Wi-Fi is off", WifiManager.WIFI_STATE_DISABLED, m.getWifiState());
        World.stopHotspot();
        wifi(WifiManager.WIFI_STATE_ENABLED);
        looks("joined by itself", scanning, "ASSOCIATING" + at + un + " false");
        World.restartHub();
        is("only what was saved", "[\"Shop\"]", World.stored());
        wifi(WifiManager.WIFI_STATE_ENABLED);
        // C
        m.setWifiEnabled(false);
        is("neither", "false " + WifiManager.WIFI_STATE_DISABLED, World.hotspot() + " " + m.getWifiState());
        World.own.createConnection();
        until("192.168.43.1 is back", () -> World.addresses.contains(own));
        is("asked while off", 1, World.askedWhileOn);
        // The hotspot's coming on opened the link on the loopback again: closed, and opened on its address.
        handler.shutdown();
        handler.handleConnectionInfoAvailable();
        World.forgetAll();
        // H: the next network takes a number that was freed.
        World.turnOnHotspot();
        is("Wi-Fi on again", true, m.setWifiEnabled(true));
        wifi(WifiManager.WIFI_STATE_ENABLED);
        int first = add(HOME, KEY);
        m.removeNetwork(first);
        is("the number again", first, add("Shop", KEY));
        World.forgetAll();
        m.setWifiEnabled(false);
        World.own.createConnection();
        until("192.168.43.1 is back again", () -> World.addresses.contains(own));
        handler.shutdown();
        handler.handleConnectionInfoAvailable();
        asksWhileOn = 1;
        // P: gone in any other way, it is back, with client Wi-Fi off.
        World.service = World.apWanted = true;
        m.setWifiEnabled(true);
        is("off at once", false, World.hotspot());
        until("the system brings it back", () -> World.hotspot() && m.getWifiState() == WifiManager.WIFI_STATE_DISABLED);
        // Told to stop, a little later it is off and stays off, and Wi-Fi is left alone.
        World.broadcast("org.firstinspires.ftc.intent.action.FTC_AP_STOP");
        is("not at once", true, World.hotspot());
        until("it stops", () -> !World.hotspot());
        is("still stopping", 10, World.apState());
        is("an enable meanwhile says yes", true, m.setWifiEnabled(true));
        until("it has stopped", () -> World.apState() == 11);
        sleep(200);
        is("and was dropped", WifiManager.WIFI_STATE_DISABLED, m.getWifiState());
        is("Wi-Fi off", true, m.setWifiEnabled(false));
        is("Wi-Fi on", true, m.setWifiEnabled(true));
        wifi(WifiManager.WIFI_STATE_ENABLED);
        sleep(200);
        is("left alone", false, World.hotspot());
        // With the hotspot off the message is ignored: an ask still makes it wanted, and turns Wi-Fi off.
        World.broadcast("org.firstinspires.ftc.intent.action.FTC_AP_STOP");
        sleep(200);
        World.own.createConnection();
        until("asked for, it is back", () -> World.addresses.contains(own) && m.getWifiState() == WifiManager.WIFI_STATE_DISABLED);
        asksWhileOn = 2;
        is("and stays", true, World.apWanted);
        handler.shutdown();
        handler.handleConnectionInfoAvailable();
        attach();
    }
}
