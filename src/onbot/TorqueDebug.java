import com.qualcomm.hardware.gobilda.GoBildaPinpointDriver;
import com.qualcomm.hardware.lynx.LynxModule;
import com.qualcomm.hardware.lynx.LynxNackException;
import com.qualcomm.hardware.lynx.commands.core.LynxGetADCCommand;
import com.qualcomm.hardware.lynx.commands.core.LynxI2cReadSingleByteCommand;
import com.qualcomm.hardware.lynx.commands.core.LynxI2cReadStatusQueryCommand;
import com.qualcomm.hardware.lynx.commands.core.LynxSetServoConfigurationCommand;
import com.qualcomm.hardware.lynx.commands.core.LynxSetServoEnableCommand;
import com.qualcomm.hardware.lynx.commands.core.LynxSetServoPulseWidthCommand;
import com.qualcomm.hardware.lynx.commands.standard.LynxNack;
import com.qualcomm.hardware.rev.RevBlinkinLedDriver;
import com.qualcomm.hardware.rev.RevHubOrientationOnRobot;
import com.qualcomm.hardware.sparkfun.SparkFunOTOS;
import com.qualcomm.robotcore.eventloop.opmode.LinearOpMode;
import com.qualcomm.robotcore.eventloop.opmode.TeleOp;
import com.qualcomm.robotcore.exception.RobotCoreException;
import com.qualcomm.robotcore.hardware.AnalogInput;
import com.qualcomm.robotcore.hardware.CRServo;
import com.qualcomm.robotcore.hardware.DcMotor;
import com.qualcomm.robotcore.hardware.DcMotorEx;
import com.qualcomm.robotcore.hardware.DigitalChannel;
import com.qualcomm.robotcore.hardware.DistanceSensor;
import com.qualcomm.robotcore.hardware.HardwareDevice;
import com.qualcomm.robotcore.hardware.I2cAddr;
import com.qualcomm.robotcore.hardware.I2cDeviceSynchDevice;
import com.qualcomm.robotcore.hardware.IMU;
import com.qualcomm.robotcore.hardware.LED;
import com.qualcomm.robotcore.hardware.NormalizedColorSensor;
import com.qualcomm.robotcore.hardware.NormalizedRGBA;
import com.qualcomm.robotcore.hardware.PwmControl;
import com.qualcomm.robotcore.hardware.Servo;
import com.qualcomm.robotcore.hardware.TouchSensor;
import com.qualcomm.robotcore.hardware.VoltageSensor;

