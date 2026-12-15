"""MotionModule as its installed runtime runs it, with simulated GPIO; never opens physical hardware.

Like the Pi's service (motion_module.dashboard.serve): a workspace with robots/teleop/Mecanum (MotionModule's own sample),
the active link, program selection without a restart (module_factory), and a deploy that activates the folder and restarts
the service, which here makes a new app with a new token on the same address. Prints {"url": ...} once it listens.
GET /__test_state: the active program, the outputs of the module in use now, whether real hardware was opened, the active
folder's files and the backups a deploy kept.
"""
import json
import logging
import os
import shutil
import sys
import tempfile
import threading
import time
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = Path(os.environ.get("DECK_MOTIONMODULE_SOURCE", root.parent / "MotionModule"))
sys.path.insert(0, str(source / "core"))
sys.path.insert(0, os.environ.get("DECK_MOTIONMODULE_DEPS", str(root / ".cache/motionmodule-test-deps")))
work = Path(tempfile.mkdtemp(prefix="deck-mm-runtime-")).resolve()
os.environ["MOTIONMODULE_CONFIG_DIR"] = str(work / "config")
os.environ.pop("MOTIONMODULE_CONFIG", None)
from flask import jsonify, request
from werkzeug.serving import make_server
from motion_module.config import load_config
from motion_module.controller import MotionModule
from motion_module.dashboard import create_app, load_project_hooks
from motion_module.deploy import activate_project
from motion_module.gpio import MockGPIO


class Network:
    def status(self):
        return {"ok": True, "wifi": {"ssid": "MotionModule simulation", "mode": "client"}, "addresses": [], "services": {}, "hostname": "motionmodule-sim"}


logging.getLogger("werkzeug").setLevel(logging.ERROR)
workspace = work / "workspace"
sample = workspace / "robots" / "teleop" / "Mecanum"
shutil.copytree(source / "examples" / "Mecanum", sample)
activate_project(sample, workspace / "active")
modules = []


def make_module(folder):
    module = MotionModule(load_config(project=folder), gpio=MockGPIO())
    modules.append(module)
    return module


port = 0
first_restart_delay = float(os.environ.get("DECK_TEST_MM_FIRST_RESTART_SECONDS", "0"))
while True:
    restart = threading.Event()
    project_path = (workspace / "active").resolve() / "robot.py"
    module = make_module(project_path.parent)
    drive, telemetry, error = load_project_hooks(module, project_path)
    app = create_app(module, drive, Network(), project_name=project_path.parent.relative_to(workspace / "robots").as_posix(),
                     workspace_directory=workspace, restart_callback=restart.set, project_path=project_path,
                     dashboard_telemetry=telemetry, recovery_error=error, camera_auto_install=False, module_factory=make_module)

    @app.get("/__test_state")
    def state():
        active = app.config["ACTIVE_MODULE"]
        return jsonify({"outputs": active.motor_values, "hardware": any(m.hardware for m in modules),
                        "active": (workspace / "active").resolve().relative_to(workspace / "robots").as_posix(),
                        "programs": sorted(p.relative_to(workspace / "robots").as_posix() for p in (workspace / "robots").glob("*/*") if p.is_dir() and not p.name.startswith(".")),
                        "files": {f.name: f.read_text(encoding="utf-8") for f in sorted((workspace / "active").resolve().iterdir()) if f.is_file() and f.suffix in (".py", ".md")},
                        "backups": sorted(p.name for p in (workspace / "backups").glob("*")) if (workspace / "backups").is_dir() else []})

    # 127.0.0.2 where the system has it (Windows, Linux); macOS has only 127.0.0.1 without an alias.
    if not port:
        for address in ("127.0.0.2", "127.0.0.1"):
            try:
                server = make_server(address, 0, app, threaded=True)
                break
            except (OSError, SystemExit):  # werkzeug exits when it cannot bind
                continue
        port = server.server_port
        print(json.dumps({"url": f"http://{address}:{port}"}), flush=True)
    else:
        server = make_server(address, port, app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        restart.wait()
    except KeyboardInterrupt:
        break
    finally:
        server.shutdown()
        server.server_close()
        app.config["STOP_OUTPUTS"]()
        app.config["UPDATE_CHECKER"].close()
        app.config["CAMERA_MANAGER"].close()
        app.config["ACTIVE_MODULE"].close()
    if first_restart_delay:
        time.sleep(first_restart_delay)
        first_restart_delay = 0
