package org.firstinspires.ftc.robotcore.internal.opmode;

// Virtual Control Hub stand-in for the FTC SDK 12.0 API (RobotCore 12.0.0): an op mode's name, flavor and group, made with
// its Builder. Same package, names and signatures as the SDK's (the subset Torque's op modes use). Not FIRST code.
public class OpModeMeta {
    public enum Flavor { AUTONOMOUS, TELEOP, UTILITY, SYSTEM }
    public static final String DefaultGroup = "$$$$$$$";

    public final String name;
    public final Flavor flavor;
    public final String group;

    private OpModeMeta(String name, Flavor flavor, String group) {
        this.name = name;
        this.flavor = flavor;
        this.group = group;
    }

    public static boolean isSystemName(String name) {
        return name != null && name.length() > 1 && name.startsWith("$") && name.endsWith("$");
    }

    public static boolean nameIsLegalForOpMode(String name, boolean isSystem) {
        return name != null && !name.trim().isEmpty() && (isSystem || !isSystemName(name));
    }

    public static class Builder {
        private String name = "";
        private Flavor flavor = Flavor.TELEOP;
        private String group = DefaultGroup;

        public Builder() {
        }

        public Builder setName(String name) {
            this.name = name;
            return this;
        }

        public Builder setFlavor(Flavor flavor) {
            this.flavor = flavor;
            return this;
        }

        public Builder setGroup(String group) {
            this.group = group;
            return this;
        }

        public OpModeMeta build() {
            return new OpModeMeta(name, flavor, group);
        }
    }
}
