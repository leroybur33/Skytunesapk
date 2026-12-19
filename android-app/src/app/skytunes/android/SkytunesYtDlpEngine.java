package app.skytunes.android;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

public class SkytunesYtDlpEngine {
    private static final String TAG = "SkytunesConverter";
    private static final String CONFIG_FILE = "skytunes_converter_config.json";
    private static final String COOKIE_ENC_FILE = "skytunes_cookies.enc";
    private static final String COOKIE_KEY_FILE = "skytunes_cookie.key";
    private static final String COOKIE_KEYSTORE_ALIAS = "skytunes_cookie_aes_key_v1";
    private static final String SERVER_CFG_ENC_FILE = "skytunes_converter_endpoint.enc";
    private static final String SERVER_CFG_KEY_FILE = "skytunes_converter_endpoint.key";
    private static final String SERVER_CFG_KEYSTORE_ALIAS = "skytunes_converter_endpoint_aes_v1";
    private static final String DEFAULT_ENGINE_VERSION = "3.1.0";
    private static final String DEFAULT_WEB_VERSION = "2.20261020.01.00";
    private static final int MAX_PLAYLIST_ENTRIES = 350;
    private static final long CONVERTER_CHUNK_SIZE_BYTES = 2L * 1024L * 1024L;
    private static final int MAX_CDN_403_RETRIES = 3;
    private static final int SERVER_CONSECUTIVE_FAILURE_LIMIT = 3;
    private static final int SERVER_CONNECT_TIMEOUT_MS = 5000;
    private static final int SERVER_READ_TIMEOUT_MS = 8000;
    private static final long SERVER_START_TIMEOUT_MS = 10000L;
    private static final long SERVER_STALL_TIMEOUT_MS = 12000L;
    private static final long SERVER_OVERALL_TIMEOUT_MS = 45000L;
    private static final long MIN_VERIFIED_AUDIO_BYTES = 4096L;
    private static final String ANDROID_VR_UA =
            "com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
    private static final String WEB_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

    private static final Pattern VIDEO_ID_RE = Pattern.compile("^[a-zA-Z0-9_-]{11}$");
    private static final Pattern PLAYLIST_ID_RE = Pattern.compile("^[a-zA-Z0-9_-]{8,128}$");

    private static final class PausedByUserException extends IOException {
        PausedByUserException() {
            super("Paused by user");
        }
    }

    private static final class ClientProfile {
        final String profileKey;
        final String clientName;
        final String clientId;
        final String clientVersion;
        final String userAgent;
        final String deviceMake;
        final String deviceModel;
        final String osName;
        final String osVersion;
        final int androidSdkVersion;
        final boolean isThirdPartyEmbed;

        ClientProfile(
                String profileKey,
                String clientName,
                String clientId,
                String clientVersion,
                String userAgent,
                String deviceMake,
                String deviceModel,
                String osName,
                String osVersion,
                int androidSdkVersion,
                boolean isThirdPartyEmbed) {
            this.profileKey = profileKey;
            this.clientName = clientName;
            this.clientId = clientId;
            this.clientVersion = clientVersion;
            this.userAgent = userAgent;
            this.deviceMake = deviceMake;
            this.deviceModel = deviceModel;
            this.osName = osName;
            this.osVersion = osVersion;
            this.androidSdkVersion = androidSdkVersion;
            this.isThirdPartyEmbed = isThirdPartyEmbed;
        }
    }

    private static final class AudioStreamCandidate {
        final String url;
        final String mimeType;
        final String userAgent;
        final String referer;
        final String origin;
        final String clientType;
        final int bitrate;
        final boolean isMp3Audio;
        final boolean isMp4Audio;
        final boolean isWebmOpus;

        AudioStreamCandidate(
                String url,
                String mimeType,
                String userAgent,
                String referer,
                String origin,
                String clientType,
                int bitrate) {
            this.url = url;
            this.mimeType = mimeType == null ? "audio/mp4" : mimeType;
            this.userAgent = userAgent;
            this.referer = referer;
            this.origin = origin;
            this.clientType = clientType == null ? "DIRECT" : clientType;
            this.bitrate = bitrate;
            String lower = this.mimeType.toLowerCase(Locale.US);
            this.isMp3Audio = lower.contains("audio/mpeg") || lower.contains("mp3");
            this.isMp4Audio = lower.contains("audio/mp4") || lower.contains("mp4a");
            this.isWebmOpus = lower.contains("opus") || lower.contains("webm");
        }
    }

    private static final class TrackEntry {
        int index;
        String title;
        String url;
        String videoId;
        double durationSec;
        String status = "queued";
        double percent = 0;
        String speed = "0 B/s";
        String eta = "--:--";
        String downloadReadyUrl;
        String driveFileId;
        String driveWebLink;
        String fileName;
        String actualFormat;
        boolean autoSaved = false;
        String pathUsed;
        String engineUsed;
        String engineVersion;
        String primaryFailureReason;
        long durationMs = 0L;
        String serverFailureReason;
        boolean alreadyDownloaded = false;
        String error;

        JSONObject toJson() throws Exception {
            JSONObject o = new JSONObject();
            o.put("index", index);
            o.put("title", title);
            o.put("url", url);
            if (durationSec > 0) o.put("durationSec", durationSec);
            o.put("status", status);
            o.put("percent", percent);
            o.put("speed", speed);
            o.put("eta", eta);
            if (downloadReadyUrl != null) o.put("downloadReadyUrl", downloadReadyUrl);
            if (driveFileId != null) o.put("driveFileId", driveFileId);
            if (driveWebLink != null) o.put("driveWebLink", driveWebLink);
            if (fileName != null) o.put("fileName", fileName);
            if (actualFormat != null) o.put("actualFormat", actualFormat);
            if (autoSaved) o.put("autoSaved", true);
            if (pathUsed != null) o.put("pathUsed", pathUsed);
            if (engineUsed != null) o.put("engineUsed", engineUsed);
            if (engineVersion != null) o.put("engineVersion", engineVersion);
            if (primaryFailureReason != null) o.put("primaryFailureReason", primaryFailureReason);
            if (durationMs > 0L) o.put("durationMs", durationMs);
            if (serverFailureReason != null) o.put("serverFailureReason", serverFailureReason);
            if (alreadyDownloaded) o.put("alreadyDownloaded", true);
            if (error != null) o.put("error", error);
            return o;
        }
    }

    private static final class ReadyFile {
        final File file;
        final String fileName;
        final String mimeType;

        ReadyFile(File file, String fileName, String mimeType) {
            this.file = file;
            this.fileName = fileName;
            this.mimeType = mimeType;
        }
    }

    private static final class BatchJob {
        final String jobId;
        final String sourceUrl;
        final String format;
        final String bitrate;
        final String destination;
        final String targetFolderId;
        final String targetFolderName;
        final boolean embedMetadata;
        final boolean normalizeAudio;
        final String accessToken;
        final String cookies;
        final File workDir;
        final Set<String> existingFileNames = new HashSet<String>();

        volatile String status = "resolving";
        volatile int overallPercent = 0;
        volatile String currentSpeed = "0 B/s";
        volatile String stageLabel = "Initializing extractor...";
        volatile String error = null;
        volatile boolean cancelled = false;
        volatile boolean paused = false;
        volatile int currentIndex = 0;
        volatile int consecutiveServerFailures = 0;
        volatile boolean phoneOnlyRemainder = false;
        volatile String circuitBreakerNote = null;
        volatile boolean serverConfigured = false;

        final List<TrackEntry> items = new ArrayList<TrackEntry>();
        final ConcurrentHashMap<Integer, ReadyFile> filesByIndex = new ConcurrentHashMap<Integer, ReadyFile>();
        final CopyOnWriteArrayList<OutputStream> sseClients = new CopyOnWriteArrayList<OutputStream>();

        BatchJob(
                String jobId,
                String sourceUrl,
                String format,
                String bitrate,
                String destination,
                String targetFolderId,
                String targetFolderName,
                boolean embedMetadata,
                boolean normalizeAudio,
                String accessToken,
                String cookies,
                File workDir) {
            this.jobId = jobId;
            this.sourceUrl = sourceUrl;
            this.format = format;
            this.bitrate = bitrate;
            this.destination = destination;
            this.targetFolderId = targetFolderId;
            this.targetFolderName = targetFolderName;
            this.embedMetadata = embedMetadata;
            this.normalizeAudio = normalizeAudio;
            this.accessToken = accessToken;
            this.cookies = cookies;
            this.workDir = workDir;
        }

        synchronized String toJsonString() {
            try {
                JSONObject o = new JSONObject();
                o.put("jobId", jobId);
                o.put("sourceUrl", sourceUrl);
                o.put("format", format);
                o.put("bitrate", bitrate);
                o.put("destination", destination);
                if (targetFolderId != null && !targetFolderId.isEmpty()) o.put("targetFolderId", targetFolderId);
                if (targetFolderName != null && !targetFolderName.isEmpty()) o.put("targetFolderName", targetFolderName);
                o.put("status", status);
                o.put("overallPercent", overallPercent);
                o.put("currentSpeed", currentSpeed);
                o.put("stageLabel", stageLabel);
                o.put("currentIndex", currentIndex);
                o.put("consecutiveServerFailures", consecutiveServerFailures);
                o.put("phoneOnlyRemainder", phoneOnlyRemainder);
                o.put("serverConfigured", serverConfigured);
                if (circuitBreakerNote != null && !circuitBreakerNote.isEmpty()) {
                    o.put("circuitBreakerNote", circuitBreakerNote);
                }
                if (error != null) o.put("error", error);
                JSONArray arr = new JSONArray();
                for (TrackEntry t : items) {
                    arr.put(t.toJson());
                }
                o.put("items", arr);
                return o.toString();
            } catch (Throwable err) {
                return "{\"jobId\":\"" + jobId + "\",\"status\":\"error\",\"items\":[]}";
            }
        }
    }

    private final Context context;
    private final SkytunesSealYtDlpBridge sealBridge;
    private final ExecutorService workerPool = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, BatchJob> activeJobs = new ConcurrentHashMap<String, BatchJob>();
    private final Object configLock = new Object();

    public SkytunesYtDlpEngine(Context context) {
        this.context = context != null ? context.getApplicationContext() : null;
        // Strictly lazy: constructing SkytunesSealYtDlpBridge does NOT extract Python/FFmpeg or block startup.
        this.sealBridge = new SkytunesSealYtDlpBridge(this.context);
    }

    public boolean isCustomRelayReachable() {
        String relay = getConfiguredRelayUrl();
        if (relay.isEmpty()) return false;
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL(relay + "/api/converter/version").openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(SERVER_CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(SERVER_CONNECT_TIMEOUT_MS);
            int code = conn.getResponseCode();
            String ct = conn.getContentType();
            conn.disconnect();
            return code >= 200 && code < 300 && ct != null && ct.toLowerCase(Locale.US).contains("application/json");
        } catch (Throwable ignored) {
            return false;
        }
    }

    public String getConfiguredRelayUrl() {
        String[] enc = loadEncryptedServerConfigJava();
        if (enc[0] != null && !enc[0].isEmpty()) {
            return enc[0];
        }
        JSONObject cfg = readConfig();
        return cfg.optString("relayUrl", "").trim().replaceAll("/+$", "");
    }

    private static String stripConverterPrefix(String path) {
        if (path == null) return "";
        if (path.startsWith("/api/converter/")) {
            return path.substring("/api/converter".length());
        }
        if (path.startsWith("/api/ytdlp/")) {
            return path.substring("/api/ytdlp".length());
        }
        return path;
    }

    public boolean handleRequest(
            OutputStream out,
            String method,
            String path,
            String fullPath,
            Map<String, String> headers,
            byte[] body) throws IOException {

        String subPath = stripConverterPrefix(path);

        if ("/server-config".equals(subPath)) {
            handleServerConfig(out, method, body);
            return true;
        }
        if ("/server-test".equals(subPath) && "POST".equals(method)) {
            handleServerTest(out, body);
            return true;
        }
        if ("/relay".equals(subPath) && "POST".equals(method)) {
            handleSetRelay(out, body);
            return true;
        }
        if ("/init".equals(subPath) && ("POST".equals(method) || "GET".equals(method))) {
            handleLazyInit(out);
            return true;
        }
        if ("/version".equals(subPath) && "GET".equals(method)) {
            handleVersion(out);
            return true;
        }
        if ("/update".equals(subPath) && "POST".equals(method)) {
            handleUpdate(out);
            return true;
        }
        if ("/inspect".equals(subPath) && "POST".equals(method)) {
            handleInspect(out, body);
            return true;
        }
        if ("/jobs".equals(subPath) && "POST".equals(method)) {
            handleCreateJob(out, headers, body);
            return true;
        }
        if ("/upload".equals(subPath) && "POST".equals(method)) {
            handleUploadLocalFile(out, headers, body);
            return true;
        }
        if (subPath.startsWith("/jobs/")) {
            String rest = subPath.substring("/jobs/".length());
            if (rest.endsWith("/events") && "GET".equals(method)) {
                String jobId = rest.substring(0, rest.length() - "/events".length());
                handleJobEvents(out, jobId);
                return true;
            }
            if (rest.endsWith("/pause") && "POST".equals(method)) {
                String jobId = rest.substring(0, rest.length() - "/pause".length());
                handlePauseJob(out, jobId);
                return true;
            }
            if (rest.endsWith("/resume") && "POST".equals(method)) {
                String jobId = rest.substring(0, rest.length() - "/resume".length());
                handleResumeJob(out, jobId);
                return true;
            }
            if (rest.endsWith("/cancel") && "POST".equals(method)) {
                String jobId = rest.substring(0, rest.length() - "/cancel".length());
                handleCancelJob(out, jobId);
                return true;
            }
            int fileSegIdx = rest.indexOf("/file/");
            if (fileSegIdx > 0 && ("GET".equals(method) || "HEAD".equals(method))) {
                String jobId = rest.substring(0, fileSegIdx);
                String idxStr = rest.substring(fileSegIdx + "/file/".length());
                handleServeJobFile(out, jobId, idxStr, "HEAD".equals(method));
                return true;
            }
            if (!rest.contains("/") && "GET".equals(method)) {
                handleGetJob(out, rest);
                return true;
            }
        }

        sendJson(out, 404, "{\"error\":\"Unknown converter endpoint\"}");
        return true;
    }

    private void handleServerConfig(OutputStream out, String method, byte[] body) throws IOException {
        if ("GET".equals(method)) {
            sendJson(out, 200, getMaskedServerConfigJson());
            return;
        }
        if ("DELETE".equals(method)) {
            clearEncryptedServerConfigJava();
            JSONObject resp = new JSONObject();
            try {
                resp.put("ok", true);
                resp.put("configured", false);
                resp.put("serverUrl", "");
                resp.put("hasAuthToken", false);
                resp.put("maskedToken", "");
            } catch (Throwable ignored) {
            }
            sendJson(out, 200, resp.toString());
            return;
        }
        if ("POST".equals(method)) {
            try {
                JSONObject req = new JSONObject(new String(body, StandardCharsets.UTF_8));
                String nextUrl = req.optString("serverUrl", "").trim().replaceAll("/+$", "");
                String authToken = req.has("authToken") && !req.isNull("authToken")
                        ? req.optString("authToken", "")
                        : null;
                boolean keepExisting = req.optBoolean("keepExistingToken", false);
                String err = validateServerEndpointUrlJava(nextUrl);
                if (err != null) {
                    JSONObject bad = new JSONObject();
                    bad.put("ok", false);
                    bad.put("error", err);
                    sendJson(out, 400, bad.toString());
                    return;
                }
                if (nextUrl.isEmpty()) {
                    clearEncryptedServerConfigJava();
                } else {
                    saveEncryptedServerConfigJava(nextUrl, authToken, keepExisting);
                }
                JSONObject okJson = new JSONObject(getMaskedServerConfigJson());
                okJson.put("ok", true);
                sendJson(out, 200, okJson.toString());
            } catch (Throwable err) {
                sendJson(out, 400, "{\"ok\":false,\"error\":\"Invalid converter server configuration\"}");
            }
            return;
        }
        sendJson(out, 405, "{\"error\":\"Method not allowed\"}");
    }

    private void handleServerTest(OutputStream out, byte[] body) throws IOException {
        try {
            JSONObject req = body != null && body.length > 0
                    ? new JSONObject(new String(body, StandardCharsets.UTF_8))
                    : new JSONObject();
            String[] stored = loadEncryptedServerConfigJava();
            String rawUrl = req.optString("serverUrl", "").trim().replaceAll("/+$", "");
            String targetUrl = !rawUrl.isEmpty() ? rawUrl : stored[0];
            String rawToken = req.has("authToken") && !req.isNull("authToken") ? req.optString("authToken", "") : "";
            String targetToken = !rawToken.isEmpty() ? rawToken : stored[1];
            String resultJson = testConfiguredServerConnection(targetUrl, targetToken);
            sendJson(out, 200, resultJson);
        } catch (Throwable err) {
            sendJson(out, 200, "{\"ok\":false,\"latencyMs\":0,\"message\":\"Connection test failed\"}");
        }
    }

    private void handleSetRelay(OutputStream out, byte[] body) throws IOException {
        try {
            JSONObject req = new JSONObject(new String(body, StandardCharsets.UTF_8));
            String nextRelay = req.optString("relayUrl", "").trim().replaceAll("/+$", "");
            String err = validateServerEndpointUrlJava(nextRelay);
            if (err != null) {
                JSONObject bad = new JSONObject();
                bad.put("error", err);
                sendJson(out, 400, bad.toString());
                return;
            }
            if (nextRelay.isEmpty()) {
                clearEncryptedServerConfigJava();
            } else {
                saveEncryptedServerConfigJava(nextRelay, null, true);
            }

            boolean reachable = !nextRelay.isEmpty() && isCustomRelayReachable();
            JSONObject resp = new JSONObject();
            resp.put("ok", true);
            resp.put("relayUrl", nextRelay);
            resp.put("reachable", reachable);
            sendJson(out, 200, resp.toString());
        } catch (Throwable err) {
            sendJson(out, 400, "{\"error\":\"Invalid relay configuration\"}");
        }
    }

    private static String formatIsoTimestamp(long epochMs) {
        if (epochMs <= 0L) return "";
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
        return sdf.format(new Date(epochMs));
    }

    private void handleLazyInit(OutputStream out) throws IOException {
        try {
            sealBridge.triggerLazyInitAndAutoUpdateAsync(true);
            JSONObject resp = new JSONObject();
            resp.put("ok", true);
            resp.put("initialized", sealBridge.isInitialized());
            resp.put("initializing", sealBridge.isInitializing());
            resp.put("version", sealBridge.getCurrentVersionFast());
            resp.put("youtubedlAndroidVersion", SkytunesSealYtDlpBridge.YOUTUBEDL_ANDROID_VERSION);
            resp.put("lastUpdatedAt", formatIsoTimestamp(sealBridge.getLastUpdatedMs()));
            sendJson(out, 200, resp.toString());
        } catch (Throwable err) {
            sendJson(out, 500, "{\"ok\":false,\"error\":\"Failed to trigger lazy yt-dlp initialization\"}");
        }
    }

    private void handleVersion(OutputStream out) throws IOException {
        try {
            String[] enc = loadEncryptedServerConfigJava();
            boolean serverConfigured = enc[0] != null && !enc[0].isEmpty();
            String currentVer = sealBridge.getCurrentVersionFast();
            long lastUpdatedMs = sealBridge.getLastUpdatedMs();
            String lastUpdatedIso = formatIsoTimestamp(lastUpdatedMs);
            JSONObject resp = new JSONObject();
            resp.put("ok", true);
            resp.put("version", currentVer);
            resp.put("ytdlpVersion", currentVer);
            resp.put("youtubedlAndroidVersion", SkytunesSealYtDlpBridge.YOUTUBEDL_ANDROID_VERSION);
            resp.put("initialized", sealBridge.isInitialized());
            resp.put("initializing", sealBridge.isInitializing());
            resp.put("mode", "yt-dlp");
            resp.put("fallbackEngine", "ytmate");
            resp.put("ffmpegAvailable", true);
            resp.put("canAutoUpdate", true);
            resp.put("serverConfigured", serverConfigured);
            JSONArray fmts = new JSONArray();
            fmts.put("mp3");
            fmts.put("m4a");
            fmts.put("flac");
            fmts.put("opus");
            fmts.put("wav");
            resp.put("supportedFormats", fmts);
            resp.put("relayUrl", enc[0]);
            resp.put("updatedAt", lastUpdatedIso);
            resp.put("lastUpdatedAt", lastUpdatedIso);
            resp.put("lastUpdatedMs", lastUpdatedMs);
            resp.put("lastUpdateStatus", sealBridge.getLastUpdateStatus());
            resp.put("note", serverConfigured
                    ? "Server-First Configured · yt-dlp + YTMate Fallback Active"
                    : "yt-dlp " + currentVer + " + FFmpeg (YTMate fallback active)");
            sendJson(out, 200, resp.toString());
        } catch (Throwable err) {
            sendJson(out, 500, "{\"ok\":false,\"error\":\"Failed to read yt-dlp engine version\"}");
        }
    }