import org.firstinspires.ftc.robotcore.external.hardware.camera.WebcamName;
import org.firstinspires.ftc.robotcore.external.hardware.camera.controls.ExposureControl;
import org.firstinspires.ftc.robotcore.external.hardware.camera.controls.GainControl;
import org.firstinspires.ftc.robotcore.external.navigation.AngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.AngularVelocity;
import org.firstinspires.ftc.robotcore.external.navigation.AxesOrder;
import org.firstinspires.ftc.robotcore.external.navigation.AxesReference;
import org.firstinspires.ftc.robotcore.external.navigation.CurrentUnit;
import org.firstinspires.ftc.robotcore.external.navigation.DistanceUnit;
import org.firstinspires.ftc.robotcore.external.navigation.UnnormalizedAngleUnit;
import org.firstinspires.ftc.robotcore.external.navigation.YawPitchRollAngles;
import org.firstinspires.ftc.vision.VisionPortal;
import org.firstinspires.ftc.vision.apriltag.AprilTagDetection;
import org.firstinspires.ftc.vision.apriltag.AprilTagProcessor;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Torque's live hardware debug (Calibrate → Camera and Setup → Debug). Deck installs this file with OnBot Java; it is
 * the same for every robot: it finds every motor, servo, continuous servo, digital and analog input and I2C sensor in
 * the active configuration, and while it runs it streams their readings to Deck and drives the outputs Deck asks for.
 *
 * It listens on TCP port 20886 (Deck reaches it through ADB on the USB cable, or at the hub's address on its Wi-Fi).
 * Robot to Deck: one JSON line describing the devices, then one JSON line of readings each loop (at most 50 a second),
 * stamped with this hub's clock. Deck to robot: one tab-separated command a line (see apply()). Outputs are written
 * only by this op mode's loop, and only while Deck keeps talking: a motor or continuous servo power lasts WATCHDOG_MS
 * unless Deck sends it again (Deck repeats it while its slider is held), and with nothing heard for WATCHDOG_MS, or the
 * connection closed, every motor and continuous servo stops and servos that are not latched go limp. STOP on the Driver Station
 * stops everything too. Hub reads follow gm0: one bulk read per hub per loop; motor current and I2C sensors, which each
 * cost a transaction of their own, one device a loop in turn.
 *
 * watchHub checks attached I2C devices and analog ports. The IMU uses the SDK's acquisition times instead:
 * an absent IMU can return an identity quaternion with timestamp zero.
 *
 * No package: Sinister, in some Robot Controller builds, crashes the app on any OnBot Java class in one, by asking for it by a name with slashes
 * ("Invalid name: org/firstinspires/ftc/teamcode/TorqueDebug", seen on FTC SDK 12.0).
 */
@TeleOp(name = "TorqueDebug", group = "Torque")
public class TorqueDebug extends LinearOpMode {
    public static final int PORT = 20886;
    static final long WATCHDOG_MS = 300, FRAME_MS = 20;
    /** A motor drawing more than this for STALL_MS is cut until it is let go (power 0) and commanded again (a 312 RPM goBILDA stalls at 9.2 A). */
    static final double STALL_AMPS = 7.0;
    static final long STALL_MS = 400;
    /** How the SDK describes where an I2C device is: "...; module 173; bus 1; addr7=0x29". */
    static final Pattern I2C_PLACE = Pattern.compile("module (\\d+); bus (\\d+); addr7=0x([0-9a-fA-F]+)");
    /** Every usable I2C address is tried once, then a few a turn: a sensor nobody configured shows within half a minute. What is configured or was found is asked every turn. */
    static final int I2C_BUSES = 4, I2C_FIRST = 0x08, I2C_LAST = 0x77, I2C_SWEEP_EACH = 4, ANALOG_PORTS = 4, ANALOG_EVERY = 5;
    static final long WATCH_MS = 200;

    // ---- devices, in the order the manifest lists them
    final List<String> motorNames = new ArrayList<>(), servoNames = new ArrayList<>(), crNames = new ArrayList<>(), digitalNames = new ArrayList<>(), touchNames = new ArrayList<>(), analogNames = new ArrayList<>(), i2cNames = new ArrayList<>(), i2cKinds = new ArrayList<>();
    final List<DcMotorEx> motors = new ArrayList<>();
    final List<Servo> servos = new ArrayList<>();
    final List<CRServo> crservos = new ArrayList<>();
    final List<DigitalChannel> digitals = new ArrayList<>();
    final List<TouchSensor> touches = new ArrayList<>();
    final List<AnalogInput> analogs = new ArrayList<>();
    /** An LED on a digital port or a Blinkin on a servo port: on or off. */
    final List<HardwareDevice> lights = new ArrayList<>();
    final List<String> lightNames = new ArrayList<>();
    final List<HardwareDevice> i2c = new ArrayList<>();
    List<LynxModule> hubs = new ArrayList<>();
    VoltageSensor battery;

    // ---- what Deck has asked for
    double[] motorPower, motorAmps, crPower, servoPos;
    boolean[] servoOn, servoLatched, motorCut, crTold, lightOn, lightSent;
    long[] motorOverSince, motorAt, crAt;
    ChassisPulse chassisPulse;
    static final double CHASSIS_MAX = 1.0;
    // A chassis pulse (500 ms at most) that turns the robot further than this is spinning away.
    static final double PULSE_TURN_MAX = 90;
    // Two turns a second: faster than any FTC chassis turns at CHASSIS_MAX, so only a runaway or a broken reading.
    static final double TURN_RATE_MAX = 720;
    // How many times each motor's current has been read: Torque tells a fresh reading from one carried over by this.
    int[] motorReads;
    String[] i2cLast;
    long[] i2cAt;
    /** Each I2C device's hub (its place in hubs), bus and address, or null if the SDK does not say. */
    int[][] i2cPlace;
    /** Whether each I2C device answered last: 1 yes, 0 no, -1 not asked yet, -2 the SDK does not say where it is, so it cannot be asked. */
    volatile int[] i2cOn;
    /** Last valid SDK acquisition in nanoseconds, or zero for a failed read. Set by the main loop. */
    long[] imuAt;
    static boolean fresh(long stamp) {
        long age = System.nanoTime() - stamp;
        return stamp > 0 && age >= 0 && age <= 250_000_000;
    }
    boolean hubUnresponsive() {
        for (LynxModule h : hubs) if (h.isNotResponding()) return true;
        return false;
    }
    /** What watchHub found, ready to go into a frame. */
    volatile String hubWatch = "";
    /** A loop Deck runs on the robot (a step test): one actuator, one sensor, gains in the sensor's raw units. */
    TorqueDebugLoop loop;
    /** Every loop running, one an actuator: several swerve pods are held (and tuned) at once. loop is the newest, for T and q. */
    final java.util.concurrent.CopyOnWriteArrayList<TorqueDebugLoop> loops = new java.util.concurrent.CopyOnWriteArrayList<>();
    TorqueDebugLoop loopOn(boolean cr, int index) { for (TorqueDebugLoop l : loops) if (l.cr == cr && l.index == index) return l; return null; }
    /** The nudge pulse each actuator has learned in this run (its scale), kept when its loop is replaced or ended. */
    /**
     * A burst (B): one CR servo at one power for a set time, then off, measured here where the timing is exact (Torque sees the
     * readings a few tens of ms late, and unevenly). It reports how fast the reading was moving as the power went off, how far
     * it went on after that, and how long after the power came on it first moved. The servo's signal stays on throughout, as in a loop.
     */
    final java.util.concurrent.CopyOnWriteArrayList<TorqueDebugBurst> bursts = new java.util.concurrent.CopyOnWriteArrayList<>();
    TorqueDebugBurst burstOn(int index) { for (TorqueDebugBurst b : bursts) if (b.index == index) return b; return null; }
    void endBurst(int index) { for (TorqueDebugBurst b : bursts) if (b.index == index) bursts.remove(b); }
    void startBurst(String[] f) {
        TorqueDebugBurst b = new TorqueDebugBurst();
        b.actuator = f[1]; b.index = crNames.indexOf(f[1]); if (b.index < 0 || !f[2].startsWith("ana:")) return;
        b.sensorIndex = analogNames.indexOf(f[2].substring(4)); if (b.sensorIndex < 0) return;
        b.power = clamp(Double.parseDouble(f[3]), -1, 1); double secs = clamp(Double.parseDouble(f[4]), .02, 2); b.moveBy = Math.abs(Double.parseDouble(f[5])); b.wrap = Double.parseDouble(f[6]); b.id = (int) Double.parseDouble(f[7]);
        endLoop(true, b.index); endBurst(b.index);
        b.startNanos = System.nanoTime(); b.endNanos = b.startNanos + (long) (secs * 1e9); b.last = analogs.get(b.sensorIndex).getVoltage();
        keepRail(crservos.get(b.index)); crTold[b.index] = true; crPower[b.index] = b.power; bursts.add(b);
    }
    void runBursts() {
        long t = System.nanoTime();
        for (TorqueDebugBurst b : bursts) {
            if (b.phase == 2) continue;
            double r = analogs.get(b.sensorIndex).getVoltage(), secs = (t - b.startNanos) / 1e9; b.travel += wrapOf(r - b.last, b.wrap); b.last = r;
            if (b.phase == 0) {
                if (b.delay < 0 && Math.abs(b.travel) > b.moveBy) b.delay = secs;
                int k = b.n % b.ht.length; b.ht[k] = secs; b.hx[k] = b.travel; b.n++;
                if (t < b.endNanos) { crPower[b.index] = b.power; continue; }
                // The power goes off now: the speed over the last 60 ms of it (two readings back at least).
                int j = b.n - 1; while (j > 0 && b.n - j < b.ht.length && (b.n - 1 - j < 2 || secs - b.ht[j % b.ht.length] < .06)) j--;
                double span = secs - b.ht[j % b.ht.length]; b.speed = span > 0 ? (b.travel - b.hx[j % b.ht.length]) / span : 0;
                b.cutTravel = b.travel; b.cutSecs = secs; b.mark = b.travel; b.quiet = 0; b.phase = 1; crPower[b.index] = 0;
            } else {
                // Coasting: over once the reading has stayed put for eight turns of the loop, or after 0.7 s.
                if (Math.abs(b.travel - b.mark) > b.moveBy * .5) { b.mark = b.travel; b.quiet = 0; b.stopSecs = secs; } else b.quiet++;
                if (b.quiet >= 8 || secs - b.cutSecs > .7) { b.coast = b.mark - b.cutTravel; b.phase = 2; }
            }
        }
    }

    /** What a steering loop learned about its pod in this run (how far a push really goes, each way), kept from one target to the next. */
    final java.util.HashMap<String, double[]> steerLearned = new java.util.HashMap<>();
    void endLoop(boolean cr, int index) { for (TorqueDebugLoop l : loops) if (l.cr == cr && l.index == index) { if (l.steer) steerLearned.put(l.actuator, new double[] { l.gainP, l.gainN }); loops.remove(l); } loop = loops.isEmpty() ? null : loops.get(loops.size() - 1); }

    /** IMU turning running here (the U command), or the last one, until another starts or Torque stops everything. */
    volatile TorqueDebugTurn imuTurn;
    TorqueDebugTurn turnRunning() { TorqueDebugTurn t = imuTurn; return t != null && !t.finished && !t.stopped ? t : null; }
    /** The turn whose powers the loop last put on its drive motors. */
    TorqueDebugTurn poweredTurn;
    /** A turn that ended lets go of its drive motors now, not when their power runs out WATCHDOG_MS later. */
    void releaseTurn(TorqueDebugTurn t) { if (t == null || t.outputsReleased) return; t.outputsReleased = true; for (int m : t.motors) motorPower[m] = 0; }
    // Both the turn worker and the motor loop can see the 300 ms gap first.
    // Latch the expired job off in either order. Only silence on the same live
    // connection is eligible for the page's bounded retry under a new job id.
    void endUnheardTurn(TorqueDebugTurn t, long now) {
        boolean quiet = t.automatic && running && connected && !isStopRequested() &&
            t.robot instanceof TorqueDebugTurnHub && ((TorqueDebugTurnHub)t.robot).owner == client &&
            now - heard >= WATCHDOG_MS && t.headingFault == null;
        for (int i : t.motors) if (motorCut[i]) quiet = false;
        if (quiet) t.expire(); else t.stop();
        releaseTurn(t);
    }

    /** Once a loop: the running turn's power on its drive motors. A stall cut or a lost owner stops any turn, hand-started or automatic. */
    void runTurn(long now) {
        TorqueDebugTurn tt = turnRunning();
        if (poweredTurn != null && poweredTurn != tt) { releaseTurn(poweredTurn); poweredTurn = null; }
        if (tt == null) return;
        // alive() already gives a hand-started turn its 2.5 s grace, so this ends only what its own thread would end a step later.
        for (int i : tt.motors) if (motorCut[i]) { tt.stop(); tt.state = TorqueDebugTurn.CUT.replace("A drive motor", "The drive motor “" + motorNames.get(i) + "”"); }
        if (!tt.stopped && !tt.alive()) endUnheardTurn(tt, nowMs());
        if (tt.stopped) {
            releaseTurn(tt);
            // A hand-started turn's page reads the cut from its state and sends no X after it, so its motors' cut ends here.
            if (!tt.automatic) for (int m : tt.motors) { motorCut[m] = false; motorOverSince[m] = 0; }
            return;
        }
        poweredTurn = tt;
        if (hubUnresponsive()) tt.headingFault = TorqueDebugTurn.HUB_DOWN;
        // A blocked SDK read cannot keep the previous power alive while heartbeats still arrive.
        if (tt.automatic && tt.powerNow != 0 && !fresh(tt.robot.headingTime()) && tt.headingFault == null)
            tt.headingFault = tt.sensorProblem();
        boolean fresh = connected && nowMs() - heard <= WATCHDOG_MS;
        double[] out = tt.wheels(tt.powerNow);
        for (int j = 0; j < tt.motors.length; j++) { int i = tt.motors[j]; motorPower[i] = fresh && tt.headingFault == null ? out[j] : 0; motorAt[i] = now; }
    }
    volatile double loopMsNow = 20;

    // ---- one webcam of the configuration's at a time, the first until told otherwise (W): its picture goes to the Driver Station's Camera Stream
    final List<WebcamName> webcams = new ArrayList<>();
    final List<String> webcamNames = new ArrayList<>();
    final ConcurrentLinkedQueue<String[]> cameraCommands = new ConcurrentLinkedQueue<>();
    volatile VisionPortal portal;
    final Object portalLock = new Object();
    VisionPortal closedPortal;
    volatile AprilTagProcessor aprilTag;
    volatile String cameraError, cameraRange = "null", camLast;
    volatile double camExposure = Double.NaN, camGain = Double.NaN, camDecimation = 3, camExposureRead = Double.NaN;
    /** The exposure modes this camera says it has, as JSON. A real one had only Manual. */
    volatile String camModes = "null";
    /** The lens numbers Torque sent: fx, fy, cx, cy. Null: the SDK's own for this camera, or its guess. */
    volatile double[] camLens;
    volatile boolean camOpening;
    /** Which webcam is open. */
    volatile int camIndex;
    long camAt;

    final ConcurrentLinkedQueue<String> commands = new ConcurrentLinkedQueue<>();
    final AtomicReference<String> latest = new AtomicReference<>();
    volatile long heard;
    volatile boolean connected, running = true;
    volatile String manifest = "";
    ServerSocket server;
    volatile Socket client;
    final Object wake = new Object();

    // ---- turn tuning's progress, kept in a file so it outlives the op mode (the N command)
    /** Not final: the tests point it at a folder of their own. */
    static File progressFile = new File("/sdcard/FIRST/settings/torque/tuning/turn-progress.json");
    static final int PROGRESS_MAX = 64 * 1024;
    /** The file's text, or null. */
    volatile String saved;
    /** progressKey: the token the file is being written under, "" once cleared. nextKey, nextFrom, nextOwner: the last N, for the next U. */
    volatile String progressKey = "";
    String nextKey = "";
    double nextFrom = Double.NaN;
    Socket nextOwner;
    /** Its own lock, never held over a sync: the one on this is what hears Torque, and a slow flash must not trip the watchdog. */
    final Object progressLock = new Object();

    @Override
    public void runOpMode() throws InterruptedException {
        hubs = hardwareMap.getAll(LynxModule.class);
        for (LynxModule hub : hubs) hub.setBulkCachingMode(LynxModule.BulkCachingMode.MANUAL);
        for (DcMotorEx m : hardwareMap.getAll(DcMotorEx.class)) { motors.add(m); motorNames.add(nameOf(m)); }
        for (Servo s : hardwareMap.getAll(Servo.class)) { servos.add(s); servoNames.add(nameOf(s)); }
        for (CRServo s : hardwareMap.getAll(CRServo.class)) { crservos.add(s); crNames.add(nameOf(s)); }
        for (DigitalChannel d : hardwareMap.getAll(DigitalChannel.class)) { d.setMode(DigitalChannel.Mode.INPUT); digitals.add(d); digitalNames.add(nameOf(d)); }
        for (TouchSensor t : hardwareMap.getAll(TouchSensor.class)) { touches.add(t); touchNames.add(nameOf(t)); }
        for (AnalogInput a : hardwareMap.getAll(AnalogInput.class)) { analogs.add(a); analogNames.add(nameOf(a)); }
        for (LED l : hardwareMap.getAll(LED.class)) { lights.add(l); lightNames.add(nameOf(l)); }
        for (RevBlinkinLedDriver l : hardwareMap.getAll(RevBlinkinLedDriver.class)) { lights.add(l); lightNames.add(nameOf(l)); }
        for (IMU imu : hardwareMap.getAll(IMU.class)) {
            // Deck reads yaw, pitch and roll as the hub lies flat, logo up and USB forward; the robot's own code sets the real mounting.
            try { imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.UP, RevHubOrientationOnRobot.UsbFacingDirection.FORWARD))); } catch (RuntimeException ignored) { }
            addI2c(imu, "imu");
        }
        for (GoBildaPinpointDriver p : hardwareMap.getAll(GoBildaPinpointDriver.class)) addI2c(p, "pinpoint");
        for (SparkFunOTOS o : hardwareMap.getAll(SparkFunOTOS.class)) addI2c(o, "otos");
        for (NormalizedColorSensor c : hardwareMap.getAll(NormalizedColorSensor.class)) addI2c(c, "color");
        // A colour sensor is a distance sensor too: it is one device, read once.
        for (DistanceSensor d : hardwareMap.getAll(DistanceSensor.class)) if (!(d instanceof NormalizedColorSensor)) addI2c(d, "distance");
        // Keep optional drivers independent of the OnBot SDK version.
        for (HardwareDevice d : hardwareMap) {
            if (i2cNames.contains(nameOf(d))) continue;
            if (octoQuadDriver(d)) addI2c(d, "octoquad");
            else if (placeOf(d) != null) addI2c(d, "other");
        }
        for (HardwareDevice d : hardwareMap) if ("SparkFunLEDStick".equals(d.getClass().getSimpleName()) && !lights.contains(d)) { lights.add(d); lightNames.add(nameOf(d)); }
        for (WebcamName w : hardwareMap.getAll(WebcamName.class)) { webcams.add(w); webcamNames.add(nameOf(w)); }
        List<VoltageSensor> volts = hardwareMap.getAll(VoltageSensor.class);
        battery = volts.isEmpty() ? null : volts.get(0);

        motorPower = new double[motors.size()]; motorAmps = new double[motors.size()]; motorReads = new int[motors.size()]; motorCut = new boolean[motors.size()]; motorOverSince = new long[motors.size()]; motorAt = new long[motors.size()]; crAt = new long[crservos.size()];
        crPower = new double[crservos.size()]; crTold = new boolean[crservos.size()]; servoPos = new double[servos.size()]; servoOn = new boolean[servos.size()]; servoLatched = new boolean[servos.size()];
        lightOn = new boolean[lights.size()]; lightSent = new boolean[lights.size()];
        i2cLast = new String[i2c.size()]; i2cAt = new long[i2c.size()]; imuAt = new long[i2c.size()]; i2cPlace = new int[i2c.size()][]; i2cOn = new int[i2c.size()]; Arrays.fill(i2cOn, -2);
        for (int k = 0; k < i2c.size(); k++) {
            Matcher p = placeOf(i2c.get(k));
            if (p == null) continue;
            for (int h = 0; h < hubs.size(); h++) if (hubs.get(h).getModuleAddress() == Integer.parseInt(p.group(1))) { i2cPlace[k] = new int[]{h, Integer.parseInt(p.group(2)), Integer.parseInt(p.group(3), 16)}; i2cOn[k] = -1; }
        }
        for (int i = 0; i < motors.size(); i++) { motorAmps[i] = Double.NaN; motors.get(i).setPower(0); }
        for (int i = 0; i < servos.size(); i++) { servoPos[i] = Double.NaN; if (servos.get(i) instanceof PwmControl) ((PwmControl) servos.get(i)).setPwmDisable(); }
        keepServoPower();
        saved = loadProgress();
        manifest = manifest();

        // The port first: a camera can take a while to open, and Torque is waiting on the port.
        Thread serve = new Thread(this::serve, "Torque Debug server"), send = new Thread(this::send, "Torque Debug sender");
        serve.setDaemon(true); send.setDaemon(true); serve.start(); send.start();
        startCamera();
        telemetry.addLine("Torque Debug: press START so Torque can read and run the robot.");
        telemetry.addData("Devices", "%d motors, %d servos, %d CR servos, %d digital, %d analog, %d I2C", motors.size(), servos.size(), crservos.size(), digitals.size() + touches.size(), analogs.size(), i2c.size());
        telemetry.update();
        waitForStart();
        Thread watch = new Thread(this::watchHub, "Torque Debug hub watch");
        watch.setDaemon(true); watch.start();
        long start = System.nanoTime(), lastFrame = 0, loops = 0, loopStart = System.nanoTime();
        double loopMs = 0, volts12 = Double.NaN;
        int turn = 0;
        Socket served = null;
        try {
            while (opModeIsActive()) {
                for (LynxModule hub : hubs) hub.clearBulkCache();
                long now = nowMs();
                while (true) {
                    Socket owner = client;
                    // Nobody is left to stop what the last connection started. Torque sends a pulse again only for this reason.
                    if (owner != served) { if (chassisPulse != null) chassisPulse.finish("Torque Debug disconnected."); stopOutputs(false); served = owner; }
                    String line = commands.poll();
                    if (line == null) break;
                    if (owner != null && owner == client) apply(line, owner);
                }
                // Commands can take time on the hub. Check freshness again before driving.
                now = nowMs();
                // The watchdog: Deck went quiet or hung up.
                // An IMU turning only pauses for that (its power is held off below): a moment of Wi-Fi that drops a few pings does not end a six-minute tuning.
                if (!connected || served != client || now - heard > WATCHDOG_MS) {
                    TorqueDebugTurn active = turnRunning();
                    if (active != null && active.automatic) endUnheardTurn(active, now);
                    stopOutputs(false, true);
                }
                // A power Deck stopped repeating has expired (a slider let go without its 0 arriving).
                for (int i = 0; i < motors.size(); i++) if (now - motorAt[i] > WATCHDOG_MS && loopOn(false, i) == null) motorPower[i] = 0;
                for (int i = 0; i < crservos.size(); i++) if (now - crAt[i] > WATCHDOG_MS && loopOn(true, i) == null && burstOn(i) == null) crPower[i] = 0;
                runLoop(); runBursts(); runChassisPulse(now); runTurn(now);
                TorqueDebugTurn tt = turnRunning();
                if (hubUnresponsive()) {
                    if (tt != null) tt.headingFault = TorqueDebugTurn.HUB_DOWN;
                    if (chassisPulse != null) chassisPulse.finish(TorqueDebugTurn.HUB_DOWN);
                    // Leave the turn thread alive just long enough to report its interrupted measurements.
                    stopOutputs(false, true);
                }
                for (int i = 0; i < motors.size(); i++) powerMotor(i);
                restoreLineBrakes(false);
                for (int i = 0; i < crservos.size(); i++) {
                    CRServo c = crservos.get(i);
                    boolean driven = crPower[i] != 0 || loopOn(true, i) != null || burstOn(i) != null;
                    if (c instanceof PwmControl) { PwmControl p = (PwmControl) c; if (driven && !p.isPwmEnabled()) p.setPwmEnable(); else if (!driven && p.isPwmEnabled()) p.setPwmDisable(); }
                    if (crTold[i] && driven) c.setPower(crPower[i]);
                    // Without per-port PWM control the last power persists until explicitly cleared.
                    else if (crTold[i] && !(c instanceof PwmControl)) { c.setPower(0); crTold[i] = false; }
                }
                for (int i = 0; i < servos.size(); i++) {
                    Servo s = servos.get(i);
                    if (servoOn[i] && !Double.isNaN(servoPos[i])) { if (s instanceof PwmControl && !((PwmControl) s).isPwmEnabled()) ((PwmControl) s).setPwmEnable(); s.setPosition(servoPos[i]); }
                    else if (s instanceof PwmControl && ((PwmControl) s).isPwmEnabled()) ((PwmControl) s).setPwmDisable();
                }
                for (int i = 0; i < lights.size(); i++) if (lightOn[i] != lightSent[i]) { setLight(i, lightOn[i]); lightSent[i] = lightOn[i]; }
                // One motor's current and one I2C sensor a loop, in turn.
                if (!motors.isEmpty()) { int m = turn % motors.size(); motorAmps[m] = motors.get(m).getCurrent(CurrentUnit.AMPS); motorReads[m]++; stall(m, now); }
                // The sensor an IMU turning reads is its own while it runs: it reads it far more often than this would.
                if (!i2c.isEmpty()) {
                    // Keep the regular scan moving during a pulse. The separate odometry
                    // board still needs fresh readings even when the Hub IMU is primary.
                    int primary = chassisPulse != null && !chassisPulse.done ? chassisPulse.sensor : -1;
                    int scan = turn % i2c.size();
                    if (primary >= 0 && (tt == null || primary != tt.i2cIndex)) pollI2c(primary, now);
                    if (scan != primary && (tt == null || scan != tt.i2cIndex)) pollI2c(scan, now);
                }
                if (battery != null && turn % 25 == 0) volts12 = battery.getVoltage();
                turn++; loops++;
                long t = System.nanoTime();
                if (loops % 20 == 0) { loopMs = (t - loopStart) / 20e6; loopStart = t; loopMsNow = loopMs; }
                if (connected && now - lastFrame >= FRAME_MS) { lastFrame = now; latest.set(frame((t - start) / 1e6, loopMs, volts12, now)); synchronized (wake) { wake.notifyAll(); } }
                if (turn % 10 == 0) { telemetry.addData("Torque Debug", connected ? "Torque connected" : "Waiting for Torque on port " + PORT); telemetry.addData("Loop", "%.1f ms", loopMs); telemetry.update(); }
            }
        } finally {
            running = false; stopOutputs(true);
            for (int i = 0; i < motors.size(); i++) motors.get(i).setPower(0);
            restoreLineBrakes(true);
            for (int i = 0; i < crservos.size(); i++) if (crTold[i]) crservos.get(i).setPower(0);
            for (int i = 0; i < lights.size(); i++) if (lightSent[i]) setLight(i, false);
            closePortal();
            close();
            // The servo power port goes off with the op mode: nothing else turns it off.
            dropRails();
        }
    }

    // ---- commands from Deck: a letter, then tab-separated fields
    //   P                         still here (feeds the watchdog)
    //   M name power              motor power, -1..1, for WATCHDOG_MS unless sent again (cancels a loop on it)
    //   C name power              continuous servo power, -1..1, the same
    //   S name position           servo position, 0..1 (turns its pulses on)
    //   E name 0|1                servo pulses off or on
    //   L name 0|1                latch: the servo keeps its position when the watchdog fires
    //   R name                    reset the motor's encoder to 0
    //   Q actuator sensor mode target kP kI kD kF kS kG tolerance wrap [izone zone pulse still lag scale]
    //                             run a loop here: actuator a motor or CR servo; sensor "enc:<motor>" or "ana:<analog>";
    //                             mode pos (target in ticks or volts) or vel (ticks a second); wrap > 0 takes the
    //                             shortest way round a circle of that many units; gains in power per raw unit
    //   T target                  move the running loop's target
    //   G name 0|1                a light off or on
    //   U job id tolerance top least slowFrom brake lag heading mount scale (motor power)...
    //                             IMU turning, run here (TorqueDebugTurn): job tune (50% to 100%), check (four
    //                             quarter turns by top..lag) or test (the turn test: 90, 0, -90, 0, 180 and 0 degrees
    //                             by top..lag, Calibrate → Autonomous); heading imu:<name> or pin:<name>; mount L:<logo>:<usb> or
    //                             Q:w:x:y:z (how the hub sits, for the IMU); scale the heading's factor; then each drive motor
    //                             and its power for a turn to the left. Its state goes out in each frame as "tt".
    //   X                         stop: every output off, loops ended, stall cuts cleared, servos limp unless latched
    //   A id milliseconds (imu|pin):name (motor power)...
    //                             four-motor calibration pulse, timed and sampled here, result in "cp"
    //   optional A suffix: line X|Y|Z upSign headingErrorDeg signedGoalIn (signedInPerTick)...
    //                             IMU and four drive encoders in front left, front right, back left, back right order
    //   V auto | V ms gain        the camera's exposure: automatic, or manual with a gain
    //   D decimation              how far the AprilTag processor reads against how fast
    //   K fx fy cx cy | K off     the lens numbers AprilTag uses, or the SDK's own: the camera opens again to take them
    //   W name                    open this webcam instead: only one is ever open
    //   N token from | N          names the next U's progress: an automatic turn tuning is then kept in turn-progress.json for a
    //                             connection that drops (from: the last power that landed, or empty). N with nothing after deletes it.
    void apply(String line, Socket owner) {
        String[] f = line.split("\t", -1);
        if (f.length == 0 || f[0].isEmpty()) return;
        if (chassisPulse != null && ("M".equals(f[0]) || "Q".equals(f[0]) || "U".equals(f[0]))) {
            if (!chassisPulse.done) stopOutputs(false);
            restoreLineBrakes(true);
        }
        try {
            switch (f[0]) {
                case "P": break;
                case "A": startChassisPulse(f, owner); break;
                case "M": { int i = motorNames.indexOf(f[1]); if (i >= 0) {
                    boolean letGo = motorPower[i] == 0;
                    TorqueDebugTurn t = turnRunning(); if (t != null) for (int j : t.motors) if (j == i) { t.stop(); releaseTurn(t); }
                    endLoop(false, i); motorPower[i] = clamp(Double.parseDouble(f[2]), -1, 1); motorAt[i] = nowMs();
                    // Torque sends a held power again every 100 ms or so: only a motor let go (M 0, X, the watchdog) starts the stall count again, or runs again after a cut.
                    if (letGo || motorPower[i] == 0) { motorCut[i] = false; motorOverSince[i] = 0; }
                } break; }
                case "B": startBurst(f); break;
                case "C": { int i = crNames.indexOf(f[1]); if (i >= 0) { keepRail(crservos.get(i)); endLoop(true, i); endBurst(i); crPower[i] = clamp(Double.parseDouble(f[2]), -1, 1); crAt[i] = nowMs(); crTold[i] = true; } break; }
                case "S": { int i = servoNames.indexOf(f[1]); if (i >= 0) { keepRail(servos.get(i)); servoPos[i] = clamp(Double.parseDouble(f[2]), 0, 1); servoOn[i] = true; } break; }
                case "E": { int i = servoNames.indexOf(f[1]); if (i >= 0) keepRail(servos.get(i)); if (i >= 0) servoOn[i] = "1".equals(f[2]) && !Double.isNaN(servoPos[i]); break; }
                case "L": { int i = servoNames.indexOf(f[1]); if (i >= 0) servoLatched[i] = "1".equals(f[2]); break; }
                case "R": { int i = motorNames.indexOf(f[1]); if (i >= 0) { DcMotorEx m = motors.get(i); m.setMode(DcMotor.RunMode.STOP_AND_RESET_ENCODER); m.setMode(DcMotor.RunMode.RUN_WITHOUT_ENCODER); } break; }
                case "G": { int i = lightNames.indexOf(f[1]); if (i >= 0) lightOn[i] = "1".equals(f[2]); break; }
                case "Q": startLoop(f); break;
                case "U": startTurn(f, owner); break;
                case "N": {
                    nextKey = "";
                    if (f.length == 2 && f[1].isEmpty()) { if (turnRunning() == null) clearProgress(); }
                    else if (f.length == 3 && f[1].matches("[0-9A-Za-z-]{1,64}")) {
                        double from = f[2].isEmpty() ? Double.NaN : Double.parseDouble(f[2]);
                        if (f[2].isEmpty() || from >= 0.5 && from <= 1) { nextKey = f[1]; nextFrom = from; nextOwner = owner; }
                    }
                    break;
                }
                case "T": if (loop != null) { loop.target = Double.parseDouble(f[1]); loop.integral = 0; loop.from = Double.NaN; loop.wait = 0; loop.fire = 0; loop.rest = false; } break;
                // X lets every motor go, so a stall cut ends here too. The watchdog's stop keeps it: Torque has not heard of the cut yet.
                case "X": stopOutputs(false); Arrays.fill(motorCut, false); Arrays.fill(motorOverSince, 0); dropRails(); break;
                case "V": case "D": case "K": case "W": cameraCommands.add(f); break;
                default: break;
            }
        } catch (RuntimeException ignored) { }
    }

    // Keep the four wheels braked through the coast after a line leg. Restore
    // each team's original setting before any other drive command or shutdown.
    void restoreLineBrakes(boolean immediate) {
        ChassisPulse p = chassisPulse;
        if (p == null || !p.done || p.line == null || p.line.restored) return;
        if (!immediate && System.nanoTime() - p.finishedAt < 300_000_000L) return;
        for (int i = 0; i < 4; i++) if (p.line.before[i] != null) {
            try { motors.get(p.motors[i]).setZeroPowerBehavior(p.line.before[i]); }
            catch (RuntimeException e) { p.problem = "Check the drive motors. Torque could not restore the wheel braking setting."; }
        }
        p.line.restored = true;
    }

    void startChassisPulse(String[] f, Socket owner) {
        if (f.length < 2 || !connected || turnRunning() != null || (chassisPulse != null && !chassisPulse.done)) return;
        restoreLineBrakes(true);
        ChassisPulse p = new ChassisPulse(Integer.parseInt(f[1]));
        try {
            if (f.length != 12 && f.length != 21) { p.finish("Invalid chassis pulse."); return; }
            p.ms = Integer.parseInt(f[2]);
            String[] sensor = f[3].split(":", 2);
            if (p.ms < 20 || p.ms > 500 || sensor.length != 2 || !("imu".equals(sensor[0]) || "pin".equals(sensor[0]))) {
                p.finish("Invalid chassis pulse."); return;
            }
            p.sensor = i2cNames.indexOf(sensor[1]);
            String type = "pin".equals(sensor[0]) ? "pinpoint" : "imu";
            if (p.sensor < 0 || !i2cKinds.get(p.sensor).equals(type)) { p.finish("The heading sensor is missing."); return; }
            int powered = 0;
            for (int i = 0; i < 4; i++) {
                int m = motorNames.indexOf(f[4 + 2 * i]);
                double power = Double.parseDouble(f[5 + 2 * i]);
                if (m < 0 || !Double.isFinite(power) || Math.abs(power) > CHASSIS_MAX || motorPower[m] != 0 || loopOn(false, m) != null) {
                    p.finish("A drive motor was busy or the pulse was invalid."); return;
                }
                if (motorCut[m]) { p.cutIndex = i; p.finish("A motor is still stopped by the current limit."); return; }
                for (int j = 0; j < i; j++) if (p.motors[j] == m) { p.finish("The pulse must name four distinct motors."); return; }
                p.motors[i] = m; p.powers[i] = power;
                if (power != 0) { powered++; p.currentIndex = i; }
            }
            if (f.length == 21) {
                if (!"line".equals(f[12]) || !"imu".equals(sensor[0]) || !(i2c.get(p.sensor) instanceof IMU)
                        || (p.line = TorqueChassisLine.parse(f, p.powers)) == null) {
                    p.finish("Invalid straight-line pulse."); return;
                }
            }
            if (powered == 1) p.idleAmps = pulseCurrent(p.motors[p.currentIndex]);
            else p.currentIndex = -1;
            // The IMU's orientation before any motor has power: every reading in the pulse is judged against it.
            if (hubUnresponsive()) { p.finish(TorqueDebugTurn.HUB_DOWN); return; }
            if (i2c.get(p.sensor) instanceof IMU && (p.q0 = unitQ(((IMU) i2c.get(p.sensor)).getRobotOrientationAsQuaternion())) == null) {
                p.finish("The heading sensor stopped responding."); return;
            }
            if (p.line != null) for (int i = 0; i < 4; i++) {
                DcMotorEx motor = motors.get(p.motors[i]);
                if (motor.getZeroPowerBehavior() == DcMotor.ZeroPowerBehavior.FLOAT) {
                    p.line.before[i] = DcMotor.ZeroPowerBehavior.FLOAT;
                    motor.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE);
                }
            }
            p.owner = owner; p.start = System.nanoTime();
        } catch (NumberFormatException e) {
            p.finish("Invalid chassis pulse.");
        } catch (RuntimeException e) {
            p.finish("The heading sensor stopped responding.");
        } finally {
            chassisPulse = p;
        }
    }

    // A quaternion scaled to unit length as {w, x, y, z}, or null when the IMU gave none (all zeros, or not a number).
    static double[] unitQ(org.firstinspires.ftc.robotcore.external.navigation.Quaternion q) {
        if (q == null || !fresh(q.acquisitionTime)) return null;
        double n = Math.sqrt((double) q.w * q.w + (double) q.x * q.x + (double) q.y * q.y + (double) q.z * q.z);
        return Double.isFinite(n) && n > .5 ? new double[]{q.w / n, q.x / n, q.y / n, q.z / n} : null;
    }

    double pulseCurrent(int m) {
        try { return motors.get(m).getCurrent(CurrentUnit.AMPS); }
        catch (RuntimeException e) { return Double.NaN; }
    }

    void runChassisPulse(long now) {
        ChassisPulse p = chassisPulse;
        if (p == null || p.done || p.start == 0) return;
        try {
            long time = System.nanoTime();
            double elapsed = (time - p.start) / 1e6;
            if (!connected || p.owner != client || now - heard > WATCHDOG_MS) p.finish("Torque Debug disconnected.");
            if (hubUnresponsive()) p.finish(TorqueDebugTurn.HUB_DOWN);
            for (int j = 0; !p.done && j < p.motors.length; j++) if (motorCut[p.motors[j]]) {
                p.cutIndex = j; p.finish("A motor exceeded the current limit.");
            }
            if (!p.done && (p.last == 0 || elapsed >= p.ms || time - p.last >= 20_000_000)) {
                if (elapsed >= p.ms) for (int m : p.motors) motors.get(m).setPower(0);
                HardwareDevice sensor = i2c.get(p.sensor);
                if (sensor instanceof IMU) {
                    // How far the robot has turned since the pulse began, about any axis, from the IMU's own fused orientation:
                    // how the hub sits on the robot does not change it, and a stalled motor's jolt between readings is not added up.
                    org.firstinspires.ftc.robotcore.external.navigation.Quaternion q = ((IMU) sensor).getRobotOrientationAsQuaternion();
                    double[] u = unitQ(q);
                    if (u == null) p.finish("The heading sensor stopped responding.");
                    else if (Math.toDegrees(2 * Math.acos(Math.min(1, Math.abs(u[0] * p.q0[0] + u[1] * p.q0[1] + u[2] * p.q0[2] + u[3] * p.q0[3])))) > PULSE_TURN_MAX)
                        p.finish("The IMU says the robot turned more than " + (int) PULSE_TURN_MAX + "° in one pulse. If it hardly moved, check that the IMU chosen in Setup → Configure is the one on this Control Hub.");
                    else if (p.line != null) p.line.heading(p.q0, u);
                } else {
                    GoBildaPinpointDriver pin = (GoBildaPinpointDriver) sensor; pin.update();
                    double heading = pin.getHeading(AngleUnit.DEGREES);
                    if (i2cOn[p.sensor] == 0 || pin.getDeviceStatus() != GoBildaPinpointDriver.DeviceStatus.READY || !Double.isFinite(heading)) p.finish("The Pinpoint stopped responding.");
                    else {
                        if (p.last != 0) p.turned += wrapOf(heading - p.heading, 360);
                        if (Math.abs(p.turned) > PULSE_TURN_MAX) p.finish("The robot turned more than " + (int) PULSE_TURN_MAX + "° in one pulse.");
                    }
                    p.heading = heading;
                }
                if (!p.done && (!connected || p.owner != client || nowMs() - heard > WATCHDOG_MS)) p.finish("Torque Debug disconnected.");
                if (!p.done) {
                    // The first loop has not applied power yet. The deadline sample already has the outputs off.
                    if (p.currentIndex >= 0 && p.last != 0 && System.nanoTime() - p.start < p.ms * 1_000_000L) {
                        int m = p.motors[p.currentIndex];
                        if (motorPower[m] == p.powers[p.currentIndex]) {
                            double amps = pulseCurrent(m);
                            if (System.nanoTime() - p.start < p.ms * 1_000_000L) {
                                if (p.duringAmps.length() > 0) p.duringAmps.append(',');
                                p.duringAmps.append(num(amps));
                            }
                        }
                    }
                    StringBuilder row = new StringBuilder("[").append(num(Math.min(elapsed, p.ms) / 1000));
                    for (int i = 0; i < 4; i++) {
                        int ticks = motors.get(p.motors[i]).getCurrentPosition();
                        row.append(',').append(ticks);
                        if (p.line != null) p.line.ticks[i] = ticks;
                    }
                    if (p.line != null) p.line.step(p);
                    if (p.samples.length() > 0) p.samples.append(',');
                    p.samples.append(row.append(']')); p.last = time;
                    if (System.nanoTime() - p.start >= p.ms * 1_000_000L) p.finish("");
                }
            }
        } catch (RuntimeException e) {
            p.finish("The robot could not read the heading or motor during the pulse.");
        }
        if (hubUnresponsive()) p.finish(TorqueDebugTurn.HUB_DOWN);
        for (int j = 0; j < 4; j++) {
            int m = p.motors[j];
            motorPower[m] = p.done ? 0 : p.powers[j]; motorAt[m] = now;
        }
    }



    /** The U command: an IMU turning, on its own thread. One that cannot start says why in its state. */
    void startTurn(String[] f, Socket owner) {
        // The N before this U, used up here so a refused U does not leave it for the next one.
        String key = owner == nextOwner ? nextKey : ""; nextKey = "";
        // The turn it replaces lets go of its motors now, even when this one is refused below.
        TorqueDebugTurn old = imuTurn; if (old != null) { old.stop(); releaseTurn(old); }
        boolean targetTest = "angles-auto".equals(f[1]);
        boolean keep = "keep-auto".equals(f[1]), automatic = targetTest || keep || "tune-auto".equals(f[1]);
        String job = keep || "tune-auto".equals(f[1]) ? "tune" : f[1];
        int id = (int) Double.parseDouble(f[2]); double tol = clamp(Double.parseDouble(f[3]), 0.5, 10);
        String source = f[9], mount = f[10]; final double scale = Double.parseDouble(f[11]);
        final boolean pin = source.startsWith("pin:"); final String sensor = source.substring(4);
        int k = -1; for (int i = 0; i < i2c.size(); i++) if (i2cNames.get(i).equals(sensor) && i2cKinds.get(i).equals(pin ? "pinpoint" : "imu")) k = i;
        final HardwareDevice device = k < 0 ? null : i2c.get(k);
        final List<Integer> drive = new ArrayList<>(); final List<Double> powers = new ArrayList<>(); String missing = "";
        // The extra field is the test angle in degrees or the starting power for a tuning.
        int end = f.length; double extra = 1;
        if ((f.length - 12) % 2 == 1) { extra = Double.parseDouble(targetTest ? f[f.length - 1].split(":")[0] : f[f.length - 1]); end--; }
        // A motor's power, or power:start:balance when Calibrate measured what that wheel needs (TorqueDebugTurn.wheels).
        final double[] starts = new double[f.length], balances = new double[f.length]; boolean boosted = false;
        for (int i = 12; i + 1 < end; i += 2) {
            int m = motorNames.indexOf(f[i]); String[] w = f[i + 1].split(":");
            if (m < 0) { missing = f[i]; continue; }
            if (w.length == 3) boosted = true;
            starts[drive.size()] = w.length == 3 ? clamp(Double.parseDouble(w[1]), 0, 0.6) : 0; balances[drive.size()] = w.length == 3 ? clamp(Double.parseDouble(w[2]), 0.4, 1) : 1;
            drive.add(m); powers.add(clamp(Double.parseDouble(w[0]), -1, 1));
        }
        final String[] mnt = mount.split(":");
        TorqueDebugTurnHub robot = new TorqueDebugTurnHub(this, device, pin, drive, mnt);
        // Every turn belongs to the connection that started it: a new one never picks up a turn it did not start.
        robot.owner = owner;
        boolean pivot = targetTest && end < f.length && f[end].contains(":");
        if (pivot) tol = extra * .005;
        TorqueDebugTurn t = new TorqueDebugTurn(robot, job, id, tol);
        t.pinpoint = pin; t.most = clamp(extra, 0.5, 1); t.automatic = automatic; t.only = keep;
        t.top = clamp(Double.parseDouble(f[4]), 0.1, 1); t.least = clamp(Double.parseDouble(f[5]), 0.02, 0.3); t.slowFrom = clamp(Double.parseDouble(f[6]), 10, 180);
        t.brake = clamp(Double.parseDouble(f[7]), 0, 0.02); t.lag = clamp(Double.parseDouble(f[8]), 0, 0.3); t.scale = scale == 0 || Double.isNaN(scale) ? 1 : scale;
        t.i2cIndex = k; t.motors = new int[drive.size()]; t.powers = new double[drive.size()];
        for (int j = 0; j < drive.size(); j++) { t.motors[j] = drive.get(j); t.powers[j] = powers.get(j); }
        if (boosted) { t.starts = Arrays.copyOf(starts, drive.size()); t.balances = Arrays.copyOf(balances, drive.size()); }
        imuTurn = t;
        if (device == null || !missing.isEmpty() || drive.isEmpty()) { t.state = "problem: " + (device == null ? "No " + (pin ? "Pinpoint" : "IMU") + " called " + sensor + " in this configuration." : drive.isEmpty() ? "No drive motors were given." : "No motor called " + missing + " in this configuration."); t.finished = true; return; }
        if (Double.isNaN(Arrays.stream(starts).sum() + Arrays.stream(balances).sum())) { t.state = "problem: A wheel’s start or balance is not a number."; t.finished = true; return; }
        if (automatic) {
            if (drive.size() != 4 || new java.util.HashSet<>(drive).size() != 4 || powers.stream().anyMatch(p -> !Double.isFinite(p)) ||
                    !Double.isFinite(tol) || !Double.isFinite(t.top) || !Double.isFinite(t.least) || !Double.isFinite(t.slowFrom) ||
                    !Double.isFinite(t.brake) || !Double.isFinite(t.lag) || !Double.isFinite(scale)) {
                t.state = "problem: Automatic turning needs four distinct drive motors and finite powers."; t.finished = true; return;
            }
            if (targetTest) {
                if (end == f.length || !Double.isFinite(extra) || extra < 20 || extra > 90 || Math.abs(scale) < .5 || Math.abs(scale) > 2) {
                    t.state = "problem: The relative turn needs a target from 20° to 90° and a valid heading scale."; t.finished = true; return;
                }
                t.testAngle = extra;
                if (pivot) {
                    String[] profile = f[end].split(":");
                    t.approach = Double.parseDouble(profile[1]);
                    // Older profiles use the original controller. Mode 3 measures the braking curve.
                    if (profile.length == 8 || profile.length == 9) {
                        t.lab = Integer.parseInt(profile[5]);
                        t.decel = Double.parseDouble(profile[6]);
                        t.coastTime = Double.parseDouble(profile[7]);
                        if (profile.length == 9) t.rampTime = Double.parseDouble(profile[8]);
                        boolean validMode = profile.length == 9 ? t.lab == 3 && t.rampTime >= .06 && t.rampTime <= .32 : t.lab >= 1 && t.lab <= 2;
                        if (!(validMode && t.decel >= 300 && t.decel <= 1400 &&
                                t.coastTime >= .025 && t.coastTime <= .18)) {
                            t.state = "problem: Invalid comparison parameters."; t.finished = true; return;
                        }
                    }
                    if (profile.length == 5 || t.lab != 0) {
                        t.minRolling = Double.parseDouble(profile[4]);
                        if (!(t.minRolling >= .025 && t.minRolling <= .25)) {
                            t.state = "problem: Invalid minimum rolling power."; t.finished = true; return;
                        }
                    }
                    if (profile.length == 4 || profile.length == 5 || t.lab != 0) {
                        t.leftLead = Double.parseDouble(profile[2]);
                        t.rightLead = Double.parseDouble(profile[3]);
                        if (!(Math.abs(t.leftLead) <= 4 && Math.abs(t.rightLead) <= 4)) {
                            t.state = "problem: Invalid pivot release."; t.finished = true; return;
                        }
                    }
                    if (!(t.approach >= .25 && t.approach <= Math.min(.8, t.top))) {
                        t.state = "problem: Invalid approach power."; t.finished = true; return;
                    }
                    t.slowFrom = 20;
                } else t.top = Math.min(t.top, .45);
            }
            for (int m : t.motors) if (motorCut[m] || motorPower[m] != 0 || loopOn(false, m) != null) {
                t.state = "problem: A drive motor is busy or stopped by the current limit."; t.finished = true; return;
            }
            robot.automatic = true; robot.sensorIndex = k;
            if (!key.isEmpty() && "tune".equals(job)) { progressKey = key; robot.progressKey = key; robot.progressFrom = nextFrom; t.landedFirst = Math.abs(nextFrom - t.most) < 1e-6; }
        }
        t.after = old == null ? null : old.thread;
        Thread run = new Thread(t, "Torque IMU turning"); run.setDaemon(true); t.thread = run; run.start();
    }
    /** Tells the IMU how the hub sits on the robot: L:<logo>:<usb> (the hub square to the robot) or Q:w:x:y:z (tilted, as Torque measured it). */
    static void mountImu(IMU imu, String[] m) {
        try {
            if (m.length >= 5 && "Q".equals(m[0])) imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(new org.firstinspires.ftc.robotcore.external.navigation.Quaternion(Float.parseFloat(m[1]), Float.parseFloat(m[2]), Float.parseFloat(m[3]), Float.parseFloat(m[4]), 0))));
            else imu.initialize(new IMU.Parameters(new RevHubOrientationOnRobot(RevHubOrientationOnRobot.LogoFacingDirection.valueOf(m.length > 1 ? m[1] : "UP"), RevHubOrientationOnRobot.UsbFacingDirection.valueOf(m.length > 2 ? m[2] : "FORWARD"))));
        } catch (RuntimeException ignored) { }
    }

    void startLoop(String[] f) {
        TorqueDebugLoop l = new TorqueDebugLoop();
        l.actuator = f[1]; l.sensor = f[2]; l.mode = f[3];
        l.index = motorNames.indexOf(f[1]);
        if (l.index < 0) { l.index = crNames.indexOf(f[1]); l.cr = true; }
        if (l.index < 0) return;
        if (f[2].startsWith("ana:")) { l.analog = true; l.sensorIndex = analogNames.indexOf(f[2].substring(4)); }
        else l.sensorIndex = motorNames.indexOf(f[2].startsWith("enc:") ? f[2].substring(4) : f[1]);
        if (l.sensorIndex < 0) return;
        l.target = Double.parseDouble(f[4]); l.kP = Double.parseDouble(f[5]); l.kI = Double.parseDouble(f[6]); l.kD = Double.parseDouble(f[7]);
        l.kF = Double.parseDouble(f[8]); l.kS = Double.parseDouble(f[9]); l.kG = Double.parseDouble(f[10]); l.tol = Math.abs(Double.parseDouble(f[11])); l.wrap = Double.parseDouble(f[12]);
        l.izone = f.length > 13 ? Math.abs(Double.parseDouble(f[13])) : 0;
        // Swerve steering ("S" after the integral zone): each way (positive power, then negative) the seconds a command takes
        // to show, the creep power and its speed; then the speed gained per unit of power, top speed, the zone for pushes, the
        // speed a push from rest gives each way, the speed that counts as still, the seconds to wait for a push to show, and how
        // far out it eases to the creep. Speeds in sensor units a second.
        if (f.length > 28 && "S".equals(f[14])) {
            l.steer = true; l.leadP = clamp(Math.abs(Double.parseDouble(f[15])), .01, .25); l.leadN = clamp(Math.abs(Double.parseDouble(f[16])), .01, .25); l.cP = Math.abs(Double.parseDouble(f[17])); l.cN = Math.abs(Double.parseDouble(f[18]));
            l.vP = Math.abs(Double.parseDouble(f[19])); l.vN = Math.abs(Double.parseDouble(f[20])); l.slope = Math.max(1e-6, Math.abs(Double.parseDouble(f[21]))); l.vmax = Math.abs(Double.parseDouble(f[22]));
            l.zone = Math.abs(Double.parseDouble(f[23])); l.rP = Math.max(1e-6, Math.abs(Double.parseDouble(f[24]))); l.rN = Math.max(1e-6, Math.abs(Double.parseDouble(f[25]))); l.still = Math.abs(Double.parseDouble(f[26])); l.lag = Math.abs(Double.parseDouble(f[27])); l.ease = Math.abs(Double.parseDouble(f[28]));
        }
        if (l.cr) { keepRail(crservos.get(l.index)); crTold[l.index] = true; endBurst(l.index); } else { motorCut[l.index] = false; motorOverSince[l.index] = 0; }
        endLoop(l.cr, l.index);
        double[] learned = l.steer ? steerLearned.get(l.actuator) : null;
        if (learned != null) { l.gainP = learned[0]; l.gainN = learned[1]; }
        loops.add(l); loop = l;
    }

    /** The loop Deck asked for, one step: PID on the sensor's raw reading, plus feedforward (kF for speed, kS against friction, kG against gravity). */
    void runLoop() { for (TorqueDebugLoop l : loops) stepLoop(l); }
    void stepLoop(TorqueDebugLoop l) {
        boolean vel = "vel".equals(l.mode);
        double measured = l.analog ? analogs.get(l.sensorIndex).getVoltage() : vel ? motors.get(l.sensorIndex).getVelocity() : motors.get(l.sensorIndex).getCurrentPosition();
        double e = l.target - measured;
        if (l.wrap > 0) { e %= l.wrap; if (e > l.wrap / 2) e -= l.wrap; if (e < -l.wrap / 2) e += l.wrap; }
        if (l.steer && !vel) {
            // The loop runs as fast as the hub answers (about 13 ms a turn, not a fixed step): the law is given the time that really passed.
            long now = System.nanoTime(); double step = l.lastNanos == 0 ? FRAME_MS / 1000.0 : (now - l.lastNanos) / 1e9; l.lastNanos = now;
            l.out = steer(l, e, measured, step); l.error = e; if (l.cr) crPower[l.index] = l.out; else motorPower[l.index] = l.out; return;
        }
        double dt = FRAME_MS / 1000.0, d = Double.isNaN(l.last) ? 0 : (e - l.last) / dt;
        l.last = e;
        // With an integral zone (izone > 0, a position loop): the integral only builds within it, so a long turn does not wind it
        // up, and it starts again from 0 inside the tolerance or once the reading crosses the target. Without one, as before.
        if (l.izone > 0 && !vel) {
            if (Math.abs(e) <= l.tol || (!Double.isNaN(l.lastE) && Math.signum(e) != Math.signum(l.lastE))) l.integral = 0;
            else if (Math.abs(e) < l.izone) l.integral = clamp(l.integral + e * dt, -1e6, 1e6);
        } else l.integral = clamp(l.integral + e * dt, -1e6, 1e6);
        l.lastE = e;
        double out = l.kP * e + l.kI * l.integral + l.kD * d + l.kG;
        if (vel) out += l.kF * l.target + l.kS * Math.signum(l.target);
        else if (Math.abs(e) > l.tol) out += l.kS * Math.signum(e);
        l.out = clamp(out, -1, 1); l.error = e;
        if (l.cr) crPower[l.index] = l.out; else motorPower[l.index] = l.out;
    }

    static double wrapOf(double x, double wrap) { if (!(wrap > 0)) return x; x %= wrap; if (x > wrap / 2) x -= wrap; if (x < -wrap / 2) x += wrap; return x; }
    /**
     * One step of turning a swerve pod to its angle (ui/sim-chassis-cal.js steerStep is the reference, step for step).
     * A continuous servo is a speed, not a force: it turns only past a start power that differs each way, tops out at a speed,
     * and does what it is told about lead seconds later (a different time each way); it slows only when its power goes to
     * nothing (it brakes), and from a standstill it lurches rather than creeps. So, from outside the zone, an approach: the speed
     * asked for only ever goes up (K times the distance left once the commands still on their way have played out, full power
     * when far), then the power is cut at the point from which the wheel stops a little short of the target. What is left is
     * done with pushes: the creep power for the distance over the speed a push from rest really gives, then off until the wheel
     * has moved and stopped; what each push did corrects the next. Inside the tolerance the power is off, and once at rest it
     * stays off until the reading is clearly out again. A wheel that gets nowhere gets more creep power that way until it moves
     * on, and gives it back as it does.
     */
    static final int PIPE = 128;
    double steer(TorqueDebugLoop l, double e, double measured, double dt) {
        double g = l.kP < 0 ? -1 : 1, K = Math.abs(l.kP);
        dt = clamp(dt, .002, .1); l.st += dt;
        // The middle of the last three readings: one wild reading (a motor starting disturbs the encoder's voltage) is dropped.
        if (l.rawN < 3) l.raw[l.rawN++] = measured; else { l.raw[0] = l.raw[1]; l.raw[1] = l.raw[2]; l.raw[2] = measured; }
        double off = 0;
        if (l.rawN == 3) { double a0 = wrapOf(l.raw[0] - measured, l.wrap), b0 = wrapOf(l.raw[1] - measured, l.wrap); off = Math.max(Math.min(a0, b0), Math.min(Math.max(a0, b0), 0)); }
        double m = measured + off, ef = wrapOf(e - off, l.wrap), a = Math.abs(ef), dir = ef < 0 ? -1 : 1;
        if (l.hN < 5) { l.hT[l.hN] = l.st; l.hM[l.hN++] = m; } else { for (int i = 0; i < 4; i++) { l.hT[i] = l.hT[i + 1]; l.hM[i] = l.hM[i + 1]; } l.hT[4] = l.st; l.hM[4] = m; }
        l.speed = l.hN < 3 ? 0 : Math.abs(wrapOf(m - l.hM[0], l.wrap)) / (l.st - l.hT[0]);
        // What the commands still on their way will add. A command shows lead seconds after it is given and lasts until the next
        // step, so the last one goes on the list now, with the time it really lasted: when it starts to show, when it has all
        // shown, how far it carries the wheel.
        if (l.cmdV != 0) {
            if (l.pipeN == PIPE) { l.pipeHead = (l.pipeHead + 1) % PIPE; l.pipeN--; }
            int at = (l.pipeHead + l.pipeN) % PIPE; l.pipeFrom[at] = l.st - dt + l.cmdLead; l.pipeAt[at] = l.st + l.cmdLead; l.pipeV[at] = l.cmdV * dt; l.pipeN++; l.cmdV = 0;
        }
        while (l.pipeN > 0 && l.pipeAt[l.pipeHead] <= l.st) { l.pipeHead = (l.pipeHead + 1) % PIPE; l.pipeN--; }
        double trav = 0; int coming = 0;
        for (int i = 0; i < l.pipeN; i++) { int j = (l.pipeHead + i) % PIPE; if (l.pipeAt[j] > l.st) { trav += l.pipeV[j] * Math.min(1, (l.pipeAt[j] - l.st) / (l.pipeAt[j] - l.pipeFrom[j])); coming++; } }
        boolean idle = coming == 0 && l.speed <= l.still;
        // Where an approach's braking stop left the wheel: short of the target (+) or past it (-). The tuner sets lead by it.
        if (l.pend != 0 && idle) { l.stops++; l.stopErr = dir == l.pend ? a : -a; l.stopWay = g * l.pend; l.stopFull = l.pendFull; l.pend = 0; }
        if (l.rest) { if (a <= l.tol * 1.6) return 0; l.rest = false; }
        // Inside the tolerance the power is off. It is at rest once it has stayed there, stopped, for 80 ms: a push that only
        // springs the pod (it comes back) or shifts the reading does not count as arriving.
        if (a <= l.tol) { l.fire = 0; l.tryT = 0; l.tryM = Double.NaN; l.inT += dt; if (idle && l.inT >= .08) { l.rest = true; l.wait = 0; l.from = Double.NaN; } return 0; }
        // Stopped a little outside the tolerance but well inside what is allowed (the tolerance is 0.6 of that): left alone. A
        // push from a standstill is a lurch, and would as likely knock it out as bring it in.
        if (a <= l.tol * 1.35 && idle && l.fire <= 0 && l.wait <= 0) { l.tryT = 0; l.tryM = Double.NaN; l.inT += dt; if (l.inT >= .08) { l.rest = true; l.from = Double.NaN; } return 0; }
        l.inT = 0;
        // Outside the zone it is an approach. An approach gets one run in: once it has cut its power near the target, what is
        // left is done with pushes from a standstill.
        if (a > l.zone) { l.wait = 0; l.fire = 0; l.from = Double.NaN; if (!l.run) { l.vm = 0; l.runT = 0; } l.run = true; }
        // A push under way: the rest of it, then power off until the wheel has moved and stopped (or lag passes with nothing).
        if (l.fire > 0) { l.fire -= dt; return g * l.fireDir * l.firePow; }
        if (l.wait > 0) { l.wait -= dt; l.lagLeft -= dt; if (l.speed > l.still) l.moved = true; if (l.wait > 0 && (l.moved ? l.speed > l.still : l.lagLeft > 0)) return 0; l.wait = 0; }
        if (idle && a <= l.zone) {
            // Stopped a little off: a push. From a standstill a pod does not creep, it lurches, further than its steady speed
            // says, so the push is the creep power for a time: the distance over the speed a push from rest really gives. What
            // the last push did corrects that for next time, each way.
            boolean pos = g * dir > 0;
            if (!Double.isNaN(l.from)) {
                double went = l.fireDir * wrapOf(m - l.from, l.wrap); boolean wasPos = g * l.fireDir > 0; double gain = wasPos ? l.gainP : l.gainN;
                // Nothing moved (a sticky spot): more power and a little longer. It moved: half of that extra power back, and
                // further or less far than aimed makes the next one shorter or longer in proportion.
                if (went < l.tol * .25) { if (wasPos) l.boostP = Math.min(.25, l.boostP + .025); else l.boostN = Math.min(.25, l.boostN + .025); gain = Math.max(.25, gain * .8); }
                else { if (wasPos) l.boostP *= .5; else l.boostN *= .5; gain = Math.max(.25, Math.min(4, gain * Math.pow(Math.max(.5, Math.min(2, went / l.aim)), .7))); }
                if (wasPos) l.gainP = gain; else l.gainN = gain;
            }
            double want = (a - l.tol * .3) / (pos ? l.rP * l.gainP : l.rN * l.gainN), time = Math.max(.006, Math.min(.12, want));
            l.tryT = 0; l.tryM = Double.NaN; l.from = m; l.aim = a - l.tol * .3; l.fireDir = dir; l.firePow = Math.min(1, pos ? l.cP + l.boostP : l.cN + l.boostN); l.fire = time - dt; l.wait = l.lag + .4; l.lagLeft = l.lag; l.moved = false;
            return g * dir * l.firePow;
        }
        // The approach. A continuous servo slows down only when its power goes to nothing (it brakes); given less power it just
        // runs on. So the speed asked for only ever goes up (K times the distance left once the commands on their way have
        // played out, full power when far), and then the power is cut, at the point from which the wheel stops a little short
        // of the target (ease): a push finishes it. Stopping short is cheap; going past means coming back.
        l.from = Double.NaN; double ap = ef - trav, A = Math.abs(ap), D = ap < 0 ? -1 : 1; boolean pos = g * D > 0; double lead = pos ? l.leadP : l.leadN;
        // Trying for longer than a command takes to show with nothing to show for it: this spot takes more power than was
        // measured, so the creep gets more, that way only, until the wheel moves on; each tolerance of progress takes some back.
        if (Double.isNaN(l.tryM) || Math.abs(wrapOf(m - l.tryM, l.wrap)) > l.tol) { if (!Double.isNaN(l.tryM)) { l.boostP *= .85; l.boostN *= .85; } l.tryM = m; l.tryT = 0; }
        l.tryT += dt;
        if (!l.run) return 0;
        if (A <= l.ease || D != dir) { if (l.runDir != 0) { l.pend = l.runDir; l.pendFull = l.vm >= l.vmax * .97; } l.run = false; l.vm = 0; l.runDir = 0; return 0; }
        if (l.tryT > lead + .08) { if (pos) l.boostP = Math.min(.25, l.boostP + .4 * dt); else l.boostN = Math.min(.25, l.boostN + .4 * dt); }
        double c = pos ? l.cP : l.cN, vc = pos ? l.vP : l.vN; l.vm = Math.max(l.vm, Math.min(l.vmax, Math.max(vc, K * (A - l.ease)))); boolean full = l.vm >= l.vmax * .97;
        double u = full ? 1 : Math.min(1, c + (pos ? l.boostP : l.boostN) + (l.vm - vc) / l.slope);
        // A crawling wheel stops almost where it is when the power goes; from a sixth of top speed up it runs on for the whole lead.
        l.runDir = D; l.runT += dt; l.cmdV = D * (full ? l.vmax : l.vm); l.cmdLead = lead * Math.max(.3, Math.min(1, l.vm / (l.vmax * .17)));
        return g * D * u;
    }

    /** Once a loop: a motor's power. One let go starts its stall count again now, not when its current is next read: a rest between two launches can be shorter than that. */
    void powerMotor(int m) {
        if (Math.abs(motorPower[m]) <= 0.05) motorOverSince[m] = 0;
        motors.get(m).setPower(motorCut[m] ? 0 : motorPower[m]);
    }

    void stall(int m, long now) {
        if (Math.abs(motorPower[m]) > 0.05 && motorAmps[m] > STALL_AMPS) { if (motorOverSince[m] == 0) motorOverSince[m] = now; else if (now - motorOverSince[m] > STALL_MS) { motorCut[m] = true; endLoop(false, m); } }
        else motorOverSince[m] = 0;
    }

    void stopOutputs(boolean all) {
        stopOutputs(all, false);
    }

    void stopOutputs(boolean all, boolean keepTurn) {
        loop = null; loops.clear(); bursts.clear();
        TorqueDebugTurn t = imuTurn; if (!keepTurn && t != null) { t.stop(); releaseTurn(t); }
        if (chassisPulse != null) chassisPulse.finish("Stopped.");
        java.util.Arrays.fill(motorPower, 0);
        java.util.Arrays.fill(crPower, 0);
        java.util.Arrays.fill(lightOn, false);
        for (int i = 0; i < servos.size(); i++) if (all || !servoLatched[i]) servoOn[i] = false;
    }

    void setLight(int i, boolean on) {
        HardwareDevice d = lights.get(i);
        try { if (d instanceof LED) ((LED) d).enable(on); else if (d instanceof RevBlinkinLedDriver) ((RevBlinkinLedDriver) d).setPattern(on ? RevBlinkinLedDriver.BlinkinPattern.WHITE : RevBlinkinLedDriver.BlinkinPattern.BLACK); else if (on) call(d, "setColor", 0xFFFFFFFF); else call(d, "turnAllOff"); } catch (RuntimeException ignored) { }
    }

    // ---- what is really plugged in
    static Matcher placeOf(HardwareDevice d) {
        try { Matcher m = I2C_PLACE.matcher(String.valueOf(d.getConnectionInfo())); return m.find() ? m : null; } catch (RuntimeException e) { return null; }
    }

    static boolean busy(LynxNackException e) {
        LynxNack.StandardReasonCode why = e.getNack().getNackReasonCodeAsEnum();
        return why == LynxNack.StandardReasonCode.I2C_MASTER_BUSY || why == LynxNack.StandardReasonCode.I2C_OPERATION_IN_PROGRESS;
    }

    /** The hub reads one byte from the address: only a device that is there can acknowledge it. */
    boolean answers(LynxModule hub, int bus, int address) throws InterruptedException {
        I2cAddr at = I2cAddr.create7bit(address);
        try {
            return hub.acquireI2cLockWhile(() -> {
                for (;;) { try { new LynxI2cReadSingleByteCommand(hub, bus, at).send(); break; } catch (LynxNackException e) { if (!busy(e)) throw e; } }
                for (;;) { try { return new LynxI2cReadStatusQueryCommand(hub, bus, 1).sendReceive().getBytes().length == 1; } catch (LynxNackException e) { if (!busy(e)) return false; } }
            });
        } catch (LynxNackException | RobotCoreException | RuntimeException e) { return false; }
    }

    double portVolts(LynxModule hub, int port) throws InterruptedException {
        try { return new LynxGetADCCommand(hub, LynxGetADCCommand.Channel.user(port), LynxGetADCCommand.Mode.ENGINEERING).sendReceive().getValue() / 1000.0; } catch (LynxNackException | RuntimeException e) { return Double.NaN; }
    }

    boolean pauseProbes() {
        TorqueDebugTurn t = turnRunning();
        return t != null && t.automatic || hubUnresponsive();
    }

    void watchHub() {
        int count = I2C_LAST - I2C_FIRST + 1, total = hubs.size() * I2C_BUSES * count, next = 0, beat = 0;
        boolean[][][] wanted = new boolean[hubs.size()][I2C_BUSES][128], found = new boolean[hubs.size()][I2C_BUSES][128];
        double[][] volts = new double[hubs.size()][ANALOG_PORTS];
        for (double[] v : volts) Arrays.fill(v, Double.NaN);
        // Never send an independent address probe to the Hub's IMU, even before its location is known.
        boolean[][][] reserved = new boolean[hubs.size()][I2C_BUSES][128];
        for (int h = 0; h < hubs.size(); h++) reserved[h][0][0x28] = true;
        for (int k = 0; k < i2cPlace.length; k++) {
            int[] p = i2cPlace[k];
            if (p == null || p[1] >= I2C_BUSES) continue;
            if (i2c.get(k) instanceof IMU) reserved[p[0]][p[1]][p[2]] = true;
            else wanted[p[0]][p[1]][p[2]] = true;
        }
        boolean swept = false;
        try {
            while (running) {
                if (pauseProbes()) { Thread.sleep(WATCH_MS); continue; }
                for (int h = 0; h < hubs.size(); h++) for (int bus = 0; bus < I2C_BUSES; bus++) for (int a = 0; a < 128; a++)
                    if (!reserved[h][bus][a] && (wanted[h][bus][a] || found[h][bus][a]) && !pauseProbes()) found[h][bus][a] = answers(hubs.get(h), bus, a);
                if (beat++ % ANALOG_EVERY == 0) for (int h = 0; h < hubs.size(); h++) for (int port = 0; port < ANALOG_PORTS && !pauseProbes(); port++) volts[h][port] = portVolts(hubs.get(h), port);
                int[] on = i2cOn.clone();
                for (int k = 0; k < on.length; k++) {
                    int[] p = i2cPlace[k];
                    if (p == null || p[1] >= I2C_BUSES || reserved[p[0]][p[1]][p[2]] || pauseProbes()) continue;
                    int now = found[p[0]][p[1]][p[2]] ? 1 : 0;
                    // Plugged in after the robot started: the SDK tried to set it up then, and could not.
                    if (on[k] == 0 && now == 1 && i2c.get(k) instanceof I2cDeviceSynchDevice && !"imu".equals(i2cKinds.get(k))) { try { ((I2cDeviceSynchDevice<?>) i2c.get(k)).initialize(); } catch (RuntimeException ignored) { } }
                    on[k] = now;
                }
                i2cOn = on;
                hubWatch = hubWatchJson(found, volts, swept);
                for (int n = swept ? Math.min(I2C_SWEEP_EACH, total) : total - next; n > 0 && running && !pauseProbes(); n--, next = (next + 1) % total) {
                    int a = next % count, bus = next / count % I2C_BUSES, h = next / count / I2C_BUSES;
                    if (!reserved[h][bus][I2C_FIRST + a]) found[h][bus][I2C_FIRST + a] = answers(hubs.get(h), bus, I2C_FIRST + a);
                }
                if (!swept && next == 0 && !pauseProbes()) { swept = true; hubWatch = hubWatchJson(found, volts, true); }
                Thread.sleep(WATCH_MS);
            }
        } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    String hubWatchJson(boolean[][][] found, double[][] volts, boolean swept) {
        StringBuilder b = new StringBuilder(",\"b\":[");
        for (int h = 0; h < hubs.size(); h++) {
            if (h > 0) b.append(',');
            b.append("{\"h\":").append(hubs.get(h).getModuleAddress()).append(",\"swept\":").append(swept).append(",\"found\":[");
            for (int bus = 0; bus < I2C_BUSES; bus++) { if (bus > 0) b.append(','); b.append('['); boolean first = true; for (int a = 0; a < 128; a++) if (found[h][bus][a]) { if (!first) b.append(','); first = false; b.append(a); } b.append(']'); }
            b.append("],\"a\":[");
            for (int port = 0; port < ANALOG_PORTS; port++) { if (port > 0) b.append(','); b.append(num(volts[h][port])); }
            b.append("]}");
        }
        return b.append(']').toString();
    }

    // ---- readings
    void pollI2c(int k, long now) {
        if (i2c.get(k) instanceof IMU) {
            imuAt[k] = 0;
            i2cLast[k] = readI2c(k);
        } else i2cLast[k] = i2cOn[k] == 0 || i2cOn[k] == -1 ? null : readI2c(k);
        i2cAt[k] = now;
    }
    String readI2c(int k) {
        HardwareDevice d = i2c.get(k);
        try {
            StringBuilder b = new StringBuilder("{");
            switch (i2cKinds.get(k)) {
                case "imu": {
                    IMU imu = (IMU) d; YawPitchRollAngles a = imu.getRobotYawPitchRollAngles(); AngularVelocity w = imu.getRobotAngularVelocity(AngleUnit.DEGREES);
                    if (!fresh(a.getAcquisitionTime()) || !fresh(w.acquisitionTime) || !Double.isFinite(a.getYaw(AngleUnit.DEGREES)) ||
                            !Double.isFinite(a.getPitch(AngleUnit.DEGREES)) || !Double.isFinite(a.getRoll(AngleUnit.DEGREES)) ||
                            !Float.isFinite(w.xRotationRate) || !Float.isFinite(w.yRotationRate) || !Float.isFinite(w.zRotationRate) || hubUnresponsive()) return null;
                    imuAt[k] = Math.min(a.getAcquisitionTime(), w.acquisitionTime);
                    put(b, "yaw", a.getYaw(AngleUnit.DEGREES)); put(b, "pitch", a.getPitch(AngleUnit.DEGREES)); put(b, "roll", a.getRoll(AngleUnit.DEGREES)); put(b, "wx", w.xRotationRate); put(b, "wy", w.yRotationRate); put(b, "wz", w.zRotationRate);
                    long attitude = a.getAcquisitionTime(), age = System.nanoTime() - attitude;
                    if (attitude > 0 && age >= 0 && age <= 100_000_000) put(b, "attitudeTime", attitude / 1e9);
                    if ("LynxEmbeddedBNO055IMUNew".equals(d.getClass().getSimpleName())) readHubAcceleration(b, d);
                    // One orientation read a frame; Torque builds the orientation from yaw, pitch and roll (DeckChassisTune.quatIn). An IMU
                    // the SDK could not start (a configuration naming the other chip) reads all zeros here: yaw -180, pitch 0, roll 0.
                    break;
                }
                case "pinpoint": {
                    GoBildaPinpointDriver p = (GoBildaPinpointDriver) d; p.update();
                    put(b, "x", p.getPosX(DistanceUnit.MM)); put(b, "y", p.getPosY(DistanceUnit.MM)); put(b, "h", p.getHeading(AngleUnit.DEGREES)); put(b, "ex", p.getEncoderX()); put(b, "ey", p.getEncoderY()); put(b, "status", String.valueOf(p.getDeviceStatus()));
                    put(b, "vx", call(p, "getVelX", DistanceUnit.MM)); put(b, "vy", call(p, "getVelY", DistanceUnit.MM)); put(b, "vh", call(p, "getHeadingVelocity", UnnormalizedAngleUnit.DEGREES)); put(b, "rate", call(p, "getFrequency"));
                    break;
                }
                case "otos": {
                    SparkFunOTOS o = (SparkFunOTOS) d; SparkFunOTOS.Pose2D p = o.getPosition();
                    put(b, "x", p.x); put(b, "y", p.y); put(b, "h", p.h);
                    Object v = call(o, "getVelocity"), c = call(o, "getAcceleration");
                    put(b, "vx", field(v, "x")); put(b, "vy", field(v, "y")); put(b, "vh", field(v, "h")); put(b, "ax", field(c, "x")); put(b, "ay", field(c, "y")); put(b, "ah", field(c, "h"));
                    break;
                }
                case "color": {
                    NormalizedRGBA c = ((NormalizedColorSensor) d).getNormalizedColors();
                    put(b, "r", c.red); put(b, "g", c.green); put(b, "b", c.blue); put(b, "a", c.alpha);
                    if (d instanceof DistanceSensor) put(b, "d", ((DistanceSensor) d).getDistance(DistanceUnit.CM));
                    break;
                }
                case "distance": put(b, "d", ((DistanceSensor) d).getDistance(DistanceUnit.CM)); break;
                case "octoquad": readOctoQuad(b, d); break;
                default: readOther(b, d); break;
            }
            return b.append('}').toString();
        } catch (RuntimeException e) { return "{\"error\":" + str(e.getClass().getSimpleName()) + "}"; }
    }

    // Read a BNO055's ACC_DATA_X_LSB through Z_MSB in one transaction on the driver's own client.
    // Torque Debug initialized the SDK's default m/s² units (100 counts per m/s²). The chip is rotated
    // -90° about Z inside a REV hub, the same transform used by RevHubOrientationOnRobot for angular rates.
    static void readHubAcceleration(StringBuilder b, HardwareDevice imu) {
        Object sample = call(call(imu, "getDeviceClient"), "readTimeStamped", 0x08, 6);
        Object data = field(sample, "data"), stamp = field(sample, "nanoTime");
        if (!(data instanceof byte[]) || ((byte[]) data).length != 6 || !(stamp instanceof Long)) return;
        long time = (Long) stamp, age = System.nanoTime() - time;
        if (time <= 0 || age < 0 || age > 100_000_000) return;
        byte[] v = (byte[]) data;
        double g = 100 * 9.80665;
        put(b, "gx", (short) ((v[2] & 255) | v[3] << 8) / g);
        put(b, "gy", -(short) ((v[0] & 255) | v[1] << 8) / g);
        put(b, "gz", (short) ((v[4] & 255) | v[5] << 8) / g);
        put(b, "accelTime", time / 1e9);
    }

    /** Every other I2C driver in the SDK, by what it can do: docs/I2C-DEVICES.md lists them. By name, since which of them a robot has depends on its SDK, and one missing must not stop this file building. */
    void readOther(StringBuilder b, HardwareDevice d) {
        Object turned = call(d, "getAngularOrientation", AxesReference.INTRINSIC, AxesOrder.ZYX, AngleUnit.DEGREES), rate = call(d, "getAngularVelocity", AngleUnit.DEGREES), push = call(d, "getAcceleration");
        put(b, "yaw", field(turned, "firstAngle")); put(b, "pitch", field(turned, "secondAngle")); put(b, "roll", field(turned, "thirdAngle")); put(b, "wx", field(rate, "xRotationRate")); put(b, "wy", field(rate, "yRotationRate")); put(b, "wz", field(rate, "zRotationRate"));
        put(b, "gx", field(push, "xAccel")); put(b, "gy", field(push, "yAccel")); put(b, "gz", field(push, "zAccel"));
        put(b, "dir", call(d, "getDirection")); put(b, "angle", call(d, "getAngle")); put(b, "strength", call(d, "getStrength")); put(b, "signal", call(d, "signalDetected"));
        put(b, "light", call(d, "getLightDetected")); put(b, "d", call(d, "getDistanceAsync", DistanceUnit.CM));
        Object seen = call(d, "blocks"), arrows = call(d, "arrows");
        if (seen instanceof Object[]) { Object[] list = (Object[]) seen; put(b, "blocks", list.length); if (list.length > 0) { put(b, "id", field(list[0], "id")); put(b, "x", field(list[0], "x")); put(b, "y", field(list[0], "y")); put(b, "w", field(list[0], "width")); put(b, "t", field(list[0], "height")); } }
        if (arrows instanceof Object[]) put(b, "arrows", ((Object[]) arrows).length);
    }

    static boolean octoQuadDriver(HardwareDevice d) {
        for (Class<?> c = d.getClass(); c != null; c = c.getSuperclass()) {
            String name = c.getSimpleName();
            if ("OctoQuadImpl".equals(name) || "OctoQuadFTC".equals(name) || "OctoQuad".equals(name)) return true;
        }
        return false;
    }

    static void readOctoQuad(StringBuilder b, HardwareDevice d) {
        Object chip = call(d, "getChipId");
        if (!(chip instanceof Number) || ((Number) chip).intValue() != 0x51) { put(b, "error", "OctoQuad did not answer"); return; }
        Object firmware = call(d, "getFirmwareVersionString"), encoders = call(d, "readAllEncoderData");
        Object at = field(encoders, "positions"), speed = field(encoders, "velocities");
        Object valid = call(encoders, "isDataValid");
        if (valid == null) valid = field(encoders, "crcOk");
        // Firmware 2's SDK data block had no CRC status. The matching newer driver must validate its data.
        if (!(firmware instanceof String) || !(at instanceof int[]) || ((int[]) at).length != 8 ||
            (valid == null ? !((String) firmware).startsWith("2.") : !Boolean.TRUE.equals(valid))) {
            put(b, "error", "No valid OctoQuad data for this firmware"); return;
        }
        put(b, "firmware", firmware);
        for (int i = 0; i < 8; i++) put(b, "e" + i, ((int[]) at)[i]);
        if (speed instanceof short[] && ((short[]) speed).length == 8)
            for (int i = 0; i < 8; i++) put(b, "s" + i, ((short[]) speed)[i]);
    }

    static final Map<String, Method> METHODS = new HashMap<>();
    /** What a device answers when asked by name, or null when it has no such thing or the asking fails. */
    static Object call(Object o, String name, Object... args) {
        if (o == null) return null;
        String key = o.getClass().getName() + "." + name + "/" + args.length;
        try {
            if (!METHODS.containsKey(key)) {
                Method found = null;
                for (Method m : o.getClass().getMethods()) {
                    if (!m.getName().equals(name) || m.getParameterTypes().length != args.length) continue;
                    boolean fits = true;
                    for (int i = 0; i < args.length; i++) if (!m.getParameterTypes()[i].isPrimitive() && !m.getParameterTypes()[i].isInstance(args[i])) fits = false;
                    if (fits) { found = m; break; }
                }
                METHODS.put(key, found);
            }
            Method m = METHODS.get(key);
            return m == null ? null : m.invoke(o, args);
        } catch (ReflectiveOperationException | RuntimeException e) { return null; }
    }

    static void put(StringBuilder b, String key, Object v) {
        if (v == null) return;
        if (b.length() > 1) b.append(',');
        b.append(str(key)).append(':');
        if (v instanceof Number) b.append(num(((Number) v).doubleValue())); else if (v instanceof Boolean) b.append(v); else b.append(str(String.valueOf(v)));
    }

    String frame(double t, double loopMs, double volts, long now) {
        StringBuilder b = new StringBuilder(512);
        b.append("{\"t\":").append(num(t)).append(",\"loop\":").append(num(loopMs)).append(",\"v\":").append(num(volts)).append(",\"m\":[");
        for (int i = 0; i < motors.size(); i++) { DcMotorEx m = motors.get(i); if (i > 0) b.append(','); b.append('[').append(m.getCurrentPosition()).append(',').append(num(m.getVelocity())).append(',').append(num(motorCut[i] ? 0 : motorPower[i])).append(',').append(num(motorAmps[i])).append(',').append(motorCut[i] ? 1 : 0).append(',').append(motorReads[i]).append(']'); }
        b.append("],\"s\":[");
        for (int i = 0; i < servos.size(); i++) { if (i > 0) b.append(','); b.append('[').append(num(servoPos[i])).append(',').append(servoOn[i] ? 1 : 0).append(',').append(servoLatched[i] ? 1 : 0).append(']'); }
        b.append("],\"c\":[");
        for (int i = 0; i < crservos.size(); i++) { if (i > 0) b.append(','); b.append(num(crPower[i])); }
        b.append("],\"d\":[");
        for (int i = 0; i < digitals.size(); i++) { if (i > 0) b.append(','); b.append(digitals.get(i).getState() ? 1 : 0); }
        b.append("],\"touch\":[");
        for (int i = 0; i < touches.size(); i++) { if (i > 0) b.append(','); b.append(touches.get(i).isPressed() ? 1 : 0); }
        b.append("],\"l\":[");
        for (int i = 0; i < lights.size(); i++) { if (i > 0) b.append(','); b.append(lightOn[i] ? 1 : 0); }
        b.append("],\"a\":[");
        for (int i = 0; i < analogs.size(); i++) { if (i > 0) b.append(','); b.append(num(analogs.get(i).getVoltage())); }
        b.append("],\"i\":[");
        for (int i = 0; i < i2c.size(); i++) { if (i > 0) b.append(','); b.append("{\"age\":").append(i2cLast[i] == null ? "null" : String.valueOf(now - i2cAt[i])).append(",\"at\":").append(i2cAt[i]).append(",\"v\":").append(i2cLast[i] == null ? "null" : i2cLast[i]).append('}'); }
        boolean down = hubUnresponsive();
        b.append("],\"hubUnresponsive\":").append(down).append(",\"on\":[");
        int[] on = i2cOn;
        TorqueDebugTurn active = turnRunning();
        for (int k = 0; k < i2c.size(); k++) {
            if (k > 0) b.append(',');
            int state = on[k];
            if (i2c.get(k) instanceof IMU) {
                boolean turning = active != null && active.i2cIndex == k;
                long at = turning ? active.robot.headingTime() : imuAt[k];
                boolean waiting = turning ? at == 0 && active.headingFault == null : i2cAt[k] == 0;
                state = down ? 0 : waiting ? -1 : fresh(at) ? 1 : 0;
            }
            b.append(state == -2 ? "null" : String.valueOf(state));
        }
        b.append(']').append(hubWatch);
        TorqueDebugLoop l = loop;
        if (l != null) b.append(",\"q\":{\"actuator\":").append(str(l.actuator)).append(",\"target\":").append(num(l.target)).append(",\"error\":").append(num(l.error)).append(",\"out\":").append(num(l.out)).append('}');
        if (!bursts.isEmpty()) { b.append(",\"bu\":["); boolean first = true; for (TorqueDebugBurst x : bursts) { if (!first) b.append(','); first = false; b.append("{\"a\":").append(str(x.actuator)).append(",\"n\":").append(x.id).append(",\"done\":").append(x.phase == 2 ? 1 : 0).append(",\"v\":").append(num(x.speed)).append(",\"c\":").append(num(x.coast)).append(",\"d\":").append(num(x.delay)).append(",\"t\":").append(num(x.travel)).append('}'); } b.append(']'); }
        if (!loops.isEmpty()) { b.append(",\"ql\":["); boolean first = true; for (TorqueDebugLoop x : loops) { if (!first) b.append(','); first = false; b.append("{\"a\":").append(str(x.actuator)).append(",\"e\":").append(num(x.error)).append(",\"o\":").append(num(x.out)).append(",\"s\":").append(num(x.speed)); if (x.steer) b.append(",\"b\":[").append(num(x.boostP)).append(',').append(num(x.boostN)).append(',').append(num(x.gainP)).append(',').append(num(x.gainN)).append("],\"x\":[").append(x.stops).append(',').append(num(x.stopErr)).append(',').append(num(x.stopWay)).append(',').append(x.stopFull ? 1 : 0).append(']'); b.append('}'); } b.append(']'); }
        TorqueDebugTurn tt = imuTurn;
        if (tt != null) b.append(",\"tt\":").append(tt.json());
        if (chassisPulse != null) b.append(",\"cp\":").append(chassisPulse.json());
        if (!webcams.isEmpty()) { if (camLast == null || now - camAt >= 100) { camLast = cameraJson(now); camAt = now; } b.append(",\"cam\":").append(camLast); }
        return b.append('}').toString();
    }

    // ---- the camera. Its controls can take a moment and need a streaming camera, so a thread of its own sets them.
    void startCamera() {
        if (webcams.isEmpty()) return;
        tryOpenCamera();
        Thread t = new Thread(this::cameraThread, "Torque Debug camera"); t.setDaemon(true); t.start();
    }
    void tryOpenCamera() {
        try { openCamera(); }
        catch (RuntimeException e) { cameraError = String.valueOf(e.getMessage()); portal = null; aprilTag = null; }
    }
    // AprilTag takes its lens numbers only as it is built.
    void openCamera() {
        cameraError = null;
        double[] lens = camLens;
        AprilTagProcessor.Builder tags = new AprilTagProcessor.Builder();
        if (lens != null) tags.setLensIntrinsics(lens[0], lens[1], lens[2], lens[3]);
        aprilTag = tags.build();
        VisionPortal.Builder builder = new VisionPortal.Builder().setCamera(webcams.get(camIndex)).addProcessor(aprilTag);
        // Otherwise the SDK writes its version and frame rate across the picture. By name, so that an SDK without it still builds this file.
        try { VisionPortal.Builder.class.getMethod("setShowStatsOverlay", boolean.class).invoke(builder, false); } catch (ReflectiveOperationException | RuntimeException ignored) { }
        portal = builder.build();
    }
    // Stopping can come while the camera thread opens a new portal. Whichever thread is last closes whichever portal is current, so none keeps the camera after the op mode ends.
    void closePortal() {
        synchronized (portalLock) {
            VisionPortal open = portal;
            if (open == null || open == closedPortal) return;
            closedPortal = open;
            open.close();
        }
    }
    // Many cheap cameras have no gain control: their exposure still works, and the range says so with 0,0.
    String gainRange(GainControl gain) { try { return gain.getMinGain() + "," + gain.getMaxGain(); } catch (RuntimeException e) { return "0,0"; } }
    void setGain(GainControl gain, int g) { try { gain.setGain(g); camGain = g; } catch (RuntimeException ignored) { } }
    /** What the camera itself says now: asking for an exposure does not prove it took. */
    void exposureRead(ExposureControl exposure) { try { camExposureRead = exposure.getExposure(TimeUnit.MILLISECONDS); } catch (RuntimeException e) { camExposureRead = Double.NaN; } }
    static String exposureModes(ExposureControl exposure) {
        StringBuilder b = new StringBuilder("[");
        for (ExposureControl.Mode m : ExposureControl.Mode.values()) if (m != ExposureControl.Mode.Unknown && exposure.isModeSupported(m)) { if (b.length() > 1) b.append(','); b.append(str(m.name())); }
        return b.append(']').toString();
    }
    /** Many webcams call their automatic exposure aperture priority. Null: this one has none. */
    static ExposureControl.Mode automatic(ExposureControl exposure) {
        for (ExposureControl.Mode m : new ExposureControl.Mode[] { ExposureControl.Mode.ContinuousAuto, ExposureControl.Mode.Auto, ExposureControl.Mode.AperturePriority }) if (exposure.isModeSupported(m)) return m;
        return null;
    }
    boolean streaming() { VisionPortal open = portal; return open != null && open.getCameraState() == VisionPortal.CameraState.STREAMING; }
    /** A lens or a camera: what opens the camera again. False: this line is neither, or changes nothing. */
    boolean takeReopen(String[] f) {
        if ("K".equals(f[0])) camLens = "off".equals(f[1]) ? null : new double[] { Double.parseDouble(f[1]), Double.parseDouble(f[2]), Double.parseDouble(f[3]), Double.parseDouble(f[4]) };
        else if ("W".equals(f[0])) {
            int i = webcamNames.indexOf(f[1]);
            if (i < 0) { cameraError = "The configuration has no webcam named " + f[1]; return false; }
            if (i == camIndex && portal != null) return false;
            camIndex = i;
        }
        else return false;
        return true;
    }
    /** While a camera is not streaming, one that cannot open (its cable, say) must not stop another being asked for. */
    boolean reopenAsked() {
        for (Iterator<String[]> it = cameraCommands.iterator(); it.hasNext(); ) {
            String[] f = it.next();
            if (!"K".equals(f[0]) && !"W".equals(f[0])) continue;
            it.remove();
            try { if (takeReopen(f)) return true; } catch (RuntimeException e) { cameraError = String.valueOf(e.getMessage()); }
        }
        return false;
    }
    void cameraThread() {
        try {
            boolean reopened = false;
            while (running) {
                boolean reopen = false;
                while (running && !reopen && !streaming()) { VisionPortal open = portal; if (open != null && open.getCameraState() == VisionPortal.CameraState.ERROR) camOpening = false; reopen = reopenAsked(); if (!reopen) Thread.sleep(50); }
                if (!running) return;
                if (!reopen) {
                    ExposureControl exposure = portal.getCameraControl(ExposureControl.class);
                    GainControl gain = portal.getCameraControl(GainControl.class);
                    cameraRange = "[" + exposure.getMinExposure(TimeUnit.MILLISECONDS) + "," + exposure.getMaxExposure(TimeUnit.MILLISECONDS) + "," + gainRange(gain) + "]";
                    camModes = exposureModes(exposure);
                    exposureRead(exposure);
                    if (reopened) {
                        try {
                            aprilTag.setDecimation((float) camDecimation);
                            if (!Double.isNaN(camExposure)) { exposure.setMode(ExposureControl.Mode.Manual); Thread.sleep(50); exposure.setExposure((long) camExposure, TimeUnit.MILLISECONDS); Thread.sleep(20); setGain(gain, (int) camGain); }
                        } catch (RuntimeException e) { cameraError = String.valueOf(e.getMessage()); }
                    }
                    camOpening = false;
                    while (running && !reopen) {
                        String[] f = cameraCommands.poll();
                        if (f == null) { Thread.sleep(20); continue; }
                        try {
                            if ("K".equals(f[0]) || "W".equals(f[0])) reopen = takeReopen(f);
                            else if ("D".equals(f[0])) { camDecimation = Double.parseDouble(f[1]); aprilTag.setDecimation((float) camDecimation); }
                            else if ("auto".equals(f[1])) { ExposureControl.Mode auto = automatic(exposure); boolean took = auto != null && exposure.setMode(auto); camExposure = Double.NaN; camGain = Double.NaN; cameraError = took ? null : "This camera has no automatic exposure."; Thread.sleep(50); exposureRead(exposure); }
                            else {
                                boolean manual = exposure.getMode() == ExposureControl.Mode.Manual;
                                if (!manual) { manual = exposure.setMode(ExposureControl.Mode.Manual); Thread.sleep(50); }
                                long ms = Long.parseLong(f[1]); int g = Integer.parseInt(f[2]);
                                boolean took = exposure.setExposure(ms, TimeUnit.MILLISECONDS); Thread.sleep(20); setGain(gain, g); camExposure = ms;
                                cameraError = manual && took ? null : "This camera did not take a manual exposure of " + ms + " ms.";
                                exposureRead(exposure);
                            }
                        } catch (RuntimeException e) { cameraError = String.valueOf(e.getMessage()); }
                    }
                }
                if (!running) return;
                camOpening = true;
                closePortal();
                Thread.sleep(500);
                if (!running) return;
                tryOpenCamera();
                if (!running) { closePortal(); return; }
                reopened = true;
            }
        } catch (InterruptedException ignored) {
        } catch (RuntimeException e) { cameraError = String.valueOf(e.getMessage()); camOpening = false; }
    }
    /** SDK 12.0 moved id, decisionMargin and metadata from AprilTagDetection down to its subclasses; older SDKs have them on it. By name, this one file builds on both. Null: this kind of detection has none. */
    static Object field(Object from, String name) {
        if (from == null) return null;
        try { return from.getClass().getField(name).get(from); }
        catch (ReflectiveOperationException | RuntimeException e) { return null; }
    }
    String cameraJson(long now) {
        StringBuilder b = new StringBuilder("{\"t\":").append(now).append(",\"state\":");
        VisionPortal open = portal;
        AprilTagProcessor tags = aprilTag;
        boolean opening = camOpening;
        if (open == null) b.append("\"ERROR\"");
        else if (opening) b.append("\"OPENING\"");
        else {
            // The camera can close under this a moment after camOpening was read.
            try { b.append(str(String.valueOf(open.getCameraState()))).append(",\"fps\":").append(num(open.getFps())); }
            catch (RuntimeException e) { opening = true; b.append("\"OPENING\""); }
        }
        b.append(",\"open\":").append(str(webcamNames.get(camIndex))).append(",\"range\":").append(cameraRange).append(",\"exp\":").append(num(camExposure)).append(",\"gain\":").append(num(camGain)).append(",\"dec\":").append(num(camDecimation)).append(",\"seen\":").append(num(camExposureRead)).append(",\"modes\":").append(camModes);
        double[] lens = camLens;
        b.append(",\"lens\":");
        if (lens == null) b.append("null"); else b.append('[').append(num(lens[0])).append(',').append(num(lens[1])).append(',').append(num(lens[2])).append(',').append(num(lens[3])).append(']');
        if (cameraError != null) b.append(",\"error\":").append(str(cameraError));
        b.append(",\"tags\":[");
        if (tags != null && !opening) { boolean first = true; for (AprilTagDetection d : tags.getDetections()) {
            if (!first) b.append(','); first = false;
            Object id = field(d, "id"), margin = field(d, "decisionMargin"), name = field(field(d, "metadata"), "name");
            b.append("{\"id\":").append(id instanceof Number ? String.valueOf(((Number) id).intValue()) : "null").append(",\"m\":").append(margin instanceof Number ? num(((Number) margin).doubleValue()) : "null");
            if (name != null) b.append(",\"name\":").append(str(String.valueOf(name)));
            if (d.ftcPose != null) b.append(",\"r\":").append(num(d.ftcPose.range)).append(",\"b\":").append(num(d.ftcPose.bearing)).append(",\"y\":").append(num(d.ftcPose.yaw)).append(",\"p\":").append(num(d.ftcPose.pitch));
            b.append('}');
        } }
        return b.append("]}").toString();
    }

    /** The hubs (module addresses) whose servo power Torque Debug keeps on with a port of their own. */
    final List<Integer> railKept = new ArrayList<>();

    /**
     * A Control or Expansion Hub switches the 5 V of all six servo ports together, and turns it off once no servo port has PWM on.
     * An Axon's analog position comes from the servo's own board, so with that power off its analog wire reads nothing. Every servo
     * here is let go (no PWM) when nothing drives it, so each hub with a servo keeps PWM on one port no servo is configured on: a
     * 1500 µs pulse to an empty port, which keeps the power on. An Axon whose Lose PPM is Release then turns by hand and still reads.
     * Here the port is only chosen (railPort); its pulse starts with the first S, E, C, B or Q line for a servo on that hub (E above all: a servo let go is what it is for) (keepRail), so
     * nothing moves before START or before Torque drives a servo, and X stops it (dropRails).
     */
    final Map<LynxModule, Integer> railPort = new HashMap<>();
    final List<LynxModule> railOn = new ArrayList<>();
    void keepServoPower() {
        // Only an analog encoder needs it. "Empty" is only what the configuration says: a servo plugged in there would jump to its middle.
        if (analogs.isEmpty()) return;
        Map<LynxModule, boolean[]> used = new HashMap<>();
        List<HardwareDevice> all = new ArrayList<>(servos); all.addAll(crservos);
        for (HardwareDevice d : all) {
            Object controller = d instanceof Servo ? ((Servo) d).getController() : ((CRServo) d).getController();
            int port = d instanceof Servo ? ((Servo) d).getPortNumber() : ((CRServo) d).getPortNumber();
            LynxModule hub = moduleOf(controller);
            if (hub == null || port < 0 || port > 5) continue;
            if (!used.containsKey(hub)) used.put(hub, new boolean[6]);
            used.get(hub)[port] = true;
        }
        for (Map.Entry<LynxModule, boolean[]> e : used.entrySet()) {
            for (int ch = 5; ch >= 0; ch--) {
                if (e.getValue()[ch]) continue;
                railPort.put(e.getKey(), ch); railKept.add(e.getKey().getModuleAddress());
                break;
            }
        }
    }
    /** The servo power of the hub this servo is on, kept from now on (see keepServoPower). */
    void keepRail(HardwareDevice d) {
        LynxModule hub = moduleOf(d instanceof Servo ? ((Servo) d).getController() : ((CRServo) d).getController());
        Integer ch = hub == null ? null : railPort.get(hub);
        if (ch == null || railOn.contains(hub)) return;
        railOn.add(hub);
        try {
            new LynxSetServoConfigurationCommand(hub, ch, 20000).send();
            new LynxSetServoPulseWidthCommand(hub, ch, 1500).send();
            new LynxSetServoEnableCommand(hub, ch, true).send();
        } catch (InterruptedException e) { Thread.currentThread().interrupt(); } catch (LynxNackException | RuntimeException ignored) { }
    }
    /** Every kept port's pulse off. */
    void dropRails() {
        for (LynxModule hub : railOn) {
            try { new LynxSetServoEnableCommand(hub, railPort.get(hub), false).send(); }
            catch (InterruptedException e) { Thread.currentThread().interrupt(); } catch (LynxNackException | RuntimeException ignored) { }
        }
        railOn.clear();
    }

    int servoHubs() {
        List<LynxModule> seen = new ArrayList<>();
        List<HardwareDevice> all = new ArrayList<>(servos); all.addAll(crservos);
        for (HardwareDevice d : all) { LynxModule h = moduleOf(d instanceof Servo ? ((Servo) d).getController() : ((CRServo) d).getController()); if (h != null && !seen.contains(h)) seen.add(h); }
        return seen.size();
    }

    /** The hub a servo controller talks to. The SDK keeps it in a field of the controller, so it is found by type, not by name. */
    static LynxModule moduleOf(Object controller) {
        for (Class<?> k = controller == null ? null : controller.getClass(); k != null; k = k.getSuperclass()) {
            for (java.lang.reflect.Field f : k.getDeclaredFields()) {
                try { f.setAccessible(true); Object v = f.get(controller); if (v instanceof LynxModule) return (LynxModule) v; } catch (Exception | LinkageError ignored) { }
            }
        }
        return null;
    }

    String manifest() {
        StringBuilder b = new StringBuilder("{\"deck\":\"debug\",\"version\":1,\"chassisPulse\":true,\"chassisPulseCurrent\":true,\"chassisPulseLine\":true,\"chassisPulseLineMax\":" + TorqueChassisLine.MAX_POWER + ",\"chassisPulseMax\":" + CHASSIS_MAX + ",\"relativeTurn\":true,\"pivotRamp\":true,\"pivotCoast\":true,\"pivotLab\":true,\"pivotCurve\":true");
        b.append(",\"controlHubSerial\":").append(str(com.qualcomm.robotcore.util.Device.getSerialNumberOrUnknown()));
        List<String> motorPorts = new ArrayList<>();
        for (DcMotorEx motor : motors) {
            String port = null;
            try { port = motor.getConnectionInfo(); } catch (RuntimeException ignored) { }
            motorPorts.add(port == null ? "" : port);
        }
        list(b, "motorPorts", motorPorts);
        b.append(",\"railKept\":").append(railKept.size()).append(",\"servoHubs\":").append(servoHubs());
        // Which port gets that pulse, so Setup → Debug can say it before a servo is moved.
        List<String> railPorts = new ArrayList<>();
        for (Map.Entry<LynxModule, Integer> e : railPort.entrySet()) railPorts.add(e.getKey().getModuleAddress() + ":" + e.getValue());
        list(b, "railPorts", railPorts);
        list(b, "motors", motorNames); list(b, "servos", servoNames); list(b, "crservos", crNames); list(b, "digital", digitalNames); list(b, "touch", touchNames); list(b, "cameras", webcamNames);
        b.append(",\"lights\":[");
        for (int i = 0; i < lights.size(); i++) { if (i > 0) b.append(','); b.append("{\"n\":").append(str(lightNames.get(i))).append(",\"k\":").append(str(lights.get(i) instanceof LED ? "led" : lights.get(i) instanceof RevBlinkinLedDriver ? "blinkin" : "stick")).append('}'); }
        b.append("],\"analog\":[");
        for (int i = 0; i < analogs.size(); i++) { if (i > 0) b.append(','); b.append("{\"n\":").append(str(analogNames.get(i))).append(",\"max\":").append(num(analogs.get(i).getMaxVoltage())).append('}'); }
        b.append("],\"i2c\":[");
        for (int i = 0; i < i2c.size(); i++) { if (i > 0) b.append(','); b.append("{\"n\":").append(str(i2cNames.get(i))).append(",\"k\":").append(str(i2cKinds.get(i))); int[] p = i2cPlace[i]; if (p != null) b.append(",\"h\":").append(hubs.get(p[0]).getModuleAddress()).append(",\"b\":").append(p[1]).append(",\"a\":").append(p[2]); b.append('}'); }
        b.append("],\"hubs\":[");
        for (int i = 0; i < hubs.size(); i++) { LynxModule h = hubs.get(i); if (i > 0) b.append(','); b.append("{\"n\":").append(str(nameOf(h))).append(",\"address\":").append(h.getModuleAddress()).append(",\"parent\":").append(h.isParent()).append('}'); }
        return b.append("]}").toString();
    }

    /** Writes turn tuning's progress whole (turn thread, at zero power). A full or missing disk is let be: the tuning goes on. */
    void saveProgress(String key, double from, String tt) {
        String text = "{\"v\":1,\"key\":\"" + key + "\",\"from\":" + num(from) + ",\"tt\":" + tt + "}";
        // Cleared while this turn was still ending: it stays cleared.
        synchronized (progressLock) { if (!key.equals(progressKey)) return; saved = text; }
        File next = new File(progressFile.getPath() + ".tmp");
        try {
            progressFile.getParentFile().mkdirs();
            try (FileOutputStream out = new FileOutputStream(next)) { out.write(text.getBytes(StandardCharsets.UTF_8)); out.getFD().sync(); }
            // Windows, where the tests run too, does not rename over a file. On the hub the rename does, and a failed one leaves the last good file.
            synchronized (progressLock) { if (key.equals(progressKey) && !next.renameTo(progressFile) && File.separatorChar == '\\' && progressFile.delete()) next.renameTo(progressFile); }
        } catch (IOException | RuntimeException ignored) { }
        next.delete();
    }
    /** The file a run before this one left, or null. */
    static String loadProgress() {
        try (FileInputStream in = new FileInputStream(progressFile)) {
            byte[] b = new byte[PROGRESS_MAX + 1];
            int n = 0, r; while (n < b.length && (r = in.read(b, n, b.length - n)) > 0) n += r;
            return n == 0 || n > PROGRESS_MAX ? null : new String(b, 0, n, StandardCharsets.UTF_8);
        } catch (IOException | RuntimeException e) { return null; }
    }
    /** Torque has the result: the file goes, on a thread of its own so the op mode's loop never waits for flash. */
    void clearProgress() {
        synchronized (progressLock) { progressKey = ""; saved = null; }
        // The .tmp too: a Control Hub that lost power during a write leaves one.
        new Thread(() -> { synchronized (progressLock) { if (progressKey.isEmpty()) { progressFile.delete(); new File(progressFile.getPath() + ".tmp").delete(); } } }, "Torque Debug clear").start();
    }
    /** The first line of each connection: the devices, and the progress file as a string, so a damaged one cannot break the line. */
    String firstLine() { String s = saved; return s == null ? manifest : manifest.substring(0, manifest.length() - 1) + ",\"saved\":" + str(s) + "}"; }

    void addI2c(HardwareDevice d, String kind) { for (HardwareDevice x : i2c) if (x == d) return; i2c.add(d); i2cNames.add(nameOf(d)); i2cKinds.add(kind); }
    String nameOf(HardwareDevice d) { Iterator<String> names = hardwareMap.getNamesOf(d).iterator(); return names.hasNext() ? names.next() : d.getDeviceName(); }
    static void list(StringBuilder b, String key, List<String> names) { b.append(",\"").append(key).append("\":["); for (int i = 0; i < names.size(); i++) { if (i > 0) b.append(','); b.append(str(names.get(i))); } b.append(']'); }
    /** Milliseconds that only go up: the hub's own clock can be set back or forward while this runs. */
    static long nowMs() { return System.nanoTime() / 1_000_000; }
    static double clamp(double v, double lo, double hi) { return Math.max(lo, Math.min(hi, v)); }
    static String num(double v) { return Double.isNaN(v) || Double.isInfinite(v) ? "null" : String.valueOf(Math.round(v * 10000) / 10000.0); }
    static String str(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) { if (c == '"' || c == '\\') b.append('\\').append(c); else if (c < 0x20) b.append(' '); else b.append(c); }
        return b.append('"').toString();
    }

    // ---- the connection: one Deck at a time; a newer one takes over
    void serve() {
        try {
            server = new ServerSocket(); server.setReuseAddress(true); server.bind(new InetSocketAddress(PORT));
            while (running) {
                Socket s = server.accept();
                s.setTcpNoDelay(true);
                synchronized (this) { closeClient(); client = s; }
                heard = nowMs(); connected = true; latest.set(null);
                synchronized (wake) { wake.notifyAll(); }
                Thread read = new Thread(() -> read(s), "Torque Debug reader"); read.setDaemon(true); read.start();
            }
        } catch (IOException ignored) { }
    }
    void read(Socket s) {
        try (BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8))) {
            for (String line; running && (line = in.readLine()) != null; ) synchronized (this) {
                if (client != s) break;
                heard = nowMs();
                if ("P".equals(line)) continue;
                // A dropped command could be STOP. End this session rather than replaying a backlog of motion.
                if (commands.size() >= 256) { connected = false; closeClient(); break; }
                commands.add(line);
            }
        } catch (IOException ignored) { }
        synchronized (this) { if (client == s) { connected = false; closeClient(); } }
    }
    void send() {
        Socket sentTo = null;
        while (running) {
            Socket s; synchronized (this) { s = client; }
            try {
                if (s == null) { synchronized (wake) { wake.wait(200); } continue; }
                OutputStream out = s.getOutputStream();
                if (s != sentTo) { out.write((firstLine() + "\n").getBytes(StandardCharsets.UTF_8)); out.flush(); sentTo = s; }
                String f = latest.getAndSet(null);
                if (f == null) { synchronized (wake) { wake.wait(100); } continue; }
                out.write((f + "\n").getBytes(StandardCharsets.UTF_8)); out.flush();
            } catch (IOException e) { synchronized (this) { if (client == s) { connected = false; closeClient(); } } sentTo = null; }
            catch (InterruptedException e) { return; }
        }
    }
    synchronized void closeClient() {
        Socket old = client; client = null; commands.clear();
        if (old != null) { try { old.close(); } catch (IOException ignored) { } }
    }
    void close() { synchronized (this) { closeClient(); } try { if (server != null) server.close(); } catch (IOException ignored) { } }
}

