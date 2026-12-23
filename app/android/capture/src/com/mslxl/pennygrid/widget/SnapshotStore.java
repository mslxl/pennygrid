package com.mslxl.pennygrid.widget;

import android.content.Context;
import android.util.Base64;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The widget snapshots in the app's storage, opened. Only the `w1` envelopes
 * (app/ext/wealth-native/src/widget.rs) are read, never the ledger beside them.
 */
final class SnapshotStore {
    private static final String KEY = "wealth.widget.key";
    private static final String PREFIX = "wealth.widget.snapshot.";
    private static final byte[] AAD = "wealth-widget-v1".getBytes(StandardCharsets.UTF_8);

    /** Local encryption wraps the envelopes in a key only the PIN opens. */
    final boolean encrypted;
    /** The latest book first. */
    final List<JSONObject> books;

    private SnapshotStore(boolean encrypted, List<JSONObject> books) {
        this.encrypted = encrypted;
        this.books = books;
    }

    /** Where nsh keeps `Storage` on Android. */
    static File file(Context context) {
        return new File(context.getFilesDir(), "nsh/" + context.getPackageName() + "/storage.json");
    }

    /** The snapshots now, or null while the file cannot be read as a whole: a
     * widget then keeps what it shows. */
    static SnapshotStore read(Context context) {
        File file = file(context);
        if (!file.exists()) return new SnapshotStore(false, new ArrayList<>());
        JSONObject storage;
        try {
            storage = new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
        } catch (IOException | JSONException e) {
            return null;
        }
        String key = storage.optString(KEY);
        boolean encrypted = key.startsWith("l1.");
        List<JSONObject> books = new ArrayList<>();
        for (Iterator<String> names = storage.keys(); names.hasNext(); ) {
            String name = names.next();
            if (!name.startsWith(PREFIX)) continue;
            String sealed = storage.optString(name);
            encrypted |= sealed.startsWith("l1.");
            JSONObject book = encrypted ? null : open(key, sealed);
            if (book != null) books.add(book);
        }
        books.sort((a, b) -> b.optString("generatedAt").compareTo(a.optString("generatedAt")));
        return new SnapshotStore(encrypted, books);
    }

    private static JSONObject open(String key, String sealed) {
        String[] parts = sealed.split("\\.");
        if (parts.length != 3 || !parts[0].equals("w1")) return null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(
                    Cipher.DECRYPT_MODE,
                    new SecretKeySpec(Base64.decode(key, Base64.DEFAULT), "AES"),
                    new GCMParameterSpec(128, Base64.decode(parts[1], Base64.DEFAULT)));
            cipher.updateAAD(AAD);
            byte[] plain = cipher.doFinal(Base64.decode(parts[2], Base64.DEFAULT));
            JSONObject book = new JSONObject(new String(plain, StandardCharsets.UTF_8));
            return book.optInt("version") == 1 && book.has("faces") ? book : null;
        } catch (GeneralSecurityException | IllegalArgumentException | JSONException e) {
            return null;
        }
    }

    /** The chosen book, or the latest one. */
    JSONObject book(String bookId) {
        for (JSONObject book : books) {
            if (book.optString("bookId").equals(bookId)) return book;
        }
        return books.isEmpty() ? null : books.get(0);
    }

    /** The faces one widget can show from a book, one per scope. */
    static List<JSONObject> faces(JSONObject book, String widgetId) {
        List<JSONObject> faces = new ArrayList<>();
        JSONArray all = book.optJSONArray("faces");
        for (int i = 0; all != null && i < all.length(); i++) {
            JSONObject face = all.optJSONObject(i);
            if (face != null && face.optString("widgetId").equals(widgetId)) faces.add(face);
        }
        return faces;
    }
}
