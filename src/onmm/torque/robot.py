"""Torque's own program for MotionModule.

Torque puts this folder on the robot as teleop/Torque, with a copy of the
team's own hardware.py beside it so every motor keeps its name, channel and
direction. Torque selects it only while one of its Calibrate or Setup pages
drives the motors, and selects the team's own program again 30 seconds after
nothing needs it. Nothing in the team's own folders is changed.

Each motor is a slider (m1 to m8, by channel) that Torque sets through
/api/drive/control. Power is limited to 100 %. MotionModule's watchdog stops
every motor when no command has come for watchdog_ms (500 ms), so Torque sends
the powers it holds again every 100 ms; drive() from a Driver Station page
changes nothing while this program is selected.
"""

PROGRAM_MODE = "teleop"

# Which copy of this program this is. Torque compares it before it uses it.
TORQUE_STAMP = "__TORQUE_STAMP__"
LIMIT = 1.0


def _clamp(value):
    value = float(value)
    if value != value or value in (float("inf"), float("-inf")):
        raise ValueError("Motor power must be a finite number")
    return max(-LIMIT, min(LIMIT, value))


class TorqueDrive:
    def __init__(self, module):
        self.module = module
        self.channels = {}
        for motor in module.config.motors:
            self.channels[int(motor.channel)] = str(motor.name)

    def drive(self, forward=0, strafe=0, rotate=0, speed=1.0):
        # A Driver Station page left open sends drive commands too. While
        # Torque owns the motors they change nothing.
        return {"torque": "Torque is using the motors."}

    def stop(self):
        self.module.stop_all()

    def controls(self):
        listed = []
        for channel in sorted(self.channels):
            listed.append({
                "name": f"m{channel}",
                "label": self.channels[channel],
                "kind": "slider",
                "minimum": -1,
                "maximum": 1,
                "step": 0.01,
                "detail": f"torque:{TORQUE_STAMP}",
            })
        listed.append({"name": "stop", "label": "Stop", "kind": "button",
                       "detail": f"torque:{TORQUE_STAMP}"})
        return listed

    def control(self, name, value):
        if name == "stop":
            self.module.stop_all()
        elif isinstance(name, str) and name.startswith("m") and name[1:].isdigit():
            channel = int(name[1:])
            if channel not in self.channels:
                raise ValueError(f"Motor channel {channel} is not on this robot")
            self.module.set_motors({channel: _clamp(value)})
        else:
            raise ValueError("Unknown Torque control")
        values = getattr(self.module, "motor_values", {}) or {}
        return {"ok": True, "stamp": TORQUE_STAMP,
                "motors": {str(channel): float(power) for channel, power in values.items()}}


def create_drive(module):
    return TorqueDrive(module)
