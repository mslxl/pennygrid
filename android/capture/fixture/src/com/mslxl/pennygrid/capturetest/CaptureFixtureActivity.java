package com.mslxl.pennygrid.capturetest;

import android.app.Activity;
import android.os.Bundle;
import android.view.Gravity;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * Shows a payment-success page made of plain text nodes. The accessibility
 * service sees the same texts a real payment app would expose; nothing else in
 * the fixture is special.
 */
public class CaptureFixtureActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);

        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER_HORIZONTAL);
        page.setPadding(48, 96, 48, 48);

        add(page, "支付成功", 32);
        add(page, "¥ 12.34", 48);
        add(page, "收款方", 18);
        add(page, "好味道餐厅", 26);
        add(page, "付款方式 零钱", 18);
        add(page, "交易单号 2026121300000001", 16);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(page);
        setContentView(scroll);
    }

    private void add(LinearLayout parent, String text, int size) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setGravity(Gravity.CENTER_HORIZONTAL);
        parent.addView(view);
    }
}
