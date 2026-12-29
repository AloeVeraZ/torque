// Torque manages this file: the Torque website puts it on the robot as Torque's Wi-Fi link. Please do not edit it; Torque
// replaces it with a newer link, and takes it off again if it does not build. Torque never writes over a TorqueLink.java without this line.
import android.content.Context;

import com.qualcomm.robotcore.util.WebHandlerManager;

import org.firstinspires.ftc.ftccommon.external.WebHandlerRegistrar;
import org.firstinspires.ftc.robotcore.internal.webserver.WebHandler;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.BindException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import fi.iki.elonen.NanoHTTPD;

/**
 * Torque's Wi-Fi link: lets the Torque website (https://aloeveraz.github.io/..., or a local copy on 127.0.0.1:8787) reach
 * this Robot Controller over Wi-Fi, which a web page cannot otherwise do: the RC's pages answer no other site, and Robocol
 * is UDP. It adds four routes to the RC's own web server on port 8080 and nothing else:
 *   /torque/ping     answers, so the website knows the link is here.
 *   /torque/rc       passes one request to this RC's own pages, only those in RC_PATHS (rcInfo, Blocks' hardware list,
 *                    OnBot Java's files and builds, the Wi-Fi settings). Saving or deleting a file there WRITES ON THE ROBOT,
 *                    and /changeNetworkSettings changes the robot's Wi-Fi name, password and channel. APK uploads are never passed.
 *   /torque/robocol  passes Robocol packets (2-byte length, then the packet) between one website and the RC, as
 *                    src/usb-relay/DeckUsbRelay.java does over the cable. THIS CAN MOVE THE ROBOT: a Driver Station drives
 *                    through Robocol. Only the website's own packets go out, so when it stops polling the RC hears nothing,
 *                    and its own lost-Driver-Station stop applies; after DROP_MS without a poll the station is dropped.
 *   /torque/debug    passes the bytes of Torque Debug's TCP port (src/onbot/TorqueDebug.java, 127.0.0.1:20886 only) between one
 *                    website and the op mode. THIS CAN MOVE THE ROBOT: Torque Debug runs motors and servos on what is written
 *                    there. The link never writes anything of its own, so when the website stops, nothing feeds Torque Debug's
 *                    watchdog and it stops every output; after DROP_MS without a request the connection is closed.
 * Every reply names only Torque's origins (ORIGINS) for CORS, and a request from any other site is refused before it does
 * anything, because a browser sends a simple POST whatever the reply says. A device on the hub's network can already do all
 * of this directly; the link only lets Torque's own pages do it from a browser.
 *
 * Torque puts this file on with OnBot Java and builds it; the RC app reads @WebHandlerRegistrar when it starts, so it needs a
 * restart. OnBot Java builds every file together, so one that does not build takes the team's op modes off the robot too.
 *
 * No package, nested or anonymous class: Sinister crashes the Robot Controller on an OnBot Java class in a package
 * (see TorqueDebug.java).
 */
public class TorqueLink implements WebHandler {
    static final String[] ORIGINS = {"https://aloeveraz.github.io", "http://127.0.0.1:8787", "http://localhost:8787"};
    static final String[] RC_PATHS = {"/js/rcInfo.json", "/hardware", "/java/file/get", "/java/file/save", "/java/file/delete",
            "/java/build/status", "/java/build/start", "/java/build/log", "/changeNetworkSettings"};
    static final int ROBOCOL_PORT = 20884, HOLD_MS = 200, QUEUE = 256, MAX_RC_BODY = 4 << 20, MAX_PACKETS = 1 << 16;
    static final java.util.concurrent.Semaphore BODIES = new java.util.concurrent.Semaphore(2);
    // The tests point these at a stand-in Robot Controller on this computer's loopback.
    static int dropMs = 3000, localPort = ROBOCOL_PORT;
    static InetSocketAddress controller;
    // Where the USB relay (src/usb-relay/DeckUsbRelay.java) listens; the tests use a port of their own.
    static int relayPort = 20885;
    // Torque Debug's port (TorqueDebug.PORT), never one a request names. A command is at most 400 characters; a few ride together.
    static final int DEBUG_PORT = 20886, MAX_DEBUG_BODY = 4096, MAX_DEBUG_QUEUE = 512 << 10;
    static int debugPort = DEBUG_PORT;