/** A closed loop on one actuator (the Q command). */
final class TorqueDebugBurst {
    String actuator; int index, sensorIndex, id, phase, n, quiet; double power, moveBy, wrap, last, travel, speed, coast, delay = -1, cutTravel, cutSecs, stopSecs, mark; long startNanos, endNanos;
    final double[] ht = new double[96], hx = new double[96];
}
final class TorqueDebugLoop {
    String actuator, sensor, mode; boolean cr; int index, sensorIndex; boolean analog;
    double target, kP, kI, kD, kF, kS, kG, tol, wrap, izone, integral, last = Double.NaN, lastE = Double.NaN, out, error;
    // Swerve steering (steer): what the pod measured, then the law's state.
    boolean steer, rest, moved, run; double leadP, leadN, cP, cN, vP, vN, slope, vmax, zone, rP, rN, still, lag, ease;
    double st, speed, wait, lagLeft, fire, firePow, fireDir, from = Double.NaN, aim, gainP = 1, gainN = 1, boostP, boostN, tryT, tryM = Double.NaN, cmdV, cmdLead, inT, vm, runT, runDir, pend, stopErr, stopWay; int stops; boolean pendFull, stopFull; long lastNanos;
    final double[] raw = new double[3], hT = new double[5], hM = new double[5], pipeFrom = new double[TorqueDebug.PIPE], pipeAt = new double[TorqueDebug.PIPE], pipeV = new double[TorqueDebug.PIPE]; int rawN, hN, pipeHead, pipeN;
}

