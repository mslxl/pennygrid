package com.mslxl.pennygrid.capture;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;
import android.util.Base64;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Reads payment result pages in the apps the user explicitly enabled and hands
 * a text-only snapshot to the main app through its own pennygrid:// link.
 *
 * It never clicks, types, scrolls or reads sensitive credential fields, and it does not
 * disguise its package: this service runs as com.mslxl.pennygrid with its own
 * accessibility-service declaration. The main app turns the snapshot into a
 * pending record; nothing becomes a ledger entry until the user confirms it.
 */
public class CaptureService extends AccessibilityService {
    private static final long DEBOUNCE_MS = 10_000;
    private static final int MAX_NODES = 300;
    private static final int MAX_DEPTH = 40;
    private static final int MAX_TEXT = 300;
    /** Keeps the URI well inside the binder transaction limit. */
    private static final int MAX_HANDOFF = 64 * 1024;

    private static final String[] PACKAGES = {
            "com.eg.android.AlipayGphone",
            "com.tencent.mm",
            "com.unionpay",
            "com.icbc",
            "com.chinamworld.main",
            "com.chinamworld.bocmbci",
            "com.android.bankabc",
            "com.bankcomm.Bankcomm",
            "cmb.pb",
            "com.yitong.mbank.psbc",
            // The app's own fixture for emulator end-to-end tests. It is not a
            // payment app and ships only in the test script.
            "com.mslxl.pennygrid.capturetest"
    };

    /** A success page is the only page this service treats as a payment. */
    private static final String[] SUCCESS = {
            "支付成功", "付款成功", "交易成功", "支付完成", "付款完成",
            "已支付", "消费成功", "收款成功", "已收款", "到账成功"
    };

    private long lastAt = 0;
    private String lastKey = "";

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        AccessibilityServiceInfo info = new AccessibilityServiceInfo();
        info.eventTypes = AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                | AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED;
        info.feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC;
        info.flags = AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS
                | AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
        info.notificationTimeout = 300;
        info.packageNames = PACKAGES;
        setServiceInfo(info);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event == null || event.getPackageName() == null) return;
        String pkg = event.getPackageName().toString();
        if (!known(pkg)) return;

        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return;
        // A stale event from a payment app can arrive while another window is
        // in front. Reading that window would turn our own UI into a payment
        // page, so only read the tree that belongs to the event's package.
        CharSequence rootPackage = root.getPackageName();
        if (rootPackage == null || !pkg.contentEquals(rootPackage)) {
            root.recycle();
            return;
        }
        JSONArray texts = new JSONArray();
        int[] count = {0};
        collect(root, texts, 0, count);
        root.recycle();
        if (texts.length() == 0) return;

        StringBuilder joined = new StringBuilder();
        for (int index = 0; index < texts.length(); index++) {
            joined.append(texts.optString(index)).append('\n');
        }
        String page = joined.toString();
        boolean success = false;
        for (String cue : SUCCESS) {
            if (page.contains(cue)) {
                success = true;
                break;
            }
        }
        if (!success) return;

        String key = pkg + "|" + page.hashCode();
        long now = SystemClock.elapsedRealtime();
        if (key.equals(lastKey) && now - lastAt < DEBOUNCE_MS) return;
        lastKey = key;
        lastAt = now;

        try {
            handOff(pkg, event.getClassName() == null ? "" : event.getClassName().toString(), texts);
        } catch (Exception ignored) {
            // A failed read must not interrupt the user's payment app; the next
            // page event can be captured instead.
        }
    }

    @Override
    public void onInterrupt() {
        // Nothing is spoken or drawn, so there is no feedback to interrupt.
    }

    private boolean known(String pkg) {
        for (String candidate : PACKAGES) {
            if (candidate.equals(pkg)) return true;
        }
        return false;
    }

    private void collect(AccessibilityNodeInfo node, JSONArray out, int depth, int[] count) {
        if (node == null || depth > MAX_DEPTH || count[0] >= MAX_NODES) return;
        count[0] += 1;
        if (!node.isPassword()) {
            CharSequence text = node.getText();
            CharSequence description = node.getContentDescription();
            String value = text != null && text.length() > 0
                    ? text.toString().trim()
                    : description == null ? "" : description.toString().trim();
            if (!value.isEmpty()) {
                if (value.length() > MAX_TEXT) value = value.substring(0, MAX_TEXT);
                out.put(value);
            }
        }
        for (int index = 0; index < node.getChildCount(); index++) {
            AccessibilityNodeInfo child = node.getChild(index);
            if (child != null) {
                collect(child, out, depth + 1, count);
                child.recycle();
            }
        }
    }

    /**
     * Sends the page to our own app only: setPackage keeps the link away from
     * any other app that might register the scheme, and no file is written.
     */
    private void handOff(String pkg, String activity, JSONArray texts) throws Exception {
        JSONObject snapshot = new JSONObject();
        snapshot.put("package", pkg);
        snapshot.put("activity", activity);
        snapshot.put("title", "");
        snapshot.put("captured_at", new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US)
                .format(new Date()));
        snapshot.put("texts", texts);
        while (snapshot.toString().getBytes(StandardCharsets.UTF_8).length > MAX_HANDOFF
                && texts.length() > 0) {
            // Very long pages keep their top (amount and merchant) lines.
            texts.remove(texts.length() - 1);
            snapshot.put("texts", texts);
        }
        if (texts.length() == 0) return;

        String payload = Base64.encodeToString(
                snapshot.toString().getBytes(StandardCharsets.UTF_8),
                Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        Intent view = new Intent(Intent.ACTION_VIEW,
                Uri.parse("pennygrid://capture?payload=" + payload));
        view.setPackage(getPackageName());
        view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(view);
    }
}