    private static final Object lock = new Object();
    private static String station;
    private static long polled;
    private static DatagramSocket udp;
    private static LinkedBlockingQueue<byte[]> inbox = new LinkedBlockingQueue<>(QUEUE);
    // Torque Debug's station, apart from Robocol's: debugLock guards these, debugWriting keeps two writes from interleaving.
    private static final Object debugLock = new Object(), debugWriting = new Object();
    private static String debugStation;
    // The station's connection number (c=): each website link is a new number, so no connection's bytes reach the next.
    private static long debugAsked, debugConn;
    private static Socket debugSocket;
    private static boolean debugOpen;
    private static ByteArrayOutputStream debugInbox = new ByteArrayOutputStream();

    @WebHandlerRegistrar
    public static void attachWebServer(Context context, WebHandlerManager manager) {
        TorqueLink link = new TorqueLink();
        for (String route : new String[]{"/torque/ping", "/torque/rc", "/torque/robocol", "/torque/debug"}) manager.register(route, link);
    }

    static boolean allowedOrigin(String origin) {
        for (String o : ORIGINS) if (o.equals(origin)) return true;
        return false;
    }

    // Only the exact pages in RC_PATHS, with any query; nothing that could change the URL or the request line.
    static boolean allowedPath(String path) {
        if (path == null || !path.startsWith("/") || path.startsWith("//")) return false;
        for (int i = 0; i < path.length(); i++) { char c = path.charAt(i); if (c <= ' ' || c > '~' || c == '#' || c == '\\') return false; }
        int q = path.indexOf('?');
        String page = q < 0 ? path : path.substring(0, q);
        for (String p : RC_PATHS) if (p.equals(page)) return true;
        return false;
    }

    @Override
    public NanoHTTPD.Response getResponse(NanoHTTPD.IHTTPSession session) throws IOException, NanoHTTPD.ResponseException {
        String origin = session.getHeaders().get("origin");
        NanoHTTPD.Response r;
        boolean[] reusable = {false};
        // Torque's pages always send an Origin (their requests are cross-site). One without it is an <img>, a navigation or a
        // DNS-rebound page, so only /torque/ping, which the website also asks over the USB cable, answers it.
        if (origin == null ? !"/torque/ping".equals(session.getUri()) : !allowedOrigin(origin)) r = text(NanoHTTPD.Response.Status.FORBIDDEN, "Only Torque's own pages can use this link.");
        else if (session.getMethod() == NanoHTTPD.Method.OPTIONS) {
            r = text(NanoHTTPD.Response.Status.NO_CONTENT, "");
            r.addHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            r.addHeader("Access-Control-Allow-Headers", "Content-Type");
            r.addHeader("Access-Control-Allow-Private-Network", "true");
        } else {
            // A page that failed still answers with the headers below, or the website would take a robot that answered for one that did not.
            try { r = route(session, reusable); } catch (IOException e) { r = text(NanoHTTPD.Response.Status.INTERNAL_ERROR, "The Robot Controller did not answer Torque's link. Try again."); }
        }
        if (origin != null && allowedOrigin(origin)) r.addHeader("Access-Control-Allow-Origin", origin);
        r.addHeader("Vary", "Origin");
        r.addHeader("Cache-Control", "no-store");
        // Leave HTTP persistence to NanoHTTPD only after a complete station or Debug
        // POST. An early refusal may leave bytes that look like another request.
        if (!reusable[0]) r.closeConnection(true);
        return r;
    }