// Feedback for one bounded A pulse. The app chooses each leg, but steering and the distance stop
// use the Hub's own samples, independent of Wi-Fi latency. Every correction can only reduce power.
final class TorqueChassisLine {
    static final double MAX_POWER = .35, LAUNCH_POWER = .25;
    static final long RAMP_NS = 120_000_000L;
    static final String[] WHEEL = {"front left", "front right", "back left", "back right"};
    final int[] ticks = new int[4], initial = new int[4];
    final double[] base = new double[4], scale = new double[4], travel = new double[4];
    final boolean[] lagging = new boolean[4];
    int axis, up;
    double initialError, goal, distance, turn, correction, peak;
    long launchedAt;
    boolean reached, restored;
    final DcMotor.ZeroPowerBehavior[] before = new DcMotor.ZeroPowerBehavior[4];

    static TorqueChassisLine parse(String[] f, double[] powers) {
        TorqueChassisLine line = new TorqueChassisLine();
        line.axis = f[13].length() == 1 ? "XYZ".indexOf(f[13]) : -1;
        line.up = Integer.parseInt(f[14]);
        line.initialError = Double.parseDouble(f[15]);
        line.goal = Double.parseDouble(f[16]);
        if (line.axis < 0 || Math.abs(line.up) != 1 || !Double.isFinite(line.initialError) || Math.abs(line.initialError) > 15 ||
                !Double.isFinite(line.goal) || Math.abs(line.goal) < .1 || Math.abs(line.goal) > 18) return null;
        for (int i = 0; i < 4; i++) {
            line.base[i] = powers[i];
            line.scale[i] = Double.parseDouble(f[17 + i]);
            if (powers[i] == 0 || Math.abs(powers[i]) > MAX_POWER || !Double.isFinite(line.scale[i]) ||
                    Math.abs(line.scale[i]) < 1e-6 || Math.abs(line.scale[i]) > 1) return null;
            line.peak = Math.max(line.peak, Math.abs(powers[i]));
        }
        return line;
    }

