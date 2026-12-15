package com.qualcomm.hardware.lynx.commands.core;

import com.qualcomm.hardware.lynx.LynxModuleIntf;
import com.qualcomm.hardware.lynx.commands.LynxRespondable;
import com.qualcomm.hardware.lynx.commands.standard.LynxAck;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API. Same package, names and signatures. Not FIRST code.
public class LynxSetServoEnableCommand extends LynxRespondable<LynxAck> {
    public LynxSetServoEnableCommand(LynxModuleIntf module, int channel, boolean enable) { super(module, new LynxAck(module)); }
}
