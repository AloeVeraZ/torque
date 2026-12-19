import android.content.Context;

import com.qualcomm.robotcore.util.WebHandlerManager;

import org.firstinspires.ftc.ftccommon.external.WebHandlerRegistrar;
import org.firstinspires.ftc.robotcore.internal.webserver.WebHandler;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.FileReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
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
 * is UDP. It adds three routes to the RC's own web server on port 8080 and nothing else:
 *   /torque/ping     answers, so the website knows the link is here.
 *   /torque/rc       passes one request to this RC's own pages, only those in RC_PATHS (rcInfo, Blocks' hardware list,
 *                    OnBot Java's files and builds). Saving or deleting a file there WRITES ON THE ROBOT. Network settings
 *                    and APK uploads are never passed.
 *   /torque/robocol  passes Robocol packets (2-byte length, then the packet) between one website and the RC, as
 *                    src/usb-relay/DeckUsbRelay.java does over the cable. THIS CAN MOVE THE ROBOT: a Driver Station drives
 *                    through Robocol. Only the website's own packets go out, so when it stops polling the RC hears nothing,
 *                    and its own lost-Driver-Station stop applies; after DROP_MS without a poll the station is dropped.
 * Every reply names only Torque's origins (ORIGINS) for CORS, and a request from any other site is refused before it does
 * anything, because a browser sends a simple POST whatever the reply says. A device on the hub's network can already do all
 * of this directly; the link only lets Torque's own pages do it from a browser.
 *
 * Torque puts this file on with OnBot Java and builds it; the RC app reads @WebHandlerRegistrar when it starts, so it needs a
 * restart. Do not put it on before TorqueLinkProbe.java has answered on a real hub: OnBot Java builds every file together,
 * so one that does not build takes the team's op modes off the robot too. The two both answer /torque/ping, so only one is on at a time.
 *
 * No package, nested or anonymous class: Sinister crashes the Robot Controller on an OnBot Java class in a package
 * (see TorqueDebug.java).
 */
public class TorqueLink implements WebHandler {
    static final String[] ORIGINS = {"https://aloeveraz.github.io", "http://127.0.0.1:8787", "http://localhost:8787"};
    static final String[] RC_PATHS = {"/js/rcInfo.json", "/hardware", "/java/file/get", "/java/file/save", "/java/file/delete",
            "/java/build/status", "/java/build/start", "/java/build/log"};
    static final int ROBOCOL_PORT = 20884, HOLD_MS = 200, QUEUE = 256, MAX_RC_BODY = 4 << 20, MAX_PACKETS = 1 << 16;
    static final java.util.concurrent.Semaphore BODIES = new java.util.concurrent.Semaphore(2);
    // The tests point these at a stand-in Robot Controller on this computer's loopback.
    static int dropMs = 3000, localPort = ROBOCOL_PORT;
    static InetSocketAddress controller;
    // Where a listening USB relay (src/usb-relay/DeckUsbRelay.java, TCP 20885 = :5195) shows; the tests point it at a file.
    static String[] relayTables = {"/proc/net/tcp", "/proc/net/tcp6"};

    private static final Object lock = new Object();
    private static String station;
    private static long polled;
    private static DatagramSocket udp;
    private static LinkedBlockingQueue<byte[]> inbox = new LinkedBlockingQueue<>(QUEUE);

    @WebHandlerRegistrar
    public static void attachWebServer(Context context, WebHandlerManager manager) {
        TorqueLink link = new TorqueLink();
        for (String route : new String[]{"/torque/ping", "/torque/rc", "/torque/robocol"}) manager.register(route, link);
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
        // Torque's pages always send an Origin (their requests are cross-site). One without it is an <img>, a navigation or a
        // DNS-rebound page, so only /torque/ping, which the website also asks over the USB cable, answers it.
        if (origin == null ? !"/torque/ping".equals(session.getUri()) : !allowedOrigin(origin)) r = text(NanoHTTPD.Response.Status.FORBIDDEN, "Only Torque's own pages can use this link.");
        else if (session.getMethod() == NanoHTTPD.Method.OPTIONS) {
            r = text(NanoHTTPD.Response.Status.NO_CONTENT, "");
            r.addHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            r.addHeader("Access-Control-Allow-Headers", "Content-Type");
            r.addHeader("Access-Control-Allow-Private-Network", "true");
        } else r = route(session);
        if (origin != null && allowedOrigin(origin)) r.addHeader("Access-Control-Allow-Origin", origin);
        r.addHeader("Vary", "Origin");
        r.addHeader("Cache-Control", "no-store");
        // A refusal leaves the body unread, and the server would read it as the next request: every reply ends the connection.
        r.closeConnection(true);
        return r;
    }

    private NanoHTTPD.Response route(NanoHTTPD.IHTTPSession session) throws IOException {
        String uri = session.getUri();
        NanoHTTPD.Method method = session.getMethod();
        // The version, so the website replaces an older link (web/wifi-link.js LINK_VERSION). 2: Origin required, two bodies at once.
        if ("/torque/ping".equals(uri)) return text(NanoHTTPD.Response.Status.OK, "{\"torque\":2}");
        if (method != NanoHTTPD.Method.GET && method != NanoHTTPD.Method.POST) return text(NanoHTTPD.Response.Status.METHOD_NOT_ALLOWED, "Use GET or POST.");
        String length = session.getHeaders().get("content-length");
        int size;
        try { size = length == null ? 0 : Integer.parseInt(length.trim()); } catch (NumberFormatException e) { return text(NanoHTTPD.Response.Status.BAD_REQUEST, "Bad length."); }
        if (size < 0 || size > ("/torque/rc".equals(uri) ? MAX_RC_BODY : MAX_PACKETS)) return text(NanoHTTPD.Response.Status.BAD_REQUEST, "Too long.");
        // Each body is held in the Robot Controller app's memory, so only two large ones at once: many could stop the robot.
        boolean held = "/torque/rc".equals(uri) && size > 0;
        if (held && !BODIES.tryAcquire()) return text(NanoHTTPD.Response.Status.CONFLICT, "Torque's link is busy with another save. Try again.");
        try {
            byte[] body = new byte[size];
            new DataInputStream(session.getInputStream()).readFully(body);
            String path = session.getParms().get("path");
            if ("/torque/rc".equals(uri)) return allowedPath(path) ? rc(method.name(), path, body) : text(NanoHTTPD.Response.Status.FORBIDDEN, "Torque's link does not pass that page.");
            return robocol(session.getParms().get("s"), body);
        } finally {
            if (held) BODIES.release();
        }
    }

    // Passes one request to this RC's own pages. Through /java/file/save and /java/file/delete it WRITES ON THE ROBOT.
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
                u.setReuseAddress(true);
                u.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), localPort));
                u.setSoTimeout(500);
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

    /** True while DeckUsbRelay listens on 127.0.0.1:20885: a laptop is (or can start) driving over the cable. */
    static boolean usbRelayUp() {
        for (String table : relayTables) {
            try (BufferedReader r = new BufferedReader(new FileReader(table))) {
                for (String line; (line = r.readLine()) != null; ) {
                    String[] f = line.trim().split("\\s+");
                    if (f.length > 3 && f[1].endsWith(":5195") && "0A".equalsIgnoreCase(f[3])) return true;
                }
            } catch (IOException ignored) {
                // shortcut: an unreadable table counts as no relay (a newer Android may hide /proc/net from apps); then only the relay's own check would stop two stations.
            }
        }
        return false;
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
