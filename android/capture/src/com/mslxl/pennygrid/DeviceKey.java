package com.mslxl.pennygrid;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.security.GeneralSecurityException;
import java.security.Key;
import java.security.KeyStore;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Seals the keys to other services with an AES-256-GCM key that never leaves the Android
 * Keystore. wealth-native calls it by name (ext/wealth-native/src/device_key.rs).
 */
public final class DeviceKey {
    private static final String STORE = "AndroidKeyStore";
    private static final String ALIAS = "pennygrid-device-key";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int NONCE = 12;

    private DeviceKey() {}

    /** The nonce the Keystore chose, then the ciphertext. */
    public static synchronized byte[] seal(byte[] plaintext) throws Exception {
        Key key = key();
        if (key == null) key = create();
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key);
        byte[] ciphertext = cipher.doFinal(plaintext);
        byte[] sealed = Arrays.copyOf(cipher.getIV(), NONCE + ciphertext.length);
        System.arraycopy(ciphertext, 0, sealed, NONCE, ciphertext.length);
        return sealed;
    }

    public static synchronized byte[] open(byte[] sealed) throws Exception {
        Key key = key();
        if (key == null || sealed.length < NONCE) throw new GeneralSecurityException("no device key");
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, sealed, 0, NONCE));
        return cipher.doFinal(sealed, NONCE, sealed.length - NONCE);
    }

    private static Key key() throws Exception {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        return store.getKey(ALIAS, null);
    }

    private static Key create() throws Exception {
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(
                new KeyGenParameterSpec.Builder(
                                ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .build());
        return generator.generateKey();
    }
}
