package com.qualcomm.hardware.lynx.commands.core;

import com.qualcomm.hardware.lynx.LynxModuleIntf;
import com.qualcomm.hardware.lynx.commands.LynxRespondable;
import com.qualcomm.hardware.lynx.commands.standard.LynxAck;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API. Same package, names and signatures. Not FIRST code.
public class LynxSetServoPulseWidthCommand extends LynxRespondable<LynxAck> {
    public LynxSetServoPulseWidthCommand(LynxModuleIntf module, int channel, int pulseWidth) { super(module, new LynxAck(module)); }
}
