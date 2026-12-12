package com.opencry.babydetector;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.Arrays;

public class MainActivity extends BridgeActivity {

    private final ActivityResultLauncher<String> recordAudioPermissionLauncher =
        registerForActivityResult(new ActivityResultContracts.RequestPermission(), isGranted -> {
            // Runtime permission result handled; WebView permission requests check ContextCompat below.
        });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(CryMonitorServicePlugin.class);
        super.onCreate(savedInstanceState);

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            recordAudioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO);
        }

        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    if (request == null || isFinishing() || isDestroyed()) {
                        return;
                    }

                    final String[] resources = request.getResources();
                    final boolean wantsAudioCapture = resources != null
                        && Arrays.asList(resources).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);

                    if (!wantsAudioCapture) {
                        super.onPermissionRequest(request);
                        return;
                    }

                    runOnUiThread(() -> {
                        if (isFinishing() || isDestroyed()) {
                            return;
                        }
                        if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                                == PackageManager.PERMISSION_GRANTED) {
                            try {
                                request.grant(new String[] { PermissionRequest.RESOURCE_AUDIO_CAPTURE });
                            } catch (IllegalStateException ignored) {
                                // Request was already granted or canceled by WebView lifecycle
                            }
                        } else {
                            super.onPermissionRequest(request);
                        }
                    });
                }
            });
        }
    }
}
