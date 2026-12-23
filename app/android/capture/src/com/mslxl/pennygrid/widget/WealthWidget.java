package com.mslxl.pennygrid.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.os.Bundle;

/** The widgets in the launcher's picker: one receiver each, as Android needs a
 * component per entry. Everything they show is decided by the app. */
public abstract class WealthWidget extends AppWidgetProvider {
    static final Class<?>[] ALL = {
        NetWorth.class,
        Daily.class,
        Month.class,
        Budget.class,
        Heatmap.class,
        Recent.class,
        MonthBars.class,
        Card.class,
        Invest.class,
        Goal.class,
    };

    /** The app's id for this widget, `widget.networth` and so on. */
    abstract String widgetId();

    /** The catalog id of a placed widget's receiver class. */
    static String idOf(String className) {
        try {
            return ((WealthWidget) Class.forName(className).getDeclaredConstructor().newInstance()).widgetId();
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        SnapshotStore store = SnapshotStore.read(context);
        if (store == null) return;
        for (int id : ids) WidgetRenderer.draw(context, manager, id, widgetId(), store);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        onUpdate(context, manager, new int[] {id});
    }

    @Override
    public void onDeleted(Context context, int[] ids) {
        for (int id : ids) WidgetChoice.delete(context, id);
    }

    public static class NetWorth extends WealthWidget {
        @Override
        String widgetId() {
            return "widget.networth";
        }
    }

    public static class Daily extends WealthWidget {
        @Override
        String widgetId() {
            return "widget.daily";
        }
    }

    public static class Month extends WealthWidget {
        @Override
        String widgetId() {
            return "widget.month";
        }
    }

    public static class Budget extends WealthWidget {
        @Override
        String widgetId() {
            return "widget.budget";
        }
    }

    public static class Heatmap extends WealthWidget {
        @Override
        String widgetId() {
            return "widget.heatmap";
        }
    }

    public static class Recent extends WealthWidget {
        @Override
        String widgetId() {
            return "widget.recent";
        }
    }

    public static class MonthBars extends WealthWidget {
        @Override
        String widgetId() {
            return "widget.monthbars";
        }
    }

    public static class Card extends WealthWidget {
        @Override
        String widgetId() {
            return "widget.card";
        }
    }

    public static class Invest extends WealthWidget {
        @Override
        String widgetId() {
            return "widget.invest";
        }
    }

    public static class Goal extends WealthWidget {
        @Override
        String widgetId() {
            return "widget.goal";
        }
    }
}
