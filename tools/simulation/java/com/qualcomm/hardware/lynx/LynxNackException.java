package com.qualcomm.hardware.lynx;

import com.qualcomm.hardware.lynx.commands.LynxRespondable;
import com.qualcomm.hardware.lynx.commands.standard.LynxNack;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API. Same package, names and signatures. Not FIRST code.
public class LynxNackException extends Exception {
    private final transient LynxNack nack = new LynxNack(null);
    public LynxNackException(LynxRespondable command, String message) { super(message); }
    public LynxNack getNack() { return nack; }
}