    // The rotation around the Hub axis assigned as up, projected from inverse(start) * current.
    // The pulse's existing 90 degree guard runs first. Negating either quaternion leaves the ratio unchanged.
    void heading(double[] a, double[] b) {
        int i = axis + 1, j = (axis + 1) % 3 + 1, k = (axis + 2) % 3 + 1;
        double w = a[0]*b[0] + a[1]*b[1] + a[2]*b[2] + a[3]*b[3];
        double v = a[0]*b[i] - a[i]*b[0] - a[j]*b[k] + a[k]*b[j];
        turn = up * Math.toDegrees(2 * Math.atan(v / w));
    }

    void step(ChassisPulse p) {
        double direction = Math.signum(goal), error = initialError - turn;
        if (!Double.isFinite(error) || Math.abs(error) > 20) { p.finish("Heading moved too far from the straight line."); return; }
        distance = 0;
        for (int i = 0; i < 4; i++) {
            if (p.last == 0) initial[i] = ticks[i];
            // Subtract as signed 32-bit integers so a counter wrapping during a short pulse is harmless.
            travel[i] = (ticks[i] - initial[i]) * scale[i];
            double progress = direction * travel[i];
            if (progress < -.5 || progress > Math.max(3, 2 * Math.abs(goal) + 1)) {
                p.finish("The " + WHEEL[i] + " drive encoder disagrees with the requested travel."); return;
            }
            distance += travel[i] / 4;
        }
        double left = direction * (goal - distance);
        double mean = direction * distance;
        if (mean > 1.5 || left <= 0) {
            for (int i = 0; i < 4; i++) {
                double progress = direction * travel[i];
                if (progress <= 0) {
                    p.finish("The " + WHEEL[i] + " drive encoder did not confirm movement."); return;
                }
                // A single tick followed by silence cannot verify the leg. Compare total travel,
                // not instantaneous speed at launch or braking. Allow two ticks and a sample to catch up.
                boolean slow = progress + 2 * Math.abs(scale[i]) < .20 * mean;
                if (slow && (lagging[i] || left <= 0)) {
                    p.finish("The " + WHEEL[i] + " drive encoder counted too little travel. Check the wheel and encoder."); return;
                }
                lagging[i] = slow;
            }
        }
        if (left <= 0) { reached = true; p.finish(""); return; }
        long now = System.nanoTime();
        if (now - p.start >= p.ms * 1_000_000L) return;
        // Start at the first powered sample, even if the initial sensor reads took time.
        // Scale all four base powers together to preserve the wheel balance as speed rises.
        if (p.last == 0) launchedAt = now;
        double limit = peak;
        if (peak > LAUNCH_POWER && now - launchedAt < RAMP_NS)
            limit = LAUNCH_POWER + (peak - LAUNCH_POWER) * ((double) (now - launchedAt) / RAMP_NS);
        double slowZone = Math.min(1.5, Math.abs(goal) * .35);
        double speed = .55 + .45 * Math.min(1, left / slowZone);
        // A left correction holds back the left wheels going forward and the right wheels in reverse.
        // Trim a wheel ahead of the other on its own side without fighting that steering difference.
        // The IMU may lag a short launch. Trim the leading side from paired
        // encoder travel too, except when that would oppose a heading recovery.
        double lead = (travel[0] + travel[2] - travel[1] - travel[3]) / 2;
        double balance = Math.abs(initialError) < 2 ? TorqueDebug.clamp(.025 * lead, -.025, .025) : 0;
        double steer = direction * TorqueDebug.clamp(.012 * error + balance, -.065, .065);
        for (int i = 0; i < 4; i++) {
            double ahead = direction * (travel[i] - travel[i ^ 2]);
            double trim = Math.max(0, i % 2 == 0 ? steer : -steer) + TorqueDebug.clamp(.025 * ahead, 0, .03);
            double power = Math.abs(base[i]);
            if (limit < peak) power = limit * (power / peak);
            trim = Math.min(trim, .45 * power);
            correction = Math.max(correction, trim);
            p.powers[i] = Math.copySign((power - trim) * speed, base[i]);
        }
    }

