package com.mslxl.pennygrid.widget;

import android.content.Context;
import android.content.SharedPreferences;

/** What the user picked for one placed widget. Without a pick a widget shows
 * the latest book, its first budget/card/…, and amounts. */
final class WidgetChoice {
    final String bookId;
    final String scopeId;
    final boolean showAmounts;

    WidgetChoice(String bookId, String scopeId, boolean showAmounts) {
        this.bookId = bookId;
        this.scopeId = scopeId;
        this.showAmounts = showAmounts;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("wealth_widgets", Context.MODE_PRIVATE);
    }

    static WidgetChoice load(Context context, int id) {
        SharedPreferences prefs = prefs(context);
        return new WidgetChoice(
                prefs.getString(id + ".book", ""),
                prefs.getString(id + ".scope", ""),
                prefs.getBoolean(id + ".amounts", true));
    }

    void save(Context context, int id) {
        prefs(context).edit()
                .putString(id + ".book", bookId)
                .putString(id + ".scope", scopeId)
                .putBoolean(id + ".amounts", showAmounts)
                .apply();
    }

    static void delete(Context context, int id) {
        prefs(context).edit()
                .remove(id + ".book").remove(id + ".scope").remove(id + ".amounts")
                .apply();
    }
}
