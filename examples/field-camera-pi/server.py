#!/usr/bin/env python3
"""Torque field camera: serves a USB webcam as MJPEG for Calibrate -> Field camera.

Standard library plus OpenCV (apt install python3-opencv). The Pi does not read tags.
"""
import argparse
import json
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

RETRY_SECONDS = 4


class Source:
    """Holds the latest JPEG. One capture thread feeds every client."""

    def __init__(self, args):
        self.args = args
        self.cond = threading.Condition()
        self.jpeg = None
        self.seq = 0
        self.ok = False
        self.error = "The camera has not started yet."
        self.width = args.width
        self.height = args.height
        self.fps_target = args.fps
        self.camera = args.camera
        self.fps = 0.0
        self.generation = 0      # bumped when settings change
        self.applied = 0         # generation the capture loop has acted on
        self.stop = False
        self.test_bytes = None
        if args.test_image:
            with open(args.test_image, "rb") as f:
                self.test_bytes = f.read()
            self.camera = "test image"

    def publish(self, jpeg):
        now = time.monotonic()
        with self.cond:
            if self.jpeg is not None and now > self.last:
                inst = 1.0 / (now - self.last)
                self.fps = inst if self.fps == 0 else self.fps * 0.9 + inst * 0.1
            self.last = now
            self.jpeg = jpeg
            self.seq += 1
            self.ok = True
            self.error = ""
            self.cond.notify_all()

    last = 0.0

    def fail(self, message):
        with self.cond:
            self.ok = False
            self.error = message
            self.fps = 0.0
            self.jpeg = None
            self.cond.notify_all()

    def status(self):
        with self.cond:
            return {
                "app": "torque-field-camera",
                "version": 1,
                "camera": self.camera if isinstance(self.camera, str) else str(self.camera),
                "width": self.width,
                "height": self.height,
                "fps": round(self.fps, 1),
                "ok": self.ok,
                "error": self.error,
            }

    def wait_frame(self, after_seq, timeout=2.0):
        with self.cond:
            self.cond.wait_for(lambda: self.seq != after_seq or self.stop, timeout)
            return self.jpeg, self.seq

    def apply_settings(self, width, height, fps, camera):
        with self.cond:
            self.width, self.height, self.fps_target = width, height, fps
            if not self.test_bytes:
                self.camera = camera
            self.generation += 1
            gen = self.generation
            self.cond.notify_all()
        deadline = time.monotonic() + 5
        with self.cond:
            while self.applied < gen and time.monotonic() < deadline:
                self.cond.wait(0.2)

    def run(self):
        if self.test_bytes:
            self.run_test()
        else:
            self.run_camera()

    def run_test(self):
        while not self.stop:
            with self.cond:
                self.applied = self.generation
                fps = max(1, self.fps_target)
            self.publish(self.test_bytes)
            time.sleep(1.0 / fps)

    def run_camera(self):
        try:
            import cv2
        except ImportError:
            self.fail("OpenCV is not installed. Run: sudo apt install python3-opencv")
            while not self.stop:
                time.sleep(RETRY_SECONDS)
            return
        while not self.stop:
            with self.cond:
                gen = self.generation
                index, w, h, fps = self.camera, self.width, self.height, self.fps_target
            cap = None
            try:
                cap = cv2.VideoCapture(index, cv2.CAP_V4L2)
                if not cap.isOpened():
                    raise RuntimeError("no camera")
                cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
                cap.set(cv2.CAP_PROP_FRAME_WIDTH, w)
                cap.set(cv2.CAP_PROP_FRAME_HEIGHT, h)
                cap.set(cv2.CAP_PROP_FPS, fps)
                cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
                with self.cond:
                    self.applied = gen
                    self.cond.notify_all()
                bad = 0
                size_set = False
                while not self.stop and gen == self.generation:
                    got, frame = cap.read()
                    if not got or frame is None:
                        bad += 1
                        if bad > 30:
                            raise RuntimeError("no frames")
                        time.sleep(0.05)
                        continue
                    bad = 0
                    if not size_set:
                        fh, fw = frame.shape[:2]
                        with self.cond:
                            self.width, self.height = fw, fh
                        size_set = True
                    okj, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, self.args.quality])
                    if okj:
                        self.publish(buf.tobytes())
            except Exception:
                self.fail("Torque cannot read camera %s. Check that the webcam is plugged into the Pi. "
                          "The Pi will keep trying." % (index,))
            finally:
                if cap is not None:
                    cap.release()
            with self.cond:
                self.applied = max(self.applied, gen)
                self.cond.notify_all()
                changed = gen != self.generation
            if not changed:
                for _ in range(RETRY_SECONDS * 5):
                    if self.stop or gen != self.generation:
                        break
                    time.sleep(0.2)


PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Torque field camera</title>
<style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#111;color:#eee}
main{max-width:1100px;margin:0 auto;padding:16px}
img{width:100%;height:auto;display:block;background:#000;border-radius:6px}
h1{font-size:1.4rem;margin:0 0 12px}
h2{font-size:1.1rem;margin:24px 0 6px}
code{background:#222;padding:2px 6px;border-radius:4px;font-size:1.05em}
.err{color:#ffb4a8}
</style></head><body><main>
<h1>Torque field camera</h1>
<img src="/stream.mjpg" alt="Live picture from the field camera">
<p id="state">Checking the camera.</p>
<h2>Address for Torque</h2>
<p>In Torque, open Calibrate → Field camera and type <code id="addr"></code> as the Pi's address.</p>
<h2>Aim the camera</h2>
<ol>
<li>Mount the camera high over the field.</li>
<li>Make sure all four corner tags and the robot are in the picture.</li>
<li>Avoid glare on the tags.</li>
</ol>
<script>
document.getElementById('addr').textContent = location.hostname + ' port ' + (location.port || '80');
async function tick(){
  var el = document.getElementById('state');
  try{
    var s = await (await fetch('/status.json')).json();
    if(s.ok){ el.className=''; el.textContent = 'Camera ' + s.camera + ' is sending ' + s.width + ' by ' + s.height + ' at ' + s.fps + ' frames per second.'; }
    else { el.className='err'; el.textContent = s.error || 'The camera is not sending a picture.'; }
  }catch(e){ el.className='err'; el.textContent = 'The Pi did not answer.'; }
}
tick(); setInterval(tick, 2000);
</script>
</main></body></html>
"""


def make_handler(source):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, fmt, *a):
            pass

        def _headers(self, code, ctype, length=None, extra=()):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            if length is not None:
                self.send_header("Content-Length", str(length))
            for k, v in extra:
                self.send_header(k, v)
            self.end_headers()

        def _send(self, code, ctype, body):
            self._headers(code, ctype, len(body))
            self.wfile.write(body)

        def _json(self, code, obj):
            self._send(code, "application/json", json.dumps(obj).encode())

        def do_OPTIONS(self):
            self._headers(204, "text/plain", 0, [
                ("Access-Control-Allow-Methods", "GET, POST, OPTIONS"),
                ("Access-Control-Allow-Headers", "Content-Type")])

        def do_GET(self):
            path = self.path.split("?", 1)[0]
            try:
                if path in ("/", "/index.html"):
                    self._send(200, "text/html; charset=utf-8", PAGE.encode())
                elif path == "/status.json":
                    self._json(200, source.status())
                elif path == "/snapshot.jpg":
                    jpeg, _ = source.wait_frame(-1, 3.0)
                    if jpeg is None:
                        self._json(503, source.status())
                    else:
                        self._send(200, "image/jpeg", jpeg)
                elif path == "/stream.mjpg":
                    self._stream()
                else:
                    self._json(404, {"error": "Not found."})
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, socket.timeout):
                self.close_connection = True

        def _stream(self):
            self.send_response(200)
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            seq = -1
            while not source.stop:
                jpeg, new_seq = source.wait_frame(seq, 5.0)
                if jpeg is None or new_seq == seq:
                    continue
                seq = new_seq
                self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                                 + str(len(jpeg)).encode() + b"\r\n\r\n" + jpeg + b"\r\n")
                self.wfile.flush()

        def do_POST(self):
            try:
                if self.path.split("?", 1)[0] != "/settings":
                    return self._json(404, {"error": "Not found."})
                n = int(self.headers.get("Content-Length") or 0)
                if n <= 0 or n > 4096:
                    return self._json(400, {"error": "Send a small JSON body."})
                try:
                    body = json.loads(self.rfile.read(n))
                    if not isinstance(body, dict):
                        raise ValueError
                except ValueError:
                    return self._json(400, {"error": "The body is not valid JSON."})
                cur = source.status()

                def num(key, lo, hi, default):
                    v = body.get(key, default)
                    if isinstance(v, bool) or not isinstance(v, int) or not lo <= v <= hi:
                        raise ValueError("%s must be a whole number from %d to %d." % (key, lo, hi))
                    return v
                try:
                    w = num("width", 160, 4096, cur["width"])
                    h = num("height", 120, 2160, cur["height"])
                    f = num("fps", 1, 60, source.fps_target)
                    c = num("camera", 0, 63, source.camera if isinstance(source.camera, int) else 0)
                except ValueError as e:
                    return self._json(400, {"error": str(e)})
                source.apply_settings(w, h, f, c)
                self._json(200, source.status())
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, socket.timeout):
                self.close_connection = True

    return Handler


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 16

    def handle_error(self, request, client_address):
        pass  # clients that leave mid-stream are normal


def main():
    p = argparse.ArgumentParser(description="Serve a USB webcam to Torque as MJPEG.")
    p.add_argument("--port", type=int, default=8090)
    p.add_argument("--camera", type=int, default=0)
    p.add_argument("--width", type=int, default=1280)
    p.add_argument("--height", type=int, default=720)
    p.add_argument("--fps", type=int, default=30)
    p.add_argument("--quality", type=int, default=80)
    p.add_argument("--test-image", default=None, help="serve this JPEG instead of a camera")
    args = p.parse_args()
    source = Source(args)
    threading.Thread(target=source.run, daemon=True).start()
    httpd = Server(("0.0.0.0", args.port), make_handler(source))
    print("Torque field camera on port %d" % args.port, flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        source.stop = True
        with source.cond:
            source.cond.notify_all()
        httpd.server_close()


if __name__ == "__main__":
    sys.exit(main())
