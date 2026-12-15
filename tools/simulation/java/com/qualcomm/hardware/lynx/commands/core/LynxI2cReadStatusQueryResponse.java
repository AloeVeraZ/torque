package com.qualcomm.hardware.lynx.commands.core;

import com.qualcomm.hardware.lynx.LynxModuleIntf;
import com.qualcomm.hardware.lynx.commands.LynxMessage;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API. Same package, names and signatures. Not FIRST code.
public class LynxI2cReadStatusQueryResponse extends LynxMessage {
    public LynxI2cReadStatusQueryResponse(LynxModuleIntf module) { super(module); }
    public byte[] getBytes() { return new byte[0]; }
}