    String json() {
        return ",\"line\":{\"distance\":" + TorqueDebug.num(distance) + ",\"turn\":" + TorqueDebug.num(turn) +
            ",\"correction\":" + TorqueDebug.num(correction) + ",\"reached\":" + reached + "}";
    }
}

final class ChassisPulse {
    final int id;
    final int[] motors = new int[4];
    final double[] powers = new double[4];
    final StringBuilder samples = new StringBuilder();
    int ms, sensor, currentIndex = -1, cutIndex = -1;
    double idleAmps = Double.NaN;
    final StringBuilder duringAmps = new StringBuilder();
    long start, last;
    Socket owner;
    double heading, turned;
    // The IMU's orientation (w, x, y, z, unit length) when the pulse began.
    double[] q0;
    boolean done;
    String problem = "";
    TorqueChassisLine line;
    ChassisPulse(int id) { this.id = id; }
    long finishedAt;
    void finish(String reason) {
        if (!done) { problem = reason; finishedAt = System.nanoTime(); done = true; }
    }
    String json() {
        String current = currentIndex < 0 ? "" : ",\"current\":{\"index\":" + currentIndex + ",\"idle\":" + TorqueDebug.num(idleAmps) + ",\"during\":[" + duringAmps + "]}";
        String cut = cutIndex < 0 ? "" : ",\"cutIndex\":" + cutIndex;
        return "{\"id\":" + id + ",\"startTime\":" + TorqueDebug.num(start / 1e9) + ",\"done\":" + done + ",\"problem\":" + TorqueDebug.str(problem) + cut + current + (line == null ? "" : line.json()) + ",\"samples\":[" + samples + "]}";
    }
}

final class TorqueHeadingUnavailable extends IllegalStateException {
    private static final long serialVersionUID = 1L;
    TorqueHeadingUnavailable(String message) { super(message); }
}

/**
 * IMU turning, run here (the U command): Calibrate → Mechanisms tunes how hard the robot can turn and still land on its angle,
 * and checks the numbers it found, inside this op mode, so nothing is sent to the robot and the live readings keep coming.
 * It runs on a thread of its own, where it can wait for the robot as an op mode would; it reads the heading itself as often as
 * the sensor answers, and the op mode's loop puts its turn power on the drive motors. It stops the moment Torque stops talking
 * (the watchdog), STOP is pressed, or a motor is driven by hand.
 *
 * Every turn uses the turn law (step; ui/sim-chassis-teleop.js turnStep is the reference, step for step).
 * Jobs: watch (the heading only, while the robot is turned by hand), tune (from the team's Turn power up to 100%, as TorqueDebugWalk walks it; the power it keeps has landed every turn of a full check), check: four
 * quarter turns with the numbers given, and test: the turn test of Calibrate → Autonomous, a turn to each of TEST_ANGLES with the numbers given.
 * The result is one JSON line, as turnResultOf reads it.
 */
final class TorqueDebugTurn implements Runnable {
    /** What it turns: the robot as TorqueDebug gives it (a test gives a simulated one). heading(): degrees, left positive, as the sensor counts it (wrapping at ±180 is fine). */

    static final double RAMP = 0.25, STILL = 10, WINDOW = 0.05;
    /** The rounds of four turns (left, back, right, back) in one try at a power; every turn has to land (TorqueDebugWalk.rounds says which).
     *  QUICK: the first try at a power with more power still to try. Only an interrupted climb can keep this single round. REPEATS: 100%, a missed power tried again,
     *  and a power tried alone. PROOF: a power that landed on the way up, checked again before it is kept: with its first round, 24 turns. */
    static final int QUICK = 1, REPEATS = 3, PROOF = 5;
    /** The turn test's angles, in order: degrees from where it stood, left positive (ui/sim-chassis-teleop.js TURN_TEST.angles). */
    static final double[] TEST_ANGLES = {90, 0, -90, 0, 180, 0};

    // The law: the numbers it turns by, and its state for one turn.
    double approach = 0, pivotPeak, minRolling, leftLead, rightLead, release; boolean stalled; int crossings;
    double top = 0.25, least = 0.07, slowFrom = 60, brake = 0.002, done = 2, lag = 0.02;
    /** The turn power IMU tuning starts at (the team's Turn power, 50% to 100%): it goes up from there to 100%. */
    double most = 1;
    double testAngle;
    /** The powers a tuning tries: from where it starts up to full power, 5% at a time. */
    static double[] ladder(double start) {
        double from = Math.max(0.5, Math.min(1, start)); int n = (int) Math.round((1 - from) / 0.05) + 1;
        double[] out = new double[n]; for (int i = 0; i < n; i++) out[i] = Math.min(1, Math.round((from + 0.05 * i) * 100) / 100.0);
        return out;
    }
    /** A tuning's walk over its powers for the tests (TorqueDebugWalk), given how each try at each power would go (the last answer
     *  repeats): {tries, which is kept (-1: none), where it stopped short (-1: none)}, and the powers tried in order. */
    static int[] walk(boolean[][] landed, List<Integer> order) {
        TorqueDebugWalk w = new TorqueDebugWalk(landed.length); int[] tries = new int[landed.length]; int n = 0;
        for (int i; (i = w.next()) >= 0 && n < 100; n++) { order.add(i); boolean[] l = landed[i]; w.landed(l[Math.min(tries[i]++, l.length - 1)]); }
        return new int[]{n, w.kept, w.issue};
    }
    double at = Double.NaN, h0, rate, last = Double.NaN, sent, push, way;
    boolean there;

    final TorqueDebugTurnRobot robot;
    final String job;
    final int id;
    final double tolerance;
    /** Each drive motor (its place in TorqueDebug's motors) and its power for a turn to the left. */
    int[] motors = new int[0];
    double[] powers = new double[0];
    /** What each motor adds to its power to start turning, and the share of it that keeps the wheels even, as Calibrate measured them; null: neither. */
    double[] starts, balances;
    /** Each motor's power at the turn power p, as the exported code sends it (DeckChassisTeleop.compensate): times its balance, plus its
     *  start, under 0.02 left at 0, then all scaled together so none is over full power. So no wheel stands still while the others turn the robot. */
    double[] wheels(double p) {
        double[] out = new double[powers.length]; double most = 1;
        for (int j = 0; j < out.length; j++) {
            double u = powers[j] * p; out[j] = Math.max(-1, Math.min(1, u));
            if (starts == null) continue;
            out[j] = Math.abs(u) < 0.02 ? 0 : Math.signum(u) * (Math.abs(u) * balances[j] + starts[j]); most = Math.max(most, Math.abs(out[j]));
        }
        for (int j = 0; j < out.length; j++) out[j] /= most;
        return out;
    }
    /** Which I2C device the heading comes from, so the op mode's own round of reads leaves it alone. */
    int i2cIndex = -1;
    volatile boolean stopped, finished, expired;
    /** Set when a turn was told to go and the heading did not change (turnTo). */
    boolean blind;
    /** Set when a heading came late (late()): the power being tuned then counts as a miss. */
    boolean blip;
    /** What ends a job when the page has gone quiet or Stop was pressed: not a problem, so it ends as "ended" (or "stopped"), which the page tunes again after. */
    static final String GONE = "The robot disconnected or was stopped.";
    static final String HUB_DOWN = "A robot Hub stopped responding. Torque stopped the motors. Check Hub power and wait for the Robot Controller to report the Hub is responding again.";
    volatile String headingFault;
    String sensorProblem() {
        return pinpoint ? "The Pinpoint stopped sending a usable heading. Check its connection and status in Setup."
            : "The Control Hub’s IMU stopped sending fresh readings. Check the IMU selected in Setup → Configure.";
    }
    void checkHeading() {
        if (robot.hubUnresponsive()) headingFault = HUB_DOWN;
        if (headingFault != null) throw new TorqueHeadingUnavailable(headingFault);
    }
    /** Set when a turn drove the heading away from its target (turnTo): the wheels turn it one way and the heading counts the other. */
    boolean runaway;
    /** Whether the heading comes from a goBILDA Pinpoint (else the Control Hub's IMU): what the tuning's last words name. */
    boolean pinpoint;
    boolean automatic, outputsReleased;
    /** What a job says when a turn ran away, as the page shows it. */
    static final String RUNAWAY = "problem: The robot turned away from where it was asked to go, so Torque stopped it. Its left and right drive motors may be swapped in Setup → Configure, or its heading may count a left turn as a right one. In Calibrate → Robot → Chassis tuning, run Drive directions and IMU orientation again.";
    /** What IMU tuning says when the wheels turned and the heading did not move at all. */
    static final String FROZEN = "The wheels turned but the heading did not move at all, so Torque stopped before trying more power. If the robot is up on a stand, put it on the floor. Otherwise check that the IMU or Pinpoint chosen in Setup → Configure is the one on this robot, then run Chassis tuning again in Calibrate → Robot.";
    /** What a turn says when a drive motor's stall cut stopped it. */
    static final String CUT = "problem: A drive motor drew too much current, so Torque stopped the turn. Check that the wheels turn freely and nothing is caught in them, then run it again.";
    /** What a check or turn test says when a turn's heading did not change. */
    static final String BLIND = "problem: The heading did not change while it turned, so it stopped. Check that the IMU or Pinpoint chosen in Setup → Configure is the one on this robot, and that the wheels can turn the robot.";
    /** Its thread, and the one before it, which has to finish (and let the IMU go) before this one sets it up. */
    Thread thread, after;
    volatile String state = "starting", result;
    volatile double headingNow, powerNow;
    final java.util.concurrent.CopyOnWriteArrayList<String> rows = new java.util.concurrent.CopyOnWriteArrayList<>();
    final List<String> json = new ArrayList<>();
    double heading, lastRaw, sign = 1, readMs;
    /** The heading's factor: its scale, and -1 when Calibrate found it counts a turn to the left as one to the right. */
    double scale = 1;
    int reads;

    TorqueDebugTurn(TorqueDebugTurnRobot robot, String job, int id, double tolerance) { this.robot = robot; this.job = job; this.id = id; this.tolerance = tolerance; done = tolerance; }

    static double wrap(double degrees) { return degrees - 360.0 * Math.round(degrees / 360.0); }

    /** A new turn: the law starts again. */
    void begin() { release = 0; pivotPeak = 0; at = Double.NaN; last = Double.NaN; rate = 0; sent = 0; push = 0; way = 0; there = false; }

    int lab;
    double decel, coastTime, labStart, lastMotion, lastPosition, motorOff, peakSpeed, cutoffSpeed;
    double rampTime, pivotAngle, previousHeading, previousSpeed, measuredPeak;
    // Integrate travel, including the unpowered coast, against IMU speed.
    // Report how much of the turn was at >=80% of its measured peak rate.
    final double[] travel = new double[721];
    void samplePivot(double h) {
        double rateNow = Math.abs(robot.yawSpeed()*scale);
        if (!Double.isFinite(rateNow)) rateNow = Math.abs(rate);
        double delta = Math.abs(h-previousHeading);
        int bucket = (int)Math.min(720, Math.round((previousSpeed+rateNow)*.5));
        if (delta>0) {
            travel[bucket] += delta;
            measuredPeak = Math.max(measuredPeak,bucket);
        }
        previousHeading=h; previousSpeed=rateNow;
    }
    double fastShare() {
        double total=0, fast=0;
        for(int i=0;i<travel.length;i++){
            total+=travel[i];
            if(i>=.8*measuredPeak)fast+=travel[i];
        }
        return total>0 && measuredPeak>0 ? fast/total : 0;
    }
    // Full travel first, then a cosine roll-off across the fitted braking window.
    // Hold the largest observed speed when sizing the window so slowing down
    // never makes the controller accelerate again.
    double curvePivot(double err, double rateNow, double dt) {
        if (way==0) { way=Math.signum(err); pivotAngle=Math.abs(err); }
        double left=err*way, speed=Math.max(0,rateNow*way);
        double lead=way>0?leftLead:rightLead;
        double coast=speed*(coastTime+speed/10000);
        double releaseAt=Math.max(.05,Math.min(50,coast+.5*speed*Math.min(.04,dt))+lead);
        if(there||left<=releaseAt){
            if(!there){release=left;cutoffSpeed=speed;}
            there=true;return sent=0;
        }
        double peak=peakSpeed;
        double window=Math.max(5,peak*rampTime);
        double room=left-peak*(coastTime+peak/10000+lag);
        double fraction=Math.max(0,Math.min(1,room/window));
        double cap=Math.min(top,Math.sqrt(pivotAngle/100));
        double floor=Math.min(cap,Math.min(minRolling,Math.max(.75*minRolling,least)));
        double limit=floor+(cap-floor)*(.5-.5*Math.cos(Math.PI*fraction));
        double next=Math.min(limit,Math.abs(sent)+dt/.20);
        if(Math.abs(sent)<pivotPeak)next=Math.min(next,Math.abs(sent));
        pivotPeak=Math.max(pivotPeak,next);
        return sent=way*next;
    }
    // A speed envelope in degrees/second. Anticipate the heading read and motor latency.
    // Static friction is paid at launch. Once rolling, taper to the lower running friction.
    double velocityPivot(double err, double rateNow, double dt) {
        if (way == 0) way = Math.signum(err);
        double left = err * way, speed = Math.max(0, rateNow * way);
        double lead = way > 0 ? leftLead : rightLead;
        // A late release costs a whole sample of travel. Estimate coasting from
        // the current gyro rate and allow half a sample for crossing the threshold.
        double stop = speed * (coastTime + .5 * Math.min(.04,dt) + speed / 3800);
        if (there || left <= Math.max(.05, Math.min(40,stop) + lead)) {
            if (!there) { release = left; cutoffSpeed = speed; }
            there = true;
            return sent = 0;
        }
        // Project forward through drivetrain lag. Begin reducing power before
        // reaching the coast boundary, while the wheels are still accelerating.
        double remaining = Math.max(0, left - speed * (lag + .115 + speed / 3800));
        double desired = Math.min(Math.sqrt(2 * decel * remaining), 12 + 8 * remaining);
        double demand = .045 + desired / 310 + .0016 * (desired - speed);
        double floor = Math.min(minRolling, Math.max(.75 * minRolling, least));
        double cap = Math.min(top, floor + (top - floor) * Math.min(1, remaining / 26));
        double limit = Math.max(floor, Math.min(cap,demand));
        double next = Math.min(limit, Math.abs(sent) + dt / RAMP);
        if (Math.abs(sent) < pivotPeak) next = Math.min(next, Math.abs(sent));
        pivotPeak = Math.max(pivotPeak,next);
        return sent = way * next;
    }

