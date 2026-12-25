package com.mslxl.pennygrid.capture;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * The share target. Shared text becomes the same text-only capture snapshot
 * the accessibility helper sends; shared images open the screenshot entry.
 *
 * This activity never writes the ledger: it hands the app a pennygrid:// link and
 * finishes. On-device image OCR is not part of the Android build, so an image
 * is not parsed here.
 */
public class ShareActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent intent = getIntent();
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) {
            finish();
            return;
        }
        String type = intent.getType() == null ? "" : intent.getType();
        if (type.startsWith("text/")) {
            shareText(intent);
        } else {
            Toast.makeText(this, localized("Shared to Pennygrid. Confirm the screenshot or record it manually.", "已分享到拾格；请确认截图或手动记一笔"), Toast.LENGTH_LONG).show();
            open("pennygrid://screenshot");
        }
        finish();
    }

    private void shareText(Intent intent) {
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text == null || text.trim().isEmpty()) {
            open("pennygrid://screenshot");
            return;
        }
        try {
            JSONArray texts = new JSONArray();
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            if (subject != null && !subject.trim().isEmpty()) texts.put(subject.trim());
            texts.put(text.trim());
            JSONObject snapshot = new JSONObject();
            snapshot.put("package", "android.share");
            snapshot.put("activity", "");
            snapshot.put("title", subject == null ? "" : subject);
            snapshot.put("captured_at", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US)
                    .format(new Date()));
            snapshot.put("texts", texts);
            String payload = Base64.encodeToString(
                    snapshot.toString().getBytes(StandardCharsets.UTF_8),
                    Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
            open("pennygrid://capture?payload=" + payload);
        } catch (Exception error) {
            Toast.makeText(this, localized("The shared content could not be read", "分享内容无法读取"), Toast.LENGTH_SHORT).show();
        }
    }

    /** The system language, matching the launcher strings Android resolves. */
    private String localized(String english, String chinese) {
        return Locale.getDefault().getLanguage().startsWith("zh") ? chinese : english;
    }

    private void open(String link) {
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(link));
        view.setPackage(getPackageName());
        view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(view);
    }
}
