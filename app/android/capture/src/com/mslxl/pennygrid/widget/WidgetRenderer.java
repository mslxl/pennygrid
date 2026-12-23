package com.mslxl.pennygrid.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import com.mslxl.pennygrid.capture.R;
import java.time.LocalDate;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Lays one face out as a home-screen widget. */
final class WidgetRenderer {
    private WidgetRenderer() {}

    static void draw(Context context, AppWidgetManager manager, int id, String widgetId, SnapshotStore store) {
        WidgetChoice choice = WidgetChoice.load(context, id);
        Bundle options = manager.getAppWidgetOptions(id);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget);
        views.setViewVisibility(R.id.widget_chart, View.GONE);
        views.setViewVisibility(R.id.widget_progress, View.GONE);
        views.setViewVisibility(R.id.widget_progress_alert, View.GONE);
        views.setViewVisibility(R.id.widget_stale, View.GONE);

        JSONObject book = store.encrypted ? null : store.book(choice.bookId);
        JSONObject face = book == null ? null : face(book, widgetId, choice.scopeId);
        String link = "";
        if (face == null) {
            AppWidgetProviderInfo info = manager.getAppWidgetInfo(id);
            views.setTextViewText(
                    R.id.widget_title,
                    info == null ? context.getString(R.string.app_label) : info.loadLabel(context.getPackageManager()));
            views.setViewVisibility(R.id.widget_headline, View.GONE);
            views.setTextViewText(
                    R.id.widget_detail,
                    context.getString(
                            store.encrypted
                                    ? R.string.widget_encrypted
                                    : book == null ? R.string.widget_missing : R.string.widget_empty));
        } else {
            // Android 16 can host the same widget on the lock screen, where
            // amounts stay hidden.
            boolean onLockScreen =
                    options.getInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY)
                            == AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD;
            boolean amounts = choice.showAmounts && !onLockScreen;
            String headline = face.optString(amounts ? "headline" : "hiddenHeadline");
            views.setTextViewText(R.id.widget_title, face.optString("title"));
            views.setTextViewText(R.id.widget_headline, headline);
            views.setViewVisibility(R.id.widget_headline, headline.isEmpty() ? View.GONE : View.VISIBLE);
            views.setTextViewText(R.id.widget_detail, face.optString(amounts ? "detail" : "hiddenDetail"));
            chart(context, views, face, options);
            if (!book.optString("day").equals(LocalDate.now().toString())) {
                views.setTextViewText(R.id.widget_stale, book.optString("staleNote"));
                views.setViewVisibility(R.id.widget_stale, View.VISIBLE);
            }
            link = face.optString("link");
        }
        views.setOnClickPendingIntent(R.id.widget_root, open(context, id, link));
        manager.updateAppWidget(id, views);
    }

    private static JSONObject face(JSONObject book, String widgetId, String scopeId) {
        List<JSONObject> faces = SnapshotStore.faces(book, widgetId);
        for (JSONObject face : faces) {
            if (face.optString("scopeId").equals(scopeId)) return face;
        }
        return faces.isEmpty() ? null : faces.get(0);
    }

    private static PendingIntent open(Context context, int id, String link) {
        Intent intent =
                link.isEmpty()
                        ? context.getPackageManager().getLaunchIntentForPackage(context.getPackageName())
                        : new Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(context.getPackageName());
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(
                context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ------------------------------------------------------------- charts

    private static void chart(Context context, RemoteViews views, JSONObject face, Bundle options) {
        String kind = face.optString("chart");
        JSONArray values = face.optJSONArray("values");
        if (values == null || values.length() == 0 || kind.equals("none")) return;
        float density = context.getResources().getDisplayMetrics().density;
        int widthDp = Math.max(80, options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 110) - 28);
        // Text takes about 100dp; the rest is the chart's.
        int heightDp = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110) - 110;
        if (kind.equals("progress")) {
            heightDp = 8;
        } else if (heightDp < 16) {
            if (!face.optString("headline").isEmpty()) return;
            heightDp = 48;
        }
        Bitmap bitmap =
                Bitmap.createBitmap(
                        Math.round(widthDp * density),
                        Math.round(Math.min(heightDp, 220) * density),
                        Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        int target = R.id.widget_chart;
        if (kind.equals("progress")) {
            progress(canvas, values.optInt(0));
            target = face.optBoolean("alert") ? R.id.widget_progress_alert : R.id.widget_progress;
        } else if (kind.equals("heatmap")) {
            heatmap(canvas, values, density);
        } else {
            bars(canvas, values, density);
        }
        views.setImageViewBitmap(target, bitmap);
        views.setViewVisibility(target, View.VISIBLE);
    }

    private static Paint paint(float opacity) {
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setColor(Color.argb(Math.round(opacity * 255), 255, 255, 255));
        return paint;
    }

    private static void progress(Canvas canvas, int percent) {
        float width = canvas.getWidth();
        float height = canvas.getHeight();
        canvas.drawRoundRect(0, 0, width, height, height / 2, height / 2, paint(0.15f));
        float filled = width * Math.min(100, Math.max(0, percent)) / 100;
        if (filled > 0) {
            canvas.drawRoundRect(0, 0, Math.max(filled, height), height, height / 2, height / 2, paint(1));
        }
    }

    private static void bars(Canvas canvas, JSONArray values, float density) {
        int count = values.length();
        float gap = (count > 15 ? 2 : 4) * density;
        float width = (canvas.getWidth() - gap * (count - 1)) / count;
        float height = canvas.getHeight();
        float radius = Math.min(2 * density, width / 2);
        Paint paint = paint(0.9f);
        for (int i = 0; i < count; i++) {
            float left = i * (width + gap);
            float bar = Math.max(2 * density, height * values.optInt(i) / 100);
            canvas.drawRoundRect(left, height - bar, left + width, height, radius, radius, paint);
        }
    }

    /** Weeks run left to right, seven days to a column, ending today. */
    private static void heatmap(Canvas canvas, JSONArray values, float density) {
        int count = values.length();
        int weeks = (count + 6) / 7;
        float gap = 2 * density;
        float cell =
                Math.min(
                        (canvas.getWidth() - gap * (weeks - 1)) / weeks,
                        (canvas.getHeight() - gap * 6) / 7);
        for (int i = 0; i < count; i++) {
            int value = values.optInt(i);
            float left = (i / 7) * (cell + gap);
            float top = (i % 7) * (cell + gap);
            canvas.drawRoundRect(
                    left, top, left + cell, top + cell, cell / 4, cell / 4,
                    paint(value > 0 ? 0.25f + value * 0.0075f : 0.08f));
        }
    }
}
