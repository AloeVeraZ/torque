package com.qualcomm.hardware.lynx.commands.standard;

import com.qualcomm.hardware.lynx.LynxModuleIntf;
import com.qualcomm.hardware.lynx.commands.LynxMessage;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API. Same package, names and signatures. Not FIRST code.
public class LynxNack extends LynxMessage {
    public LynxNack(LynxModuleIntf module) { super(module); }
    public enum StandardReasonCode { I2C_MASTER_BUSY, I2C_OPERATION_IN_PROGRESS, I2C_NO_RESULTS_PENDING }
    public StandardReasonCode getNackReasonCodeAsEnum() { return StandardReasonCode.I2C_NO_RESULTS_PENDING; }
}
