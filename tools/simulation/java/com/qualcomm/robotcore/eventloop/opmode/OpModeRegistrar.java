package com.qualcomm.robotcore.eventloop.opmode;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API (RobotCore 12.0.0): marks a static method taking an OpModeManager
// that registers op modes. Same package, name and target as the SDK's. Not FIRST code.
import java.lang.annotation.*;

@Documented
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface OpModeRegistrar {
}
