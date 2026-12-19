package app.skytunes.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.MediaMetadataRetriever;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkInfo;
import android.os.Build;
import android.os.Process;
import android.util.Log;

import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import com.yausername.youtubedl_android.YoutubeDLResponse;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import kotlin.Unit;
import kotlin.jvm.functions.Function3;

/**
 * Seal-style on-device yt-dlp + FFmpeg bridge powered by io.github.junkfood02.youtubedl-android:0.18.1.
 *
 * Strictly lazy-initialized on a background thread (NEVER called on app cold start),
 * yields CPU priority to active audio playback, supports 24h silent self-updates,
 * streams real per-song progress, and verifies playable output audio with duration > 0.
 */
final class SkytunesSealYtDlpBridge {
    private static final String TAG = "SkytunesYtDlp";
    static final String YOUTUBEDL_ANDROID_VERSION = "0.18.1";
    static final String BUNDLED_YTDLP_VERSION = "2025.11.12";

    private static final String PREFS_NAME = "skytunes_ytdlp_meta_v1";
    private static final String KEY_VERSION = "ytdlp_version";
    private static final String KEY_LAST_UPDATED_MS = "ytdlp_last_updated_ms";
    private static final String KEY_LAST_CHECK_MS = "ytdlp_last_check_ms";
    private static final String KEY_LAST_UPDATE_STATUS = "ytdlp_last_update_status";
    private static final long AUTO_UPDATE_INTERVAL_MS = 24L * 60L * 60L * 1000L;

    private static final Pattern SPEED_RE = Pattern.compile("at\\s+([\\d.]+\\s*[KMGTP]?i?B/s)", Pattern.CASE_INSENSITIVE);
    private static final Pattern ETA_RE = Pattern.compile("ETA\\s+([\\d:]+)", Pattern.CASE_INSENSITIVE);

    interface ProgressListener {
        void onProgress(double percent, String speed, String eta, String stage, String rawLine);
    }

    static final class ConvertResult {
        final File outputFile;
        final String format;
        final String mimeType;
        final String ytdlpVersion;
        final long durationMs;

        ConvertResult(File outputFile, String format, String mimeType, String ytdlpVersion, long durationMs) {
            this.outputFile = outputFile;
            this.format = format;
            this.mimeType = mimeType;
            this.ytdlpVersion = ytdlpVersion;
            this.durationMs = durationMs;
        }
    }

    static final class UpdateOutcome {
        final boolean ok;
        final boolean updated;
        final String previousVersion;
        final String currentVersion;
        final long lastUpdatedMs;
        final String message;
        final String error;

        UpdateOutcome(
                boolean ok,
                boolean updated,
                String previousVersion,
                String currentVersion,
                long lastUpdatedMs,
                String message,
                String error) {
            this.ok = ok;
            this.updated = updated;
            this.previousVersion = previousVersion;
            this.currentVersion = currentVersion;
            this.lastUpdatedMs = lastUpdatedMs;
            this.message = message;
            this.error = error;
        }
    }

    private final Context appContext;
    private final Object initLock = new Object();
    private final Object updateLock = new Object();
    private final AtomicBoolean initialized = new AtomicBoolean(false);
    private final AtomicBoolean initializing = new AtomicBoolean(false);
    private final AtomicBoolean autoUpdateRunning = new AtomicBoolean(false);
    private final ConcurrentHashMap<String, String> activeProcessIdsByJob = new ConcurrentHashMap<String, String>();
    private volatile String lastInitError = null;
    private volatile long lastInitDurationMs = 0L;

    SkytunesSealYtDlpBridge(Context context) {
        this.appContext = context != null ? context.getApplicationContext() : null;
    }

    boolean isInitialized() {
        return initialized.get();
    }

    boolean isInitializing() {
        return initializing.get();
    }

    String getLastInitError() {
        return lastInitError;
    }

    long getLastInitDurationMs() {
        return lastInitDurationMs;
    }

