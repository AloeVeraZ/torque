package com.qualcomm.robotcore.hardware;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API. Same package, names and signatures. Not FIRST code.
public abstract class LED implements HardwareDevice {
    // This device is looked up in HardwareMap. The SDK has no public zero-argument constructor.
    LED() {}
    public void enable(boolean enableLed) {}
}
