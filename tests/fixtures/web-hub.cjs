'use strict';
// A simulated Control Hub that a real browser can reach the way the website reaches a robot over Wi-Fi: the REAL
// src/onbot/TorqueLink.java (read from disk and compiled at start) behind a small HTTP server on host:port, in front of the
// repository's robot simulators (tools/ftc-sim.cjs): Robocol on a loopback UDP port, OnBot Java with rcInfo and Blocks'
// hardware list for /torque/rc, and Torque Debug's TCP port. Loopback only; no real device is ever reached.
//   node tests/fixtures/web-hub.cjs [port]   then type 127.0.0.1 as the robot address on http://127.0.0.1:8787/torque/
// The website always asks port 8080, so a browser session needs the default port.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),net=require('node:net'),dgram=require('node:dgram'),{spawn,execFileSync}=require('node:child_process');
const root=path.join(__dirname,'../..'),bin=n=>path.join(root,'sim-runtime/java/bin',process.platform==='win32'?n+'.exe':n);
const Sim=require('../../tools/ftc-sim.cjs'),RobotConfig=require('../../ui/ftc/robot-config.js'),{debugSource,DEBUG_FILE}=require('../../src/robot-link.cjs');

// Stand-ins for the SDK's web server classes: these mirror tests/torque-link.test.cjs STUBS (keep the two alike).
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
}`};

// The Robot Controller's web server, as NanoHTTPD serves it: one thread per request (a held poll and a write overlap), each
// request made an IHTTPSession and passed to the route's WebHandler; the RC's own pages in RC_PATHS answered as the RC would
// (no CORS); anything else 404. The simulator's JDK has no jdk.httpserver module, so this reads HTTP/1.1 off a ServerSocket.
// TorqueLink.rc always asks http://127.0.0.1:8080: a ProxySelector sends that to the fixture's stand-in pages instead.
// args: host port robocolPort debugPort pagesPort
const MAIN=`import fi.iki.elonen.NanoHTTPD;
import org.firstinspires.ftc.robotcore.internal.webserver.WebHandler;
import java.io.*; import java.net.*; import java.nio.charset.StandardCharsets; import java.util.*; import java.util.concurrent.*;
public class WebHub {
  static com.qualcomm.robotcore.util.WebHandlerManager manager = new com.qualcomm.robotcore.util.WebHandlerManager();
  public static void main(String[] a) throws Exception {
    TorqueLink.controller = new InetSocketAddress(InetAddress.getByName("127.0.0.1"), Integer.parseInt(a[2]));
    TorqueLink.localPort = 0; TorqueLink.debugPort = Integer.parseInt(a[3]); TorqueLink.relayPort = 0;
    Proxy pages = new Proxy(Proxy.Type.HTTP, new InetSocketAddress(InetAddress.getByName("127.0.0.1"), Integer.parseInt(a[4])));
    ProxySelector.setDefault(new ProxySelector() {
      public List<Proxy> select(URI u) { return Collections.singletonList("127.0.0.1".equals(u.getHost()) && u.getPort() == 8080 ? pages : Proxy.NO_PROXY); }
      public void connectFailed(URI u, SocketAddress s, IOException e) {} });
    TorqueLink.attachWebServer(null, manager);
    ServerSocket server = new ServerSocket(); server.setReuseAddress(true);
    server.bind(new InetSocketAddress(InetAddress.getByName(a[0]), Integer.parseInt(a[1])), 64);
    ExecutorService pool = Executors.newCachedThreadPool(r -> { Thread t = new Thread(r, "request"); t.setDaemon(true); return t; });
    // Ends with the Node process that started it, however that ends.
    Thread watch = new Thread(() -> { try { while (System.in.read() >= 0) {} } catch (IOException e) {} System.exit(0); }); watch.setDaemon(true); watch.start();
    System.out.println("listening " + server.getLocalPort()); System.out.flush();
    while (true) { Socket s = server.accept(); pool.submit(() -> serve(s)); }
  }
  static String line(InputStream in) throws IOException {
    ByteArrayOutputStream b = new ByteArrayOutputStream();
    for (int c; (c = in.read()) >= 0; ) { if (c == '\\n') return b.toString("ISO-8859-1").replaceAll("\\r$", ""); if (b.size() > 16384) throw new IOException("line too long"); b.write(c); }
    return b.size() > 0 ? b.toString("ISO-8859-1") : null;
  }
  static String dec(String s) { try { return URLDecoder.decode(s, "UTF-8"); } catch (Exception e) { return s; } }
  static NanoHTTPD.Response text(NanoHTTPD.Response.Status s, String t) { return NanoHTTPD.newFixedLengthResponse(s, "text/plain; charset=utf-8", t); }
  static void serve(Socket s) {
    try (Socket sock = s) {
      sock.setSoTimeout(30000);
      InputStream in = new BufferedInputStream(sock.getInputStream());
      while (true) {
      String request = line(in); if (request == null) return;
      String[] r = request.split(" "); if (r.length < 3) return;
      Map<String, String> headers = new HashMap<>();
      for (String l; (l = line(in)) != null && !l.isEmpty(); ) { int c = l.indexOf(':'); if (c > 0) headers.put(l.substring(0, c).trim().toLowerCase(Locale.ROOT), l.substring(c + 1).trim()); }
      String target = r[1]; int q = target.indexOf('?'); String uri = q < 0 ? target : target.substring(0, q);
      Map<String, String> parms = new HashMap<>();
      if (q >= 0) for (String kv : target.substring(q + 1).split("&")) { if (kv.isEmpty()) continue; int e = kv.indexOf('='); parms.put(dec(e < 0 ? kv : kv.substring(0, e)), e < 0 ? "" : dec(kv.substring(e + 1))); }
      NanoHTTPD.Method method = null; try { method = NanoHTTPD.Method.valueOf(r[0]); } catch (IllegalArgumentException e) { }
      final NanoHTTPD.Method m = method;
      NanoHTTPD.IHTTPSession session = new NanoHTTPD.IHTTPSession() {
        public Map<String, String> getHeaders() { return headers; } public NanoHTTPD.Method getMethod() { return m; } public String getUri() { return uri; }
        public Map<String, String> getParms() { return parms; } public InputStream getInputStream() { return in; } };
      WebHandler handler = manager.routes.get(uri);
      NanoHTTPD.Response res;
      if (headers.containsKey("transfer-encoding")) res = text(NanoHTTPD.Response.Status.BAD_REQUEST, "Send a Content-Length.");
      else if (m == null) res = text(NanoHTTPD.Response.Status.METHOD_NOT_ALLOWED, "Method not allowed.");
      else if (handler != null) res = handler.getResponse(session);
      else if (TorqueLink.allowedPath(target) && (m == NanoHTTPD.Method.GET || m == NanoHTTPD.Method.POST)) {
        int n = Integer.parseInt(headers.getOrDefault("content-length", "0").trim()); byte[] body = new byte[n]; new DataInputStream(in).readFully(body);
        res = TorqueLink.rc(m.name(), target, body);
      } else res = text(NanoHTTPD.Response.Status.NOT_FOUND, "Not Found");
      byte[] data = res.data == null ? new byte[0] : res.data;
      StringBuilder h = new StringBuilder("HTTP/1.1 " + res.status.getRequestStatus() + " " + (res.status instanceof Enum ? ((Enum<?>) res.status).name().replace('_', ' ') : "Status") + "\\r\\n");
      if (res.type != null) h.append("Content-Type: ").append(res.type).append("\\r\\n");
      h.append("Content-Length: ").append(data.length).append("\\r\\n");
      for (Map.Entry<String, String> e : res.headers.entrySet()) h.append(e.getKey()).append(": ").append(e.getValue()).append("\\r\\n");
      boolean reuse = handler != null && !res.closed && !headers.containsKey("transfer-encoding") && m == NanoHTTPD.Method.POST && !"close".equalsIgnoreCase(headers.get("connection"));
      h.append("Connection: ").append(reuse ? "keep-alive" : "close").append("\\r\\n\\r\\n");
      OutputStream out = sock.getOutputStream(); out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1)); out.write(data); out.flush();
      if (!reuse) return;
      }
    } catch (Exception e) {
      // A browser that went away mid-request: nothing to answer.
    }
  }
}`;

const listen=(server,port,host)=>new Promise((ok,fail)=>{server.once('error',fail);server.listen(port,host,()=>ok(server.address().port));});
const freePort=async()=>{const s=net.createServer(),port=await listen(s,0,'127.0.0.1');await new Promise(r=>s.close(r));return port;};

// rcInfo.json as a Control Hub's Robot Controller (FTC SDK 11/12) answers it, its Wi-Fi password too; the versions and name are the
// simulator's (tools/ftc-sim.cjs).
const PASSPHRASE='sim-hub-pass';
const rcInfo=sim=>({deviceName:'9999-C-RC',networkName:'9999-C-RC',passphrase:PASSPHRASE,isREVControlHub:true,activeConfigName:sim.active,rcVersion:'11.0',sdkVersion:'11.0',
  chOsVersion:'1.1.6',serialNumber:'(simulated)',appUpdateRequiresReboot:false,
  revHubNamesAndVersions:[{moduleAddress:173,name:'Control Hub',parentSerial:'(embedded)',revProductNumber:3215698,imuType:'BHI260AP'},{moduleAddress:2,name:'Expansion Hub 2',parentSerial:'(embedded)',revProductNumber:3215698,imuType:'none'}]});
// Blocks' hardware list (/hardware): "<name>As<Type>" for each device of the active configuration.
const TYPES={motor:'DcMotor',servo:'Servo',digital:'DigitalChannel',analog:'AnalogInput'};
function hardware(sim){const xml=sim.configurations.find(c=>c.name===sim.active)?.xml;const devices=xml?RobotConfig.parse(xml).devices:[];
  const ids=devices.map(d=>`${d.name}As${TYPES[RobotConfig.familyOfTag(d.tag)]||(d.tag==='goBILDAPinpoint'?'GoBildaPinpointDriver':/Imu/i.test(d.tag)?'IMU':d.tag)}`);
  return `var allHardwareIdentifiers = [${ids.map(i=>`'${i}'`).join(', ')}];\n`;}

// The RC's own pages behind /torque/rc: rcInfo and /hardware here, OnBot Java's file delete (startOnBotJava has none), Manage's Wi-Fi
// settings (each form kept in network, never applied), the rest to startOnBotJava.
function pagesServer(sim,onbot,network){
  return http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1:8080'),send=(status,text,type='text/plain')=>{res.writeHead(status,{'Content-Type':type});res.end(text);};
    if(url.pathname==='/js/rcInfo.json')return send(200,JSON.stringify(rcInfo(sim)),'application/json');
    if(url.pathname==='/hardware')return send(200,hardware(sim),'application/javascript');
    if(url.pathname==='/changeNetworkSettings'&&req.method==='POST'){let body='';for await(const c of req)body+=c;network.push(Object.fromEntries(new URLSearchParams(body)));return send(200,'');}
    if(url.pathname==='/java/file/delete'&&req.method==='POST'){let body='';for await(const c of req)body+=c;let list=null;try{list=JSON.parse(new URLSearchParams(body).get('delete'));}catch{}
      if(!Array.isArray(list))return send(400,'{"success":"false"}','application/json');for(const f of list)onbot.files.delete(f);return send(200,'{"success":"true"}','application/json');}
    const up=http.request({host:'127.0.0.1',port:onbot.port,method:req.method,path:url.pathname+url.search,headers:{...req.headers,host:'127.0.0.1:8080'}},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res);});
    up.on('error',()=>res.destroy());req.pipe(up);
  });
}

async function startWebHub({port=8080,host='127.0.0.1',torqueDebug=true}={}){
  if(!fs.existsSync(bin('javac')))throw Object.assign(Error('The simulator’s JDK (sim-runtime/java) is not built here.'),{code:'NO_JDK'});
  const stops=[],close=async()=>{for(const stop of stops.splice(0).reverse())await Promise.resolve().then(stop).catch(()=>{});};
  try{
    // Robocol: the simulator's Robot Controller on a loopback UDP port of its own, answering whoever wrote last (the helper's socket).
    // Not startUdpRobot: it needs the SDK port on its own loopback address, which some hosts (macOS) do not have.
    const udp=dgram.createSocket('udp4');await new Promise((ok,fail)=>{udp.once('error',fail);udp.bind(0,'127.0.0.1',ok);});
    let station=null;const sim=new Sim.SimController({send:bytes=>{if(station)udp.send(bytes,station.port,station.address);}}).start();
    udp.on('message',(msg,from)=>{station=from;sim.receive(new Uint8Array(msg.buffer,msg.byteOffset,msg.length));});
    stops.push(()=>{sim.stop();return new Promise(r=>udp.close(r));});
    const robot={sim,port:udp.address().port};
    // OnBot Java; its op modes join the robot's list after each build, as a real one's do. Builds always succeed (no compiler).
    const built=Sim.listBuilt(sim),onbot=await Sim.startOnBotJava({address:'127.0.0.1',port:0,built});stops.push(onbot.close);
    // Today's Torque Debug, saved and built, as the website itself would put it on (src/robot-link.cjs debugSource, the same text as web/own.js).
    if(torqueDebug){onbot.files.set('/src/'+DEBUG_FILE,debugSource());built(Object.fromEntries(onbot.files));}
    const debugPort=await freePort(),debug={...await Sim.startDebugServer({address:'127.0.0.1',sim,port:debugPort}),port:debugPort};stops.push(debug.close);
    const network=[],pages=pagesServer(sim,onbot,network),pagesPort=await listen(pages,0,'127.0.0.1');stops.push(()=>new Promise(r=>pages.close(()=>r())));
    // The real TorqueLink.java, compiled fresh with the stand-ins and the server above.
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'torque-web-hub-'));stops.push(()=>fs.rmSync(dir,{recursive:true,force:true}));
    for(const [f,src] of Object.entries({...STUBS,'WebHub.java':MAIN})){fs.mkdirSync(path.dirname(path.join(dir,f)),{recursive:true});fs.writeFileSync(path.join(dir,f),src);}
    try{execFileSync(bin('javac'),['-nowarn','-proc:none','-sourcepath',[dir,path.join(root,'src/onbot')].join(path.delimiter),'-d',path.join(dir,'out'),path.join(dir,'WebHub.java')],{stdio:'pipe'});}
    catch(e){throw Error('TorqueLink.java does not compile: '+String(e.stderr||e.message).slice(0,1500));}
    const java=spawn(bin('java'),['-cp',path.join(dir,'out'),'WebHub',host,String(port),String(robot.port),String(debug.port),String(pagesPort)],{stdio:['pipe','pipe','pipe'],windowsHide:true});
    stops.push(()=>new Promise(r=>{if(java.exitCode!==null)return r();java.once('exit',()=>r());java.stdin.end();setTimeout(()=>java.kill(),1000);}));
    const actual=await new Promise((ok,fail)=>{let out='',err='';
      java.stdout.on('data',c=>{out+=c;const m=/listening (\d+)/.exec(out);if(m)ok(Number(m[1]));});java.stderr.on('data',c=>err+=c);
      java.once('exit',code=>fail(Error(`The simulated hub's server stopped (${code}) before listening on ${host}:${port}: ${err.trim().split('\n').slice(0,3).join(' ')}`)));});
    java.stderr.resume();
    return {url:`http://${host}:${actual}`,port:actual,host,close,robot,onbot,debug,network,passphrase:PASSPHRASE};
  }catch(e){await close();throw e;}
}
module.exports={startWebHub};

if(require.main===module){const port=Number(process.argv[2]||8080);
  startWebHub({port}).then(hub=>{
    console.log(`Simulated Control Hub with Torque's Wi-Fi link on ${hub.url}. On http://127.0.0.1:8787/torque/ type the robot address ${hub.host}${hub.port===8080?'':' (the website only asks port 8080)'}. Ctrl+C stops it.`);
    let closing=false;const stop=()=>{if(closing)return;closing=true;hub.close().then(()=>process.exit(0));};
    process.on('SIGINT',stop);process.on('SIGTERM',stop);
  }).catch(e=>{console.error(e.message);process.exit(1);});}
