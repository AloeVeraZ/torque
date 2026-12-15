# Torque field camera for a Raspberry Pi

This turns a Raspberry Pi with a USB webcam into the camera for Calibrate → Field camera in Torque. The Pi only sends the picture. Torque reads the tags on your laptop.

## What you need

- A Raspberry Pi 4 or 5. A 3B+ works at a lower resolution.
- A USB webcam.
- The Pi on the same Wi-Fi or network as your laptop.

## Set it up

1. Copy this folder to the Pi, for example with `scp -r field-camera-pi pi@raspberrypi.local:`.
2. On the Pi, run `cd field-camera-pi && sudo ./install.sh`. It prints the Pi's address when it finishes.
3. On your laptop, open `http://<pi-address>:8090` in Chrome and aim the camera. Mount it high over the field, keep all four corner tags and the robot in the picture, and avoid glare on the tags.
4. In Torque, open Calibrate → Field camera and type the Pi's address and port 8090.

Running the installer again updates the service.

## Stop or remove it

- Stop: `sudo systemctl stop torque-field-camera`
- Start: `sudo systemctl start torque-field-camera`
- Uninstall: `sudo systemctl disable --now torque-field-camera && sudo rm /etc/systemd/system/torque-field-camera.service && sudo rm -r /opt/torque-field-camera`

## Pages

`/` setup page, `/stream.mjpg` live video, `/snapshot.jpg` one frame, `/status.json` camera state. `server.py --help` lists the options (port, camera, size, frame rate, JPEG quality).
