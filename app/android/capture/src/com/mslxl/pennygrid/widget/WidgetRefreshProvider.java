package com.mslxl.pennygrid.widget;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.FileObserver;
import android.os.Handler;
import android.os.HandlerThread;
import java.io.File;

/**
 * Redraws the widgets whenever the app saves. It serves no content: Android
 * creates providers as the process starts, which is the one hook a library has
 * without touching nsh's Application. While the app is not running nothing
 * saves, and the widgets' own update period covers the change of day.
 */
public final class WidgetRefreshProvider extends ContentProvider {
    private static final long SETTLE_MS = 400;

    // An observer stops once it is collected.
    private FileObserver observer;

    @Override
    @SuppressWarnings("deprecation") // The File constructor needs Android 10.
    public boolean onCreate() {
        Context context = getContext();
        File storage = SnapshotStore.file(context);
        // An observer needs the folder, which nsh only makes on the first save.
        storage.getParentFile().mkdirs();
        HandlerThread thread = new HandlerThread("wealth-widgets");
        thread.start();
        Handler handler = new Handler(thread.getLooper());
        Runnable redraw = () -> redrawAll(context);
        observer =
                new FileObserver(
                        storage.getParent(), FileObserver.CLOSE_WRITE | FileObserver.MOVED_TO) {
                    @Override
                    public void onEvent(int event, String path) {
                        if (!storage.getName().equals(path)) return;
                        handler.removeCallbacks(redraw);
                        handler.postDelayed(redraw, SETTLE_MS);
                    }
                };
        observer.startWatching();
        return true;
    }

    private static void redrawAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return;
        SnapshotStore store = null;
        for (Class<?> widget : WealthWidget.ALL) {
            for (int id : manager.getAppWidgetIds(new ComponentName(context, widget))) {
                if (store == null) store = SnapshotStore.read(context);
                if (store == null) return;
                WidgetRenderer.draw(context, manager, id, WealthWidget.idOf(widget.getName()), store);
            }
        }
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        return null;
    }

    @Override
    public String getType(Uri uri) {
        return null;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] args) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) {
        return 0;
    }
}
