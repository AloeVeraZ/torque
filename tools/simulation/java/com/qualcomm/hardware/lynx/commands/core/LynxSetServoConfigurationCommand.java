package com.qualcomm.hardware.lynx.commands.core;

import com.qualcomm.hardware.lynx.LynxModuleIntf;
import com.qualcomm.hardware.lynx.commands.LynxRespondable;
import com.qualcomm.hardware.lynx.commands.standard.LynxAck;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API. Same package, names and signatures. Not FIRST code.
public class LynxSetServoConfigurationCommand extends LynxRespondable<LynxAck> {
    public LynxSetServoConfigurationCommand(LynxModuleIntf module, int channel, int framePeriod) { super(module, new LynxAck(module)); }
}