    private void handleUpdate(OutputStream out) throws IOException {
        try {
            SkytunesSealYtDlpBridge.UpdateOutcome outcome = sealBridge.runManualUpdate();
            String lastUpdatedIso = formatIsoTimestamp(outcome.lastUpdatedMs);
            JSONObject resp = new JSONObject();
            resp.put("ok", outcome.ok);
            resp.put("updated", outcome.updated);
            resp.put("previousVersion", outcome.previousVersion);
            resp.put("currentVersion", outcome.currentVersion);
            resp.put("lastUpdatedAt", lastUpdatedIso);
            resp.put("lastUpdatedMs", outcome.lastUpdatedMs);
            resp.put("mode", "yt-dlp");
            resp.put("message", outcome.message);
            if (outcome.error != null) {
                resp.put("error", outcome.error);
            }
            sendJson(out, outcome.ok ? 200 : 502, resp.toString());
        } catch (Throwable err) {
            String curVer = sealBridge.getCurrentVersionFast();
            JSONObject resp = new JSONObject();
            try {
                resp.put("ok", false);
                resp.put("updated", false);
                resp.put("previousVersion", curVer);
                resp.put("currentVersion", curVer);
                resp.put("lastUpdatedAt", formatIsoTimestamp(sealBridge.getLastUpdatedMs()));
                resp.put("mode", "yt-dlp");
                resp.put("error", err.getMessage() != null ? err.getMessage() : "yt-dlp update failed");
                resp.put("message", "Could not update yt-dlp. Kept current version " + curVer + ".");
            } catch (Throwable ignored) {
            }
            sendJson(out, 502, resp.toString());
        }
    }

    private void handleInspect(OutputStream out, byte[] body) throws IOException {
        try {
            JSONObject req = new JSONObject(new String(body, StandardCharsets.UTF_8));
            String cookies = parseCookieInputJava(req.optString("cookies", ""));
            if (!cookies.isEmpty()) {
                saveEncryptedCookiesJava(cookies);
            }
            String rawUrl = req.optString("url", "").trim();
            String normalizedUrl = normalizeInputUrl(rawUrl);
            if (normalizedUrl == null) {
                sendJson(out, 400, "{\"error\":\"Enter a valid YouTube song or public playlist URL.\"}");
                return;
            }

            // Primary: yt-dlp inspection (works for playlists & single videos in exact playlist order)
            JSONObject ytInfo = sealBridge.inspectUrl(normalizedUrl, cookies, MAX_PLAYLIST_ENTRIES);
            if (ytInfo != null && ytInfo.optJSONArray("entries") != null && ytInfo.optJSONArray("entries").length() > 0) {
                sendJson(out, 200, ytInfo.toString());
                return;
            }

            // Fallback: existing YTMate/InnerTube inspector
            String[] ids = extractYouTubeIds(normalizedUrl);
            String videoId = ids[0];
            String playlistId = ids[1];

            if (playlistId != null && shouldTreatAsPlaylist(normalizedUrl, playlistId)) {
                JSONObject plInfo = inspectPublicPlaylist(playlistId);
                if (plInfo != null && plInfo.optJSONArray("entries") != null && plInfo.optJSONArray("entries").length() > 0) {
                    sendJson(out, 200, plInfo.toString());
                    return;
                }
            }

            if (videoId != null) {
                JSONObject singleInfo = inspectSingleVideo(videoId, normalizedUrl);
                sendJson(out, 200, singleInfo.toString());
                return;
            }

            if (playlistId != null) {
                JSONObject plInfo = inspectPublicPlaylist(playlistId);
                if (plInfo != null && plInfo.optJSONArray("entries") != null && plInfo.optJSONArray("entries").length() > 0) {
                    sendJson(out, 200, plInfo.toString());
                    return;
                }
            }

            sendJson(out, 422, "{\"error\":\"Could not resolve tracks from that URL. Verify it is a public YouTube song or public playlist link.\"}");
        } catch (Throwable err) {
            sendJson(out, 422, "{\"error\":" + JSONObject.quote("Inspection failed: " + err.getMessage()) + "}");
        }
    }

    private void handleCreateJob(OutputStream out, Map<String, String> headers, byte[] body) throws IOException {
        try {
            JSONObject req = new JSONObject(new String(body, StandardCharsets.UTF_8));
            String rawUrl = req.optString("url", "").trim();
            String normalizedUrl = normalizeInputUrl(rawUrl);
            if (normalizedUrl == null) {
                sendJson(out, 400, "{\"error\":\"Enter a valid YouTube song or playlist URL.\"}");
                return;
            }

            String format = validateFormat(req.optString("format", "mp3"));
            String bitrate = validateBitrate(req.optString("bitrate", "320"));
            String destination = "google-drive".equals(req.optString("destination")) ? "google-drive" : "direct-download";
            String targetFolderId = req.optString("targetFolderId", "").trim();
            String targetFolderName = req.optString("targetFolderName", "").trim();
            boolean embedMetadata = req.optBoolean("embedMetadata", true);
            boolean normalizeAudio = req.optBoolean("normalizeAudio", false);
            String cookies = parseCookieInputJava(req.optString("cookies", ""));
            if (!cookies.isEmpty()) {
                saveEncryptedCookiesJava(cookies);
            }

            String authHeader = headers.get("authorization");
            String accessToken = null;
            if (authHeader != null && authHeader.startsWith("Bearer ")) {
                accessToken = authHeader.substring(7).trim();
            }

            if ("google-drive".equals(destination) && (accessToken == null || accessToken.isEmpty())) {
                sendJson(out, 401, "{\"error\":\"Sign in with Google Drive first or switch destination to Direct Browser Save.\"}");
                return;
            }

            String jobId = UUID.randomUUID().toString();
            File cacheRoot = context != null ? context.getCacheDir() : new File("/data/local/tmp");
            File workDir = new File(new File(cacheRoot, "skytunes-converter"), jobId);
            workDir.mkdirs();

            final BatchJob job = new BatchJob(
                    jobId, normalizedUrl, format, bitrate, destination,
                    targetFolderId, targetFolderName, embedMetadata, normalizeAudio,
                    accessToken, cookies, workDir);
            String[] srvCfg = loadEncryptedServerConfigJava();
            job.serverConfigured = srvCfg[0] != null && !srvCfg[0].isEmpty();
            JSONArray existingArr = req.optJSONArray("existingFileNames");
            if (existingArr != null) {
                for (int i = 0; i < existingArr.length(); i++) {
                    String fn = existingArr.optString(i, "").trim().toLowerCase(Locale.US);
                    if (!fn.isEmpty()) {
                        job.existingFileNames.add(fn);
                    }
                }
            }
            activeJobs.put(jobId, job);

            workerPool.execute(new Runnable() {
                @Override
                public void run() {
                    runBatchJob(job, false);
                }
            });

            sendJsonStatus(out, 202, "Accepted", job.toJsonString());
        } catch (Throwable err) {
            sendJson(out, 500, "{\"error\":" + JSONObject.quote("Failed to start extraction: " + err.getMessage()) + "}");
        }
    }

    private void handleUploadLocalFile(OutputStream out, Map<String, String> headers, final byte[] body) throws IOException {
        try {
            if (body == null || body.length < 128) {
                sendJson(out, 400, "{\"error\":\"Uploaded video or audio file is empty.\"}");
                return;
            }
            String rawName = java.net.URLDecoder.decode(
                    headers.containsKey("x-skytunes-filename") ? headers.get("x-skytunes-filename") : "uploaded-video.mp4",
                    "UTF-8");
            final String format = validateFormat(headers.get("x-skytunes-format"));
            String bitrate = validateBitrate(headers.get("x-skytunes-bitrate"));
            String destination = "google-drive".equals(headers.get("x-skytunes-destination")) ? "google-drive" : "direct-download";
            String targetFolderId = headers.containsKey("x-skytunes-folder-id")
                    ? java.net.URLDecoder.decode(headers.get("x-skytunes-folder-id"), "UTF-8").trim()
                    : "";
            String targetFolderName = headers.containsKey("x-skytunes-folder-name")
                    ? java.net.URLDecoder.decode(headers.get("x-skytunes-folder-name"), "UTF-8").trim()
                    : "";
            String authHeader = headers.get("authorization");
            String accessToken = (authHeader != null && authHeader.startsWith("Bearer ")) ? authHeader.substring(7).trim() : null;
            if ("google-drive".equals(destination) && (accessToken == null || accessToken.isEmpty())) {
                sendJson(out, 401, "{\"error\":\"Sign in with Google Drive first or switch destination to Direct Browser Save.\"}");
                return;
            }

            String lower = rawName.toLowerCase(Locale.US);
            int dot = lower.lastIndexOf('.');
            final String rawExt = (dot >= 0 && dot + 1 < lower.length()) ? lower.substring(dot + 1) : "mp4";
            final String baseTitle = (dot > 0 ? rawName.substring(0, dot) : rawName).replace('_', ' ').trim();

            String jobId = UUID.randomUUID().toString();
            File cacheRoot = context != null ? context.getCacheDir() : new File("/data/local/tmp");
            File workDir = new File(new File(cacheRoot, "skytunes-converter"), jobId);
            workDir.mkdirs();

            final File rawFile = new File(workDir, "001_upload." + rawExt);
            FileOutputStream fos = new FileOutputStream(rawFile);
            try {
                fos.write(body);
                fos.flush();
            } finally {
                fos.close();
            }

            final BatchJob job = new BatchJob(
                    jobId, "local://" + rawName, format, bitrate, destination,
                    targetFolderId, targetFolderName, true, false,
                    accessToken, "", workDir);

            final TrackEntry item = new TrackEntry();
            item.index = 1;
            item.title = baseTitle.isEmpty() ? "Uploaded Media" : baseTitle;
            item.url = "local://" + rawName;
            item.status = "converting";
            item.percent = 30;
            item.speed = "Local File";
            item.eta = "00:02";
            job.items.add(item);
            job.status = "running";
            job.overallPercent = 30;
            job.currentSpeed = "Local File";
            job.stageLabel = "Converting " + item.title + " on Android device...";
            activeJobs.put(jobId, job);

            workerPool.execute(new Runnable() {
                @Override
                public void run() {
                    try {
                        File finalFile;
                        String targetExt;
                        String mimeType;
                        if ("wav".equals(format)) {
                            File wavFile = new File(job.workDir, "001_out.wav");
                            if (decodeToWav(rawFile, wavFile)) {
                                rawFile.delete();
                                finalFile = wavFile;
                                targetExt = "wav";
                                mimeType = "audio/wav";
                            } else {
                                finalFile = rawFile;
                                targetExt = rawExt;
                                mimeType = "audio/mp4";
                            }
                        } else {
                            File m4aFile = new File(job.workDir, "001_out.m4a");
                            if (remuxToM4a(rawFile, m4aFile)) {
                                rawFile.delete();
                                finalFile = m4aFile;
                                targetExt = "m4a";
                                mimeType = "audio/mp4";
                            } else {
                                finalFile = rawFile;
                                targetExt = rawExt;
                                mimeType = "audio/mp4";
                            }
                        }
                        String cleanName = sanitizeFilename(item.title, targetExt);
                        item.fileName = cleanName;
                        item.actualFormat = targetExt;
                        job.filesByIndex.put(1, new ReadyFile(finalFile, cleanName, mimeType));
                        item.downloadReadyUrl = "/api/converter/jobs/" + job.jobId + "/file/1";

                        if ("google-drive".equals(job.destination) && job.accessToken != null && !job.accessToken.isEmpty()) {
                            item.status = "uploading";
                            item.percent = 90;
                            job.stageLabel = "Uploading " + cleanName + " to Google Drive...";
                            broadcastJob(job);
                            String[] driveRes = uploadFileToGoogleDrive(
                                    finalFile, cleanName, mimeType, job.accessToken, job.targetFolderId, job.targetFolderName);
                            item.driveFileId = driveRes[0];
                            item.driveWebLink = driveRes[1];
                        } else {
                            item.autoSaved = saveFileToDownloadsSkytunes(finalFile, cleanName, mimeType);
                        }
                        item.status = "completed";
                        item.percent = 100;
                        job.status = "completed";
                        job.overallPercent = 100;
                        job.currentSpeed = "0 B/s";
                        job.stageLabel = item.autoSaved
                                ? ("Saved " + cleanName + " to Downloads/Skytunes")
                                : ("Conversion complete: " + cleanName + " ready");
                        broadcastJob(job);
                    } catch (Throwable err) {
                        item.status = "error";
                        item.error = err.getMessage() != null ? err.getMessage() : "Local conversion failed";
                        job.status = "error";
                        job.error = item.error;
                        job.stageLabel = item.error;
                        broadcastJob(job);
                    } finally {
                        scheduleCleanup(job.jobId);
                    }
                }
            });

            sendJsonStatus(out, 202, "Accepted", job.toJsonString());
        } catch (Throwable err) {
            sendJson(out, 500, "{\"error\":" + JSONObject.quote("Failed to process uploaded file: " + err.getMessage()) + "}");
        }
    }

    private void handleGetJob(OutputStream out, String jobId) throws IOException {
        BatchJob job = activeJobs.get(jobId);
        if (job == null) {
            sendJson(out, 404, "{\"error\":\"Extraction job not found\"}");
            return;
        }
        sendJson(out, 200, job.toJsonString());
    }

