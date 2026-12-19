package app.skytunes.android;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.DocumentsContract;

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
import java.io.RandomAccessFile;
import java.lang.reflect.Field;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Semaphore;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class SkytunesLocalServer {
    private static final String CHROME_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

    private static final Pattern AUDIO_EXT_RE =
            Pattern.compile("\\.(mp3|m4a|wav|flac|ogg|aac|opus|webm)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern BARE_FOLDER_ID_RE = Pattern.compile("^[a-zA-Z0-9_-]{18,128}$");
    private static final Pattern URL_FOLDER_RE = Pattern.compile("/folders/([a-zA-Z0-9_-]{10,128})");
    private static final Pattern DRIVE_ID_RE = Pattern.compile("^[a-zA-Z0-9_-]{10,128}$");
    private static final Pattern ENTRY_SPLIT_RE =
            Pattern.compile("<div[^>]+id=[\"']entry-([a-zA-Z0-9_-]{10,128})[\"']", Pattern.CASE_INSENSITIVE);
    private static final Pattern FLIP_TITLE_RE =
            Pattern.compile("class=[\"']flip-entry-title[\"'][^>]*>([^<]+)</div>", Pattern.CASE_INSENSITIVE);
    private static final Pattern FOLDER_HINT_RE =
            Pattern.compile("/folders/|icon_10_folder", Pattern.CASE_INSENSITIVE);
    private static final Pattern AUDIO_ICON_RE =
            Pattern.compile("icon_10_audio|icon_\\d+_audio|alt=[\"']Audio[\"']", Pattern.CASE_INSENSITIVE);

    private static final Pattern ENTRY_BLOCK_RE = Pattern.compile(
            "id=[\"']entry-([a-zA-Z0-9_-]{10,128})[\"'][\\s\\S]*?class=[\"']flip-entry-title[\"'][^>]*>([^<]+)</div>",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern LINK_BLOCK_RE = Pattern.compile(
            "/file/d/([a-zA-Z0-9_-]{10,128})/[^\"']*[\"'][^>]*>([^<]{2,180})<",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern JSON_TUPLE_RE = Pattern.compile(
            "\"([a-zA-Z0-9_-]{15,64})\"\\s*,\\s*(?:null|\\[[^\\]]*\\])\\s*,\\s*\"([^\"]+\\.(?:mp3|m4a|wav|flac|ogg|aac|opus|webm))\"",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern MIME_TUPLE_RE = Pattern.compile(
            "\"([a-zA-Z0-9_-]{15,64})\"\\s*,\\s*(?:null|\\[[^\\]]*\\])\\s*,\\s*\"([^\"]{1,180})\"\\s*,\\s*\"(audio/(?:mpeg|mp3|mp4|x-m4a|wav|x-wav|flac|ogg|aac|opus|webm))\"",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern TITLE_RE = Pattern.compile("<title>([^<]+)</title>", Pattern.CASE_INSENSITIVE);
    private static final Pattern TITLE_NOISE_BRACKETS_RE = Pattern.compile(
            "\\s*[\\[(][^\\]\\)]*(?:official|audio|video|lyric|lyrics|visualizer|hd|hq|4k|explicit|clean|remaster(?:ed)?|live|version|edit|mix|kbps|mp3|m4a|flac|public\\s+drive|drive\\s+folder|y2mate|ytmate)[^\\]\\)]*[\\])]",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern DRIVE_BOILERPLATE_RE = Pattern.compile(
            "\\b(?:public\\s+drive\\s+(?:folder|archive)|google\\s+drive\\s*(?:picker|folder|archive)?|drive\\s+(?:stream|archive)|y2mate\\.com|ytmate)\\b",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern LEADING_TRACK_NUM_RE = Pattern.compile("^\\d{1,2}\\s*[.)_-]+\\s+(?=\\S)");
    private static final Pattern TRAILING_FEAT_RE = Pattern.compile("\\s*\\b(?:ft\\.?|feat\\.?|featuring)\\s+[^-|(\\[]+$", Pattern.CASE_INSENSITIVE);
    private static final Pattern GENERIC_FOLDER_RE = Pattern.compile(
            "(?:folder|drive|downloads|archive|library|playlist|relay|music|songs|audio)",
            Pattern.CASE_INSENSITIVE);

    private static final class TicketEntry {
        final String token;
        final long expiresAt;

        TicketEntry(String token, long expiresAt) {
            this.token = token;
            this.expiresAt = expiresAt;
        }
    }

    private static final class DriveFetchResult {
        final HttpURLConnection conn;
        final String cookieHeader;

        DriveFetchResult(HttpURLConnection conn, String cookieHeader) {
            this.conn = conn;
            this.cookieHeader = cookieHeader;
        }
    }

    private static final class UpstreamCacheEntry {
        final String directUrl;
        final String cookieHeader;
        final long expiresAt;

        UpstreamCacheEntry(String directUrl, String cookieHeader, long expiresAt) {
            this.directUrl = directUrl;
            this.cookieHeader = cookieHeader;
            this.expiresAt = expiresAt;
        }
    }

    private final Context appContext;
    private final AssetManager assets;
    private final String remoteApiBase;
    private final SkytunesYtDlpEngine ytDlpEngine;
    private final SkytunesArtworkEngine artworkEngine;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    // Cap concurrent artwork fetches so fast scrolling never starves audio streaming sockets
    private final Semaphore artworkConcurrencyGate = new Semaphore(4);
    private final ConcurrentHashMap<String, TicketEntry> streamTickets = new ConcurrentHashMap<String, TicketEntry>();
    private final ConcurrentHashMap<String, UpstreamCacheEntry> driveUpstreamCache = new ConcurrentHashMap<String, UpstreamCacheEntry>();
    private final ConcurrentHashMap<String, Boolean> cachingInFlight = new ConcurrentHashMap<String, Boolean>();
    private final ConcurrentHashMap<String, ProgressiveDriveSession> activeProgressiveSessions = new ConcurrentHashMap<String, ProgressiveDriveSession>();
    private volatile String activePlaybackFileId = null;
    private volatile String activePrefetchFileId = null;
    private final AtomicLong statStreamCacheHits = new AtomicLong(0);
    private final AtomicLong statProgressiveServes = new AtomicLong(0);
    private final AtomicLong statUpstreamRecoveries = new AtomicLong(0);
    private final AtomicLong statPrefetchCompleted = new AtomicLong(0);
    private final Object diskCacheLock = new Object();
    private volatile boolean streamCacheEnabled = true;
    private volatile long streamCacheLimitBytes = 500L * 1024L * 1024L;
    private final List<String> driveApiKeys = parseApiKeys(AppConfig.DRIVE_API_KEYS);
    private final ConcurrentHashMap<String, Long> apiKeyCooldowns = new ConcurrentHashMap<String, Long>();
    private final AtomicInteger apiKeyCursor = new AtomicInteger(0);
    private ServerSocket serverSocket;
    private volatile boolean running = false;

    public static final int DEFAULT_PORT = 28741;
    private static final long MAX_DISK_CACHE_BYTES = 500L * 1024L * 1024L;

    public SkytunesLocalServer(AssetManager assets, String remoteApiBase) {
        this(null, assets, remoteApiBase);
    }

    public SkytunesLocalServer(Context context, AssetManager assets, String remoteApiBase) {
        this.appContext = context != null ? context.getApplicationContext() : null;
        this.assets = assets;
        this.remoteApiBase = remoteApiBase == null ? "" : remoteApiBase.replaceAll("/+$", "");
        this.ytDlpEngine = new SkytunesYtDlpEngine(context);
        this.artworkEngine = SkytunesArtworkEngine.getInstance(context);
        loadDiskCacheConfigFromFile();
    }

    public synchronized void start() throws IOException {
        if (running && serverSocket != null && !serverSocket.isClosed()) {
            return;
        }
        ServerSocket s = null;
        for (int p = DEFAULT_PORT; p < DEFAULT_PORT + 20; p++) {
            try {
                s = new ServerSocket(p, 64, InetAddress.getByName("127.0.0.1"));
                break;
            } catch (IOException ignored) {
            }
        }
        if (s == null) {
            s = new ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"));
        }
        serverSocket = s;
        running = true;
        pool.execute(new Runnable() {
            @Override
            public void run() {
                while (running) {
                    try {
                        final Socket client = serverSocket.accept();
                        pool.execute(new Runnable() {
                            @Override
                            public void run() {
                                handleClient(client);
                            }
                        });
                    } catch (IOException ignored) {
                        if (!running) break;
                    }
                }
            }
        });
    }

    public int getPort() {
        return serverSocket != null ? serverSocket.getLocalPort() : DEFAULT_PORT;
    }

    public synchronized boolean isRunning() {
        return running && serverSocket != null && !serverSocket.isClosed();
    }

    public void stop() {
        running = false;
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {
            }
        }
        pool.shutdownNow();
    }

    private void handleClient(Socket socket) {
        try {
            socket.setSoTimeout(30000);
            InputStream in = new BufferedInputStream(socket.getInputStream());
            OutputStream out = socket.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) {
                socket.close();
                return;
            }

            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                socket.close();
                return;
            }
            String method = parts[0].toUpperCase(Locale.US);
            String fullPath = parts[1];

            Map<String, String> headers = new HashMap<String, String>();
            String headerLine;
            while ((headerLine = readLine(in)) != null && !headerLine.isEmpty()) {
                int colon = headerLine.indexOf(':');
                if (colon > 0) {
                    headers.put(
                            headerLine.substring(0, colon).trim().toLowerCase(Locale.US),
                            headerLine.substring(colon + 1).trim());
                }
            }

            if ("OPTIONS".equals(method)) {
                Map<String, String> cors = createStreamCorsHeaders();
                writeResponse(out, 204, "No Content", "text/plain", new byte[0], cors, false);
                return;
            }

            String path = fullPath;
            String query = "";
            int qIdx = fullPath.indexOf('?');
            if (qIdx >= 0) {
                path = fullPath.substring(0, qIdx);
                query = fullPath.substring(qIdx + 1);
            }

            byte[] body = new byte[0];
            String clVal = headers.get("content-length");
            if (clVal != null) {
                try {
                    int len = Integer.parseInt(clVal);
                    int maxLen = path.endsWith("/upload") ? (96 * 1024 * 1024) : (4 * 1024 * 1024);
                    if (len > 0 && len <= maxLen) {
                        body = readExact(in, len);
                    }
                } catch (NumberFormatException ignored) {
                }
            }

            boolean isHead = "HEAD".equals(method);

            if ("/api/health".equals(path)) {
                sendJson(out, 200, "{\"ok\":true,\"runtime\":\"android-apk\"}", isHead);
            } else if (path.startsWith("/api/demo-audio/")) {
                String trackId = decodePathSegment(path.substring("/api/demo-audio/".length()));
                serveDemoAudio(out, trackId, query, headers.get("range"), isHead);
            } else if ("/api/drive/stream-ticket".equals(path) && "POST".equals(method)) {
                serveStreamTicket(out, headers.get("authorization"));
            } else if ("/api/drive/public-folder".equals(path) && "POST".equals(method)) {
                servePublicDriveFolder(out, body);
            } else if (path.startsWith("/api/drive/stream/")) {
                String fileId = decodePathSegment(path.substring("/api/drive/stream/".length()));
                servePublicDriveStream(out, fileId, query, headers.get("range"), isHead);
            } else if (path.startsWith("/api/drive/auth-stream/")) {
                String fileId = decodePathSegment(path.substring("/api/drive/auth-stream/".length()));
                serveAuthDriveStream(out, fileId, query, headers.get("range"), isHead);
            } else if ("/api/mobile/apk-info".equals(path)) {
                serveMobileApkInfo(out);
            } else if ("/api/mobile/skytunes.apk".equals(path)) {
                serveMobileApkDownload(out, isHead);
            } else if ("/api/lyrics".equals(path)) {
                serveLyricsProxy(out, query, isHead);
            } else if ("/api/artwork/stats".equals(path)) {
                sendJson(out, 200, artworkEngine.getCacheStatsJson().toString(), isHead);
            } else if ("/api/artwork/image".equals(path)) {
                serveArtworkImage(out, query, isHead);
            } else if ("/api/artwork/resolve".equals(path) && "POST".equals(method)) {
                serveArtworkResolve(out, body);
            } else if ("/api/playback/diagnostics".equals(path)) {
                sendJson(out, 200, getPlaybackDiagnosticsJson(), isHead);
            } else if ("/api/cast/network-info".equals(path)) {
                serveCastNetworkInfo(out, isHead);
            } else if ("/api/local-folder/scan".equals(path)) {
                serveLocalFolderScan(out, query, isHead);
            } else if ("/api/local-folder/stream".equals(path)) {
                serveLocalFolderStream(out, query, headers.get("range"), isHead);
            } else if ("/api/native-cache/stats".equals(path)) {
                sendJson(out, 200, getDiskStreamCacheStatsJson(), isHead);
            } else if ("/api/native-cache/config".equals(path) && "POST".equals(method)) {
                serveNativeCacheConfig(out, body);
            } else if ("/api/native-cache/clear".equals(path) && "POST".equals(method)) {
                clearDiskStreamCache();
                sendJson(out, 200, "{\"ok\":true,\"totalBytes\":0,\"trackCount\":0,\"cachedTrackIds\":[]}", false);
            } else if ("/api/native-cache/prefetch".equals(path) && "POST".equals(method)) {
                serveNativeCachePrefetch(out, body);
            } else if ("/api/native-downloads/save".equals(path) && "POST".equals(method)) {
                socket.setSoTimeout(120000);
                serveNativeDownloadSave(out, body);
            } else if (path.startsWith("/api/converter/") || path.endsWith("/ytdlp") || path.startsWith("/api/ytdlp/")) {
                if (path.endsWith("/events")) {
                    socket.setSoTimeout(0);
                }
                ytDlpEngine.handleRequest(out, method, path, fullPath, headers, body);
            } else {
                serveStaticAsset(out, path, isHead);
            }
        } catch (Throwable err) {
            try {
                sendJson(socket.getOutputStream(), 500, "{\"error\":\"Local relay error\"}", false);
            } catch (Throwable ignored) {
            }
        } finally {
            try {
                socket.close();
            } catch (IOException ignored) {
            }
        }
    }

    private void serveStreamTicket(OutputStream out, String authHeader) throws IOException {
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            sendJson(out, 401, "{\"error\":\"Missing Bearer token\"}", false);
            return;
        }
        String token = authHeader.substring(7).trim();
        if (token.isEmpty()) {
            sendJson(out, 401, "{\"error\":\"Missing Bearer token\"}", false);
            return;
        }
        long now = System.currentTimeMillis();
        for (Map.Entry<String, TicketEntry> e : streamTickets.entrySet()) {
            if (e.getValue().expiresAt <= now) {
                streamTickets.remove(e.getKey());
            }
        }
        String ticket = UUID.randomUUID().toString();
        streamTickets.put(ticket, new TicketEntry(token, now + 15L * 60L * 1000L));
        sendJson(out, 200, "{\"ticket\":\"" + ticket + "\"}", false);
    }

    private void serveStaticAsset(OutputStream out, String rawPath, boolean isHead) throws IOException {
        String cleanPath = rawPath == null ? "/" : rawPath;
        if ("/".equals(cleanPath) || cleanPath.isEmpty()) {
            cleanPath = "/index.html";
        }
        if (cleanPath.contains("..")) {
            sendText(out, 400, "Bad path");
            return;
        }
        String assetPath = "www" + cleanPath;
        byte[] bytes = readAssetBytes(assetPath);
        if (bytes == null) {
            cleanPath = "/index.html";
            bytes = readAssetBytes("www/index.html");
            if (bytes == null) {
                sendText(out, 404, "Not found");
                return;
            }
        }
        String mime = guessStaticMime(cleanPath);
        Map<String, String> staticHdrs = new HashMap<String, String>();
        staticHdrs.put("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
        writeResponse(out, 200, "OK", mime, bytes, staticHdrs, isHead);
    }

    private void serveMobileApkInfo(OutputStream out) throws IOException {
        String relay = ytDlpEngine.getConfiguredRelayUrl();
        String primaryBase = !remoteApiBase.isEmpty() ? remoteApiBase : AppConfig.REMOTE_API_BASE;
        List<String> candidates = new ArrayList<String>();
        if (!relay.isEmpty()) candidates.add(relay);
        if (!primaryBase.isEmpty() && !candidates.contains(primaryBase)) candidates.add(primaryBase);
        if (!AppConfig.FALLBACK_API_BASE.isEmpty() && !candidates.contains(AppConfig.FALLBACK_API_BASE)) {
            candidates.add(AppConfig.FALLBACK_API_BASE);
        }

        for (String base : candidates) {
            if (base == null || base.isEmpty()) continue;
            try {
                HttpURLConnection conn = (HttpURLConnection)
                        new URL(base + "/api/mobile/apk-info?t=" + System.currentTimeMillis()).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(4500);
                conn.setReadTimeout(6000);
                int code = conn.getResponseCode();
                String ct = conn.getContentType();
                String txt = new String(readStreamSafe(conn), StandardCharsets.UTF_8);
                conn.disconnect();
                if (code == 200 && ct != null && ct.toLowerCase(Locale.US).contains("application/json") && txt.trim().startsWith("{")) {
                    JSONObject obj = new JSONObject(txt);
                    obj.put("directReachable", true);
                    if (!obj.has("browserUrl") || obj.optString("browserUrl", "").isEmpty()) {
                        obj.put("browserUrl", base + "/api/mobile/install?t=" + System.currentTimeMillis());
                    }
                    sendJson(out, 200, obj.toString(), false);
                    return;
                }
            } catch (Throwable ignored) {
            }
        }

        try {
            String localVerName = "1.6.11";
            int localVerCode = 38;
            if (appContext != null) {
                try {
                    PackageInfo pi = appContext.getPackageManager().getPackageInfo(appContext.getPackageName(), 0);
                    if (pi != null) {
                        if (pi.versionName != null && !pi.versionName.trim().isEmpty()) {
                            localVerName = pi.versionName.trim();
                        }
                        if (pi.versionCode > 0) {
                            localVerCode = pi.versionCode;
                        }
                    }
                } catch (Throwable ignored) {
                }
            }
            String fallbackBase = candidates.isEmpty() ? AppConfig.REMOTE_API_BASE : candidates.get(0);
            JSONObject obj = new JSONObject();
            obj.put("available", true);
            obj.put("versionName", localVerName);
            obj.put("versionCode", localVerCode);
            obj.put("fileName", "Skytunes-v" + localVerName + ".apk");
            obj.put("directReachable", false);
            obj.put("downloadUrl", "/api/mobile/skytunes.apk?v=" + localVerCode + "&t=" + System.currentTimeMillis());
            if (!fallbackBase.isEmpty()) {
                obj.put("browserUrl", fallbackBase + "/api/mobile/install?v=" + localVerCode + "&t=" + System.currentTimeMillis());
                obj.put("absoluteDownloadUrl", fallbackBase + "/api/mobile/skytunes.apk?v=" + localVerCode + "&t=" + System.currentTimeMillis());
            }
            sendJson(out, 200, obj.toString(), false);
        } catch (Throwable err) {
            sendJson(out, 500, "{\"available\":false,\"directReachable\":false}", false);
        }
    }

    private List<String> buildRelayCandidates() {
        String relay = ytDlpEngine.getConfiguredRelayUrl();
        List<String> candidates = new ArrayList<String>();
        if (relay != null && !relay.isEmpty()) candidates.add(relay);
        if (remoteApiBase != null && !remoteApiBase.isEmpty() && !candidates.contains(remoteApiBase)) {
            candidates.add(remoteApiBase);
        }
        if (AppConfig.FALLBACK_API_BASE != null && !AppConfig.FALLBACK_API_BASE.isEmpty()
                && !candidates.contains(AppConfig.FALLBACK_API_BASE)) {
            candidates.add(AppConfig.FALLBACK_API_BASE);
        }
        return candidates;
    }

    private void serveMobileApkDownload(OutputStream out, boolean isHead) throws IOException {
        List<String> candidates = buildRelayCandidates();

        for (String base : candidates) {
            if (base == null || base.isEmpty()) continue;
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection)
                        new URL(base + "/api/mobile/skytunes.apk?t=" + System.currentTimeMillis()).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setRequestMethod(isHead ? "HEAD" : "GET");
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(30000);
                int code = conn.getResponseCode();
                String ct = conn.getContentType();
                boolean looksHtml = ct != null && ct.toLowerCase(Locale.US).contains("text/html");
                if (code != 200 || looksHtml) {
                    conn.disconnect();
                    continue;
                }

                if (isHead) {
                    Map<String, String> hdrs = createStreamCorsHeaders();
                    hdrs.put("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
                    hdrs.put("Content-Disposition", "attachment; filename=\"Skytunes-latest.apk\"");
                    String cl = conn.getHeaderField("Content-Length");
                    if (cl != null) hdrs.put("Content-Length", cl);
                    conn.disconnect();
                    writeResponse(out, 200, "OK", "application/vnd.android.package-archive", new byte[0], hdrs, true);
                    return;
                }

                InputStream in = new BufferedInputStream(conn.getInputStream());
                byte[] magic = new byte[4];
                int readMagic = 0;
                while (readMagic < 4) {
                    int r = in.read(magic, readMagic, 4 - readMagic);
                    if (r < 0) break;
                    readMagic += r;
                }
                if (readMagic < 2 || magic[0] != 'P' || magic[1] != 'K') {
                    conn.disconnect();
                    continue;
                }

                String cl = conn.getHeaderField("Content-Length");
                String disp = conn.getHeaderField("Content-Disposition");
                if (disp == null || disp.isEmpty()) disp = "attachment; filename=\"Skytunes-latest.apk\"";

                StringBuilder hdr = new StringBuilder();
                hdr.append("HTTP/1.1 200 OK\r\n");
                hdr.append("Content-Type: application/vnd.android.package-archive\r\n");
                if (cl != null && !cl.isEmpty()) {
                    hdr.append("Content-Length: ").append(cl).append("\r\n");
                }
                hdr.append("Content-Disposition: ").append(disp).append("\r\n");
                hdr.append("Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n");
                hdr.append("Access-Control-Allow-Origin: *\r\n");
                hdr.append("Connection: close\r\n\r\n");
                out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
                out.write(magic, 0, readMagic);

                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
                out.flush();
                conn.disconnect();
                return;
            } catch (Throwable ignored) {
                if (conn != null) conn.disconnect();
            }
        }

        // Sideload/offline fallback: serve the currently installed signed APK package directly from Android
        if (appContext != null) {
            FileInputStream fis = null;
            try {
                ApplicationInfo ai = appContext.getApplicationInfo();
                if (ai != null && ai.publicSourceDir != null) {
                    File apkFile = new File(ai.publicSourceDir);
                    if (apkFile.exists() && apkFile.isFile()) {
                        long len = apkFile.length();
                        String localVerName = "1.6.6";
                        try {
                            PackageInfo pi = appContext.getPackageManager().getPackageInfo(appContext.getPackageName(), 0);
                            if (pi != null && pi.versionName != null && !pi.versionName.trim().isEmpty()) {
                                localVerName = pi.versionName.trim();
                            }
                        } catch (Throwable ignored) {
                        }
                        StringBuilder hdr = new StringBuilder();
                        hdr.append("HTTP/1.1 200 OK\r\n");
                        hdr.append("Content-Type: application/vnd.android.package-archive\r\n");
                        hdr.append("Content-Length: ").append(len).append("\r\n");
                        hdr.append("Content-Disposition: attachment; filename=\"Skytunes-v").append(localVerName).append(".apk\"\r\n");
                        hdr.append("Cache-Control: no-store, no-cache, must-revalidate, max-age=0\r\n");
                        hdr.append("Access-Control-Allow-Origin: *\r\n");
                        hdr.append("Connection: close\r\n\r\n");
                        out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
                        if (!isHead) {
                            fis = new FileInputStream(apkFile);
                            byte[] buf = new byte[16384];
                            int n;
                            while ((n = fis.read(buf)) != -1) {
                                out.write(buf, 0, n);
                            }
                        }
                        out.flush();
                        return;
                    }
                }
            } catch (Throwable ignored) {
            } finally {
                if (fis != null) {
                    try {
                        fis.close();
                    } catch (IOException ignored) {
                    }
                }
            }
        }

        sendJson(out, 502, "{\"error\":\"Open Skytunes in Chrome to download the latest signed APK.\"}", isHead);
    }

    private void serveLyricsProxy(OutputStream out, String query, boolean isHead) throws IOException {
        String trackName = extractQueryParam(query, "track_name");
        String artistName = extractQueryParam(query, "artist_name");
        String albumName = extractQueryParam(query, "album_name");
        String rawQuery = extractQueryParam(query, "raw_query");
        String durationStr = extractQueryParam(query, "duration");
        if ((trackName == null || trackName.trim().isEmpty()) && (rawQuery == null || rawQuery.trim().isEmpty())) {
            sendJson(out, 400, "{\"error\":\"track_name required\"}", isHead);
            return;
        }
        if (trackName == null || trackName.trim().isEmpty()) {
            trackName = rawQuery;
        }

        double targetDurationSec = 0.0;
        if (durationStr != null) {
            try {
                double parsedDur = Double.parseDouble(durationStr.trim());
                if (parsedDur > 0.0) targetDurationSec = parsedDur;
            } catch (NumberFormatException ignored) {
            }
        }

        String[] splitMeta = splitEmbeddedArtistTitle(trackName, artistName, albumName);
        String cleanTrack = splitMeta[0];
        String cleanArtist = splitMeta[1];

        JSONObject matchObj = null;
        try {
            if (!cleanArtist.isEmpty()) {
                StringBuilder urlSb = new StringBuilder("https://lrclib.net/api/get?track_name=");
                urlSb.append(URLEncoder.encode(cleanTrack, "UTF-8"));
                urlSb.append("&artist_name=").append(URLEncoder.encode(cleanArtist, "UTF-8"));
                if (albumName != null && !albumName.trim().isEmpty() && !GENERIC_FOLDER_RE.matcher(albumName).find()) {
                    urlSb.append("&album_name=").append(URLEncoder.encode(albumName.trim(), "UTF-8"));
                }
                if (targetDurationSec > 5.0) {
                    urlSb.append("&duration=").append(Math.round(targetDurationSec));
                }
                String body = fetchJsonGet(urlSb.toString());
                if (body != null && body.trim().startsWith("{")) {
                    JSONObject exact = new JSONObject(body);
                    if (!exact.optString("syncedLyrics", "").trim().isEmpty()
                            || !exact.optString("plainLyrics", "").trim().isEmpty()
                            || exact.optBoolean("instrumental", false)) {
                        matchObj = exact;
                    }
                }
            }

            if (matchObj == null) {
                List<String> queries = buildLyricsSearchQueries(cleanTrack, cleanArtist);
                if (rawQuery != null && !rawQuery.trim().isEmpty()) {
                    String rq = rawQuery.trim();
                    boolean exists = false;
                    for (String q : queries) {
                        if (q.equalsIgnoreCase(rq)) {
                            exists = true;
                            break;
                        }
                    }
                    if (!exists) {
                        queries.add(0, rq);
                    }
                }
                List<JSONObject> aggregated = new ArrayList<JSONObject>();
                for (int qIdx = 0; qIdx < queries.size(); qIdx++) {
                    String q = queries.get(qIdx);
                    String body = fetchJsonGet("https://lrclib.net/api/search?q=" + URLEncoder.encode(q, "UTF-8"));
                    if (body != null && body.trim().startsWith("[")) {
                        JSONArray arr = new JSONArray(body);
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject item = arr.optJSONObject(i);
                            if (item != null) aggregated.add(item);
                        }
                        JSONObject bestSoFar = pickBestLrcCandidate(aggregated, cleanTrack, cleanArtist, targetDurationSec);
                        if (bestSoFar != null && !bestSoFar.optString("syncedLyrics", "").trim().isEmpty()) {
                            matchObj = bestSoFar;
                            break;
                        }
                    }
                }
                if (matchObj == null && !aggregated.isEmpty()) {
                    matchObj = pickBestLrcCandidate(aggregated, cleanTrack, cleanArtist, targetDurationSec);
                }
            }

            JSONObject resp = new JSONObject();
            resp.put("source", "lrclib");
            if (matchObj == null) {
                resp.put("found", false);
                resp.put("trackName", cleanTrack);
                resp.put("artistName", cleanArtist.isEmpty() ? "Unknown Artist" : cleanArtist);
                resp.put("syncedLines", new JSONArray());
                resp.put("plainLyrics", "");
            } else {
                String syncedRaw = matchObj.optString("syncedLyrics", "");
                String plainRaw = matchObj.optString("plainLyrics", "");
                JSONArray syncedLines = parseLrcLinesJson(syncedRaw);
                resp.put("found", syncedLines.length() > 0 || !plainRaw.trim().isEmpty() || matchObj.optBoolean("instrumental", false));
                resp.put("trackName", matchObj.optString("trackName", cleanTrack));
                resp.put("artistName", matchObj.optString("artistName", cleanArtist.isEmpty() ? "Unknown Artist" : cleanArtist));
                resp.put("syncedLines", syncedLines);
                resp.put("plainLyrics", plainRaw);
                resp.put("instrumental", matchObj.optBoolean("instrumental", false));
            }
            sendJson(out, 200, resp.toString(), isHead);
        } catch (Throwable err) {
            try {
                JSONObject fallback = new JSONObject();
                fallback.put("found", false);
                fallback.put("trackName", cleanTrack);
                fallback.put("artistName", cleanArtist.isEmpty() ? "Unknown Artist" : cleanArtist);
                fallback.put("syncedLines", new JSONArray());
                fallback.put("plainLyrics", "");
                fallback.put("source", "lrclib");
                sendJson(out, 200, fallback.toString(), isHead);
            } catch (Throwable ignored) {
                sendJson(out, 500, "{\"found\":false}", isHead);
            }
        }
    }

    private String resolveStreamUrlForLocalServer(String raw) {
        if (raw == null || raw.trim().isEmpty()) return "";
        String t = raw.trim();
        if (t.startsWith("/")) {
            return "http://127.0.0.1:" + getPort() + t;
        }
        return t;
    }

    private static String buildArtworkQueryUrl(String title, String artist, String album, String fileName, String streamUrl, String trackId) {
        try {
            StringBuilder sb = new StringBuilder("/api/artwork/image?");
            boolean first = true;
            if (title != null && !title.isEmpty()) {
                sb.append("title=").append(URLEncoder.encode(title, "UTF-8"));
                first = false;
            }
            if (artist != null && !artist.isEmpty()) {
                if (!first) sb.append("&");
                sb.append("artist=").append(URLEncoder.encode(artist, "UTF-8"));
                first = false;
            }
            if (album != null && !album.isEmpty()) {
                if (!first) sb.append("&");
                sb.append("album=").append(URLEncoder.encode(album, "UTF-8"));
                first = false;
            }
            if (fileName != null && !fileName.isEmpty()) {
                if (!first) sb.append("&");
                sb.append("fileName=").append(URLEncoder.encode(fileName, "UTF-8"));
                first = false;
            }
            if (streamUrl != null && !streamUrl.isEmpty() && !streamUrl.startsWith("blob:")) {
                if (!first) sb.append("&");
                sb.append("streamUrl=").append(URLEncoder.encode(streamUrl, "UTF-8"));
                first = false;
            }
            if (trackId != null && !trackId.isEmpty()) {
                if (!first) sb.append("&");
                sb.append("trackId=").append(URLEncoder.encode(trackId, "UTF-8"));
            }
            return sb.toString();
        } catch (Throwable ignored) {
            return "/api/artwork/image";
        }
    }

    private void serveArtworkImage(OutputStream out, String query, boolean isHead) throws IOException {
        boolean acquired = false;
        try {
            String title = extractQueryParam(query, "title");
            String artist = extractQueryParam(query, "artist");
            String album = extractQueryParam(query, "album");
            String fileName = extractQueryParam(query, "fileName");
            String streamUrl = resolveStreamUrlForLocalServer(extractQueryParam(query, "streamUrl"));
            String sizeParam = extractQueryParam(query, "size");
            String thumbParam = extractQueryParam(query, "thumb");
            int reqSize = SkytunesArtworkEngine.MIN_COVER_SIZE_PX;
            if (sizeParam != null && !sizeParam.isEmpty()) {
                try {
                    reqSize = Integer.parseInt(sizeParam.trim());
                } catch (NumberFormatException ignored) {
                }
            }
            boolean thumbMode = "1".equals(thumbParam) || "true".equalsIgnoreCase(thumbParam) || reqSize <= 256;

            // Bound concurrency so fast scrolling never floods CPU/network and starves audio playback
            artworkConcurrencyGate.acquire();
            acquired = true;
            try {
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
            } catch (Throwable ignored) {
            }

            SkytunesArtworkEngine.ResolvedArtwork resolved = artworkEngine.resolveBlocking(
                    title, artist, album, fileName, streamUrl, reqSize, thumbMode
            );
            byte[] img = resolved.imageBytes;
            if (img == null || img.length == 0) {
                sendJson(out, 500, "{\"error\":\"Artwork bytes empty\"}", isHead);
                return;
            }
            Map<String, String> hdrs = new HashMap<String, String>();
            hdrs.put("Access-Control-Allow-Origin", "*");
            hdrs.put("Cache-Control", "public, max-age=604800, immutable");
            hdrs.put("X-Skytunes-Artwork-Source", resolved.source);
            hdrs.put("X-Skytunes-Artwork-Cached", resolved.fromCache ? "1" : "0");
            hdrs.put("X-Skytunes-Artwork-Width", String.valueOf(resolved.width));
            hdrs.put("X-Skytunes-Artwork-Height", String.valueOf(resolved.height));
            hdrs.put("X-Skytunes-Artwork-Size", String.valueOf(SkytunesArtworkEngine.normalizeTargetSize(reqSize)));
            hdrs.put("X-Skytunes-Artwork-Color", resolved.dominantColorHex);
            hdrs.put("X-Skytunes-Artwork-Key", resolved.hashHex);
            writeResponse(out, 200, "OK", resolved.mimeType, img, hdrs, isHead);
        } catch (Throwable err) {
            sendJson(out, 500, "{\"error\":\"Failed to resolve artwork\"}", isHead);
        } finally {
            if (acquired) {
                artworkConcurrencyGate.release();
            }
            try {
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_DEFAULT);
            } catch (Throwable ignored) {
            }
        }
    }

    private void serveArtworkResolve(OutputStream out, byte[] body) throws IOException {
        try {
            String raw = new String(body, StandardCharsets.UTF_8);
            JSONObject reqObj = raw.trim().startsWith("{") ? new JSONObject(raw) : new JSONObject();
            JSONArray items = reqObj.optJSONArray("items");
            boolean isBatch = items != null;
            if (!isBatch) {
                items = new JSONArray();
                items.put(reqObj);
            }
            JSONArray results = new JSONArray();
            int limit = Math.min(20, items.length());
            for (int i = 0; i < limit; i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String trackId = item.optString("trackId", "");
                String title = item.optString("title", "");
                String artist = item.optString("artist", "");
                String album = item.optString("album", "");
                String fileName = item.optString("fileName", "");
                String rawStream = item.optString("streamUrl", "");
                String resolvedStream = resolveStreamUrlForLocalServer(rawStream);

                SkytunesArtworkEngine.ResolvedArtwork resolved = artworkEngine.resolveBlocking(
                        title, artist, album, fileName, resolvedStream
                );
                JSONObject r = new JSONObject();
                if (!trackId.isEmpty()) r.put("trackId", trackId);
                r.put("title", resolved.title);
                r.put("artist", resolved.artist);
                r.put("album", resolved.album);
                r.put("tagSource", resolved.tagSource);
                r.put("source", resolved.source);
                r.put("width", resolved.width);
                r.put("height", resolved.height);
                r.put("dominantColor", resolved.dominantColorHex);
                r.put("cacheKey", resolved.cacheKey);
                r.put("hashHex", resolved.hashHex);
                r.put("cached", resolved.fromCache);
                r.put("artworkUrl", buildArtworkQueryUrl(
                        resolved.title, resolved.artist, resolved.album, fileName, rawStream, trackId));
                results.put(r);
            }
            if (isBatch) {
                JSONObject wrap = new JSONObject();
                wrap.put("results", results);
                sendJson(out, 200, wrap.toString(), false);
            } else if (results.length() > 0) {
                sendJson(out, 200, results.getJSONObject(0).toString(), false);
            } else {
                sendJson(out, 400, "{\"error\":\"Empty artwork request\"}", false);
            }
        } catch (Throwable err) {
            sendJson(out, 500, "{\"error\":\"Artwork resolution error\"}", false);
        }
    }

    private static boolean isGenericArtistName(String lower) {
        return lower.isEmpty()
                || "unknown".equals(lower)
                || "unknown artist".equals(lower)
                || "skytunes".equals(lower)
                || "public drive archive".equals(lower)
                || "public drive folder".equals(lower)
                || "google drive".equals(lower)
                || "google drive picker".equals(lower)
                || "google drive folder".equals(lower)
                || "drive stream".equals(lower)
                || "drive archive".equals(lower)
                || "local file".equals(lower)
                || "local folder".equals(lower)
                || "local music folder".equals(lower)
                || "downloads".equals(lower)
                || "music".equals(lower)
                || "audio".equals(lower)
                || "songs".equals(lower)
                || "various artists".equals(lower)
                || "va".equals(lower);
    }

    private static String cleanLyricsTrackTitle(String rawTitle) {
        if (rawTitle == null || rawTitle.trim().isEmpty()) return "";
        String cleaned = AUDIO_EXT_RE.matcher(rawTitle.trim()).replaceAll("")
                .replace('_', ' ');
        cleaned = DRIVE_BOILERPLATE_RE.matcher(cleaned).replaceAll(" ");
        cleaned = TITLE_NOISE_BRACKETS_RE.matcher(cleaned).replaceAll("");
        cleaned = cleaned.replaceAll("\\s*\\[[^\\]]*\\]", "");
        cleaned = LEADING_TRACK_NUM_RE.matcher(cleaned).replaceFirst("");
        cleaned = TRAILING_FEAT_RE.matcher(cleaned).replaceFirst("");
        cleaned = cleaned.replaceAll("\\s+", " ").replaceAll("^[\\s\\-_|]+|[\\s\\-_|]+$", "").trim();
        return cleaned.isEmpty() ? rawTitle.trim() : cleaned;
    }

    private static String cleanLyricsArtistName(String rawArtist, String albumOrFolder) {
        if (rawArtist == null || rawArtist.trim().isEmpty()) return "";
        String cleaned = DRIVE_BOILERPLATE_RE.matcher(rawArtist).replaceAll(" ")
                .replaceAll("\\s+", " ")
                .trim();
        if (cleaned.isEmpty()) return "";
        String lower = cleaned.toLowerCase(Locale.US);
        if (isGenericArtistName(lower)) return "";
        if (albumOrFolder != null
                && lower.equals(albumOrFolder.trim().toLowerCase(Locale.US))
                && GENERIC_FOLDER_RE.matcher(lower).find()) {
            return "";
        }
        return cleaned;
    }

    private static String[] splitEmbeddedArtistTitle(String rawTitle, String rawArtist, String albumOrFolder) {
        String title = cleanLyricsTrackTitle(rawTitle);
        String artist = cleanLyricsArtistName(rawArtist, albumOrFolder);
        int dashIdx = title.indexOf(" - ");
        if (dashIdx > 0 && dashIdx < title.length() - 3) {
            String left = cleanLyricsArtistName(title.substring(0, dashIdx).trim(), albumOrFolder);
            String right = cleanLyricsTrackTitle(title.substring(dashIdx + 3).trim());
            if (artist.isEmpty() && !left.isEmpty() && !right.isEmpty()) {
                artist = left;
                title = right;
            } else if (!artist.isEmpty() && !left.isEmpty() && left.equalsIgnoreCase(artist) && !right.isEmpty()) {
                title = right;
            }
        }
        return new String[]{title.isEmpty() ? rawTitle.trim() : title, artist};
    }

    private static String normalizeLyricsPhrase(String text) {
        if (text == null) return "";
        return text.toLowerCase(Locale.US)
                .replaceAll("[^a-z0-9\\s]+", " ")
                .replaceAll("\\s+", " ")
                .trim();
    }

    private static List<String> tokenizeLyricsWords(String text) {
        List<String> out = new ArrayList<String>();
        String norm = normalizeLyricsPhrase(text);
        if (norm.isEmpty()) return out;
        for (String tok : norm.split("\\s+")) {
            if (!tok.isEmpty() && !"the".equals(tok) && !"a".equals(tok) && !"an".equals(tok)) {
                out.add(tok);
            }
        }
        return out;
    }

    private static List<String> buildLyricsSearchQueries(String cleanTitle, String cleanArtist) {
        List<String> queries = new ArrayList<String>();
        Set<String> seenLower = new HashSet<String>();
        if (!cleanArtist.isEmpty() && !cleanTitle.isEmpty()) {
            String q = (cleanArtist + " " + cleanTitle).replaceAll("\\s+", " ").trim();
            if (!q.isEmpty() && seenLower.add(q.toLowerCase(Locale.US))) queries.add(q);
        }
        if (!cleanTitle.isEmpty()) {
            String q = cleanTitle.replaceAll("\\s+", " ").trim();
            if (!q.isEmpty() && seenLower.add(q.toLowerCase(Locale.US))) queries.add(q);
        }
        String core = normalizeLyricsPhrase(
                cleanTitle.replaceAll("\\([^)]*\\)", "").replaceAll("\\s*[-:|/].*$", ""));
        if (!core.isEmpty() && seenLower.add(core.toLowerCase(Locale.US))) {
            queries.add(core);
        }
        List<String> tokens = tokenizeLyricsWords(cleanTitle);
        if (tokens.size() > 3) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 4; i++) {
                if (i > 0) sb.append(' ');
                sb.append(tokens.get(i));
            }
            String q = sb.toString().trim();
            if (!q.isEmpty() && seenLower.add(q.toLowerCase(Locale.US))) queries.add(q);
        }
        return queries;
    }

    private static int scoreLrcCandidate(JSONObject candidate, String queryTitle, String queryArtist, double targetDurationSec) {
        boolean hasLyrics = !candidate.optString("syncedLyrics", "").trim().isEmpty()
                || !candidate.optString("plainLyrics", "").trim().isEmpty()
                || candidate.optBoolean("instrumental", false);
        if (!hasLyrics) return -1;

        String qTitleNorm = normalizeLyricsPhrase(cleanLyricsTrackTitle(queryTitle));
        String cTitleNorm = normalizeLyricsPhrase(cleanLyricsTrackTitle(candidate.optString("trackName", "")));
        if (qTitleNorm.isEmpty() || cTitleNorm.isEmpty()) {
            return !candidate.optString("syncedLyrics", "").trim().isEmpty() ? 5 : 1;
        }

        int score = 0;
        if (cTitleNorm.equals(qTitleNorm)) {
            score += 110;
        } else if (cTitleNorm.contains(qTitleNorm) || qTitleNorm.contains(cTitleNorm)) {
            score += 55;
        }

        List<String> qTokens = tokenizeLyricsWords(qTitleNorm);
        List<String> cTokens = tokenizeLyricsWords(cTitleNorm);
        if (!qTokens.isEmpty() && !cTokens.isEmpty()) {
            Set<String> cSet = new HashSet<String>(cTokens);
            int overlap = 0;
            for (String tok : qTokens) {
                if (cSet.contains(tok)) overlap++;
            }
            double f1 = (2.0 * overlap) / (qTokens.size() + cTokens.size());
            score += (int) Math.round(f1 * 75.0);
        }

        if (queryArtist != null && !queryArtist.isEmpty()) {
            String qArtistNorm = normalizeLyricsPhrase(queryArtist);
            String cArtistNorm = normalizeLyricsPhrase(candidate.optString("artistName", ""));
            if (!qArtistNorm.isEmpty() && !cArtistNorm.isEmpty()) {
                if (cArtistNorm.equals(qArtistNorm)) {
                    score += 40;
                } else if (cArtistNorm.contains(qArtistNorm) || qArtistNorm.contains(cArtistNorm)) {
                    score += 25;
                } else {
                    List<String> qa = tokenizeLyricsWords(qArtistNorm);
                    Set<String> ca = new HashSet<String>(tokenizeLyricsWords(cArtistNorm));
                    if (!qa.isEmpty() && !ca.isEmpty()) {
                        int aOverlap = 0;
                        for (String tok : qa) {
                            if (ca.contains(tok)) aOverlap++;
                        }
                        score += (int) Math.round(((2.0 * aOverlap) / (qa.size() + ca.size())) * 25.0);
                    }
                }
            }
        }

        double candDur = candidate.optDouble("duration", 0.0);
        if (targetDurationSec > 5.0 && candDur > 5.0) {
            double diff = Math.abs(candDur - targetDurationSec);
            if (diff <= 3.0) score += 20;
            else if (diff <= 8.0) score += 12;
            else if (diff <= 15.0) score += 4;
            else if (diff > 45.0) score -= 10;
        }

        if (!candidate.optString("syncedLyrics", "").trim().isEmpty()) score += 18;
        else if (!candidate.optString("plainLyrics", "").trim().isEmpty()) score += 8;

        return score;
    }

    private static JSONObject pickBestLrcCandidate(List<JSONObject> candidates, String queryTitle, String queryArtist, double targetDurationSec) {
        JSONObject best = null;
        int bestScore = -1;
        for (int i = 0; i < candidates.size(); i++) {
            JSONObject item = candidates.get(i);
            int s = scoreLrcCandidate(item, queryTitle, queryArtist, targetDurationSec);
            if (s > bestScore) {
                bestScore = s;
                best = item;
            }
        }
        return best;
    }

    private String fetchJsonGet(String urlStr) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("User-Agent", "Skytunes/1.6.0 (https://skytunes.app)");
            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) {
                return new String(readStreamSafe(conn), StandardCharsets.UTF_8);
            }
        } catch (Throwable ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return null;
    }

    private static JSONArray parseLrcLinesJson(String lrcRaw) {
        JSONArray arr = new JSONArray();
        if (lrcRaw == null || lrcRaw.trim().isEmpty()) return arr;
        Pattern tagRe = Pattern.compile("\\[(\\d{1,2}):(\\d{2})(?:\\.(\\d{1,3}))?\\]");
        String[] lines = lrcRaw.split("\\r?\\n");
        for (String line : lines) {
            Matcher m = tagRe.matcher(line);
            List<Double> timestamps = new ArrayList<Double>();
            int lastEnd = 0;
            while (m.find()) {
                int min = Integer.parseInt(m.group(1));
                int sec = Integer.parseInt(m.group(2));
                String frac = m.group(3);
                double fracSec = 0.0;
                if (frac != null && !frac.isEmpty()) {
                    if (frac.length() == 1) fracSec = Integer.parseInt(frac) / 10.0;
                    else if (frac.length() == 2) fracSec = Integer.parseInt(frac) / 100.0;
                    else fracSec = Integer.parseInt(frac.substring(0, 3)) / 1000.0;
                }
                timestamps.add(min * 60.0 + sec + fracSec);
                lastEnd = m.end();
            }
            String text = line.substring(lastEnd).trim();
            if (timestamps.isEmpty() || text.isEmpty()) continue;
            for (Double ts : timestamps) {
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("timeSec", ts.doubleValue());
                    obj.put("text", text);
                    arr.put(obj);
                } catch (Throwable ignored) {
                }
            }
        }
        return arr;
    }

    private void serveCastNetworkInfo(OutputStream out, boolean isHead) throws IOException {
        try {
            int port = getPort();
            JSONArray urls = new JSONArray();
            String primary = "";
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback()) continue;
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        String u = "http://" + addr.getHostAddress() + ":" + port;
                        urls.put(u);
                        if (primary.isEmpty()) primary = u;
                    }
                }
            }
            if (primary.isEmpty()) primary = "http://127.0.0.1:" + port;
            JSONObject resp = new JSONObject();
            resp.put("port", port);
            resp.put("urls", urls);
            resp.put("primaryUrl", primary);
            sendJson(out, 200, resp.toString(), isHead);
        } catch (Throwable err) {
            sendJson(out, 200, "{\"port\":" + getPort() + ",\"urls\":[],\"primaryUrl\":\"\"}", isHead);
        }
    }

    private void serveLocalFolderScan(OutputStream out, String query, boolean isHead) throws IOException {
        if (appContext == null) {
            sendJson(out, 500, "{\"error\":\"Context unavailable\"}", isHead);
            return;
        }
        String rawTreeUri = extractQueryParam(query, "treeUri");
        if (rawTreeUri == null || rawTreeUri.trim().isEmpty()) {
            sendJson(out, 400, "{\"error\":\"Missing treeUri parameter\"}", isHead);
            return;
        }
        try {
            Uri treeUri = Uri.parse(rawTreeUri.trim());
            String rootDocId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri rootDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, rootDocId);
            String folderName = queryDisplayName(rootDocUri);
            if (folderName == null || folderName.trim().isEmpty()) {
                int colon = rootDocId.indexOf(':');
                folderName = (colon >= 0 && colon + 1 < rootDocId.length())
                        ? rootDocId.substring(colon + 1)
                        : "Device Folder";
                int slash = folderName.lastIndexOf('/');
                if (slash >= 0 && slash + 1 < folderName.length()) {
                    folderName = folderName.substring(slash + 1);
                }
            }
            String folderId = "local-" + Integer.toHexString(rawTreeUri.hashCode());
            JSONArray tracks = new JSONArray();
            Set<String> seen = new HashSet<String>();
            scanDocumentTreeRecursive(treeUri, rootDocId, folderId, folderName, 0, seen, tracks);

            JSONObject resp = new JSONObject();
            resp.put("folderId", folderId);
            resp.put("folderName", folderName);
            resp.put("treeUri", rawTreeUri.trim());
            resp.put("tracks", tracks);
            sendJson(out, 200, resp.toString(), isHead);
        } catch (Throwable err) {
            sendJson(out, 403, "{\"error\":" + JSONObject.quote("Could not read selected folder: " + err.getMessage()) + "}", isHead);
        }
    }

    private String queryDisplayName(Uri docUri) {
        Cursor c = null;
        try {
            c = appContext.getContentResolver().query(
                    docUri,
                    new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME},
                    null, null, null);
            if (c != null && c.moveToFirst()) {
                return c.getString(0);
            }
        } catch (Throwable ignored) {
        } finally {
            if (c != null) c.close();
        }
        return null;
    }

    private void scanDocumentTreeRecursive(
            Uri treeUri,
            String parentDocId,
            String folderId,
            String folderName,
            int depth,
            Set<String> seen,
            JSONArray tracks) {
        if (depth > 5 || tracks.length() >= 10000) return;
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        Cursor c = null;
        List<String> subDirIds = new ArrayList<String>();
        try {
            c = appContext.getContentResolver().query(
                    childrenUri,
                    new String[]{
                            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                            DocumentsContract.Document.COLUMN_MIME_TYPE,
                            DocumentsContract.Document.COLUMN_SIZE
                    },
                    null, null, null);
            if (c == null) return;
            while (c.moveToNext() && tracks.length() < 10000) {
                String docId = c.getString(0);
                String name = c.getString(1);
                String mime = c.getString(2);
                long sizeBytes = c.isNull(3) ? 0L : c.getLong(3);
                if (docId == null || name == null) continue;

                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    subDirIds.add(docId);
                    continue;
                }

                boolean isAudio = (mime != null && mime.toLowerCase(Locale.US).startsWith("audio/"))
                        || AUDIO_EXT_RE.matcher(name).find();
                if (!isAudio) continue;

                Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                String docUriStr = docUri.toString();
                if (seen.contains(docUriStr)) continue;
                seen.add(docUriStr);

                String[] meta = cleanTrackMetadata(name);
                String sizeLabel = sizeBytes > 0L
                        ? String.format(Locale.US, "%.1f MB", sizeBytes / (1024.0 * 1024.0))
                        : "Local File";
                String encodedUri = URLEncoder.encode(docUriStr, "UTF-8");
                String encodedName = URLEncoder.encode(name, "UTF-8");

                JSONObject t = new JSONObject();
                t.put("id", "local-" + Integer.toHexString(docUriStr.hashCode()));
                t.put("title", meta[0]);
                t.put("artist", meta[1]);
                t.put("album", folderName);
                t.put("durationSec", 0);
                t.put("fileName", name);
                t.put("sizeLabel", sizeLabel);
                t.put("mimeType", (mime != null && mime.startsWith("audio/")) ? mime : guessAudioMime(name));
                t.put("folderId", folderId);
                t.put("folderName", folderName);
                t.put("streamUrl", "/api/local-folder/stream?uri=" + encodedUri + "&name=" + encodedName);
                t.put("downloadUrl", "/api/local-folder/stream?uri=" + encodedUri + "&name=" + encodedName + "&download=1");
                t.put("sourceType", "local-folder");
                tracks.put(t);
            }
        } catch (Throwable ignored) {
        } finally {
            if (c != null) c.close();
        }
        for (String subId : subDirIds) {
            scanDocumentTreeRecursive(treeUri, subId, folderId, folderName, depth + 1, seen, tracks);
        }
    }

    private void serveLocalFolderStream(OutputStream out, String query, String rangeHeader, boolean isHead) throws IOException {
        if (appContext == null) {
            sendJson(out, 500, "{\"error\":\"Context unavailable\"}", isHead);
            return;
        }
        String rawDocUri = extractQueryParam(query, "uri");
        String fileName = extractQueryParam(query, "name");
        if (fileName == null || fileName.isEmpty()) fileName = "track.mp3";
        if (rawDocUri == null || rawDocUri.trim().isEmpty()) {
            sendJson(out, 400, "{\"error\":\"Missing document uri\"}", isHead);
            return;
        }

        AssetFileDescriptor afd = null;
        InputStream in = null;
        try {
            Uri docUri = Uri.parse(rawDocUri.trim());
            afd = appContext.getContentResolver().openAssetFileDescriptor(docUri, "r");
            long totalLen = afd != null ? afd.getLength() : -1L;
            in = afd != null ? afd.createInputStream() : appContext.getContentResolver().openInputStream(docUri);
            if (in == null) {
                sendJson(out, 404, "{\"error\":\"Audio file unavailable\"}", isHead);
                return;
            }

            String mime = guessAudioMime(fileName);
            Map<String, String> hdrs = createStreamCorsHeaders();
            hdrs.put("Accept-Ranges", totalLen > 0 ? "bytes" : "none");
            hdrs.put("Cache-Control", "no-store");
            if (query != null && query.contains("download=1")) {
                hdrs.put("Content-Disposition", "attachment; filename=\"" + fileName.replaceAll("[\"\\\\/]", "_") + "\"");
            }

            if (totalLen > 0 && rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                String[] rp = rangeHeader.substring(6).split("-", -1);
                long start = 0L;
                long end = totalLen - 1L;
                try {
                    if (!rp[0].isEmpty()) start = Long.parseLong(rp[0]);
                    if (rp.length > 1 && !rp[1].isEmpty()) end = Long.parseLong(rp[1]);
                } catch (NumberFormatException ignored) {
                }
                if (start < 0L) start = 0L;
                if (end >= totalLen) end = totalLen - 1L;
                if (start > end) {
                    writeResponse(out, 416, "Range Not Satisfiable", "text/plain", new byte[0], hdrs, true);
                    return;
                }
                long skipRemaining = start;
                while (skipRemaining > 0) {
                    long skipped = in.skip(skipRemaining);
                    if (skipped <= 0) {
                        if (in.read() == -1) break;
                        skipRemaining--;
                    } else {
                        skipRemaining -= skipped;
                    }
                }
                long sliceLen = end - start + 1L;
                StringBuilder sb = new StringBuilder();
                sb.append("HTTP/1.1 206 Partial Content\r\n");
                sb.append("Content-Type: ").append(mime).append("\r\n");
                sb.append("Content-Length: ").append(sliceLen).append("\r\n");
                sb.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(totalLen).append("\r\n");
                sb.append("Accept-Ranges: bytes\r\n");
                sb.append("Access-Control-Allow-Origin: *\r\n");
                sb.append("Cache-Control: no-store\r\n");
                sb.append("Connection: close\r\n\r\n");
                out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
                if (!isHead) {
                    byte[] buf = new byte[16384];
                    long left = sliceLen;
                    while (left > 0) {
                        int n = in.read(buf, 0, (int) Math.min(buf.length, left));
                        if (n == -1) break;
                        out.write(buf, 0, n);
                        left -= n;
                    }
                }
                out.flush();
                return;
            }

            StringBuilder sb = new StringBuilder();
            sb.append("HTTP/1.1 200 OK\r\n");
            sb.append("Content-Type: ").append(mime).append("\r\n");
            if (totalLen > 0) {
                sb.append("Content-Length: ").append(totalLen).append("\r\n");
                sb.append("Accept-Ranges: bytes\r\n");
            }
            sb.append("Access-Control-Allow-Origin: *\r\n");
            sb.append("Cache-Control: no-store\r\n");
            if (query != null && query.contains("download=1")) {
                sb.append("Content-Disposition: attachment; filename=\"").append(fileName.replaceAll("[\"\\\\/]", "_")).append("\"\r\n");
            }
            sb.append("Connection: close\r\n\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
            if (!isHead) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
            }
            out.flush();
        } catch (Throwable err) {
            sendJson(out, 404, "{\"error\":\"Could not read local audio file.\"}", isHead);
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (IOException ignored) {
                }
            }
            if (afd != null) {
                try {
                    afd.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    private byte[] readAssetBytes(String assetPath) {
        InputStream is = null;
        try {
            is = assets.open(assetPath);
            return readAll(is);
        } catch (IOException ignored) {
            return null;
        } finally {
            if (is != null) {
                try {
                    is.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    private void serveDemoAudio(OutputStream out, String trackId, String query, String rangeHeader, boolean isHead)
            throws IOException {
        int baseHz;
        int durSec;
        if ("orbiter-horizon".equals(trackId)) {
            baseHz = 110;
            durSec = 28;
        } else if ("ion-drift".equals(trackId)) {
            baseHz = 130;
            durSec = 26;
        } else if ("nebula-resonance".equals(trackId)) {
            baseHz = 98;
            durSec = 30;
        } else if ("warp-harmonics".equals(trackId)) {
            baseHz = 146;
            durSec = 24;
        } else {
            sendJson(out, 404, "{\"error\":\"Unknown demo track\"}", isHead);
            return;
        }

        byte[] wav = synthesizeWav(baseHz, durSec);
        int total = wav.length;
        Map<String, String> extra = createStreamCorsHeaders();
        extra.put("Accept-Ranges", "bytes");
        extra.put("Cache-Control", "no-store, no-cache, must-revalidate");
        if (query != null && query.contains("download=1")) {
            extra.put("Content-Disposition", "attachment; filename=\"" + trackId + ".wav\"");
        }

        if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
            String[] rp = rangeHeader.substring(6).split("-", -1);
            int start = 0;
            int end = total - 1;
            try {
                if (!rp[0].isEmpty()) start = Integer.parseInt(rp[0]);
                if (rp.length > 1 && !rp[1].isEmpty()) end = Math.min(total - 1, Integer.parseInt(rp[1]));
            } catch (NumberFormatException ignored) {
            }
            if (start >= total || start > end) {
                extra.put("Content-Range", "bytes */" + total);
                writeResponse(out, 416, "Range Not Satisfiable", "text/plain", new byte[0], extra, isHead);
                return;
            }
            int chunkLen = (end - start) + 1;
            byte[] slice = new byte[chunkLen];
            System.arraycopy(wav, start, slice, 0, chunkLen);
            extra.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
            writeResponse(out, 206, "Partial Content", "audio/wav", slice, extra, isHead);
            return;
        }

        writeResponse(out, 200, "OK", "audio/wav", wav, extra, isHead);
    }

    private static byte[] synthesizeWav(int baseHz, int durationSec) {
        int sampleRate = 16000;
        int numSamples = sampleRate * durationSec;
        int dataSize = numSamples * 2;
        byte[] wav = new byte[44 + dataSize];

        writeAscii(wav, 0, "RIFF");
        writeIntLE(wav, 4, 36 + dataSize);
        writeAscii(wav, 8, "WAVE");
        writeAscii(wav, 12, "fmt ");
        writeIntLE(wav, 16, 16);
        writeShortLE(wav, 20, (short) 1);
        writeShortLE(wav, 22, (short) 1);
        writeIntLE(wav, 24, sampleRate);
        writeIntLE(wav, 28, sampleRate * 2);
        writeShortLE(wav, 32, (short) 2);
        writeShortLE(wav, 34, (short) 16);
        writeAscii(wav, 36, "data");
        writeIntLE(wav, 40, dataSize);

        for (int i = 0; i < numSamples; i++) {
            double t = (double) i / sampleRate;
            double lfo = 0.72 + 0.28 * Math.sin(2.0 * Math.PI * 0.22 * t);
            double fadeIn = Math.min(1.0, t / 1.2);
            double fadeOut = Math.min(1.0, (durationSec - t) / 1.2);
            double env = lfo * fadeIn * fadeOut;
            double sig = 0.45 * Math.sin(2.0 * Math.PI * baseHz * t)
                    + 0.28 * Math.sin(2.0 * Math.PI * (baseHz * 1.5) * t)
                    + 0.16 * Math.sin(2.0 * Math.PI * (baseHz * 2.01) * t);
            short pcm = (short) Math.max(-32767, Math.min(32767, (int) (sig * env * 14000.0)));
            wav[44 + i * 2] = (byte) (pcm & 0xFF);
            wav[44 + i * 2 + 1] = (byte) ((pcm >> 8) & 0xFF);
        }
        return wav;
    }

    private void servePublicDriveFolder(OutputStream out, byte[] body) throws IOException {
        try {
            String jsonText = new String(body, StandardCharsets.UTF_8);
            JSONObject req = new JSONObject(jsonText);
            String folderUrlOrId = req.optString("folderUrlOrId", "").trim();
            String customName = req.optString("customName", "").trim();

            String[] folderInfo = extractDriveFolderInfo(folderUrlOrId);
            if (folderInfo == null) {
                sendJson(out, 400, "{\"error\":\"Invalid Google Drive folder URL or ID.\"}", false);
                return;
            }
            String folderId = folderInfo[0];
            String resourceKey = folderInfo[1];
            String rkParam = (resourceKey != null && !resourceKey.isEmpty())
                    ? "&resourcekey=" + URLEncoder.encode(resourceKey, "UTF-8")
                    : "";

            String embeddedUrl = "https://drive.google.com/embeddedfolderview?id="
                    + URLEncoder.encode(folderId, "UTF-8") + rkParam + "#list";

            DriveFetchResult embeddedRes = openFollowedUrl(embeddedUrl, null, null, "GET", null);
            int status = embeddedRes != null ? embeddedRes.conn.getResponseCode() : 502;
            String html = "";
            if (embeddedRes != null && status >= 200 && status < 400) {
                html = new String(readStreamSafe(embeddedRes.conn), StandardCharsets.UTF_8);
            }
            if (embeddedRes != null) embeddedRes.conn.disconnect();

            String parsedTitle = extractTitle(html);
            String folderName = !customName.isEmpty() ? customName
                    : (parsedTitle != null && !parsedTitle.isEmpty()
                    ? parsedTitle
                    : "Drive Folder " + folderId.substring(0, Math.min(6, folderId.length())));

            JSONArray tracks = new JSONArray();
            Set<String> seen = new HashSet<String>();
            if (!html.isEmpty()) {
                parseDriveHtmlIntoTracks(html, folderId, folderName, rkParam, seen, tracks);
            }

            if (tracks.length() == 0) {
                String fallbackUrl = "https://drive.google.com/drive/folders/"
                        + URLEncoder.encode(folderId, "UTF-8") + "?usp=sharing" + rkParam;
                DriveFetchResult fallbackRes = openFollowedUrl(fallbackUrl, null, null, "GET", null);
                int fbStatus = fallbackRes != null ? fallbackRes.conn.getResponseCode() : 502;
                String fbHtml = "";
                if (fallbackRes != null && fbStatus >= 200 && fbStatus < 400) {
                    fbHtml = new String(readStreamSafe(fallbackRes.conn), StandardCharsets.UTF_8);
                }
                if (fallbackRes != null) fallbackRes.conn.disconnect();

                if (!fbHtml.isEmpty()) {
                    if (customName.isEmpty() && parsedTitle == null) {
                        String fbTitle = extractTitle(fbHtml);
                        if (fbTitle != null && !fbTitle.isEmpty()) {
                            folderName = fbTitle;
                        }
                    }
                    parseDriveHtmlIntoTracks(fbHtml, folderId, folderName, rkParam, seen, tracks);
                }

                if (tracks.length() == 0 && (status == 401 || status == 403 || fbStatus == 401 || fbStatus == 403
                        || html.contains("accounts.google.com/ServiceLogin")
                        || fbHtml.contains("accounts.google.com/ServiceLogin"))) {
                    sendJson(out, 403, "{\"error\":\"This Google Drive folder is private. Set sharing to Anyone with the link.\"}", false);
                    return;
                }
            }

            if ((tracks.length() == 0 || tracks.length() >= 450) && !driveApiKeys.isEmpty()) {
                queryDriveFolderViaApiKeys(folderId, resourceKey, folderName, rkParam, seen, tracks);
            }

            if (tracks.length() == 0) {
                if (!buildRelayCandidates().isEmpty()) {
                    Map<String, String> relayHeaders = new HashMap<String, String>();
                    relayHeaders.put("content-type", "application/json; charset=utf-8");
                    proxyToRemoteApi(out, "POST", "/api/drive/public-folder", relayHeaders, body);
                    return;
                }
                sendJson(out, 404, "{\"error\":\"No public audio files found inside this folder. Verify it contains MP3/audio files and sharing is set to Anyone with the link.\"}", false);
                return;
            }

            JSONObject resp = new JSONObject();
            resp.put("folderId", folderId);
            resp.put("folderName", folderName);
            resp.put("tracks", tracks);
            sendJson(out, 200, resp.toString(), false);
        } catch (Throwable err) {
            sendJson(out, 500, "{\"error\":\"Failed to scan public Google Drive folder.\"}", false);
        }
    }

    private static String extractTitle(String html) {
        if (html == null || html.isEmpty()) return null;
        Matcher titleM = TITLE_RE.matcher(html);
        if (titleM.find()) {
            String t = decodeHtml(titleM.group(1)).replaceAll("\\s*-\\s*Google Drive\\s*$", "").trim();
            return t.isEmpty() ? null : t;
        }
        return null;
    }

    private static void parseDriveHtmlIntoTracks(String html, String folderId, String folderName,
                                                 String rkParam, Set<String> seen, JSONArray tracks)
            throws Exception {
        // Pattern 1: split embeddedfolderview flip-entry blocks (supports extensionless files with icon_10_audio)
        String[] segments = ENTRY_SPLIT_RE.split(html);
        Matcher entryMatcher = ENTRY_SPLIT_RE.matcher(html);
        int segIdx = 1;
        while (entryMatcher.find() && segIdx < segments.length) {
            String fileId = entryMatcher.group(1);
            String segment = segments[segIdx];
            if (segment.length() > 2200) segment = segment.substring(0, 2200);
            segIdx++;

            Matcher tm = FLIP_TITLE_RE.matcher(segment);
            if (!tm.find()) continue;
            String rawTitle = decodeHtml(tm.group(1).trim());
            if (FOLDER_HINT_RE.matcher(segment).find()) continue;

            boolean hasExt = AUDIO_EXT_RE.matcher(rawTitle).find();
            boolean hasAudioIcon = AUDIO_ICON_RE.matcher(segment).find();
            if (hasExt || hasAudioIcon) {
                String effName = hasExt ? rawTitle : (rawTitle + ".mp3");
                addDriveTrackJson(fileId, effName, null, folderId, folderName, rkParam, seen, tracks);
            }
        }

        if (tracks.length() == 0) {
            Matcher m = ENTRY_BLOCK_RE.matcher(html);
            while (m.find()) {
                String fileId = m.group(1);
                String fileName = decodeHtml(m.group(2).trim());
                if (AUDIO_EXT_RE.matcher(fileName).find()) {
                    addDriveTrackJson(fileId, fileName, null, folderId, folderName, rkParam, seen, tracks);
                }
            }
        }

        if (tracks.length() == 0) {
            Matcher m = LINK_BLOCK_RE.matcher(html);
            while (m.find()) {
                String fileId = m.group(1);
                String fileName = decodeHtml(m.group(2).trim());
                if (AUDIO_EXT_RE.matcher(fileName).find()) {
                    addDriveTrackJson(fileId, fileName, null, folderId, folderName, rkParam, seen, tracks);
                }
            }
        }

        if (tracks.length() == 0) {
            String unescaped = html.replace("&quot;", "\"")
                    .replace("\\x22", "\"")
                    .replace("\\u0022", "\"")
                    .replace("\\\"", "\"");

            Matcher m = JSON_TUPLE_RE.matcher(unescaped);
            while (m.find()) {
                addDriveTrackJson(m.group(1), decodeHtml(m.group(2).trim()), null, folderId, folderName, rkParam, seen, tracks);
            }

            Matcher mm = MIME_TUPLE_RE.matcher(unescaped);
            while (mm.find()) {
                String name = decodeHtml(mm.group(2).trim());
                String mime = mm.group(3);
                String effName = AUDIO_EXT_RE.matcher(name).find() ? name : (name + "." + mimeToExt(mime));
                addDriveTrackJson(mm.group(1), effName, mime, folderId, folderName, rkParam, seen, tracks);
            }
        }
    }

    private static void addDriveTrackJson(String fileId, String fileName, String hintMime,
                                          String folderId, String folderName, String rkParam,
                                          Set<String> seen, JSONArray tracks) throws Exception {
        if (fileId == null || seen.contains(fileId) || fileName.isEmpty()) return;
        seen.add(fileId);
        String[] meta = cleanTrackMetadata(fileName);
        String encodedId = URLEncoder.encode(fileId, "UTF-8");
        String encodedName = URLEncoder.encode(fileName, "UTF-8");
        JSONObject t = new JSONObject();
        t.put("id", "drive-" + folderId + "-" + fileId);
        t.put("title", meta[0]);
        t.put("artist", meta[1]);
        t.put("album", folderName);
        t.put("durationSec", 0);
        t.put("fileName", fileName);
        t.put("sizeLabel", "Drive Stream");
        t.put("mimeType", hintMime != null ? hintMime : guessAudioMime(fileName));
        t.put("folderId", folderId);
        t.put("folderName", folderName);
        t.put("streamUrl", "/api/drive/stream/" + encodedId + "?name=" + encodedName + rkParam);
        t.put("downloadUrl", "/api/drive/stream/" + encodedId + "?download=1&name=" + encodedName + rkParam);
        t.put("sourceType", "drive-public");
        tracks.put(t);
    }

    private void servePublicDriveStream(OutputStream out, String fileId, String query,
                                        String rangeHeader, boolean isHead) throws IOException {
        if (!DRIVE_ID_RE.matcher(fileId).matches()) {
            sendJson(out, 400, "{\"error\":\"Invalid file ID\"}", isHead);
            return;
        }
        String fileName = extractQueryParam(query, "name");
        if (fileName == null || fileName.isEmpty()) fileName = fileId + ".mp3";
        String resourceKey = extractQueryParam(query, "resourcekey");
        boolean isDownload = query != null && query.contains("download=1");

        if (!isDownload && !isHead) {
            activePlaybackFileId = fileId;
        }

        // 1. Instant local disk cache hit (zero network, zero stalls, instant seek)
        if (streamCacheEnabled && serveDiskCachedDriveAudio(out, fileId, fileName, query, rangeHeader, isHead)) {
            statStreamCacheHits.incrementAndGet();
            return;
        }

        // 2. Single-connection Progressive Read-Ahead Disk Stream (eliminates double-downloads & mid-song stalls!)
        if (streamCacheEnabled && !isDownload && appContext != null) {
            ProgressiveDriveSession session = getOrStartProgressiveSession(fileId, resourceKey, null, false);
            if (session != null && serveFromProgressiveSession(session, out, fileName, rangeHeader, isHead)) {
                statProgressiveServes.incrementAndGet();
                return;
            }
        }

        // 3. Direct upstream fallback (used for explicit downloads or far-ahead seeks past write cursor)
        DriveFetchResult resolved = resolvePublicDriveUpstream(fileId, resourceKey, rangeHeader, isHead ? "HEAD" : "GET");
        if (resolved != null) {
            try {
                pipeDriveConnectionToClient(resolved.conn, out, fileId, fileName, query, isHead);
            } finally {
                resolved.conn.disconnect();
            }
            return;
        }

        // Secondary resiliency fallback: if local IP is rate-limited by Drive, relay through remote server
        if (!buildRelayCandidates().isEmpty()) {
            Map<String, String> fwdHeaders = new HashMap<String, String>();
            if (rangeHeader != null && !rangeHeader.isEmpty()) {
                fwdHeaders.put("range", rangeHeader);
            }
            String encodedId = URLEncoder.encode(fileId, "UTF-8");
            String encodedName = URLEncoder.encode(fileName, "UTF-8");
            String rkParam = (resourceKey != null && !resourceKey.isEmpty())
                    ? "&resourcekey=" + URLEncoder.encode(resourceKey, "UTF-8")
                    : "";
            String remotePath = "/api/drive/stream/" + encodedId + "?name=" + encodedName + rkParam
                    + (isDownload ? "&download=1" : "");
            proxyToRemoteApi(out, isHead ? "HEAD" : "GET", remotePath, fwdHeaders, new byte[0]);
            return;
        }

        sendJson(out, 404, "{\"error\":\"Audio file is unavailable or not publicly shared on Google Drive.\"}", isHead);
    }

    private void serveAuthDriveStream(OutputStream out, String fileId, String query,
                                      String rangeHeader, boolean isHead) throws IOException {
        if (!DRIVE_ID_RE.matcher(fileId).matches()) {
            sendJson(out, 400, "{\"error\":\"Invalid file ID\"}", isHead);
            return;
        }
        String fileName = extractQueryParam(query, "name");
        if (fileName == null || fileName.isEmpty()) fileName = fileId + ".mp3";
        String ticket = extractQueryParam(query, "ticket");
        TicketEntry entry = ticket != null ? streamTickets.get(ticket) : null;
        String token = (entry != null && entry.expiresAt > System.currentTimeMillis()) ? entry.token : null;
        boolean isDownload = query != null && query.contains("download=1");

        if (!isDownload && !isHead) {
            activePlaybackFileId = fileId;
        }

        if (streamCacheEnabled && serveDiskCachedDriveAudio(out, fileId, fileName, query, rangeHeader, isHead)) {
            statStreamCacheHits.incrementAndGet();
            return;
        }

        // Progressive single-connection read-ahead stream for authenticated Drive files too
        if (streamCacheEnabled && !isDownload && appContext != null) {
            ProgressiveDriveSession session = getOrStartProgressiveSession(fileId, null, token, false);
            if (session != null && serveFromProgressiveSession(session, out, fileName, rangeHeader, isHead)) {
                statProgressiveServes.incrementAndGet();
                return;
            }
        }

        if (token != null) {
            Map<String, String> authHeaders = new HashMap<String, String>();
            authHeaders.put("Authorization", "Bearer " + token);
            String apiUrl = "https://www.googleapis.com/drive/v3/files/" + URLEncoder.encode(fileId, "UTF-8") + "?alt=media";
            DriveFetchResult res = openFollowedUrl(apiUrl, rangeHeader, authHeaders, isHead ? "HEAD" : "GET", null);
            if (res != null) {
                int code = res.conn.getResponseCode();
                if ((code >= 200 && code < 300) || code == 206 || code == 416) {
                    try {
                        pipeDriveConnectionToClient(res.conn, out, fileId, fileName, query, isHead);
                    } finally {
                        res.conn.disconnect();
                    }
                    return;
                }
                res.conn.disconnect();
            }
        }

        DriveFetchResult fallback = resolvePublicDriveUpstream(fileId, null, rangeHeader, isHead ? "HEAD" : "GET");
        if (fallback != null) {
            try {
                pipeDriveConnectionToClient(fallback.conn, out, fileId, fileName, query, isHead);
            } finally {
                fallback.conn.disconnect();
            }
            return;
        }

        sendJson(out, token != null ? 403 : 401,
                "{\"error\":\"Drive denied access or session expired.\"}", isHead);
    }

    private DriveFetchResult resolvePublicDriveUpstream(String fileId, String resourceKey,
                                                        String rangeHeader, String method) throws IOException {
        final String cacheKey = fileId + ":" + (resourceKey != null ? resourceKey : "");
        UpstreamCacheEntry cached = driveUpstreamCache.get(cacheKey);
        if (cached != null && cached.expiresAt > System.currentTimeMillis()) {
            DriveFetchResult cachedRes = openFollowedUrl(cached.directUrl, rangeHeader, null, method, cached.cookieHeader);
            if (cachedRes != null) {
                int code = cachedRes.conn.getResponseCode();
                String cType = cachedRes.conn.getContentType();
                boolean isHtml = cType != null && cType.toLowerCase(Locale.US).contains("text/html");
                if (((code >= 200 && code < 300) || code == 206 || code == 416) && !isHtml) {
                    return cachedRes;
                }
                cachedRes.conn.disconnect();
                driveUpstreamCache.remove(cacheKey);
            } else {
                driveUpstreamCache.remove(cacheKey);
            }
        }

        String encodedId = URLEncoder.encode(fileId, "UTF-8");
        String rkSuffix = (resourceKey != null && !resourceKey.isEmpty())
                ? "&resourcekey=" + URLEncoder.encode(resourceKey, "UTF-8")
                : "";

        String[] candidates = new String[]{
                "https://drive.usercontent.google.com/download?id=" + encodedId + "&export=download&confirm=t" + rkSuffix,
                "https://drive.google.com/uc?export=download&confirm=t&id=" + encodedId + rkSuffix,
                "https://docs.google.com/uc?export=download&confirm=t&id=" + encodedId + rkSuffix,
                "https://drive.google.com/u/0/uc?id=" + encodedId + "&export=download&confirm=t" + rkSuffix,
                "https://docs.google.com/uc?id=" + encodedId + "&export=download" + rkSuffix
        };

        for (String candidate : candidates) {
            DriveFetchResult first = openFollowedUrl(candidate, rangeHeader, null, method, null);
            if (first == null) continue;
            int code = first.conn.getResponseCode();
            String cType = first.conn.getContentType();
            boolean isHtml = cType != null && cType.toLowerCase(Locale.US).contains("text/html");

            if ((code >= 200 && code < 300 || code == 206 || code == 416) && !isHtml) {
                String finalUrl = first.conn.getURL() != null ? first.conn.getURL().toString() : candidate;
                driveUpstreamCache.put(cacheKey, new UpstreamCacheEntry(
                        finalUrl, first.cookieHeader, System.currentTimeMillis() + 25L * 60L * 1000L));
                return first;
            }

            if (isHtml) {
                String html;
                String cookies = first.cookieHeader;
                if ("HEAD".equals(method)) {
                    first.conn.disconnect();
                    DriveFetchResult htmlFetch = openFollowedUrl(candidate, null, null, "GET", null);
                    html = htmlFetch != null ? new String(readStreamSafe(htmlFetch.conn), StandardCharsets.UTF_8) : "";
                    if (htmlFetch != null) {
                        cookies = htmlFetch.cookieHeader;
                        htmlFetch.conn.disconnect();
                    }
                } else {
                    html = new String(readStreamSafe(first.conn), StandardCharsets.UTF_8);
                    first.conn.disconnect();
                }

                String confirmUrl = extractConfirmUrl(html, fileId);
                if (confirmUrl != null) {
                    DriveFetchResult confirmed = openFollowedUrl(confirmUrl, rangeHeader, null, method, cookies);
                    if (confirmed != null) {
                        int cCode = confirmed.conn.getResponseCode();
                        String ccType = confirmed.conn.getContentType();
                        boolean cIsHtml = ccType != null && ccType.toLowerCase(Locale.US).contains("text/html");
                        if (((cCode >= 200 && cCode < 300) || cCode == 206 || cCode == 416) && !cIsHtml) {
                            String directTarget = confirmed.conn.getURL() != null ? confirmed.conn.getURL().toString() : confirmUrl;
                            driveUpstreamCache.put(cacheKey, new UpstreamCacheEntry(
                                    directTarget, confirmed.cookieHeader, System.currentTimeMillis() + 25L * 60L * 1000L));
                            return confirmed;
                        }
                        confirmed.conn.disconnect();
                    }
                }
            } else {
                first.conn.disconnect();
            }
        }

        if (!driveApiKeys.isEmpty()) {
            DriveFetchResult apiRes = fetchDriveMediaViaApiKeys(fileId, resourceKey, rangeHeader, method, cacheKey);
            if (apiRes != null) {
                return apiRes;
            }
        }
        return null;
    }

    private static List<String> parseApiKeys(String raw) {
        List<String> out = new ArrayList<String>();
        if (raw == null || raw.trim().isEmpty()) return out;
        Set<String> seen = new HashSet<String>();
        for (String part : raw.split("[\\s,;]+")) {
            String cleaned = part.trim().replaceAll("^['\"]|['\"]$", "");
            if (cleaned.length() < 12) continue;
            if (cleaned.toUpperCase(Locale.US).startsWith("MY_")) continue;
            if (seen.add(cleaned)) {
                out.add(cleaned);
            }
        }
        return out;
    }

    private List<String> getOrderedDriveApiKeys() {
        List<String> ordered = new ArrayList<String>();
        if (driveApiKeys.isEmpty()) return ordered;
        int total = driveApiKeys.size();
        int start = Math.abs(apiKeyCursor.getAndIncrement() % total);
        long now = System.currentTimeMillis();
        List<String> cooled = new ArrayList<String>();
        for (int offset = 0; offset < total; offset++) {
            String key = driveApiKeys.get((start + offset) % total);
            Long until = apiKeyCooldowns.get(key);
            if (until == null || until.longValue() <= now) {
                apiKeyCooldowns.remove(key);
                ordered.add(key);
            } else {
                cooled.add(key);
            }
        }
        Collections.sort(cooled, new Comparator<String>() {
            @Override
            public int compare(String a, String b) {
                long ua = apiKeyCooldowns.containsKey(a) ? apiKeyCooldowns.get(a) : 0L;
                long ub = apiKeyCooldowns.containsKey(b) ? apiKeyCooldowns.get(b) : 0L;
                return Long.compare(ua, ub);
            }
        });
        ordered.addAll(cooled);
        return ordered;
    }

    private static boolean isQuotaOrRateLimited(int status, String bodyText) {
        String lower = bodyText == null ? "" : bodyText.toLowerCase(Locale.US);
        if (status == 429 || status == 401) return true;
        if (lower.contains("api_key_invalid") || lower.contains("keyinvalid")
                || lower.contains("quotaexceeded") || lower.contains("userratelimitexceeded")
                || lower.contains("ratelimitexceeded") || lower.contains("dailylimitexceeded")) {
            return true;
        }
        return status == 403 && (lower.contains("quota") || lower.contains("limit"));
    }

    private void markApiKeyRateLimited(String key, int status, String bodyText) {
        String lower = bodyText == null ? "" : bodyText.toLowerCase(Locale.US);
        long durationMs = 60L * 1000L;
        if (status == 401 || lower.contains("api_key_invalid") || lower.contains("keyinvalid")) {
            durationMs = 24L * 60L * 60L * 1000L;
        } else if (lower.contains("quotaexceeded") || lower.contains("dailylimitexceeded")) {
            durationMs = 15L * 60L * 1000L;
        }
        apiKeyCooldowns.put(key, System.currentTimeMillis() + durationMs);
    }

    private void queryDriveFolderViaApiKeys(String folderId, String resourceKey, String folderName,
                                            String rkParam, Set<String> seen, JSONArray tracks) {
        List<String> keys = getOrderedDriveApiKeys();
        for (String apiKey : keys) {
            try {
                String pageToken = null;
                boolean keyFailedQuota = false;
                for (int page = 0; page < 50; page++) {
                    String q = "'" + folderId + "' in parents and trashed = false";
                    StringBuilder apiUrl = new StringBuilder();
                    apiUrl.append("https://www.googleapis.com/drive/v3/files?q=").append(URLEncoder.encode(q, "UTF-8"));
                    apiUrl.append("&fields=").append(URLEncoder.encode("nextPageToken,files(id,name,mimeType,size)", "UTF-8"));
                    apiUrl.append("&pageSize=1000&includeItemsFromAllDrives=true&supportsAllDrives=true");
                    apiUrl.append("&key=").append(URLEncoder.encode(apiKey, "UTF-8"));
                    if (pageToken != null && !pageToken.isEmpty()) {
                        apiUrl.append("&pageToken=").append(URLEncoder.encode(pageToken, "UTF-8"));
                    }

                    Map<String, String> hdrs = null;
                    if (resourceKey != null && !resourceKey.isEmpty()) {
                        hdrs = new HashMap<String, String>();
                        hdrs.put("X-Goog-Drive-Resource-Keys", folderId + "/" + resourceKey);
                    }

                    DriveFetchResult res = openFollowedUrl(apiUrl.toString(), null, hdrs, "GET", null);
                    if (res == null) break;
                    int code = res.conn.getResponseCode();
                    String body = new String(readStreamSafe(res.conn), StandardCharsets.UTF_8);
                    res.conn.disconnect();

                    if (code < 200 || code >= 300) {
                        if (isQuotaOrRateLimited(code, body)) {
                            markApiKeyRateLimited(apiKey, code, body);
                            keyFailedQuota = true;
                        }
                        break;
                    }

                    JSONObject json = new JSONObject(body);
                    JSONArray files = json.optJSONArray("files");
                    if (files != null) {
                        for (int i = 0; i < files.length(); i++) {
                            JSONObject f = files.optJSONObject(i);
                            if (f == null) continue;
                            String fid = f.optString("id", "");
                            String name = f.optString("name", "").trim();
                            String mime = f.optString("mimeType", "").trim();
                            if (fid.isEmpty() || name.isEmpty() || "application/vnd.google-apps.folder".equals(mime)) {
                                continue;
                            }
                            boolean isAudio = mime.toLowerCase(Locale.US).startsWith("audio/")
                                    || AUDIO_EXT_RE.matcher(name).find();
                            if (!isAudio) continue;
                            String effName = AUDIO_EXT_RE.matcher(name).find() ? name : (name + "." + mimeToExt(mime));
                            addDriveTrackJson(fid, effName, mime.isEmpty() ? null : mime, folderId, folderName, rkParam, seen, tracks);
                        }
                    }

                    String next = json.optString("nextPageToken", "");
                    if (next == null || next.isEmpty()) {
                        return;
                    }
                    pageToken = next;
                }
                if (!keyFailedQuota) {
                    return;
                }
            } catch (Throwable ignored) {
            }
        }
    }

    private DriveFetchResult fetchDriveMediaViaApiKeys(String fileId, String resourceKey,
                                                       String rangeHeader, String method, String cacheKey) {
        List<String> keys = getOrderedDriveApiKeys();
        String encodedId;
        try {
            encodedId = URLEncoder.encode(fileId, "UTF-8");
        } catch (Throwable err) {
            return null;
        }
        for (String apiKey : keys) {
            try {
                String apiUrl = "https://www.googleapis.com/drive/v3/files/" + encodedId
                        + "?alt=media&acknowledgeAbuse=true&supportsAllDrives=true&key="
                        + URLEncoder.encode(apiKey, "UTF-8");
                Map<String, String> hdrs = null;
                if (resourceKey != null && !resourceKey.isEmpty()) {
                    hdrs = new HashMap<String, String>();
                    hdrs.put("X-Goog-Drive-Resource-Keys", fileId + "/" + resourceKey);
                }
                DriveFetchResult res = openFollowedUrl(apiUrl, rangeHeader, hdrs, method, null);
                if (res == null) continue;
                int code = res.conn.getResponseCode();
                String cType = res.conn.getContentType();
                boolean isHtmlOrJson = cType != null && (cType.toLowerCase(Locale.US).contains("text/html")
                        || cType.toLowerCase(Locale.US).contains("application/json"));

                if (((code >= 200 && code < 300) || code == 206 || code == 416) && !isHtmlOrJson) {
                    String directTarget = res.conn.getURL() != null ? res.conn.getURL().toString() : apiUrl;
                    driveUpstreamCache.put(cacheKey, new UpstreamCacheEntry(
                            directTarget, res.cookieHeader, System.currentTimeMillis() + 25L * 60L * 1000L));
                    return res;
                }

                String errBody = "HEAD".equals(method) ? "" : new String(readStreamSafe(res.conn), StandardCharsets.UTF_8);
                res.conn.disconnect();
                if (isQuotaOrRateLimited(code, errBody)) {
                    markApiKeyRateLimited(apiKey, code, errBody);
                    continue;
                }
                if (code == 404) {
                    return null;
                }
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    private void pipeDriveConnectionToClient(HttpURLConnection conn, OutputStream out,
                                             String fileId, String fileName, String query,
                                             boolean isHead) throws IOException {
        int code = conn.getResponseCode();
        String rawType = conn.getContentType();
        String normType = (rawType != null && rawType.toLowerCase(Locale.US).startsWith("audio/")
                && !rawType.toLowerCase(Locale.US).contains("octet-stream"))
                ? rawType.split(";")[0].trim()
                : guessAudioMime(fileName);

        String reason = code == 206 ? "Partial Content" : (code == 416 ? "Range Not Satisfiable" : "OK");
        StringBuilder hdr = new StringBuilder();
        hdr.append("HTTP/1.1 ").append(code).append(' ').append(reason).append("\r\n");
        hdr.append("Content-Type: ").append(normType).append("\r\n");
        String contentEncoding = conn.getHeaderField("Content-Encoding");
        String cl = conn.getHeaderField("Content-Length");
        if (cl != null && (contentEncoding == null || contentEncoding.isEmpty())) {
            hdr.append("Content-Length: ").append(cl).append("\r\n");
        }
        String cr = conn.getHeaderField("Content-Range");
        if (cr != null) {
            hdr.append("Content-Range: ").append(cr).append("\r\n");
        }
        hdr.append("Accept-Ranges: bytes\r\n");
        hdr.append("Access-Control-Allow-Origin: *\r\n");
        hdr.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n");
        hdr.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n");
        hdr.append("Cache-Control: no-store, no-cache, must-revalidate\r\n");
        if (query != null && query.contains("download=1")) {
            String safeName = fileName.replaceAll("[\"\\\\/]", "_");
            hdr.append("Content-Disposition: attachment; filename=\"").append(safeName).append("\"\r\n");
        }
        hdr.append("Connection: close\r\n\r\n");
        out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));

        if (!isHead) {
            InputStream upstreamIn = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (upstreamIn != null) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = upstreamIn.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
            }
        }
        out.flush();
    }

    private DriveFetchResult openFollowedUrl(String initialUrl, String rangeHeader,
                                             Map<String, String> extraHeaders, String method,
                                             String seedCookie) throws IOException {
        Map<String, String> cookies = new HashMap<String, String>();
        if (seedCookie != null && !seedCookie.isEmpty()) {
            for (String part : seedCookie.split(";")) {
                int eq = part.indexOf('=');
                if (eq > 0) {
                    cookies.put(part.substring(0, eq).trim(), part.substring(eq + 1).trim());
                }
            }
        }

        String currentUrl = initialUrl;
        for (int depth = 0; depth < 7; depth++) {
            HttpURLConnection conn = null;
            int code = -1;
            IOException lastConnErr = null;
            for (int attempt = 0; attempt < 2; attempt++) {
                try {
                    conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestMethod(method != null ? method : "GET");
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", CHROME_UA);
                    if (rangeHeader != null && !rangeHeader.isEmpty()) {
                        conn.setRequestProperty("Range", rangeHeader);
                    }
                    if (extraHeaders != null) {
                        for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                            conn.setRequestProperty(e.getKey(), e.getValue());
                        }
                    }
                    if (!cookies.isEmpty()) {
                        StringBuilder cb = new StringBuilder();
                        for (Map.Entry<String, String> c : cookies.entrySet()) {
                            if (cb.length() > 0) cb.append("; ");
                            cb.append(c.getKey()).append('=').append(c.getValue());
                        }
                        conn.setRequestProperty("Cookie", cb.toString());
                    }

                    code = conn.getResponseCode();
                    lastConnErr = null;
                    break;
                } catch (IOException ioErr) {
                    lastConnErr = ioErr;
                    if (conn != null) {
                        try {
                            conn.disconnect();
                        } catch (Throwable ignored) {
                        }
                        conn = null;
                    }
                    if (attempt == 0) {
                        try {
                            Thread.sleep(400L);
                        } catch (InterruptedException ignored) {
                        }
                    }
                }
            }
            if (lastConnErr != null || conn == null) {
                if (lastConnErr != null) throw lastConnErr;
                return null;
            }

            Map<String, List<String>> respHdrs = conn.getHeaderFields();
            if (respHdrs != null) {
                for (Map.Entry<String, List<String>> e : respHdrs.entrySet()) {
                    if (e.getKey() != null && "set-cookie".equalsIgnoreCase(e.getKey()) && e.getValue() != null) {
                        for (String rawCookie : e.getValue()) {
                            String nv = rawCookie.split(";")[0].trim();
                            int eq = nv.indexOf('=');
                            if (eq > 0) {
                                cookies.put(nv.substring(0, eq).trim(), nv.substring(eq + 1).trim());
                            }
                        }
                    }
                }
            }

            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) return null;
                currentUrl = new URL(new URL(currentUrl), loc).toString();
                continue;
            }

            StringBuilder cbOut = new StringBuilder();
            for (Map.Entry<String, String> c : cookies.entrySet()) {
                if (cbOut.length() > 0) cbOut.append("; ");
                cbOut.append(c.getKey()).append('=').append(c.getValue());
            }
            return new DriveFetchResult(conn, cbOut.toString());
        }
        return null;
    }

    private void proxyToRemoteApi(OutputStream out, String method, String fullPath,
                                  Map<String, String> headers, byte[] body) throws IOException {
        List<String> candidates = buildRelayCandidates();
        if (candidates.isEmpty()) {
            sendJson(out, 503, "{\"error\":\"Skytunes cloud relay URL is not configured.\"}", false);
            return;
        }

        for (String base : candidates) {
            if (base == null || base.isEmpty()) continue;
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(base + fullPath).openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(0);
                if (headers.containsKey("authorization")) {
                    conn.setRequestProperty("Authorization", headers.get("authorization"));
                }
                if (headers.containsKey("content-type")) {
                    conn.setRequestProperty("Content-Type", headers.get("content-type"));
                }
                if (headers.containsKey("range")) {
                    conn.setRequestProperty("Range", headers.get("range"));
                }
                if (body != null && body.length > 0) {
                    conn.setDoOutput(true);
                    OutputStream reqOut = conn.getOutputStream();
                    reqOut.write(body);
                    reqOut.flush();
                }

                int code = conn.getResponseCode();
                if (code >= 500 && candidates.size() > 1 && !base.equals(candidates.get(candidates.size() - 1))) {
                    conn.disconnect();
                    continue;
                }
                InputStream respIn = (code >= 400) ? conn.getErrorStream() : conn.getInputStream();
                String cType = conn.getContentType();
                String cr = conn.getHeaderField("Content-Range");
                String cl = conn.getHeaderField("Content-Length");
                String acceptRanges = conn.getHeaderField("Accept-Ranges");
                String reason = code == 206 ? "Partial Content" : (code == 416 ? "Range Not Satisfiable" : "OK");

                StringBuilder hdr = new StringBuilder();
                hdr.append("HTTP/1.1 ").append(code).append(' ').append(reason).append("\r\n");
                hdr.append("Content-Type: ").append(cType != null ? cType : "application/json").append("\r\n");
                if (cl != null && !cl.isEmpty()) hdr.append("Content-Length: ").append(cl).append("\r\n");
                if (cr != null && !cr.isEmpty()) hdr.append("Content-Range: ").append(cr).append("\r\n");
                hdr.append("Accept-Ranges: ").append(acceptRanges != null ? acceptRanges : "bytes").append("\r\n");
                hdr.append("Access-Control-Allow-Origin: *\r\n");
                hdr.append("Cache-Control: no-store\r\n");
                hdr.append("Connection: close\r\n\r\n");
                out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));

                if (!"HEAD".equals(method) && respIn != null) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = respIn.read(buf)) != -1) {
                        out.write(buf, 0, n);
                    }
                }
                out.flush();
                conn.disconnect();
                return;
            } catch (Throwable err) {
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Throwable ignored) {
                    }
                }
            }
        }
        sendJson(out, 502, "{\"error\":\"Could not reach Skytunes cloud relay server.\"}", false);
    }

    private static String extractConfirmUrl(String html, String fileId) {
        if (html == null || html.isEmpty()) return null;
        Matcher formM = Pattern.compile(
                "<form[^>]+action=[\"']([^\"']*download[^\"']*)[\"'][^>]*>([\\s\\S]*?)</form>",
                Pattern.CASE_INSENSITIVE).matcher(html);
        if (formM.find()) {
            String action = decodeHtml(formM.group(1));
            String formBody = formM.group(2);
            Matcher inputM = Pattern.compile("<input[^>]+>", Pattern.CASE_INSENSITIVE).matcher(formBody);
            StringBuilder qs = new StringBuilder();
            Set<String> keys = new HashSet<String>();
            while (inputM.find()) {
                String tag = inputM.group();
                Matcher nm = Pattern.compile("name=[\"']([^\"']+)[\"']", Pattern.CASE_INSENSITIVE).matcher(tag);
                Matcher vm = Pattern.compile("value=[\"']([^\"']*)[\"']", Pattern.CASE_INSENSITIVE).matcher(tag);
                if (nm.find() && vm.find()) {
                    String k = decodeHtml(nm.group(1));
                    String v = decodeHtml(vm.group(1));
                    keys.add(k);
                    try {
                        if (qs.length() > 0) qs.append('&');
                        qs.append(URLEncoder.encode(k, "UTF-8")).append('=').append(URLEncoder.encode(v, "UTF-8"));
                    } catch (Throwable ignored) {
                    }
                }
            }
            if (!keys.contains("id")) qs.append(qs.length() > 0 ? "&" : "").append("id=").append(fileId);
            if (!keys.contains("export")) qs.append("&export=download");
            if (!keys.contains("confirm")) qs.append("&confirm=t");
            try {
                URL base = new URL(new URL("https://drive.usercontent.google.com/download"), action);
                String baseStr = base.toString();
                int qPos = baseStr.indexOf('?');
                String prefix = qPos >= 0 ? baseStr.substring(0, qPos) : baseStr;
                return prefix + "?" + qs.toString();
            } catch (Throwable ignored) {
            }
        }

        Matcher confirmM = Pattern.compile("name=[\"']confirm[\"'][^>]*value=[\"']([^\"']+)[\"']").matcher(html);
        Matcher uuidM = Pattern.compile("name=[\"']uuid[\"'][^>]*value=[\"']([^\"']+)[\"']").matcher(html);
        if (confirmM.find()) {
            String url = "https://drive.usercontent.google.com/download?id=" + fileId
                    + "&export=download&confirm=" + decodeHtml(confirmM.group(1));
            if (uuidM.find()) {
                url += "&uuid=" + decodeHtml(uuidM.group(1));
            }
            return url;
        }
        return null;
    }

    private static String[] extractDriveFolderInfo(String input) {
        if (input == null || input.isEmpty()) return null;
        if (BARE_FOLDER_ID_RE.matcher(input).matches()) return new String[]{input, null};
        try {
            URL u = new URL(input);
            String host = u.getHost().toLowerCase(Locale.US);
            if (!"drive.google.com".equals(host) && !"docs.google.com".equals(host)) return null;
            String q = u.getQuery();
            String rk = q != null ? extractQueryParam(q, "resourcekey") : null;
            Matcher m = URL_FOLDER_RE.matcher(u.getPath());
            if (m.find()) return new String[]{m.group(1), rk};
            if (q != null) {
                String id = extractQueryParam(q, "id");
                if (id != null && DRIVE_ID_RE.matcher(id).matches()) return new String[]{id, rk};
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private static String decodePathSegment(String seg) {
        if (seg == null) return "";
        try {
            return URLDecoder.decode(seg, "UTF-8");
        } catch (Throwable ignored) {
            return seg;
        }
    }

    private static String extractQueryParam(String query, String key) {
        if (query == null) return null;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0 && pair.substring(0, eq).equals(key)) {
                try {
                    return URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                } catch (Throwable ignored) {
                    return pair.substring(eq + 1);
                }
            }
        }
        return null;
    }

    private static String[] cleanTrackMetadata(String fileName) {
        String base = AUDIO_EXT_RE.matcher(fileName).replaceAll("").replace('_', ' ').trim();
        base = TITLE_NOISE_BRACKETS_RE.matcher(base).replaceAll("");
        base = DRIVE_BOILERPLATE_RE.matcher(base).replaceAll(" ");
        base = LEADING_TRACK_NUM_RE.matcher(base).replaceFirst("");
        base = base.replaceAll("\\s*-\\s*\\d{2,3}\\s*kbps\\b", "")
                .replaceAll("^[\\s\\-_|]+|[\\s\\-_|]+$", "")
                .replaceAll("\\s+", " ")
                .trim();
        int dash = base.indexOf(" - ");
        if (dash > 0 && dash < base.length() - 3) {
            String artistPart = base.substring(0, dash).trim();
            String titlePart = base.substring(dash + 3).trim();
            return new String[]{
                    titlePart.isEmpty() ? (base.isEmpty() ? "Untitled Track" : base) : titlePart,
                    artistPart.isEmpty() ? "Unknown Artist" : artistPart
            };
        }
        return new String[]{base.isEmpty() ? "Untitled Track" : base, "Unknown Artist"};
    }

    private static String mimeToExt(String mime) {
        if (mime == null) return "mp3";
        String lower = mime.toLowerCase(Locale.US);
        if (lower.contains("mp4") || lower.contains("m4a") || lower.contains("aac")) return "m4a";
        if (lower.contains("flac")) return "flac";
        if (lower.contains("wav")) return "wav";
        if (lower.contains("ogg")) return "ogg";
        if (lower.contains("opus")) return "opus";
        if (lower.contains("webm")) return "webm";
        return "mp3";
    }

    private static String guessAudioMime(String fileName) {
        String lower = fileName.toLowerCase(Locale.US);
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".m4a") || lower.endsWith(".aac")) return "audio/mp4";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".flac")) return "audio/flac";
        if (lower.endsWith(".ogg")) return "audio/ogg";
        if (lower.endsWith(".opus")) return "audio/opus";
        if (lower.endsWith(".webm")) return "audio/webm";
        return "audio/mpeg";
    }

    private static String guessStaticMime(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".webmanifest")) return "application/manifest+json";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    private static Map<String, String> createStreamCorsHeaders() {
        Map<String, String> map = new HashMap<String, String>();
        map.put("Access-Control-Allow-Origin", "*");
        map.put("Access-Control-Allow-Methods", "GET, HEAD, POST, DELETE, OPTIONS");
        map.put("Access-Control-Allow-Headers", "Range, Content-Type, Authorization, X-Auth-Token");
        map.put("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, Content-Type");
        return map;
    }

    private static String decodeHtml(String text) {
        return text.replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&#x27;", "'");
    }

    private static void sendJson(OutputStream out, int status, String json, boolean isHead) throws IOException {
        Map<String, String> extra = createStreamCorsHeaders();
        extra.put("Cache-Control", "no-store");
        writeResponse(out, status, "OK", "application/json; charset=utf-8",
                json.getBytes(StandardCharsets.UTF_8), extra, isHead);
    }

    private static void sendText(OutputStream out, int status, String text) throws IOException {
        writeResponse(out, status, "Error", "text/plain; charset=utf-8",
                text.getBytes(StandardCharsets.UTF_8), null, false);
    }

    private static void writeResponse(OutputStream out, int status, String reason,
                                      String contentType, byte[] body,
                                      Map<String, String> extraHeaders, boolean isHead) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
        sb.append("Content-Type: ").append(contentType).append("\r\n");
        sb.append("Content-Length: ").append(body.length).append("\r\n");
        if (extraHeaders != null) {
            for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                sb.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
            }
        }
        sb.append("Connection: close\r\n\r\n");
        out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
        if (!isHead && body.length > 0) {
            out.write(body);
        }
        out.flush();
    }

    private static byte[] readStreamSafe(HttpURLConnection conn) throws IOException {
        InputStream is = conn.getResponseCode() >= 400 ? conn.getErrorStream() : conn.getInputStream();
        if (is == null) return new byte[0];
        return readAll(is);
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') baos.write(b);
        }
        if (b == -1 && baos.size() == 0) return null;
        return new String(baos.toByteArray(), StandardCharsets.US_ASCII);
    }

    private static byte[] readExact(InputStream in, int len) throws IOException {
        byte[] buf = new byte[len];
        int off = 0;
        while (off < len) {
            int n = in.read(buf, off, len - off);
            if (n < 0) break;
            off += n;
        }
        if (off == len) return buf;
        byte[] trim = new byte[off];
        System.arraycopy(buf, 0, trim, 0, off);
        return trim;
    }

    private static byte[] readAll(InputStream is) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) != -1) {
            baos.write(buf, 0, n);
        }
        return baos.toByteArray();
    }

    private static void writeAscii(byte[] dst, int offset, String s) {
        byte[] b = s.getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(b, 0, dst, offset, b.length);
    }

    private static void writeIntLE(byte[] dst, int offset, int v) {
        dst[offset] = (byte) (v & 0xFF);
        dst[offset + 1] = (byte) ((v >> 8) & 0xFF);
        dst[offset + 2] = (byte) ((v >> 16) & 0xFF);
        dst[offset + 3] = (byte) ((v >> 24) & 0xFF);
    }

    private static void writeShortLE(byte[] dst, int offset, short v) {
        dst[offset] = (byte) (v & 0xFF);
        dst[offset + 1] = (byte) ((v >> 8) & 0xFF);
    }

    // --- 500 MB LRU Disk Stream Cache & Native Batch Download Save ---

    private File getDiskStreamCacheDir() {
        if (appContext == null) return null;
        File dir = new File(appContext.getCacheDir(), "skytunes-stream-cache");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private void loadDiskCacheConfigFromFile() {
        File dir = getDiskStreamCacheDir();
        if (dir == null) return;
        File cfg = new File(dir, "config.json");
        if (!cfg.exists() || !cfg.isFile()) return;
        FileInputStream fis = null;
        try {
            fis = new FileInputStream(cfg);
            String raw = new String(readAll(fis), StandardCharsets.UTF_8);
            JSONObject json = new JSONObject(raw);
            streamCacheEnabled = json.optBoolean("enabled", true);
            int limitMb = Math.max(50, Math.min(500, json.optInt("limitMb", 500)));
            streamCacheLimitBytes = ((long) limitMb) * 1024L * 1024L;
        } catch (Throwable ignored) {
        } finally {
            if (fis != null) {
                try {
                    fis.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    private File getCachedDriveFile(String fileId) {
        File dir = getDiskStreamCacheDir();
        if (dir == null || fileId == null) return null;
        String safeId = fileId.replaceAll("[^a-zA-Z0-9_-]", "_");
        return new File(dir, "drive-" + safeId + ".audio");
    }

    private String getDiskStreamCacheStatsJson() {
        File dir = getDiskStreamCacheDir();
        if (dir == null) return "{\"totalBytes\":0,\"trackCount\":0,\"cachedTrackIds\":[]}";
        try {
            File[] files = dir.listFiles();
            long totalBytes = 0L;
            JSONArray ids = new JSONArray();
            if (files != null) {
                for (File f : files) {
                    if (f != null && f.isFile() && f.getName().endsWith(".audio") && f.length() > 0L) {
                        totalBytes += f.length();
                        String n = f.getName();
                        ids.put(n.substring(0, n.length() - ".audio".length()));
                    }
                }
            }
            JSONObject obj = new JSONObject();
            obj.put("totalBytes", totalBytes);
            obj.put("trackCount", ids.length());
            obj.put("cachedTrackIds", ids);
            return obj.toString();
        } catch (Throwable ignored) {
            return "{\"totalBytes\":0,\"trackCount\":0,\"cachedTrackIds\":[]}";
        }
    }

    private void clearDiskStreamCache() {
        synchronized (diskCacheLock) {
            File dir = getDiskStreamCacheDir();
            if (dir == null) return;
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f != null && f.isFile() && (f.getName().endsWith(".audio") || f.getName().endsWith(".tmp"))) {
                        f.delete();
                    }
                }
            }
        }
    }

    private void trimDiskStreamCache(long budgetBytes) {
        long cap = Math.max(0L, Math.min(MAX_DISK_CACHE_BYTES, budgetBytes));
        synchronized (diskCacheLock) {
            File dir = getDiskStreamCacheDir();
            if (dir == null) return;
            File[] raw = dir.listFiles();
            if (raw == null) return;
            String protectActive = activePlaybackFileId != null
                    ? ("drive-" + activePlaybackFileId.replaceAll("[^a-zA-Z0-9_-]", "_") + ".audio")
                    : null;
            String protectPrefetch = activePrefetchFileId != null
                    ? ("drive-" + activePrefetchFileId.replaceAll("[^a-zA-Z0-9_-]", "_") + ".audio")
                    : null;
            List<File> audioFiles = new ArrayList<File>();
            long total = 0L;
            for (File f : raw) {
                if (f != null && f.isFile() && f.getName().endsWith(".audio") && f.length() > 0L) {
                    audioFiles.add(f);
                    total += f.length();
                }
            }
            if (total <= cap) return;
            Collections.sort(audioFiles, new Comparator<File>() {
                @Override
                public int compare(File a, File b) {
                    return Long.compare(a.lastModified(), b.lastModified());
                }
            });
            for (File oldest : audioFiles) {
                if (total <= cap) break;
                String name = oldest.getName();
                if (name.equals(protectActive) || name.equals(protectPrefetch)) continue;
                long len = oldest.length();
                if (oldest.delete()) {
                    total -= len;
                }
            }
        }
    }

    private void serveNativeCacheConfig(OutputStream out, byte[] body) throws IOException {
        try {
            JSONObject json = body != null && body.length > 0
                    ? new JSONObject(new String(body, StandardCharsets.UTF_8))
                    : new JSONObject();
            boolean enabled = json.optBoolean("enabled", true);
            int limitMb = Math.max(50, Math.min(500, json.optInt("limitMb", 500)));
            streamCacheEnabled = enabled;
            streamCacheLimitBytes = ((long) limitMb) * 1024L * 1024L;
            File dir = getDiskStreamCacheDir();
            if (dir != null) {
                FileOutputStream fos = null;
                try {
                    fos = new FileOutputStream(new File(dir, "config.json"), false);
                    fos.write(("{\"enabled\":" + enabled + ",\"limitMb\":" + limitMb + "}").getBytes(StandardCharsets.UTF_8));
                    fos.flush();
                } finally {
                    if (fos != null) fos.close();
                }
            }
            trimDiskStreamCache(streamCacheLimitBytes);
            sendJson(out, 200, getDiskStreamCacheStatsJson(), false);
        } catch (Throwable err) {
            sendJson(out, 400, "{\"error\":\"Invalid cache config\"}", false);
        }
    }

    private boolean serveDiskCachedDriveAudio(OutputStream out, String fileId, String fileName,
                                              String query, String rangeHeader, boolean isHead) throws IOException {
        File cached = getCachedDriveFile(fileId);
        if (cached == null || !cached.exists() || !cached.isFile() || cached.length() <= 0L) {
            return false;
        }
        cached.setLastModified(System.currentTimeMillis());

        long totalLen = cached.length();
        String mime = guessAudioMime(fileName);
        long start = 0L;
        long end = totalLen - 1L;
        boolean partial = false;

        if (rangeHeader != null && rangeHeader.toLowerCase(Locale.US).startsWith("bytes=")) {
            partial = true;
            String spec = rangeHeader.substring(6).trim();
            int comma = spec.indexOf(',');
            if (comma > 0) spec = spec.substring(0, comma).trim();
            int dash = spec.indexOf('-');
            if (dash >= 0) {
                String startPart = spec.substring(0, dash).trim();
                String endPart = spec.substring(dash + 1).trim();
                try {
                    if (startPart.isEmpty() && !endPart.isEmpty()) {
                        long suffix = Long.parseLong(endPart);
                        start = Math.max(0L, totalLen - suffix);
                    } else {
                        if (!startPart.isEmpty()) start = Long.parseLong(startPart);
                        if (!endPart.isEmpty()) end = Math.min(totalLen - 1L, Long.parseLong(endPart));
                    }
                } catch (NumberFormatException ignored) {
                    start = 0L;
                    end = totalLen - 1L;
                }
            }
            if (start < 0L || start >= totalLen || end < start) {
                StringBuilder hdr416 = new StringBuilder();
                hdr416.append("HTTP/1.1 416 Range Not Satisfiable\r\n");
                hdr416.append("Content-Range: bytes */").append(totalLen).append("\r\n");
                hdr416.append("Access-Control-Allow-Origin: *\r\n");
                hdr416.append("Connection: close\r\n\r\n");
                out.write(hdr416.toString().getBytes(StandardCharsets.US_ASCII));
                out.flush();
                return true;
            }
        }

        long chunkLen = (end - start) + 1L;
        StringBuilder hdr = new StringBuilder();
        hdr.append("HTTP/1.1 ").append(partial ? "206 Partial Content" : "200 OK").append("\r\n");
        hdr.append("Content-Type: ").append(mime).append("\r\n");
        hdr.append("Content-Length: ").append(chunkLen).append("\r\n");
        if (partial) {
            hdr.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(totalLen).append("\r\n");
        }
        hdr.append("Accept-Ranges: bytes\r\n");
        hdr.append("X-Skytunes-Cache: HIT\r\n");
        hdr.append("Access-Control-Allow-Origin: *\r\n");
        hdr.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n");
        hdr.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n");
        hdr.append("Cache-Control: no-store\r\n");
        if (query != null && query.contains("download=1")) {
            String safeName = fileName.replaceAll("[\"\\\\/]", "_");
            hdr.append("Content-Disposition: attachment; filename=\"").append(safeName).append("\"\r\n");
        }
        hdr.append("Connection: close\r\n\r\n");
        out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));

        if (!isHead) {
            RandomAccessFile raf = null;
            try {
                raf = new RandomAccessFile(cached, "r");
                raf.seek(start);
                byte[] buf = new byte[65536];
                long remaining = chunkLen;
                while (remaining > 0L) {
                    int toRead = (int) Math.min(buf.length, remaining);
                    int n = raf.read(buf, 0, toRead);
                    if (n < 0) break;
                    out.write(buf, 0, n);
                    remaining -= n;
                }
            } finally {
                if (raf != null) {
                    try {
                        raf.close();
                    } catch (IOException ignored) {
                    }
                }
            }
        }
        out.flush();
        return true;
    }

    /**
     * Unified Progressive Read-Ahead Disk Streaming Session:
     * - Opens ONE upstream Google Drive connection per track (eliminating duplicate concurrent downloads)
     * - Buffers sequentially ahead to a local `.part` file with 64 KB buffers as fast as the network allows
     * - Serves MediaPlayer Range requests directly from local disk at full speed, waiting cleanly at the write head
     * - Automatically recovers mid-stream stalls & Wi-Fi <-> Cellular switches via HTTP Range resume
     * - Atomically promotes `.part` -> `.audio` upon completion for instant zero-network replays
     */
    private final class ProgressiveDriveSession {
        final String fileId;
        final String resourceKey;
        final String bearerToken;
        final File partFile;
        final File finalFile;
        final Object lock = new Object();
        volatile boolean isPrefetch;
        volatile long totalLength = -1L;
        volatile long downloadedBytes = 0L;
        volatile boolean headersReady = false;
        volatile boolean completed = false;
        volatile boolean failed = false;
        volatile boolean cancelled = false;
        volatile String contentType = null;
        volatile long startedAtMs = System.currentTimeMillis();

        ProgressiveDriveSession(String fileId, String resourceKey, String bearerToken, File partFile, File finalFile, boolean isPrefetch) {
            this.fileId = fileId;
            this.resourceKey = resourceKey;
            this.bearerToken = bearerToken;
            this.partFile = partFile;
            this.finalFile = finalFile;
            this.isPrefetch = isPrefetch;
        }

        void cancel() {
            cancelled = true;
            synchronized (lock) {
                lock.notifyAll();
            }
        }

        boolean waitForHeaders(long timeoutMs) {
            long deadline = System.currentTimeMillis() + timeoutMs;
            synchronized (lock) {
                while (!headersReady && !failed && !cancelled) {
                    long rem = deadline - System.currentTimeMillis();
                    if (rem <= 0L) break;
                    try {
                        lock.wait(Math.min(250L, rem));
                    } catch (InterruptedException ignored) {
                        break;
                    }
                }
                return headersReady && totalLength > 0L && !failed && !cancelled;
            }
        }

        boolean waitForBytes(long targetOffset, long timeoutMs) {
            long deadline = System.currentTimeMillis() + timeoutMs;
            synchronized (lock) {
                while (downloadedBytes < targetOffset && !completed && !failed && !cancelled) {
                    long rem = deadline - System.currentTimeMillis();
                    if (rem <= 0L) break;
                    try {
                        lock.wait(Math.min(250L, rem));
                    } catch (InterruptedException ignored) {
                        break;
                    }
                }
                return downloadedBytes >= targetOffset || completed;
            }
        }

        File getReadableFile() {
            if (completed && finalFile.exists() && finalFile.length() > 0L) {
                return finalFile;
            }
            return partFile;
        }
    }

    private ProgressiveDriveSession getOrStartProgressiveSession(
            final String fileId,
            final String resourceKey,
            final String bearerToken,
            final boolean isPrefetch
    ) {
        if (!streamCacheEnabled || appContext == null || fileId == null) return null;
        final File finalFile = getCachedDriveFile(fileId);
        if (finalFile == null) return null;
        if (finalFile.exists() && finalFile.length() > 0L) return null;

        ProgressiveDriveSession existing = activeProgressiveSessions.get(fileId);
        if (existing != null && !existing.failed && !existing.cancelled) {
            if (!isPrefetch && existing.isPrefetch) {
                existing.isPrefetch = false; // Promote prefetch to active foreground playback priority!
            }
            return existing;
        }

        File partFile = new File(finalFile.getParentFile(), finalFile.getName() + ".part");
        final ProgressiveDriveSession session = new ProgressiveDriveSession(
                fileId, resourceKey, bearerToken, partFile, finalFile, isPrefetch);
        ProgressiveDriveSession raced = activeProgressiveSessions.putIfAbsent(fileId, session);
        if (raced != null && !raced.failed && !raced.cancelled) {
            if (!isPrefetch && raced.isPrefetch) {
                raced.isPrefetch = false;
            }
            return raced;
        }
        activeProgressiveSessions.put(fileId, session);

        pool.execute(new Runnable() {
            @Override
            public void run() {
                runProgressiveDownloadLoop(session);
            }
        });
        return session;
    }

    private void runProgressiveDownloadLoop(ProgressiveDriveSession session) {
        RandomAccessFile raf = null;
        try {
            if (session.isPrefetch) {
                try {
                    android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND);
                } catch (Throwable ignored) {
                }
            }
            if (session.partFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                session.partFile.delete();
            }
            raf = new RandomAccessFile(session.partFile, "rw");
            byte[] buf = new byte[65536];
            int retries = 0;
            final int maxRetries = 6;

            while (!session.cancelled && retries <= maxRetries) {
                HttpURLConnection conn = null;
                try {
                    String rangeReq = session.downloadedBytes > 0L
                            ? ("bytes=" + session.downloadedBytes + "-")
                            : null;
                    DriveFetchResult fetched = null;
                    if (session.bearerToken != null && !session.bearerToken.isEmpty()) {
                        Map<String, String> authHeaders = new HashMap<String, String>();
                        authHeaders.put("Authorization", "Bearer " + session.bearerToken);
                        String apiUrl = "https://www.googleapis.com/drive/v3/files/"
                                + URLEncoder.encode(session.fileId, "UTF-8") + "?alt=media";
                        fetched = openFollowedUrl(apiUrl, rangeReq, authHeaders, "GET", null);
                    }
                    if (fetched == null) {
                        fetched = resolvePublicDriveUpstream(session.fileId, session.resourceKey, rangeReq, "GET");
                    }
                    if (fetched == null) {
                        retries++;
                        if (retries <= maxRetries) {
                            statUpstreamRecoveries.incrementAndGet();
                            driveUpstreamCache.remove(session.fileId + ":" + (session.resourceKey != null ? session.resourceKey : ""));
                            try { Thread.sleep(Math.min(2500L, 450L * retries)); } catch (InterruptedException ignored) {}
                        }
                        continue;
                    }

                    conn = fetched.conn;
                    int code = conn.getResponseCode();
                    String ct = conn.getContentType();
                    if ((code < 200 || code >= 300) && code != 206) {
                        retries++;
                        driveUpstreamCache.remove(session.fileId + ":" + (session.resourceKey != null ? session.resourceKey : ""));
                        continue;
                    }
                    if (ct != null && (ct.toLowerCase(Locale.US).contains("text/html") || ct.toLowerCase(Locale.US).contains("application/json"))) {
                        retries++;
                        driveUpstreamCache.remove(session.fileId + ":" + (session.resourceKey != null ? session.resourceKey : ""));
                        continue;
                    }

                    long parsedTotal = parseTotalLengthFromHeaders(conn, session.downloadedBytes, code);
                    if (parsedTotal <= 0L || parsedTotal > streamCacheLimitBytes) {
                        session.failed = true;
                        synchronized (session.lock) {
                            session.lock.notifyAll();
                        }
                        return;
                    }

                    // If server returned 200 instead of 206 on a resume attempt, reset cursor to 0
                    if (code == 200 && session.downloadedBytes > 0L) {
                        raf.seek(0L);
                        session.downloadedBytes = 0L;
                    }

                    synchronized (session.lock) {
                        if (session.totalLength <= 0L) {
                            session.totalLength = parsedTotal;
                        }
                        session.contentType = ct;
                        session.headersReady = true;
                        session.lock.notifyAll();
                    }

                    InputStream is = new BufferedInputStream(conn.getInputStream(), 65536);
                    int n;
                    while (!session.cancelled && (n = is.read(buf)) != -1) {
                        if (n > 0) {
                            raf.write(buf, 0, n);
                            synchronized (session.lock) {
                                session.downloadedBytes += n;
                                session.lock.notifyAll();
                            }
                            if (session.downloadedBytes > streamCacheLimitBytes) {
                                session.failed = true;
                                synchronized (session.lock) {
                                    session.lock.notifyAll();
                                }
                                return;
                            }
                        }
                        // Current song ALWAYS wins: if this is a low-priority prefetch and active track is still buffering, yield briefly
                        if (session.isPrefetch && activePlaybackFileId != null && !session.fileId.equals(activePlaybackFileId)) {
                            ProgressiveDriveSession active = activeProgressiveSessions.get(activePlaybackFileId);
                            if (active != null && !active.completed && !active.failed) {
                                try {
                                    Thread.sleep(35L);
                                } catch (InterruptedException ignored) {
                                    break;
                                }
                            }
                        }
                    }

                    if (session.cancelled) {
                        return;
                    }

                    // Did we reach the full length?
                    if (session.totalLength > 0L && session.downloadedBytes >= session.totalLength) {
                        raf.getFD().sync();
                        raf.close();
                        raf = null;
                        synchronized (diskCacheLock) {
                            if (session.finalFile.exists()) {
                                //noinspection ResultOfMethodCallIgnored
                                session.finalFile.delete();
                            }
                            if (session.partFile.renameTo(session.finalFile)) {
                                //noinspection ResultOfMethodCallIgnored
                                session.finalFile.setLastModified(System.currentTimeMillis());
                            }
                        }
                        synchronized (session.lock) {
                            session.completed = true;
                            session.lock.notifyAll();
                        }
                        if (session.isPrefetch) {
                            statPrefetchCompleted.incrementAndGet();
                        }
                        trimDiskStreamCache(streamCacheLimitBytes);
                        return;
                    }

                    // Truncated upstream read (common on mobile Drive throttling or Wi-Fi <-> 5G handover) -> Range resume!
                    retries++;
                    statUpstreamRecoveries.incrementAndGet();
                    try { Thread.sleep(Math.min(2000L, 350L * retries)); } catch (InterruptedException ignored) {}
                } catch (Throwable err) {
                    retries++;
                    statUpstreamRecoveries.incrementAndGet();
                    driveUpstreamCache.remove(session.fileId + ":" + (session.resourceKey != null ? session.resourceKey : ""));
                    if (retries <= maxRetries && !session.cancelled) {
                        try { Thread.sleep(Math.min(2500L, 450L * retries)); } catch (InterruptedException ignored) {}
                    }
                } finally {
                    if (conn != null) {
                        try {
                            conn.disconnect();
                        } catch (Throwable ignored) {
                        }
                    }
                }
            }

            if (!session.completed) {
                session.failed = true;
                synchronized (session.lock) {
                    session.lock.notifyAll();
                }
            }
        } catch (Throwable ignored) {
            session.failed = true;
            synchronized (session.lock) {
                session.lock.notifyAll();
            }
        } finally {
            if (raf != null) {
                try {
                    raf.close();
                } catch (IOException ignored) {
                }
            }
            if (!session.completed && session.partFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                session.partFile.delete();
            }
            activeProgressiveSessions.remove(session.fileId, session);
            try {
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_DEFAULT);
            } catch (Throwable ignored) {
            }
        }
    }

    private static long parseTotalLengthFromHeaders(HttpURLConnection conn, long resumeOffset, int statusCode) {
        try {
            String cr = conn.getHeaderField("Content-Range");
            if (cr != null) {
                int slash = cr.lastIndexOf('/');
                if (slash >= 0 && slash + 1 < cr.length()) {
                    String totalStr = cr.substring(slash + 1).trim();
                    if (!"*".equals(totalStr)) {
                        long v = Long.parseLong(totalStr);
                        if (v > 0L) return v;
                    }
                }
            }
            String cl = conn.getHeaderField("Content-Length");
            if (cl != null && !cl.trim().isEmpty()) {
                long len = Long.parseLong(cl.trim());
                if (len > 0L) {
                    return statusCode == 206 ? (resumeOffset + len) : len;
                }
            }
        } catch (Throwable ignored) {
        }
        return -1L;
    }

    private boolean serveFromProgressiveSession(
            ProgressiveDriveSession session,
            OutputStream out,
            String fileName,
            String rangeHeader,
            boolean isHead
    ) throws IOException {
        if (!session.waitForHeaders(10000L)) {
            return false;
        }
        long totalLen = session.totalLength;
        if (totalLen <= 0L) return false;

        long start = 0L;
        long end = totalLen - 1L;
        boolean partial = false;
        if (rangeHeader != null && rangeHeader.toLowerCase(Locale.US).startsWith("bytes=")) {
            partial = true;
            String spec = rangeHeader.substring(6).trim();
            int comma = spec.indexOf(',');
            if (comma > 0) spec = spec.substring(0, comma).trim();
            int dash = spec.indexOf('-');
            if (dash >= 0) {
                String startPart = spec.substring(0, dash).trim();
                String endPart = spec.substring(dash + 1).trim();
                try {
                    if (startPart.isEmpty() && !endPart.isEmpty()) {
                        long suffix = Long.parseLong(endPart);
                        start = Math.max(0L, totalLen - suffix);
                    } else {
                        if (!startPart.isEmpty()) start = Long.parseLong(startPart);
                        if (!endPart.isEmpty()) end = Math.min(totalLen - 1L, Long.parseLong(endPart));
                    }
                } catch (NumberFormatException ignored) {
                    start = 0L;
                    end = totalLen - 1L;
                }
            }
            if (start < 0L || start >= totalLen || end < start) {
                StringBuilder hdr416 = new StringBuilder();
                hdr416.append("HTTP/1.1 416 Range Not Satisfiable\r\n");
                hdr416.append("Content-Range: bytes */").append(totalLen).append("\r\n");
                hdr416.append("Access-Control-Allow-Origin: *\r\n");
                hdr416.append("Connection: close\r\n\r\n");
                out.write(hdr416.toString().getBytes(StandardCharsets.US_ASCII));
                out.flush();
                return true;
            }
        }

        // If MediaPlayer seeks far ahead of the progressive download cursor (> 1.5 MB ahead),
        // let the direct upstream Range pipe handle this seek immediately without blocking!
        if (!isHead && !session.completed && start > session.downloadedBytes + (1536L * 1024L)) {
            return false;
        }

        String mime = guessAudioMime(fileName);
        if (session.contentType != null && session.contentType.toLowerCase(Locale.US).startsWith("audio/")
                && !session.contentType.toLowerCase(Locale.US).contains("octet-stream")) {
            mime = session.contentType.split(";")[0].trim();
        }
        long chunkLen = (end - start) + 1L;
        StringBuilder hdr = new StringBuilder();
        hdr.append("HTTP/1.1 ").append(partial ? "206 Partial Content" : "200 OK").append("\r\n");
        hdr.append("Content-Type: ").append(mime).append("\r\n");
        hdr.append("Content-Length: ").append(chunkLen).append("\r\n");
        if (partial) {
            hdr.append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(totalLen).append("\r\n");
        }
        hdr.append("Accept-Ranges: bytes\r\n");
        hdr.append("X-Skytunes-Cache: PROGRESSIVE\r\n");
        hdr.append("Access-Control-Allow-Origin: *\r\n");
        hdr.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n");
        hdr.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type\r\n");
        hdr.append("Cache-Control: no-store\r\n");
        hdr.append("Connection: close\r\n\r\n");
        out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));
        out.flush();

        if (isHead) return true;

        long cursor = start;
        long remaining = chunkLen;
        byte[] buf = new byte[65536];
        RandomAccessFile raf = null;
        File openedFile = null;
        try {
            while (remaining > 0L) {
                long needAtLeast = Math.min(cursor + 1L, totalLen);
                if (!session.waitForBytes(needAtLeast, 20000L)) {
                    break;
                }
                if (session.failed && session.downloadedBytes <= cursor) {
                    break;
                }
                File target = session.getReadableFile();
                if (raf == null || !target.equals(openedFile)) {
                    if (raf != null) {
                        try { raf.close(); } catch (IOException ignored) {}
                    }
                    if (!target.exists()) break;
                    raf = new RandomAccessFile(target, "r");
                    openedFile = target;
                }
                long available = session.completed ? (totalLen - cursor) : (session.downloadedBytes - cursor);
                if (available <= 0L) {
                    if (session.completed || session.failed || session.cancelled) break;
                    continue;
                }
                int toRead = (int) Math.min(buf.length, Math.min(remaining, available));
                raf.seek(cursor);
                int n = raf.read(buf, 0, toRead);
                if (n <= 0) {
                    if (session.completed) break;
                    continue;
                }
                out.write(buf, 0, n);
                cursor += n;
                remaining -= n;
            }
            out.flush();
        } finally {
            if (raf != null) {
                try { raf.close(); } catch (IOException ignored) {}
            }
        }
        return true;
    }

    /**
     * Returns whether the currently playing Drive track is either completely cached on disk
     * or has buffered >= 75% (or >= 2.5 MB) ahead so next-track prefetch will not starve it.
     */
    public boolean isCurrentTrackSafelyBuffered() {
        String activeId = activePlaybackFileId;
        if (activeId == null || activeId.isEmpty()) return true;
        File cached = getCachedDriveFile(activeId);
        if (cached != null && cached.exists() && cached.length() > 0L) return true;
        ProgressiveDriveSession s = activeProgressiveSessions.get(activeId);
        if (s == null) return true;
        if (s.completed) return true;
        if (s.totalLength > 0L && s.downloadedBytes >= (long) (s.totalLength * 0.75)) return true;
        return s.downloadedBytes >= (2560L * 1024L);
    }

    /**
     * Prefetch ONLY the single next Drive track at background priority, canceling any older stale prefetch.
     * Never starves the currently playing song.
     */
    public boolean prefetchNextTrackStreamUrl(String streamUrl) {
        if (!streamCacheEnabled || appContext == null || streamUrl == null || streamUrl.isEmpty()) return false;
        if (!isCurrentTrackSafelyBuffered()) return false;
        String fileId = extractDriveFileIdFromStreamUrl(streamUrl);
        if (fileId == null || fileId.isEmpty()) return false;
        if (fileId.equals(activePlaybackFileId)) return false;

        File cached = getCachedDriveFile(fileId);
        if (cached != null && cached.exists() && cached.length() > 0L) {
            return true; // Already cached!
        }

        // Cancel any previous unrelated prefetch so only ONE next track is ever prefetched at once
        String prevPrefetch = activePrefetchFileId;
        if (prevPrefetch != null && !prevPrefetch.equals(fileId) && !prevPrefetch.equals(activePlaybackFileId)) {
            ProgressiveDriveSession oldPrefetch = activeProgressiveSessions.get(prevPrefetch);
            if (oldPrefetch != null && oldPrefetch.isPrefetch) {
                oldPrefetch.cancel();
            }
        }
        activePrefetchFileId = fileId;

        String q = "";
        int qIdx = streamUrl.indexOf('?');
        if (qIdx >= 0 && qIdx + 1 < streamUrl.length()) q = streamUrl.substring(qIdx + 1);
        String rk = extractQueryParam(q, "resourcekey");
        String ticket = extractQueryParam(q, "ticket");
        String token = null;
        if (ticket != null) {
            TicketEntry te = streamTickets.get(ticket);
            if (te != null && te.expiresAt > System.currentTimeMillis()) token = te.token;
        }
        getOrStartProgressiveSession(fileId, rk, token, true);
        return true;
    }

    /**
     * Returns the local cached File for a Drive stream URL if fully downloaded on disk,
     * allowing PlaybackService.probeAudioSpecsAsync to read specs locally with ZERO competing network stream!
     */
    public File getLocalCachedFileForUrl(String streamUrl) {
        String fileId = extractDriveFileIdFromStreamUrl(streamUrl);
        if (fileId == null || fileId.isEmpty()) return null;
        File cached = getCachedDriveFile(fileId);
        if (cached != null && cached.exists() && cached.length() > 0L) return cached;
        return null;
    }

    private static String extractDriveFileIdFromStreamUrl(String url) {
        if (url == null || url.isEmpty()) return null;
        String pathPart = url;
        int qIdx = pathPart.indexOf('?');
        if (qIdx >= 0) pathPart = pathPart.substring(0, qIdx);
        String marker = "/api/drive/stream/";
        int idx = pathPart.indexOf(marker);
        if (idx < 0) {
            marker = "/api/drive/auth-stream/";
            idx = pathPart.indexOf(marker);
        }
        if (idx < 0) return null;
        String rawId = decodePathSegment(pathPart.substring(idx + marker.length()));
        return DRIVE_ID_RE.matcher(rawId).matches() ? rawId : null;
    }

    private void serveNativeCachePrefetch(OutputStream out, byte[] body) throws IOException {
        try {
            JSONObject json = body != null && body.length > 0
                    ? new JSONObject(new String(body, StandardCharsets.UTF_8))
                    : new JSONObject();
            String url = json.optString("streamUrl", "").trim();
            boolean started = prefetchNextTrackStreamUrl(url);
            sendJson(out, 200, "{\"ok\":" + started + "}", false);
        } catch (Throwable ignored) {
            sendJson(out, 400, "{\"ok\":false}", false);
        }
    }

    private String getPlaybackDiagnosticsJson() {
        JSONObject root = new JSONObject();
        try {
            root.put("streamCacheHits", statStreamCacheHits.get());
            root.put("progressiveServes", statProgressiveServes.get());
            root.put("upstreamRecoveries", statUpstreamRecoveries.get());
            root.put("prefetchCompleted", statPrefetchCompleted.get());
            root.put("activeProgressiveSessions", activeProgressiveSessions.size());
            root.put("artwork", artworkEngine.getCacheStatsJson());
        } catch (Throwable ignored) {
        }
        return root.toString();
    }

    private void serveNativeDownloadSave(OutputStream out, byte[] body) throws IOException {
        if (appContext == null) {
            sendJson(out, 500, "{\"ok\":false,\"error\":\"App context unavailable\"}", false);
            return;
        }
        HttpURLConnection conn = null;
        try {
            JSONObject json = body != null && body.length > 0
                    ? new JSONObject(new String(body, StandardCharsets.UTF_8))
                    : new JSONObject();
            String rawUrl = json.optString("url", "").trim();
            String rawFileName = json.optString("fileName", "skytunes-track.mp3").trim();
            String rawMime = json.optString("mimeType", "").trim();
            if (rawUrl.isEmpty()) {
                sendJson(out, 400, "{\"ok\":false,\"error\":\"Missing url\"}", false);
                return;
            }

            String safeName = rawFileName.replaceAll("[<>:\"/\\\\|?*\\x00-\\x1f]", "_").trim();
            if (safeName.isEmpty()) safeName = "skytunes-track.mp3";
            String resolvedUrl = (rawUrl.startsWith("http://") || rawUrl.startsWith("https://"))
                    ? rawUrl
                    : ("http://127.0.0.1:" + getPort() + (rawUrl.startsWith("/") ? "" : "/") + rawUrl);

            conn = (HttpURLConnection) new URL(resolvedUrl).openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                sendJson(out, 502, "{\"ok\":false,\"error\":\"HTTP " + code + "\"}", false);
                return;
            }
            String headerMime = conn.getContentType();
            String effMime = (headerMime != null && headerMime.startsWith("audio/"))
                    ? headerMime.split(";")[0].trim()
                    : (!rawMime.isEmpty() ? rawMime : guessAudioMime(safeName));

            InputStream in = new BufferedInputStream(conn.getInputStream());
            long savedBytes = -1L;

            Uri customDocUri = SkytunesAutoSaveHelper.createDocumentUriInCustomFolder(
                    appContext, safeName, effMime);
            if (customDocUri != null) {
                savedBytes = SkytunesAutoSaveHelper.writeStreamToDocumentUri(appContext, customDocUri, in);
            }
            if (savedBytes < 0L && Build.VERSION.SDK_INT >= 29) {
                savedBytes = writeStreamViaMediaStoreDownloads(in, safeName, effMime);
            }
            if (savedBytes < 0L) {
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                File targetDir = new File(dir, "Skytunes");
                if (!targetDir.exists()) targetDir.mkdirs();
                File outFile = new File(targetDir, safeName);
                if (!targetDir.canWrite()) {
                    File appDir = appContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    if (appDir != null) {
                        if (!appDir.exists()) appDir.mkdirs();
                        outFile = new File(appDir, safeName);
                    }
                }
                FileOutputStream fos = null;
                try {
                    fos = new FileOutputStream(outFile, false);
                    byte[] buf = new byte[16384];
                    long total = 0L;
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                        total += n;
                    }
                    fos.flush();
                    savedBytes = total;
                    MediaScannerConnection.scanFile(
                            appContext,
                            new String[]{outFile.getAbsolutePath()},
                            new String[]{effMime},
                            null);
                } finally {
                    if (fos != null) fos.close();
                }
            }

            if (savedBytes > 0L) {
                JSONObject okObj = new JSONObject();
                okObj.put("ok", true);
                okObj.put("fileName", safeName);
                okObj.put("byteSize", savedBytes);
                sendJson(out, 200, okObj.toString(), false);
            } else {
                sendJson(out, 500, "{\"ok\":false,\"error\":\"Unable to save audio to Downloads/Skytunes\"}", false);
            }
        } catch (Throwable err) {
            try {
                JSONObject errObj = new JSONObject();
                errObj.put("ok", false);
                errObj.put("error", err.getMessage() != null ? err.getMessage() : "Save error");
                sendJson(out, 500, errObj.toString(), false);
            } catch (Throwable ignored) {
                sendJson(out, 500, "{\"ok\":false}", false);
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private long writeStreamViaMediaStoreDownloads(InputStream in, String fileName, String mimeType) {
        try {
            Class<?> downloadsClass = Class.forName("android.provider.MediaStore$Downloads");
            Field uriField = downloadsClass.getField("EXTERNAL_CONTENT_URI");
            Uri collection = (Uri) uriField.get(null);

            ContentValues values = new ContentValues();
            values.put("_display_name", fileName);
            values.put("mime_type", mimeType);
            values.put("relative_path", Environment.DIRECTORY_DOWNLOADS + "/Skytunes");
            values.put("is_pending", 1);

            ContentResolver resolver = appContext.getContentResolver();
            Uri itemUri = resolver.insert(collection, values);
            if (itemUri == null) return -1L;

            OutputStream os = resolver.openOutputStream(itemUri);
            if (os == null) return -1L;
            long total = 0L;
            try {
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) != -1) {
                    os.write(buf, 0, n);
                    total += n;
                }
                os.flush();
            } finally {
                os.close();
            }

            ContentValues finishValues = new ContentValues();
            finishValues.put("is_pending", 0);
            resolver.update(itemUri, finishValues, null, null);
            return total;
        } catch (Throwable ignored) {
            return -1L;
        }
    }
}
