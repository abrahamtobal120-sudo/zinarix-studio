package com.zinarix.studio.tablet;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * What "Zinarix on this tablet" keeps on the device (the twin of Keys / LocalStore / Project
 * in LocalViewController.swift): the API keys, the chats and settings of the page, and the
 * project folder the AI works on.
 */
final class LocalData {
    private LocalData() {}

    /** "Erase everything" in Options: the keys, the chats and the settings (the files stay). */
    static void wipe(Context c) {
        Keys.deleteAll(c);
        Store.wipe(c);
    }

    /**
     * The API keys, encrypted with a key of the Android Keystore that never leaves the device
     * (not in backups: allowBackup is off). Each one is saved with the host it belongs to.
     */
    static final class Keys {
        private static final String PREFS = "zx-keys";
        private static final String ALIAS = "zinarix-keys";
        private static final Pattern ID = Pattern.compile("^[a-z0-9_-]{1,40}$");

        private static SharedPreferences prefs(Context c) {
            return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        }

        private static SecretKey secret() throws Exception {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            KeyStore.Entry e = ks.getEntry(ALIAS, null);
            if (e instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) e).getSecretKey();
            KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build());
            return g.generateKey();
        }

        static void set(Context c, String id, String key, String host) throws LocalActivity.Fail {
            if (!ID.matcher(id).matches()) throw new LocalActivity.Fail("The key could not be saved.");
            try {
                JSONObject o = new JSONObject();
                o.put("k", key);
                o.put("h", host);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, secret());
                byte[] iv = cipher.getIV();
                byte[] data = cipher.doFinal(o.toString().getBytes(StandardCharsets.UTF_8));
                byte[] all = new byte[iv.length + data.length];
                System.arraycopy(iv, 0, all, 0, iv.length);
                System.arraycopy(data, 0, all, iv.length, data.length);
                prefs(c).edit().putString(id, Base64.encodeToString(all, Base64.NO_WRAP)).apply();
            } catch (Exception e) {
                throw new LocalActivity.Fail("The key could not be saved.");
            }
        }

        /** {key, host}, or null. */
        static String[] get(Context c, String id) {
            if (!ID.matcher(id).matches()) return null;
            String raw = prefs(c).getString(id, null);
            if (raw == null) return null;
            try {
                byte[] all = Base64.decode(raw, Base64.NO_WRAP);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, secret(), new GCMParameterSpec(128, all, 0, 12));
                byte[] plain = cipher.doFinal(all, 12, all.length - 12);
                JSONObject o = new JSONObject(new String(plain, StandardCharsets.UTF_8));
                return new String[] {o.getString("k"), o.getString("h")};
            } catch (Exception e) {
                return null;
            }
        }

        /** Provider id → the host of its key. The keys themselves never go to the page. */
        static Map<String, String> list(Context c) {
            Map<String, String> out = new HashMap<>();
            for (String id : prefs(c).getAll().keySet()) {
                String[] saved = get(c, id);
                if (saved != null) out.put(id, saved[1]);
            }
            return out;
        }

        static void delete(Context c, String id) {
            if (ID.matcher(id).matches()) prefs(c).edit().remove(id).apply();
        }

        static void deleteAll(Context c) {
            prefs(c).edit().clear().apply();
        }
    }

    /** The chats and the settings of the page: one small file per name. */
    static final class Store {
        private static final Pattern NAME = Pattern.compile("^[A-Za-z0-9_-]{1,80}$");

        private static File dir(Context c) {
            return new File(c.getFilesDir(), "zinarix");
        }

        private static File file(Context c, String name) throws LocalActivity.Fail {
            if (!NAME.matcher(name).matches()) throw new LocalActivity.Fail("Bad name.");
            return new File(dir(c), name + ".json");
        }

        static String get(Context c, String name) throws Exception {
            File f = file(c, name);
            if (!f.isFile()) return null;
            return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
        }

        static void set(Context c, String name, String value) throws Exception {
            File f = file(c, name);
            if (!dir(c).isDirectory() && !dir(c).mkdirs()) throw new IOException("No room for the chats.");
            writeAtomic(f, value);
        }

        static void delete(Context c, String name) throws Exception {
            File f = file(c, name);
            if (f.exists() && !f.delete()) throw new IOException("It could not be deleted.");
        }

        static void wipe(Context c) {
            File[] all = dir(c).listFiles();
            if (all != null) for (File f : all) //noinspection ResultOfMethodCallIgnored
                f.delete();
        }
    }

    static final class Entry {
        final String name;
        final boolean dir;
        final long size;

        Entry(String name, boolean dir, long size) {
            this.name = name;
            this.dir = dir;
            this.size = size;
        }
    }

    /**
     * The project folder: Android/data/com.zinarix.studio.tablet/files/Proyecto (it shows when
     * the tablet is plugged into a computer). Paths are relative to it and cannot leave it.
     */
    static final class Project {
        static File root(Context c) {
            File base = c.getExternalFilesDir(null);
            if (base == null) base = c.getFilesDir();
            return new File(base, "Proyecto");
        }

        private static File resolve(Context c, String path, boolean allowRoot) throws LocalActivity.Fail {
            File f = root(c);
            int depth = 0;
            for (String part : path.replace('\\', '/').split("/")) {
                if (part.isEmpty() || part.equals(".")) continue;
                if (part.equals("..") || part.indexOf('\0') >= 0) throw new LocalActivity.Fail("That path is not inside the project folder.");
                f = new File(f, part);
                depth++;
            }
            if (depth == 0 && !allowRoot) throw new LocalActivity.Fail("A file name is missing.");
            return f;
        }

        static List<Entry> list(Context c, String path) throws LocalActivity.Fail {
            File dir = resolve(c, path, true);
            List<Entry> out = new ArrayList<>();
            if (!dir.isDirectory()) {
                if (dir.equals(root(c))) return out;
                throw new LocalActivity.Fail("That folder does not exist.");
            }
            File[] all = dir.listFiles();
            if (all != null) for (File f : all) out.add(new Entry(f.getName(), f.isDirectory(), f.isFile() ? f.length() : 0));
            return out;
        }

        static String read(Context c, String path) throws Exception {
            File f = resolve(c, path, false);
            if (!f.isFile()) throw new LocalActivity.Fail("That file does not exist.");
            if (f.length() > 2_000_000) throw new LocalActivity.Fail("The file is too big (more than 2 MB).");
            byte[] data = Files.readAllBytes(f.toPath());
            try {
                return StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(data)).toString();
            } catch (java.nio.charset.CharacterCodingException e) {
                throw new LocalActivity.Fail("It is not a text file.");
            }
        }

        static void write(Context c, String path, String text) throws Exception {
            File f = resolve(c, path, false);
            File parent = f.getParentFile();
            if (parent != null && !parent.isDirectory() && !parent.mkdirs()) throw new IOException("The folder could not be made.");
            writeAtomic(f, text);
        }

        static void mkdir(Context c, String path) throws Exception {
            File f = resolve(c, path, false);
            if (!f.isDirectory() && !f.mkdirs()) throw new IOException("The folder could not be made.");
        }

        static void remove(Context c, String path) throws Exception {
            File f = resolve(c, path, false);
            if (!f.exists()) return;
            removeTree(f);
        }

        private static void removeTree(File f) throws IOException {
            File[] kids = f.isDirectory() ? f.listFiles() : null;
            if (kids != null) for (File k : kids) removeTree(k);
            if (!f.delete()) throw new IOException("It could not be deleted.");
        }
    }

    private static void writeAtomic(File f, String text) throws IOException {
        File tmp = new File(f.getParentFile(), "." + f.getName() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
        if (!tmp.renameTo(f)) {
            Files.copy(tmp.toPath(), f.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }
}