    private void handleJobEvents(OutputStream out, String jobId) throws IOException {
        BatchJob job = activeJobs.get(jobId);
        if (job == null) {
            sendJson(out, 404, "{\"error\":\"Extraction job not found\"}");
            return;
        }

        StringBuilder hdr = new StringBuilder();
        hdr.append("HTTP/1.1 200 OK\r\n");
        hdr.append("Content-Type: text/event-stream; charset=utf-8\r\n");
        hdr.append("Cache-Control: no-cache, no-store\r\n");
        hdr.append("Access-Control-Allow-Origin: *\r\n");
        hdr.append("Connection: keep-alive\r\n\r\n");
        out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
        out.flush();

        job.sseClients.add(out);
        try {
            writeSsePayload(out, job.toJsonString());
            while (!isTerminalStatus(job.status)) {
                try {
                    Thread.sleep(1000L);
                } catch (InterruptedException ignored) {
                    break;
                }
                // Heartbeat keeps socket alive in WebView
                out.write(": ping\n\n".getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
            writeSsePayload(out, job.toJsonString());
        } catch (IOException ignored) {
            // client closed SSE stream
        } finally {
            job.sseClients.remove(out);
        }
    }

    private void handlePauseJob(OutputStream out, String jobId) throws IOException {
        BatchJob job = activeJobs.get(jobId);
        if (job == null) {
            sendJson(out, 404, "{\"error\":\"Job not found\"}");
            return;
        }
        if (isTerminalStatus(job.status)) {
            sendJson(out, 409, "{\"error\":\"Job has already finished\"}");
            return;
        }
        job.paused = true;
        job.status = "paused";
        job.currentSpeed = "0 B/s";
        sealBridge.cancelJobProcess(jobId);
        if (!job.items.isEmpty() && job.currentIndex < job.items.size()) {
            TrackEntry cur = job.items.get(job.currentIndex);
            job.stageLabel = "Paused at Song " + (job.currentIndex + 1) + " of " + job.items.size() + " (" + cur.title + ")";
        } else {
            job.stageLabel = "Conversion queue paused";
        }
        broadcastJob(job);
        sendJson(out, 200, job.toJsonString());
    }

    private void handleResumeJob(OutputStream out, String jobId) throws IOException {
        final BatchJob job = activeJobs.get(jobId);
        if (job == null) {
            sendJson(out, 404, "{\"error\":\"Job not found\"}");
            return;
        }
        if (!"paused".equals(job.status) || job.cancelled) {
            sendJson(out, 409, "{\"error\":\"Job is not paused\"}");
            return;
        }
        job.paused = false;
        job.cancelled = false;
        job.status = "running";
        int resumePos = Math.min(job.currentIndex + 1, Math.max(1, job.items.size()));
        job.stageLabel = "Resuming at Song " + resumePos + " of " + job.items.size() + "...";
        broadcastJob(job);
        workerPool.execute(new Runnable() {
            @Override
            public void run() {
                runBatchJob(job, true);
            }
        });
        sendJson(out, 200, job.toJsonString());
    }

    private void handleCancelJob(OutputStream out, String jobId) throws IOException {
        BatchJob job = activeJobs.get(jobId);
        if (job == null) {
            sendJson(out, 404, "{\"error\":\"Job not found\"}");
            return;
        }
        job.paused = false;
        job.cancelled = true;
        job.status = "cancelled";
        job.stageLabel = "Extraction cancelled";
        sealBridge.cancelJobProcess(jobId);
        broadcastJob(job);
        deleteDirRecursive(job.workDir);
        sendJson(out, 200, "{\"ok\":true}");
    }

    private void handleServeJobFile(OutputStream out, String jobId, String idxStr, boolean isHead) throws IOException {
        BatchJob job = activeJobs.get(jobId);
        if (job == null) {
            sendJson(out, 404, "{\"error\":\"Extracted file not found\"}");
            return;
        }
        int idx;
        try {
            idx = Integer.parseInt(idxStr);
        } catch (NumberFormatException err) {
            sendJson(out, 400, "{\"error\":\"Invalid track index\"}");
            return;
        }
        ReadyFile rf = job.filesByIndex.get(idx);
        if (rf == null || !rf.file.exists()) {
            sendJson(out, 404, "{\"error\":\"File expired or not ready\"}");
            return;
        }

        long len = rf.file.length();
        String safeName = rf.fileName.replaceAll("[\"\\\\/]", "_");
        StringBuilder hdr = new StringBuilder();
        hdr.append("HTTP/1.1 200 OK\r\n");
        hdr.append("Content-Type: ").append(rf.mimeType).append("\r\n");
        hdr.append("Content-Length: ").append(len).append("\r\n");
        hdr.append("Accept-Ranges: bytes\r\n");
        hdr.append("Content-Disposition: attachment; filename=\"").append(safeName).append("\"\r\n");
        hdr.append("Access-Control-Allow-Origin: *\r\n");
        hdr.append("Cache-Control: no-store\r\n");
        hdr.append("Connection: close\r\n\r\n");
        out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));

        if (!isHead) {
            FileInputStream fis = new FileInputStream(rf.file);
            try {
                byte[] buf = new byte[16384];
                int n;
                while ((n = fis.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
            } finally {
                try {
                    fis.close();
                } catch (IOException ignored) {
                }
            }
        }
        out.flush();
    }

    private static String formatSongStage(int songNum, int totalSongs, String title, double percent, String pathUsed) {
        int pct = Math.max(0, Math.min(100, (int) Math.round(percent)));
        String pathLabel = "server".equals(pathUsed)
                ? "Server"
                : ("skipped".equals(pathUsed) ? "Skipped" : "Phone");
        return "Song " + songNum + " of " + totalSongs + " \u00b7 " + title + " \u00b7 " + pct + "% \u00b7 " + pathLabel;
    }

    private void runBatchJob(final BatchJob job, final boolean isResume) {
        try {
            try {
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
            } catch (Throwable ignored) {
            }
            if (!isResume) {
                job.status = "resolving";
                job.stageLabel = "Resolving source tracks in playlist order...";
                broadcastJob(job);

                List<TrackEntry> resolved = new ArrayList<TrackEntry>();

                // Primary: yt-dlp track/playlist resolver (preserves exact playlist order)
                JSONObject ytInspect = sealBridge.inspectUrl(job.sourceUrl, job.cookies, MAX_PLAYLIST_ENTRIES);
                if (ytInspect != null) {
                    JSONArray entries = ytInspect.optJSONArray("entries");
                    if (entries != null) {
                        for (int i = 0; i < entries.length(); i++) {
                            JSONObject e = entries.optJSONObject(i);
                            if (e == null) continue;
                            TrackEntry te = new TrackEntry();
                            te.index = i + 1;
                            te.title = e.optString("title", "Track " + (i + 1));
                            te.url = e.optString("url", "");
                            te.durationSec = e.optDouble("durationSec", 0);
                            String[] eIds = extractYouTubeIds(te.url);
                            te.videoId = eIds[0];
                            resolved.add(te);
                        }
                    }
                }

                // Fallback: existing YTMate/InnerTube playlist & single video resolver
                if (resolved.isEmpty()) {
                    String[] ids = extractYouTubeIds(job.sourceUrl);
                    String videoId = ids[0];
                    String playlistId = ids[1];

                    if (playlistId != null && shouldTreatAsPlaylist(job.sourceUrl, playlistId)) {
                        JSONObject plInfo = inspectPublicPlaylist(playlistId);
                        if (plInfo != null) {
                            JSONArray entries = plInfo.optJSONArray("entries");
                            if (entries != null) {
                                for (int i = 0; i < entries.length(); i++) {
                                    JSONObject e = entries.optJSONObject(i);
                                    if (e == null) continue;
                                    TrackEntry te = new TrackEntry();
                                    te.index = i + 1;
                                    te.title = e.optString("title", "Track " + (i + 1));
                                    te.url = e.optString("url", "");
                                    te.durationSec = e.optDouble("durationSec", 0);
                                    String[] eIds = extractYouTubeIds(te.url);
                                    te.videoId = eIds[0];
                                    resolved.add(te);
                                }
                            }
                        }
                    }

                    if (resolved.isEmpty() && videoId != null) {
                        JSONObject singleInfo = inspectSingleVideo(videoId, job.sourceUrl);
                        JSONArray entries = singleInfo.optJSONArray("entries");
                        if (entries != null && entries.length() > 0) {
                            JSONObject e = entries.optJSONObject(0);
                            TrackEntry te = new TrackEntry();
                            te.index = 1;
                            te.title = e.optString("title", "Extracted Track");
                            te.url = e.optString("url", job.sourceUrl);
                            te.videoId = videoId;
                            te.durationSec = e.optDouble("durationSec", 0);
                            resolved.add(te);
                        }
                    }
                }

                if (resolved.isEmpty()) {
                    job.status = "error";
                    job.error = "Could not find playable audio tracks at that URL. Verify it is a public YouTube song or public playlist.";
                    job.stageLabel = job.error;
                    broadcastJob(job);
                    return;
                }

                if (job.cancelled || job.paused) return;

                synchronized (job) {
                    job.items.clear();
                    job.items.addAll(resolved);
                    job.currentIndex = 0;
                }
            }

            job.status = "running";
            String[] serverCfg = loadEncryptedServerConfigJava();
            job.serverConfigured = serverCfg[0] != null && !serverCfg[0].isEmpty();
            job.stageLabel = "Sequential Queue (" + (job.currentIndex + 1) + "/" + job.items.size() + ") \u00b7 "
                    + (job.serverConfigured && !job.phoneOnlyRemainder
                    ? "Server-First + yt-dlp Fallback"
                    : "yt-dlp " + sealBridge.getCurrentVersionFast() + " (YTMate fallback ready)");
            broadcastJob(job);

            // STRICT ONE-BY-ONE SEQUENTIAL QUEUE: zero overlap, zero prefetch, exact playlist order
            while (job.currentIndex < job.items.size()) {
                if (job.cancelled || job.paused) break;

                final int pos = job.currentIndex;
                final TrackEntry item = job.items.get(pos);
                final boolean finished = processTrackItem(job, item, pos, job.items.size(), serverCfg);

                if (job.paused || !finished) {
                    // Preserve exact index on pause and reset interrupted partial track cleanly
                    item.status = "queued";
                    item.percent = 0;
                    item.speed = "0 B/s";
                    item.eta = "--:--";
                    job.status = "paused";
                    job.currentSpeed = "0 B/s";
                    job.stageLabel = "Paused at Song " + (pos + 1) + " of " + job.items.size() + " (" + item.title + ")";
                    broadcastJob(job);
                    return;
                }

                evictOldAutoSavedCache(job, item.index);
                job.currentIndex = pos + 1;
                updateJobOverallPercent(job);
                broadcastJob(job);
            }

            if (job.paused || job.cancelled) {
                return;
            }

            boolean anySuccess = false;
            int okCount = 0;
            int serverCount = 0;
            int phoneCount = 0;
            int skippedCount = 0;
            int errCount = 0;
            for (TrackEntry t : job.items) {
                if ("completed".equals(t.status)) {
                    anySuccess = true;
                    okCount++;
                    if ("server".equals(t.pathUsed)) serverCount++;
                    else if ("skipped".equals(t.pathUsed)) skippedCount++;
                    else phoneCount++;
                } else if ("error".equals(t.status)) {
                    errCount++;
                }
            }
            job.status = anySuccess ? "completed" : "error";
            job.overallPercent = 100;
            job.currentSpeed = "0 B/s";
            String summary = "Queue done: " + okCount + "/" + job.items.size() + " ready ("
                    + serverCount + " server, " + phoneCount + " phone, " + skippedCount + " skipped"
                    + (errCount > 0 ? ", " + errCount + " failed" : "") + ")";
            if (job.phoneOnlyRemainder && job.circuitBreakerNote != null) {
                summary = summary + " \u00b7 " + job.circuitBreakerNote;
            }
            job.stageLabel = anySuccess ? summary : "Queue finished with errors";
            if (!anySuccess && !job.items.isEmpty() && job.items.get(0).error != null) {
                job.error = job.items.get(0).error;
            }
            logEngineEvent("I", summary);
            broadcastJob(job);
        } catch (Throwable err) {
            if (!job.cancelled && !job.paused) {
                job.status = "error";
                job.error = err.getMessage() != null ? err.getMessage() : "Extraction failed";
                job.stageLabel = job.error;
                broadcastJob(job);
            }
        } finally {
            if (!job.paused) {
                scheduleCleanup(job.jobId);
            }
        }
    }

    private boolean processTrackItem(
            BatchJob job,
            TrackEntry item,
            int pos,
            int total,
            String[] serverCfg) {
        final long trackStartMs = System.currentTimeMillis();
        final int songNum = pos + 1;
        String serverFailureReason = null;

        try {
            // 1. Skip already-downloaded track cleanly in place
            String existingName = findAlreadyDownloadedFile(item.title, job);
            if (existingName != null) {
                item.status = "completed";
                item.percent = 100;
                item.speed = "0 B/s";
                item.eta = "00:00";
                item.fileName = existingName;
                item.autoSaved = true;
                item.alreadyDownloaded = true;
                item.pathUsed = "skipped";
                item.engineUsed = "skipped";
                item.durationMs = Math.max(1L, System.currentTimeMillis() - trackStartMs);
                job.stageLabel = formatSongStage(songNum, total, item.title, 100, "skipped");
                logEngineEvent("I", "Track #" + item.index + " \"" + item.title + "\" engine=skipped (" + item.durationMs + "ms)");
                return true;
            }

            File rawFile = null;
            String rawExt = null;
            String pathUsed = "phone";
            boolean resolvedFromServer = false;
            boolean convertedByYtDlp = false;
            File ytDlpFinalFile = null;
            String ytDlpFinalExt = null;
            String ytDlpFinalMime = null;

            // 2. Optional Server-First attempt (only when user explicitly configured a remote converter URL)
            boolean hasServer = serverCfg != null && serverCfg[0] != null && !serverCfg[0].isEmpty();
            if (hasServer && !job.phoneOnlyRemainder) {
                pathUsed = "server";
                item.status = "downloading";
                item.pathUsed = "server";
                item.percent = 5;
                item.speed = "Server...";
                item.eta = "--:--";
                job.stageLabel = formatSongStage(songNum, total, item.title, 5, "server");
                broadcastJob(job);

                File serverTmp = new File(job.workDir, String.format(Locale.US, "%03d_srv.tmp", item.index));
                String[] srvOutcome = tryConvertViaConfiguredServer(job, item, serverTmp, serverCfg, songNum, total);
                if (job.paused || job.cancelled) {
                    if (serverTmp.exists()) serverTmp.delete();
                    return false;
                }
                if ("true".equals(srvOutcome[0])) {
                    String detectedFmt = srvOutcome[1] != null && !srvOutcome[1].isEmpty() ? srvOutcome[1] : job.format;
                    File renamedRaw = new File(job.workDir, String.format(Locale.US, "%03d_srv.%s", item.index, detectedFmt));
                    if (serverTmp.renameTo(renamedRaw)) {
                        rawFile = renamedRaw;
                    } else {
                        rawFile = serverTmp;
                    }
                    rawExt = detectedFmt;
                    resolvedFromServer = true;
                    item.engineUsed = "server";
                    job.consecutiveServerFailures = 0;
                    logEngineEvent("I", "Track #" + item.index + " server-first succeeded fmt=" + detectedFmt + " bytes=" + rawFile.length());
                } else {
                    if (serverTmp.exists()) serverTmp.delete();
                    serverFailureReason = srvOutcome[2] != null && !srvOutcome[2].isEmpty()
                            ? srvOutcome[2]
                            : "Server conversion failed";
                    item.serverFailureReason = serverFailureReason;
                    job.consecutiveServerFailures++;
                    logEngineEvent("W", "Track #" + item.index + " server failed (" + job.consecutiveServerFailures + "/"
                            + SERVER_CONSECUTIVE_FAILURE_LIMIT + "): " + serverFailureReason);
                    if (job.consecutiveServerFailures >= SERVER_CONSECUTIVE_FAILURE_LIMIT) {
                        job.phoneOnlyRemainder = true;
                        job.circuitBreakerNote = "Server failed 3 songs in a row \u2014 using phone-only engine for remaining tracks.";
                        logEngineEvent("W", job.circuitBreakerNote);
                    }
                }
            }

            // 3. PRIMARY ON-DEVICE ENGINE: Seal-style yt-dlp + FFmpeg (youtubedl-android 0.18.1)
            String ytdlpFailureReason = null;
            if (!resolvedFromServer) {
                pathUsed = "phone";
                item.pathUsed = "phone";
                item.status = "downloading";
                item.percent = 0;
                item.speed = "Starting yt-dlp...";
                item.eta = "--:--";
                job.stageLabel = formatSongStage(songNum, total, item.title, 0, "phone");
                broadcastJob(job);

                final long[] lastEmit = new long[]{0L};
                try {
                    String trackUrl = (item.url != null && !item.url.isEmpty())
                            ? item.url
                            : (item.videoId != null ? ("https://www.youtube.com/watch?v=" + item.videoId) : job.sourceUrl);
                    SkytunesSealYtDlpBridge.ConvertResult ytRes = sealBridge.convertSingleTrack(
                            job.jobId,
                            item.index,
                            trackUrl,
                            job.workDir,
                            job.format,
                            job.bitrate,
                            job.embedMetadata,
                            job.normalizeAudio,
                            job.cookies,
                            new SkytunesSealYtDlpBridge.ProgressListener() {
                                @Override
                                public void onProgress(double percent, String speed, String eta, String stage, String rawLine) {
                                    if (job.paused || job.cancelled) return;
                                    long now = System.currentTimeMillis();
                                    if ("converting".equals(stage)) {
                                        item.status = "converting";
                                        item.percent = Math.max(item.percent, 92.0);
                                        item.speed = "FFmpeg";
                                        item.eta = "00:02";
                                    } else if (percent >= 0.0) {
                                        item.status = "downloading";
                                        item.percent = Math.min(90.0, Math.round(percent * 0.9 * 10.0) / 10.0);
                                        if (speed != null && !speed.isEmpty()) {
                                            item.speed = speed;
                                            job.currentSpeed = speed;
                                        }
                                        if (eta != null && !eta.isEmpty()) {
                                            item.eta = eta;
                                        }
                                    }
                                    if (now - lastEmit[0] >= 350L || "converting".equals(stage)) {
                                        lastEmit[0] = now;
                                        job.stageLabel = formatSongStage(songNum, total, item.title, item.percent, "phone");
                                        updateJobOverallPercent(job);
                                        broadcastJob(job);
                                    }
                                }
                            });
                    if (job.paused || job.cancelled) {
                        if (ytRes.outputFile != null && ytRes.outputFile.exists()) ytRes.outputFile.delete();
                        return false;
                    }
                    ytDlpFinalFile = ytRes.outputFile;
                    ytDlpFinalExt = ytRes.format;
                    ytDlpFinalMime = ytRes.mimeType;
                    convertedByYtDlp = true;
                    item.engineUsed = "yt-dlp";
                    item.engineVersion = ytRes.ytdlpVersion;
                    if (item.durationSec <= 0 && ytRes.durationMs > 0L) {
                        item.durationSec = ytRes.durationMs / 1000.0;
                    }
                    logEngineEvent("I", "Track #" + item.index + " \"" + item.title + "\" engine=yt-dlp version="
                            + ytRes.ytdlpVersion + " fmt=" + ytRes.format + " durationMs=" + ytRes.durationMs
                            + " bytes=" + ytRes.outputFile.length());
                } catch (com.yausername.youtubedl_android.YoutubeDL.CanceledException cancelledErr) {
                    return false;
                } catch (Throwable ytErr) {
                    if (job.paused || job.cancelled) return false;
                    ytdlpFailureReason = ytErr.getMessage() != null && !ytErr.getMessage().trim().isEmpty()
                            ? ytErr.getMessage().trim()
                            : "yt-dlp conversion failed";
                    item.primaryFailureReason = ytdlpFailureReason;
                    logEngineEvent("W", "Track #" + item.index + " \"" + item.title
                            + "\" yt-dlp failed (" + ytdlpFailureReason + "); attempting YTMate fallback...");
                }
            }

            // 4. AUTOMATIC FALLBACK ONLY: existing YTMate/InnerTube converter (never removed)
            boolean isMp3Stream = "mp3".equals(rawExt);
            boolean isMp4Stream = "m4a".equals(rawExt) || "mp4".equals(rawExt);
            boolean isWebmOpusStream = "opus".equals(rawExt) || "webm".equals(rawExt);

            if (!resolvedFromServer && !convertedByYtDlp) {
                pathUsed = "phone";
                item.pathUsed = "phone";
                item.status = "downloading";
                item.percent = 0;
                item.speed = "YTMate fallback...";
                item.eta = "--:--";
                job.stageLabel = formatSongStage(songNum, total, item.title, 0, "phone");
                broadcastJob(job);

                final boolean wantOpus = "opus".equals(job.format);
                AudioStreamCandidate stream = item.videoId != null
                        ? resolveAudioStream(item.videoId, job.format, wantOpus, job.cookies, null)
                        : null;
                if (job.paused || job.cancelled) return false;
                if (stream == null) {
                    item.status = "error";
                    item.engineUsed = "yt-dlp";
                    item.engineVersion = sealBridge.getCurrentVersionFast();
                    item.durationMs = Math.max(1L, System.currentTimeMillis() - trackStartMs);
                    item.error = (ytdlpFailureReason != null
                            ? (ytdlpFailureReason + " Fallback converter also could not resolve playable audio.")
                            : "Both yt-dlp and fallback converter could not resolve a playable audio stream.");
                    logEngineEvent("E", "Track #" + item.index + " \"" + item.title
                            + "\" FAILED on both engines (" + item.durationMs + "ms): " + item.error);
                    return true;
                }

                rawExt = stream.isMp3Audio ? "mp3" : (stream.isWebmOpus ? "webm" : "m4a");
                rawFile = new File(job.workDir, String.format(Locale.US, "%03d_raw.%s", item.index, rawExt));
                stream = downloadStreamWithProgress(job, item, stream, rawFile, wantOpus, songNum, total);
                if (job.paused || job.cancelled) {
                    if (rawFile.exists()) rawFile.delete();
                    return false;
                }
                rawExt = stream.isMp3Audio ? "mp3" : (stream.isWebmOpus ? "webm" : "m4a");
                isMp3Stream = stream.isMp3Audio;
                isMp4Stream = stream.isMp4Audio;
                isWebmOpusStream = stream.isWebmOpus;
                item.engineUsed = "ytmate-fallback";
                item.engineVersion = DEFAULT_ENGINE_VERSION;
            }

            String targetExt;
            String mimeType;
            File finalFile;

            if (convertedByYtDlp && ytDlpFinalFile != null) {
                finalFile = ytDlpFinalFile;
                targetExt = ytDlpFinalExt != null ? ytDlpFinalExt : job.format;
                mimeType = ytDlpFinalMime != null ? ytDlpFinalMime : "audio/mpeg";
            } else {
                // Verify raw/downloaded bytes are real audio (minimum size + valid audio header)
                String headerErr = verifyAudioFileHeaderAndSize(rawFile);
                if (headerErr != null) {
                    if (rawFile != null && rawFile.exists()) rawFile.delete();
                    throw new IOException(headerErr);
                }

                item.status = "converting";
                item.pathUsed = pathUsed;
                item.percent = 95;
                item.speed = "0 B/s";
                item.eta = "00:01";
                job.stageLabel = formatSongStage(songNum, total, item.title, 95, pathUsed);
                broadcastJob(job);

                if ("wav".equals(job.format) && !"wav".equals(rawExt)) {
                    File wavFile = new File(job.workDir, String.format(Locale.US, "%03d_out.wav", item.index));
                    if (decodeToWav(rawFile, wavFile)) {
                        rawFile.delete();
                        finalFile = wavFile;
                        targetExt = "wav";
                        mimeType = "audio/wav";
                    } else {
                        finalFile = rawFile;
                        targetExt = rawExt;
                        mimeType = isMp3Stream ? "audio/mpeg" : (isWebmOpusStream ? "audio/webm" : "audio/mp4");
                    }
                } else if ("mp3".equals(job.format) && isMp3Stream) {
                    targetExt = "mp3";
                    mimeType = "audio/mpeg";
                    finalFile = rawFile;
                } else if ("opus".equals(job.format) && isWebmOpusStream) {
                    targetExt = "opus";
                    mimeType = "audio/webm";
                    finalFile = rawFile;
                } else if ("wav".equals(rawExt)) {
                    targetExt = "wav";
                    mimeType = "audio/wav";
                    finalFile = rawFile;
                } else if ("flac".equals(rawExt)) {
                    targetExt = "flac";
                    mimeType = "audio/flac";
                    finalFile = rawFile;
                } else {
                    File m4aFile = new File(job.workDir, String.format(Locale.US, "%03d_out.m4a", item.index));
                    if (isMp4Stream && remuxToM4a(rawFile, m4aFile)) {
                        rawFile.delete();
                        finalFile = m4aFile;
                    } else {
                        finalFile = rawFile;
                    }
                    targetExt = isMp3Stream ? "mp3" : (isMp4Stream ? "m4a" : rawExt);
                    mimeType = isMp3Stream ? "audio/mpeg" : (isMp4Stream ? "audio/mp4" : "audio/webm");
                }
            }

            // Mandatory playback verification: exists, non-empty, valid audio header, AND duration > 0
            String finalCheckErr = verifyAudioFileHeaderAndSize(finalFile);
            if (finalCheckErr != null) {
                if (finalFile.exists()) finalFile.delete();
                throw new IOException(finalCheckErr);
            }
            long verifiedDurMs = SkytunesSealYtDlpBridge.verifyPlayableAudioDurationMs(finalFile);
            if (verifiedDurMs <= 0L) {
                if (finalFile.exists()) finalFile.delete();
                throw new IOException("Audio file failed playback verification (unreadable or 0s duration).");
            }
            if (item.durationSec <= 0) {
                item.durationSec = verifiedDurMs / 1000.0;
            }

            String cleanName = sanitizeFilename(item.title, targetExt);
            item.fileName = cleanName;
            item.actualFormat = targetExt;
            job.filesByIndex.put(item.index, new ReadyFile(finalFile, cleanName, mimeType));
            item.downloadReadyUrl = "/api/converter/jobs/" + job.jobId + "/file/" + item.index;

            if ("google-drive".equals(job.destination) && job.accessToken != null && !job.accessToken.isEmpty()) {
                item.status = "uploading";
                broadcastJob(job);
                try {
                    String[] driveRes = uploadFileToGoogleDrive(
                            finalFile, cleanName, mimeType, job.accessToken, job.targetFolderId, job.targetFolderName);
                    item.driveFileId = driveRes[0];
                    item.driveWebLink = driveRes[1];
                    item.status = "completed";
                    item.percent = 100;
                } catch (Throwable upErr) {
                    item.status = "error";
                    item.error = upErr.getMessage() != null ? upErr.getMessage() : "Google Drive upload failed";
                }
            } else {
                item.autoSaved = saveFileToDownloadsSkytunes(finalFile, cleanName, mimeType);
                item.status = "completed";
                item.percent = 100;
                job.stageLabel = formatSongStage(songNum, total, item.title, 100, pathUsed);
            }
            item.durationMs = Math.max(1L, System.currentTimeMillis() - trackStartMs);
            logEngineEvent("I", "Track #" + item.index + " \"" + item.title + "\" engine=" + item.engineUsed
                    + " version=" + item.engineVersion + " path=" + pathUsed
                    + " status=" + item.status + " audioDurMs=" + verifiedDurMs + " elapsedMs=" + item.durationMs
                    + (item.primaryFailureReason != null ? " primaryFailure=\"" + item.primaryFailureReason + "\"" : "")
                    + (serverFailureReason != null ? " serverFailure=\"" + serverFailureReason + "\"" : ""));
            return true;
        } catch (PausedByUserException pausedErr) {
            return false;
        } catch (Throwable err) {
            if (job.paused || job.cancelled) return false;
            item.status = "error";
            item.durationMs = Math.max(1L, System.currentTimeMillis() - trackStartMs);
            item.error = err.getMessage() != null ? err.getMessage() : "Extraction failed";
            logEngineEvent("E", "Track #" + item.index + " \"" + item.title + "\" path=" + item.pathUsed
                    + " ERROR (" + item.durationMs + "ms): " + item.error);
            return true;
        }
    }

    private void evictOldAutoSavedCache(BatchJob job, int currentIndex) {
        int evictUpTo = currentIndex - 5;
        if (evictUpTo < 1) return;
        for (int idx = 1; idx <= evictUpTo; idx++) {
            int pos = idx - 1;
            if (pos >= 0 && pos < job.items.size() && job.items.get(pos).autoSaved) {
                ReadyFile oldRf = job.filesByIndex.remove(idx);
                if (oldRf != null && oldRf.file != null && oldRf.file.exists()) {
                    try {
                        oldRf.file.delete();
                    } catch (Throwable ignored) {
                    }
                }
            }
        }
    }

    private boolean saveFileToDownloadsSkytunes(File srcFile, String fileName, String mimeType) {
        if (context == null || srcFile == null || !srcFile.exists()) return false;
        String safeName = sanitizeFilename(
                fileName != null && fileName.contains(".") ? fileName.substring(0, fileName.lastIndexOf('.')) : fileName,
                fileName != null && fileName.contains(".") ? fileName.substring(fileName.lastIndexOf('.') + 1) : "mp3");
        String effMime = (mimeType != null && !mimeType.isEmpty()) ? mimeType : "audio/mpeg";

        if (SkytunesAutoSaveHelper.hasCustomFolder(context)
                && SkytunesAutoSaveHelper.writeFileToCustomFolder(context, srcFile, safeName, effMime)) {
            return true;
        }

        if (Build.VERSION.SDK_INT >= 29) {
            if (writeFileViaMediaStoreDownloads(srcFile, safeName, effMime)) {
                return true;
            }
        }

        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        File targetDir = new File(dir, "Skytunes");
        if (!targetDir.exists()) targetDir.mkdirs();
        File outFile = new File(targetDir, safeName);
        if (!targetDir.canWrite()) {
            File appDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (appDir != null) {
                File subDir = new File(appDir, "Skytunes");
                if (!subDir.exists()) subDir.mkdirs();
                outFile = new File(subDir, safeName);
            }
        }
        FileInputStream fis = null;
        FileOutputStream fos = null;
        try {
            fis = new FileInputStream(srcFile);
            fos = new FileOutputStream(outFile, false);
            byte[] buf = new byte[16384];
            int n;
            while ((n = fis.read(buf)) != -1) {
                fos.write(buf, 0, n);
            }
            fos.flush();
            MediaScannerConnection.scanFile(
                    context,
                    new String[]{outFile.getAbsolutePath()},
                    new String[]{effMime},
                    null);
            return true;
        } catch (Throwable ignored) {
            return false;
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

    private boolean writeFileViaMediaStoreDownloads(File srcFile, String fileName, String mimeType) {
        FileInputStream fis = null;
        try {
            Class<?> downloadsClass = Class.forName("android.provider.MediaStore$Downloads");
            Field uriField = downloadsClass.getField("EXTERNAL_CONTENT_URI");
            Uri collection = (Uri) uriField.get(null);

            ContentValues values = new ContentValues();
            values.put("_display_name", fileName);
            values.put("mime_type", mimeType);
            values.put("relative_path", Environment.DIRECTORY_DOWNLOADS + "/Skytunes");
            values.put("is_pending", 1);

            ContentResolver resolver = context.getContentResolver();
            Uri itemUri = resolver.insert(collection, values);
            if (itemUri == null) return false;

            OutputStream os = resolver.openOutputStream(itemUri);
            if (os == null) return false;
            fis = new FileInputStream(srcFile);
            try {
                byte[] buf = new byte[16384];
                int n;
                while ((n = fis.read(buf)) != -1) {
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
        } finally {
            if (fis != null) {
                try {
                    fis.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private static boolean isSameContainerMime(String a, String b) {
        String na = a == null ? "" : a.split(";")[0].trim().toLowerCase(Locale.US);
        String nb = b == null ? "" : b.split(";")[0].trim().toLowerCase(Locale.US);
        if (na.isEmpty() || nb.isEmpty()) return false;
        if (na.equals(nb)) return true;
        boolean aMp4 = na.contains("audio/mp4") || na.contains("mp4a");
        boolean bMp4 = nb.contains("audio/mp4") || nb.contains("mp4a");
        if (aMp4 && bMp4) return true;
        boolean aWebm = na.contains("webm") || na.contains("opus");
        boolean bWebm = nb.contains("webm") || nb.contains("opus");
        if (aWebm && bWebm) return true;
        boolean aMp3 = na.contains("mpeg") || na.contains("mp3");
        boolean bMp3 = nb.contains("mpeg") || nb.contains("mp3");
        return aMp3 && bMp3;
    }

    private AudioStreamCandidate downloadStreamWithProgress(
            BatchJob job,
            TrackEntry item,
            AudioStreamCandidate initialStream,
            File destFile,
            boolean wantOpus,
            int songNum,
            int totalSongs) throws IOException {
        final long chunkSize = CONVERTER_CHUNK_SIZE_BYTES;
        AudioStreamCandidate currentStream = initialStream;
        FileOutputStream fos = new FileOutputStream(destFile, false);
        long startNs = System.nanoTime();
        long lastEmitMs = 0L;
        long bytesReadTotal = 0L;
        long totalBytes = -1L;
        boolean useRanged = true;
        int chunkNumber = 0;
        int retriesUsed = 0;
        byte[] buf = new byte[32768];

        try {
            while (true) {
                if (job.paused) {
                    throw new PausedByUserException();
                }
                if (job.cancelled) {
                    throw new IOException("Cancelled by user");
                }
                long rangeEnd = totalBytes > 0
                        ? Math.min(totalBytes - 1L, bytesReadTotal + chunkSize - 1L)
                        : bytesReadTotal + chunkSize - 1L;

                HttpURLConnection conn = (HttpURLConnection) new URL(currentStream.url).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("User-Agent", currentStream.userAgent);
                conn.setRequestProperty("Accept", "*/*");
                if (currentStream.referer != null && !currentStream.referer.isEmpty()) {
                    conn.setRequestProperty("Referer", currentStream.referer);
                }
                if (currentStream.origin != null && !currentStream.origin.isEmpty() && !currentStream.url.contains("googlevideo.com")) {
                    conn.setRequestProperty("Origin", currentStream.origin);
                }
                if (useRanged) {
                    conn.setRequestProperty("Range", "bytes=" + bytesReadTotal + "-" + rangeEnd);
                }

                int code = conn.getResponseCode();
                if (code == 416 && bytesReadTotal > 0L) {
                    conn.disconnect();
                    break;
                }

                if ((code == 403 || code == 410 || code == 503) && retriesUsed < MAX_CDN_403_RETRIES) {
                    conn.disconnect();
                    int attemptIdx = retriesUsed;
                    retriesUsed++;
                    logEngineEvent("W", "CDN failure clientType=" + currentStream.clientType
                            + " statusCode=" + code + " bytesReceived=" + bytesReadTotal
                            + " chunkNumber=" + chunkNumber + " retry=" + retriesUsed + "/" + MAX_CDN_403_RETRIES);

                    long backoffMs = 1000L * (1L << Math.min(4, attemptIdx));
                    try {
                        Thread.sleep(backoffMs);
                    } catch (InterruptedException ignored) {
                    }
                    if (job.paused) {
                        throw new PausedByUserException();
                    }
                    if (job.cancelled) {
                        throw new IOException("Cancelled by user");
                    }

                    AudioStreamCandidate refreshed = resolveAudioStream(
                            item.videoId, job.format, wantOpus, job.cookies, currentStream.clientType);
                    boolean refreshOk = refreshed != null && refreshed.url != null && !refreshed.url.isEmpty();
                    logEngineEvent("I", "URL refresh urlRefreshSuccess=" + refreshOk
                            + " prevClient=" + currentStream.clientType
                            + " nextClient=" + (refreshOk ? refreshed.clientType : "none")
                            + " resumeFromByte=" + bytesReadTotal);

                    if (refreshOk) {
                        boolean sameContainer = isSameContainerMime(currentStream.mimeType, refreshed.mimeType);
                        currentStream = refreshed;
                        if (!sameContainer && bytesReadTotal > 0L) {
                            try {
                                fos.close();
                            } catch (IOException ignored) {
                            }
                            fos = new FileOutputStream(destFile, false);
                            bytesReadTotal = 0L;
                            totalBytes = -1L;
                        }
                        useRanged = true;
                        continue;
                    }
                }

                if (code < 200 || code >= 300) {
                    conn.disconnect();
                    logEngineEvent("E", "Download aborted clientType=" + currentStream.clientType
                            + " statusCode=" + code + " bytesReceived=" + bytesReadTotal
                            + " chunkNumber=" + chunkNumber + " urlRefreshSuccess=false");
                    throw new IOException("Audio CDN returned HTTP " + code
                            + " (client=" + currentStream.clientType
                            + ", bytes=" + bytesReadTotal
                            + ", chunk=" + chunkNumber + ")");
                }

                if (code == 206) {
                    String cr = conn.getHeaderField("Content-Range");
                    if (cr != null) {
                        int slash = cr.lastIndexOf('/');
                        if (slash >= 0 && slash + 1 < cr.length()) {
                            try {
                                totalBytes = Long.parseLong(cr.substring(slash + 1).trim());
                            } catch (NumberFormatException ignored) {
                            }
                        }
                    }
                } else {
                    useRanged = false;
                    String clHeader = conn.getHeaderField("Content-Length");
                    if (clHeader != null && !clHeader.isEmpty()) {
                        try {
                            totalBytes = Long.parseLong(clHeader.trim());
                        } catch (NumberFormatException ignored) {
                        }
                    }
                    if (totalBytes <= 0) {
                        totalBytes = conn.getContentLength();
                    }
                }

                InputStream in = new BufferedInputStream(conn.getInputStream());
                long chunkBytes = 0L;
                try {
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        if (job.paused) {
                            throw new PausedByUserException();
                        }
                        if (job.cancelled) {
                            throw new IOException("Cancelled by user");
                        }
                        fos.write(buf, 0, n);
                        bytesReadTotal += n;
                        chunkBytes += n;

                        long nowMs = System.currentTimeMillis();
                        if (nowMs - lastEmitMs >= 180L) {
                            lastEmitMs = nowMs;
                            double elapsedSec = Math.max(0.08, (System.nanoTime() - startNs) / 1_000_000_000.0);
                            double bps = bytesReadTotal / elapsedSec;
                            item.speed = formatBytesPerSec(bps);
                            job.currentSpeed = item.speed;
                            if (totalBytes > 0) {
                                item.percent = Math.min(94.0, (bytesReadTotal * 94.0) / totalBytes);
                                long remBytes = Math.max(0L, totalBytes - bytesReadTotal);
                                long etaSec = bps > 10 ? (long) (remBytes / bps) : 0L;
                                item.eta = String.format(Locale.US, "%02d:%02d", etaSec / 60, etaSec % 60);
                            } else {
                                item.percent = Math.min(90.0, item.percent + 2.0);
                            }
                            job.stageLabel = formatSongStage(songNum, totalSongs, item.title, item.percent, "phone");
                            updateJobOverallPercent(job);
                            broadcastJob(job);
                        }
                    }
                } finally {
                    try {
                        in.close();
                    } catch (IOException ignored) {
                    }
                    conn.disconnect();
                }

                chunkNumber++;
                if (!useRanged || chunkBytes == 0L) break;
                if (totalBytes > 0L && bytesReadTotal >= totalBytes) break;
            }
            fos.flush();
            item.percent = 94;
            return currentStream;
        } finally {
            try {
                fos.close();
            } catch (IOException ignored) {
            }
        }
    }

    private boolean remuxToM4a(File rawFile, File outFile) {
        MediaExtractor extractor = null;
        MediaMuxer muxer = null;
        try {
            extractor = new MediaExtractor();
            extractor.setDataSource(rawFile.getAbsolutePath());
            int audioTrackIdx = -1;
            MediaFormat audioFormat = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat fmt = extractor.getTrackFormat(i);
                String mime = fmt.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    audioTrackIdx = i;
                    audioFormat = fmt;
                    break;
                }
            }
            if (audioTrackIdx < 0 || audioFormat == null) return false;
            extractor.selectTrack(audioTrackIdx);

            muxer = new MediaMuxer(outFile.getAbsolutePath(), MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            int muxTrack = muxer.addTrack(audioFormat);
            muxer.start();

            ByteBuffer buffer = ByteBuffer.allocate(256 * 1024);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            while (true) {
                int sampleSize = extractor.readSampleData(buffer, 0);
                if (sampleSize < 0) break;
                info.offset = 0;
                info.size = sampleSize;
                info.presentationTimeUs = Math.max(0L, extractor.getSampleTime());
                info.flags = extractor.getSampleFlags();
                muxer.writeSampleData(muxTrack, buffer, info);
                extractor.advance();
            }
            muxer.stop();
            return outFile.exists() && outFile.length() > 1024;
        } catch (Throwable ignored) {
            if (outFile.exists()) outFile.delete();
            return false;
        } finally {
            if (muxer != null) {
                try {
                    muxer.release();
                } catch (Throwable ignored) {
                }
            }
            if (extractor != null) {
                try {
                    extractor.release();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private boolean decodeToWav(File rawFile, File wavFile) {
        MediaExtractor extractor = null;
        MediaCodec codec = null;
        FileOutputStream fos = null;
        try {
            extractor = new MediaExtractor();
            extractor.setDataSource(rawFile.getAbsolutePath());
            int audioTrackIdx = -1;
            MediaFormat format = null;
            String mime = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat f = extractor.getTrackFormat(i);
                String m = f.getString(MediaFormat.KEY_MIME);
                if (m != null && m.startsWith("audio/")) {
                    audioTrackIdx = i;
                    format = f;
                    mime = m;
                    break;
                }
            }
            if (audioTrackIdx < 0 || format == null || mime == null) return false;
            extractor.selectTrack(audioTrackIdx);

            int sampleRate = format.containsKey(MediaFormat.KEY_SAMPLE_RATE)
                    ? format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                    : 44100;
            int channels = format.containsKey(MediaFormat.KEY_CHANNEL_COUNT)
                    ? format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                    : 2;

            codec = MediaCodec.createDecoderByType(mime);
            codec.configure(format, null, null, 0);
            codec.start();

            fos = new FileOutputStream(wavFile);
            byte[] header = buildWavHeader(sampleRate, channels, 0);
            fos.write(header);

            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean sawInputEOS = false;
            boolean sawOutputEOS = false;
            int totalPcmBytes = 0;

            while (!sawOutputEOS) {
                if (!sawInputEOS) {
                    int inIdx = codec.dequeueInputBuffer(10000);
                    if (inIdx >= 0) {
                        ByteBuffer inBuf = codec.getInputBuffer(inIdx);
                        int sampleSize = inBuf != null ? extractor.readSampleData(inBuf, 0) : -1;
                        if (sampleSize < 0) {
                            codec.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            sawInputEOS = true;
                        } else {
                            long pts = extractor.getSampleTime();
                            codec.queueInputBuffer(inIdx, 0, sampleSize, pts, 0);
                            extractor.advance();
                        }
                    }
                }

                int outIdx = codec.dequeueOutputBuffer(info, 10000);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat outFmt = codec.getOutputFormat();
                    if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                        sampleRate = outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    }
                    if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        channels = outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    }
                } else if (outIdx >= 0) {
                    ByteBuffer outBuf = codec.getOutputBuffer(outIdx);
                    if (outBuf != null && info.size > 0) {
                        outBuf.position(info.offset);
                        outBuf.limit(info.offset + info.size);
                        byte[] pcm = new byte[info.size];
                        outBuf.get(pcm);
                        fos.write(pcm);
                        totalPcmBytes += pcm.length;
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        sawOutputEOS = true;
                    }
                }
            }
            fos.flush();
            fos.close();
            fos = null;

            // Patch RIFF WAV sizes cleanly
            java.io.RandomAccessFile raf = new java.io.RandomAccessFile(wavFile, "rw");
            try {
                raf.seek(0);
                raf.write(buildWavHeader(sampleRate, channels, totalPcmBytes));
            } finally {
                raf.close();
            }
            return totalPcmBytes > 1024;
        } catch (Throwable ignored) {
            if (wavFile.exists()) wavFile.delete();
            return false;
        } finally {
            if (fos != null) {
                try {
                    fos.close();
                } catch (IOException ignored) {
                }
            }
            if (codec != null) {
                try {
                    codec.stop();
                    codec.release();
                } catch (Throwable ignored) {
                }
            }
            if (extractor != null) {
                try {
                    extractor.release();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private static byte[] buildWavHeader(int sampleRate, int channels, int pcmDataLen) {
        byte[] h = new byte[44];
        int byteRate = sampleRate * channels * 2;
        int totalDataLen = pcmDataLen + 36;
        h[0] = 'R'; h[1] = 'I'; h[2] = 'F'; h[3] = 'F';
        h[4] = (byte) (totalDataLen & 0xff);
        h[5] = (byte) ((totalDataLen >> 8) & 0xff);
        h[6] = (byte) ((totalDataLen >> 16) & 0xff);
        h[7] = (byte) ((totalDataLen >> 24) & 0xff);
        h[8] = 'W'; h[9] = 'A'; h[10] = 'V'; h[11] = 'E';
        h[12] = 'f'; h[13] = 'm'; h[14] = 't'; h[15] = ' ';
        h[16] = 16; h[17] = 0; h[18] = 0; h[19] = 0;
        h[20] = 1; h[21] = 0;
        h[22] = (byte) channels; h[23] = 0;
        h[24] = (byte) (sampleRate & 0xff);
        h[25] = (byte) ((sampleRate >> 8) & 0xff);
        h[26] = (byte) ((sampleRate >> 16) & 0xff);
        h[27] = (byte) ((sampleRate >> 24) & 0xff);
        h[28] = (byte) (byteRate & 0xff);
        h[29] = (byte) ((byteRate >> 8) & 0xff);
        h[30] = (byte) ((byteRate >> 16) & 0xff);
        h[31] = (byte) ((byteRate >> 24) & 0xff);
        h[32] = (byte) (channels * 2); h[33] = 0;
        h[34] = 16; h[35] = 0;
        h[36] = 'd'; h[37] = 'a'; h[38] = 't'; h[39] = 'a';
        h[40] = (byte) (pcmDataLen & 0xff);
        h[41] = (byte) ((pcmDataLen >> 8) & 0xff);
        h[42] = (byte) ((pcmDataLen >> 16) & 0xff);
        h[43] = (byte) ((pcmDataLen >> 24) & 0xff);
        return h;
    }

    private String[] discoverYtmateMirrorConfig() {
        String[] entryUrls = new String[]{"https://y2mate.nu/", "https://ytmp3.as/"};
        for (String entryUrl : entryUrls) {
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(entryUrl).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(9000);
                conn.setReadTimeout(12000);
                conn.setRequestProperty("User-Agent", WEB_UA);
                conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
                int code = conn.getResponseCode();
                URL finalUrl = conn.getURL();
                String html = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
                conn.disconnect();
                if (code < 200 || code >= 300 || html.isEmpty()) continue;

                String origin = finalUrl.getProtocol() + "://" + finalUrl.getHost()
                        + (finalUrl.getPort() > 0 ? ":" + finalUrl.getPort() : "");
                Matcher keyM = Pattern.compile("decodeKey\\(\\s*['\"]([^'\"]+)['\"]\\s*\\)").matcher(html);
                if (!keyM.find()) {
                    keyM = Pattern.compile("apiKey\\s*=\\s*atob\\(\\s*['\"]([^'\"]+)['\"]\\.split\\(\\s*['\"]{2}\\s*\\)\\.reverse\\(\\)\\.join\\(\\s*['\"]{2}\\s*\\)\\s*\\)").matcher(html);
                    if (!keyM.find()) continue;
                }
                String revB64 = new StringBuilder(keyM.group(1)).reverse().toString();
                String apiKey = new String(Base64.decode(revB64, Base64.DEFAULT), StandardCharsets.UTF_8).trim();
                if (apiKey.isEmpty()) continue;

                Matcher jsM = Pattern.compile("<script[^>]+src=['\"]([^'\"]+\\.js(?:\\?[^'\"]*)?)['\"]", Pattern.CASE_INSENSITIVE).matcher(html);
                while (jsM.find()) {
                    String src = jsM.group(1);
                    if (src == null || src.contains("googletagmanager")) continue;
                    URL jsUrl = new URL(new URL(origin + "/"), src);
                    HttpURLConnection jsConn = (HttpURLConnection) jsUrl.openConnection();
                    jsConn.setConnectTimeout(9000);
                    jsConn.setReadTimeout(12000);
                    jsConn.setRequestProperty("User-Agent", WEB_UA);
                    jsConn.setRequestProperty("Referer", origin + "/");
                    int jsCode = jsConn.getResponseCode();
                    String jsTxt = new String(readStreamSafe(jsConn), StandardCharsets.UTF_8);
                    jsConn.disconnect();
                    if (jsCode < 200 || jsCode >= 300 || jsTxt.isEmpty()) continue;

                    Matcher epM = Pattern.compile("endpoint\\s*=\\s*atob\\(\\s*['\"]([^'\"]+)['\"]\\s*\\)").matcher(jsTxt);
                    if (!epM.find()) continue;
                    String endpoint = new String(Base64.decode(epM.group(1), Base64.DEFAULT), StandardCharsets.UTF_8).trim();
                    if (endpoint.isEmpty()) continue;

                    Matcher prefM = Pattern.compile("['\"]https://([a-z0-9-]+)\\.\\s*['\"]\\s*\\+\\s*endpoint\\s*\\+\\s*['\"]/api/v1/auth").matcher(jsTxt);
                    String prefix = prefM.find() ? prefM.group(1) : "eta";
                    String authOrigin = "https://" + prefix + "." + endpoint;

                    String workerUrl = "";
                    Matcher wkM = Pattern.compile("atob\\(\\s*['\"]([A-Za-z0-9+/=]{16,})['\"]\\s*\\)").matcher(jsTxt);
                    while (wkM.find()) {
                        try {
                            String decoded = new String(Base64.decode(wkM.group(1), Base64.DEFAULT), StandardCharsets.UTF_8).trim();
                            if (decoded.startsWith("https://") && decoded.contains("?")) {
                                workerUrl = decoded;
                                break;
                            }
                        } catch (Throwable ignored) {
                        }
                    }
                    return new String[]{origin, apiKey, endpoint, authOrigin, workerUrl};
                }
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    private AudioStreamCandidate resolveViaTubeApi(String videoId, String requestedFormat) {
        if (videoId == null || videoId.isEmpty()) return null;
        String fmt = "mp4".equalsIgnoreCase(requestedFormat) ? "mp4" : "mp3";
        JSONObject cfg = readConfig();
        String apiKey = cfg.optString("tubeApiKey", "66d0abdc85f3b52ac9df11d95ebce90a");

        if (!cfg.has("tubeApiKey")) {
            try {
                HttpURLConnection tConn = (HttpURLConnection) new URL("https://tubeapi.org/").openConnection();
                tConn.setConnectTimeout(5000);
                tConn.setReadTimeout(5000);
                tConn.setRequestProperty("User-Agent", WEB_UA);
                if (tConn.getResponseCode() == 200) {
                    String html = new String(readStreamSafe(tConn), StandardCharsets.UTF_8);
                    Matcher m = Pattern.compile("apiKey\\s*=\\s*['\"]([a-f0-9]{20,})['\"]").matcher(html);
                    if (m.find()) {
                        apiKey = m.group(1);
                        cfg.put("tubeApiKey", apiKey);
                        saveConfig(cfg);
                    }
                }
                tConn.disconnect();
            } catch (Throwable ignored) {
            }
        }

        String[] workerEndpoints = new String[]{
                "https://royal-forest-deb8.holy-breeze-fec5.workers.dev",
                "https://hidden-sun-3c87.holy-breeze-fec5.workers.dev"
        };

        // Method A: Worker 1 (royal-forest-deb8)
        try {
            String initUrl = workerEndpoints[0] + "/?v=" + URLEncoder.encode(videoId, "UTF-8")
                    + "&f=" + fmt + "&e=i&api_key=" + URLEncoder.encode(apiKey, "UTF-8")
                    + "&_=" + System.currentTimeMillis();
            HttpURLConnection conn = (HttpURLConnection) new URL(initUrl).openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(12000);
            conn.setRequestProperty("User-Agent", WEB_UA);
            conn.setRequestProperty("Referer", "https://tubeapi.org/");
            int code = conn.getResponseCode();
            String txt = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
            conn.disconnect();

            if (code == 200 && txt.trim().startsWith("{")) {
                JSONObject json = new JSONObject(txt);
                String statusUrl = json.optString("statusUrl", "");
                if (!statusUrl.isEmpty()) {
                    String pollTarget = statusUrl;
                    String downloadUrl = "";
                    for (int i = 0; i < 28; i++) {
                        String b64Target = Base64.encodeToString(pollTarget.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                        String pollUrl = workerEndpoints[0] + "/?u=" + URLEncoder.encode(b64Target, "UTF-8")
                                + "&e=p&api_key=" + URLEncoder.encode(apiKey, "UTF-8")
                                + "&_=" + System.currentTimeMillis();
                        HttpURLConnection pConn = (HttpURLConnection) new URL(pollUrl).openConnection();
                        pConn.setConnectTimeout(10000);
                        pConn.setReadTimeout(10000);
                        pConn.setRequestProperty("User-Agent", WEB_UA);
                        pConn.setRequestProperty("Referer", "https://tubeapi.org/");
                        int pCode = pConn.getResponseCode();
                        String pTxt = new String(readStreamSafe(pConn), StandardCharsets.UTF_8);
                        pConn.disconnect();
                        if (pCode != 200 || !pTxt.trim().startsWith("{")) break;
                        JSONObject pJson = new JSONObject(pTxt);
                        if ("completed".equals(pJson.optString("status")) && !pJson.optString("downloadUrl", "").isEmpty()) {
                            String rawDl = pJson.optString("downloadUrl");
                            String b64Dl = Base64.encodeToString(rawDl.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                            downloadUrl = workerEndpoints[0] + "/?u=" + URLEncoder.encode(b64Dl, "UTF-8")
                                    + "&e=d&r=y2mate.gs&api_key=" + URLEncoder.encode(apiKey, "UTF-8")
                                    + "&_=" + System.currentTimeMillis();
                            break;
                        }
                        if ("fail".equals(pJson.optString("status")) || pJson.optInt("error", 0) > 0) {
                            break;
                        }
                        try {
                            Thread.sleep(1500L);
                        } catch (InterruptedException ignored) {
                            break;
                        }
                    }

                    if (!downloadUrl.isEmpty()) {
                        logEngineEvent("I", "Resolved via TubeAPI Worker 1 video=" + videoId);
                        return new AudioStreamCandidate(
                                downloadUrl, "audio/mpeg", WEB_UA, "https://tubeapi.org/", "https://tubeapi.org", "TUBEAPI:worker1", 192000);
                    }
                }
            }
        } catch (Throwable err) {
            logEngineEvent("W", "TubeAPI Worker 1 error: " + err.getMessage());
        }

        // Method B: Worker 2 (hidden-sun-3c87)
        try {
            String init2Url = workerEndpoints[1] + "/?e=i&v=" + URLEncoder.encode(videoId, "UTF-8")
                    + "&api_key=" + URLEncoder.encode(apiKey, "UTF-8")
                    + "&_=" + System.currentTimeMillis();
            HttpURLConnection conn2 = (HttpURLConnection) new URL(init2Url).openConnection();
            conn2.setConnectTimeout(10000);
            conn2.setReadTimeout(12000);
            conn2.setRequestProperty("User-Agent", WEB_UA);
            conn2.setRequestProperty("Referer", "https://tubeapi.org/");
            int code2 = conn2.getResponseCode();
            String txt2 = new String(readStreamSafe(conn2), StandardCharsets.UTF_8);
            conn2.disconnect();

            if (code2 == 200 && txt2.trim().startsWith("{")) {
                JSONObject json2 = new JSONObject(txt2);
                String link = json2.optString("link", "");
                if (!link.isEmpty() && "ok".equalsIgnoreCase(json2.optString("status", "ok"))) {
                    String b64Link = Base64.encodeToString(link.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
                    String downloadUrl2 = workerEndpoints[1] + "/?e=d&u=" + URLEncoder.encode(b64Link, "UTF-8")
                            + "&r=y2mate.gs&api_key=" + URLEncoder.encode(apiKey, "UTF-8")
                            + "&_=" + System.currentTimeMillis();
                    logEngineEvent("I", "Resolved via TubeAPI Worker 2 video=" + videoId);
                    return new AudioStreamCandidate(
                            downloadUrl2, "audio/mpeg", WEB_UA, "https://tubeapi.org/", "https://tubeapi.org", "TUBEAPI:worker2", 192000);
                }
            }
        } catch (Throwable err2) {
            logEngineEvent("W", "TubeAPI Worker 2 error: " + err2.getMessage());
        }

        return null;
    }

    private AudioStreamCandidate resolveAudioViaYtmate(String videoId) {
        if (videoId == null || videoId.isEmpty()) return null;
        JSONObject cfg = readConfig();
        List<String[]> mirrors = new ArrayList<String[]>();
        String cachedOrigin = cfg.optString("ytmateOrigin", "");
        String cachedKey = cfg.optString("ytmateApiKey", "");
        String cachedEndpoint = cfg.optString("ytmateEndpoint", "");
        String cachedAuth = cfg.optString("ytmateAuthOrigin", "");
        String cachedWorker = cfg.optString("ytmateWorkerUrl", "");
        if (!cachedOrigin.isEmpty() && !cachedKey.isEmpty() && !cachedAuth.isEmpty()) {
            mirrors.add(new String[]{cachedOrigin, cachedKey, cachedEndpoint, cachedAuth, cachedWorker});
        }

        String[] live = discoverYtmateMirrorConfig();
        if (live != null) {
            mirrors.add(0, live);
            try {
                cfg.put("ytmateOrigin", live[0]);
                cfg.put("ytmateApiKey", live[1]);
                cfg.put("ytmateEndpoint", live[2]);
                cfg.put("ytmateAuthOrigin", live[3]);
                cfg.put("ytmateWorkerUrl", live[4]);
                saveConfig(cfg);
            } catch (Throwable ignored) {
            }
        }
        mirrors.add(new String[]{
                "https://y2mate.gs",
                "y2mate_3bf573e166560094af6dd7eae06709db866e5b28dfb0189b8a9f254ff8119aee",
                "etacloud.org",
                "https://eta.etacloud.org",
                "https://fancy-sea-5d3d.holy-breeze-fec5.workers.dev/?m=i"
        });

        for (String[] m : mirrors) {
            String siteOrigin = m[0];
            String apiKey = m[1];
            String endpoint = m[2] == null ? "ytmate" : m[2];
            String authOrigin = m[3];
            String workerUrl = m[4];
            String referer = siteOrigin + "/";
            String progressUrl = "";
            String downloadUrl = "";

            try {
                HttpURLConnection authConn = (HttpURLConnection) new URL(
                        authOrigin + "/api/v1/auth?api_key=" + URLEncoder.encode(apiKey, "UTF-8") + "&_=" + System.currentTimeMillis()
                ).openConnection();
                authConn.setConnectTimeout(10000);
                authConn.setReadTimeout(12000);
                authConn.setRequestProperty("User-Agent", WEB_UA);
                authConn.setRequestProperty("Referer", referer);
                authConn.setRequestProperty("Origin", siteOrigin);
                int authCode = authConn.getResponseCode();
                String authTxt = new String(readStreamSafe(authConn), StandardCharsets.UTF_8);
                authConn.disconnect();
                if (authCode == 200 && authTxt.trim().startsWith("{")) {
                    JSONObject authJson = new JSONObject(authTxt);
                    String token = authJson.optString("key", "");
                    if (!token.isEmpty() && authJson.optInt("err", 0) == 0 && authJson.optInt("error", 0) == 0) {
                        HttpURLConnection initConn = (HttpURLConnection) new URL(
                                authOrigin + "/api/v1/init?_=" + System.currentTimeMillis()
                        ).openConnection();
                        initConn.setConnectTimeout(10000);
                        initConn.setReadTimeout(12000);
                        initConn.setRequestProperty("User-Agent", WEB_UA);
                        initConn.setRequestProperty("Referer", referer);
                        initConn.setRequestProperty("Origin", siteOrigin);
                        initConn.setRequestProperty("Authorization", "Bearer " + token);
                        int initCode = initConn.getResponseCode();
                        String initTxt = new String(readStreamSafe(initConn), StandardCharsets.UTF_8);
                        initConn.disconnect();
                        if (initCode == 200 && initTxt.trim().startsWith("{")) {
                            JSONObject initJson = new JSONObject(initTxt);
                            String convertUrl = initJson.optString("convertURL", "");
                            if (!convertUrl.isEmpty()) {
                                String nextUrl = convertUrl;
                                for (int hop = 0; hop < 3; hop++) {
                                    String base = nextUrl.split("&v=")[0];
                                    String sep = base.contains("?") ? "&" : "?";
                                    String fullConvUrl = base + sep + "v=" + URLEncoder.encode(videoId, "UTF-8")
                                            + "&f=mp3&_=" + System.currentTimeMillis();
                                    HttpURLConnection convConn = (HttpURLConnection) new URL(fullConvUrl).openConnection();
                                    convConn.setConnectTimeout(12000);
                                    convConn.setReadTimeout(15000);
                                    convConn.setRequestProperty("User-Agent", WEB_UA);
                                    convConn.setRequestProperty("Referer", referer);
                                    convConn.setRequestProperty("Origin", siteOrigin);
                                    int convCode = convConn.getResponseCode();
                                    String convTxt = new String(readStreamSafe(convConn), StandardCharsets.UTF_8);
                                    convConn.disconnect();
                                    if (convCode != 200 || !convTxt.trim().startsWith("{")) break;
                                    JSONObject convJson = new JSONObject(convTxt);
                                    if (convJson.optInt("error", 0) > 0) break;
                                    if (convJson.optInt("redirect", 0) == 1 && !convJson.optString("redirectURL", "").isEmpty()) {
                                        nextUrl = convJson.optString("redirectURL", "");
                                        continue;
                                    }
                                    progressUrl = convJson.optString("progressURL", "");
                                    downloadUrl = convJson.optString("downloadURL", "");
                                    break;
                                }
                            }
                        }
                    }
                }
            } catch (Throwable ignored) {
            }

            if (downloadUrl.isEmpty() && workerUrl != null && !workerUrl.isEmpty()) {
                try {
                    String sep = workerUrl.contains("?") ? "&" : "?";
                    String wUrl = workerUrl + sep + "k=" + URLEncoder.encode(apiKey, "UTF-8")
                            + "&v=" + URLEncoder.encode(videoId, "UTF-8") + "&f=mp3&_=" + System.currentTimeMillis();
                    HttpURLConnection wConn = (HttpURLConnection) new URL(wUrl).openConnection();
                    wConn.setConnectTimeout(12000);
                    wConn.setReadTimeout(15000);
                    wConn.setRequestProperty("User-Agent", WEB_UA);
                    wConn.setRequestProperty("Referer", referer);
                    wConn.setRequestProperty("Origin", siteOrigin);
                    int wCode = wConn.getResponseCode();
                    String wTxt = new String(readStreamSafe(wConn), StandardCharsets.UTF_8);
                    wConn.disconnect();
                    if (wCode == 200 && wTxt.trim().startsWith("{")) {
                        JSONObject wJson = new JSONObject(wTxt);
                        if (wJson.optInt("error", 0) == 0) {
                            progressUrl = wJson.optString("progressURL", "");
                            downloadUrl = wJson.optString("downloadURL", "");
                        }
                    }
                } catch (Throwable ignored) {
                }
            }

            if (downloadUrl.isEmpty()) continue;

            if (!progressUrl.isEmpty()) {
                boolean failed = false;
                for (int attempt = 0; attempt < 28; attempt++) {
                    try {
                        String sep = progressUrl.contains("?") ? "&" : "?";
                        HttpURLConnection pConn = (HttpURLConnection) new URL(progressUrl + sep + "_=" + System.currentTimeMillis()).openConnection();
                        pConn.setConnectTimeout(10000);
                        pConn.setReadTimeout(10000);
                        pConn.setRequestProperty("User-Agent", WEB_UA);
                        pConn.setRequestProperty("Referer", referer);
                        pConn.setRequestProperty("Origin", siteOrigin);
                        int pCode = pConn.getResponseCode();
                        String pTxt = new String(readStreamSafe(pConn), StandardCharsets.UTF_8);
                        pConn.disconnect();
                        if (pCode != 200 || !pTxt.trim().startsWith("{")) break;
                        JSONObject pJson = new JSONObject(pTxt);
                        if (pJson.optInt("error", 0) > 0) {
                            failed = true;
                            break;
                        }
                        if (pJson.optInt("progress", 0) >= 3) break;
                        Thread.sleep(1500L);
                    } catch (Throwable ignored) {
                        break;
                    }
                }
                if (failed) continue;
            }

            // Probe downloadURL before accepting it so dead/403 mirror links don't poison the stream
            try {
                HttpURLConnection probeConn = (HttpURLConnection) new URL(downloadUrl).openConnection();
                probeConn.setInstanceFollowRedirects(true);
                probeConn.setConnectTimeout(10000);
                probeConn.setReadTimeout(12000);
                probeConn.setRequestProperty("User-Agent", WEB_UA);
                probeConn.setRequestProperty("Accept", "*/*");
                probeConn.setRequestProperty("Referer", referer);
                probeConn.setRequestProperty("Origin", siteOrigin);
                probeConn.setRequestProperty("Range", "bytes=0-511");
                int probeCode = probeConn.getResponseCode();
                String probeCt = probeConn.getContentType();
                probeConn.disconnect();
                if (probeCode >= 200 && probeCode < 300) {
                    String mime = (probeCt != null && probeCt.toLowerCase(Locale.US).startsWith("audio/"))
                            ? probeCt.split(";")[0].trim()
                            : "audio/mpeg";
                    return new AudioStreamCandidate(downloadUrl, mime, WEB_UA, referer, siteOrigin, "YTMATE:" + endpoint, 192000);
                }
                logEngineEvent("W", "YTMate probe failed endpoint=" + endpoint + " statusCode=" + probeCode);
            } catch (Throwable probeErr) {
                logEngineEvent("W", "YTMate probe error endpoint=" + endpoint + " err=" + probeErr.getMessage());
            }
        }
        return null;
    }

    private AudioStreamCandidate resolveViaInnerTubeProfiles(
            String videoId,
            ClientProfile[] profiles,
            String visitorData,
            boolean preferOpus,
            String cookieHeader) {
        for (ClientProfile p : profiles) {
            try {
                JSONObject client = new JSONObject();
                client.put("clientName", p.clientName);
                client.put("clientVersion", p.clientVersion);
                client.put("hl", "en");
                client.put("gl", "US");
                if (!p.deviceMake.isEmpty()) client.put("deviceMake", p.deviceMake);
                if (!p.deviceModel.isEmpty()) client.put("deviceModel", p.deviceModel);
                if (!p.osName.isEmpty()) client.put("osName", p.osName);
                if (!p.osVersion.isEmpty()) client.put("osVersion", p.osVersion);
                if (p.androidSdkVersion > 0) client.put("androidSdkVersion", p.androidSdkVersion);
                if (!visitorData.isEmpty()) client.put("visitorData", visitorData);

                JSONObject ctx = new JSONObject();
                ctx.put("client", client);
                if (p.isThirdPartyEmbed) {
                    JSONObject tp = new JSONObject();
                    tp.put("embedUrl", "https://www.youtube.com/watch?v=" + videoId);
                    ctx.put("thirdParty", tp);
                }

                JSONObject payload = new JSONObject();
                payload.put("context", ctx);
                payload.put("videoId", videoId);
                payload.put("contentCheckOk", true);
                payload.put("racyCheckOk", true);

                HttpURLConnection conn = (HttpURLConnection)
                        new URL("https://www.youtube.com/youtubei/v1/player?prettyPrint=false").openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(15000);
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setRequestProperty("User-Agent", p.userAgent);
                conn.setRequestProperty("X-YouTube-Client-Name", p.clientId);
                conn.setRequestProperty("X-YouTube-Client-Version", p.clientVersion);
                conn.setRequestProperty("Origin", "https://www.youtube.com");
                conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
                if (!visitorData.isEmpty()) {
                    conn.setRequestProperty("X-Goog-Visitor-Id", visitorData);
                }
                if (cookieHeader != null && !cookieHeader.isEmpty()) {
                    conn.setRequestProperty("Cookie", cookieHeader);
                }
                conn.setDoOutput(true);
                OutputStream os = conn.getOutputStream();
                os.write(payload.toString().getBytes(StandardCharsets.UTF_8));
                os.flush();
                os.close();

                int code = conn.getResponseCode();
                String respText = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
                conn.disconnect();
                if (code < 200 || code >= 300 || respText.isEmpty()) {
                    logEngineEvent("W", "InnerTube HTTP failure clientType=" + p.profileKey + " statusCode=" + code);
                    continue;
                }

                JSONObject player = new JSONObject(respText);
                AudioStreamCandidate best = pickBestAudioCandidate(player, p.userAgent, p.profileKey, preferOpus);
                if (best != null) {
                    logEngineEvent("I", "Resolved video=" + videoId + " clientType=" + p.profileKey
                            + " mime=" + best.mimeType + " withCookies=" + (cookieHeader != null && !cookieHeader.isEmpty()));
                    return best;
                }
                JSONObject ps = player.optJSONObject("playabilityStatus");
                if (ps != null) {
                    logEngineEvent("W", "InnerTube unplayable clientType=" + p.profileKey
                            + " status=" + ps.optString("status", "")
                            + " reason=" + ps.optString("reason", ""));
                }
            } catch (Throwable err) {
                logEngineEvent("W", "InnerTube error clientType=" + p.profileKey + " msg=" + err.getMessage());
            }
        }
        return null;
    }

    private AudioStreamCandidate resolveAudioStream(
            String videoId,
            String requestedFormat,
            boolean preferOpus,
            String userCookies,
            String preferredClientKey) {
        if (videoId == null || videoId.isEmpty()) return null;

        String explicitCookies = parseCookieInputJava(userCookies);
        if (!explicitCookies.isEmpty()) {
            saveEncryptedCookiesJava(explicitCookies);
        }

        JSONObject cfg = readConfig();
        String visitorData = cfg.optString("visitorData", "");
        if (visitorData.isEmpty()) {
            String[] meta = fetchLiveYouTubeClientMeta();
            if (meta[1] != null && !meta[1].isEmpty()) {
                visitorData = meta[1];
                try {
                    if (meta[0] != null && !meta[0].isEmpty()) cfg.put("webClientVersion", meta[0]);
                    cfg.put("visitorData", visitorData);
                    saveConfig(cfg);
                } catch (Throwable ignored) {
                }
            }
        }

        ClientProfile[] baseProfiles = new ClientProfile[]{
                new ClientProfile(
                        "ANDROID_VR_1.61", "ANDROID_VR", "28",
                        cfg.optString("androidVrLatestVersion", "1.61.48"),
                        ANDROID_VR_UA,
                        "Oculus", "Quest 3", "Android", "12L", 32, false),
                new ClientProfile(
                        "ANDROID_VR", "ANDROID_VR", "28",
                        cfg.optString("androidVrVersion", "1.60.19"),
                        "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
                        "Oculus", "Quest 3", "Android", "12L", 32, false),
                new ClientProfile(
                        "IOS", "IOS", "5",
                        cfg.optString("iosVersion", "20.10.4"),
                        "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)",
                        "Apple", "iPhone16,2", "iOS", "18.3.2.22D82", 0, false),
                new ClientProfile(
                        "ANDROID", "ANDROID", "3",
                        cfg.optString("androidVersion", "20.10.38"),
                        "com.google.android.youtube/20.10.38 (Linux; U; Android 14; en_US; Pixel 8) gzip",
                        "Google", "Pixel 8", "Android", "14", 34, false)
        };

        ClientProfile[] profiles = baseProfiles;
        if (preferredClientKey != null && !preferredClientKey.isEmpty()) {
            List<ClientProfile> reordered = new ArrayList<ClientProfile>();
            for (ClientProfile cp : baseProfiles) {
                if (preferredClientKey.equals(cp.profileKey)) reordered.add(cp);
            }
            for (ClientProfile cp : baseProfiles) {
                if (!preferredClientKey.equals(cp.profileKey)) reordered.add(cp);
            }
            profiles = reordered.toArray(new ClientProfile[0]);
        }

        // 1. Primary path: TubeAPI / YTMate Cloud Engine (handles BotGuard & PO token restrictions with NO cookies)
        AudioStreamCandidate tubeApiStream = resolveViaTubeApi(videoId, requestedFormat);
        if (tubeApiStream != null) {
            return tubeApiStream;
        }

        AudioStreamCandidate ytmateStream = resolveAudioViaYtmate(videoId);
        if (ytmateStream != null) {
            return ytmateStream;
        }

        // 2. Secondary path: Direct InnerTube (ANDROID_VR / IOS / ANDROID) with NO cookies for normal public videos
        AudioStreamCandidate noCookie = resolveViaInnerTubeProfiles(videoId, profiles, visitorData, preferOpus, "");
        if (noCookie != null) return noCookie;

        // 3. Optional encrypted cookie fallback ONLY (age-restricted / members-only / gated videos)
        String fallbackCookies = !explicitCookies.isEmpty() ? explicitCookies : loadEncryptedCookiesJava();
        if (fallbackCookies != null && !fallbackCookies.isEmpty()) {
            AudioStreamCandidate cookieMatch = resolveViaInnerTubeProfiles(
                    videoId, profiles, visitorData, preferOpus, fallbackCookies);
            if (cookieMatch != null) return cookieMatch;

            try {
                HttpURLConnection conn = (HttpURLConnection)
                        new URL("https://www.youtube.com/watch?v=" + videoId + "&hl=en").openConnection();
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(15000);
                conn.setRequestProperty("User-Agent", WEB_UA);
                conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
                conn.setRequestProperty("Cookie", fallbackCookies);
                String html = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
                conn.disconnect();
                String jsonStr = extractEmbeddedJsonObject(html, "var ytInitialPlayerResponse =");
                if (jsonStr == null) jsonStr = extractEmbeddedJsonObject(html, "ytInitialPlayerResponse =");
                if (jsonStr != null) {
                    JSONObject player = new JSONObject(jsonStr);
                    AudioStreamCandidate best = pickBestAudioCandidate(player, WEB_UA, "WEB_HTML_COOKIES", preferOpus);
                    if (best != null) return best;
                }
            } catch (Throwable ignored) {
            }
        }

        return null;
    }

    private static String parseCookieInputJava(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "";
        String trimmed = raw.trim();
        StringBuilder sb = new StringBuilder();
        if (trimmed.contains("\t") || trimmed.startsWith("# Netscape")) {
            for (String line : trimmed.split("\\r?\\n")) {
                String c = line.trim();
                if (c.isEmpty()) continue;
                if (c.startsWith("#") && !c.startsWith("#HttpOnly_")) continue;
                if (c.startsWith("#HttpOnly_")) c = c.substring("#HttpOnly_".length());
                String[] cols = c.split("\t");
                if (cols.length >= 7) {
                    String dom = cols[0].toLowerCase(Locale.US);
                    if (dom.contains("youtube.com") || dom.contains("google.com") || dom.contains("youtu.be")) {
                        if (sb.length() > 0) sb.append("; ");
                        sb.append(cols[5].trim()).append('=').append(cols[6].trim());
                    }
                }
            }
            return sb.toString();
        }
        return trimmed.replaceFirst("(?i)^cookie:\\s*", "").replaceAll("[\\r\\n]+", "");
    }

    private AudioStreamCandidate pickBestAudioCandidate(
            JSONObject player,
            String userAgent,
            String clientType,
            boolean preferOpus) {
        if (player == null) return null;
        JSONObject sd = player.optJSONObject("streamingData");
        if (sd == null) return null;

        List<AudioStreamCandidate> list = new ArrayList<AudioStreamCandidate>();
        collectFormatsInto(sd.optJSONArray("adaptiveFormats"), userAgent, clientType, list);
        if (list.isEmpty()) {
            collectFormatsInto(sd.optJSONArray("formats"), userAgent, clientType, list);
        }
        if (list.isEmpty()) return null;

        AudioStreamCandidate best = null;
        for (AudioStreamCandidate c : list) {
            if (best == null) {
                best = c;
                continue;
            }
            if (preferOpus) {
                if (c.isWebmOpus && !best.isWebmOpus) {
                    best = c;
                } else if (c.isWebmOpus == best.isWebmOpus && c.bitrate > best.bitrate) {
                    best = c;
                }
            } else {
                if (c.isMp4Audio && !best.isMp4Audio) {
                    best = c;
                } else if (c.isMp4Audio == best.isMp4Audio && c.bitrate > best.bitrate) {
                    best = c;
                }
            }
        }
        return best;
    }

    private void collectFormatsInto(
            JSONArray arr,
            String userAgent,
            String clientType,
            List<AudioStreamCandidate> out) {
        if (arr == null) return;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject f = arr.optJSONObject(i);
            if (f == null) continue;
            String url = f.optString("url", "");
            if (url.isEmpty()) continue;
            String mime = f.optString("mimeType", "");
            String lower = mime.toLowerCase(Locale.US);
            if (!lower.startsWith("audio/")) continue;
            int bitrate = f.optInt("bitrate", f.optInt("averageBitrate", 128000));
            out.add(new AudioStreamCandidate(
                    url, mime.split(";")[0].trim(), userAgent, null, "https://www.youtube.com", clientType, bitrate));
        }
    }

    private JSONObject inspectSingleVideo(String videoId, String fallbackUrl) throws Exception {
        String title = "YouTube Track";
        double durationSec = 0;
        boolean foundMeta = false;

        // Fast oEmbed metadata lookup
        try {
            String oembedUrl = "https://www.youtube.com/oembed?url="
                    + URLEncoder.encode("https://www.youtube.com/watch?v=" + videoId, "UTF-8")
                    + "&format=json";
            HttpURLConnection conn = (HttpURLConnection) new URL(oembedUrl).openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("User-Agent", WEB_UA);
            if (conn.getResponseCode() == 200) {
                JSONObject o = new JSONObject(new String(readStreamSafe(conn), StandardCharsets.UTF_8));
                String t = o.optString("title", "").trim();
                String author = o.optString("author_name", "").trim();
                if (!t.isEmpty()) {
                    title = (!author.isEmpty() && !t.toLowerCase(Locale.US).contains(author.toLowerCase(Locale.US)))
                            ? author + " - " + t
                            : t;
                    foundMeta = true;
                }
            }
            conn.disconnect();
        } catch (Throwable ignored) {
        }

        // Try player metadata for exact duration & title fallback using unified ANDROID_VR profile
        try {
            JSONObject cfg = readConfig();
            JSONObject client = new JSONObject();
            client.put("clientName", "ANDROID_VR");
            client.put("clientVersion", cfg.optString("androidVrLatestVersion", "1.61.48"));
            client.put("hl", "en");
            client.put("gl", "US");
            client.put("deviceMake", "Oculus");
            client.put("deviceModel", "Quest 3");
            client.put("osName", "Android");
            client.put("osVersion", "12L");
            client.put("androidSdkVersion", 32);
            JSONObject ctx = new JSONObject();
            ctx.put("client", client);
            JSONObject payload = new JSONObject();
            payload.put("context", ctx);
            payload.put("videoId", videoId);

            HttpURLConnection conn = (HttpURLConnection)
                    new URL("https://www.youtube.com/youtubei/v1/player?prettyPrint=false").openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("User-Agent", ANDROID_VR_UA);
            conn.setRequestProperty("X-YouTube-Client-Name", "28");
            conn.setRequestProperty("X-YouTube-Client-Version", cfg.optString("androidVrLatestVersion", "1.61.48"));
            conn.setDoOutput(true);
            conn.getOutputStream().write(payload.toString().getBytes(StandardCharsets.UTF_8));
            if (conn.getResponseCode() == 200) {
                JSONObject player = new JSONObject(new String(readStreamSafe(conn), StandardCharsets.UTF_8));
                JSONObject vd = player.optJSONObject("videoDetails");
                if (vd != null) {
                    if (!foundMeta && !vd.optString("title", "").isEmpty()) {
                        title = vd.optString("title");
                    }
                    durationSec = vd.optDouble("lengthSeconds", 0);
                }
            }
            conn.disconnect();
        } catch (Throwable ignored) {
        }

        JSONObject entry = new JSONObject();
        entry.put("index", 1);
        entry.put("title", title);
        entry.put("url", "https://www.youtube.com/watch?v=" + videoId);
        if (durationSec > 0) entry.put("durationSec", durationSec);
        entry.put("status", "queued");
        entry.put("percent", 0);
        entry.put("speed", "0 B/s");
        entry.put("eta", "--:--");

        JSONArray arr = new JSONArray();
        arr.put(entry);

        JSONObject info = new JSONObject();
        info.put("title", title);
        info.put("isPlaylist", false);
        info.put("entries", arr);
        return info;
    }

    private JSONObject inspectPublicPlaylist(String playlistId) {
        JSONObject cfg = readConfig();
        String webVersion = cfg.optString("webClientVersion", DEFAULT_WEB_VERSION);
        List<TrackEntry> entries = new ArrayList<TrackEntry>();
        Set<String> seenIds = new HashSet<String>();
        String playlistTitle = "YouTube Playlist";

        // 1. Primary: InnerTube browse API ("VL" + listId)
        try {
            JSONObject browseJson = callInnerTubeBrowse("VL" + playlistId, null, webVersion);
            if (browseJson != null) {
                String t = extractPlaylistTitle(browseJson);
                if (t != null && !t.isEmpty()) playlistTitle = t;
                List<String> continuations = new ArrayList<String>();
                walkPlaylistJson(browseJson, entries, seenIds, continuations);

                // Follow up to 10 continuation pages (cap at 350 entries)
                int page = 0;
                while (entries.size() < MAX_PLAYLIST_ENTRIES && !continuations.isEmpty() && page < 10) {
                    page++;
                    String token = continuations.remove(0);
                    JSONObject nextJson = callInnerTubeBrowse(null, token, webVersion);
                    if (nextJson == null) break;
                    walkPlaylistJson(nextJson, entries, seenIds, continuations);
                }
            }
        } catch (Throwable ignored) {
        }

        // 2. Fallback: scrape https://www.youtube.com/playlist?list=... ytInitialData + continuations
        if (entries.isEmpty()) {
            try {
                HttpURLConnection conn = (HttpURLConnection)
                        new URL("https://www.youtube.com/playlist?list=" + URLEncoder.encode(playlistId, "UTF-8") + "&hl=en").openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("User-Agent", WEB_UA);
                conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
                String html = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
                conn.disconnect();

                String initialStr = extractEmbeddedJsonObject(html, "var ytInitialData = ");
                if (initialStr != null) {
                    JSONObject initJson = new JSONObject(initialStr);
                    String t = extractPlaylistTitle(initJson);
                    if (t != null && !t.isEmpty()) playlistTitle = t;
                    List<String> htmlContinuations = new ArrayList<String>();
                    walkPlaylistJson(initJson, entries, seenIds, htmlContinuations);

                    int page = 0;
                    while (entries.size() < MAX_PLAYLIST_ENTRIES && !htmlContinuations.isEmpty() && page < 10) {
                        page++;
                        String token = htmlContinuations.remove(0);
                        JSONObject nextJson = callInnerTubeBrowse(null, token, webVersion);
                        if (nextJson == null) break;
                        walkPlaylistJson(nextJson, entries, seenIds, htmlContinuations);
                    }
                }
            } catch (Throwable ignored) {
            }
        }

        if (entries.isEmpty()) return null;

        try {
            JSONArray arr = new JSONArray();
            for (int i = 0; i < entries.size() && i < MAX_PLAYLIST_ENTRIES; i++) {
                TrackEntry te = entries.get(i);
                te.index = i + 1;
                arr.put(te.toJson());
            }
            JSONObject resp = new JSONObject();
            resp.put("title", playlistTitle);
            resp.put("isPlaylist", true);
            resp.put("entries", arr);
            return resp;
        } catch (Throwable err) {
            return null;
        }
    }

    private JSONObject callInnerTubeBrowse(String browseId, String continuation, String webVersion) throws Exception {
        JSONObject client = new JSONObject();
        client.put("clientName", "WEB");
        client.put("clientVersion", webVersion);
        client.put("hl", "en");
        client.put("gl", "US");
        JSONObject ctx = new JSONObject();
        ctx.put("client", client);
        JSONObject payload = new JSONObject();
        payload.put("context", ctx);
        if (browseId != null) payload.put("browseId", browseId);
        if (continuation != null) payload.put("continuation", continuation);

        HttpURLConnection conn = (HttpURLConnection)
                new URL("https://www.youtube.com/youtubei/v1/browse?prettyPrint=false").openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(20000);
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("User-Agent", WEB_UA);
        conn.setRequestProperty("Accept-Language", "en-US,en;q=0.9");
        conn.setDoOutput(true);
        conn.getOutputStream().write(payload.toString().getBytes(StandardCharsets.UTF_8));
        int code = conn.getResponseCode();
        String txt = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
        conn.disconnect();
        if (code >= 200 && code < 300 && txt.trim().startsWith("{")) {
            return new JSONObject(txt);
        }
        return null;
    }

    private String extractPlaylistTitle(JSONObject root) {
        JSONObject meta = root.optJSONObject("metadata");
        if (meta != null) {
            JSONObject pmr = meta.optJSONObject("playlistMetadataRenderer");
            if (pmr != null) {
                String t = pmr.optString("title", "").trim();
                if (!t.isEmpty()) return t;
            }
        }
        JSONObject hdr = root.optJSONObject("header");
        if (hdr != null) {
            JSONObject phr = hdr.optJSONObject("playlistHeaderRenderer");
            if (phr != null) {
                String t = readYouTubeText(phr.opt("title"));
                if (!t.isEmpty()) return t;
            }
            JSONObject pageHdr = hdr.optJSONObject("pageHeaderRenderer");
            if (pageHdr != null) {
                String t = pageHdr.optString("pageTitle", "").trim();
                if (!t.isEmpty()) return t;
            }
        }
        return null;
    }

    private void walkPlaylistJson(
            Object node,
            List<TrackEntry> entries,
            Set<String> seenIds,
            List<String> continuations) {
        if (entries.size() >= MAX_PLAYLIST_ENTRIES || node == null) return;
        if (node instanceof JSONArray) {
            JSONArray arr = (JSONArray) node;
            for (int i = 0; i < arr.length(); i++) {
                walkPlaylistJson(arr.opt(i), entries, seenIds, continuations);
                if (entries.size() >= MAX_PLAYLIST_ENTRIES) return;
            }
            return;
        }
        if (!(node instanceof JSONObject)) return;
        JSONObject obj = (JSONObject) node;

        // 1. Modern YouTube lockupViewModel
        JSONObject lockup = obj.optJSONObject("lockupViewModel");
        if (lockup != null) {
            String vid = lockup.optString("contentId", "");
            if (VIDEO_ID_RE.matcher(vid).matches() && !seenIds.contains(vid)) {
                seenIds.add(vid);
                TrackEntry te = new TrackEntry();
                te.videoId = vid;
                te.url = "https://www.youtube.com/watch?v=" + vid;
                String title = "";
                JSONObject meta = lockup.optJSONObject("metadata");
                if (meta != null) {
                    JSONObject lmv = meta.optJSONObject("lockupMetadataViewModel");
                    if (lmv != null) {
                        JSONObject tObj = lmv.optJSONObject("title");
                        if (tObj != null) title = tObj.optString("content", "");
                    }
                }
                te.title = title.isEmpty() ? ("Track " + (entries.size() + 1)) : title;
                te.durationSec = extractDurationFromLockup(lockup);
                entries.add(te);
            }
            return;
        }

        // 2. Classic playlistVideoRenderer / playlistPanelVideoRenderer
        JSONObject pvr = obj.optJSONObject("playlistVideoRenderer");
        if (pvr == null) pvr = obj.optJSONObject("playlistPanelVideoRenderer");
        if (pvr != null) {
            String vid = pvr.optString("videoId", "");
            if (VIDEO_ID_RE.matcher(vid).matches() && !seenIds.contains(vid)) {
                seenIds.add(vid);
                TrackEntry te = new TrackEntry();
                te.videoId = vid;
                te.url = "https://www.youtube.com/watch?v=" + vid;
                String title = readYouTubeText(pvr.opt("title"));
                te.title = title.isEmpty() ? ("Track " + (entries.size() + 1)) : title;
                double dur = pvr.optDouble("lengthSeconds", 0);
                if (dur <= 0) {
                    dur = parseDurationText(readYouTubeText(pvr.opt("lengthText")));
                }
                te.durationSec = dur;
                entries.add(te);
            }
            return;
        }

        // 3. YouTube Music playlists: musicResponsiveListItemRenderer
        JSONObject mrlir = obj.optJSONObject("musicResponsiveListItemRenderer");
        if (mrlir != null) {
            JSONObject pid = mrlir.optJSONObject("playlistItemData");
            String vid = pid != null ? pid.optString("videoId", "") : "";
            if (VIDEO_ID_RE.matcher(vid).matches() && !seenIds.contains(vid)) {
                seenIds.add(vid);
                TrackEntry te = new TrackEntry();
                te.videoId = vid;
                te.url = "https://www.youtube.com/watch?v=" + vid;
                String title = extractMusicRendererTitle(mrlir);
                te.title = title.isEmpty() ? ("Track " + (entries.size() + 1)) : title;
                entries.add(te);
            }
            return;
        }

        // Continuation token
        JSONObject contItem = obj.optJSONObject("continuationItemRenderer");
        if (contItem != null) {
            JSONObject ep = contItem.optJSONObject("continuationEndpoint");
            if (ep != null) {
                JSONObject cc = ep.optJSONObject("continuationCommand");
                if (cc != null) {
                    String tok = cc.optString("token", "");
                    if (!tok.isEmpty()) continuations.add(tok);
                }
            }
            return;
        }

        Iterator<String> keys = obj.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            walkPlaylistJson(obj.opt(k), entries, seenIds, continuations);
            if (entries.size() >= MAX_PLAYLIST_ENTRIES) return;
        }
    }

    private double extractDurationFromLockup(JSONObject lockup) {
        try {
            JSONObject ci = lockup.optJSONObject("contentImage");
            if (ci == null) return 0;
            JSONObject tvm = ci.optJSONObject("thumbnailViewModel");
            if (tvm == null) return 0;
            JSONArray overlays = tvm.optJSONArray("overlays");
            if (overlays == null) return 0;
            for (int i = 0; i < overlays.length(); i++) {
                JSONObject ov = overlays.optJSONObject(i);
                if (ov == null) continue;
                JSONObject tb = ov.optJSONObject("thumbnailBottomOverlayViewModel");
                if (tb == null) continue;
                JSONArray badges = tb.optJSONArray("badges");
                if (badges == null) continue;
                for (int b = 0; b < badges.length(); b++) {
                    JSONObject bdg = badges.optJSONObject(b);
                    if (bdg == null) continue;
                    JSONObject bvm = bdg.optJSONObject("thumbnailBadgeViewModel");
                    if (bvm != null) {
                        double sec = parseDurationText(bvm.optString("text", ""));
                        if (sec > 0) return sec;
                    }
                }
            }
        } catch (Throwable ignored) {
        }
        return 0;
    }

    private static String extractMusicRendererTitle(JSONObject mrlir) {
        JSONArray cols = mrlir.optJSONArray("flexColumns");
        if (cols == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < Math.min(2, cols.length()); i++) {
            JSONObject col = cols.optJSONObject(i);
            if (col == null) continue;
            JSONObject mrfc = col.optJSONObject("musicResponsiveListItemFlexColumnRenderer");
            if (mrfc == null) continue;
            String txt = readYouTubeText(mrfc.opt("text"));
            if (!txt.isEmpty()) {
                if (sb.length() > 0) sb.append(" - ");
                sb.append(txt);
            }
        }
        return sb.toString();
    }

    private static String readYouTubeText(Object obj) {
        if (obj == null) return "";
        if (obj instanceof String) return ((String) obj).trim();
        if (obj instanceof JSONObject) {
            JSONObject o = (JSONObject) obj;
            String simple = o.optString("simpleText", "").trim();
            if (!simple.isEmpty()) return simple;
            JSONArray runs = o.optJSONArray("runs");
            if (runs != null) {
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < runs.length(); i++) {
                    JSONObject r = runs.optJSONObject(i);
                    if (r != null) sb.append(r.optString("text", ""));
                }
                return sb.toString().trim();
            }
        }
        return "";
    }

    private static double parseDurationText(String text) {
        if (text == null || text.isEmpty()) return 0;
        String[] parts = text.trim().split(":");
        if (parts.length < 2 || parts.length > 3) return 0;
        try {
            double total = 0;
            for (String p : parts) {
                total = total * 60 + Integer.parseInt(p.trim());
            }
            return total;
        } catch (NumberFormatException ignored) {
            return 0;
        }
    }

    private String[] uploadFileToGoogleDrive(
            File file,
            String fileName,
            String mimeType,
            String accessToken,
            String targetFolderId,
            String targetFolderName) throws Exception {
        byte[] fileBytes = readFileBytes(file);
        String folderId = (targetFolderId != null && targetFolderId.matches("^[a-zA-Z0-9_-]{5,128}$"))
                ? targetFolderId
                : null;

        HttpURLConnection conn = performDriveMultipart(fileBytes, fileName, mimeType, accessToken, folderId);
        int code = conn.getResponseCode();
        if ((code == 403 || code == 404) && folderId != null) {
            conn.disconnect();
            String fallbackFolder = findOrCreateDriveFolder(accessToken,
                    (targetFolderName != null && !targetFolderName.isEmpty()) ? targetFolderName : "Skytunes Downloads");
            if (fallbackFolder != null && !fallbackFolder.equals(folderId)) {
                conn = performDriveMultipart(fileBytes, fileName, mimeType, accessToken, fallbackFolder);
                code = conn.getResponseCode();
            }
            if (code == 403 || code == 404) {
                conn.disconnect();
                conn = performDriveMultipart(fileBytes, fileName, mimeType, accessToken, null);
                code = conn.getResponseCode();
            }
        }

        String respText = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
        conn.disconnect();
        if (code < 200 || code >= 300) {
            throw new IOException("Drive upload failed (" + code + "): " + respText.substring(0, Math.min(180, respText.length())));
        }

        JSONObject parsed = new JSONObject(respText);
        String id = parsed.optString("id", "");
        String link = parsed.optString("webViewLink", "");
        if (link.isEmpty() && !id.isEmpty()) {
            link = "https://drive.google.com/file/d/" + id + "/view";
        }
        return new String[]{id, link};
    }

    private HttpURLConnection performDriveMultipart(
            byte[] fileBytes, String fileName, String mimeType, String accessToken, String parentFolderId) throws Exception {
        JSONObject metadata = new JSONObject();
        metadata.put("name", fileName);
        if (parentFolderId != null && !parentFolderId.isEmpty()) {
            JSONArray parents = new JSONArray();
            parents.put(parentFolderId);
            metadata.put("parents", parents);
        }

        String boundary = "skytunes_boundary_" + UUID.randomUUID().toString().replace("-", "");
        byte[] metaPart = ("--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
                + metadata.toString() + "\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] mediaHeader = ("--" + boundary + "\r\nContent-Type: " + mimeType + "\r\n\r\n")
                .getBytes(StandardCharsets.UTF_8);
        byte[] closing = ("\r\n--" + boundary + "--").getBytes(StandardCharsets.UTF_8);

        HttpURLConnection conn = (HttpURLConnection) new URL(
                "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink")
                .openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(60000);
        conn.setRequestProperty("Authorization", "Bearer " + accessToken);
        conn.setRequestProperty("Content-Type", "multipart/related; boundary=" + boundary);
        conn.setFixedLengthStreamingMode(metaPart.length + mediaHeader.length + fileBytes.length + closing.length);
        conn.setDoOutput(true);

        OutputStream os = conn.getOutputStream();
        os.write(metaPart);
        os.write(mediaHeader);
        os.write(fileBytes);
        os.write(closing);
        os.flush();
        os.close();
        return conn;
    }

    private String findOrCreateDriveFolder(String accessToken, String folderName) {
        try {
            JSONObject body = new JSONObject();
            body.put("name", folderName);
            body.put("mimeType", "application/vnd.google-apps.folder");
            JSONObject props = new JSONObject();
            props.put("skytunesApp", "true");
            body.put("appProperties", props);

            HttpURLConnection conn = (HttpURLConnection)
                    new URL("https://www.googleapis.com/drive/v3/files?fields=id,name").openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("Authorization", "Bearer " + accessToken);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setDoOutput(true);
            conn.getOutputStream().write(body.toString().getBytes(StandardCharsets.UTF_8));
            int code = conn.getResponseCode();
            String resp = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
            conn.disconnect();
            if (code >= 200 && code < 300) {
                JSONObject j = new JSONObject(resp);
                String id = j.optString("id", "");
                return id.isEmpty() ? null : id;
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private String[] fetchLiveYouTubeClientMeta() {
        String webVer = "";
        String visitorData = "";
        try {
            HttpURLConnection vConn = (HttpURLConnection)
                    new URL("https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false").openConnection();
            vConn.setRequestMethod("POST");
            vConn.setConnectTimeout(8000);
            vConn.setReadTimeout(10000);
            vConn.setRequestProperty("Content-Type", "application/json");
            vConn.setRequestProperty("User-Agent", WEB_UA);
            vConn.setDoOutput(true);
            String body = "{\"context\":{\"client\":{\"clientName\":\"WEB\",\"clientVersion\":\""
                    + DEFAULT_WEB_VERSION + "\",\"hl\":\"en\",\"gl\":\"US\"}}}";
            vConn.getOutputStream().write(body.getBytes(StandardCharsets.UTF_8));
            if (vConn.getResponseCode() == 200) {
                JSONObject vJson = new JSONObject(new String(readStreamSafe(vConn), StandardCharsets.UTF_8));
                JSONObject rc = vJson.optJSONObject("responseContext");
                if (rc != null) {
                    visitorData = rc.optString("visitorData", "").trim();
                }
            }
            vConn.disconnect();
        } catch (Throwable ignored) {
        }

        try {
            HttpURLConnection conn = (HttpURLConnection)
                    new URL("https://www.youtube.com/sw.js_data").openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(12000);
            conn.setRequestProperty("User-Agent", WEB_UA);
            if (conn.getResponseCode() == 200) {
                String txt = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
                Matcher vm = Pattern.compile("\"INNERTUBE_CLIENT_VERSION\"\\s*:\\s*\"([^\"]+)\"").matcher(txt);
                if (vm.find()) webVer = vm.group(1);
                if (visitorData.isEmpty()) {
                    Matcher vd = Pattern.compile("\"VISITOR_DATA\"\\s*:\\s*\"([^\"]+)\"").matcher(txt);
                    if (vd.find()) visitorData = vd.group(1);
                }
            }
            conn.disconnect();
        } catch (Throwable ignored) {
        }
        if (webVer.isEmpty() || visitorData.isEmpty()) {
            try {
                HttpURLConnection conn = (HttpURLConnection)
                        new URL("https://www.youtube.com/?hl=en").openConnection();
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(15000);
                conn.setRequestProperty("User-Agent", WEB_UA);
                if (conn.getResponseCode() == 200) {
                    String html = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
                    if (webVer.isEmpty()) {
                        Matcher vm = Pattern.compile("\"INNERTUBE_CLIENT_VERSION\"\\s*:\\s*\"([^\"]+)\"").matcher(html);
                        if (vm.find()) webVer = vm.group(1);
                    }
                    if (visitorData.isEmpty()) {
                        Matcher vd = Pattern.compile("\"VISITOR_DATA\"\\s*:\\s*\"([^\"]+)\"").matcher(html);
                        if (vd.find()) visitorData = vd.group(1);
                    }
                }
                conn.disconnect();
            } catch (Throwable ignored) {
            }
        }
        return new String[]{webVer, visitorData};
    }

    private SecretKey getOrCreateCookieAesKey() throws Exception {
        if (Build.VERSION.SDK_INT >= 23) {
            try {
                KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
                ks.load(null);
                if (ks.containsAlias(COOKIE_KEYSTORE_ALIAS)) {
                    SecretKey existing = (SecretKey) ks.getKey(COOKIE_KEYSTORE_ALIAS, null);
                    if (existing != null) return existing;
                }
                KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
                kg.init(new KeyGenParameterSpec.Builder(
                        COOKIE_KEYSTORE_ALIAS,
                        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .build());
                return kg.generateKey();
            } catch (Throwable ignored) {
            }
        }
        File baseDir = context != null ? context.getFilesDir() : new File("/data/local/tmp");
        File keyFile = new File(baseDir, COOKIE_KEY_FILE);
        if (keyFile.exists() && keyFile.length() == 32) {
            return new SecretKeySpec(readFileBytes(keyFile), "AES");
        }
        byte[] raw = new byte[32];
        new SecureRandom().nextBytes(raw);
        FileOutputStream fos = new FileOutputStream(keyFile, false);
        try {
            fos.write(raw);
            fos.flush();
        } finally {
            fos.close();
        }
        return new SecretKeySpec(raw, "AES");
    }

    private void saveEncryptedCookiesJava(String normalizedCookies) {
        if (normalizedCookies == null || normalizedCookies.trim().isEmpty()) return;
        synchronized (configLock) {
            try {
                SecretKey key = getOrCreateCookieAesKey();
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, key);
                byte[] iv = cipher.getIV();
                byte[] enc = cipher.doFinal(normalizedCookies.getBytes(StandardCharsets.UTF_8));
                JSONObject obj = new JSONObject();
                obj.put("v", 1);
                obj.put("iv", Base64.encodeToString(iv, Base64.NO_WRAP));
                obj.put("data", Base64.encodeToString(enc, Base64.NO_WRAP));
                obj.put("updatedAt", System.currentTimeMillis());

                File baseDir = context != null ? context.getFilesDir() : new File("/data/local/tmp");
                File out = new File(baseDir, COOKIE_ENC_FILE);
                FileOutputStream fos = new FileOutputStream(out, false);
                try {
                    fos.write(obj.toString().getBytes(StandardCharsets.UTF_8));
                    fos.flush();
                } finally {
                    fos.close();
                }
            } catch (Throwable err) {
                logEngineEvent("W", "Failed to save encrypted cookies: " + err.getMessage());
            }
        }
    }

    private String loadEncryptedCookiesJava() {
        synchronized (configLock) {
            try {
                File baseDir = context != null ? context.getFilesDir() : new File("/data/local/tmp");
                File encFile = new File(baseDir, COOKIE_ENC_FILE);
                if (!encFile.exists()) return "";
                JSONObject obj = new JSONObject(new String(readFileBytes(encFile), StandardCharsets.UTF_8));
                byte[] iv = Base64.decode(obj.optString("iv", ""), Base64.DEFAULT);
                byte[] data = Base64.decode(obj.optString("data", ""), Base64.DEFAULT);
                if (iv.length == 0 || data.length == 0) return "";
                SecretKey key = getOrCreateCookieAesKey();
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
                byte[] plain = cipher.doFinal(data);
                return parseCookieInputJava(new String(plain, StandardCharsets.UTF_8));
            } catch (Throwable ignored) {
                return "";
            }
        }
    }

    private SecretKey getOrCreateServerCfgAesKey() throws Exception {
        if (Build.VERSION.SDK_INT >= 23) {
            try {
                KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
                ks.load(null);
                if (ks.containsAlias(SERVER_CFG_KEYSTORE_ALIAS)) {
                    SecretKey existing = (SecretKey) ks.getKey(SERVER_CFG_KEYSTORE_ALIAS, null);
                    if (existing != null) return existing;
                }
                KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
                kg.init(new KeyGenParameterSpec.Builder(
                        SERVER_CFG_KEYSTORE_ALIAS,
                        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .build());
                return kg.generateKey();
            } catch (Throwable ignored) {
            }
        }
        File baseDir = context != null ? context.getFilesDir() : new File("/data/local/tmp");
        File keyFile = new File(baseDir, SERVER_CFG_KEY_FILE);
        if (keyFile.exists() && keyFile.length() == 32) {
            return new SecretKeySpec(readFileBytes(keyFile), "AES");
        }
        byte[] raw = new byte[32];
        new SecureRandom().nextBytes(raw);
        FileOutputStream fos = new FileOutputStream(keyFile, false);
        try {
            fos.write(raw);
            fos.flush();
        } finally {
            fos.close();
        }
        return new SecretKeySpec(raw, "AES");
    }

    private static String validateServerEndpointUrlJava(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return null;
        try {
            URL u = new URL(rawUrl.trim());
            String proto = u.getProtocol().toLowerCase(Locale.US);
            if (!"http".equals(proto) && !"https".equals(proto)) {
                return "Converter server URL must start with https:// or http://";
            }
            String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.US);
            if ("169.254.169.254".equals(host) || "metadata.google.internal".equals(host)) {
                return "Metadata host addresses are not allowed";
            }
            return null;
        } catch (Throwable err) {
            return "Enter a valid converter server URL";
        }
    }

    private void saveEncryptedServerConfigJava(String serverUrl, String authToken, boolean keepExistingToken) {
        synchronized (configLock) {
            try {
                String cleanUrl = serverUrl == null ? "" : serverUrl.trim().replaceAll("/+$", "");
                if (cleanUrl.isEmpty()) {
                    clearEncryptedServerConfigJava();
                    return;
                }
                String finalToken = "";
                if (authToken != null && !authToken.trim().isEmpty()) {
                    finalToken = authToken.trim();
                } else if (keepExistingToken) {
                    String[] existing = loadEncryptedServerConfigJava();
                    if (existing != null && existing.length >= 2) finalToken = existing[1];
                }

                JSONObject plain = new JSONObject();
                plain.put("serverUrl", cleanUrl);
                plain.put("authToken", finalToken);
                plain.put("updatedAt", System.currentTimeMillis());

                SecretKey key = getOrCreateServerCfgAesKey();
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.ENCRYPT_MODE, key);
                byte[] iv = cipher.getIV();
                byte[] enc = cipher.doFinal(plain.toString().getBytes(StandardCharsets.UTF_8));
                JSONObject wrapper = new JSONObject();
                wrapper.put("v", 1);
                wrapper.put("iv", Base64.encodeToString(iv, Base64.NO_WRAP));
                wrapper.put("data", Base64.encodeToString(enc, Base64.NO_WRAP));

                File baseDir = context != null ? context.getFilesDir() : new File("/data/local/tmp");
                File out = new File(baseDir, SERVER_CFG_ENC_FILE);
                FileOutputStream fos = new FileOutputStream(out, false);
                try {
                    fos.write(wrapper.toString().getBytes(StandardCharsets.UTF_8));
                    fos.flush();
                } finally {
                    fos.close();
                }
            } catch (Throwable err) {
                logEngineEvent("W", "Failed to save encrypted server endpoint: " + err.getMessage());
            }
        }
    }

    private String[] loadEncryptedServerConfigJava() {
        synchronized (configLock) {
            try {
                File baseDir = context != null ? context.getFilesDir() : new File("/data/local/tmp");
                File encFile = new File(baseDir, SERVER_CFG_ENC_FILE);
                if (!encFile.exists()) return new String[]{"", ""};
                JSONObject wrapper = new JSONObject(new String(readFileBytes(encFile), StandardCharsets.UTF_8));
                byte[] iv = Base64.decode(wrapper.optString("iv", ""), Base64.DEFAULT);
                byte[] data = Base64.decode(wrapper.optString("data", ""), Base64.DEFAULT);
                if (iv.length == 0 || data.length == 0) return new String[]{"", ""};
                SecretKey key = getOrCreateServerCfgAesKey();
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
                JSONObject plain = new JSONObject(new String(cipher.doFinal(data), StandardCharsets.UTF_8));
                return new String[]{
                        plain.optString("serverUrl", "").trim().replaceAll("/+$", ""),
                        plain.optString("authToken", "").trim()
                };
            } catch (Throwable ignored) {
                return new String[]{"", ""};
            }
        }
    }

    private void clearEncryptedServerConfigJava() {
        synchronized (configLock) {
            try {
                File baseDir = context != null ? context.getFilesDir() : new File("/data/local/tmp");
                File encFile = new File(baseDir, SERVER_CFG_ENC_FILE);
                if (encFile.exists()) encFile.delete();
                JSONObject cfg = readConfig();
                if (cfg.has("relayUrl")) {
                    cfg.remove("relayUrl");
                    saveConfig(cfg);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    private String getMaskedServerConfigJson() {
        String[] cfg = loadEncryptedServerConfigJava();
        String url = cfg[0] != null ? cfg[0] : "";
        String tok = cfg[1] != null ? cfg[1] : "";
        String masked = "";
        if (!tok.isEmpty()) {
            masked = tok.length() <= 4 ? "\u2022\u2022\u2022\u2022" : ("\u2022\u2022\u2022\u2022" + tok.substring(tok.length() - 4));
        }
        try {
            JSONObject o = new JSONObject();
            o.put("configured", !url.isEmpty());
            o.put("serverUrl", url);
            o.put("hasAuthToken", !tok.isEmpty());
            o.put("maskedToken", masked);
            return o.toString();
        } catch (Throwable err) {
            return "{\"configured\":false,\"serverUrl\":\"\",\"hasAuthToken\":false,\"maskedToken\":\"\"}";
        }
    }

    private String testConfiguredServerConnection(String targetUrl, String token) {
        long start = System.currentTimeMillis();
        String cleanUrl = targetUrl == null ? "" : targetUrl.trim().replaceAll("/+$", "");
        String err = validateServerEndpointUrlJava(cleanUrl);
        if (cleanUrl.isEmpty() || err != null) {
            try {
                JSONObject bad = new JSONObject();
                bad.put("ok", false);
                bad.put("latencyMs", 0);
                bad.put("message", err != null ? err : "No converter server URL configured.");
                return bad.toString();
            } catch (Throwable ignored) {
                return "{\"ok\":false,\"latencyMs\":0,\"message\":\"Invalid server URL\"}";
            }
        }

        String[] probePaths = new String[]{"/api/converter/version", "/api/health", ""};
        for (String suffix : probePaths) {
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(cleanUrl + suffix).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(SERVER_CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(SERVER_CONNECT_TIMEOUT_MS);
                if (token != null && !token.isEmpty()) {
                    conn.setRequestProperty("Authorization", "Bearer " + token);
                    conn.setRequestProperty("X-Auth-Token", token);
                }
                int code = conn.getResponseCode();
                conn.disconnect();
                long latency = Math.max(1L, System.currentTimeMillis() - start);
                if (code == 401 || code == 403) {
                    JSONObject o = new JSONObject();
                    o.put("ok", false);
                    o.put("statusCode", code);
                    o.put("latencyMs", latency);
                    o.put("message", "Server rejected auth token (HTTP " + code + "). Check Auth Token.");
                    return o.toString();
                }
                if (code >= 200 && code < 400) {
                    JSONObject o = new JSONObject();
                    o.put("ok", true);
                    o.put("statusCode", code);
                    o.put("latencyMs", latency);
                    o.put("message", "Connected directly over internet (" + latency + " ms, HTTP " + code + ").");
                    return o.toString();
                }
            } catch (Throwable ignored) {
            }
        }
        long latency = Math.max(1L, System.currentTimeMillis() - start);
        try {
            JSONObject fail = new JSONObject();
            fail.put("ok", false);
            fail.put("latencyMs", latency);
            fail.put("message", "Server unreachable within " + SERVER_CONNECT_TIMEOUT_MS + "ms.");
            return fail.toString();
        } catch (Throwable ignored) {
            return "{\"ok\":false,\"latencyMs\":0,\"message\":\"Server unreachable\"}";
        }
    }

    private static String verifyAudioFileHeaderAndSize(File f) {
        if (f == null || !f.exists()) return "Audio file missing";
        long size = f.length();
        if (size < MIN_VERIFIED_AUDIO_BYTES) {
            return "Audio file too small (" + size + " bytes < " + MIN_VERIFIED_AUDIO_BYTES + " minimum)";
        }
        String fmt = detectAudioFormatFromFile(f);
        if (fmt == null) {
            return "Corrupt or non-audio payload (failed real-audio header verification)";
        }
        return null;
    }

    private static String detectAudioFormatFromFile(File f) {
        FileInputStream fis = null;
        try {
            fis = new FileInputStream(f);
            byte[] buf = new byte[2048];
            int len = fis.read(buf);
            if (len < 12) return null;

            int headLen = Math.min(len, 512);
            String headStr = new String(buf, 0, headLen, StandardCharsets.US_ASCII).trim().toLowerCase(Locale.US);
            if (headStr.startsWith("<!doctype") || headStr.startsWith("<html")
                    || headStr.startsWith("<head") || headStr.startsWith("<body")
                    || headStr.startsWith("<?xml")
                    || (headStr.startsWith("{") && (headStr.contains("\"error\"") || headStr.contains("\"message\"")))) {
                return null;
            }

            if (buf[0] == 'I' && buf[1] == 'D' && buf[2] == '3') return "mp3";
            if (buf[4] == 'f' && buf[5] == 't' && buf[6] == 'y' && buf[7] == 'p') return "m4a";
            if (buf[0] == 'R' && buf[1] == 'I' && buf[2] == 'F' && buf[3] == 'F'
                    && buf[8] == 'W' && buf[9] == 'A' && buf[10] == 'V' && buf[11] == 'E') return "wav";
            if (buf[0] == 'f' && buf[1] == 'L' && buf[2] == 'a' && buf[3] == 'C') return "flac";
            if (buf[0] == 'O' && buf[1] == 'g' && buf[2] == 'g' && buf[3] == 'S') return "opus";
            if ((buf[0] & 0xFF) == 0x1A && (buf[1] & 0xFF) == 0x45 && (buf[2] & 0xFF) == 0xDF && (buf[3] & 0xFF) == 0xA3) {
                return "opus";
            }
            for (int i = 0; i < len - 3; i++) {
                int b0 = buf[i] & 0xFF;
                int b1 = buf[i + 1] & 0xFF;
                int b2 = buf[i + 2] & 0xFF;
                if (b0 == 0xFF && (b1 & 0xE0) == 0xE0) {
                    int ver = (b1 >> 3) & 0x03;
                    int layer = (b1 >> 1) & 0x03;
                    int br = (b2 >> 4) & 0x0F;
                    int sr = (b2 >> 2) & 0x03;
                    if (ver != 1 && layer != 0 && br != 0 && br != 0x0F && sr != 3) {
                        return "mp3";
                    }
                }
            }
            return null;
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (fis != null) {
                try {
                    fis.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    private String findAlreadyDownloadedFile(String title, BatchJob job) {
        if (title == null || title.trim().isEmpty()) return null;
        String[] exts = new String[]{job.format, "mp3", "m4a", "wav", "opus", "flac"};
        Set<String> candidateNames = new HashSet<String>();
        for (String ext : exts) {
            String candidate = sanitizeFilename(title, ext);
            candidateNames.add(candidate);
            if (job.existingFileNames.contains(candidate.toLowerCase(Locale.US))) {
                return candidate;
            }
        }

        if (context == null) return null;

        // Check SAF custom auto-save folder
        String customHit = SkytunesAutoSaveHelper.findExistingAudioFileInCustomFolder(context, title);
        if (customHit != null) return customHit;

        // Check public Downloads/Skytunes + MediaStore
        if (Build.VERSION.SDK_INT >= 29) {
            android.database.Cursor cursor = null;
            try {
                Class<?> downloadsClass = Class.forName("android.provider.MediaStore$Downloads");
                Field uriField = downloadsClass.getField("EXTERNAL_CONTENT_URI");
                Uri collection = (Uri) uriField.get(null);
                cursor = context.getContentResolver().query(
                        collection,
                        new String[]{"_display_name", "_size"},
                        "relative_path LIKE ?",
                        new String[]{"%Skytunes%"},
                        null);
                if (cursor != null) {
                    while (cursor.moveToNext()) {
                        String disp = cursor.getString(0);
                        long sz = cursor.getLong(1);
                        if (disp != null && sz >= MIN_VERIFIED_AUDIO_BYTES) {
                            for (String cName : candidateNames) {
                                if (cName.equalsIgnoreCase(disp)) {
                                    return disp;
                                }
                            }
                        }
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
        }

        File pubDir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Skytunes");
        if (pubDir.exists() && pubDir.isDirectory()) {
            for (String cName : candidateNames) {
                File f = new File(pubDir, cName);
                if (f.exists() && verifyAudioFileHeaderAndSize(f) == null) {
                    return cName;
                }
            }
        }
        return null;
    }

    private String[] tryConvertViaConfiguredServer(
            BatchJob job,
            TrackEntry item,
            File destFile,
            String[] serverCfg,
            int songNum,
            int totalSongs) {
        String serverUrl = serverCfg[0] == null ? "" : serverCfg[0].trim().replaceAll("/+$", "");
        String token = serverCfg[1] == null ? "" : serverCfg[1].trim();
        if (serverUrl.isEmpty()) {
            return new String[]{"false", "", "No converter server configured"};
        }

        final long startMs = System.currentTimeMillis();
        try {
            // Mode A: SkyTunes backend (/api/converter/jobs + poll + file download)
            boolean looksDirect = serverUrl.endsWith("/convert") || serverUrl.endsWith("/extract") || serverUrl.endsWith("/download");
            if (!looksDirect) {
                JSONObject jobPayload = new JSONObject();
                jobPayload.put("url", item.url);
                jobPayload.put("format", job.format);
                jobPayload.put("bitrate", job.bitrate);
                jobPayload.put("destination", "direct-download");
                jobPayload.put("embedMetadata", job.embedMetadata);
                jobPayload.put("normalizeAudio", job.normalizeAudio);

                HttpURLConnection startConn = (HttpURLConnection) new URL(serverUrl + "/api/converter/jobs").openConnection();
                startConn.setInstanceFollowRedirects(true);
                startConn.setRequestMethod("POST");
                startConn.setConnectTimeout(SERVER_CONNECT_TIMEOUT_MS);
                startConn.setReadTimeout(SERVER_READ_TIMEOUT_MS);
                startConn.setRequestProperty("Content-Type", "application/json");
                if (!token.isEmpty()) {
                    startConn.setRequestProperty("Authorization", "Bearer " + token);
                    startConn.setRequestProperty("X-Auth-Token", token);
                }
                startConn.setDoOutput(true);
                startConn.getOutputStream().write(jobPayload.toString().getBytes(StandardCharsets.UTF_8));
                int code = startConn.getResponseCode();
                String respTxt = new String(readStreamSafe(startConn), StandardCharsets.UTF_8);
                startConn.disconnect();

                if (code == 401 || code == 403 || code >= 500 || isBotOrBlockedText(respTxt)) {
                    return new String[]{"false", "", "Server returned HTTP " + code + " / blocked"};
                }
                if (code >= 200 && code < 300 && respTxt.trim().startsWith("{")) {
                    JSONObject created = new JSONObject(respTxt);
                    String remoteJobId = created.optString("jobId", "");
                    if (!remoteJobId.isEmpty()) {
                        long lastProgressAt = System.currentTimeMillis();
                        double lastPct = -1;
                        String dlPath = null;
                        while (true) {
                            if (job.paused) throw new PausedByUserException();
                            if (job.cancelled) return new String[]{"false", "", "Cancelled"};
                            long now = System.currentTimeMillis();
                            if (lastPct <= 0 && now - startMs > SERVER_START_TIMEOUT_MS) {
                                return new String[]{"false", "", "Server start timeout (>10s)"};
                            }
                            if (now - lastProgressAt > SERVER_STALL_TIMEOUT_MS) {
                                return new String[]{"false", "", "Server conversion stalled (>12s)"};
                            }
                            if (now - startMs > SERVER_OVERALL_TIMEOUT_MS) {
                                return new String[]{"false", "", "Server overall timeout (>45s)"};
                            }

                            HttpURLConnection pollConn = (HttpURLConnection) new URL(
                                    serverUrl + "/api/converter/jobs/" + URLEncoder.encode(remoteJobId, "UTF-8")).openConnection();
                            pollConn.setConnectTimeout(SERVER_CONNECT_TIMEOUT_MS);
                            pollConn.setReadTimeout(SERVER_READ_TIMEOUT_MS);
                            if (!token.isEmpty()) {
                                pollConn.setRequestProperty("Authorization", "Bearer " + token);
                                pollConn.setRequestProperty("X-Auth-Token", token);
                            }
                            int pCode = pollConn.getResponseCode();
                            String pTxt = new String(readStreamSafe(pollConn), StandardCharsets.UTF_8);
                            pollConn.disconnect();
                            if (pCode == 401 || pCode == 403 || pCode >= 500) {
                                return new String[]{"false", "", "Server poll HTTP " + pCode};
                            }
                            if (pCode >= 200 && pCode < 300 && pTxt.trim().startsWith("{")) {
                                JSONObject pObj = new JSONObject(pTxt);
                                JSONArray pItems = pObj.optJSONArray("items");
                                JSONObject first = pItems != null && pItems.length() > 0 ? pItems.optJSONObject(0) : null;
                                if (first != null) {
                                    double pct = first.optDouble("percent", 0);
                                    if (pct > lastPct) {
                                        lastPct = pct;
                                        lastProgressAt = System.currentTimeMillis();
                                        item.percent = Math.min(85, pct * 0.85);
                                        item.speed = first.optString("speed", "Server");
                                        job.currentSpeed = item.speed;
                                        job.stageLabel = formatSongStage(songNum, totalSongs, item.title, item.percent, "server");
                                        broadcastJob(job);
                                    }
                                    String st = first.optString("status", "");
                                    if ("error".equals(st)) {
                                        return new String[]{"false", "", first.optString("error", "Server item error")};
                                    }
                                    if ("completed".equals(st)) {
                                        dlPath = first.optString("downloadReadyUrl", "");
                                        break;
                                    }
                                } else if ("error".equals(pObj.optString("status", ""))) {
                                    return new String[]{"false", "", pObj.optString("error", "Server error")};
                                }
                            }
                            Thread.sleep(550L);
                        }
                        if (dlPath == null || dlPath.isEmpty()) {
                            return new String[]{"false", "", "Server finished without download link"};
                        }
                        String fullDlUrl = dlPath.startsWith("http") ? dlPath : (serverUrl + (dlPath.startsWith("/") ? dlPath : "/" + dlPath));
                        String dlErr = downloadVerifiedServerAudio(job, item, fullDlUrl, token, destFile, songNum, totalSongs);
                        if (dlErr != null) {
                            return new String[]{"false", "", dlErr};
                        }
                        String detected = detectAudioFormatFromFile(destFile);
                        return new String[]{"true", detected != null ? detected : job.format, ""};
                    }
                }
            }

            // Mode B: Direct Utunes-style HTTP POST endpoint
            JSONObject directPayload = new JSONObject();
            directPayload.put("url", item.url);
            directPayload.put("videoUrl", item.url);
            directPayload.put("format", job.format);
            directPayload.put("bitrate", job.bitrate);

            HttpURLConnection dirConn = (HttpURLConnection) new URL(serverUrl).openConnection();
            dirConn.setInstanceFollowRedirects(true);
            dirConn.setRequestMethod("POST");
            dirConn.setConnectTimeout(SERVER_CONNECT_TIMEOUT_MS);
            dirConn.setReadTimeout((int) SERVER_STALL_TIMEOUT_MS);
            dirConn.setRequestProperty("Content-Type", "application/json");
            dirConn.setRequestProperty("Accept", "audio/*, application/json, application/octet-stream");
            if (!token.isEmpty()) {
                dirConn.setRequestProperty("Authorization", "Bearer " + token);
                dirConn.setRequestProperty("X-Auth-Token", token);
            }
            dirConn.setDoOutput(true);
            dirConn.getOutputStream().write(directPayload.toString().getBytes(StandardCharsets.UTF_8));

            int dCode = dirConn.getResponseCode();
            String ct = dirConn.getContentType();
            String ctLower = ct == null ? "" : ct.toLowerCase(Locale.US);
            if (dCode < 200 || dCode >= 300) {
                String errBody = new String(readStreamSafe(dirConn), StandardCharsets.UTF_8);
                dirConn.disconnect();
                return new String[]{"false", "", "Server HTTP " + dCode + (isBotOrBlockedText(errBody) ? " (bot/blocked)" : "")};
            }
            if (ctLower.contains("text/html")) {
                dirConn.disconnect();
                return new String[]{"false", "", "Server returned HTML instead of audio"};
            }
            if (ctLower.startsWith("audio/") || ctLower.contains("application/octet-stream")) {
                String dlErr = writeHttpStreamToVerifiedFile(job, item, dirConn, destFile, songNum, totalSongs);
                dirConn.disconnect();
                if (dlErr != null) {
                    return new String[]{"false", "", dlErr};
                }
                String detected = detectAudioFormatFromFile(destFile);
                return new String[]{"true", detected != null ? detected : job.format, ""};
            }

            String jsonBody = new String(readStreamSafe(dirConn), StandardCharsets.UTF_8);
            dirConn.disconnect();
            if (!jsonBody.trim().startsWith("{")) {
                return new String[]{"false", "", "Unexpected non-audio server response"};
            }
            JSONObject obj = new JSONObject(jsonBody);
            if (!obj.optString("error", "").isEmpty()) {
                return new String[]{"false", "", obj.optString("error", "Server error")};
            }
            String dlUrl = obj.optString("downloadUrl", "");
            if (dlUrl.isEmpty()) dlUrl = obj.optString("download_url", "");
            if (dlUrl.isEmpty()) dlUrl = obj.optString("fileUrl", "");
            if (dlUrl.isEmpty()) dlUrl = obj.optString("url", "");
            if (dlUrl.isEmpty()) {
                return new String[]{"false", "", "Server returned no audio downloadUrl"};
            }
            String absDlUrl = dlUrl.startsWith("http") ? dlUrl : (serverUrl + (dlUrl.startsWith("/") ? dlUrl : "/" + dlUrl));
            String dlErr = downloadVerifiedServerAudio(job, item, absDlUrl, token, destFile, songNum, totalSongs);
            if (dlErr != null) {
                return new String[]{"false", "", dlErr};
            }
            String detected = detectAudioFormatFromFile(destFile);
            return new String[]{"true", detected != null ? detected : job.format, ""};
        } catch (PausedByUserException pausedErr) {
            return new String[]{"false", "", "Paused"};
        } catch (Throwable err) {
            String msg = err.getMessage() != null ? err.getMessage() : "Server error";
            return new String[]{"false", "", msg};
        }
    }

    private String downloadVerifiedServerAudio(
            BatchJob job,
            TrackEntry item,
            String audioUrl,
            String token,
            File destFile,
            int songNum,
            int totalSongs) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(audioUrl).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(SERVER_CONNECT_TIMEOUT_MS);
        conn.setReadTimeout((int) SERVER_STALL_TIMEOUT_MS);
        conn.setRequestProperty("Accept", "*/*");
        if (token != null && !token.isEmpty()) {
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("X-Auth-Token", token);
        }
        int code = conn.getResponseCode();
        String ct = conn.getContentType();
        if (code < 200 || code >= 300) {
            conn.disconnect();
            return "Server download returned HTTP " + code;
        }
        if (ct != null && ct.toLowerCase(Locale.US).contains("text/html")) {
            conn.disconnect();
            return "Server returned HTML page instead of audio";
        }
        String err = writeHttpStreamToVerifiedFile(job, item, conn, destFile, songNum, totalSongs);
        conn.disconnect();
        return err;
    }

    private String writeHttpStreamToVerifiedFile(
            BatchJob job,
            TrackEntry item,
            HttpURLConnection conn,
            File destFile,
            int songNum,
            int totalSongs) throws IOException {
        long totalBytes = conn.getContentLength();
        long bytesRead = 0L;
        long startNs = System.nanoTime();
        long lastEmitMs = 0L;
        InputStream in = new BufferedInputStream(conn.getInputStream());
        FileOutputStream fos = new FileOutputStream(destFile, false);
        byte[] buf = new byte[32768];
        try {
            int n;
            while ((n = in.read(buf)) != -1) {
                if (job.paused) {
                    throw new PausedByUserException();
                }
                if (job.cancelled) {
                    return "Cancelled";
                }
                fos.write(buf, 0, n);
                bytesRead += n;
                long nowMs = System.currentTimeMillis();
                if (nowMs - lastEmitMs >= 180L) {
                    lastEmitMs = nowMs;
                    double elapsedSec = Math.max(0.08, (System.nanoTime() - startNs) / 1_000_000_000.0);
                    double bps = bytesRead / elapsedSec;
                    item.speed = formatBytesPerSec(bps);
                    job.currentSpeed = item.speed;
                    if (totalBytes > 0) {
                        item.percent = Math.min(94.0, 20.0 + (bytesRead * 74.0) / totalBytes);
                    } else {
                        item.percent = Math.min(90.0, item.percent + 2.0);
                    }
                    job.stageLabel = formatSongStage(songNum, totalSongs, item.title, item.percent, "server");
                    updateJobOverallPercent(job);
                    broadcastJob(job);
                }
            }
            fos.flush();
        } finally {
            try {
                in.close();
            } catch (IOException ignored) {
            }
            try {
                fos.close();
            } catch (IOException ignored) {
            }
        }
        return verifyAudioFileHeaderAndSize(destFile);
    }

    private static boolean isBotOrBlockedText(String text) {
        if (text == null || text.isEmpty()) return false;
        String lower = text.toLowerCase(Locale.US);
        return lower.contains("not a bot") || lower.contains("login_required")
                || lower.contains("403") || lower.contains("bot")
                || lower.contains("forbidden") || lower.contains("captcha");
    }

    private static void logEngineEvent(String level, String msg) {
        try {
            if ("E".equals(level)) {
                Log.e(TAG, msg);
            } else if ("W".equals(level)) {
                Log.w(TAG, msg);
            } else {
                Log.i(TAG, msg);
            }
        } catch (Throwable ignored) {
        }
    }

    private boolean tryProxyRelay(
            OutputStream out,
            String relayBase,
            String method,
            String fullPath,
            Map<String, String> headers,
            byte[] body) {
        try {
            HttpURLConnection conn = (HttpURLConnection) new URL(relayBase + fullPath).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod(method);
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(0);
            if (headers.containsKey("authorization")) {
                conn.setRequestProperty("Authorization", headers.get("authorization"));
            }
            if (headers.containsKey("content-type")) {
                conn.setRequestProperty("Content-Type", headers.get("content-type"));
            }
            if (body != null && body.length > 0) {
                conn.setDoOutput(true);
                OutputStream reqOut = conn.getOutputStream();
                reqOut.write(body);
                reqOut.flush();
            }

            int code = conn.getResponseCode();
            String cType = conn.getContentType();
            if (code >= 300 && code < 400) {
                conn.disconnect();
                return false;
            }
            if (cType != null && cType.toLowerCase(Locale.US).contains("text/html")) {
                conn.disconnect();
                return false;
            }

            InputStream respIn = (code >= 400) ? conn.getErrorStream() : conn.getInputStream();
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(code).append(" OK\r\n");
            hdr.append("Content-Type: ").append(cType != null ? cType : "application/json").append("\r\n");
            hdr.append("Access-Control-Allow-Origin: *\r\n");
            hdr.append("Cache-Control: no-store\r\n");
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));

            if (respIn != null) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = respIn.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    out.flush();
                }
            }
            conn.disconnect();
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    private JSONObject readConfig() {
        synchronized (configLock) {
            if (context == null) return new JSONObject();
            File f = new File(context.getFilesDir(), CONFIG_FILE);
            if (!f.exists()) return new JSONObject();
            try {
                byte[] bytes = readFileBytes(f);
                return new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            } catch (Throwable ignored) {
                return new JSONObject();
            }
        }
    }

    private void saveConfig(JSONObject cfg) {
        synchronized (configLock) {
            if (context == null || cfg == null) return;
            File f = new File(context.getFilesDir(), CONFIG_FILE);
            FileOutputStream fos = null;
            try {
                fos = new FileOutputStream(f, false);
                fos.write(cfg.toString().getBytes(StandardCharsets.UTF_8));
                fos.flush();
            } catch (Throwable ignored) {
            } finally {
                if (fos != null) {
                    try {
                        fos.close();
                    } catch (IOException ignored) {
                    }
                }
            }
        }
    }

    private void updateJobOverallPercent(BatchJob job) {
        synchronized (job) {
            if (job.items.isEmpty()) return;
            double sum = 0;
            for (TrackEntry t : job.items) sum += t.percent;
            job.overallPercent = (int) Math.round(sum / job.items.size());
        }
    }

    private void broadcastJob(BatchJob job) {
        String json = job.toJsonString();
        for (OutputStream client : job.sseClients) {
            try {
                writeSsePayload(client, json);
            } catch (Throwable err) {
                job.sseClients.remove(client);
            }
        }
    }

    private static synchronized void writeSsePayload(OutputStream out, String json) throws IOException {
        byte[] bytes = ("data: " + json + "\n\n").getBytes(StandardCharsets.UTF_8);
        out.write(bytes);
        out.flush();
    }

    private void scheduleCleanup(final String jobId) {
        workerPool.execute(new Runnable() {
            @Override
            public void run() {
                try {
                    Thread.sleep(30L * 60L * 1000L);
                } catch (InterruptedException ignored) {
                }
                BatchJob job = activeJobs.remove(jobId);
                if (job != null) deleteDirRecursive(job.workDir);
            }
        });
    }

    private static void deleteDirRecursive(File dir) {
        if (dir == null || !dir.exists()) return;
        File[] children = dir.listFiles();
        if (children != null) {
            for (File c : children) deleteDirRecursive(c);
        }
        dir.delete();
    }

    private static boolean isTerminalStatus(String status) {
        return "completed".equals(status) || "error".equals(status) || "cancelled".equals(status);
    }

    private static String normalizeInputUrl(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return null;
        Matcher m = Pattern.compile("https?://[^\\s\"'<>]+", Pattern.CASE_INSENSITIVE).matcher(trimmed);
        if (m.find()) {
            trimmed = m.group(0);
        } else if (!trimmed.matches("^[a-zA-Z][a-zA-Z0-9+.-]*://.*")
                && trimmed.matches("^(?:www\\.|m\\.|music\\.)?(?:youtube\\.com|youtu\\.be)/.*")) {
            trimmed = "https://" + trimmed;
        }
        try {
            URL u = new URL(trimmed);
            String proto = u.getProtocol().toLowerCase(Locale.US);
            if (!"http".equals(proto) && !"https".equals(proto)) return null;
            return u.toString();
        } catch (Throwable err) {
            return null;
        }
    }

    private static String[] extractYouTubeIds(String urlStr) {
        String videoId = null;
        String playlistId = null;
        try {
            URL u = new URL(urlStr);
            String host = u.getHost().toLowerCase(Locale.US);
            String q = u.getQuery();
            if (q != null) {
                for (String pair : q.split("&")) {
                    int eq = pair.indexOf('=');
                    if (eq <= 0) continue;
                    String k = java.net.URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = java.net.URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    if ("list".equals(k) && PLAYLIST_ID_RE.matcher(v).matches()) {
                        playlistId = v;
                    } else if ("v".equals(k) && VIDEO_ID_RE.matcher(v).matches()) {
                        videoId = v;
                    }
                }
            }
            if (videoId == null) {
                if ("youtu.be".equals(host) || host.endsWith(".youtu.be")) {
                    String seg = u.getPath().replaceAll("^/+", "").split("/")[0];
                    if (VIDEO_ID_RE.matcher(seg).matches()) videoId = seg;
                } else if (host.contains("youtube.com")) {
                    Matcher pm = Pattern.compile("^/(?:shorts|embed|live|v)/([a-zA-Z0-9_-]{11})(?:/|$)").matcher(u.getPath());
                    if (pm.find()) videoId = pm.group(1);
                }
            }
        } catch (Throwable ignored) {
        }
        return new String[]{videoId, playlistId};
    }

    private static boolean shouldTreatAsPlaylist(String urlStr, String playlistId) {
        if (playlistId == null || playlistId.isEmpty()) return false;
        if ("WL".equals(playlistId) || "LL".equals(playlistId) || playlistId.startsWith("RD")) {
            return urlStr.contains("/playlist");
        }
        return true;
    }

    private static String extractEmbeddedJsonObject(String html, String marker) {
        if (html == null || html.isEmpty()) return null;
        int start = html.indexOf(marker);
        if (start < 0) return null;
        int idx = html.indexOf('{', start + marker.length());
        if (idx < 0) return null;

        int depth = 0;
        boolean inStr = false;
        boolean escaped = false;
        for (int i = idx; i < html.length(); i++) {
            char c = html.charAt(i);
            if (inStr) {
                if (escaped) {
                    escaped = false;
                } else if (c == '\\') {
                    escaped = true;
                } else if (c == '"') {
                    inStr = false;
                }
            } else {
                if (c == '"') {
                    inStr = true;
                } else if (c == '{') {
                    depth++;
                } else if (c == '}') {
                    depth--;
                    if (depth == 0) {
                        return html.substring(idx, i + 1);
                    }
                }
            }
        }
        return null;
    }

    private static String validateFormat(String raw) {
        if (raw == null) return "m4a";
        String f = raw.trim().toLowerCase(Locale.US);
        if ("mp3".equals(f) || "m4a".equals(f) || "flac".equals(f) || "opus".equals(f) || "wav".equals(f)) {
            return f;
        }
        return "m4a";
    }

    private static String validateBitrate(String raw) {
        if ("256".equals(raw) || "192".equals(raw) || "128".equals(raw)) return raw;
        return "320";
    }

    private static String sanitizeFilename(String title, String ext) {
        String clean = (title == null ? "" : title)
                .replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", "")
                .replaceAll("^\\.+", "")
                .replaceAll("\\s+", " ")
                .trim();
        if (clean.length() > 110) clean = clean.substring(0, 110).trim();
        if (clean.isEmpty()) clean = "skytunes-track";
        return clean + "." + ext;
    }

    private static String formatBytesPerSec(double bps) {
        if (bps >= 1024 * 1024) {
            return String.format(Locale.US, "%.2fMiB/s", bps / (1024.0 * 1024.0));
        }
        if (bps >= 1024) {
            return String.format(Locale.US, "%.1fKiB/s", bps / 1024.0);
        }
        return String.format(Locale.US, "%dB/s", (int) bps);
    }

    private static byte[] readStreamSafe(HttpURLConnection conn) throws IOException {
        InputStream is = conn.getResponseCode() >= 400 ? conn.getErrorStream() : conn.getInputStream();
        if (is == null) return new byte[0];
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
        return baos.toByteArray();
    }

    private static byte[] readFileBytes(File f) throws IOException {
        FileInputStream fis = new FileInputStream(f);
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) != -1) baos.write(buf, 0, n);
            return baos.toByteArray();
        } finally {
            try {
                fis.close();
            } catch (IOException ignored) {
            }
        }
    }

    private static void sendJson(OutputStream out, int status, String json) throws IOException {
        sendJsonStatus(out, status, status >= 400 ? "Error" : "OK", json);
    }

    private static void sendJsonStatus(OutputStream out, int status, String reason, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
        sb.append("Content-Type: application/json; charset=utf-8\r\n");
        sb.append("Content-Length: ").append(bytes.length).append("\r\n");
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Access-Control-Allow-Methods: GET, HEAD, POST, DELETE, OPTIONS\r\n");
        sb.append("Access-Control-Allow-Headers: Range, Content-Type, Authorization, X-Auth-Token\r\n");
        sb.append("Cache-Control: no-store\r\n");
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
        out.write(bytes);
        out.flush();
    }
}
