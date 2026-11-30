package app.skytunes.android;

import android.app.Activity;
import android.app.Dialog;
import android.app.DownloadManager;
import android.app.SearchManager;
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
import android.graphics.Color;
import android.media.AudioManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.os.PowerManager;
import android.provider.Settings;
import android.speech.RecognizerIntent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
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
    private WebView webView;
    private ValueCallback<Uri[]> pendingFileCallback;
    private boolean receiversRegistered = false;
    private boolean webPageReady = false;
    private String pendingVoiceQuery = null;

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
            svc.putExtra(PlaybackService.EXTRA_SHUFFLE_MODE, shuffleMode != null ? shuffleMode : (shuffle ? "shuffle" : "off"));
            svc.putExtra(PlaybackService.EXTRA_REPEAT, repeatMode);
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
                return "{\"versionName\":\"1.5.0\",\"versionCode\":17}";
            }
        }

        @JavascriptInterface
        public void setNormalization(final boolean enabled) {
            Intent svc = new Intent(MainActivity.this, PlaybackService.class);
            svc.setAction(PlaybackService.ACTION_SET_NORMALIZATION);
            svc.putExtra(PlaybackService.EXTRA_NORMALIZATION_ENABLED, enabled);
            startAudioServiceSafely(svc, false);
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
        super.onCreate(savedInstanceState);

        setVolumeControlStream(AudioManager.STREAM_MUSIC);

        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= 21) {
            window.setStatusBarColor(Color.parseColor("#080B12"));
            window.setNavigationBarColor(Color.parseColor("#080B12"));
        }

        requestNotificationsIfNeeded();
        startAndPingAudioService();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#080B12"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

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
                final WebView popupWebView = new WebView(MainActivity.this);
                WebSettings ps = popupWebView.getSettings();
                ps.setJavaScriptEnabled(true);
                ps.setDomStorageEnabled(true);
                ps.setDatabaseEnabled(true);
                ps.setJavaScriptCanOpenWindowsAutomatically(true);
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

        setContentView(webView);
        handleIncomingIntent(getIntent());
        waitForAudioServerThenLoad();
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
                    String savedNotice = "Saved " + safeName + " to Downloads/Skytunes";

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

    private void registerSyncReceiver() {
        if (receiversRegistered) return;
        IntentFilter filter = new IntentFilter();
        filter.addAction(PlaybackService.BROADCAST_NATIVE_SNAPSHOT);
        filter.addAction(PlaybackService.BROADCAST_MEDIA_ACTION);
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                Method m = Context.class.getMethod(
                        "registerReceiver", BroadcastReceiver.class, IntentFilter.class, int.class);
                // 4 = RECEIVER_NOT_EXPORTED
                m.invoke(this, audioSyncReceiver, filter, 4);
                receiversRegistered = true;
                return;
            } catch (Throwable ignored) {
            }
        }
        registerReceiver(audioSyncReceiver, filter);
        receiversRegistered = true;
    }

    private void unregisterSyncReceiver() {
        if (!receiversRegistered) return;
        try {
            unregisterReceiver(audioSyncReceiver);
        } catch (Throwable ignored) {
        }
        receiversRegistered = false;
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
                    String verName = "1.5.0";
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

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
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
        if (webView != null) {
            // Allow OS to reclaim WebView memory first when user opens heavy apps, leaving :audio untouched
            applyRendererPriority(webView, false);
        }
        super.onStop();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            // Keep background playback alive while user switches to other apps
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onDestroy() {
        unregisterSyncReceiver();
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
