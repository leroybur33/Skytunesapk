package app.skytunes.android;

import android.app.Activity;
import android.app.Dialog;
import android.app.DownloadManager;
import android.app.SearchManager;
import android.app.UiModeManager;
import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.os.PowerManager;
import android.provider.Settings;
import android.speech.RecognizerIntent;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Locale;

public class MainActivity extends Activity {
    private static final String PREFS_NAME = "skytunes_store";
    private static final String PENDING_QUEUE_FILE = "pending_native_queue.json";
    private static final int FILE_CHOOSER_REQ_CODE = 2042;
    private static final int VOICE_REQ_CODE = 2043;
    private static final int LOCAL_FOLDER_REQ_CODE = 2044;
    private static final int AUTO_SAVE_FOLDER_REQ_CODE = 2045;
    private static final int VISUALIZER_PERM_REQ_CODE = 2046;
    private static final String PREF_VISUALIZER_PERM_ASKED = "visualizer_perm_asked";
    private static final int SKYTUNES_DARK_BG = 0xFF090B10;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private FrameLayout rootContainer;
    private View nativeSplashOverlay;
    private volatile boolean splashDismissed = false;
    private WebView webView;
    private ValueCallback<Uri[]> pendingFileCallback;
    private boolean receiversRegistered = false;
    private boolean outputReceiverRegistered = false;
    private boolean webPageReady = false;
    private String pendingVoiceQuery = null;
    private boolean visualizerUiOpen = false;
    private boolean pendingSettingsReturn = false;

    private final Runnable splashSafetyDismissRunnable = new Runnable() {
        @Override
        public void run() {
            dismissNativeSplashOverlay();
        }
    };

