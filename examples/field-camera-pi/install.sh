#!/usr/bin/env bash
# Installs the Torque field camera on a Raspberry Pi. Run with: sudo ./install.sh
set -euo pipefail

if [ "$(uname -s)" != "Linux" ]; then
  echo "This installer is for a Raspberry Pi running Linux." >&2
  exit 1
fi
if [ "$(id -u)" -ne 0 ]; then
  echo "Run it with sudo: sudo ./install.sh" >&2
  exit 1
fi

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST=/opt/torque-field-camera
PORT=8090
USER_NAME="${SUDO_USER:-}"
if [ -z "$USER_NAME" ] || [ "$USER_NAME" = "root" ]; then
  USER_NAME=torque-camera
  if ! id "$USER_NAME" >/dev/null 2>&1; then
    useradd --system --no-create-home --shell /usr/sbin/nologin "$USER_NAME"
  fi
fi
usermod -aG video "$USER_NAME"

apt-get update
apt-get install -y python3-opencv

mkdir -p "$DEST"
install -m 0755 "$HERE/server.py" "$DEST/server.py"

cat > /etc/systemd/system/torque-field-camera.service <<UNIT
[Unit]
Description=Torque field camera
After=network-online.target
Wants=network-online.target

[Service]
User=$USER_NAME
SupplementaryGroups=video
ExecStart=/usr/bin/python3 $DEST/server.py --port $PORT
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable torque-field-camera.service
systemctl restart torque-field-camera.service

ADDR="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "The Torque field camera is running."
echo "Open http://${ADDR:-<pi-address>}:$PORT in Chrome to aim the camera."
echo "In Torque, open Calibrate -> Field camera and type ${ADDR:-<pi-address>} with port $PORT."
