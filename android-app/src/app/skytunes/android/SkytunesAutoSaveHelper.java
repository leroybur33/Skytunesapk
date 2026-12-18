package app.skytunes.android;

import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.DocumentsContract;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;

public final class SkytunesAutoSaveHelper {
    private static final String PREFS_NAME = "skytunes_store";
    private static final String KEY_TREE_URI = "auto_save_tree_uri";
    private static final String KEY_TREE_LABEL = "auto_save_folder_label";
    private static final String DEFAULT_LABEL = "Downloads/Skytunes";

    private SkytunesAutoSaveHelper() {
    }

    public static void saveTreeFolder(Context context, Uri treeUri) {
        if (context == null || treeUri == null) return;
        String uriStr = treeUri.toString();
        String label = deriveReadableLabel(treeUri);
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
                .putString(KEY_TREE_URI, uriStr)
                .putString(KEY_TREE_LABEL, label)
                .apply();
    }

    public static void clearTreeFolder(Context context) {
        if (context == null) return;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
                .remove(KEY_TREE_URI)
                .remove(KEY_TREE_LABEL)
                .apply();
    }

    public static boolean hasCustomFolder(Context context) {
        if (context == null || Build.VERSION.SDK_INT < 21) return false;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_TREE_URI, "");
        return raw != null && !raw.trim().isEmpty();
    }

    public static String getActiveFolderLabel(Context context) {
        if (context == null) return DEFAULT_LABEL;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String rawUri = prefs.getString(KEY_TREE_URI, "");
        if (rawUri == null || rawUri.trim().isEmpty()) {
            return DEFAULT_LABEL;
        }
        String label = prefs.getString(KEY_TREE_LABEL, "");
        return (label != null && !label.trim().isEmpty()) ? label.trim() : "Custom Folder";
    }

    public static String getFolderInfoJson(Context context) {
        try {
            JSONObject obj = new JSONObject();
            if (context == null) {
                obj.put("isCustom", false);
                obj.put("label", DEFAULT_LABEL);
                obj.put("treeUri", "");
                return obj.toString();
            }
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String treeUri = prefs.getString(KEY_TREE_URI, "");
            boolean isCustom = treeUri != null && !treeUri.trim().isEmpty();
            String label = isCustom ? getActiveFolderLabel(context) : DEFAULT_LABEL;
            obj.put("isCustom", isCustom);
            obj.put("label", label);
            obj.put("treeUri", isCustom ? treeUri : "");
            return obj.toString();
        } catch (Throwable ignored) {
            return "{\"isCustom\":false,\"label\":\"Downloads/Skytunes\",\"treeUri\":\"\"}";
        }
    }

    public static Uri createDocumentUriInCustomFolder(
            Context context, String fileName, String mimeType) {
        if (context == null || Build.VERSION.SDK_INT < 21) return null;
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String rawUri = prefs.getString(KEY_TREE_URI, "");
        if (rawUri == null || rawUri.trim().isEmpty()) return null;

        try {
            Uri treeUri = Uri.parse(rawUri);
            String treeDocId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri parentDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, treeDocId);
            ContentResolver resolver = context.getContentResolver();
            String safeName = sanitizeName(fileName);
            String effMime = (mimeType != null && !mimeType.trim().isEmpty()) ? mimeType.trim() : "audio/mpeg";
            return DocumentsContract.createDocument(resolver, parentDocUri, effMime, safeName);
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static long writeStreamToDocumentUri(
            Context context, Uri docUri, InputStream in) {
        if (context == null || docUri == null || in == null) return -1L;
        OutputStream os = null;
        try {
            os = context.getContentResolver().openOutputStream(docUri);
            if (os == null) return -1L;
            byte[] buf = new byte[16384];
            long total = 0L;
            int n;
            while ((n = in.read(buf)) != -1) {
                os.write(buf, 0, n);
                total += n;
            }
            os.flush();
            return total;
        } catch (Throwable ignored) {
            return -1L;
        } finally {
            if (os != null) {
                try {
                    os.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    public static boolean writeFileToCustomFolder(
            Context context, File srcFile, String fileName, String mimeType) {
        if (srcFile == null || !srcFile.exists() || !srcFile.isFile()) return false;
        Uri docUri = createDocumentUriInCustomFolder(context, fileName, mimeType);
        if (docUri == null) return false;
        FileInputStream fis = null;
        try {
            fis = new FileInputStream(srcFile);
            long written = writeStreamToDocumentUri(context, docUri, fis);
            return written > 0L;
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (fis != null) {
                try {
                    fis.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    public static String findExistingAudioFileInCustomFolder(Context context, String baseTitle) {
        if (context == null || Build.VERSION.SDK_INT < 21 || baseTitle == null || baseTitle.trim().isEmpty()) {
            return null;
        }
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String rawUri = prefs.getString(KEY_TREE_URI, "");
        if (rawUri == null || rawUri.trim().isEmpty()) return null;

        String normTarget = sanitizeTitleBase(baseTitle).toLowerCase(java.util.Locale.US);
        if (normTarget.isEmpty()) return null;

        android.database.Cursor cursor = null;
        try {
            Uri treeUri = Uri.parse(rawUri);
            String treeDocId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, treeDocId);
            ContentResolver resolver = context.getContentResolver();
            cursor = resolver.query(
                    childrenUri,
                    new String[]{"_display_name", "_size"},
                    null,
                    null,
                    null);
            if (cursor == null) return null;
            int nameIdx = cursor.getColumnIndex("_display_name");
            int sizeIdx = cursor.getColumnIndex("_size");
            while (cursor.moveToNext()) {
                String name = nameIdx >= 0 ? cursor.getString(nameIdx) : null;
                long size = sizeIdx >= 0 ? cursor.getLong(sizeIdx) : 0L;
                if (name == null || size < 4096L) continue;
                int dot = name.lastIndexOf('.');
                if (dot <= 0) continue;
                String stem = name.substring(0, dot).trim().toLowerCase(java.util.Locale.US);
                String ext = name.substring(dot + 1).trim().toLowerCase(java.util.Locale.US);
                boolean audioExt = "mp3".equals(ext) || "m4a".equals(ext) || "wav".equals(ext)
                        || "opus".equals(ext) || "flac".equals(ext) || "ogg".equals(ext);
                if (audioExt && stem.equals(normTarget)) {
                    return name;
                }
            }
        } catch (Throwable ignored) {
        } finally {
            if (cursor != null) {
                try {
                    cursor.close();
                } catch (Throwable ignored) {
                }
            }
        }
        return null;
    }

    private static String sanitizeTitleBase(String title) {
        if (title == null) return "";
        String clean = title
                .replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", "")
                .replaceAll("^\\.+", "")
                .replaceAll("\\s+", " ")
                .trim();
        if (clean.length() > 110) clean = clean.substring(0, 110).trim();
        return clean;
    }

    private static String sanitizeName(String fileName) {
        if (fileName == null || fileName.trim().isEmpty()) return "skytunes-track.mp3";
        String cleaned = fileName.replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", "_").trim();
        return cleaned.isEmpty() ? "skytunes-track.mp3" : cleaned;
    }

    private static String deriveReadableLabel(Uri treeUri) {
        try {
            if (Build.VERSION.SDK_INT >= 21) {
                String docId = DocumentsContract.getTreeDocumentId(treeUri);
                if (docId != null && !docId.trim().isEmpty()) {
                    int colonIdx = docId.indexOf(':');
                    if (colonIdx >= 0) {
                        String root = docId.substring(0, colonIdx).trim();
                        String rel = docId.substring(colonIdx + 1).trim();
                        if ("primary".equalsIgnoreCase(root)) {
                            return rel.isEmpty() ? "Internal Storage" : ("Internal Storage / " + rel);
                        }
                        if ("home".equalsIgnoreCase(root)) {
                            return rel.isEmpty() ? "Documents" : ("Documents / " + rel);
                        }
                        return rel.isEmpty() ? root : (root + " / " + rel);
                    }
                    return docId;
                }
            }
        } catch (Throwable ignored) {
        }
        String lastSeg = treeUri.getLastPathSegment();
        return (lastSeg != null && !lastSeg.trim().isEmpty()) ? lastSeg.trim() : "Custom Storage Folder";
    }
}
