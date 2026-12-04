package com.gkd.guike;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        View content = findViewById(android.R.id.content);
        content.setBackgroundColor(Color.rgb(220, 232, 247));

        int insetTypes = WindowInsetsCompat.Type.systemBars()
            | WindowInsetsCompat.Type.displayCutout()
            | WindowInsetsCompat.Type.ime();
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            // The union uses the larger bottom inset when the keyboard overlaps the navigation bar.
            Insets safe = insets.getInsets(insetTypes);
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);

            // Forward zero insets so WebView can update its viewport without applying them again.
            return new WindowInsetsCompat.Builder(insets)
                .setDisplayCutout(null)
                .setInsets(insetTypes, Insets.NONE)
                .build();
        });
        ViewCompat.requestApplyInsets(content);
    }
}