    private SharedPreferences getPrefs() {
        if (appContext == null) return null;
        return appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    /**
     * Reads the current yt-dlp version WITHOUT forcing heavy native extraction on cold start or Settings open.
     */
    String getCurrentVersionFast() {
        if (appContext != null) {
            try {
                String libVer = YoutubeDL.getInstance().version(appContext);
                if (libVer != null && !libVer.trim().isEmpty()) {
                    return libVer.trim();
                }
            } catch (Throwable ignored) {
            }
            SharedPreferences prefs = getPrefs();
            if (prefs != null) {
                String saved = prefs.getString(KEY_VERSION, "");
                if (saved != null && !saved.trim().isEmpty()) {
                    return saved.trim();
                }
            }
        }
        return BUNDLED_YTDLP_VERSION;
    }

    long getLastUpdatedMs() {
        SharedPreferences prefs = getPrefs();
        return prefs != null ? prefs.getLong(KEY_LAST_UPDATED_MS, 0L) : 0L;
    }

    long getLastCheckMs() {
        SharedPreferences prefs = getPrefs();
        return prefs != null ? prefs.getLong(KEY_LAST_CHECK_MS, 0L) : 0L;
    }

    String getLastUpdateStatus() {
        SharedPreferences prefs = getPrefs();
        return prefs != null ? prefs.getString(KEY_LAST_UPDATE_STATUS, "bundled") : "bundled";
    }

    /**
     * Lazily initializes bundled Python + yt-dlp + FFmpeg on the calling background thread.
     * Never invoke on the main/UI thread or during app startup.
     */
    boolean ensureInitialized() {
        if (initialized.get()) return true;
        if (appContext == null) {
            lastInitError = "Android application context unavailable";
            return false;
        }
        synchronized (initLock) {
            if (initialized.get()) return true;
            initializing.set(true);
            long started = System.currentTimeMillis();
            try {
                try {
                    Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND);
                } catch (Throwable ignored) {
                }
                YoutubeDL.getInstance().init(appContext);
                FFmpeg.getInstance().init(appContext);
                lastInitDurationMs = Math.max(1L, System.currentTimeMillis() - started);
                lastInitError = null;
                initialized.set(true);
                String activeVer = getCurrentVersionFast();
                SharedPreferences prefs = getPrefs();
                if (prefs != null) {
                    prefs.edit().putString(KEY_VERSION, activeVer).apply();
                }
                Log.i(TAG, "Lazy yt-dlp + FFmpeg init succeeded in " + lastInitDurationMs
                        + "ms (yt-dlp=" + activeVer + ", youtubedl-android=" + YOUTUBEDL_ANDROID_VERSION + ")");
                return true;
            } catch (Throwable err) {
                lastInitError = err.getMessage() != null ? err.getMessage() : err.getClass().getSimpleName();
                Log.e(TAG, "Lazy yt-dlp + FFmpeg init failed: " + lastInitError, err);
                return false;
            } finally {
                initializing.set(false);
            }
        }
    }

