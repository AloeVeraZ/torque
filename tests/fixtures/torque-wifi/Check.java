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

    public static void main(String[] a) throws Exception {
        URL[] classes = {new File(a[0]).toURI().toURL()};
        List<Thread> all = new ArrayList<>();
        for (String name : Arrays.copyOfRange(a, 2, a.length)) {
            // A group each, so a scenario can count its own threads.
            Thread t = new Thread(new ThreadGroup(name), () -> {
                String said;
                try { said = (String) new URLClassLoader(classes, ClassLoader.getPlatformClassLoader()).loadClass("Check").getMethod("run", String.class, File.class).invoke(null, name, new File(a[1], name)); }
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
        TorqueWifi.graceMs = 50;
        TorqueWifi.againMs = 200;
        TorqueWifi.pauseMs = 25;
        String status = "";
        try {
            scenario(name);
            status = get();
            epilogue(dir);
        } catch (Throwable t) { wrong.add(String.valueOf(t)); }
        return (wrong.isEmpty() ? "ok" : String.join(" | ", wrong).replaceAll("[^ -~]", "?")) + "\t" + status;
    }

    // What holds at the end of every scenario, whatever happened in it.
    static void epilogue(File dir) throws Exception {
        String state = field("state");
        is("the helper's move has ended", true, state.equals("own") || state.equals("on"));
        is("driving links opened on the hub's own loopback", 0, World.loopbacks);
        is("asks for the hotspot while client Wi-Fi was on", asksWhileOn, World.askedWhileOn);
        is("op modes stopped", stops, World.stops);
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
        if (nothing) is("Android's networks after a restart of the hub", "[]", World.persisted());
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
        is("the answer says it moves", true, new String(last.data, StandardCharsets.UTF_8).contains("\"state\":\"moving\""));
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

    // said: what Android was told. With a Wi-Fi in the file that is "wifi off", which leaves the hotspot alone.
    static void still(String problem, String said) { sleep(1300); own(problem); is("nothing moved", said, World.calls()); is("the hotspot never went off", 0, World.drops); }

    static void fails(String key, String flags, String typed, String problem) { range(HOME, key, flags); attach(); join(HOME, typed); clean(problem); }

    // ---- The scenarios. The names are in tests/torque-wifi.test.cjs.

    static void scenario(String name) throws Exception {
        switch (name) {
            case "first-join":
                joinHome();
                // Closed while the hotspot is still on, it would cut off a Driver Station that is sending.
                is("the driving link closed once the hotspot was off", "[wifi on, shutdown]", World.calls().subList(0, 2));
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
                range("Cafe", null, "[ESS]");
                attach();
                join("Cafe", "");
                clean("open");
                is("Android was never asked to join it", 0, count("enable"));
                break;
            case "needs-password": fails(KEY, PSK, "", "needs-password"); break;
            case "bad-password": fails(KEY, PSK, "abc12", "bad-password"); break;
            case "sign-in": fails(KEY, "[WPA2-EAP-CCMP][ESS]", KEY, "sign-in"); break;
            case "wpa3": fails(KEY, "[RSN-SAE-CCMP][ESS]", KEY, "security"); break;
            case "wep": fails(KEY, "[WEP][ESS]", KEY, "security"); break;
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
                TorqueWifi.graceMs = 400;
                World.robot = RobotState.INIT;
                attach();
                sleep(700);
                own("");
                is("it waits for the robot", "start", field("step"));
                is("nothing moved", "[wifi off]", World.calls());
                long up = World.now();
                World.robot = RobotState.RUNNING;
                until("it joins", () -> field("state").equals("on"));
                on(HOME, "192.168.1.50");
                is("not before the grace time: " + (World.wentOn - up) + " ms", true, World.wentOn - up >= 400);
                break;
            }
            case "start-driver-station":
                savedHome();
                TorqueWifi.graceMs = 30000;
                attach();
                sleep(200);
                is("a Driver Station connects", true, handler.driverStationConnects());
                until("it stays", () -> field("problem").equals("in-use"));
                still("in-use", "[wifi off]");
                is("the file's name", HOME, file("name"));
                is("it is still connected", "true", field("peer"));
                handler.driverStationLeaves();
                break;
            case "start-op-mode":
                savedHome();
                TorqueWifi.graceMs = 30000;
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
                TorqueWifi.graceMs = 30000;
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
                // Where the second file goes there is a folder, so it can't be written.
                new File(TorqueWifi.file + ".tmp/in-the-way").mkdirs();
                fails(KEY, PSK, KEY, "save");
                break;
            case "save-fails-stays":
                new File(TorqueWifi.file + ".tmp/in-the-way").mkdirs();
                fails(KEY, PSK, KEY, "save");
                is("the hotspot never went off", 0, World.drops);
                break;
            case "rubbish-file":
                TorqueWifi.file.getParentFile().mkdirs();
                Files.write(TorqueWifi.file.toPath(), "name=Home\nunfinished=lots\ntrying=\\u00zz\n\u0000\u0001".getBytes(StandardCharsets.UTF_8));
                attach();
                still("", "[]");
                is("name", "null", field("name"));
                is("trying", "null", field("trying"));
                joinHome();
                break;
            case "stand-ins": standIns(); break;
            default: throw new IllegalArgumentException(name);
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
        until("the driving link opens again", () -> World.link != null);
        settle();
        own("stuck");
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
        still("", "[]");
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

    // ---- The stand-ins against their own rules (the letters are World's). The helper has nothing saved here, so it leaves the radio alone.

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
        InetAddress own = InetAddress.getByName(OWN), there = InetAddress.getByName("192.168.1.50");
        String un = "<unknown ssid>", none = "DISCONNECTED -1 " + un + " false", scanning = "SCANNING -1 " + un + " false";
        range(HOME, KEY, PSK);
        range("Shop", KEY, PSK);
        World.add(new World.Net("Shop", null, "[ESS]", -20));
        attach();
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
        handler.handleConnectionInfoAvailable();
        World.forgetAll();
        asksWhileOn = 1;
    }
}
