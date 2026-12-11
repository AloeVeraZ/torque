package com.qualcomm.hardware.lynx.commands.standard;

import com.qualcomm.hardware.lynx.LynxModuleIntf;
import com.qualcomm.hardware.lynx.commands.LynxMessage;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API subset used by Torque. Not FIRST code.
public class LynxAck extends LynxMessage {
    public LynxAck(LynxModuleIntf module) { super(module); }
}
