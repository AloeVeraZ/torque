'use strict';
// Torque's Wi-Fi link (src/onbot/TorqueLink.java) under the simulator's JDK, against stand-ins for the SDK's web server
// classes (checked against FTC SDK 12.0's own when it was written). The Robot Controller is a UDP socket on this computer's loopback.
require('./no-robot.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..'),bin=n=>path.join(root,'sim-runtime/java/bin',process.platform==='win32'?n+'.exe':n);

const STUBS={
  'android/content/Context.java':'package android.content; public abstract class Context {}',
  'com/qualcomm/robotcore/util/WebHandlerManager.java':'package com.qualcomm.robotcore.util; import org.firstinspires.ftc.robotcore.internal.webserver.WebHandler; public class WebHandlerManager { public java.util.Map<String, WebHandler> routes = new java.util.HashMap<>(); public void register(String c, WebHandler h) { routes.put(c, h); } }',
  'org/firstinspires/ftc/ftccommon/external/WebHandlerRegistrar.java':'package org.firstinspires.ftc.ftccommon.external; import java.lang.annotation.*; @Retention(RetentionPolicy.RUNTIME) @Target(ElementType.METHOD) public @interface WebHandlerRegistrar {}',
  'org/firstinspires/ftc/robotcore/internal/webserver/WebHandler.java':'package org.firstinspires.ftc.robotcore.internal.webserver; import fi.iki.elonen.NanoHTTPD; public interface WebHandler { NanoHTTPD.Response getResponse(NanoHTTPD.IHTTPSession s) throws java.io.IOException, NanoHTTPD.ResponseException; }',
  'fi/iki/elonen/NanoHTTPD.java':`package fi.iki.elonen; import java.io.*; import java.util.*;
public abstract class NanoHTTPD {
  public enum Method { GET, POST, PUT, OPTIONS }
  public static class ResponseException extends Exception {}
  public interface IHTTPSession { Map<String, String> getHeaders(); Method getMethod(); String getUri(); @Deprecated Map<String, String> getParms(); InputStream getInputStream(); }
  public static class Response { public interface IStatus { int getRequestStatus(); }
    public enum Status implements IStatus { OK(200), NO_CONTENT(204), BAD_REQUEST(400), FORBIDDEN(403), NOT_FOUND(404), METHOD_NOT_ALLOWED(405), CONFLICT(409), GONE(410), PAYLOAD_TOO_LARGE(413), INTERNAL_ERROR(500), SERVICE_UNAVAILABLE(503); final int c; Status(int c) { this.c = c; } public int getRequestStatus() { return c; } }
    public IStatus status; public String type; public byte[] data; public Map<String, String> headers = new LinkedHashMap<>();
    public boolean closed; public void closeConnection(boolean c) { closed = c; }
    public void addHeader(String k, String v) { headers.put(k, v); } }
  public static Response newFixedLengthResponse(Response.IStatus s, String t, String txt) { Response r = new Response(); r.status = s; r.type = t; r.data = txt.getBytes(java.nio.charset.StandardCharsets.UTF_8); return r; }
  public static Response newFixedLengthResponse(Response.IStatus s, String t, InputStream in, long n) { Response r = new Response(); r.status = s; r.type = t; try { r.data = in.readAllBytes(); } catch (IOException e) { throw new UncheckedIOException(e); } return r; }
}`,
  'Check.java':`import fi.iki.elonen.NanoHTTPD; import java.io.*; import java.net.*; import java.util.*;
class Ask implements NanoHTTPD.IHTTPSession {
  Map<String, String> h = new HashMap<>(), q = new HashMap<>(); NanoHTTPD.Method m; String uri; byte[] body;
  Ask(String m, String uri, String origin, byte[] body) { this.m = NanoHTTPD.Method.valueOf(m); this.uri = uri; this.body = body; if (origin != null) h.put("origin", origin); h.put("content-length", "" + body.length); }
  public Map<String, String> getHeaders() { return h; } public NanoHTTPD.Method getMethod() { return m; } public String getUri() { return uri; }
  public Map<String, String> getParms() { return q; } public InputStream getInputStream() { return new ByteArrayInputStream(body); }
}
public class Check {
  static com.qualcomm.robotcore.util.WebHandlerManager manager = new com.qualcomm.robotcore.util.WebHandlerManager();
  static NanoHTTPD.Response ask(String m, String uri, String origin, String k, String v, byte[] body) throws Exception {
    Ask a = new Ask(m, uri, origin, body); if (k != null) a.q.put(k, v); return manager.routes.get(uri).getResponse(a); }
  static void say(String name, NanoHTTPD.Response r) { System.out.println(name + " " + r.status.getRequestStatus() + " " + r.headers.getOrDefault("Access-Control-Allow-Origin", "-") + " " + r.headers.getOrDefault("Access-Control-Allow-Private-Network", "-") + " " + Base64.getEncoder().encodeToString(r.data)); }
  static byte[] frame(String s) { byte[] p = s.getBytes(); byte[] f = new byte[p.length + 2]; f[0] = (byte) (p.length >> 8); f[1] = (byte) p.length; System.arraycopy(p, 0, f, 2, p.length); return f; }
  public static void main(String[] a) throws Exception {
    TorqueLink.attachWebServer(null, manager);
    System.out.println("routes " + new TreeSet<>(manager.routes.keySet()));
    for (String p : a[0].split(",")) System.out.println("path " + p + " " + TorqueLink.allowedPath(p));
    for (String o : a[1].split(",")) System.out.println("origin " + o + " " + TorqueLink.allowedOrigin(o));
    String site = "https://aloeveraz.github.io";
    say("ping", ask("GET", "/torque/ping", site, null, null, new byte[0]));
    say("bareping", ask("GET", "/torque/ping", null, null, null, new byte[0]));
    say("bare", ask("GET", "/torque/rc", null, "path", "/java/build/start", new byte[0]));
    { NanoHTTPD.Response r = ask("GET", "/torque/rc", null, "path", "/java/build/start", new byte[0]); System.out.println("closed " + r.closed); }
    say("barepoll", ask("GET", "/torque/robocol", null, "s", "Z", new byte[0]));
    say("preflight", ask("OPTIONS", "/torque/robocol", "http://localhost:8787", null, null, new byte[0]));
    // The RC's pages (TorqueLink.rc asks 127.0.0.1:8080) are a stand-in that reads the request and hangs up without an answer.
    ServerSocket pages = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")); String[] heard = {""};
    Proxy toPages = new Proxy(Proxy.Type.HTTP, pages.getLocalSocketAddress());
    ProxySelector.setDefault(new ProxySelector() { public List<Proxy> select(URI u) { return Collections.singletonList(toPages); } public void connectFailed(URI u, SocketAddress s, IOException e) {} });
    Thread hear = new Thread(() -> { try (Socket s = pages.accept()) { BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream())); String first = in.readLine(); int n = 0;
      for (String l; (l = in.readLine()) != null && !l.isEmpty(); ) if (l.toLowerCase().startsWith("content-length:")) n = Integer.parseInt(l.substring(15).trim());
      char[] b = new char[n]; for (int i = 0; i < n; ) i += in.read(b, i, n - i); heard[0] = first.split(" ")[0] + " " + new URL(first.split(" ")[1]).getPath() + " " + new String(b); } catch (Exception e) { heard[0] = "failed " + e; } });
    hear.start();
    say("network", ask("POST", "/torque/rc", site, "path", "/changeNetworkSettings", "name=x&channelName=auto".getBytes()));
    hear.join(2000); pages.close(); System.out.println("pages " + heard[0].replace(' ', '|'));
    DatagramSocket rc = new DatagramSocket(0, InetAddress.getByName("127.0.0.1")); rc.setSoTimeout(2000);
    TorqueLink.controller = (InetSocketAddress) rc.getLocalSocketAddress(); TorqueLink.localPort = 0; TorqueLink.dropMs = 400; 
    // A connection that outlives the relay on its port (as adb's do) is not the relay listening, so the Wi-Fi station may still drive.
    ServerSocket relay = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")); TorqueLink.relayPort = relay.getLocalPort();
    Socket cable = new Socket(relay.getInetAddress(), relay.getLocalPort()), left = relay.accept(); relay.close();
    say("foreign", ask("POST", "/torque/robocol", "https://example.com", "s", "evil", frame("go")));
    say("nameless", ask("POST", "/torque/robocol", site, null, null, new byte[0]));
    NanoHTTPD.Response sent = ask("POST", "/torque/robocol", site, "s", "A", frame("hi"));
    say("send", sent);
    System.out.println("reuse " + !sent.closed);
    Ask oversized = new Ask("POST", "/torque/debug", site, new byte[4097]);
    System.out.println("oversizedClosed " + manager.routes.get(oversized.uri).getResponse(oversized).closed);
    DatagramPacket got = new DatagramPacket(new byte[100], 100); rc.receive(got);
    System.out.println("rc " + new String(got.getData(), 0, got.getLength()));
    rc.send(new DatagramPacket("yo".getBytes(), 2, got.getSocketAddress()));
    say("poll", ask("POST", "/torque/robocol", site, "s", "A", new byte[0]));
    say("other", ask("POST", "/torque/robocol", site, "s", "B", new byte[0]));
    Thread.sleep(900);
    say("after", ask("POST", "/torque/robocol", site, "s", "B", new byte[0]));
    relay = new ServerSocket(TorqueLink.relayPort, 1, InetAddress.getByName("127.0.0.1"));
    say("usb", ask("POST", "/torque/robocol", site, "s", "B", new byte[0]));
    debug(site);
    rc.close(); System.exit(0);
  }
  static long now() { return System.currentTimeMillis(); }
  static NanoHTTPD.Response dbg(String origin, String s, long c, byte[] body) throws Exception {
    Ask a = new Ask("POST", "/torque/debug", origin, body); a.q.put("s", s); a.q.put("c", "" + c); return manager.routes.get("/torque/debug").getResponse(a); }
  static void line(Socket s, String text) throws Exception { s.getOutputStream().write((text + "\\n").getBytes()); s.getOutputStream().flush(); }
  // A stand-in Torque Debug: a ServerSocket on this computer's loopback, as the op mode listens on 20886.
  static void debug(String site) throws Exception {
    InetAddress lo = InetAddress.getByName("127.0.0.1"); byte[] none = new byte[0];
    ServerSocket gone = new ServerSocket(0, 1, lo); TorqueLink.debugPort = gone.getLocalPort(); gone.close();
    say("dnone", dbg(site, "D", 1, none));
    ServerSocket op = new ServerSocket(0, 5, lo); TorqueLink.debugPort = op.getLocalPort();
    say("dbare", dbg(null, "D", 1, "P\\n".getBytes()));
    say("dforeign", dbg("https://example.com", "D", 1, "P\\n".getBytes()));
    op.setSoTimeout(300); try { op.accept(); System.out.println("dleak yes"); } catch (SocketTimeoutException e) { System.out.println("dleak no"); }
    op.setSoTimeout(3000);
    say("dfirst", dbg(site, "D", 1, none));
    Socket mode = op.accept(); mode.setSoTimeout(3000);
    BufferedReader r = new BufferedReader(new InputStreamReader(mode.getInputStream()));
    line(mode, "{\\"manifest\\":1}"); Thread.sleep(100);
    say("dpoll", dbg(site, "D", 1, none));
    long[] took = new long[1];
    Thread held = new Thread(() -> { long t = now(); try { say("dheld", dbg(site, "D", 1, none)); } catch (Exception e) { System.out.println("dheld 0"); } took[0] = now() - t; });
    held.start(); Thread.sleep(40);
    long t = now(); say("dwrite", dbg(site, "D", 1, "P\\n".getBytes())); long write = now() - t;
    System.out.println("dgot " + r.readLine());
    held.join(); System.out.println("dtook " + took[0] + " " + write);
    byte[] big = new byte[4097]; Arrays.fill(big, (byte) 'x');
    say("dbig", dbg(site, "D", 1, big));
    dbg(site, "D", 1, "Q\\n".getBytes()); System.out.println("dnext " + r.readLine());
    say("dother", dbg(site, "E", 1, none));
    // The op mode stops with a reading left unread: connection 2 of the same station never hears it.
    line(mode, "{\\"old\\":1}"); Thread.sleep(100); mode.close(); Thread.sleep(150);
    say("dfresh", dbg(site, "D", 2, none));
    Socket mode2 = op.accept(); mode2.setSoTimeout(3000); BufferedReader r2 = new BufferedReader(new InputStreamReader(mode2.getInputStream()));
    line(mode2, "{\\"manifest\\":2}"); Thread.sleep(100);
    say("dfresh2", dbg(site, "D", 2, none));
    // A late request of connection 1 hears 410, writes nothing and takes nothing from connection 2.
    line(mode2, "{\\"t\\":2}"); Thread.sleep(100);
    say("dlate", dbg(site, "D", 1, "X\\n".getBytes()));
    // A write takes none of Torque Debug's lines (link 4): only the poll does, so they come back in order.
    say("dkwrite", dbg(site, "D", 2, "Y\\n".getBytes())); System.out.println("dlategot " + r2.readLine());
    line(mode2, "{\\"t\\":3}"); Thread.sleep(100);
    say("dkept", dbg(site, "D", 2, none));
    // Opened again with a higher number while the op mode still listens: a fresh socket and a fresh first line.
    say("dre", dbg(site, "D", 3, none));
    Socket mode3 = op.accept(); mode3.setSoTimeout(3000);
    System.out.println("dreold " + mode2.getInputStream().read());
    line(mode3, "{\\"manifest\\":3}"); Thread.sleep(100);
    say("dre2", dbg(site, "D", 3, none));
    mode3.close(); Thread.sleep(150);
    say("dended", dbg(site, "D", 3, none));
    say("dended2", dbg(site, "D", 3, none));
    say("dagain", dbg(site, "D", 4, none));
    Socket again = op.accept(); again.setSoTimeout(3000); System.out.println("daccepted yes");
    t = now(); int end = again.getInputStream().read(); System.out.println("dsilent " + end + " " + (now() - t));
    // A new station once the old one is silent takes over with its own connection.
    say("dtake", dbg(site, "E", 1, none)); op.accept(); System.out.println("dtaken yes");
    op.close();
  }
}`};

