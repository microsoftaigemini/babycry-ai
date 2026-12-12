package com.opencry.babydetector;

import android.content.Intent;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "CryMonitorService")
public class CryMonitorServicePlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        Intent serviceIntent = new Intent(getContext(), CryMonitorForegroundService.class);
        ContextCompat.startForegroundService(getContext(), serviceIntent);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Intent serviceIntent = new Intent(getContext(), CryMonitorForegroundService.class);
        getContext().stopService(serviceIntent);
        call.resolve();
    }
}