    private final BroadcastReceiver outputRouteReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            final String outputJson = buildAudioOutputStatusJson();
            final String jsSafe = outputJson.replace("\\", "\\\\").replace("'", "\\'");
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (webView != null) {
                        webView.evaluateJavascript(
                                "window.__skytunesOutputChanged && window.__skytunesOutputChanged('" + jsSafe + "');",
                                null);
                    }
                }
            });
        }
    };

    private final BroadcastReceiver audioSyncReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null || webView == null) return;
            String action = intent.getAction();
            if (PlaybackService.BROADCAST_NATIVE_SNAPSHOT.equals(action)) {
                final String snapshotJson = intent.getStringExtra(PlaybackService.EXTRA_SNAPSHOT_JSON);
                if (snapshotJson != null && !snapshotJson.isEmpty()) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (webView != null) {
                                String js = "window.__skytunesNativeSync && window.__skytunesNativeSync(" + snapshotJson + ");";
                                webView.evaluateJavascript(js, null);
                            }
                        }
                    });
                }
            } else if (PlaybackService.BROADCAST_MEDIA_ACTION.equals(action)) {
                final String mediaAction = intent.getStringExtra(PlaybackService.EXTRA_ACTION_NAME);
                final long valueMs = intent.getLongExtra(PlaybackService.EXTRA_ACTION_VALUE_MS, 0L);
                if (mediaAction != null && !mediaAction.isEmpty()) {
                    final String safeAction = mediaAction.replaceAll("[^a-zA-Z0-9_-]", "");
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (webView != null) {
                                String js = "window.__skytunesMediaAction && window.__skytunesMediaAction('"
                                        + safeAction + "', " + valueMs + ");";
                                webView.evaluateJavascript(js, null);
                            }
                        }
                    });
                }
            } else if (PlaybackService.BROADCAST_FFT_DATA.equals(action)) {
                final String binsJson = intent.getStringExtra(PlaybackService.EXTRA_FFT_BINS_JSON);
                if (binsJson != null && !binsJson.isEmpty()) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (webView != null) {
                                String js = "window.__skytunesNativeFft && window.__skytunesNativeFft(" + binsJson + ");";
                                webView.evaluateJavascript(js, null);
                            }
                        }
                    });
                }
            }
        }
    };

    public class SkytunesAndroidBridge {
        @JavascriptInterface
        public boolean hasNativePlayer() {
            return true;
        }

        @JavascriptInterface
        public void playNativeQueue(
                final String queueJson,
                final int startIndex,
                final int crossfadeSec,
                final boolean shuffle,
                final String shuffleMode,
                final String repeatMode,
                final boolean eqEnabled,
                final String eqGainsJson) {
            writePendingQueueFile(queueJson);
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_PLAY_QUEUE_FILE);
            svc.putExtra(PlaybackService.EXTRA_QUEUE_FILE, PENDING_QUEUE_FILE);
            svc.putExtra("startIndex", startIndex);
            svc.putExtra(PlaybackService.EXTRA_CROSSFADE_SEC, crossfadeSec);
            svc.putExtra(PlaybackService.EXTRA_SHUFFLE, shuffle);
            svc.putExtra(PlaybackService.EXTRA_SHUFFLE_MODE, shuffleMode != null ? shuffleMode : (shuffle ? "shuffle" : "off"));
            svc.putExtra(PlaybackService.EXTRA_REPEAT, repeatMode);
            svc.putExtra(PlaybackService.EXTRA_EQ_ENABLED, eqEnabled);
            svc.putExtra(PlaybackService.EXTRA_EQ_GAINS_JSON, eqGainsJson);
            SkytunesApp.startForegroundCompat(MainActivity.this, svc);
        }

        @JavascriptInterface
        public void nativeControl(final String action, final long valueMs) {
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_NATIVE_CONTROL);
            svc.putExtra(PlaybackService.EXTRA_CONTROL_ACTION, action);
            svc.putExtra(PlaybackService.EXTRA_CONTROL_VALUE_MS, valueMs);
            boolean shouldForeground = "play".equals(action) || "next".equals(action) || "prev".equals(action);
            startAudioServiceSafely(svc, shouldForeground);
        }

        @JavascriptInterface
        public void updateNativeSettings(
                final int crossfadeSec,
                final boolean shuffle,
                final String shuffleMode,
                final String repeatMode,
                final boolean eqEnabled,
                final String eqGainsJson) {
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_UPDATE_SETTINGS);
            svc.putExtra(PlaybackService.EXTRA_CROSSFADE_SEC, crossfadeSec);
            svc.putExtra(PlaybackService.EXTRA_SHUFFLE, shuffle);
            if (shuffleMode != null && !shuffleMode.isEmpty()) {
                svc.putExtra(PlaybackService.EXTRA_SHUFFLE_MODE, shuffleMode);
            }
            if (repeatMode != null && !repeatMode.isEmpty()) {
                svc.putExtra(PlaybackService.EXTRA_REPEAT, repeatMode);
            }
            svc.putExtra(PlaybackService.EXTRA_EQ_ENABLED, eqEnabled);
            svc.putExtra(PlaybackService.EXTRA_EQ_GAINS_JSON, eqGainsJson);
            startAudioServiceSafely(svc, false);
        }

        @JavascriptInterface
        public void syncPlaybackState(
                final String title,
                final String artist,
                final String album,
                final boolean isPlaying,
                final long positionMs,
                final long durationMs,
                final String artworkUrl) {
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_SYNC_WEB_STATE);
            svc.putExtra("title", title);
            svc.putExtra("artist", artist);
            svc.putExtra("album", album);
            svc.putExtra("isPlaying", isPlaying);
            svc.putExtra("positionMs", positionMs);
            svc.putExtra("durationMs", durationMs);
            svc.putExtra("artworkUrl", artworkUrl);
            startAudioServiceSafely(svc, isPlaying);
        }

        @JavascriptInterface
        public void setStorageItem(final String key, final String value) {
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit().putString(key, value).apply();
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public String getStorageItem(final String key) {
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                return prefs.getString(key, null);
            } catch (Throwable ignored) {
                return null;
            }
        }

        @JavascriptInterface
        public void removeStorageItem(final String key) {
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit().remove(key).apply();
            } catch (Throwable ignored) {
            }
        }

        @JavascriptInterface
        public boolean isBatteryOptimizationIgnored() {
            if (Build.VERSION.SDK_INT >= 23) {
                try {
                    PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                    return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
                } catch (Throwable ignored) {
                }
            }
            return true;
        }

        @JavascriptInterface
        public void requestIgnoreBatteryOptimization() {
            if (Build.VERSION.SDK_INT >= 23) {
                try {
                    Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(intent);
                } catch (Throwable t) {
                    try {
                        Intent intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                        startActivity(intent);
                    } catch (Throwable ignored) {
                    }
                }
            }
        }

        @JavascriptInterface
        public void requestSync() {
            sendSyncRequestToService();
        }

        @JavascriptInterface
        public boolean canNativeShare() {
            return true;
        }

        @JavascriptInterface
        public void shareAudioUrl(final String relativeOrFullUrl, final String fileName, final String mimeType) {
            shareLocalAudioToApps(relativeOrFullUrl, fileName, mimeType);
        }

        @JavascriptInterface
        public void saveAudioUrl(final String relativeOrFullUrl, final String fileName, final String mimeType) {
            saveLocalAudioToDownloads(relativeOrFullUrl, fileName, mimeType);
        }

        @SuppressWarnings("deprecation")
        @JavascriptInterface
        public String getInstalledAppVersion() {
            try {
                PackageInfo info =
                        getPackageManager().getPackageInfo(getPackageName(), 0);
                long code = (long) info.versionCode;
                if (Build.VERSION.SDK_INT >= 28) {
                    try {
                        Method m = PackageInfo.class.getMethod("getLongVersionCode");
                        Object val = m.invoke(info);
                        if (val instanceof Long) {
                            code = (Long) val;
                        }
                    } catch (Throwable ignored) {
                    }
                }
                return "{\"versionName\":\"" + String.valueOf(info.versionName).replace("\"", "")
                        + "\",\"versionCode\":" + code + "}";
            } catch (Throwable ignored) {
                return "{\"versionName\":\"1.6.11\",\"versionCode\":38}";
            }
        }

        @JavascriptInterface
        public boolean isFireTvDevice() {
            return isRunningOnFireTvDevice();
        }

        @JavascriptInterface
        public String getNativeStreamCacheStats() {
            return readNativeDiskCacheStatsJson();
        }

        @JavascriptInterface
        public void clearNativeStreamCache() {
            clearNativeDiskCacheFiles();
            postJsonToLocalServerAsync("/api/native-cache/clear", "{}");
        }

        @JavascriptInterface
        public void setNativeStreamCacheConfig(final boolean enabled, final int limitMb) {
            final int clampedMb = Math.max(50, Math.min(500, limitMb));
            writeNativeDiskCacheConfigFile(enabled, clampedMb);
            postJsonToLocalServerAsync(
                    "/api/native-cache/config",
                    "{\"enabled\":" + enabled + ",\"limitMb\":" + clampedMb + "}"
            );
        }

        @JavascriptInterface
        public void setNormalization(final boolean enabled) {
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_SET_NORMALIZATION);
            svc.putExtra(PlaybackService.EXTRA_NORMALIZATION_ENABLED, enabled);
            startAudioServiceSafely(svc, false);
        }

        @JavascriptInterface
        public void setDolbyConfig(final String configJson) {
            setAudioFxConfig(configJson);
        }

        @JavascriptInterface
        public void setAudioFxConfig(final String configJson) {
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_SET_AUDIO_FX_CONFIG);
            svc.putExtra(PlaybackService.EXTRA_AUDIO_FX_CONFIG_JSON, configJson != null ? configJson : "{}");
            startAudioServiceSafely(svc, false);
        }

        @JavascriptInterface
        public boolean hasVisualizerPermission() {
            return hasRecordAudioPermission();
        }

        @JavascriptInterface
        public String getVisualizerPermissionStatus() {
            return buildVisualizerPermissionJson();
        }

        @JavascriptInterface
        public void setVisualizerScreenOpen(final boolean open) {
            visualizerUiOpen = open;
            sendVisualizerActiveToService(open);
            dispatchVisualizerPermissionToWeb();
        }

        @JavascriptInterface
        public void openAppSettings() {
            pendingSettingsReturn = true;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        intent.setData(Uri.fromParts("package", getPackageName(), null));
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(intent);
                    } catch (Throwable err1) {
                        try {
                            Intent fallback = new Intent(Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS);
                            fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(fallback);
                        } catch (Throwable ignored) {
                            Toast.makeText(MainActivity.this, "Open Android Settings -> Apps -> Skytunes -> Permissions -> Microphone.", Toast.LENGTH_LONG).show();
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public void requestVisualizerPermission() {
            if (Build.VERSION.SDK_INT >= 23 && !hasRecordAudioPermission()) {
                try {
                    SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                    prefs.edit().putBoolean(PREF_VISUALIZER_PERM_ASKED, true).apply();
                } catch (Throwable ignored) {
                }
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            Method m = Activity.class.getMethod("requestPermissions", String[].class, int.class);
                            m.invoke(MainActivity.this, new String[]{"android.permission.RECORD_AUDIO"}, VISUALIZER_PERM_REQ_CODE);
                        } catch (Throwable ignored) {
                            dispatchVisualizerPermissionToWeb();
                        }
                    }
                });
            } else {
                sendVisualizerRefreshToService();
                dispatchVisualizerPermissionToWeb();
            }
        }

        @JavascriptInterface
        public String getAudioOutputStatus() {
            return buildAudioOutputStatusJson();
        }

        @JavascriptInterface
        public void setSleepTimer(final String mode, final long durationMs, final boolean fadeOut) {
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_SET_SLEEP_TIMER);
            svc.putExtra(PlaybackService.EXTRA_SLEEP_MODE, mode != null ? mode : "off");
            svc.putExtra(PlaybackService.EXTRA_SLEEP_DURATION_MS, Math.max(0L, durationMs));
            svc.putExtra(PlaybackService.EXTRA_SLEEP_FADE_OUT, fadeOut);
            startAudioServiceSafely(svc, false);
        }

        @JavascriptInterface
        public void updateNativeQueue(final String queueJson, final int queueIndex) {
            writePendingQueueFile(queueJson);
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_UPDATE_QUEUE_ONLY);
            svc.putExtra(PlaybackService.EXTRA_QUEUE_FILE, PENDING_QUEUE_FILE);
            svc.putExtra("queueIndex", queueIndex);
            startAudioServiceSafely(svc, false);
        }

        @JavascriptInterface
        public void updateWidgetFavorites(final boolean isFavorite) {
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_UPDATE_FAVORITE);
            svc.putExtra(PlaybackService.EXTRA_IS_FAVORITE, isFavorite);
            startAudioServiceSafely(svc, false);
        }

        @JavascriptInterface
        public void openCastPicker() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent castIntent = new Intent("android.settings.CAST_SETTINGS");
                        castIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(castIntent);
                    } catch (Throwable err1) {
                        try {
                            Intent btIntent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
                            btIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(btIntent);
                            Toast.makeText(MainActivity.this, "Select a Bluetooth or Cast audio device", Toast.LENGTH_LONG).show();
                        } catch (Throwable err2) {
                            try {
                                Intent soundIntent = new Intent(Settings.ACTION_SOUND_SETTINGS);
                                soundIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                startActivity(soundIntent);
                            } catch (Throwable ignored) {
                                Toast.makeText(MainActivity.this, "Open Android Quick Settings -> Cast to connect your TV or speaker.", Toast.LENGTH_LONG).show();
                            }
                        }
                    }
                }
            });
        }

        @JavascriptInterface
        public void startVoiceRecognition() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent voice = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                        voice.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                        voice.putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault());
                        voice.putExtra(RecognizerIntent.EXTRA_PROMPT, "Say 'Play...', 'Next', 'Pause', or 'Shuffle'");
                        startActivityForResult(voice, VOICE_REQ_CODE);
                    } catch (Throwable err) {
                        dispatchVoiceTranscriptToWeb("");
                        Toast.makeText(MainActivity.this, "Voice recognition service unavailable on this device.", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }

        @JavascriptInterface
        public void shareInstalledApk() {
            shareInstalledApkFile();
        }

        @JavascriptInterface
        public void saveInstalledApkToDownloads() {
            saveInstalledApkFileToDownloads();
        }

        @JavascriptInterface
        public void downloadAndInstallApkUpdate(final String downloadUrl, final String fileName) {
            installApkUpdateFromUrl(downloadUrl, fileName);
        }

        @JavascriptInterface
        public void openExternalUrl(final String url) {
            if (url == null || url.trim().isEmpty()) return;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(intent);
                    } catch (Throwable err) {
                        Toast.makeText(MainActivity.this, "Could not open browser link.", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }

        @JavascriptInterface
        public void pickLocalAudioFolder() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (Build.VERSION.SDK_INT < 21) {
                        dispatchLocalFolderPicked("");
                        Toast.makeText(MainActivity.this, "Folder picker requires Android 5.0 or higher.", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    try {
                        Intent intent = new Intent("android.intent.action.OPEN_DOCUMENT_TREE");
                        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
                        startActivityForResult(intent, LOCAL_FOLDER_REQ_CODE);
                    } catch (Throwable err) {
                        dispatchLocalFolderPicked("");
                        Toast.makeText(MainActivity.this, "Unable to open device or cloud folder picker.", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }

        @JavascriptInterface
        public String getAutoSaveFolder() {
            return SkytunesAutoSaveHelper.getFolderInfoJson(MainActivity.this);
        }

        @JavascriptInterface
        public void clearAutoSaveFolder() {
            SkytunesAutoSaveHelper.clearTreeFolder(MainActivity.this);
            dispatchAutoSaveFolderPicked();
        }

        @JavascriptInterface
        public void onFirstFrameReady() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    dismissNativeSplashOverlay();
                }
            });
        }

        @JavascriptInterface
        public void syncThemeChrome(final String bgHex, final boolean isDark) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    applyWindowChromeTheme(bgHex, isDark);
                }
            });
        }

        @JavascriptInterface
        public void pickAutoSaveFolder() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (Build.VERSION.SDK_INT < 21) {
                        Toast.makeText(MainActivity.this, "Custom save folder requires Android 5.0 or higher.", Toast.LENGTH_SHORT).show();
                        return;
                    }
                    try {
                        Intent intent = new Intent("android.intent.action.OPEN_DOCUMENT_TREE");
                        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
                        startActivityForResult(intent, AUTO_SAVE_FOLDER_REQ_CODE);
                    } catch (Throwable err) {
                        Toast.makeText(MainActivity.this, "Unable to open storage folder picker.", Toast.LENGTH_SHORT).show();
                    }
                }
            });
        }
    }

    private void writePendingQueueFile(String queueJson) {
        if (queueJson == null) return;
        File f = new File(getFilesDir(), PENDING_QUEUE_FILE);
        FileOutputStream fos = null;
        try {
            fos = new FileOutputStream(f, false);
            fos.write(queueJson.getBytes(StandardCharsets.UTF_8));
            fos.flush();
        } catch (Throwable ignored) {
        } finally {
            if (fos != null) {
                try {
                    fos.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private void startAudioServiceSafely(Intent svc, boolean preferForeground) {
        if (preferForeground) {
            SkytunesApp.startForegroundCompat(this, svc);
            return;
        }
        try {
            startService(svc);
        } catch (IllegalStateException err) {
            SkytunesApp.startForegroundCompat(this, svc);
        } catch (Throwable ignored) {
        }
    }

    private void startAndPingAudioService() {
        Intent svc = new Intent(this, PlaybackService.class);
        svc.setAction(PlaybackService.ACTION_INIT);
        startAudioServiceSafely(svc, false);
    }

    private void sendSyncRequestToService() {
        Intent svc = new Intent(this, PlaybackService.class);
        svc.setAction(PlaybackService.ACTION_REQUEST_SYNC);
        startAudioServiceSafely(svc, false);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        setTheme(R.style.SkytunesTheme_Dark);
        super.onCreate(savedInstanceState);

        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        Window window = getWindow();
        window.setBackgroundDrawable(new ColorDrawable(SKYTUNES_DARK_BG));
        window.setFlags(
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
        applyWindowChromeTheme("#090B10", true);

        rootContainer = new FrameLayout(this);
        rootContainer.setBackgroundColor(SKYTUNES_DARK_BG);

        webView = new WebView(this);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setScrollBarStyle(View.SCROLLBARS_INSIDE_OVERLAY);
        webView.setBackgroundColor(SKYTUNES_DARK_BG);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.requestFocus();

        applyRendererPriority(webView, true);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(true);
        setRenderPriorityHigh(settings);
        if (Build.VERSION.SDK_INT >= 23) {
            try {
                Method preRasterMethod = WebSettings.class.getMethod("setOffscreenPreRaster", boolean.class);
                preRasterMethod.invoke(settings, true);
            } catch (Throwable ignored) {
            }
        }
        String defaultUa = settings.getUserAgentString();
        if (defaultUa != null) {
            settings.setUserAgentString(defaultUa.replace("; wv", "").replace(" wv", ""));
        }
        if (Build.VERSION.SDK_INT >= 21) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }

        configureCookies(webView);
        webView.addJavascriptInterface(new SkytunesAndroidBridge(), "SkytunesAndroidBridge");

        webView.setWebViewClient(new WebViewClient() {
            @SuppressWarnings("deprecation")
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUriNavigation(Uri.parse(url));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                webPageReady = true;
                if (pendingVoiceQuery != null && !pendingVoiceQuery.isEmpty()) {
                    String q = pendingVoiceQuery;
                    pendingVoiceQuery = null;
                    dispatchVoiceTranscriptToWeb(q);
                }
            }

            private boolean handleUriNavigation(Uri uri) {
                if (uri == null) return false;
                String host = uri.getHost();
                if ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host)) {
                    return false;
                }
                try {
                    Intent external = new Intent(Intent.ACTION_VIEW, uri);
                    startActivity(external);
                } catch (Throwable ignored) {
                }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams) {
                if (pendingFileCallback != null) {
                    try {
                        pendingFileCallback.onReceiveValue(null);
                    } catch (Throwable ignored) {
                    }
                    pendingFileCallback = null;
                }
                pendingFileCallback = filePathCallback;
                try {
                    Intent chooser = fileChooserParams != null
                            ? fileChooserParams.createIntent()
                            : new Intent(Intent.ACTION_GET_CONTENT).setType("*/*");
                    startActivityForResult(chooser, FILE_CHOOSER_REQ_CODE);
                    return true;
                } catch (Throwable err) {
                    try {
                        Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                        fallback.addCategory(Intent.CATEGORY_OPENABLE);
                        fallback.setType("*/*");
                        startActivityForResult(Intent.createChooser(fallback, "Select Video or Audio File"), FILE_CHOOSER_REQ_CODE);
                        return true;
                    } catch (Throwable err2) {
                        pendingFileCallback = null;
                        return false;
                    }
                }
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) {
                    return false;
                }
                final Dialog oauthDialog = new Dialog(MainActivity.this, android.R.style.Theme_DeviceDefault_NoActionBar);
                if (oauthDialog.getWindow() != null) {
                    oauthDialog.getWindow().setFlags(
                            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED);
                }
                final WebView popupWebView = new WebView(MainActivity.this);
                popupWebView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
                applyRendererPriority(popupWebView, true);
                WebSettings ps = popupWebView.getSettings();
                ps.setJavaScriptEnabled(true);
                ps.setDomStorageEnabled(true);
                ps.setDatabaseEnabled(true);
                ps.setJavaScriptCanOpenWindowsAutomatically(true);
                setRenderPriorityHigh(ps);
                if (Build.VERSION.SDK_INT >= 23) {
                    try {
                        Method preRasterMethod = WebSettings.class.getMethod("setOffscreenPreRaster", boolean.class);
                        preRasterMethod.invoke(ps, true);
                    } catch (Throwable ignored) {
                    }
                }
                String ua = ps.getUserAgentString();
                if (ua != null) {
                    ps.setUserAgentString(ua.replace("; wv", "").replace(" wv", ""));
                }
                configureCookies(popupWebView);
                popupWebView.setWebViewClient(new WebViewClient() {
                    @SuppressWarnings("deprecation")
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, String url) {
                        return false;
                    }
                });
                popupWebView.setWebChromeClient(new WebChromeClient() {
                    @Override
                    public void onCloseWindow(WebView window) {
                        try {
                            oauthDialog.dismiss();
                        } catch (Throwable ignored) {
                        }
                        try {
                            popupWebView.destroy();
                        } catch (Throwable ignored) {
                        }
                    }
                });

                oauthDialog.setContentView(popupWebView, new ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                oauthDialog.setOnDismissListener(new android.content.DialogInterface.OnDismissListener() {
                    @Override
                    public void onDismiss(android.content.DialogInterface dialogInterface) {
                        try {
                            popupWebView.destroy();
                        } catch (Throwable ignored) {
                        }
                    }
                });
                oauthDialog.show();

                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(popupWebView);
                resultMsg.sendToTarget();
                return true;
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                String fileName = URLUtil.guessFileName(url, contentDisposition, mimetype);
                Uri parsed = Uri.parse(url);
                String host = parsed.getHost();
                boolean isApk = (fileName != null && fileName.toLowerCase(Locale.US).endsWith(".apk"))
                        || "application/vnd.android.package-archive".equalsIgnoreCase(mimetype)
                        || (url != null && url.toLowerCase(Locale.US).contains("/api/mobile/skytunes.apk"));
                if (isApk && !"localhost".equalsIgnoreCase(host) && !"127.0.0.1".equals(host)) {
                    try {
                        Intent intent = new Intent(Intent.ACTION_VIEW, parsed);
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(intent);
                    } catch (Throwable ignored) {
                    }
                    return;
                }
                if ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host)) {
                    saveLocalAudioToDownloads(url, fileName, mimetype);
                    return;
                }
                try {
                    DownloadManager.Request req = new DownloadManager.Request(parsed);
                    req.setTitle(fileName);
                    req.setDescription("Downloading via Skytunes");
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                    DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                    if (dm != null) {
                        dm.enqueue(req);
                        Toast.makeText(MainActivity.this, "Saving " + fileName + " to Downloads", Toast.LENGTH_SHORT).show();
                    }
                } catch (Throwable err) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, parsed));
                    } catch (Throwable ignored) {
                    }
                }
            }
        });

        rootContainer.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        nativeSplashOverlay = buildNativeSplashOverlay();
        rootContainer.addView(nativeSplashOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(rootContainer);
        uiHandler.postDelayed(splashSafetyDismissRunnable, 2600L);

        handleIncomingIntent(getIntent());
        waitForAudioServerThenLoad();

        // Defer non-critical service pings & permission checks until after first frame renders
        rootContainer.post(new Runnable() {
            @Override
            public void run() {
                startAndPingAudioService();
                uiHandler.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        requestNotificationsIfNeeded();
                    }
                }, 900L);
            }
        });
    }

    private View buildNativeSplashOverlay() {
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setGravity(Gravity.CENTER);
        container.setBackgroundColor(SKYTUNES_DARK_BG);
        container.setClickable(true);

        float density = getResources().getDisplayMetrics().density;
        int iconSizePx = Math.round(76f * density);

        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.ic_launcher);
        icon.setScaleType(ImageView.ScaleType.FIT_CENTER);
        LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(iconSizePx, iconSizePx);
        container.addView(icon, iconLp);

        TextView label = new TextView(this);
        label.setText("SkyTunes");
        label.setTextColor(Color.parseColor("#F4F6FB"));
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f);
        label.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams labelLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        labelLp.topMargin = Math.round(14f * density);
        container.addView(label, labelLp);

        return container;
    }

    private void dismissNativeSplashOverlay() {
        if (splashDismissed) return;
        splashDismissed = true;
        uiHandler.removeCallbacks(splashSafetyDismissRunnable);
        final View overlay = nativeSplashOverlay;
        if (overlay == null) return;
        nativeSplashOverlay = null;
        try {
            overlay.animate()
                    .alpha(0f)
                    .setDuration(180L)
                    .withEndAction(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                if (rootContainer != null) {
                                    rootContainer.removeView(overlay);
                                }
                            } catch (Throwable ignored) {
                            }
                        }
                    })
                    .start();
        } catch (Throwable ignored) {
            try {
                if (rootContainer != null) {
                    rootContainer.removeView(overlay);
                }
            } catch (Throwable ignored2) {
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void applyWindowChromeTheme(String bgHex, boolean isDark) {
        int color = SKYTUNES_DARK_BG;
        try {
            if (bgHex != null && bgHex.trim().startsWith("#")) {
                color = Color.parseColor(bgHex.trim());
            }
        } catch (Throwable ignored) {
            color = isDark ? SKYTUNES_DARK_BG : Color.parseColor("#F5F7FA");
        }
        try {
            Window window = getWindow();
            if (window != null) {
                window.setBackgroundDrawable(new ColorDrawable(color));
                if (Build.VERSION.SDK_INT >= 21) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                    window.setStatusBarColor(color);
                    window.setNavigationBarColor(color);
                }
                if (Build.VERSION.SDK_INT >= 23) {
                    View decor = window.getDecorView();
                    if (decor != null) {
                        int flags = decor.getSystemUiVisibility();
                        if (isDark) {
                            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                        } else {
                            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                        }
                        if (Build.VERSION.SDK_INT >= 26) {
                            int lightNavBit = 0x00000010; // SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                            if (isDark) {
                                flags &= ~lightNavBit;
                            } else {
                                flags |= lightNavBit;
                            }
                        }
                        decor.setSystemUiVisibility(flags);
                    }
                }
            }
            if (rootContainer != null) {
                rootContainer.setBackgroundColor(color);
            }
            if (webView != null) {
                webView.setBackgroundColor(color);
            }
        } catch (Throwable ignored) {
        }
    }

    private void configureCookies(WebView view) {
        try {
            CookieManager cm = CookieManager.getInstance();
            cm.setAcceptCookie(true);
            if (Build.VERSION.SDK_INT >= 21) {
                Method m = CookieManager.class.getMethod("setAcceptThirdPartyCookies", WebView.class, boolean.class);
                m.invoke(cm, view, true);
            }
        } catch (Throwable ignored) {
        }
    }

    private String resolveLocalLoopbackUrl(String rawUrl) {
        if (rawUrl == null) return "";
        if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) return rawUrl;
        int port = SkytunesApp.readSavedServerPort(this);
        String prefix = rawUrl.startsWith("/") ? "" : "/";
        return "http://127.0.0.1:" + port + prefix + rawUrl;
    }

    private void saveLocalAudioToDownloads(final String urlOrPath, final String rawFileName, final String rawMime) {
        final String resolvedUrl = resolveLocalLoopbackUrl(urlOrPath);
        final String safeName = sanitizeLocalFileName(rawFileName, "skytunes-track.m4a");
        final String mime = (rawMime != null && !rawMime.isEmpty()) ? rawMime : "audio/mp4";

        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, "Saving " + safeName + "...", Toast.LENGTH_SHORT).show();
            }
        });

        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    conn = (HttpURLConnection) new URL(resolvedUrl).openConnection();
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(30000);
                    int code = conn.getResponseCode();
                    if (code < 200 || code >= 300) {
                        throw new RuntimeException("HTTP " + code);
                    }
                    String headerMime = conn.getContentType();
                    String effMime = (headerMime != null && headerMime.startsWith("audio/"))
                            ? headerMime.split(";")[0].trim()
                            : mime;
                    InputStream in = conn.getInputStream();

                    boolean saved = false;
                    String savedNotice = "Saved " + safeName + " to " + SkytunesAutoSaveHelper.getActiveFolderLabel(MainActivity.this);

                    Uri customDocUri = SkytunesAutoSaveHelper.createDocumentUriInCustomFolder(
                            MainActivity.this, safeName, effMime);
                    if (customDocUri != null) {
                        long written = SkytunesAutoSaveHelper.writeStreamToDocumentUri(
                                MainActivity.this, customDocUri, in);
                        saved = written > 0L;
                    }
                    if (!saved) {
                        savedNotice = "Saved " + safeName + " to Downloads/Skytunes";
                        if (Build.VERSION.SDK_INT >= 29) {
                            saved = writeViaMediaStoreDownloads(in, safeName, effMime);
                        }
                        if (!saved) {
                            File outFile = writeToLegacyDownloads(in, safeName);
                            if (outFile != null) {
                                saved = true;
                                MediaScannerConnection.scanFile(
                                        MainActivity.this,
                                        new String[]{outFile.getAbsolutePath()},
                                        new String[]{effMime},
                                        null);
                            }
                        }
                    }

                    final String msg = saved ? savedNotice : "Could not write to Downloads folder";
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show();
                        }
                    });
                } catch (final Throwable err) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(MainActivity.this, "Save failed: " + err.getMessage(), Toast.LENGTH_LONG).show();
                        }
                    });
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }).start();
    }

    private boolean writeViaMediaStoreDownloads(InputStream in, String fileName, String mimeType) {
        try {
            Class<?> downloadsClass = Class.forName("android.provider.MediaStore$Downloads");
            Field uriField = downloadsClass.getField("EXTERNAL_CONTENT_URI");
            Uri collection = (Uri) uriField.get(null);

            ContentValues values = new ContentValues();
            values.put("_display_name", fileName);
            values.put("mime_type", mimeType);
            values.put("relative_path", Environment.DIRECTORY_DOWNLOADS + "/Skytunes");
            values.put("is_pending", 1);

            ContentResolver resolver = getContentResolver();
            Uri itemUri = resolver.insert(collection, values);
            if (itemUri == null) return false;

            OutputStream os = resolver.openOutputStream(itemUri);
            if (os == null) return false;
            try {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    os.write(buf, 0, n);
                }
                os.flush();
            } finally {
                os.close();
            }

            ContentValues finishValues = new ContentValues();
            finishValues.put("is_pending", 0);
            resolver.update(itemUri, finishValues, null, null);
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private File writeToLegacyDownloads(InputStream in, String fileName) {
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File targetDir = new File(dir, "Skytunes");
        if (!targetDir.exists()) targetDir.mkdirs();
        File outFile = new File(targetDir, fileName);
        if (!targetDir.canWrite()) {
            File appDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (appDir != null) {
                if (!appDir.exists()) appDir.mkdirs();
                outFile = new File(appDir, fileName);
            }
        }
        FileOutputStream fos = null;
        try {
            fos = new FileOutputStream(outFile, false);
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) {
                fos.write(buf, 0, n);
            }
            fos.flush();
            return outFile;
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (fos != null) {
                try {
                    fos.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private void shareLocalAudioToApps(final String urlOrPath, final String rawFileName, final String rawMime) {
        final String resolvedUrl = resolveLocalLoopbackUrl(urlOrPath);
        final String safeName = sanitizeLocalFileName(rawFileName, "skytunes-track.m4a");
        final String mime = (rawMime != null && !rawMime.isEmpty()) ? rawMime : "audio/mp4";

        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                FileOutputStream fos = null;
                try {
                    File shareDir = new File(getCacheDir(), "shared-audio");
                    if (!shareDir.exists()) shareDir.mkdirs();
                    File target = new File(shareDir, safeName);

                    conn = (HttpURLConnection) new URL(resolvedUrl).openConnection();
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(30000);
                    if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
                        throw new RuntimeException("HTTP " + conn.getResponseCode());
                    }
                    String headerMime = conn.getContentType();
                    final String effMime = (headerMime != null && headerMime.startsWith("audio/"))
                            ? headerMime.split(";")[0].trim()
                            : mime;

                    InputStream in = conn.getInputStream();
                    fos = new FileOutputStream(target, false);
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                    }
                    fos.flush();

                    final Uri contentUri = Uri.parse("content://" + SkytunesShareProvider.AUTHORITY + "/" + Uri.encode(safeName));
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Intent share = new Intent(Intent.ACTION_SEND);
                            share.setType(effMime);
                            share.putExtra(Intent.EXTRA_STREAM, contentUri);
                            share.putExtra(Intent.EXTRA_SUBJECT, safeName);
                            share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            startActivity(Intent.createChooser(share, "Save / Send to Google Drive or App"));
                        }
                    });
                } catch (final Throwable err) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(MainActivity.this, "Share failed: " + err.getMessage(), Toast.LENGTH_LONG).show();
                        }
                    });
                } finally {
                    if (fos != null) {
                        try {
                            fos.close();
                        } catch (Throwable ignored) {
                        }
                    }
                    if (conn != null) conn.disconnect();
                }
            }
        }).start();
    }

    private static String sanitizeLocalFileName(String raw, String fallback) {
        if (raw == null || raw.trim().isEmpty()) return fallback;
        String s = raw.replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", "_").trim();
        return s.isEmpty() ? fallback : s;
    }

    private void waitForAudioServerThenLoad() {
        new Thread(new Runnable() {
            @Override
            public void run() {
                int resolvedPort = SkytunesLocalServer.DEFAULT_PORT;
                long deadline = System.currentTimeMillis() + 3000L;
                while (System.currentTimeMillis() < deadline) {
                    resolvedPort = SkytunesApp.readSavedServerPort(MainActivity.this);
                    if (isLocalPortReachable(resolvedPort)) {
                        break;
                    }
                    try {
                        Thread.sleep(30L);
                    } catch (InterruptedException ignored) {
                        break;
                    }
                }
                final String appBaseUrl = "http://localhost:" + resolvedPort + "/";
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (webView != null) {
                            webView.loadUrl(appBaseUrl);
                        }
                    }
                });
            }
        }).start();
    }

    private boolean isLocalPortReachable(int port) {
        Socket s = null;
        try {
            s = new Socket();
            s.connect(new InetSocketAddress("127.0.0.1", port), 150);
            return true;
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (s != null) {
                try {
                    s.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private void applyRendererPriority(WebView view, boolean foreground) {
        if (view == null || Build.VERSION.SDK_INT < 26) return;
        try {
            // 2 = RENDERER_PRIORITY_IMPORTANT, 1 = RENDERER_PRIORITY_BOUND
            Method m = WebView.class.getMethod("setRendererPriorityPolicy", int.class, boolean.class);
            m.invoke(view, foreground ? 2 : 1, !foreground);
        } catch (Throwable ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private void setRenderPriorityHigh(WebSettings settings) {
        if (settings == null) return;
        try {
            settings.setRenderPriority(WebSettings.RenderPriority.HIGH);
        } catch (Throwable ignored) {
        }
    }

    private void requestNotificationsIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                Method checkPerm = Activity.class.getMethod("checkSelfPermission", String.class);
                int granted = (Integer) checkPerm.invoke(this, "android.permission.POST_NOTIFICATIONS");
                if (granted != PackageManager.PERMISSION_GRANTED) {
                    Method reqPerm = Activity.class.getMethod("requestPermissions", String[].class, int.class);
                    reqPerm.invoke(this, new String[]{"android.permission.POST_NOTIFICATIONS"}, 101);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    @SuppressWarnings("deprecation")
    private String buildAudioOutputStatusJson() {
        boolean isBluetooth = false;
        boolean isWired = false;
        String label = "Device Speakers";
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                if (Build.VERSION.SDK_INT >= 23) {
                    AudioDeviceInfo[] devices = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
                    if (devices != null) {
                        for (AudioDeviceInfo dev : devices) {
                            int t = dev.getType();
                            CharSequence productName = dev.getProductName();
                            String pName = productName != null ? productName.toString().trim() : "";
                            if (t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
                                isBluetooth = true;
                                label = pName.isEmpty() ? "Bluetooth Audio Connected" : pName;
                                break;
                            }
                            if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET
                                    || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                                    || t == 22 /* AudioDeviceInfo.TYPE_USB_HEADSET (API 26+) */
                                    || t == AudioDeviceInfo.TYPE_USB_DEVICE) {
                                isWired = true;
                                label = pName.isEmpty() ? "Wired Headphones / DAC" : pName;
                            }
                        }
                    }
                }
                if (!isBluetooth && !isWired) {
                    try {
                        if (am.isBluetoothA2dpOn()) {
                            isBluetooth = true;
                            label = "Bluetooth Audio Connected";
                        } else if (am.isWiredHeadsetOn()) {
                            isWired = true;
                            label = "Wired Headphones";
                        }
                    } catch (Throwable ignored) {
                    }
                }
            }
        } catch (Throwable ignored) {
        }
        String type = isBluetooth ? "bluetooth" : (isWired ? "headphones" : "speaker");
        String safeLabel = label.replace("\\", "\\\\").replace("\"", "");
        return "{\"type\":\"" + type + "\",\"label\":\"" + safeLabel + "\",\"isWiredHeadset\":"
                + isWired + ",\"isBluetoothA2dp\":" + isBluetooth + "}";
    }

    private void registerSyncReceiver() {
        if (!receiversRegistered) {
            IntentFilter filter = new IntentFilter();
            filter.addAction(PlaybackService.BROADCAST_NATIVE_SNAPSHOT);
            filter.addAction(PlaybackService.BROADCAST_MEDIA_ACTION);
            filter.addAction(PlaybackService.BROADCAST_FFT_DATA);
            if (Build.VERSION.SDK_INT >= 33) {
                try {
                    Method m = Context.class.getMethod(
                            "registerReceiver", BroadcastReceiver.class, IntentFilter.class, int.class);
                    // 4 = RECEIVER_NOT_EXPORTED
                    m.invoke(this, audioSyncReceiver, filter, 4);
                    receiversRegistered = true;
                } catch (Throwable ignored) {
                }
            }
            if (!receiversRegistered) {
                registerReceiver(audioSyncReceiver, filter);
                receiversRegistered = true;
            }
        }
        if (!outputReceiverRegistered) {
            IntentFilter outFilter = new IntentFilter();
            outFilter.addAction(AudioManager.ACTION_HEADSET_PLUG);
            outFilter.addAction("android.bluetooth.a2dp.profile.action.CONNECTION_STATE_CHANGED");
            outFilter.addAction("android.media.AUDIO_BECOMING_NOISY");
            if (Build.VERSION.SDK_INT >= 33) {
                try {
                    Method m = Context.class.getMethod(
                            "registerReceiver", BroadcastReceiver.class, IntentFilter.class, int.class);
                    // 2 = RECEIVER_EXPORTED for system audio/BT broadcasts
                    m.invoke(this, outputRouteReceiver, outFilter, 2);
                    outputReceiverRegistered = true;
                    return;
                } catch (Throwable ignored) {
                }
            }
            try {
                registerReceiver(outputRouteReceiver, outFilter);
                outputReceiverRegistered = true;
            } catch (Throwable ignored) {
            }
        }
    }

    private void unregisterSyncReceiver() {
        if (receiversRegistered) {
            try {
                unregisterReceiver(audioSyncReceiver);
            } catch (Throwable ignored) {
            }
            receiversRegistered = false;
        }
        if (outputReceiverRegistered) {
            try {
                unregisterReceiver(outputRouteReceiver);
            } catch (Throwable ignored) {
            }
            outputReceiverRegistered = false;
        }
    }

    private void shareInstalledApkFile() {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, "Preparing Skytunes APK for sharing...", Toast.LENGTH_SHORT).show();
            }
        });
        new Thread(new Runnable() {
            @Override
            public void run() {
                FileInputStream fis = null;
                FileOutputStream fos = null;
                try {
                    ApplicationInfo appInfo = getApplicationInfo();
                    if (appInfo == null || appInfo.publicSourceDir == null) {
                        throw new RuntimeException("Installed APK path unavailable");
                    }
                    File sourceApk = new File(appInfo.publicSourceDir);
                    if (!sourceApk.exists() || !sourceApk.isFile()) {
                        throw new RuntimeException("APK file not accessible");
                    }
                    String verName = "1.6.7";
                    try {
                        PackageInfo pkg = getPackageManager().getPackageInfo(getPackageName(), 0);
                        if (pkg != null && pkg.versionName != null && !pkg.versionName.trim().isEmpty()) {
                            verName = pkg.versionName.trim();
                        }
                    } catch (Throwable ignored) {
                    }
                    String shareFileName = sanitizeLocalFileName("Skytunes-v" + verName + ".apk", "Skytunes.apk");
                    File apkDir = new File(getCacheDir(), "shared-apk");
                    if (!apkDir.exists()) apkDir.mkdirs();
                    File target = new File(apkDir, shareFileName);

                    fis = new FileInputStream(sourceApk);
                    fos = new FileOutputStream(target, false);
                    byte[] buf = new byte[32768];
                    int n;
                    while ((n = fis.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                    }
                    fos.flush();

                    final Uri contentUri = Uri.parse("content://" + SkytunesShareProvider.AUTHORITY + "/apk/" + Uri.encode(shareFileName));
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Intent share = new Intent(Intent.ACTION_SEND);
                            share.setType("application/vnd.android.package-archive");
                            share.putExtra(Intent.EXTRA_STREAM, contentUri);
                            share.putExtra(Intent.EXTRA_SUBJECT, "Skytunes Android App");
                            share.putExtra(Intent.EXTRA_TEXT, "Install Skytunes (" + shareFileName + ") on Android (allow Unknown Sources if prompted).");
                            share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            startActivity(Intent.createChooser(share, "Share Skytunes APK to Install on Another Device"));
                        }
                    });
                } catch (final Throwable err) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(MainActivity.this, "APK share failed: " + err.getMessage(), Toast.LENGTH_LONG).show();
                        }
                    });
                } finally {
                    if (fis != null) {
                        try {
                            fis.close();
                        } catch (Throwable ignored) {
                        }
                    }
                    if (fos != null) {
                        try {
                            fos.close();
                        } catch (Throwable ignored) {
                        }
                    }
                }
            }
        }).start();
    }

    private void dispatchApkInstallStatus(final String state, final String message) {
        final String safeState = (state == null ? "idle" : state).replace("\"", "");
        final String safeMessage = (message == null ? "" : message)
                .replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\n", " ")
                .replace("\r", " ");
        final String payload = "{\"state\":\"" + safeState + "\",\"message\":\"" + safeMessage + "\"}";
        final String jsSafe = payload.replace("\\", "\\\\").replace("'", "\\'");
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript(
                            "window.__skytunesApkInstallStatus && window.__skytunesApkInstallStatus('" + jsSafe + "');",
                            null);
                }
            }
        });
    }

    private void installApkUpdateFromUrl(final String rawDownloadUrl, final String rawFileName) {
        final String resolvedUrl = resolveLocalLoopbackUrl(rawDownloadUrl != null ? rawDownloadUrl.trim() : "");
        if (resolvedUrl.isEmpty()) {
            dispatchApkInstallStatus("error", "Missing APK update URL.");
            return;
        }
        final String safeName = sanitizeLocalFileName(rawFileName, "Skytunes-update.apk");
        dispatchApkInstallStatus("downloading", "Downloading " + safeName + " in-app...");

        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                FileOutputStream fos = null;
                try {
                    File apkDir = new File(getCacheDir(), "shared-apk");
                    if (!apkDir.exists()) apkDir.mkdirs();
                    File target = new File(apkDir, safeName);
                    File tempTarget = new File(apkDir, safeName + ".part");

                    String currentUrl = resolvedUrl;
                    long totalSize = -1L;
                    boolean supportsRange = false;

                    // Probe HEAD for redirects, exact size, and Byte-Range support (bypasses 32 MiB proxy response caps)
                    for (int hop = 0; hop < 6; hop++) {
                        HttpURLConnection headConn = (HttpURLConnection) new URL(currentUrl).openConnection();
                        headConn.setRequestMethod("HEAD");
                        headConn.setInstanceFollowRedirects(false);
                        headConn.setConnectTimeout(10000);
                        headConn.setReadTimeout(15000);
                        int hCode = headConn.getResponseCode();
                        if (hCode >= 300 && hCode < 400) {
                            String loc = headConn.getHeaderField("Location");
                            headConn.disconnect();
                            if (loc == null || loc.trim().isEmpty()) {
                                throw new RuntimeException("Broken redirect during APK download");
                            }
                            currentUrl = new URL(new URL(currentUrl), loc.trim()).toString();
                            continue;
                        }
                        if (hCode >= 200 && hCode < 300) {
                            String szHeader = headConn.getHeaderField("X-Skytunes-Apk-Size");
                            if (szHeader == null || szHeader.trim().isEmpty()) {
                                szHeader = headConn.getHeaderField("Content-Length");
                            }
                            if (szHeader != null && !szHeader.trim().isEmpty()) {
                                try {
                                    totalSize = Long.parseLong(szHeader.trim());
                                } catch (NumberFormatException ignored) {
                                }
                            }
                            String ar = headConn.getHeaderField("Accept-Ranges");
                            supportsRange = ar != null && ar.toLowerCase(Locale.US).contains("bytes");
                        }
                        headConn.disconnect();
                        break;
                    }

                    fos = new FileOutputStream(tempTarget, false);
                    final long chunkBytes = 8L * 1024L * 1024L;

                    if (supportsRange && totalSize > 16L * 1024L * 1024L) {
                        long received = 0L;
                        byte[] buf = new byte[65536];
                        for (long start = 0L; start < totalSize; start += chunkBytes) {
                            long end = Math.min(totalSize - 1L, start + chunkBytes - 1L);
                            long expected = end - start + 1L;
                            boolean chunkOk = false;
                            Throwable lastChunkErr = null;
                            for (int attempt = 1; attempt <= 3 && !chunkOk; attempt++) {
                                HttpURLConnection c = null;
                                try {
                                    c = (HttpURLConnection) new URL(currentUrl).openConnection();
                                    c.setInstanceFollowRedirects(true);
                                    c.setConnectTimeout(10000);
                                    c.setReadTimeout(30000);
                                    c.setRequestProperty("Range", "bytes=" + start + "-" + end);
                                    int code = c.getResponseCode();
                                    if (code != 206 && code != 200) {
                                        throw new RuntimeException("HTTP " + code);
                                    }
                                    String ct = c.getContentType();
                                    if (ct != null && ct.toLowerCase(Locale.US).contains("text/html")) {
                                        throw new RuntimeException("Update server returned HTML instead of APK package");
                                    }
                                    InputStream in = c.getInputStream();
                                    long chunkRead = 0L;
                                    int n;
                                    while ((n = in.read(buf)) != -1) {
                                        if (start == 0L && chunkRead == 0L) {
                                            if (n < 2 || buf[0] != 'P' || buf[1] != 'K') {
                                                throw new RuntimeException("Downloaded file is not a valid Android APK package");
                                            }
                                        }
                                        fos.write(buf, 0, n);
                                        chunkRead += n;
                                    }
                                    if (code == 206 && chunkRead != expected) {
                                        throw new RuntimeException("Truncated APK chunk (" + chunkRead + "/" + expected + ")");
                                    }
                                    received += chunkRead;
                                    chunkOk = true;
                                    int pct = (int) Math.min(99L, (received * 100L) / totalSize);
                                    dispatchApkInstallStatus("downloading", "Downloading " + safeName + " (" + pct + "%)...");
                                    if (code == 200) {
                                        // Full file delivered in one shot
                                        start = totalSize;
                                    }
                                } catch (Throwable ce) {
                                    lastChunkErr = ce;
                                    if (attempt >= 3) break;
                                    try { Thread.sleep(400L * attempt); } catch (InterruptedException ignored) {}
                                } finally {
                                    if (c != null) c.disconnect();
                                }
                            }
                            if (!chunkOk) {
                                throw new RuntimeException(lastChunkErr != null ? lastChunkErr.getMessage() : "Chunked APK download failed");
                            }
                        }
                        if (received != totalSize) {
                            throw new RuntimeException("APK size mismatch (" + received + " of " + totalSize + " bytes)");
                        }
                    } else {
                        for (int hop = 0; hop < 6; hop++) {
                            conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                            conn.setInstanceFollowRedirects(false);
                            conn.setConnectTimeout(10000);
                            conn.setReadTimeout(30000);
                            int code = conn.getResponseCode();
                            if (code >= 300 && code < 400) {
                                String loc = conn.getHeaderField("Location");
                                conn.disconnect();
                                conn = null;
                                if (loc == null || loc.trim().isEmpty()) {
                                    throw new RuntimeException("Broken redirect during APK download");
                                }
                                currentUrl = new URL(new URL(currentUrl), loc.trim()).toString();
                                continue;
                            }
                            if (code < 200 || code >= 300) {
                                throw new RuntimeException("HTTP " + code);
                            }
                            break;
                        }
                        if (conn == null) {
                            throw new RuntimeException("Too many redirects fetching APK");
                        }

                        String ct = conn.getContentType();
                        if (ct != null && ct.toLowerCase(Locale.US).contains("text/html")) {
                            throw new RuntimeException("Update server returned HTML instead of APK package");
                        }

                        InputStream in = conn.getInputStream();
                        byte[] header = new byte[4];
                        int headerRead = 0;
                        while (headerRead < 4) {
                            int r = in.read(header, headerRead, 4 - headerRead);
                            if (r < 0) break;
                            headerRead += r;
                        }
                        if (headerRead < 2 || header[0] != 'P' || header[1] != 'K') {
                            throw new RuntimeException("Downloaded file is not a valid Android APK package");
                        }

                        fos.write(header, 0, headerRead);
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = in.read(buf)) != -1) {
                            fos.write(buf, 0, n);
                        }
                    }

                    fos.flush();
                    fos.close();
                    fos = null;

                    if (target.exists()) target.delete();
                    if (!tempTarget.renameTo(target)) {
                        throw new RuntimeException("Failed to finalize APK package file");
                    }

                    final Uri contentUri = Uri.parse(
                            "content://" + SkytunesShareProvider.AUTHORITY + "/apk/" + Uri.encode(safeName));
                    dispatchApkInstallStatus("ready", "Launching Android installer for " + safeName + "...");
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            try {
                                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                                installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                                startActivity(installIntent);
                            } catch (Throwable err1) {
                                try {
                                    Intent fallbackInstall = new Intent("android.intent.action.INSTALL_PACKAGE");
                                    fallbackInstall.setData(contentUri);
                                    fallbackInstall.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true);
                                    fallbackInstall.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                                    startActivity(fallbackInstall);
                                } catch (Throwable err2) {
                                    dispatchApkInstallStatus("error", "Opening browser to finish APK install...");
                                    try {
                                        Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(resolvedUrl));
                                        browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                        startActivity(browserIntent);
                                    } catch (Throwable ignored) {
                                    }
                                }
                            }
                        }
                    });
                } catch (final Throwable err) {
                    dispatchApkInstallStatus("error", "Update failed: " + err.getMessage());
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(MainActivity.this, "APK update failed: " + err.getMessage(), Toast.LENGTH_LONG).show();
                        }
                    });
                } finally {
                    if (fos != null) {
                        try {
                            fos.close();
                        } catch (Throwable ignored) {
                        }
                    }
                    if (conn != null) conn.disconnect();
                }
            }
        }).start();
    }

    private void saveInstalledApkFileToDownloads() {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, "Saving Skytunes APK to Downloads...", Toast.LENGTH_SHORT).show();
            }
        });
        new Thread(new Runnable() {
            @Override
            public void run() {
                FileInputStream fis = null;
                try {
                    ApplicationInfo appInfo = getApplicationInfo();
                    if (appInfo == null || appInfo.publicSourceDir == null) {
                        throw new RuntimeException("Installed APK path unavailable");
                    }
                    File sourceApk = new File(appInfo.publicSourceDir);
                    if (!sourceApk.exists() || !sourceApk.isFile()) {
                        throw new RuntimeException("APK file not accessible");
                    }
                    String verName = "1.6.7";
                    try {
                        PackageInfo pkg = getPackageManager().getPackageInfo(getPackageName(), 0);
                        if (pkg != null && pkg.versionName != null && !pkg.versionName.trim().isEmpty()) {
                            verName = pkg.versionName.trim();
                        }
                    } catch (Throwable ignored) {
                    }
                    final String apkFileName = sanitizeLocalFileName("Skytunes-v" + verName + ".apk", "Skytunes.apk");
                    final String apkMime = "application/vnd.android.package-archive";
                    fis = new FileInputStream(sourceApk);

                    boolean saved = false;
                    if (Build.VERSION.SDK_INT >= 29) {
                        saved = writeViaMediaStoreDownloads(fis, apkFileName, apkMime);
                    }
                    if (!saved) {
                        try { fis.close(); } catch (Throwable ignored) {}
                        fis = new FileInputStream(sourceApk);
                        File outFile = writeToLegacyDownloads(fis, apkFileName);
                        if (outFile != null) {
                            saved = true;
                            MediaScannerConnection.scanFile(
                                    MainActivity.this,
                                    new String[]{outFile.getAbsolutePath()},
                                    new String[]{apkMime},
                                    null);
                        }
                    }
                    final String msg = saved
                            ? "Saved " + apkFileName + " to Downloads/Skytunes"
                            : "Could not write APK to Downloads folder";
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show();
                        }
                    });
                } catch (final Throwable err) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(MainActivity.this, "APK save failed: " + err.getMessage(), Toast.LENGTH_LONG).show();
                        }
                    });
                } finally {
                    if (fis != null) {
                        try {
                            fis.close();
                        } catch (Throwable ignored) {
                        }
                    }
                }
            }
        }).start();
    }

    private void dispatchVoiceTranscriptToWeb(final String rawTranscript) {
        final String safe = (rawTranscript == null ? "" : rawTranscript)
                .replace("\\", "\\\\")
                .replace("'", "\\'")
                .replace("\n", " ")
                .replace("\r", " ")
                .trim();
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript("window.__skytunesVoiceResult && window.__skytunesVoiceResult('" + safe + "');", null);
                }
            }
        });
    }

    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if ("android.media.action.MEDIA_PLAY_FROM_SEARCH".equals(action)) {
            String query = intent.getStringExtra(SearchManager.QUERY);
            if (query != null && !query.trim().isEmpty()) {
                String cmd = "play " + query.trim();
                if (webPageReady && webView != null) {
                    dispatchVoiceTranscriptToWeb(cmd);
                } else {
                    pendingVoiceQuery = cmd;
                }
            }
        }
    }

    private void dispatchLocalFolderPicked(final String rawTreeUri) {
        final String safe = (rawTreeUri == null ? "" : rawTreeUri)
                .replace("\\", "\\\\")
                .replace("'", "\\'")
                .replace("\n", "")
                .replace("\r", "")
                .trim();
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript("window.__skytunesLocalFolderPicked && window.__skytunesLocalFolderPicked('" + safe + "');", null);
                }
            }
        });
    }

    private void dispatchAutoSaveFolderPicked() {
        final String infoJson = SkytunesAutoSaveHelper.getFolderInfoJson(this)
                .replace("\\", "\\\\")
                .replace("'", "\\'")
                .replace("\n", "")
                .replace("\r", "");
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript(
                            "window.__skytunesAutoSaveFolderPicked && window.__skytunesAutoSaveFolderPicked('" + infoJson + "');",
                            null);
                }
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == AUTO_SAVE_FOLDER_REQ_CODE) {
            if (resultCode == Activity.RESULT_OK && data != null && data.getData() != null) {
                Uri treeUri = data.getData();
                try {
                    getContentResolver().takePersistableUriPermission(
                            treeUri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                } catch (Throwable ignored) {
                }
                SkytunesAutoSaveHelper.saveTreeFolder(this, treeUri);
            }
            dispatchAutoSaveFolderPicked();
            return;
        }
        if (requestCode == LOCAL_FOLDER_REQ_CODE) {
            String pickedTree = "";
            if (resultCode == Activity.RESULT_OK && data != null && data.getData() != null) {
                Uri treeUri = data.getData();
                try {
                    getContentResolver().takePersistableUriPermission(
                            treeUri,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (Throwable ignored) {
                }
                pickedTree = treeUri.toString();
            }
            dispatchLocalFolderPicked(pickedTree);
            return;
        }
        if (requestCode == VOICE_REQ_CODE) {
            String transcript = "";
            if (resultCode == Activity.RESULT_OK && data != null) {
                ArrayList<String> results = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
                if (results != null && !results.isEmpty() && results.get(0) != null) {
                    transcript = results.get(0).trim();
                }
            }
            dispatchVoiceTranscriptToWeb(transcript);
            return;
        }
        if (requestCode == FILE_CHOOSER_REQ_CODE) {
            if (pendingFileCallback != null) {
                Uri[] results = null;
                if (resultCode == Activity.RESULT_OK && data != null) {
                    String dataStr = data.getDataString();
                    if (dataStr != null) {
                        results = new Uri[]{Uri.parse(dataStr)};
                    } else if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                        int count = data.getClipData().getItemCount();
                        results = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    }
                }
                try {
                    pendingFileCallback.onReceiveValue(results);
                } catch (Throwable ignored) {
                }
                pendingFileCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    private boolean hasRecordAudioPermission() {
        if (Build.VERSION.SDK_INT < 23) return true;
        try {
            Method m = Context.class.getMethod("checkSelfPermission", String.class);
            Object res = m.invoke(this, "android.permission.RECORD_AUDIO");
            return (res instanceof Integer) && ((Integer) res) == PackageManager.PERMISSION_GRANTED;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean shouldShowRecordAudioRationale() {
        if (Build.VERSION.SDK_INT < 23) return false;
        try {
            Method m = Activity.class.getMethod("shouldShowRequestPermissionRationale", String.class);
            Object res = m.invoke(this, "android.permission.RECORD_AUDIO");
            return (res instanceof Boolean) && ((Boolean) res);
        } catch (Throwable ignored) {
            return false;
        }
    }

    private String buildVisualizerPermissionJson() {
        boolean granted = hasRecordAudioPermission();
        boolean askedBefore = false;
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            askedBefore = prefs.getBoolean(PREF_VISUALIZER_PERM_ASKED, false);
        } catch (Throwable ignored) {
        }
        boolean shouldShow = !granted && shouldShowRecordAudioRationale();
        if (shouldShow && !askedBefore) {
            askedBefore = true;
        }
        String status;
        if (granted) {
            status = "granted";
        } else if (!askedBefore) {
            status = "prompt_required";
        } else if (shouldShow) {
            status = "denied";
        } else {
            status = "permanently_denied";
        }
        return "{\"granted\":" + granted
                + ",\"askedBefore\":" + askedBefore
                + ",\"shouldShowRationale\":" + shouldShow
                + ",\"status\":\"" + status + "\"}";
    }

    private void dispatchVisualizerPermissionToWeb() {
        final String permJson = buildVisualizerPermissionJson();
        final String jsSafe = permJson.replace("\\", "\\\\").replace("'", "\\'");
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript(
                            "window.__skytunesVisualizerPermChanged && window.__skytunesVisualizerPermChanged('" + jsSafe + "');",
                            null);
                }
            }
        });
    }

    private void sendVisualizerActiveToService(boolean active) {
        try {
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_SET_VISUALIZER_ACTIVE);
            svc.putExtra(PlaybackService.EXTRA_VISUALIZER_ACTIVE, active);
            startAudioServiceSafely(svc, false);
        } catch (Throwable ignored) {
        }
    }

    private void sendVisualizerRefreshToService() {
        try {
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_REFRESH_VISUALIZER);
            startAudioServiceSafely(svc, false);
        } catch (Throwable ignored) {
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == VISUALIZER_PERM_REQ_CODE) {
            try {
                SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                prefs.edit().putBoolean(PREF_VISUALIZER_PERM_ASKED, true).apply();
            } catch (Throwable ignored) {
            }
            dispatchVisualizerPermissionToWeb();
            sendVisualizerRefreshToService();
            sendSyncRequestToService();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    @Override
    protected void onStart() {
        super.onStart();
        registerSyncReceiver();
        startAndPingAudioService();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            applyRendererPriority(webView, true);
            webView.onResume();
            webView.resumeTimers();
        }
        pendingSettingsReturn = false;
        if (visualizerUiOpen) {
            sendVisualizerActiveToService(true);
        }
        sendVisualizerRefreshToService();
        dispatchVisualizerPermissionToWeb();
        sendSyncRequestToService();
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            // Safe to pause WebView because native audio runs independently inside :audio PlaybackService!
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onStop() {
        unregisterSyncReceiver();
        sendVisualizerActiveToService(false);
        if (webView != null) {
            // Allow OS to reclaim WebView memory first when user opens heavy apps, leaving :audio untouched
            applyRendererPriority(webView, false);
        }
        super.onStop();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webPageReady) {
            webView.evaluateJavascript(
                    "(function(){try{return Boolean(window.__skytunesHandleBack && window.__skytunesHandleBack());}catch(e){return false;}})()",
                    new ValueCallback<String>() {
                        @Override
                        public void onReceiveValue(String value) {
                            if ("true".equals(value)) {
                                return;
                            }
                            if (webView != null && webView.canGoBack()) {
                                webView.goBack();
                            } else {
                                moveTaskToBack(true);
                            }
                        }
                    });
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            // Keep background playback alive while user switches to other apps
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onDestroy() {
        uiHandler.removeCallbacks(splashSafetyDismissRunnable);
        unregisterSyncReceiver();
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private File getNativeStreamCacheDir() {
        File dir = new File(getCacheDir(), "skytunes-stream-cache");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private String readNativeDiskCacheStatsJson() {
        try {
            File dir = getNativeStreamCacheDir();
            File[] files = dir.listFiles();
            long totalBytes = 0L;
            int trackCount = 0;
            StringBuilder ids = new StringBuilder("[");
            if (files != null) {
                for (File f : files) {
                    if (f != null && f.isFile() && f.getName().endsWith(".audio") && f.length() > 0L) {
                        totalBytes += f.length();
                        if (trackCount > 0) ids.append(',');
                        String name = f.getName();
                        String cleanId = name.substring(0, name.length() - ".audio".length()).replace("\"", "");
                        ids.append('"').append(cleanId).append('"');
                        trackCount++;
                    }
                }
            }
            ids.append(']');
            return "{\"totalBytes\":" + totalBytes + ",\"trackCount\":" + trackCount + ",\"cachedTrackIds\":" + ids.toString() + "}";
        } catch (Throwable ignored) {
            return "{\"totalBytes\":0,\"trackCount\":0,\"cachedTrackIds\":[]}";
        }
    }

    private void clearNativeDiskCacheFiles() {
        try {
            File dir = getNativeStreamCacheDir();
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f != null && f.isFile() && (f.getName().endsWith(".audio") || f.getName().endsWith(".tmp"))) {
                        f.delete();
                    }
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private void writeNativeDiskCacheConfigFile(boolean enabled, int limitMb) {
        FileOutputStream fos = null;
        try {
            File cfg = new File(getNativeStreamCacheDir(), "config.json");
            fos = new FileOutputStream(cfg, false);
            String json = "{\"enabled\":" + enabled + ",\"limitMb\":" + limitMb + "}";
            fos.write(json.getBytes(StandardCharsets.UTF_8));
            fos.flush();
        } catch (Throwable ignored) {
        } finally {
            if (fos != null) {
                try {
                    fos.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private void postJsonToLocalServerAsync(final String path, final String jsonBody) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    String target = resolveLocalLoopbackUrl(path);
                    conn = (HttpURLConnection) new URL(target).openConnection();
                    conn.setRequestMethod("POST");
                    conn.setConnectTimeout(2500);
                    conn.setReadTimeout(3000);
                    conn.setRequestProperty("Content-Type", "application/json");
                    conn.setDoOutput(true);
                    OutputStream os = conn.getOutputStream();
                    os.write(jsonBody.getBytes(StandardCharsets.UTF_8));
                    os.flush();
                    conn.getResponseCode();
                } catch (Throwable ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }).start();
    }

    private boolean isRunningOnFireTvDevice() {
        try {
            String mfg = Build.MANUFACTURER != null ? Build.MANUFACTURER.toLowerCase(Locale.US) : "";
            String model = Build.MODEL != null ? Build.MODEL.toUpperCase(Locale.US) : "";
            String product = Build.PRODUCT != null ? Build.PRODUCT.toLowerCase(Locale.US) : "";
            if (mfg.contains("amazon") && (model.startsWith("AFT") || model.contains("FIRE") || product.contains("mantis") || product.contains("sheldon") || product.contains("kara"))) {
                return true;
            }
            if (getPackageManager().hasSystemFeature("amazon.hardware.fire_tv")) {
                return true;
            }
            UiModeManager um = (UiModeManager) getSystemService(Context.UI_MODE_SERVICE);
            if (um != null && um.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) {
                return true;
            }
            if (getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)) {
                return true;
            }
        } catch (Throwable ignored) {
        }
        return false;
    }
}