const strip=s=>s.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g,'');
test('the link has no package, nested or anonymous class, and says what it does on the robot',()=>{
  for(const file of ['TorqueLink.java']){const text=fs.readFileSync(path.join(root,'src/onbot',file),'utf8'),code=strip(text);
    assert.doesNotMatch(code,/^package /m,file+': Sinister crashes the Robot Controller on an OnBot Java class in a package');
    assert.deepEqual([...code.matchAll(/^[ \t]+(?:(?:public|private|protected|static|final|abstract)\s+)*(?:class|interface|enum)\s+\w+/gm)],[],file+': nor a nested class');
    assert.doesNotMatch(code,/new\s+\w+(?:<[^>]*>)?\([^)]*\)\s*\{/,file+': nor an anonymous one');
    assert.match(text,/@WebHandlerRegistrar\s+public static void attachWebServer\(Context context, WebHandlerManager manager\)/);}
  const link=fs.readFileSync(path.join(root,'src/onbot/TorqueLink.java'),'utf8');
  assert.doesNotMatch(strip(link),/\/proc\//,'a list of every connection takes over a second to read on a Control Hub once tuning runs, and the robot is lost');
  assert.match(link,/THIS CAN MOVE THE ROBOT/);assert.match(link,/WRITES ON THE ROBOT/);
});

test('the link passes only Torque’s pages and origins, and one station’s Robocol, dropped when it stops polling',t=>{
  if(!fs.existsSync(bin('javac')))return t.skip('the simulator’s JDK is not built here');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-link-'));
  try{for(const [f,src] of Object.entries(STUBS)){fs.mkdirSync(path.dirname(path.join(dir,f)),{recursive:true});fs.writeFileSync(path.join(dir,f),src);}
    try{execFileSync(bin('javac'),['-nowarn','-proc:none','-sourcepath',[dir,path.join(root,'src/onbot')].join(path.delimiter),'-d',path.join(dir,'out'),path.join(dir,'Check.java')],{stdio:'pipe'});}
    catch(e){assert.fail('the Java does not compile: '+String(e.stderr||e.message).slice(0,1500));}
    const paths=['/js/rcInfo.json','/hardware','/java/file/get?f=/src/A.java','/java/file/save?f=/src/A.java','/java/build/start','/changeNetworkSettings','/java/file/save/../x','/java/file/getx','//evil/hardware','/hardware#x','/hardware\\x','/hardware\tx','/hardware?x=1%0d','http://x/hardware','/java/upload','/java/file/delete','/torque/wifi'];
    const origins=['https://aloeveraz.github.io','http://127.0.0.1:8787','http://localhost:8787','https://aloeveraz.github.io.evil.com','http://localhost:8788','null','https://example.com'];
    const out=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Check',paths.join(','),origins.join(',')],{encoding:'utf8',timeout:20000}).trim().split(/\r?\n/).map(l=>l.split(' '));
    const said=Object.fromEntries(out.filter(l=>!['path','origin'].includes(l[0])).map(l=>[l[0],l.slice(1)]));
    assert.equal(said.routes.join(' '),'[/torque/debug, /torque/ping, /torque/rc, /torque/robocol]');
    const ok=Object.fromEntries(out.filter(l=>l[0]==='path').map(l=>[l[1],l[2]==='true']));
    assert.deepEqual(paths.filter(p=>ok[p]),['/js/rcInfo.json','/hardware','/java/file/get?f=/src/A.java','/java/file/save?f=/src/A.java','/java/build/start','/changeNetworkSettings','/hardware?x=1%0d','/java/file/delete'],'an encoded character in the query is the page’s business, a raw one is refused');
    assert.equal(ok['/torque/wifi'],false,'the robot’s own Wi-Fi is changed over the USB cable only, never through the link');
    assert.deepEqual(out.filter(l=>l[0]==='origin'&&l[2]==='true').map(l=>l[1]),origins.slice(0,3));
    const b=s=>Buffer.from(s,'base64');
    assert.deepEqual(said.ping.slice(0,2),['200','https://aloeveraz.github.io']);assert.equal(b(said.ping[3]).toString(),'{"torque":6}');
    assert.equal(said.bareping[0],'200','ping answers with no Origin, as the website asks over the USB cable');
    assert.deepEqual([said.bare[0],said.barepoll[0]],['403','403'],'no Origin is an <img>, a navigation or a rebound page: refused');
    assert.deepEqual(said.reuse,['true'],'a fully consumed station write can reuse the socket');
    assert.deepEqual(said.oversizedClosed,['true'],'a rejected Debug body cannot become the next request');
    assert.deepEqual(said.closed,['true'],'a refusal ends the connection, so its unread body is never read as a request');
    assert.deepEqual(said.preflight.slice(0,3),['204','http://localhost:8787','true'],'a preflight is answered for Torque’s origins');
    assert.equal(said.pages[0],'POST|/changeNetworkSettings|name=x&channelName=auto','the Wi-Fi settings reach the RC as a form POST, as Manage sends them');
    assert.deepEqual(said.network.slice(0,2),['500','https://aloeveraz.github.io'],'an RC that hangs up is a readable 500, not a reply the website cannot read');
    assert.deepEqual(said.foreign.slice(0,2),['403','-'],'another site is refused before anything is sent');
    assert.equal(said.nameless[0],'400');
    assert.equal(said.send[0],'200');assert.equal(said.rc[0],'hi','only the named station’s packet reached the Robot Controller, not the other site’s');
    assert.equal(said.poll[0],'200');assert.deepEqual([...b(said.poll[3])],[0,2,...Buffer.from('yo')],'the answer comes back framed');
    assert.equal(said.other[0],'409','a second station waits while the first is polling');
    assert.equal(said.after[0],'200','and takes over once the first has stopped');
    assert.deepEqual([said.usb[0],b(said.usb[3]).toString()],['409','The robot is in use over its USB cable.'],'no Wi-Fi station while the USB relay listens');
    // Torque Debug's port
    assert.deepEqual([said.dnone[0],b(said.dnone[3]).toString()],['503','Torque Debug is not running on this robot.']);
    assert.deepEqual([said.dbare[0],said.dforeign[0],said.dleak[0]],['403','403','no'],'no Origin or another site: refused before connecting');
    assert.deepEqual([said.dfirst[0],said.dfirst[3]??''],['200',''],'the first poll connects and waits for a line');
    assert.deepEqual([said.dfirst[1],said.dfirst[2]],['https://aloeveraz.github.io','-']);
    assert.equal(b(said.dpoll[3]).toString(),'{"manifest":1}\n','the manifest comes back through a poll');
    assert.equal(said.dgot[0],'P','a body reaches Torque Debug');
    assert.deepEqual([said.dheld[0],said.dwrite[0]],['200','200']);
    assert.ok(Number(said.dtook[1])<120&&Number(said.dtook[0])>=150,'a write answers at once while a poll is held: '+said.dtook);
    assert.equal(said.dbig[0],'413');assert.equal(said.dnext[0],'Q','a body over 4 KB is not written');
    assert.deepEqual([said.dother[0],b(said.dother[3]).toString()],['409',"Another Torque is reading this robot's Torque Debug. Close it there, then try again."]);
    assert.deepEqual([said.dfresh[0],said.dfresh[3]??''],['200',''],'connection 2 never hears connection 1’s leftover reading');
    assert.equal(b(said.dfresh2[3]).toString(),'{"manifest":2}\n','its first bytes are the op mode’s new first line');
    assert.deepEqual([said.dlate[0],b(said.dlate[3]).toString()],['410','Torque Debug ended.'],'an older connection’s request is refused');
    assert.equal(said.dlategot[0],'Y','and wrote nothing: the newer connection’s write is the next line');
    assert.deepEqual([said.dkwrite[0],said.dkwrite[3]??''],['200',''],'a write answers with none of Torque Debug’s lines');
    assert.equal(b(said.dkept[3]).toString(),'{"t":2}\n{"t":3}\n','the newer connection lost nothing, and its poll reads the lines in order');
    assert.equal(said.dreold[0],'-1','a higher number closes the old socket');
    assert.equal(b(said.dre2[3]).toString(),'{"manifest":3}\n','and reads a fresh first line');
    assert.deepEqual([said.dended[0],b(said.dended[3]).toString(),said.dended2[0]],['410','Torque Debug ended.','410'],'an ended connection stays ended');
    assert.deepEqual([said.dagain[0],said.daccepted[0]],['200','yes'],'the next connection connects afresh');
    assert.equal(said.dsilent[0],'-1','a silent station’s connection is closed');assert.ok(Number(said.dsilent[1])<2000);
    assert.deepEqual([said.dtake[0],said.dtaken[0]],['200','yes']);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