    private NanoHTTPD.Response route(NanoHTTPD.IHTTPSession session, boolean[] reusable) throws IOException {
        String uri = session.getUri();
        NanoHTTPD.Method method = session.getMethod();
        // The version, so the website replaces an older link (web/wifi-link.js LINK_VERSION). 2: Origin required, two bodies at once. 3: /torque/debug.
        // 4: a /torque/debug write answers empty and only the poll reads, so Torque Debug's lines reach the page in order and a heartbeat may go beside a write.
        // 5: the USB relay is looked for without reading every connection, so a long tuning keeps its Driver Station link.
        // 6: allow the browser to reuse TCP connections during tuning.
        if ("/torque/ping".equals(uri)) return text(NanoHTTPD.Response.Status.OK, "{\"torque\":6}");
        if (method != NanoHTTPD.Method.GET && method != NanoHTTPD.Method.POST) return text(NanoHTTPD.Response.Status.METHOD_NOT_ALLOWED, "Use GET or POST.");
        String length = session.getHeaders().get("content-length");
        int size;
        try { size = length == null ? 0 : Integer.parseInt(length.trim()); } catch (NumberFormatException e) { return text(NanoHTTPD.Response.Status.BAD_REQUEST, "Bad length."); }
        // By number: an SDK whose NanoHTTPD lacks a status name still builds (and answers 500).
        if ("/torque/debug".equals(uri) && size > MAX_DEBUG_BODY) return text(status(413), "Too long.");
        if (size < 0 || size > ("/torque/rc".equals(uri) ? MAX_RC_BODY : MAX_PACKETS)) return text(NanoHTTPD.Response.Status.BAD_REQUEST, "Too long.");
        // Each body is held in the Robot Controller app's memory, so only two large ones at once: many could stop the robot.
        boolean held = "/torque/rc".equals(uri) && size > 0;
        if (held && !BODIES.tryAcquire()) return text(NanoHTTPD.Response.Status.CONFLICT, "Torque's link is busy with another save. Try again.");
        try {
            byte[] body = new byte[size];
            new DataInputStream(session.getInputStream()).readFully(body);
            String path = session.getParms().get("path");
            if ("/torque/rc".equals(uri)) return allowedPath(path) ? rc(method.name(), path, body) : text(NanoHTTPD.Response.Status.FORBIDDEN, "Torque's link does not pass that page.");
            reusable[0] = method == NanoHTTPD.Method.POST && Integer.toString(size).equals(length)
                    && !session.getHeaders().containsKey("transfer-encoding")
                    && ("/torque/debug".equals(uri) || "/torque/robocol".equals(uri));
            if ("/torque/debug".equals(uri)) return debug(session.getParms().get("s"), session.getParms().get("c"), body);
            return robocol(session.getParms().get("s"), body);
        } finally {
            if (held) BODIES.release();
        }
    }

