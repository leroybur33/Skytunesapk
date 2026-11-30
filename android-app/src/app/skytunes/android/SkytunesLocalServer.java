package app.skytunes.android;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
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
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, TicketEntry> streamTickets = new ConcurrentHashMap<String, TicketEntry>();
    private final ConcurrentHashMap<String, UpstreamCacheEntry> driveUpstreamCache = new ConcurrentHashMap<String, UpstreamCacheEntry>();
    private ServerSocket serverSocket;
    private volatile boolean running = false;

    public static final int DEFAULT_PORT = 28741;

    public SkytunesLocalServer(AssetManager assets, String remoteApiBase) {
        this(null, assets, remoteApiBase);
    }

    public SkytunesLocalServer(Context context, AssetManager assets, String remoteApiBase) {
        this.appContext = context != null ? context.getApplicationContext() : null;
        this.assets = assets;
        this.remoteApiBase = remoteApiBase == null ? "" : remoteApiBase.replaceAll("/+$", "");
        this.ytDlpEngine = new SkytunesYtDlpEngine(context);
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
            } else if ("/api/cast/network-info".equals(path)) {
                serveCastNetworkInfo(out, isHead);
            } else if (path.startsWith("/api/converter/") || path.startsWith("/api/ytdlp/")) {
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
                    obj.put("browserUrl", base + "/api/mobile/skytunes.apk?t=" + System.currentTimeMillis());
                    sendJson(out, 200, obj.toString(), false);
                    return;
                }
            } catch (Throwable ignored) {
            }
        }

        try {
            String fallbackBase = candidates.isEmpty() ? AppConfig.REMOTE_API_BASE : candidates.get(0);
            JSONObject obj = new JSONObject();
            obj.put("available", true);
            obj.put("versionName", "1.5.0");
            obj.put("versionCode", 17);
            obj.put("fileName", "Skytunes-v1.5.0.apk");
            obj.put("directReachable", false);
            obj.put("downloadUrl", "/api/mobile/skytunes.apk?v=17&t=" + System.currentTimeMillis());
            if (!fallbackBase.isEmpty()) {
                obj.put("browserUrl", fallbackBase + "/api/mobile/skytunes.apk?v=17&t=" + System.currentTimeMillis());
                obj.put("absoluteDownloadUrl", fallbackBase + "/api/mobile/skytunes.apk?v=17&t=" + System.currentTimeMillis());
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
                        StringBuilder hdr = new StringBuilder();
                        hdr.append("HTTP/1.1 200 OK\r\n");
                        hdr.append("Content-Type: application/vnd.android.package-archive\r\n");
                        hdr.append("Content-Length: ").append(len).append("\r\n");
                        hdr.append("Content-Disposition: attachment; filename=\"Skytunes-v1.5.0.apk\"\r\n");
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
        String durationStr = extractQueryParam(query, "duration");
        if (trackName == null || trackName.trim().isEmpty()) {
            sendJson(out, 400, "{\"error\":\"track_name required\"}", isHead);
            return;
        }
        String cleanTrack = trackName.trim();
        String cleanArtist = (artistName == null || artistName.trim().isEmpty()
                || "Unknown Artist".equalsIgnoreCase(artistName.trim())
                || "Skytunes".equalsIgnoreCase(artistName.trim()))
                ? ""
                : artistName.trim();

        JSONObject matchObj = null;
        try {
            if (!cleanArtist.isEmpty()) {
                StringBuilder urlSb = new StringBuilder("https://lrclib.net/api/get?track_name=");
                urlSb.append(URLEncoder.encode(cleanTrack, "UTF-8"));
                urlSb.append("&artist_name=").append(URLEncoder.encode(cleanArtist, "UTF-8"));
                if (albumName != null && !albumName.trim().isEmpty()) {
                    urlSb.append("&album_name=").append(URLEncoder.encode(albumName.trim(), "UTF-8"));
                }
                if (durationStr != null) {
                    try {
                        int d = Integer.parseInt(durationStr.trim());
                        if (d > 0) urlSb.append("&duration=").append(d);
                    } catch (NumberFormatException ignored) {
                    }
                }
                String body = fetchJsonGet(urlSb.toString());
                if (body != null && body.trim().startsWith("{")) {
                    matchObj = new JSONObject(body);
                }
            }

            if (matchObj == null) {
                String searchQ = (cleanTrack + (cleanArtist.isEmpty() ? "" : (" " + cleanArtist))).trim();
                String body = fetchJsonGet("https://lrclib.net/api/search?q=" + URLEncoder.encode(searchQ, "UTF-8"));
                if (body != null && body.trim().startsWith("[")) {
                    JSONArray arr = new JSONArray(body);
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject item = arr.optJSONObject(i);
                        if (item == null) continue;
                        if (!item.optString("syncedLyrics", "").trim().isEmpty()) {
                            matchObj = item;
                            break;
                        }
                        if (matchObj == null && !item.optString("plainLyrics", "").trim().isEmpty()) {
                            matchObj = item;
                        }
                    }
                }
            }

            JSONObject resp = new JSONObject();
            resp.put("source", "lrclib");
            if (matchObj == null) {
                resp.put("found", false);
                resp.put("trackName", cleanTrack);
                resp.put("artistName", cleanArtist);
                resp.put("syncedLines", new JSONArray());
                resp.put("plainLyrics", "");
            } else {
                String syncedRaw = matchObj.optString("syncedLyrics", "");
                String plainRaw = matchObj.optString("plainLyrics", "");
                JSONArray syncedLines = parseLrcLinesJson(syncedRaw);
                resp.put("found", syncedLines.length() > 0 || !plainRaw.trim().isEmpty() || matchObj.optBoolean("instrumental", false));
                resp.put("trackName", matchObj.optString("trackName", cleanTrack));
                resp.put("artistName", matchObj.optString("artistName", cleanArtist));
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
                fallback.put("artistName", cleanArtist);
                fallback.put("syncedLines", new JSONArray());
                fallback.put("plainLyrics", "");
                fallback.put("source", "lrclib");
                sendJson(out, 200, fallback.toString(), isHead);
            } catch (Throwable ignored) {
                sendJson(out, 500, "{\"found\":false}", isHead);
            }
        }
    }

    private String fetchJsonGet(String urlStr) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("User-Agent", "Skytunes/1.5.0 (https://skytunes.app)");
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

            if (tracks.length() == 0) {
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
                    + (query != null && query.contains("download=1") ? "&download=1" : "");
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
        String base = AUDIO_EXT_RE.matcher(fileName).replaceAll("").replace('_', ' ').replaceAll("\\s+", " ").trim();
        int dash = base.indexOf(" - ");
        if (dash > 0 && dash < base.length() - 3) {
            return new String[]{base.substring(dash + 3).trim(), base.substring(0, dash).trim()};
        }
        return new String[]{base.isEmpty() ? "Untitled Track" : base, "Public Drive Archive"};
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
        map.put("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
        map.put("Access-Control-Allow-Headers", "Range, Content-Type, Authorization");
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
}