    /** One step of the turn law towards target (degrees), with the heading h now and t seconds. Returns the turn power. */
    double step(double target, double h, double t) {
        if (Double.isNaN(at)) { h0 = h; at = t; last = t; }
        double dt = Math.max(0, t - last); last = t;
        if (t - at >= WINDOW) { rate = (h - h0) / (t - at); h0 = h; at = t; }
        double r = rate, err = target - h, ahead = target - (h + r * lag); boolean slow = Math.abs(r) < STILL;
        if (lab != 0) {
            double gyro = robot.yawSpeed() * sign * scale;
            double measured = Double.isFinite(gyro) ? gyro : r;
            peakSpeed = Math.max(peakSpeed, Math.abs(measured));
            if (lab == 3) return curvePivot(err, measured, dt);
            if (lab == 2) return velocityPivot(err, measured, dt);
        }
        if (approach > 0) {
            // One continuous push. Once released, measure the coast without chasing the error.
            if (way == 0) way = Math.signum(err);
            double left = err * way, speed = Math.max(0, r * way);
            double coast = Math.min(2, Math.max(done * .45, speed * (lag + .072)));
            if (there || left <= Math.max(0, coast + (way > 0 ? leftLead : rightLead))) {
                if (lab == 1) cutoffSpeed = speed;
                release = left;
                there = true; return sent = 0;
            }
            double x = Math.max(0, left - speed * lag) / (slowFrom + 30 * (top - .25));
            double ceiling = approach + (top - approach) * (.5 - .5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x - 1))));
            double floor = Math.min(approach, minRolling > 0 ? minRolling : Math.max(.025, Math.min(.072,least)));
            double demand = floor + (ceiling - floor) * (.5 - .5 * Math.cos(Math.PI * Math.min(1, x)));
            double limit = Math.max(floor, demand - speed * brake * Math.max(0, 1 - x / 2));
            double next = Math.min(limit, Math.abs(sent) + dt / RAMP);
            if (Math.abs(sent) < pivotPeak) next = Math.min(next, Math.abs(sent));
            pivotPeak = Math.max(pivotPeak, next);
            return sent = way * next;
        }
        if (there) { if (Math.abs(err) > 2 * done) there = false; } else if (Math.abs(err) <= done && slow) there = true;
        double want = 0;
        if (!there && Math.abs(ahead) > 0.5 * done) {
            double x = Math.abs(ahead) / slowFrom;
            double mag = top * Math.min(1, x);
            double cap = top;
            if (Math.signum(ahead) != way) { way = Math.signum(ahead); push = 0; }
            push = slow ? Math.min(3 * least, Math.max(push, 0.5 * least) + dt * 2 * least) : Math.max(0.5 * least, Math.min(push, least) - dt * 3 * least); mag = Math.max(mag, push);
            want = Math.max(-cap, Math.min(cap, Math.signum(ahead) * mag - brake * r));
        } else push = 0;
        double step = dt / RAMP;
        sent = Math.abs(want) < Math.abs(sent) || want * sent < 0 ? want : sent + Math.max(-step, Math.min(step, want - sent));
        return sent;
    }

    boolean alive() { return !stopped && robot.alive(); }
    void stop() { expired = false; stopped = true; }
    void expire() { if (!stopped) { expired = true; stopped = true; } }
    String endState() { return stopped && !expired ? "stopped" : "ended"; }
    void power(double p) { if (p != 0) checkHeading(); powerNow = p; robot.power(p); }
    void pause(long ms) throws InterruptedException { robot.pause(ms); }

    /** The heading since the job began, left positive, timed: a Control Hub IMU read goes over I2C and can take several ms. */
    double read() {
        checkHeading();
        long t0 = System.nanoTime(); double raw = robot.heading(); double ms = (System.nanoTime() - t0) / 1e6;
        if (automatic && reads > 0 && powerNow != 0 && !alive()) throw new IllegalStateException(GONE);
        checkHeading();
        if (!Double.isFinite(raw)) raw = late();
        readMs = reads++ == 0 ? ms : 0.95 * readMs + 0.05 * ms;
        if (reads == 1) lastRaw = raw;
        heading += wrap(raw - lastRaw) * sign * scale; lastRaw = raw; headingNow = heading;
        if (lab == 3) samplePivot(heading);
        if (lab != 0 && Math.abs(heading-lastPosition) >= .1) {
            lastPosition = heading; lastMotion = robot.seconds() - labStart;
        }
        jolts(heading, robot.seconds());
        return heading;
    }
    /** A wall, a field part or a kick changes how fast the robot turns far quicker than its own wheels do: by this many degrees a second
     *  from one stretch of JOLT_S to the next. A real robot's own turns stayed under 70, cut from 80% power with a wheel locked. */
    static final double JOLT = 150, JOLT_S = 0.05;
    /** How often one try may make its spin or a round of turns again after a bump, without it counting as a miss. */
    static final int BUMPS = 2;
    double joltAt = Double.NaN, joltFrom, joltRate = Double.NaN;
    /** jolt: the largest such change since it was set to 0; ownJolt: the largest this robot makes itself, cut from the power being tuned (0: not tuning). */
    double jolt, ownJolt;
    /** The largest sudden loss of turning speed since it was set to 0: wheels being given more power never cause one. */
    double fall;
    /** The largest sudden gain of turning speed while the wheels had no power (coasting): only something outside the robot does that. */
    double pushed;
    boolean coasting;
    /** The robot sat at its angle, slow, and was then moved off it with no power: a shove, however slow it was. */
    boolean shoved;
    /** Pushed on during a turn: it turned EASE faster than the slowest it had been while the power that turns it was going down, which
     *  its own wheels never do once they have begun to slow it. easeAt: when that power began to go down; easeTop: the most it was;
     *  easeHigh and easeLow: the fastest since, and the slowest after that. */
    static final double EASE = 50, EASE_S = 0.15;
    double easeAt = Double.NaN, easeTop, easeHigh, easeLow;
    void eased(double r, double t) {
        double drive = powerNow * Math.signum(r);
        if (powerNow == 0 && Math.abs(r) < STILL || drive > easeTop) { easeTop = drive; easeAt = Double.NaN; return; }
        if (drive > easeTop - 0.05) return;
        if (Double.isNaN(easeAt)) { easeAt = t; easeHigh = 0; easeLow = Double.POSITIVE_INFINITY; }
        if (t - easeAt < EASE_S) return;
        double fast = Math.abs(r);
        if (fast > easeLow + EASE) shoved = true;
        // A robot slow to speed up still gains on the falling power at first: only from where it has slowed does a gain count.
        if (easeLow == Double.POSITIVE_INFINITY && fast > easeHigh - EASE / 2) easeHigh = Math.max(easeHigh, fast);
        else easeLow = Math.min(easeLow, fast);
        // From here on the power is compared with what it is now, so one that goes up again starts over.
        easeTop = Math.min(easeTop, drive + 0.05);
    }
    void jolts(double h, double t) {
        // The first reading, or one after a gap: nothing to compare with yet.
        if (powerNow != 0) coasting = false;
        if (!(t - joltAt < 0.25)) { joltAt = t; joltFrom = h; joltRate = Double.NaN; coasting = powerNow == 0; return; }
        if (t - joltAt < JOLT_S) return;
        double r = (h - joltFrom) / (t - joltAt);
        if (Double.isFinite(joltRate)) { jolt = Math.max(jolt, Math.abs(r - joltRate)); fall = Math.max(fall, Math.abs(joltRate) - Math.abs(r));
            if (coasting) pushed = Math.max(pushed, Math.abs(r) - Math.abs(joltRate)); }
        eased(r, t);
        joltAt = t; joltFrom = h; joltRate = r; coasting = powerNow == 0;
    }
    boolean bumped() { return ownJolt > 0 && (jolt > Math.max(JOLT, 1.2 * ownJolt) || pushed > JOLT / 2 || shoved); }
    /** A heading that did not come while the page is still there: a late IMU reading, or the I2C bus slow while a stalled robot (one
     *  against a wall) draws current. The wheels stop and it waits up to a second for the sensor; the power being tuned counts as a
     *  miss (blip), to be tried again. A page gone quiet ends the job (GONE); a sensor silent for over a second, the tuning. */
    double late() {
        blip = true; power(0);
        if (!alive()) throw new IllegalStateException(GONE);
        for (double until = robot.seconds() + 1; robot.seconds() < until; ) {
            try { robot.pause(20); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IllegalStateException(GONE); }
            if (!alive()) throw new IllegalStateException(GONE);
            checkHeading();
            double raw = robot.heading();
            checkHeading();
            if (Double.isFinite(raw) && robot.seconds() < until) return raw;
        }
        if (!alive()) throw new IllegalStateException(GONE);
        throw new TorqueHeadingUnavailable(sensorProblem());
    }
    /** How old a heading is by the time the power it decides reaches the wheels, here: the read, and the op mode's loop. */
    double lagHere() { return (readMs + 0.5 * robot.loopMs() + 5) / 1000.0; }

    void say(String now) { if (!stopped) state = now; }

    /** Stretches in a row, each 0.04 s or longer, that the heading turned slower than 4° a second with no power: REST of them is at rest. */
    static final int REST = 6;
    int still;
    double stillFrom, stillAt;
    void countStill(double h, double t) { still = 0; stillFrom = h; stillAt = t; }
    void stillNow(double h, double t) {
        if (t - stillAt >= 0.04) { still = Math.abs((h - stillFrom) / (t - stillAt)) < 4 ? still + 1 : 0; stillFrom = h; stillAt = t; }
    }

    /** Waits until it has stopped turning (or two seconds). */
    void rest() throws InterruptedException { rest(null, false); }
    /** counted: a turn's hold has been counting since it cut the power (turnTo), so this carries on from there. */
    boolean rest(java.util.function.DoubleConsumer observe, boolean counted) throws InterruptedException {
        power(0);
        double t0 = robot.seconds(), h = read();
        if (observe != null) observe.accept(h);
        if (!counted) countStill(h, t0);
        while (alive() && robot.seconds() - t0 < 2 && still < REST) {
            pause(10);
            h = read();
            if (observe != null) observe.accept(h);
            stillNow(h, robot.seconds());
        }
        return still >= REST;
    }

    /** One turn to an angle by the law, from rest. Returns {how far off it ended, how far past it went, seconds to get there}.
     *  A turn of 20° or more whose heading has not moved 5° in 1.5 s stops there and sets blind: the sensor is not answering or
     *  the robot cannot turn, and turning on by a heading that never changes would spin it for the whole turn.
     *  A turn that goes the wrong way stops there and sets runaway: the heading moves more than 20° from where it started, the
     *  other way from the target, before it ever got halfway there, on two readings in a row (one bad reading never trips it).
     *  That is the wheels driving it away from the target: motors swapped, or a heading the wrong way round. An overshoot goes the
     *  way it was asked, so it never trips it. */
    double[] turnTo(double target) throws InterruptedException {
        return turnTo(target, false);
    }
    double[] turnTo(double requested, boolean relative) throws InterruptedException {
        begin(); lag = lagHere();
        double t0 = robot.seconds(), start = read(), target = relative ? start + requested : requested;
        labStart = t0; lastMotion = peakSpeed = cutoffSpeed = 0; lastPosition = start;
        if(lab==3){java.util.Arrays.fill(travel,0);previousHeading=start;previousSpeed=measuredPeak=0;}
        double dir = Math.signum(target - start), far = 0, arrive = -1, thereAt = -1, t = 0;
        crossings = 0; double side = dir;
        stalled = false;
        double progressAt = 0, progressHeading = start;
        double[] encoders = null;
        double err0 = Math.abs(target - start); boolean near = false, held = false; int wrong = 0;
        double[] peak = {0};
        countStill(start, t0);
        while (alive() && t < 5) {
            double h = read(); t = robot.seconds() - t0;
            // Power on starts the count again, so a robot held still under power never counts as at rest.
            if (powerNow == 0) stillNow(h, t0 + t); else countStill(h, t0 + t);
            peak[0] = Math.max(peak[0], (h - start) * dir);
            // Spun that far by a bump: the turn ends as a miss, which tryPower makes again. By its own wheels: everything stops.
            if (automatic && Math.abs(h - start) > 150) { if (bumped()) break; throw new IllegalStateException("The robot turned too far."); }
            if (t > 1.5 && Math.abs(target - start) >= 20 && Math.abs(h - start) < 5) { blind = true; break; }
            if (Math.abs(target - h) <= 0.5 * err0) near = true;
            if (dir != 0 && !near && (h - start) * -dir > 20) { if (++wrong >= 2) { runaway = true; break; } } else wrong = 0;
            if (Math.abs(target-h) > tolerance && Math.signum(target-h) != side) { crossings++; side = -side; }
            far = Math.max(far, (h - target) * dir);
            if (arrive < 0 && Math.abs(target - h) <= tolerance) arrive = t;
            if (approach > 0) {
                if (Math.abs(h - progressHeading) >= .18) {
                    progressHeading = h; progressAt = t; encoders = null;
                } else if (t - progressAt > .12 && encoders == null) encoders = robot.rolls();
                if (t - progressAt > .32 && powerNow != 0) {
                    power(0);
                    if (Math.abs(target - h) > 10 || Math.abs(h - start) < 5)
                        throw new IllegalStateException("Pivot stopped moving. Check for a blocked wheel.");
                    double[] now = robot.rolls();
                    if (now == null || encoders == null || now.length != 4)
                        throw new IllegalStateException("Pivot stalled without encoder feedback.");
                    for (int i=0;i<now.length;i++) if (Math.abs(now[i]-encoders[i])>3)
                        throw new IllegalStateException("Wheels moved without a matching heading change.");
                    stalled = true; break;
                }
            }
            power(step(target, h, t));
            if (approach > 0 && there) { held = true; break; }
            if (there) { if (thereAt < 0) thereAt = t; else if (t - thereAt >= 0.25) { held = true; break; } } else thereAt = -1;
            pause(10);
        }
        power(0);
        motorOff = robot.seconds() - t0;
        double seconds = arrive < 0 ? t : arrive;
        boolean quiet = rest(testAngle == 0 ? null : h -> peak[0] = Math.max(peak[0], (h - start) * dir), held);
        double finish = read(), error = Math.abs(target - finish);
        // It was held within 2 * done of the target for 0.25 s, turning slower than STILL: its own roll from there is a degree or two.
        if (approach == 0 && held && error > 3 * done) shoved = true;
        peak[0] = Math.max(peak[0], (finish - start) * dir);
        return new double[]{error, far, seconds, target - start, peak[0] * dir, finish - start, held && quiet && error <= tolerance ? 1 : 0,
                robot.seconds() - t0, quiet ? 1 : 0};
    }

    @Override public void run() {
        try {
            if (after != null) after.join(3000);
            checkHeading(); robot.setUp(); if ("check".equals(job)) check(); else if ("test".equals(job)) test(); else if ("watch".equals(job)) watch();
            else if ("angles-auto".equals(job)) relativeTurns(); else tune(); }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        catch (TorqueHeadingUnavailable e) {
            power(0);
            if (alive()) {
                if (automatic && "tune".equals(job)) {
                    headingLost = true; issue = e.getMessage();
                    keptNow = keptPower;
                    finish(sign < 0, measuredLeast, "");
                } else if ("tune".equals(job) && Double.isFinite(measuredLeast)) {
                    keptNow = keptPower = Double.NaN;
                    finish(sign < 0, measuredLeast, e.getMessage());
                } else state = ("angles-auto".equals(job) ? "problem: heading unavailable: " : "problem: ") + e.getMessage();
            }
        }
        // Thrown only with words for the student (a dead IMU at setUp, or an automatic turn's stop): said as they are, for every job.
        // A turn stopped with its own problem (a stall cut) keeps saying that, not the stop it then ran into.
        catch (IllegalStateException e) { result = null; if (!(stopped && state.startsWith("problem:"))) state = !GONE.equals(e.getMessage()) ? "problem: " + e.getMessage() : endState(); }
        catch (RuntimeException e) {
            if (automatic) { result = null; if (!(stopped && state.startsWith("problem:"))) state = "problem: " + e.getMessage(); }
            else if (result == null) finish(false, 0, "It stopped: " + e.getClass().getSimpleName());
        }
        finally { power(0); try { robot.tearDown(); } catch (RuntimeException ignored) { } if (result == null && !state.startsWith("problem:")) state = endState(); finished = true; }
    }

    void relativeTurns() throws InterruptedException {
        if (!rest(null, false)) { state = "problem: The robot was still turning before the test."; return; }
        StringBuilder turns = new StringBuilder();
        for (double offset : new double[]{testAngle, -testAngle}) {
            if (!alive()) return;
            say(offset > 0 ? "Turning left" : "Turning right");
            double[] r = turnTo(offset, true);
            if (runaway || blind) {
                state = runaway ? RUNAWAY : "problem: The heading did not change enough to continue. Check the hub and wheel directions.";
                return;
            }
            if (turns.length() > 0) turns.append(',');
            if (lab != 0) turns.append(String.format(java.util.Locale.US,
                    "{\"off\":%.3f,\"motion\":%.3f,\"speed\":%.1f,\"cutRate\":%.1f,\"fastShare\":%.3f,",motorOff,lastMotion,peakSpeed,cutoffSpeed,fastShare()));
            turns.append(String.format(java.util.Locale.US,
                    (lab != 0 ? "" : "{") + "\"target\":%.2f,\"peak\":%.2f,\"final\":%.2f,\"settled\":%s,\"seconds\":%.2f,\"quiet\":%s,\"crossings\":%d,\"release\":%.3f,\"peakPower\":%.3f,\"stalled\":%s}", r[3], r[4], r[5], r[6] == 1, r[7], r[8] == 1, crossings, release, pivotPeak, stalled));
            if (r[8] == 0) break;
        }
        if (!alive()) return;
        result = "{\"tolerance\":" + TorqueDebug.num(tolerance) + ",\"turns\":[" + turns + "]}";
        state = "done";
    }


    /** The heading only, from 0 as it starts, while someone turns the robot by hand: which way the sensor counts a turn to the left. Nothing moves. */
    void watch() throws InterruptedException {
        pause(200); read(); heading = 0; headingNow = 0; say("Turn it by hand");
        while (alive()) { read(); pause(20); }
    }

    /** Four quarter turns with the numbers it was given: what a team sees its code do. */
    void check() throws InterruptedException {
        pause(300); read(); heading = 0;
        double base = 0; StringBuilder turns = new StringBuilder();
        String[] names = {"Left 90°", "Back to 0°", "Right 90°", "Back to 0°"};
        double[] offsets = {90, 0, -90, 0};
        for (int i = 0; i < offsets.length && alive(); i++) {
            say(names[i]);
            double[] r = turnTo(base + offsets[i]);
            if (runaway) { power(0); state = RUNAWAY; return; }
            // A heading that never moved would have the next quarter turn spin on blind, as test() already stops.
            if (blind) { power(0); state = BLIND; return; }
            rows.add(String.format(java.util.Locale.US, "%s: %.1f° off, %.1f° past, %.2f s", names[i], r[0], r[1], r[2]));
            if (turns.length() > 0) turns.append(',');
            turns.append(String.format(java.util.Locale.US, "{\"target\":%.0f,\"off\":%.2f,\"over\":%.2f,\"seconds\":%.2f}", offsets[i], r[0], r[1], r[2]));
        }
        if (!alive()) return;
        result = String.format(java.util.Locale.US, "{\"v\":2,\"check\":true,\"tolerance\":%s,\"readMs\":%.2f,\"turns\":[%s]}", tolerance, readMs, turns);
        state = "done";
    }

    /** The turn test (Calibrate → Autonomous): from where it stands, a turn to each angle with the numbers it was given, slowing into each.
     *  What the team watches for is that each one stops facing the right way; the rows say how close the heading says it got. */
    void test() throws InterruptedException {
        pause(300); read(); heading = 0;
        StringBuilder turns = new StringBuilder();
        for (int i = 0; i < TEST_ANGLES.length && alive(); i++) {
            double a = TEST_ANGLES[i];
            say(String.format(java.util.Locale.US, "Turning to %.0f°", a));
            double[] r = turnTo(a);
            if (runaway) { power(0); state = RUNAWAY; return; }
            if (blind) { power(0); state = BLIND; return; }
            rows.add(String.format(java.util.Locale.US, "%.0f°: %.1f° off, %.1f° past, %.2f s", a, r[0], r[1], r[2]));
            if (turns.length() > 0) turns.append(',');
            turns.append(String.format(java.util.Locale.US, "{\"target\":%.0f,\"off\":%.2f,\"over\":%.2f,\"seconds\":%.2f}", a, r[0], r[1], r[2]));
        }
        if (!alive()) return;
        result = String.format(java.util.Locale.US, "{\"v\":2,\"test\":true,\"tolerance\":%s,\"readMs\":%.2f,\"turns\":[%s]}", tolerance, readMs, turns);
        state = "done";
    }

    /** Powers whose turns were tried, and those of them where a turn went the wrong way. */
    int tried, wrongWay;

    void tune() throws InterruptedException {
        double[] list = only ? new double[]{Math.round(most * 100) / 100.0} : ladder(most);
        boolean landedAny;
        // At rest first: after a stop at full power the robot may still be turning, which the first pulses would take for their own.
        pause(300);
        if (!rest(null, false)) {
            if (!alive()) return;
            // A noisy IMU never counts as at rest either, so only a heading that still moves on (over 10° a second for half a second) stops it here.
            double from = read(), t1 = robot.seconds(); pause(500);
            boolean moving = Math.abs(read() - from) > STILL * (robot.seconds() - t1);
            if (!alive()) return;
            if (moving) { finish(false, 0, "The robot was still turning before the tuning. Let it stand still, then run it again."); return; }
        }
        read(); heading = 0;

        // Which way the heading counts: a turn to the left has to count up.
        say("Which way the heading counts");
        double t0, probeTurn = 0, h0 = heading, w0 = robot.travel();
        for (int percent = 30; percent <= 100; percent += percent < 70 ? 10 : 5) {
            say("Checking turn direction at " + percent + "%");
            double before = read();
            t0 = robot.seconds();
            double duration = percent == 30 ? 0.8 : 0.25;
            while (alive() && robot.seconds() - t0 < duration && Math.abs(read() - before) < 10) { power(percent / 100.0); pause(10); }
            rest();
            if (!alive()) return;
            probeTurn = heading - before;
            if (Math.abs(probeTurn) >= 3) break;
            // Wheels that turned under a heading that never moved: a frozen sensor, and every power above this would spin the robot unchecked.
            // shortcut: 100 ticks is a few degrees of wheel on any drive motor's encoder; unplugged encoders read 0, so then it climbs to 100% as before.
            if (percent >= 50 && Math.abs(heading - h0) < 0.5 && robot.travel() - w0 > 100) { finish(false, 0, FROZEN); return; }
        }
        if (Math.abs(probeTurn) < 3) { finish(false, 0, "The heading did not change by 3° in a turn pulse, even at 100% power. Check that the wheels turn freely, and that the IMU or Pinpoint chosen in Setup → Configure is the one on this robot."); return; }
        boolean backwards = probeTurn < 0;
        if (backwards) { sign = -1; heading = -heading; }

        // The least power that turns it.
        say("The least power that turns it");
        double least = 0.2;
        for (double p = 0.04; alive() && p <= 0.3; p += 0.01) {
            double from = read(); t0 = robot.seconds();
            while (alive() && robot.seconds() - t0 < 0.12) { power(p); pause(10); }
            if (Math.abs(read() - from) / 0.12 > 12) { least = Math.min(0.2, Math.max(0.04, 1.2 * p)); break; }
        }
        rest();

        // Up from the team's power to 100% (TorqueDebugWalk), a quick check at each: a power that misses is tried again once, after the
        // power below it lands a full check; a second miss stops there and keeps the power below. A top power that landed only on its
        // second try lands once more.
        TorqueDebugWalk walk = new TorqueDebugWalk(list.length);
        measuredLeast = least;
        walk.landedFirst = landedFirst;
        double[][] kept = new double[list.length][];
        for (int i; (i = walk.next()) >= 0; ) {
            if (automatic && list[i] > TorqueDebug.CHASSIS_MAX) break;
            if (!alive()) return;
            missedAbove = walk.phase == 1 ? " after " + TorqueDebugWalk.pct(list[walk.at]) + " missed" : "";
            boolean ok;
            try {
                ok = tryPower(list[i], least, walk.label(), walk.rounds());
            } catch (TorqueHeadingUnavailable e) {
                power(0);
                // A completed lower round can survive a later loss. Never keep an incomplete level,
                // a higher one, or one discarded by a failed recheck. Its own row holds its measured gains.
                for (int lower = i - 1; lower >= 0; lower--) {
                    if (walk.good[lower] && kept[lower] != null) {
                        keptPower = list[lower]; readMs = kept[lower][3];
                        break;
                    }
                }
                throw e;
            }
            if (!alive()) return;
            if (ok) kept[i] = new double[]{top, slowFrom, brake, readMs};
            walk.landed(ok); keptNow = walk.kept >= 0 ? list[walk.kept] : Double.NaN;
        }
        landedAny = walk.kept >= 0 && kept[walk.kept] != null;
        issue = walk.words(list);
        if (landedAny) {
            double[] best = kept[walk.kept];
            top = best[0]; slowFrom = best[1]; brake = best[2]; readMs = best[3];
            keptPower = list[walk.kept]; finish(backwards, least, ""); return;
        }
        // Every power that was tried had a turn go the wrong way: not a matter of power, so it says what it is.
        String sensorWords = pinpoint ? "the Pinpoint" : "the Control Hub’s IMU";
        if (tried > 0 && wrongWay == tried) { finish(backwards, least, "At every power, a turn went the wrong way, so Torque kept none of them. The drive motors may be on the wrong wheels, or " + sensorWords + " may count a turn the other way from your turn by hand. In Calibrate → Robot → Chassis tuning, run Drive directions and IMU orientation again, then run the tuning again."); return; }
        finish(backwards, least, most > 0.5 + 1e-9 ? "Pick a lower turn power, or allow a few more degrees." : "Allow a few more degrees, then run it again.");
    }

    /** One try at a power: its spin, then its rounds of four turns. again: "" the first, else what this one is (again, checked again,
     *  once more). Whether it landed: no turn went the wrong way or came late, every turn ended within the tolerance, none went far past.
     *  Every turn has to, so the first that does not ends the try. */
    boolean tryPower(double power, double least, String again, int rounds) throws InterruptedException {
        String name = String.format(java.util.Locale.US, "%.0f%%%s%s", power * 100, again, missedAbove); powerAt = power;
        say(name + ": how fast it turns");
        keep();
        blip = false;
        // A spin: ramped up, held, then cut; its speed over the last of it. Bumped while it was powered, it is made again.
        double spin, cutAt; int bumps = 0;
        while (true) {
            ownJolt = 0; fall = 0; spin = 0;
            double before = read(), start = before, from = robot.seconds(), sentNow = 0, lastT = from, t0 = from; boolean far = false;
            while (alive() && robot.seconds() - t0 < 0.6 && !far) {
                double t = robot.seconds(); sentNow = Math.min(power, sentNow + (t - lastT) / RAMP); lastT = t; power(sentNow); pause(10);
                double now = read(); t = robot.seconds();
                far = automatic && Math.abs(now - start) > 150;
                if (t - from >= 0.05) { spin = (now - before) / (t - from); before = now; from = t; }
            }
            boolean hit = fall > JOLT && ++bumps <= BUMPS;
            cutAt = read();
            jolt = 0; rest(); ownJolt = Math.max(1, jolt);
            if (far && !hit) throw new IllegalStateException("The robot turned too far.");
            if (!hit || !alive() || blip) break;
            say(name + ": something bumped the robot, so Torque measures how fast it turns again");
        }
        double coast = Math.abs(read() - cutAt), speed = Math.abs(spin);
        if (!(speed >= 20) || blip) { rows.add(name + (blip ? " no: a heading reading came late" : " too slow to measure")); return false; }
        // Where it starts to slow: what it rolls on once cut, a quarter more, and a tenth of a second's turning for the readings to catch
        // up. Sooner, and a 90° turn creeps most of the way at a power that hardly moves it: 4 to 5 s a turn on a real robot.
        top = power; this.least = least;
        slowFrom = Math.min(150, Math.max(30, 1.25 * coast + 0.1 * speed));
        brake = 0.45 * power / speed;
        double worst = 0, over = 0, seconds = 0, past = Math.max(3 * tolerance, 6);
        int turns = 0; boolean wentWrong = false, missed = false, again4 = false; tried++; bumps = 0;
        double[] rolled = robot.rolls(), sums = rolled == null ? null : new double[rolled.length];
        for (int round = 1; round <= rounds && alive() && !wentWrong && !missed && !blip; round++) {
            say(again4 ? name + ": something bumped the robot, so Torque makes these turns again"
                : rounds == 1 ? name + ": a quick check of 4 turns" : String.format(java.util.Locale.US, "%s: round %d of %d", name, round, rounds));
            double base = read(), worst0 = worst, over0 = over, seconds0 = seconds; int turns0 = turns; again4 = false;
            double[] sums0 = sums == null ? null : sums.clone();
            for (double offset : new double[]{90, 0, -90, 0}) {
                if (!alive() || blip) break;
                jolt = 0; pushed = 0; shoved = false; easeAt = Double.NaN; easeTop = 0; rolled = robot.rolls();
                double[] r = turnTo(base + offset);
                double[] now = robot.rolls();
                for (int j = 0; sums != null && now != null && rolled != null && j < sums.length; j++) sums[j] += Math.abs(now[j] - rolled[j]);
                // Inside the tuning the heading's sign is already known, so a turn the wrong way is that power failing, not the end.
                if (runaway) { runaway = false; wentWrong = true; break; }
                worst = Math.max(worst, r[0]); over = Math.max(over, r[1]); seconds += r[2]; turns++;
                if (missed = !(worst <= tolerance && over <= past)) break;
            }
            // A turn that missed because something hit the robot says nothing about the power: the four turns are made again.
            if ((wentWrong || missed) && !blip && bumped() && bumps < BUMPS && alive()) {
                bumps++; again4 = true; wentWrong = missed = false;
                worst = worst0; over = over0; seconds = seconds0; turns = turns0; sums = sums0;
                round--; rest();
            }
        }
        boolean hitAgain = (wentWrong || missed) && bumped();
        if (!alive()) return false;
        if (wentWrong) wrongWay++;
        boolean ok = !wentWrong && !blip && !missed && turns == 4 * rounds;
        double each = turns > 0 ? seconds / turns : 0;
        rows.add(wentWrong ? name + " no: a turn went the wrong way" : blip ? name + " no: a heading reading came late"
            : String.format(java.util.Locale.US, "%s %s: %.1f° off, %.1f° past, %.2f s a turn", name, ok ? "good" : "no", worst, over, each) + (hitAgain ? ", something bumped the robot" : ""));
        json.add(String.format(java.util.Locale.US, "{\"power\":%.2f,\"rate\":%.1f,\"coast\":%.1f,\"slowFrom\":%.0f,\"brake\":%.5f,\"worst\":%.2f,\"over\":%.2f,\"seconds\":%.2f,\"turns\":%d,\"ok\":%s,\"try\":%s%s%s}", power, speed, coast, slowFrom, brake, worst, over, each, turns, ok, TorqueDebug.str(again.trim()), hitAgain ? ",\"bumped\":true" : "", rolledJson(sums)));
        return ok;
    }
    /** How far each wheel rolled in a try's turns, by its motor's name, in encoder ticks: the page names one that hardly turned while the others did the turning. */
    String rolledJson(double[] sums) {
        String[] names = robot.wheelNames(); if (sums == null || names == null) return "";
        StringBuilder b = new StringBuilder(",\"wheels\":{");
        for (int j = 0; j < sums.length; j++) b.append(j > 0 ? "," : "").append(TorqueDebug.str(names[j])).append(':').append(Math.round(sums[j]));
        return b.append('}').toString();
    }
    /** While a power is checked again: which one missed above it, so the live line says why. */
    String missedAbove = "";
    /** It starts at the power the page's N line named as landed (TorqueDebugWalk.landedFirst). */
    boolean landedFirst;
    /** Tuning only `most`, no climb: the page's keep-auto job. */
    boolean only;
    /** For the page while it tunes: the power being tried, and the highest that landed so far (NaN: none), in each frame. After the
     *  connection drops, the page starts again from the one that landed, and keeps it when the connection drops twice above it. */
    volatile double powerAt = Double.NaN, keptNow = Double.NaN;
    /** The power the walk kept (NaN: none), and where it stopped short, in words ("" when it went all the way). */
    double keptPower = Double.NaN;
    String issue = "";
    boolean headingLost;
    double measuredLeast = Double.NaN;

    void finish(boolean backwards, double least, String problem) {
        power(0);
        result = "{\"v\":2,\"mode\":\"standard\",\"backwards\":" + backwards + ",\"least\":" + (Double.isFinite(least) ? String.format(java.util.Locale.US, "%.3f", least) : "null")
            + (headingLost ? ",\"headingLost\":true,\"failedPower\":" + TorqueDebug.num(powerAt) : "")
            + ",\"tolerance\":" + tolerance + ",\"repeats\":" + REPEATS + ",\"readMs\":" + String.format(java.util.Locale.US, "%.2f", readMs)
            + ",\"problem\":" + TorqueDebug.str(problem) + ",\"kept\":" + (Double.isFinite(keptPower) ? String.format(java.util.Locale.US, "%.2f", keptPower) : "null")
            + ",\"issue\":" + TorqueDebug.str(issue) + ",\"rounds\":[" + String.join(",", json) + "]}";
        state = "done";
        keep();
    }
    /** Hands the progress over to be kept, at each try's start and the end, the wheels at no power. It never ends a tuning. */
    void keep() { try { robot.keep(json()); } catch (RuntimeException ignored) { } }

    /** What goes in each frame: the job, where it is, the heading and power now, each power done so far, and the result once there is one. */
    String json() {
        StringBuilder b = new StringBuilder("{\"job\":").append(TorqueDebug.str(job)).append(",\"id\":").append(id).append(",\"state\":").append(TorqueDebug.str(state))
            .append(",\"h\":").append(TorqueDebug.num(headingNow)).append(",\"p\":").append(TorqueDebug.num(powerNow)).append(",\"fin\":").append(finished ? 1 : 0)
            .append(",\"at\":").append(TorqueDebug.num(powerAt)).append(",\"kept\":").append(TorqueDebug.num(keptNow)).append(",\"rows\":[");
        boolean first = true; for (String r : rows) { if (!first) b.append(','); first = false; b.append(TorqueDebug.str(r)); }
        b.append("],\"result\":").append(result == null ? "null" : TorqueDebug.str(result));
        return b.append('}').toString();
    }
}

