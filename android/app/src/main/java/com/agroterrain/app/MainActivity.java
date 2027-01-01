package com.agroterrain.app;

import android.os.Bundle;
import com.agroterrain.app.ar.AgroArCorePlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AgroArCorePlugin.class);
        super.onCreate(savedInstanceState);
    }
}

