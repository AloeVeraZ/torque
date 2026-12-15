package com.qualcomm.hardware.lynx.commands.core;

import com.qualcomm.hardware.lynx.LynxModuleIntf;
import com.qualcomm.hardware.lynx.commands.LynxMessage;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API. Same package, names and signatures. Not FIRST code.
public class LynxGetADCResponse extends LynxMessage {
    public LynxGetADCResponse(LynxModuleIntf module) { super(module); }
    public int getValue() { return 0; }
}
