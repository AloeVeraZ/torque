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
    public enum Status implements IStatus { OK(200), NO_CONTENT(204), BAD_REQUEST(400), FORBIDDEN(403), NOT_FOUND(404), METHOD_NOT_ALLOWED(405), CONFLICT(409), INTERNAL_ERROR(500); final int c; Status(int c) { this.c = c; } public int getRequestStatus() { return c; } }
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
    say("network", ask("POST", "/torque/rc", site, "path", "/changeNetworkSettings", "name=x".getBytes()));
    DatagramSocket rc = new DatagramSocket(0, InetAddress.getByName("127.0.0.1")); rc.setSoTimeout(2000);
    TorqueLink.controller = (InetSocketAddress) rc.getLocalSocketAddress(); TorqueLink.localPort = 0; TorqueLink.dropMs = 400; TorqueLink.relayTables = new String[]{a[2]};
    say("foreign", ask("POST", "/torque/robocol", "https://example.com", "s", "evil", frame("go")));
    say("nameless", ask("POST", "/torque/robocol", site, null, null, new byte[0]));
    say("send", ask("POST", "/torque/robocol", site, "s", "A", frame("hi")));
    DatagramPacket got = new DatagramPacket(new byte[100], 100); rc.receive(got);
    System.out.println("rc " + new String(got.getData(), 0, got.getLength()));
    rc.send(new DatagramPacket("yo".getBytes(), 2, got.getSocketAddress()));
    say("poll", ask("POST", "/torque/robocol", site, "s", "A", new byte[0]));
    say("other", ask("POST", "/torque/robocol", site, "s", "B", new byte[0]));
    Thread.sleep(900);
    say("after", ask("POST", "/torque/robocol", site, "s", "B", new byte[0]));
    java.nio.file.Files.write(java.nio.file.Paths.get(a[2]), "   0: 0100007F:5195 00000000:0000 0A 00000000:00000000 00:00000000 00000000  2000 0 1 1\\n".getBytes(), java.nio.file.StandardOpenOption.APPEND);
    say("usb", ask("POST", "/torque/robocol", site, "s", "B", new byte[0]));
    rc.close(); System.exit(0);
  }
}`};

const strip=s=>s.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g,'');
test('the link and its probe have no package, nested or anonymous class, and say what they do on the robot',()=>{
  for(const file of ['TorqueLink.java','TorqueLinkProbe.java']){const text=fs.readFileSync(path.join(root,'src/onbot',file),'utf8'),code=strip(text);
    assert.doesNotMatch(code,/^package /m,file+': Sinister crashes the Robot Controller on an OnBot Java class in a package');
    assert.deepEqual([...code.matchAll(/^[ \t]+(?:(?:public|private|protected|static|final|abstract)\s+)*(?:class|interface|enum)\s+\w+/gm)],[],file+': nor a nested class');
    assert.doesNotMatch(code,/new\s+\w+(?:<[^>]*>)?\([^)]*\)\s*\{/,file+': nor an anonymous one');
    assert.match(text,/@WebHandlerRegistrar\s+public static void attachWebServer\(Context context, WebHandlerManager manager\)/);}
  const link=fs.readFileSync(path.join(root,'src/onbot/TorqueLink.java'),'utf8');
  assert.match(link,/THIS CAN MOVE THE ROBOT/);assert.match(link,/WRITES ON THE ROBOT/);
  assert.match(fs.readFileSync(path.join(root,'src/onbot/TorqueLinkProbe.java'),'utf8'),/WRITES AND BUILDS ON THE ROBOT/);
});

test('the link passes only Torque’s pages and origins, and one station’s Robocol, dropped when it stops polling',t=>{
  if(!fs.existsSync(bin('javac')))return t.skip('the simulator’s JDK is not built here');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-link-'));
  try{for(const [f,src] of Object.entries(STUBS)){fs.mkdirSync(path.dirname(path.join(dir,f)),{recursive:true});fs.writeFileSync(path.join(dir,f),src);}
    try{execFileSync(bin('javac'),['-nowarn','-proc:none','-sourcepath',[dir,path.join(root,'src/onbot')].join(path.delimiter),'-d',path.join(dir,'out'),path.join(dir,'Check.java'),path.join(root,'src/onbot/TorqueLinkProbe.java')],{stdio:'pipe'});}
    catch(e){assert.fail('the Java does not compile: '+String(e.stderr||e.message).slice(0,1500));}
    const paths=['/js/rcInfo.json','/hardware','/java/file/get?f=/src/A.java','/java/file/save?f=/src/A.java','/java/build/start','/changeNetworkSettings','/java/file/save/../x','/java/file/getx','//evil/hardware','/hardware#x','/hardware\\x','/hardware\tx','/hardware?x=1%0d','http://x/hardware','/java/upload','/java/file/delete'];
    const origins=['https://aloeveraz.github.io','http://127.0.0.1:8787','http://localhost:8787','https://aloeveraz.github.io.evil.com','http://localhost:8788','null','https://example.com'];
    // The relay's port in /proc/net/tcp: connected (01) is not the relay listening, so the Wi-Fi station may still drive.
    const tcp=path.join(dir,'tcp');fs.writeFileSync(tcp,'  sl  local_address rem_address   st\n   1: 0100007F:5195 0100007F:A000 01 00000000:00000000 00:00000000 00000000  2000 0 2 1\n');
    const out=execFileSync(bin('java'),['-cp',path.join(dir,'out'),'Check',paths.join(','),origins.join(','),tcp],{encoding:'utf8',timeout:20000}).trim().split(/\r?\n/).map(l=>l.split(' '));
    const said=Object.fromEntries(out.filter(l=>!['path','origin'].includes(l[0])).map(l=>[l[0],l.slice(1)]));
    assert.equal(said.routes.join(' '),'[/torque/ping, /torque/rc, /torque/robocol]');
    const ok=Object.fromEntries(out.filter(l=>l[0]==='path').map(l=>[l[1],l[2]==='true']));
    assert.deepEqual(paths.filter(p=>ok[p]),['/js/rcInfo.json','/hardware','/java/file/get?f=/src/A.java','/java/file/save?f=/src/A.java','/java/build/start','/hardware?x=1%0d','/java/file/delete'],'an encoded character in the query is the page’s business, a raw one is refused');
    assert.deepEqual(out.filter(l=>l[0]==='origin'&&l[2]==='true').map(l=>l[1]),origins.slice(0,3));
    const b=s=>Buffer.from(s,'base64');
    assert.deepEqual(said.ping.slice(0,2),['200','https://aloeveraz.github.io']);
    assert.equal(said.bareping[0],'200','ping answers with no Origin, as the website asks over the USB cable');
    assert.deepEqual([said.bare[0],said.barepoll[0]],['403','403'],'no Origin is an <img>, a navigation or a rebound page: refused');
    assert.deepEqual(said.closed,['true'],'a refusal ends the connection, so its unread body is never read as a request');
    assert.deepEqual(said.preflight.slice(0,3),['204','http://localhost:8787','true'],'a preflight is answered for Torque’s origins');
    assert.deepEqual(said.network.slice(0,2),['403','https://aloeveraz.github.io'],'network settings are never passed, and the refusal is readable');
    assert.deepEqual(said.foreign.slice(0,2),['403','-'],'another site is refused before anything is sent');
    assert.equal(said.nameless[0],'400');
    assert.equal(said.send[0],'200');assert.equal(said.rc[0],'hi','only the named station’s packet reached the Robot Controller, not the other site’s');
    assert.equal(said.poll[0],'200');assert.deepEqual([...b(said.poll[3])],[0,2,...Buffer.from('yo')],'the answer comes back framed');
    assert.equal(said.other[0],'409','a second station waits while the first is polling');
    assert.equal(said.after[0],'200','and takes over once the first has stopped');
    assert.deepEqual([said.usb[0],b(said.usb[3]).toString()],['409','The robot is in use over its USB cable.'],'no Wi-Fi station while the USB relay listens');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
