package com.agroterrain.app.ar;

import android.app.Activity;
import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.ar.core.ArCoreApk;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Plugin Capacitor nativo para Google ARCore 6DoF en Android.
 * Expone checkAvailability() y launchArSession(payload) hacia src/ar/nativeArCore.ts.
 */
@CapacitorPlugin(name = "AgroArCore")
public class AgroArCorePlugin extends Plugin {

    @PluginMethod
    public void checkAvailability(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            ArCoreApk.Availability availability = ArCoreApk.getInstance().checkAvailability(getContext());
            boolean supported = availability.isSupported();
            ret.put("available", supported);
            ret.put("status", availability.name());
            ret.put("isNative", true);
            ret.put("isTransient", availability.isTransient());
        } catch (Throwable t) {
            ret.put("available", false);
            ret.put("status", "UNAVAILABLE_ERROR: " + t.getMessage());
            ret.put("isNative", true);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void launchArSession(PluginCall call) {
        try {
            JSObject payload = call.getData();
            Intent intent = new Intent(getContext(), AgroArActivity.class);
            intent.putExtra(AgroArActivity.EXTRA_CONFIG_JSON, payload != null ? payload.toString() : "{}");
            startActivityForResult(call, intent, "handleArResult");
        } catch (Throwable t) {
            call.reject("No se pudo abrir la actividad ARCore nativa: " + t.getMessage());
        }
    }

    @ActivityCallback
    private void handleArResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK) {
            String errMsg = data != null ? data.getStringExtra(AgroArActivity.EXTRA_ERROR_MSG) : null;
            if (errMsg != null && !errMsg.isEmpty()) {
                call.reject(errMsg);
            } else {
                JSObject cancelled = new JSObject();
                cancelled.put("cancelled", true);
                cancelled.put("updatedStatuses", new JSObject());
                cancelled.put("capturedCorners", new JSArray());
                call.resolve(cancelled);
            }
            return;
        }

        String resultJson = data != null ? data.getStringExtra(AgroArActivity.EXTRA_RESULT_JSON) : null;
        if (resultJson == null || resultJson.isEmpty()) {
            JSObject empty = new JSObject();
            empty.put("cancelled", false);
            empty.put("updatedStatuses", new JSObject());
            empty.put("capturedCorners", new JSArray());
            call.resolve(empty);
            return;
        }

        try {
            JSObject parsed = JSObject.fromJSONObject(new JSONObject(resultJson));
            parsed.put("cancelled", false);
            call.resolve(parsed);
        } catch (JSONException e) {
            call.reject("Error leyendo resultado de sesión ARCore: " + e.getMessage());
        }
    }
}
