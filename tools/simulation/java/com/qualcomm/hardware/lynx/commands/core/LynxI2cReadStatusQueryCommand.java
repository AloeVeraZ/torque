package com.qualcomm.hardware.lynx.commands.core;

import com.qualcomm.hardware.lynx.LynxModuleIntf;
import com.qualcomm.hardware.lynx.commands.LynxRespondable;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API. Same package, names and signatures. Not FIRST code.
public class LynxI2cReadStatusQueryCommand extends LynxRespondable<LynxI2cReadStatusQueryResponse> {
    public LynxI2cReadStatusQueryCommand(LynxModuleIntf module, int busZ, int cbExpected) { super(module, new LynxI2cReadStatusQueryResponse(module)); }
}