/** What an IMU turning turns: the robot as TorqueDebug gives it (TorqueDebugTurnHub), or a simulated one in a test. heading(): degrees, left positive, as the sensor counts it (wrapping at ±180 is fine). */
/** Turn tuning's walk up its powers (TorqueDebugTurn.tune; ui/sim-chassis-teleop.js turnWalk is the page's copy, and the tests
 *  hold them to each other). A power that lands: the next one up. A power that misses, with one below it that landed: that one is
 *  tried again (and once more if it misses: one bad reading is no answer), then the missed power again; a second miss stops there,
 *  keeping the power below. When that power below misses twice itself, the good power under it is checked the same way, and so on down,
 *  and the first that lands is kept. A power that misses with none below it landed: tried again once, then the next one up; MISSES of those
 *  in a row end it. The top power, landed only on its second try, lands once more to be kept.
 *  A first try with more power to come is only a quick check (rounds()), so no power is kept until it has landed a full one.
 *  next(): the power to try (its index), or -1 when done. landed(ok): how that try went. */
final class TorqueDebugWalk {
    static final int MISSES = 3;
    final int n;
    /** at: the power being climbed to; kept: the highest that landed (-1: none); issue: where it stopped short (-1: none). */
    int at, kept = -1, issue = -1, inRow, belowMisses;
    /** The highest and the lowest power that landed on the way up and then missed twice when checked again (-1: none). From the first
     *  such power on, the walk only goes down. */
    int doubted = -1, doubtedTo = -1;
    /** Which powers have landed. */
    final boolean[] good;
    /** 0: a first try at `at`; 1: the power below, tried again; 2: `at` tried again; 3: the top, once more. */
    int phase;
    String why = "";
    boolean done;
    /** The first power had landed before the connection dropped: missing it twice ends the walk, it never climbs past it. */
    boolean landedFirst;
    TorqueDebugWalk(int n) { this.n = n; good = new boolean[n]; done = n == 0; }
    int next() { return done ? -1 : phase == 1 ? kept : at; }
    /** What the try about to happen is, after the power's name ("" the first). */
    String label() { return phase == 1 ? " checked again" : phase == 2 ? " again" : phase == 3 ? " once more" : ""; }
    /** How many rounds of four turns it makes. */
    int rounds() {
        if (phase == 1 || phase == 0 && landedFirst && n == 1) return TorqueDebugTurn.PROOF;
        return phase == 0 && at < n - 1 ? TorqueDebugTurn.QUICK : TorqueDebugTurn.REPEATS;
    }
    void landed(boolean ok) {
        if (done) return;
        if (phase == 0) { if (ok) up(); else if (kept >= 0) { phase = 1; belowMisses = 0; } else phase = 2; return; }
        if (phase == 1) {
            if (ok) { if (doubted < 0) phase = 2; else done = true; }
            else if (++belowMisses >= 2) {
                issue = at; why = "below"; if (doubted < 0) doubted = kept;
                doubtedTo = kept; good[kept] = false; belowMisses = 0;
                while (--kept >= 0 && !good[kept]) { }
                done = kept < 0;
            }
            return;
        }
        if (phase == 2) {
            // The turn ladder always ends at 100%, the one power that lands once more.
            if (ok) { if (at == n - 1) phase = 3; else up(); return; }
            if (kept >= 0 || landedFirst && at == 0) { issue = at; why = "twice"; done = true; return; }
            phase = 0; at++; if (++inRow >= MISSES || at >= n) done = true; return;
        }
        if (ok) { kept = at; good[at] = true; } else { issue = at; why = "top"; } done = true;
    }
    void up() { kept = at; good[at] = true; inRow = 0; phase = 0; if (++at >= n) done = true; }
    /** Where it stopped short, for the student ("" when it did not). */
    String words(double[] powers) {
        if (issue < 0) return "";
        String p = pct(powers[issue]), k = kept >= 0 ? pct(powers[kept]) : null, so = k != null ? "Torque kept " + k : "no power was kept";
        if (why.equals("below")) return "Turn tuning missed at " + p + ", and " + pct(powers[doubted]) + (doubtedTo < doubted ? " down to " + pct(powers[doubtedTo]) + ", which had landed, each" : ", which had landed,") + " missed twice when tried again, so Torque stopped there and " + (k != null ? "kept " + k : so) + ".";
        if (why.equals("top")) return "Turn tuning landed " + p + " only on its second try and missed it once more, so " + so + ".";
        return "Turn tuning missed at " + p + " twice, so " + so + ".";
    }
    static String pct(double p) { return String.format(java.util.Locale.US, "%.0f%%", p * 100); }
}

interface TorqueDebugTurnRobot { double heading(); void power(double turn); boolean alive(); void pause(long ms) throws InterruptedException; double seconds(); double loopMs(); void setUp(); void tearDown();
    default boolean hubUnresponsive() { return false; }
    default long headingTime() { return 0; }
    /** How far the drive wheels have turned since setUp, in encoder ticks on average; NaN when it cannot tell. */
    default double yawSpeed() { return Double.NaN; }
    default double travel() { return Double.NaN; }
    /** Each drive wheel's encoder now, and its motor's name; null when it cannot tell. */
    default double[] rolls() { return null; }
    default String[] wheelNames() { return null; }
    /** The job's progress (json()), to keep for a connection that drops. */
    default void keep(String tt) { } }

/** The real robot for an IMU turning: its heading sensor, read here; the op mode's loop puts the turn power on the drive motors. */
final class TorqueDebugTurnHub implements TorqueDebugTurnRobot {
    final TorqueDebug debug; final HardwareDevice device; final boolean pin; final List<Integer> drive; final String[] mount;
    final DcMotor.ZeroPowerBehavior[] before;
    final int[] from;
    boolean automatic;
    Socket owner;
    int sensorIndex;
    volatile long acquired;
    public long headingTime() { return acquired; }
    public boolean hubUnresponsive() { return debug.hubUnresponsive(); }
    /** From the N before the U: the file's token ("": nothing is written) and the last power that had landed. */
    String progressKey = "";
    double progressFrom = Double.NaN;
    TorqueDebugTurnHub(TorqueDebug debug, HardwareDevice device, boolean pin, List<Integer> drive, String[] mount) { this.debug = debug; this.device = device; this.pin = pin; this.drive = drive; this.mount = mount; before = new DcMotor.ZeroPowerBehavior[drive.size()]; from = new int[drive.size()]; }
    volatile double gyroRate = Double.NaN;
    public double yawSpeed() { return gyroRate; }
    public double heading() {
        if (!alive() || hubUnresponsive()) return Double.NaN;
        if (pin) {
            if (automatic && debug.i2cOn[sensorIndex] == 0) return Double.NaN;
            GoBildaPinpointDriver p = (GoBildaPinpointDriver) device;
            p.update();
            double h = p.getHeading(AngleUnit.DEGREES);
            if (p.getDeviceStatus() != GoBildaPinpointDriver.DeviceStatus.READY || !Double.isFinite(h)) return Double.NaN;
            acquired = System.nanoTime();
            return h;
        }
        IMU imu = (IMU) device;
        YawPitchRollAngles y = imu.getRobotYawPitchRollAngles();
        if (y == null) return Double.NaN;
        long at = y.getAcquisitionTime();
        if (!TorqueDebug.fresh(at) || !Double.isFinite(y.getYaw(AngleUnit.DEGREES))) return Double.NaN;
        if (automatic) {
            AngularVelocity v = imu.getRobotAngularVelocity(AngleUnit.DEGREES);
            if (v == null || !TorqueDebug.fresh(at) || !TorqueDebug.fresh(v.acquisitionTime) || !Float.isFinite(v.zRotationRate)) return Double.NaN;
            if (Math.abs(v.zRotationRate) > TorqueDebug.TURN_RATE_MAX) throw new IllegalStateException("The robot turned faster than two turns a second.");
            gyroRate = v.zRotationRate;
            at = Math.min(at, v.acquisitionTime);
        }
        acquired = at;
        return y.getYaw(AngleUnit.DEGREES);
    }
    public void power(double turn) { }
    public void keep(String tt) { if (!progressKey.isEmpty()) debug.saveProgress(progressKey, progressFrom, tt); }
    public boolean alive() { return debug.running && debug.connected && owner == debug.client && TorqueDebug.nowMs() - debug.heard < (automatic ? TorqueDebug.WATCHDOG_MS : 2500) && !debug.isStopRequested(); }
    public void pause(long ms) throws InterruptedException { Thread.sleep(ms); }
    public double seconds() { return System.nanoTime() / 1e9; }
    public double loopMs() { return debug.loopMsNow; }
    public void setUp() {
        // It turns the way the robot's own code does: braking at zero power, the IMU told how the hub really sits.
        for (int j = 0; j < drive.size(); j++) { DcMotorEx m = debug.motors.get(drive.get(j)); before[j] = m.getZeroPowerBehavior(); m.setZeroPowerBehavior(DcMotor.ZeroPowerBehavior.BRAKE); }
        if (!pin) TorqueDebug.mountImu((IMU) device, mount);
        // A dead IMU (the SDK never started it) gives no orientation and a yaw that never moves: a turn by it would spin unchecked.
        // A moment after it is set up (or a turn before let it go) it may not have one yet, so it gets a second.
        for (int i = 0; !pin && orientation() == null; i++) {
            if (!alive()) throw new IllegalStateException(TorqueDebugTurn.GONE);
            if (hubUnresponsive()) throw new TorqueHeadingUnavailable(TorqueDebugTurn.HUB_DOWN);
            if (i >= 50) throw new TorqueHeadingUnavailable("The IMU gives no reading, so Torque did not turn the robot. Check that the IMU chosen in Setup → Configure is the chip this Control Hub has, then save the configuration.");
            try { Thread.sleep(20); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IllegalStateException("Stopped."); }
        }
        for (int j = 0; j < drive.size(); j++) from[j] = debug.motors.get(drive.get(j)).getCurrentPosition();
    }
    double[] orientation() { try { return TorqueDebug.unitQ(((IMU) device).getRobotOrientationAsQuaternion()); } catch (RuntimeException e) { return null; } }
    /** How far the drive wheels have turned since setUp, in encoder ticks on average. */
    public double travel() { double s = 0; for (int j = 0; j < drive.size(); j++) s += Math.abs(debug.motors.get(drive.get(j)).getCurrentPosition() - from[j]); return drive.isEmpty() ? Double.NaN : s / drive.size(); }
    public double[] rolls() { double[] out = new double[drive.size()]; for (int j = 0; j < out.length; j++) out[j] = debug.motors.get(drive.get(j)).getCurrentPosition(); return out; }
    public String[] wheelNames() { String[] out = new String[drive.size()]; for (int j = 0; j < out.length; j++) out[j] = debug.motorNames.get(drive.get(j)); return out; }
    public void tearDown() {
        for (int j = 0; j < drive.size(); j++) if (before[j] != null) debug.motors.get(drive.get(j)).setZeroPowerBehavior(before[j]);
        if (!pin) TorqueDebug.mountImu((IMU) device, new String[]{"L", "UP", "FORWARD"});
    }
}
