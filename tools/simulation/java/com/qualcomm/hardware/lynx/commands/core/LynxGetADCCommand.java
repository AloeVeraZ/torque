package com.qualcomm.hardware.lynx.commands.core;

import com.qualcomm.hardware.lynx.LynxModuleIntf;
import com.qualcomm.hardware.lynx.commands.LynxRespondable;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API. Same package, names and signatures. Not FIRST code.
public class LynxGetADCCommand extends LynxRespondable<LynxGetADCResponse> {
    public enum Channel { USER0, USER1, USER2, USER3; public static Channel user(int port) { return values()[port]; } }
    public enum Mode { ENGINEERING, RAW }
    public LynxGetADCCommand(LynxModuleIntf module, Channel channel, Mode mode) { super(module, new LynxGetADCResponse(module)); }
}
