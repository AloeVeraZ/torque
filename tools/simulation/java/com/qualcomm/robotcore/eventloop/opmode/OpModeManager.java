package com.qualcomm.robotcore.eventloop.opmode;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API (RobotCore 12.0.0): what an @OpModeRegistrar method is handed.
// Same package, names and signatures as the SDK's interface. Not FIRST code.
import org.firstinspires.ftc.robotcore.internal.opmode.OpModeMeta;

public interface OpModeManager {
    String DEFAULT_OP_MODE_NAME = "$Stop$Robot$";
    void register(String name, Class<? extends OpMode> opMode);
    void register(OpModeMeta meta, Class<? extends OpMode> opMode);
    void register(String name, OpMode opModeInstance);
    void register(OpModeMeta meta, OpMode opModeInstance);
}
