package com.mslxl.pennygrid.capture;

import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/**
 * The Quick Settings tile. It never grabs the screen: it opens the app's
 * screenshot entry, where the user still reviews the capture before anything
 * enters the ledger. Android has no standard lock-screen widget, so this tile
 * is the phone's quick capture entry.
 */
public class CaptureTileService extends TileService {
    /** A tile is unavailable until its service reports a state. This one is a
     * momentary entry point, so it stays inactive and is never "on". */
    @Override
    public void onStartListening() {
        Tile tile = getQsTile();
        if (tile != null) {
            tile.setState(Tile.STATE_INACTIVE);
            tile.updateTile();
        }
    }

    @Override
    public void onClick() {
        Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse("pennygrid://screenshot"));
        view.setPackage(getPackageName());
        view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        // Android 14 no longer accepts a raw Intent here.
        if (Build.VERSION.SDK_INT >= 34) {
            PendingIntent pending = PendingIntent.getActivity(
                    this, 0, view,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            startActivityAndCollapse(pending);
        } else {
            startActivityAndCollapse(view);
        }
    }
}
