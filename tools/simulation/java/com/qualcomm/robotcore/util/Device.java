package com.qualcomm.robotcore.util;

// The local FTC simulator has no physical Control Hub serial number.
public final class Device {
    public static String getSerialNumberOrUnknown() { return "unknown"; }
}
