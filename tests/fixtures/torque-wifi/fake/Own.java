package fake;

import com.qualcomm.robotcore.wifi.NetworkConnection;
import com.qualcomm.robotcore.wifi.NetworkType;

import org.firstinspires.ftc.robotcore.internal.network.ApChannel;

import java.net.InetAddress;

/** The SDK's own connection on a Control Hub, its hotspot (RobotControllerAccessPointAssistant): createConnection and a robot restart's wait both ask for it. */
public class Own extends NetworkConnection {
    Own() { super(new android.app.Activity()); }
    @Override public NetworkType getNetworkType() { return NetworkType.RCWIRELESSAP; }
    @Override public boolean isConnected() { return World.hotspot(); }
    @Override public ConnectStatus getConnectStatus() { return isConnected() ? ConnectStatus.CONNECTED : ConnectStatus.NOT_CONNECTED; }
    @Override public InetAddress getConnectionOwnerAddress() { try { return InetAddress.getByName("192.168.43.1"); } catch (java.net.UnknownHostException e) { return null; } }
    @Override public void createConnection() { World.askHotspot(); }
    @Override public void onWaitForConnection() { createConnection(); }
    @Override public String getConnectionOwnerMacAddress() { return ""; }
    @Override public String getConnectionOwnerName() { return ""; }
    @Override public String getDeviceName() { return ""; }
    @Override public String getFailureReason() { return ""; }
    @Override public String getInfo() { return ""; }
    @Override public String getPassphrase() { return "made-up-hotspot"; }
    @Override public void cancelPotentialConnections() { }
    @Override public void connect(String a) { }
    @Override public void connect(String a, String b) { }
    @Override public void detectWifiReset() { }
    @Override public void disable() { }
    @Override public void discoverPotentialConnections() { }
    @Override public void enable() { }
    @Override public void setNetworkSettings(String a, String b, ApChannel c) { createConnection(); }
}
