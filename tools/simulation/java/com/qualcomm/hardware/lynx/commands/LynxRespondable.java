package com.qualcomm.hardware.lynx.commands;

import com.qualcomm.hardware.lynx.LynxModuleIntf;
import com.qualcomm.hardware.lynx.LynxNackException;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API subset used by Torque. Not FIRST code.
public abstract class LynxRespondable<RESPONSE extends LynxMessage> extends LynxMessage {
    private final RESPONSE response;
    protected LynxRespondable(LynxModuleIntf module, RESPONSE response) {
        super(module);
        this.response = response;
    }
    public void send() throws InterruptedException, LynxNackException {}
    public RESPONSE sendReceive() throws InterruptedException, LynxNackException { return response; }
}