    // Passes one request to this RC's own pages. Through /java/file/save, /java/file/delete and /changeNetworkSettings it WRITES ON THE ROBOT.
    static NanoHTTPD.Response rc(String method, String path, byte[] body) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:8080" + path).openConnection();
        try {
            c.setRequestMethod(method);
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(3000);
            c.setReadTimeout(30000);
            // The RC hangs up on a kept-alive request, and on some pages without a User-Agent (src/robot-link.cjs request).
            c.setRequestProperty("Connection", "close");
            c.setRequestProperty("User-Agent", "Deck Driver Station");
            if ("POST".equals(method)) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8");
                c.setFixedLengthStreamingMode(body.length);
                OutputStream out = c.getOutputStream();
                out.write(body);
                out.close();
            }
            int code = c.getResponseCode();
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            byte[] reply = in == null ? new byte[0] : readAll(in);
            String type = c.getContentType();
            return NanoHTTPD.newFixedLengthResponse(status(code), type == null ? "text/plain" : type, new ByteArrayInputStream(reply), reply.length);
        } finally {
            c.disconnect();
        }
    }

    // Sends the station's packets to the Robot Controller and answers with what it sent back. THIS CAN MOVE THE ROBOT.
    static NanoHTTPD.Response robocol(String id, byte[] body) throws IOException {
        if (id == null || id.isEmpty() || id.length() > 64) return text(NanoHTTPD.Response.Status.BAD_REQUEST, "Name the station.");
        DatagramSocket u;
        LinkedBlockingQueue<byte[]> in;
        synchronized (lock) {
            long now = System.currentTimeMillis();
            // The relay binds the same Robocol port, so the RC would take both stations' packets as one Driver Station's.
            if (usbRelayUp()) {
                drop();
                return text(NanoHTTPD.Response.Status.CONFLICT, "The robot is in use over its USB cable.");
            }
            if (station != null && !station.equals(id) && now - polled < dropMs)
                return text(NanoHTTPD.Response.Status.CONFLICT, "Another Driver Station is using Torque's Wi-Fi link on this robot.");
            if (!id.equals(station) || udp == null) {
                drop();
                // Bound to loopback on the RC's port, as DeckUsbRelay: the RC answers here rather than on its own socket.
                u = new DatagramSocket(null);
                try {
                    u.setReuseAddress(true);
                    u.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), localPort));
                    u.setSoTimeout(500);
                } catch (IOException e) {
                    u.close();
                    throw e;
                }
                udp = u;
                station = id;
                inbox = new LinkedBlockingQueue<>(QUEUE);
                final DatagramSocket mine = u;
                Thread t = new Thread(() -> receive(mine), "Torque link");
                t.setDaemon(true);
                t.start();
            }
            polled = now;
            u = udp;
            in = inbox;
        }
        InetSocketAddress to = controller != null ? controller : new InetSocketAddress(controllerAddress(), ROBOCOL_PORT);
        int i = 0;
        while (i + 2 <= body.length) {
            int n = (body[i] & 255) << 8 | (body[i + 1] & 255);
            if (i + 2 + n > body.length) break;
            u.send(new DatagramPacket(body, i + 2, n, to));
            i += 2 + n;
        }
        List<byte[]> got = new ArrayList<>();
        // A poll with nothing to send waits a moment for the RC's answer; one carrying packets returns at once.
        if (body.length == 0 && in.isEmpty()) {
            try { byte[] first = in.poll(HOLD_MS, TimeUnit.MILLISECONDS); if (first != null) got.add(first); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }
        in.drainTo(got);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] p : got) { out.write(p.length >> 8); out.write(p.length & 255); out.write(p); }
        byte[] reply = out.toByteArray();
        return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.OK, "application/octet-stream", new ByteArrayInputStream(reply), reply.length);
    }

    // Writes the station's bytes to Torque Debug and answers with what it sent. THIS CAN MOVE THE ROBOT. Never writes on its own:
    // when the website stops, Torque Debug's watchdog stops the robot.
    static NanoHTTPD.Response debug(String id, String conn, byte[] body) throws IOException {
        if (id == null || id.isEmpty() || id.length() > 64) return text(NanoHTTPD.Response.Status.BAD_REQUEST, "Name the station.");
        long c;
        try { c = conn == null ? 0 : Long.parseLong(conn.trim()); } catch (NumberFormatException e) { c = 0; }
        Socket s;
        synchronized (debugLock) {
            long now = System.currentTimeMillis();
            if (debugStation != null && !debugStation.equals(id)) {
                // An ended link's station holds nothing open, so another may take over at once.
                if (debugOpen && now - debugAsked < dropMs) return text(NanoHTTPD.Response.Status.CONFLICT, "Another Torque is reading this robot's Torque Debug. Close it there, then try again.");
                dropDebug();
            }
            if (debugStation != null) {
                // A late request of an older connection never reaches, closes or reads the newer one.
                if (c < debugConn) return text(status(410), "Torque Debug ended.");
                if (c > debugConn) dropDebug();
            }
            if (debugStation == null) {
                s = new Socket();
                try {
                    s.connect(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), debugPort), 300);
                    s.setSoTimeout(500);
                    s.setTcpNoDelay(true);
                } catch (IOException e) {
                    s.close();
                    return text(status(503), "Torque Debug is not running on this robot.");
                }
                debugSocket = s;
                debugStation = id;
                debugConn = c;
                debugOpen = true;
                debugInbox = new ByteArrayOutputStream();
                final Socket mine = s;
                Thread t = new Thread(() -> debugReceive(mine), "Torque Debug link");
                t.setDaemon(true);
                t.start();
            }
            debugAsked = now;
            s = debugSocket;
        }
        // Not under debugLock, so a write never waits behind a poll held open.
        if (body.length > 0) synchronized (debugWriting) {
            try {
                OutputStream o = s.getOutputStream();
                o.write(body);
                o.flush();
            } catch (IOException e) {
                closeDebug(s);
            }
        }
        // A write never takes Torque Debug's lines: two requests answering in either order would hand them over out of order.
        if (body.length > 0) {
            synchronized (debugLock) { if (s != debugSocket) return text(status(410), "Torque Debug ended."); }
            return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.OK, "application/octet-stream", new ByteArrayInputStream(new byte[0]), 0);
        }
        byte[] reply;
        synchronized (debugLock) {
            // The poll waits a moment for Torque Debug's next line.
            if (debugInbox.size() == 0 && debugOpen && s == debugSocket) {
                try { debugLock.wait(HOLD_MS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
            }
            if (s != debugSocket) return text(status(410), "Torque Debug ended.");
            reply = debugInbox.toByteArray();
            debugInbox.reset();
            // Ended and all of it answered. The station and number stay, so a late request of this connection hears 410 too
            // instead of connecting again; the website's next link is a higher number and connects afresh.
            if (reply.length == 0 && !debugOpen) return text(status(410), "Torque Debug ended.");
        }
        return NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.OK, "application/octet-stream", new ByteArrayInputStream(reply), reply.length);
    }

    private static void debugReceive(Socket s) {
        byte[] b = new byte[8192];
        try {
            InputStream in = s.getInputStream();
            while (true) {
                int n;
                try { n = in.read(b); } catch (SocketTimeoutException e) { n = 0; }
                synchronized (debugLock) {
                    // Replaced, ended, silent for DROP_MS, or over the cap (the website stopped reading): close it.
                    if (s != debugSocket || n < 0 || System.currentTimeMillis() - debugAsked >= dropMs || debugInbox.size() + n > MAX_DEBUG_QUEUE) break;
                    if (n > 0) {
                        debugInbox.write(b, 0, n);
                        debugLock.notifyAll();
                    }
                }
            }
        } catch (IOException ignored) {
            // Closed below.
        }
        closeDebug(s);
    }

    // The station keeps what is queued; once that is answered it hears 410.
    private static void closeDebug(Socket s) {
        synchronized (debugLock) {
            if (s == debugSocket) {
                debugOpen = false;
                debugLock.notifyAll();
            }
        }
        try { s.close(); } catch (IOException ignored) { }
    }

    private static void dropDebug() {
        if (debugSocket != null) try { debugSocket.close(); } catch (IOException ignored) { }
        debugSocket = null;
        debugStation = null;
        debugOpen = false;
        debugInbox = new ByteArrayOutputStream();
        debugLock.notifyAll();
    }

    /**
     * True while DeckUsbRelay listens on 127.0.0.1:20885: a laptop is (or can start) driving over the cable. Asked before every
     * packet, so it is one call to the system: a listening port cannot be bound again. (Until version 5 this read /proc/net/tcp,
     * which keeps every connection of the last minute. On a Control Hub that took over a second once tuning ran, 2026-12-22, and
     * the Driver Station's link was lost.)
     */
    static boolean usbRelayUp() {
        try (Socket probe = new Socket()) {
            probe.setReuseAddress(true);
            probe.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), relayPort));
            return false;
        } catch (BindException e) {
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private static void receive(DatagramSocket u) {
        byte[] buffer = new byte[65535];
        DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
        while (!u.isClosed()) {
            try {
                packet.setLength(buffer.length);
                u.receive(packet);
                byte[] p = new byte[packet.getLength()];
                System.arraycopy(buffer, 0, p, 0, p.length);
                LinkedBlockingQueue<byte[]> in;
                synchronized (lock) { in = u == udp ? inbox : null; }
                // Oldest first out when the station is slow: Robocol is sent again, a stale answer is worth less.
                if (in != null) while (!in.offer(p)) in.poll();
            } catch (SocketTimeoutException ignored) {
                // Checked below.
            } catch (IOException e) {
                break;
            }
            synchronized (lock) {
                if (u != udp) { u.close(); break; }
                if (System.currentTimeMillis() - polled >= dropMs) drop();
            }
        }
    }

    private static void drop() {
        if (udp != null) udp.close();
        udp = null;
        station = null;
        inbox.clear();
    }

    /** Where the Robot Controller listens: 192.168.43.1 on a Control Hub, else this device's first network address (as DeckUsbRelay). */
    private static InetAddress controllerAddress() throws IOException {
        InetAddress first = null;
        for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (!n.isUp() || n.isLoopback()) continue;
            for (InetAddress a : Collections.list(n.getInetAddresses())) {
                if (!(a instanceof Inet4Address)) continue;
                if ("192.168.43.1".equals(a.getHostAddress())) return a;
                if (first == null) first = a;
            }
        }
        return first != null ? first : InetAddress.getByName("192.168.43.1");
    }

    private static NanoHTTPD.Response.Status status(int code) {
        for (NanoHTTPD.Response.Status s : NanoHTTPD.Response.Status.values()) if (s.getRequestStatus() == code) return s;
        return NanoHTTPD.Response.Status.INTERNAL_ERROR;
    }

    private static NanoHTTPD.Response text(NanoHTTPD.Response.Status status, String text) {
        return NanoHTTPD.newFixedLengthResponse(status, "text/plain; charset=utf-8", text);
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] b = new byte[8192];
        for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
        in.close();
        return out.toByteArray();
    }
}
