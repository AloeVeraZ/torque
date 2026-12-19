import android.content.Context;

import com.qualcomm.robotcore.util.WebHandlerManager;

import org.firstinspires.ftc.ftccommon.external.WebHandlerRegistrar;
import org.firstinspires.ftc.robotcore.internal.webserver.WebHandler;

import fi.iki.elonen.NanoHTTPD;

/**
 * A one-time check that an OnBot Java class can add a page to the Robot Controller's web server with @WebHandlerRegistrar,
 * before TorqueLink.java relies on it. It only answers GET /torque/ping on port 8080 with {"torque":0}, for Torque's own
 * pages (CORS), and moves nothing.
 *
 * Putting it on WRITES AND BUILDS ON THE ROBOT, and the Robot Controller app must then be restarted, which stops any running
 * op mode. Then: curl -i http://192.168.43.1:8080/torque/ping. Take it off before TorqueLink.java goes on: both answer /torque/ping.
 *
 * No package, nested or anonymous class: Sinister crashes the Robot Controller on an OnBot Java class in a package
 * (see TorqueDebug.java).
 */
public class TorqueLinkProbe implements WebHandler {
    @WebHandlerRegistrar
    public static void attachWebServer(Context context, WebHandlerManager manager) {
        manager.register("/torque/ping", new TorqueLinkProbe());
    }

    @Override
    public NanoHTTPD.Response getResponse(NanoHTTPD.IHTTPSession session) {
        String origin = session.getHeaders().get("origin");
        NanoHTTPD.Response r = NanoHTTPD.newFixedLengthResponse(NanoHTTPD.Response.Status.OK, "application/json", "{\"torque\":0}");
        if ("https://aloeveraz.github.io".equals(origin) || "http://127.0.0.1:8787".equals(origin) || "http://localhost:8787".equals(origin))
            r.addHeader("Access-Control-Allow-Origin", origin);
        r.addHeader("Vary", "Origin");
        r.addHeader("Cache-Control", "no-store");
        return r;
    }
}
