package com.mslxl.pennygrid.widget;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.os.Bundle;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;
import com.mslxl.pennygrid.capture.R;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/** Long-press settings of a placed widget: which book and budget, card, … it
 * follows, and whether it shows amounts. */
public final class WidgetConfigActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        int id = getIntent().getIntExtra(
                AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        Intent result = new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        setResult(RESULT_CANCELED, result);
        AppWidgetManager manager = AppWidgetManager.getInstance(this);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID || manager.getAppWidgetInfo(id) == null) {
            finish();
            return;
        }
        String widgetId = WealthWidget.idOf(manager.getAppWidgetInfo(id).provider.getClassName());
        WidgetChoice current = WidgetChoice.load(this, id);
        SnapshotStore store = SnapshotStore.read(this);

        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(pad, pad / 2, pad, pad);

        // One row per book and scope. Without a snapshot there is nothing to
        // choose from yet, and only the amounts switch stays.
        RadioGroup group = new RadioGroup(this);
        List<String[]> choices = new ArrayList<>();
        boolean amountsHidden = false;
        if (store != null) {
            for (JSONObject book : store.books) {
                amountsHidden |= book.optBoolean("amountsHidden");
                for (JSONObject face : SnapshotStore.faces(book, widgetId)) {
                    String scope = face.optString("scopeName");
                    String name = book.optString("bookName");
                    RadioButton row = new RadioButton(this);
                    row.setId(choices.size() + 1);
                    row.setText(scope.isEmpty() ? name : store.books.size() > 1 ? name + " · " + scope : scope);
                    group.addView(row);
                    String[] choice = {book.optString("bookId"), face.optString("scopeId")};
                    if (choices.isEmpty()
                            || (choice[0].equals(current.bookId) && choice[1].equals(current.scopeId))) {
                        group.check(row.getId());
                    }
                    choices.add(choice);
                }
            }
        }
        page.addView(group);

        CheckBox amounts = new CheckBox(this);
        amounts.setText(R.string.widget_config_amounts);
        amounts.setChecked(current.showAmounts);
        page.addView(amounts);
        if (amountsHidden || (store != null && store.encrypted)) {
            TextView note = new TextView(this);
            note.setText(R.string.widget_config_locked);
            page.addView(note);
        }

        Button done = new Button(this);
        done.setText(R.string.widget_config_done);
        done.setOnClickListener(view -> {
            int picked = group.getCheckedRadioButtonId() - 1;
            String[] choice = picked >= 0 ? choices.get(picked) : new String[] {current.bookId, current.scopeId};
            new WidgetChoice(choice[0], choice[1], amounts.isChecked()).save(this, id);
            if (store != null) WidgetRenderer.draw(this, manager, id, widgetId, store);
            setResult(RESULT_OK, result);
            finish();
        });
        page.addView(done);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(page);
        setContentView(scroll);
    }
}