    /**
     * Triggers lazy init + optional 24h silent auto-update on a low-priority daemon thread.
     * Safe to invoke when the user first opens Convert/Downloads.
     */
    void triggerLazyInitAndAutoUpdateAsync(final boolean openedConvertScreen) {
        Thread t = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND);
                } catch (Throwable ignored) {
                }
                boolean ok = ensureInitialized();
                if (ok) {
                    maybeAutoUpdateIfDue(openedConvertScreen);
                }
            }
        }, "SkytunesYtDlpLazyInit");
        t.setDaemon(true);
        t.start();
    }

    private boolean isWifiConnected() {
        if (appContext == null) return false;
        try {
            ConnectivityManager cm = (ConnectivityManager) appContext.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= 23) {
                Network active = cm.getActiveNetwork();
                if (active == null) return false;
                NetworkCapabilities caps = cm.getNetworkCapabilities(active);
                if (caps == null) return false;
                return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                        || caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET);
            } else {
                NetworkInfo info = cm.getActiveNetworkInfo();
                return info != null && info.isConnected() && info.getType() == ConnectivityManager.TYPE_WIFI;
            }
        } catch (Throwable ignored) {
            return false;
        }
    }

    private boolean isOnline() {
        if (appContext == null) return false;
        try {
            ConnectivityManager cm = (ConnectivityManager) appContext.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            NetworkInfo info = cm.getActiveNetworkInfo();
            return info != null && info.isConnected();
        } catch (Throwable ignored) {
            return true;
        }
    }

    /**
     * Seal-style silent 24h auto-update. Runs at most once every 24h, only on Wi-Fi or when Convert opens.
     * Never blocks startup or playback; silent on network/GitHub errors.
     */
    void maybeAutoUpdateIfDue(final boolean openedConvertScreen) {
        if (appContext == null) return;
        long now = System.currentTimeMillis();
        long lastCheck = getLastCheckMs();
        if (lastCheck > 0L && (now - lastCheck) < AUTO_UPDATE_INTERVAL_MS) {
            return;
        }
        if (!isOnline()) {
            Log.i(TAG, "Skipping 24h yt-dlp auto-update check (offline)");
            return;
        }
        if (!openedConvertScreen && !isWifiConnected()) {
            Log.i(TAG, "Deferring 24h yt-dlp auto-update check until Wi-Fi or Convert open");
            return;
        }
        if (!autoUpdateRunning.compareAndSet(false, true)) {
            return;
        }
        try {
            UpdateOutcome outcome = runUpdateInternal(true);
            if (outcome.ok) {
                Log.i(TAG, "Auto-update check complete: " + outcome.message);
            } else {
                Log.w(TAG, "Auto-update check skipped/failed silently (keeping v"
                        + outcome.currentVersion + "): " + outcome.error);
            }
        } finally {
            autoUpdateRunning.set(false);
        }
    }

    /**
     * Manual "Update now" entry point from Settings or Convert.
     */
    UpdateOutcome runManualUpdate() {
        return runUpdateInternal(false);
    }

    private UpdateOutcome runUpdateInternal(boolean isSilentAuto) {
        synchronized (updateLock) {
            try {
                Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND);
            } catch (Throwable ignored) {
            }
            String prevVer = getCurrentVersionFast();
            if (!ensureInitialized()) {
                String err = lastInitError != null ? lastInitError : "yt-dlp engine failed to initialize";
                return new UpdateOutcome(false, false, prevVer, prevVer, getLastUpdatedMs(),
                        "Could not initialize yt-dlp engine.", err);
            }
            prevVer = getCurrentVersionFast();
            long now = System.currentTimeMillis();
            SharedPreferences prefs = getPrefs();
            if (prefs != null) {
                prefs.edit().putLong(KEY_LAST_CHECK_MS, now).apply();
            }
            try {
                YoutubeDL.UpdateStatus status = YoutubeDL.getInstance()
                        .updateYoutubeDL(appContext, YoutubeDL.UpdateChannel._STABLE);
                String afterVer = getCurrentVersionFast();
                boolean didUpdate = status == YoutubeDL.UpdateStatus.DONE || !afterVer.equals(prevVer);
                long updatedAt = didUpdate ? now : (getLastUpdatedMs() > 0L ? getLastUpdatedMs() : now);
                if (prefs != null) {
                    SharedPreferences.Editor ed = prefs.edit();
                    ed.putString(KEY_VERSION, afterVer);
                    ed.putLong(KEY_LAST_CHECK_MS, now);
                    if (didUpdate || getLastUpdatedMs() == 0L) {
                        ed.putLong(KEY_LAST_UPDATED_MS, updatedAt);
                    }
                    ed.putString(KEY_LAST_UPDATE_STATUS, didUpdate ? "updated" : "up-to-date");
                    ed.apply();
                }
                String msg = didUpdate
                        ? ("Updated yt-dlp from " + prevVer + " to " + afterVer + ".")
                        : ("yt-dlp " + afterVer + " is already up to date.");
                return new UpdateOutcome(true, didUpdate, prevVer, afterVer, updatedAt, msg, null);
            } catch (Throwable err) {
                String reason = err.getMessage() != null && !err.getMessage().trim().isEmpty()
                        ? err.getMessage().trim()
                        : "Could not reach GitHub releases for yt-dlp update";
                if (prefs != null) {
                    prefs.edit().putString(KEY_LAST_UPDATE_STATUS, isSilentAuto ? "auto-failed" : "failed").apply();
                }
                return new UpdateOutcome(
                        false,
                        false,
                        prevVer,
                        prevVer,
                        getLastUpdatedMs(),
                        "Update failed (kept yt-dlp " + prevVer + ").",
                        reason);
            }
        }
    }

    void cancelJobProcess(String jobId) {
        if (jobId == null) return;
        String pid = activeProcessIdsByJob.remove(jobId);
        if (pid != null && initialized.get()) {
            try {
                YoutubeDL.getInstance().destroyProcessById(pid);
            } catch (Throwable ignored) {
            }
        }
    }

    /**
     * Inspects a YouTube song or playlist URL in playlist order using yt-dlp --flat-playlist --dump-single-json.
     * Returns null if yt-dlp cannot inspect (so caller can fall back cleanly).
     */
    JSONObject inspectUrl(String url, String cookiesRaw, int maxEntries) {
        if (!ensureInitialized()) return null;
        File cookieFile = null;
        try {
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND);
            YoutubeDLRequest req = new YoutubeDLRequest(url);
            req.addOption("--dump-single-json");
            req.addOption("--flat-playlist");
            req.addOption("--no-warnings");
            req.addOption("--skip-download");
            req.addOption("--playlist-end", Math.max(1, maxEntries));
            req.addOption("--socket-timeout", 15);
            if (cookiesRaw != null && !cookiesRaw.trim().isEmpty()) {
                cookieFile = writeTempCookieFileIfNetscape(cookiesRaw);
                if (cookieFile != null) {
                    req.addOption("--cookies", cookieFile.getAbsolutePath());
                } else {
                    req.addOption("--add-header", "Cookie:" + cookiesRaw.trim());
                }
            }

            YoutubeDLResponse resp = YoutubeDL.getInstance().execute(req, "inspect-" + System.nanoTime());
            String stdout = resp != null && resp.getOut() != null ? resp.getOut().trim() : "";
            if (stdout.isEmpty()) return null;
            int jsonStart = stdout.indexOf('{');
            if (jsonStart < 0) return null;
            JSONObject raw = new JSONObject(stdout.substring(jsonStart));

            JSONArray outEntries = new JSONArray();
            JSONArray rawEntries = raw.optJSONArray("entries");
            boolean isPlaylist = rawEntries != null && rawEntries.length() > 0;
            String title = raw.optString("title", isPlaylist ? "YouTube Playlist" : "YouTube Track");

            if (isPlaylist) {
                int idx = 0;
                for (int i = 0; i < rawEntries.length() && idx < maxEntries; i++) {
                    JSONObject e = rawEntries.optJSONObject(i);
                    if (e == null) continue;
                    String id = e.optString("id", "").trim();
                    String eUrl = e.optString("url", "").trim();
                    if (eUrl.isEmpty() && !id.isEmpty()) {
                        eUrl = "https://www.youtube.com/watch?v=" + id;
                    } else if (!eUrl.startsWith("http") && !id.isEmpty()) {
                        eUrl = "https://www.youtube.com/watch?v=" + id;
                    }
                    if (eUrl.isEmpty()) continue;
                    String eTitle = e.optString("title", "").trim();
                    if (eTitle.isEmpty() || "[Deleted video]".equals(eTitle) || "[Private video]".equals(eTitle)) {
                        eTitle = "Track " + (idx + 1);
                    }
                    idx++;
                    JSONObject item = new JSONObject();
                    item.put("index", idx);
                    item.put("title", eTitle);
                    item.put("url", eUrl);
                    double dur = e.optDouble("duration", 0);
                    if (dur > 0) item.put("durationSec", dur);
                    item.put("status", "queued");
                    item.put("percent", 0);
                    item.put("speed", "0 B/s");
                    item.put("eta", "--:--");
                    outEntries.put(item);
                }
            } else {
                String id = raw.optString("id", "").trim();
                String webpage = raw.optString("webpage_url", url);
                if (webpage == null || webpage.isEmpty()) {
                    webpage = !id.isEmpty() ? ("https://www.youtube.com/watch?v=" + id) : url;
                }
                JSONObject item = new JSONObject();
                item.put("index", 1);
                item.put("title", title);
                item.put("url", webpage);
                double dur = raw.optDouble("duration", 0);
                if (dur > 0) item.put("durationSec", dur);
                item.put("status", "queued");
                item.put("percent", 0);
                item.put("speed", "0 B/s");
                item.put("eta", "--:--");
                outEntries.put(item);
            }

            if (outEntries.length() == 0) return null;
            JSONObject result = new JSONObject();
            result.put("title", title);
            result.put("isPlaylist", isPlaylist);
            result.put("entries", outEntries);
            result.put("engine", "yt-dlp");
            result.put("ytdlpVersion", getCurrentVersionFast());
            return result;
        } catch (Throwable err) {
            Log.w(TAG, "yt-dlp inspect failed for " + url + ": " + err.getMessage());
            return null;
        } finally {
            if (cookieFile != null && cookieFile.exists()) {
                cookieFile.delete();
            }
        }
    }

    /**
     * Converts a single track via bundled yt-dlp + FFmpeg on a background-priority thread.
     * Retries once without thumbnail embedding if thumbnail postprocessing fails.
     * Verifies output file exists, is non-empty, and has real audio duration > 0 via MediaMetadataRetriever.
     */
    ConvertResult convertSingleTrack(
            final String jobId,
            final int trackIndex,
            final String url,
            final File workDir,
            final String requestedFormat,
            final String bitrateKbps,
            final boolean embedMetadata,
            final boolean normalizeAudio,
            final String cookiesRaw,
            final ProgressListener listener) throws Exception {

        if (!ensureInitialized()) {
            throw new IOException("yt-dlp engine failed to initialize: " + (lastInitError != null ? lastInitError : "unknown error"));
        }

        try {
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND);
        } catch (Throwable ignored) {
        }

        final String ytdlpVer = getCurrentVersionFast();
        final String fmt = normalizeFormat(requestedFormat);
        final String kbps = normalizeBitrate(bitrateKbps);
        final File trackDir = new File(workDir, String.format(Locale.US, "ytdlp_%03d", trackIndex));
        if (!trackDir.exists()) trackDir.mkdirs();

        // Try with artwork embedding first (when metadata enabled), then retry once without thumbnail embed if needed
        boolean[] thumbAttempts = (embedMetadata && supportsEmbeddedThumbnail(fmt))
                ? new boolean[]{true, false}
                : new boolean[]{false};

        Throwable lastError = null;
        for (int attempt = 0; attempt < thumbAttempts.length; attempt++) {
            boolean tryThumb = thumbAttempts[attempt];
            cleanDirectory(trackDir);
            File cookieFile = null;
            final String processId = "job-" + jobId + "-t" + trackIndex + "-a" + attempt;
            activeProcessIdsByJob.put(jobId, processId);

            try {
                YoutubeDLRequest req = new YoutubeDLRequest(url);
                req.addOption("--no-playlist");
                req.addOption("--newline");
                req.addOption("--no-warnings");
                req.addOption("--no-part");
                req.addOption("--retries", 2);
                req.addOption("--fragment-retries", 2);
                req.addOption("--socket-timeout", 20);
                req.addOption("-x");
                req.addOption("--audio-format", fmt);
                if (!"flac".equals(fmt) && !"wav".equals(fmt)) {
                    req.addOption("--audio-quality", kbps + "K");
                } else {
                    req.addOption("--audio-quality", "0");
                }
                if (embedMetadata) {
                    req.addOption("--embed-metadata");
                    if (tryThumb) {
                        req.addOption("--embed-thumbnail");
                        req.addOption("--convert-thumbnails", "jpg");
                    }
                }
                if (normalizeAudio) {
                    req.addOption("--postprocessor-args", "ExtractAudio:-af loudnorm=I=-14:TP=-1.5:LRA=11");
                }
                if (cookiesRaw != null && !cookiesRaw.trim().isEmpty()) {
                    cookieFile = writeTempCookieFileIfNetscape(cookiesRaw);
                    if (cookieFile != null) {
                        req.addOption("--cookies", cookieFile.getAbsolutePath());
                    } else {
                        req.addOption("--add-header", "Cookie:" + cookiesRaw.trim());
                    }
                }
                String outTemplate = new File(trackDir, String.format(Locale.US, "%03d_audio.%%(ext)s", trackIndex)).getAbsolutePath();
                req.addOption("-o", outTemplate);

                YoutubeDL.getInstance().execute(req, processId, new Function3<Float, Long, String, Unit>() {
                    @Override
                    public Unit invoke(Float progress, Long etaInSeconds, String line) {
                        double pct = progress != null && progress >= 0f ? Math.min(100.0, progress.doubleValue()) : -1.0;
                        String rawLine = line != null ? line : "";
                        String stage = (rawLine.contains("[ExtractAudio]") || rawLine.contains("[Metadata]")
                                || rawLine.contains("[EmbedThumbnail]") || rawLine.contains("[ffmpeg]"))
                                ? "converting"
                                : "downloading";
                        String speed = extractSpeed(rawLine);
                        String eta = formatEta(etaInSeconds, rawLine);
                        if (listener != null) {
                            listener.onProgress(pct, speed, eta, stage, rawLine);
                        }
                        return Unit.INSTANCE;
                    }
                });

                File outputFile = findConvertedAudioFile(trackDir, fmt);
                if (outputFile == null || !outputFile.exists()) {
                    throw new IOException("yt-dlp finished without creating an audio file.");
                }
                long durationMs = verifyPlayableAudioDurationMs(outputFile);
                if (durationMs <= 0L) {
                    outputFile.delete();
                    throw new IOException("Converted audio file failed playback verification (duration is 0s or unreadable).");
                }
                String actualExt = getExtensionLower(outputFile.getName(), fmt);
                return new ConvertResult(outputFile, actualExt, mimeForExt(actualExt), ytdlpVer, durationMs);
            } catch (YoutubeDL.CanceledException cancelled) {
                throw cancelled;
            } catch (Throwable err) {
                lastError = err;
                String msg = err.getMessage() != null ? err.getMessage() : "";
                if (attempt + 1 < thumbAttempts.length
                        && (msg.toLowerCase(Locale.US).contains("thumbnail")
                        || msg.toLowerCase(Locale.US).contains("mutagen")
                        || msg.toLowerCase(Locale.US).contains("atomicparsley")
                        || msg.toLowerCase(Locale.US).contains("postprocessing"))) {
                    Log.w(TAG, "yt-dlp thumbnail embed failed, retrying cleanly without thumbnail: " + msg);
                    continue;
                }
                break;
            } finally {
                activeProcessIdsByJob.remove(jobId, processId);
                if (cookieFile != null && cookieFile.exists()) {
                    cookieFile.delete();
                }
            }
        }

        if (lastError instanceof Exception) {
            throw new IOException(humanizeYtDlpError(lastError.getMessage()), lastError);
        }
        throw new IOException(humanizeYtDlpError(lastError != null ? lastError.getMessage() : "yt-dlp conversion failed"));
    }

    /**
     * Verifies an audio file exists, is >= 4KB, and decodes a real positive duration via MediaMetadataRetriever.
     * Returns duration in milliseconds (> 0) if playable, or -1 if invalid/unplayable.
     */
    static long verifyPlayableAudioDurationMs(File file) {
        if (file == null || !file.exists() || file.length() < 4096L) {
            return -1L;
        }
        MediaMetadataRetriever mmr = new MediaMetadataRetriever();
        try {
            mmr.setDataSource(file.getAbsolutePath());
            String durStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            if (durStr == null || durStr.trim().isEmpty()) {
                return -1L;
            }
            long durMs = Long.parseLong(durStr.trim());
            return durMs > 0L ? durMs : -1L;
        } catch (Throwable err) {
            Log.w(TAG, "MediaMetadataRetriever failed for " + file.getName() + ": " + err.getMessage());
            return -1L;
        } finally {
            try {
                mmr.release();
            } catch (Throwable ignored) {
            }
        }
    }

    static String humanizeYtDlpError(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return "yt-dlp could not download or convert this track.";
        }
        String lower = raw.toLowerCase(Locale.US);
        if (lower.contains("private video")) {
            return "This YouTube video is private and cannot be downloaded.";
        }
        if (lower.contains("video unavailable") || lower.contains("this video is unavailable")) {
            return "This YouTube video is unavailable or has been removed.";
        }
        if (lower.contains("age-restricted") || lower.contains("confirm your age")) {
            return "This video is age-restricted on YouTube.";
        }
        if (lower.contains("sign in to confirm") || lower.contains("not a bot")) {
            return "YouTube requested sign-in verification for this video (optional cookies may be needed).";
        }
        if (lower.contains("copyright") || lower.contains("blocked it")) {
            return "This video is blocked or removed due to copyright restrictions.";
        }
        if (lower.contains("not a valid url") || lower.contains("unsupported url")) {
            return "That link is not a valid or supported audio URL.";
        }
        if (lower.contains("unable to download webpage") || lower.contains("getaddrinfo") || lower.contains("timed out")) {
            return "Network error while contacting YouTube. Check your internet connection.";
        }
        // Trim noisy stack/traceback lines to one clean plain-English line
        String[] lines = raw.split("\\r?\\n");
        for (int i = lines.length - 1; i >= 0; i--) {
            String l = lines[i].trim();
            if (l.startsWith("ERROR:")) {
                return l.substring("ERROR:".length()).trim();
            }
        }
        String trimmed = raw.trim().replaceAll("\\s+", " ");
        return trimmed.length() > 180 ? trimmed.substring(0, 180) + "..." : trimmed;
    }

    private File writeTempCookieFileIfNetscape(String rawCookies) {
        if (rawCookies == null || appContext == null) return null;
        if (!rawCookies.contains("\t") && !rawCookies.contains("# Netscape")) {
            return null;
        }
        try {
            File f = File.createTempFile("skytunes_ck_", ".txt", appContext.getCacheDir());
            FileOutputStream fos = new FileOutputStream(f);
            try {
                fos.write(rawCookies.getBytes(StandardCharsets.UTF_8));
                fos.flush();
            } finally {
                fos.close();
            }
            return f;
        } catch (Throwable ignored) {
            return null;
        }
    }

    private static boolean supportsEmbeddedThumbnail(String fmt) {
        return "mp3".equals(fmt) || "m4a".equals(fmt) || "opus".equals(fmt) || "flac".equals(fmt);
    }

    private static String normalizeFormat(String fmt) {
        if (fmt == null) return "mp3";
        String f = fmt.trim().toLowerCase(Locale.US);
        if ("mp3".equals(f) || "m4a".equals(f) || "flac".equals(f) || "opus".equals(f) || "wav".equals(f)) {
            return f;
        }
        return "mp3";
    }

    private static String normalizeBitrate(String br) {
        if (br == null) return "320";
        String b = br.trim();
        if ("320".equals(b) || "256".equals(b) || "192".equals(b) || "128".equals(b)) {
            return b;
        }
        return "320";
    }

    private static File findConvertedAudioFile(File dir, String expectedExt) {
        File[] files = dir.listFiles();
        if (files == null) return null;
        List<File> audioFiles = new ArrayList<File>();
        for (File f : files) {
            if (!f.isFile() || f.length() < 1024L) continue;
            String name = f.getName().toLowerCase(Locale.US);
            if (name.endsWith(".jpg") || name.endsWith(".jpeg") || name.endsWith(".png")
                    || name.endsWith(".webp") || name.endsWith(".part") || name.endsWith(".ytdl")
                    || name.endsWith(".json")) {
                continue;
            }
            if (name.endsWith("." + expectedExt)) {
                return f;
            }
            if (name.endsWith(".mp3") || name.endsWith(".m4a") || name.endsWith(".opus")
                    || name.endsWith(".ogg") || name.endsWith(".flac") || name.endsWith(".wav")
                    || name.endsWith(".webm") || name.endsWith(".aac")) {
                audioFiles.add(f);
            }
        }
        return audioFiles.isEmpty() ? null : audioFiles.get(0);
    }

    private static void cleanDirectory(File dir) {
        if (dir == null || !dir.exists()) return;
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) {
                cleanDirectory(f);
            }
            f.delete();
        }
    }

    private static String extractSpeed(String line) {
        if (line == null || line.isEmpty()) return "";
        Matcher m = SPEED_RE.matcher(line);
        if (m.find()) {
            return m.group(1).replaceAll("\\s+", "");
        }
        return "";
    }

    private static String formatEta(Long etaSeconds, String line) {
        if (etaSeconds != null && etaSeconds >= 0L && etaSeconds < 86400L) {
            long mins = etaSeconds / 60L;
            long secs = etaSeconds % 60L;
            return String.format(Locale.US, "%02d:%02d", mins, secs);
        }
        if (line != null && !line.isEmpty()) {
            Matcher m = ETA_RE.matcher(line);
            if (m.find()) {
                return m.group(1);
            }
        }
        return "--:--";
    }

    private static String getExtensionLower(String name, String fallback) {
        if (name != null) {
            int dot = name.lastIndexOf('.');
            if (dot >= 0 && dot + 1 < name.length()) {
                return name.substring(dot + 1).toLowerCase(Locale.US);
            }
        }
        return fallback;
    }

    private static String mimeForExt(String ext) {
        if ("mp3".equals(ext)) return "audio/mpeg";
        if ("m4a".equals(ext) || "aac".equals(ext)) return "audio/mp4";
        if ("flac".equals(ext)) return "audio/flac";
        if ("wav".equals(ext)) return "audio/wav";
        if ("opus".equals(ext) || "ogg".equals(ext)) return "audio/ogg";
        if ("webm".equals(ext)) return "audio/webm";
        return "audio/mpeg";
    }
}
