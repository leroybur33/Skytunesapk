package app.skytunes.android;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.util.LruCache;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class SkytunesArtworkEngine {
    public static final int MIN_COVER_SIZE_PX = 600;
    private static final String USER_AGENT = "Skytunes/1.6.8 (https://skytunes.app)";
    private static final Pattern AUDIO_EXT_RE =
            Pattern.compile("\\.(mp3|m4a|wav|flac|ogg|aac|opus|webm)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern BRACKET_NOISE_RE = Pattern.compile(
            "\\s*[\\[(][^\\]\\)]*(?:official|audio|video|lyric|lyrics|visualizer|hd|hq|4k|explicit|clean|remaster(?:ed)?|live|version|edit|mix|kbps|mp3|m4a|flac|public\\s+drive|drive\\s+folder|y2mate|ytmate)[^\\]\\)]*[\\])]",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern BOILERPLATE_RE = Pattern.compile(
            "\\b(?:public\\s+drive\\s+(?:folder|archive)|google\\s+drive\\s*(?:picker|folder|archive)?|drive\\s+(?:stream|archive)|y2mate\\.com|ytmate)\\b",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern LEADING_NUM_RE = Pattern.compile("^\\d{1,2}\\s*[.)_-]+\\s+(?=\\S)");
    private static final Pattern TRAILING_FEAT_RE =
            Pattern.compile("\\s*\\b(?:ft\\.?|feat\\.?|featuring)\\s+[^-|(\\[]+$", Pattern.CASE_INSENSITIVE);
    private static final Pattern GENERIC_TITLE_RE = Pattern.compile(
            "^(?:track\\s*\\d*|song\\s*\\d*|audio\\s*\\d*|recording\\s*\\d*|untitled(?:\\s+track|\\s+mix)?(?:\\s*\\d*)?|voice\\s*\\d*|clip\\s*\\d*|\\d+)$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern ITUNES_DIM_RE =
            Pattern.compile("/\\d+x\\d+(?:bb|bf|sr)?\\.(jpg|jpeg|png|webp)$", Pattern.CASE_INSENSITIVE);

    private static final int[][] PALETTES = {
            {0xFF1E1B4B, 0xFFE11D48, 0xFFFDA4AF}, // indigo -> coral
            {0xFF064E3B, 0xFF0284C7, 0xFF67E8F9}, // emerald -> cyan
            {0xFF3B0764, 0xFFD97706, 0xFFFCD34D}, // violet -> amber
            {0xFF0F172A, 0xFFC026D3, 0xFFF0ABFC}, // midnight -> magenta
            {0xFF7F1D1D, 0xFFEA580C, 0xFFFDBA74}, // crimson -> gold
            {0xFF134E4A, 0xFF4338CA, 0xFFA5B4FC}, // teal -> indigo
            {0xFF1E3A8A, 0xFFDB2777, 0xFFF9A8D4}, // cobalt -> rose
            {0xFF111827, 0xFF0D9488, 0xFF5EEAD4}, // obsidian -> teal
            {0xFF581C87, 0xFF2563EB, 0xFF93C5FD}, // plum -> sky
            {0xFF881337, 0xFF6D28D9, 0xFFC4B5FD}  // ruby -> violet
    };

    private static final Set<String> GENERIC_ARTISTS = new HashSet<String>(Arrays.asList(
            "unknown", "unknown artist", "skytunes", "public drive archive", "public drive folder",
            "google drive", "google drive picker", "google drive folder", "drive stream",
            "drive archive", "local file", "local folder", "local music folder", "downloads",
            "music", "audio", "songs", "various artists", "va", "skytunes audio deck"
    ));

    public static final class ParsedTags {
        public String title = "";
        public String artist = "";
        public String album = "";
        public String tagSource = "filename";
        public byte[] embeddedCoverBytes;
        public String embeddedMime = "image/jpeg";
        public int embeddedWidth = 0;
        public int embeddedHeight = 0;
    }

    public static final class ResolvedArtwork {
        public String cacheKey;
        public String hashHex;
        public String title;
        public String artist;
        public String album;
        public String tagSource;
        public String source; // embedded | itunes | musicbrainz | gradient
        public int width;
        public int height;
        public String mimeType;
        public String dominantColorHex;
        public int dominantColorInt;
        public boolean fromCache;
        public Bitmap bitmap;
        public byte[] imageBytes;
    }

    private static volatile SkytunesArtworkEngine sharedInstance;

    public static synchronized SkytunesArtworkEngine getInstance(Context ctx) {
        if (sharedInstance == null) {
            sharedInstance = new SkytunesArtworkEngine(ctx);
        }
        return sharedInstance;
    }

    private static final long MAX_DISK_CACHE_BYTES = 40L * 1024L * 1024L; // 40 MB disk cap
    private final Context appContext;
    private final File cacheDir;
    private final LruCache<String, Bitmap> bitmapCache = new LruCache<String, Bitmap>(8 * 1024 * 1024) {
        @Override
        protected int sizeOf(String key, Bitmap value) {
            return value == null ? 0 : value.getByteCount();
        }
    };
    private final LruCache<String, byte[]> encodedThumbCache = new LruCache<String, byte[]>(6 * 1024 * 1024) {
        @Override
        protected int sizeOf(String key, byte[] value) {
            return value == null ? 0 : value.length;
        }
    };
    private final LruCache<String, JSONObject> metaMemCache = new LruCache<String, JSONObject>(400);
    private final ConcurrentHashMap<String, Object> keyLocks = new ConcurrentHashMap<String, Object>();
    private final AtomicLong statRequests = new AtomicLong(0);
    private final AtomicLong statRamHits = new AtomicLong(0);
    private final AtomicLong statDiskHits = new AtomicLong(0);
    private final AtomicLong statMisses = new AtomicLong(0);
    private final AtomicLong statThumbsServed = new AtomicLong(0);
    private final AtomicLong statSkippedRemoteProbes = new AtomicLong(0);
    private volatile long lastDiskPruneMs = 0L;

    public SkytunesArtworkEngine(Context ctx) {
        this.appContext = ctx != null ? ctx.getApplicationContext() : null;
        File base = this.appContext != null ? this.appContext.getCacheDir() : new File(System.getProperty("java.io.tmpdir", "/tmp"));
        this.cacheDir = new File(base, "skytunes_artwork_cache");
        if (!this.cacheDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            this.cacheDir.mkdirs();
        }
    }

    public JSONObject getCacheStatsJson() {
        JSONObject o = new JSONObject();
        try {
            long ram = statRamHits.get();
            long disk = statDiskHits.get();
            long miss = statMisses.get();
            long total = ram + disk + miss;
            double hitPct = total > 0 ? Math.round(((ram + disk) * 1000.0) / total) / 10.0 : 0.0;
            o.put("requests", statRequests.get());
            o.put("ramHits", ram);
            o.put("diskHits", disk);
            o.put("misses", miss);
            o.put("thumbsServed", statThumbsServed.get());
            o.put("skippedRemoteProbes", statSkippedRemoteProbes.get());
            o.put("hitRatePct", hitPct);
            o.put("thumbRamBytes", encodedThumbCache.size());
            o.put("bitmapRamBytes", bitmapCache.size());
        } catch (Throwable ignored) {
        }
        return o;
    }

    public static int normalizeTargetSize(int requestedPx) {
        if (requestedPx <= 0) return MIN_COVER_SIZE_PX;
        if (requestedPx <= 144) return 128;
        if (requestedPx <= 300) return 256;
        return MIN_COVER_SIZE_PX;
    }

    public File getCacheDir() {
        return cacheDir;
    }

    private Object lockForKey(String hashHex) {
        Object lock = keyLocks.get(hashHex);
        if (lock == null) {
            Object created = new Object();
            Object prev = keyLocks.putIfAbsent(hashHex, created);
            lock = prev != null ? prev : created;
        }
        return lock;
    }

    public static String cleanTrackTitle(String raw) {
        if (raw == null) return "";
        String s = AUDIO_EXT_RE.matcher(raw).replaceAll("");
        s = s.replace('_', ' ');
        s = BOILERPLATE_RE.matcher(s).replaceAll(" ");
        s = BRACKET_NOISE_RE.matcher(s).replaceAll("");
        s = s.replaceAll("\\s*\\[[^\\]]*\\]", "");
        s = LEADING_NUM_RE.matcher(s).replaceFirst("");
        s = TRAILING_FEAT_RE.matcher(s).replaceAll("");
        s = s.replaceAll("\\s+", " ").replaceAll("^[\\s\\-_|]+|[\\s\\-_|]+$", "").trim();
        return s.isEmpty() ? raw.trim() : s;
    }

    public static String cleanArtistName(String rawArtist, String albumOrFolder) {
        if (rawArtist == null) return "";
        String trimmed = BOILERPLATE_RE.matcher(rawArtist).replaceAll(" ").replaceAll("\\s+", " ").trim();
        if (trimmed.isEmpty()) return "";
        String lower = trimmed.toLowerCase(Locale.US);
        if (GENERIC_ARTISTS.contains(lower)) return "";
        if (albumOrFolder != null && lower.equals(albumOrFolder.trim().toLowerCase(Locale.US))
                && lower.matches(".*(?:folder|drive|downloads|archive|library|playlist|relay|music|songs|audio).*")) {
            return "";
        }
        return trimmed;
    }

    public static String[] splitEmbeddedArtistTitle(String rawTitle, String rawArtist, String albumOrFolder) {
        String title = cleanTrackTitle(rawTitle == null ? "" : rawTitle);
        String artist = cleanArtistName(rawArtist == null ? "" : rawArtist, albumOrFolder);
        int dashIdx = title.indexOf(" - ");
        if (dashIdx > 0 && dashIdx < title.length() - 3) {
            String left = cleanArtistName(title.substring(0, dashIdx).trim(), albumOrFolder);
            String right = cleanTrackTitle(title.substring(dashIdx + 3).trim());
            if (artist.isEmpty() && !left.isEmpty() && !right.isEmpty()) {
                artist = left;
                title = right;
            } else if (!artist.isEmpty() && left.equalsIgnoreCase(artist) && !right.isEmpty()) {
                title = right;
            }
        }
        if (title.isEmpty() && rawTitle != null) title = rawTitle.trim();
        return new String[]{title, artist};
    }

    public static String normalizeCacheKey(String rawArtist, String rawTitle, String fallbackFileName) {
        String t = rawTitle == null ? "" : rawTitle.trim();
        String a = rawArtist == null ? "" : rawArtist.trim();
        if ((t.isEmpty() || cleanArtistName(a, "").isEmpty()) && fallbackFileName != null && !fallbackFileName.isEmpty()) {
            String[] fromFile = splitEmbeddedArtistTitle(fallbackFileName, "", "");
            if (t.isEmpty()) t = fromFile[0];
            if (cleanArtistName(a, "").isEmpty()) a = fromFile[1];
        }
        String[] split = splitEmbeddedArtistTitle(t, a, "");
        String normTitle = split[0].toLowerCase(Locale.US).replaceAll("[^\\p{L}\\p{N}\\s]+", " ").replaceAll("\\s+", " ").trim();
        String normArtist = split[1].toLowerCase(Locale.US).replaceAll("[^\\p{L}\\p{N}\\s]+", " ").replaceAll("\\s+", " ").trim();
        if (normTitle.isEmpty()) normTitle = "untitled";
        return normArtist + "::" + normTitle;
    }

    public static String sha256Hex(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] dig = md.digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(32);
            for (int i = 0; i < 16 && i < dig.length; i++) {
                int v = dig[i] & 0xFF;
                if (v < 16) sb.append('0');
                sb.append(Integer.toHexString(v));
            }
            return sb.toString();
        } catch (Throwable ignored) {
            return Integer.toHexString(input.hashCode());
        }
    }

    public static boolean isGenericUntaggedQuery(String artist, String title) {
        String cleanA = cleanArtistName(artist, "");
        String cleanT = title == null ? "" : AUDIO_EXT_RE.matcher(title.toLowerCase(Locale.US)).replaceAll("")
                .replace('_', ' ').replace('-', ' ').trim();
        if (cleanT.isEmpty()) return true;
        return cleanA.isEmpty() && GENERIC_TITLE_RE.matcher(cleanT).matches();
    }

    public static int scoreArtworkCandidate(String candTitle, String candArtist, String reqTitle, String reqArtist) {
        List<String> reqTToks = tokenize(reqTitle);
        List<String> candTToks = tokenize(candTitle);
        if (reqTToks.isEmpty() || candTToks.isEmpty()) return -1;

        String reqJoined = joinSpace(reqTToks);
        String candJoined = joinSpace(candTToks);
        int titleScore;
        if (reqJoined.equals(candJoined)) {
            titleScore = 60;
        } else {
            Set<String> reqSet = new HashSet<String>(reqTToks);
            Set<String> candSet = new HashSet<String>(candTToks);
            int overlap = 0;
            for (String s : reqSet) {
                if (candSet.contains(s)) overlap++;
            }
            double recall = (double) overlap / reqSet.size();
            double precision = (double) overlap / candSet.size();
            if (recall < 0.75 || precision < 0.5) return -1;
            titleScore = (int) Math.round(recall * 30.0 + precision * 20.0);
        }

        String cleanReqArtist = cleanArtistName(reqArtist, "");
        String cleanCandArtist = cleanArtistName(candArtist, "");
        int artistScore;
        if (!cleanReqArtist.isEmpty()) {
            if (cleanCandArtist.isEmpty()) return -1;
            List<String> reqAToks = tokenize(cleanReqArtist);
            List<String> candAToks = tokenize(cleanCandArtist);
            String reqAJoined = joinSpace(reqAToks);
            String candAJoined = joinSpace(candAToks);
            if (reqAJoined.equals(candAJoined)) {
                artistScore = 40;
            } else if (!reqAJoined.isEmpty() && !candAJoined.isEmpty()
                    && (candAJoined.contains(reqAJoined) || reqAJoined.contains(candAJoined))) {
                artistScore = 30;
            } else {
                Set<String> reqASet = new HashSet<String>(reqAToks);
                Set<String> candASet = new HashSet<String>(candAToks);
                int aOverlap = 0;
                for (String s : reqASet) {
                    if (candASet.contains(s)) aOverlap++;
                }
                if (aOverlap == 0 || ((double) aOverlap / reqASet.size()) < 0.5) return -1;
                artistScore = (int) Math.round(((double) aOverlap / reqASet.size()) * 26.0);
            }
        } else {
            if (titleScore < 55 || reqJoined.length() < 4) return -1;
            artistScore = 10;
        }
        return titleScore + artistScore;
    }

    private static List<String> tokenize(String text) {
        String cleaned = cleanTrackTitle(text == null ? "" : text).toLowerCase(Locale.US)
                .replaceAll("[^\\p{L}\\p{N}\\s]+", " ").trim();
        List<String> list = new ArrayList<String>();
        if (cleaned.isEmpty()) return list;
        for (String p : cleaned.split("\\s+")) {
            if (!p.isEmpty()) list.add(p);
        }
        return list;
    }

    private static String joinSpace(List<String> list) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(' ');
            sb.append(list.get(i));
        }
        return sb.toString();
    }

    public static ParsedTags parseMp3Id3Tags(byte[] bytes, String fallbackFileName) {
        ParsedTags out = new ParsedTags();
        if (bytes != null && bytes.length >= 10
                && bytes[0] == 'I' && bytes[1] == 'D' && bytes[2] == '3') {
            int verMajor = bytes[3] & 0xFF;
            int flags = bytes[5] & 0xFF;
            boolean synchUnsync = (flags & 0x80) != 0;
            boolean hasExt = (flags & 0x40) != 0;
            int tagSize = ((bytes[6] & 0x7F) << 21)
                    | ((bytes[7] & 0x7F) << 14)
                    | ((bytes[8] & 0x7F) << 7)
                    | (bytes[9] & 0x7F);
            int end = Math.min(bytes.length, 10 + tagSize);
            byte[] body = Arrays.copyOfRange(bytes, 10, end);
            if (synchUnsync && verMajor < 4) {
                body = undoUnsync(body);
            }
            int pos = 0;
            if (hasExt && body.length >= 4 && verMajor >= 3) {
                int extSize = verMajor == 4
                        ? (((body[0] & 0x7F) << 21) | ((body[1] & 0x7F) << 14) | ((body[2] & 0x7F) << 7) | (body[3] & 0x7F))
                        : (((body[0] & 0xFF) << 24) | ((body[1] & 0xFF) << 16) | ((body[2] & 0xFF) << 8) | (body[3] & 0xFF));
                pos = verMajor == 3 ? Math.min(body.length, 4 + Math.max(0, extSize)) : Math.min(body.length, Math.max(4, extSize));
            }
            int hdrLen = verMajor == 2 ? 6 : 10;
            while (pos + hdrLen <= body.length) {
                if (body[pos] == 0) break;
                String frameId;
                int frameSize;
                int frameFlags = 0;
                if (verMajor == 2) {
                    frameId = new String(body, pos, 3, StandardCharsets.US_ASCII);
                    frameSize = ((body[pos + 3] & 0xFF) << 16) | ((body[pos + 4] & 0xFF) << 8) | (body[pos + 5] & 0xFF);
                    pos += 6;
                } else {
                    frameId = new String(body, pos, 4, StandardCharsets.US_ASCII);
                    if (verMajor == 4) {
                        frameSize = ((body[pos + 4] & 0x7F) << 21)
                                | ((body[pos + 5] & 0x7F) << 14)
                                | ((body[pos + 6] & 0x7F) << 7)
                                | (body[pos + 7] & 0x7F);
                    } else {
                        frameSize = ((body[pos + 4] & 0xFF) << 24)
                                | ((body[pos + 5] & 0xFF) << 16)
                                | ((body[pos + 6] & 0xFF) << 8)
                                | (body[pos + 7] & 0xFF);
                    }
                    frameFlags = ((body[pos + 8] & 0xFF) << 8) | (body[pos + 9] & 0xFF);
                    pos += 10;
                }
                if (!frameId.matches("^[A-Z0-9]{3,4}$") || frameSize <= 0 || pos + frameSize > body.length) {
                    break;
                }
                byte[] payload = Arrays.copyOfRange(body, pos, pos + frameSize);
                pos += frameSize;
                if (verMajor == 4) {
                    if ((frameFlags & 0x0001) != 0 && payload.length > 4) {
                        payload = Arrays.copyOfRange(payload, 4, payload.length);
                    }
                    if ((frameFlags & 0x0002) != 0) {
                        payload = undoUnsync(payload);
                    }
                }
                if (("TIT2".equals(frameId) || "TT2".equals(frameId)) && payload.length > 1) {
                    String val = decodeId3Text(payload[0] & 0xFF, payload, 1, payload.length);
                    if (!val.isEmpty()) {
                        out.title = val;
                        out.tagSource = "id3v2";
                    }
                } else if (("TPE1".equals(frameId) || "TP1".equals(frameId)) && payload.length > 1) {
                    String val = decodeId3Text(payload[0] & 0xFF, payload, 1, payload.length);
                    if (!val.isEmpty()) {
                        out.artist = val;
                        out.tagSource = "id3v2";
                    }
                } else if (("TPE2".equals(frameId) || "TP2".equals(frameId)) && out.artist.isEmpty() && payload.length > 1) {
                    String val = decodeId3Text(payload[0] & 0xFF, payload, 1, payload.length);
                    if (!val.isEmpty()) {
                        out.artist = val;
                        out.tagSource = "id3v2";
                    }
                } else if (("TALB".equals(frameId) || "TAL".equals(frameId)) && payload.length > 1) {
                    String val = decodeId3Text(payload[0] & 0xFF, payload, 1, payload.length);
                    if (!val.isEmpty()) out.album = val;
                } else if (("APIC".equals(frameId) || "PIC".equals(frameId)) && out.embeddedCoverBytes == null) {
                    parseApicFrame(payload, verMajor == 2, out);
                }
            }
        }

        // ID3v1 fallback at end of buffer
        if ((out.title.isEmpty() || out.artist.isEmpty()) && bytes != null && bytes.length >= 128) {
            int start = bytes.length - 128;
            if (bytes[start] == 'T' && bytes[start + 1] == 'A' && bytes[start + 2] == 'G') {
                String v1Title = decodeLatin1(bytes, start + 3, start + 33).trim();
                String v1Artist = decodeLatin1(bytes, start + 33, start + 63).trim();
                String v1Album = decodeLatin1(bytes, start + 63, start + 93).trim();
                if (out.title.isEmpty() && !v1Title.isEmpty()) {
                    out.title = v1Title;
                    if ("filename".equals(out.tagSource)) out.tagSource = "id3v1";
                }
                if (out.artist.isEmpty() && !v1Artist.isEmpty()) {
                    out.artist = v1Artist;
                    if ("filename".equals(out.tagSource)) out.tagSource = "id3v1";
                }
                if (out.album.isEmpty() && !v1Album.isEmpty()) {
                    out.album = v1Album;
                }
            }
        }

        if (fallbackFileName != null && !fallbackFileName.isEmpty()
                && (out.title.isEmpty() || cleanArtistName(out.artist, out.album).isEmpty())) {
            String[] fromFile = splitEmbeddedArtistTitle(fallbackFileName, "", out.album);
            if (out.title.isEmpty()) out.title = fromFile[0];
            if (cleanArtistName(out.artist, out.album).isEmpty() && !fromFile[1].isEmpty()) {
                out.artist = fromFile[1];
            }
        }

        String[] finalSplit = splitEmbeddedArtistTitle(
                out.title.isEmpty() ? "Untitled Track" : out.title,
                out.artist,
                out.album
        );
        out.title = finalSplit[0].isEmpty() ? "Untitled Track" : finalSplit[0];
        out.artist = finalSplit[1].isEmpty() ? "Unknown Artist" : finalSplit[1];
        return out;
    }

    private static byte[] undoUnsync(byte[] bytes) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream(bytes.length);
        for (int i = 0; i < bytes.length; i++) {
            baos.write(bytes[i]);
            if ((bytes[i] & 0xFF) == 0xFF && i + 1 < bytes.length && bytes[i + 1] == 0x00) {
                i++;
            }
        }
        return baos.toByteArray();
    }

    private static String decodeLatin1(byte[] b, int start, int end) {
        int actualEnd = start;
        while (actualEnd < end && actualEnd < b.length && b[actualEnd] != 0) {
            actualEnd++;
        }
        return new String(b, start, Math.max(0, actualEnd - start), StandardCharsets.ISO_8859_1).trim();
    }

    private static String decodeId3Text(int enc, byte[] b, int start, int end) {
        if (start >= end || b == null) return "";
        try {
            if (enc == 0) {
                return decodeLatin1(b, start, end);
            }
            if (enc == 3) {
                int actualEnd = start;
                while (actualEnd < end && b[actualEnd] != 0) actualEnd++;
                return new String(b, start, actualEnd - start, StandardCharsets.UTF_8).replace("\0", "").trim();
            }
            if (enc == 1 || enc == 2) {
                boolean littleEndian = false;
                int s = start;
                if (s + 2 <= end) {
                    if ((b[s] & 0xFF) == 0xFF && (b[s + 1] & 0xFF) == 0xFE) {
                        littleEndian = true;
                        s += 2;
                    } else if ((b[s] & 0xFF) == 0xFE && (b[s + 1] & 0xFF) == 0xFF) {
                        littleEndian = false;
                        s += 2;
                    }
                }
                int e = end - ((end - s) % 2);
                for (int i = s; i + 1 < e; i += 2) {
                    if (b[i] == 0 && b[i + 1] == 0) {
                        e = i;
                        break;
                    }
                }
                return new String(b, s, Math.max(0, e - s), littleEndian ? StandardCharsets.UTF_16LE : StandardCharsets.UTF_16BE)
                        .replace("\0", "").trim();
            }
        } catch (Throwable ignored) {
        }
        return decodeLatin1(b, start, end);
    }

    private static void parseApicFrame(byte[] payload, boolean isV22, ParsedTags out) {
        if (payload == null || payload.length < 8) return;
        int enc = payload[0] & 0xFF;
        int off = 1;
        String mime = "image/jpeg";
        if (isV22) {
            if (off + 3 > payload.length) return;
            String fmt = new String(payload, off, 3, StandardCharsets.US_ASCII).toUpperCase(Locale.US);
            mime = "PNG".equals(fmt) ? "image/png" : "image/jpeg";
            off += 3;
        } else {
            int endMime = off;
            while (endMime < payload.length && payload[endMime] != 0) endMime++;
            String rawMime = new String(payload, off, endMime - off, StandardCharsets.ISO_8859_1).trim().toLowerCase(Locale.US);
            if (rawMime.contains("png")) mime = "image/png";
            else if (rawMime.contains("webp")) mime = "image/webp";
            off = Math.min(payload.length, endMime + 1);
        }
        if (off >= payload.length) return;
        off += 1; // picture type
        if (off >= payload.length) return;
        if (enc == 1 || enc == 2) {
            while (off + 1 < payload.length) {
                if (payload[off] == 0 && payload[off + 1] == 0) {
                    off += 2;
                    break;
                }
                off += 2;
            }
        } else {
            while (off < payload.length && payload[off] != 0) off++;
            if (off < payload.length) off++;
        }
        if (off >= payload.length) return;
        byte[] img = Arrays.copyOfRange(payload, off, payload.length);
        if (img.length < 32) return;
        int[] dims = inspectImageBounds(img);
        if (dims != null) {
            out.embeddedCoverBytes = img;
            out.embeddedMime = mime;
            out.embeddedWidth = dims[0];
            out.embeddedHeight = dims[1];
        }
    }

    private static int[] inspectImageBounds(byte[] imgBytes) {
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(imgBytes, 0, imgBytes.length, opts);
            if (opts.outWidth > 0 && opts.outHeight > 0) {
                return new int[]{opts.outWidth, opts.outHeight};
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    public ParsedTags probeTagsFromSource(String streamUrl, String fallbackTitle, String fallbackArtist, String fallbackAlbum, String fileName) {
        ParsedTags tags = new ParsedTags();
        byte[] audioHead = readAudioHeaderBytes(streamUrl);
        if (audioHead != null && audioHead.length > 10) {
            tags = parseMp3Id3Tags(audioHead, fileName);
        } else {
            tags = parseMp3Id3Tags(new byte[0], fileName);
        }

        // Fallback via Android MediaMetadataRetriever for SAF/content URIs
        if (appContext != null && streamUrl != null && ("filename".equals(tags.tagSource) || tags.embeddedCoverBytes == null)) {
            Uri safUri = extractSafUriFromStreamUrl(streamUrl);
            if (safUri != null) {
                MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                AssetFileDescriptor afd = null;
                try {
                    afd = appContext.getContentResolver().openAssetFileDescriptor(safUri, "r");
                    if (afd != null) {
                        mmr.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
                    } else {
                        mmr.setDataSource(appContext, safUri);
                    }
                    String mTitle = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
                    String mArtist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
                    String mAlbum = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM);
                    if (mTitle != null && !mTitle.trim().isEmpty() && "filename".equals(tags.tagSource)) {
                        tags.title = cleanTrackTitle(mTitle);
                        tags.tagSource = "id3v2";
                    }
                    if (mArtist != null && !cleanArtistName(mArtist, mAlbum).isEmpty()
                            && ("filename".equals(tags.tagSource) || "Unknown Artist".equals(tags.artist))) {
                        tags.artist = cleanArtistName(mArtist, mAlbum);
                        tags.tagSource = "id3v2";
                    }
                    if (mAlbum != null && !mAlbum.trim().isEmpty() && tags.album.isEmpty()) {
                        tags.album = mAlbum.trim();
                    }
                    if (tags.embeddedCoverBytes == null) {
                        byte[] pic = mmr.getEmbeddedPicture();
                        if (pic != null && pic.length > 32) {
                            int[] d = inspectImageBounds(pic);
                            if (d != null) {
                                tags.embeddedCoverBytes = pic;
                                tags.embeddedWidth = d[0];
                                tags.embeddedHeight = d[1];
                                tags.embeddedMime = "image/jpeg";
                            }
                        }
                    }
                } catch (Throwable ignored) {
                } finally {
                    try { mmr.release(); } catch (Throwable ignored) {}
                    try { if (afd != null) afd.close(); } catch (Throwable ignored) {}
                }
            }
        }

        if ("filename".equals(tags.tagSource)) {
            if (fallbackTitle != null && !fallbackTitle.trim().isEmpty()) {
                tags.title = cleanTrackTitle(fallbackTitle);
            }
            if (fallbackArtist != null && !cleanArtistName(fallbackArtist, fallbackAlbum).isEmpty()) {
                tags.artist = cleanArtistName(fallbackArtist, fallbackAlbum);
            }
        }
        if (tags.album.isEmpty() && fallbackAlbum != null && !fallbackAlbum.trim().isEmpty()) {
            tags.album = fallbackAlbum.trim();
        }
        String[] split = splitEmbeddedArtistTitle(tags.title, tags.artist, tags.album);
        tags.title = split[0].isEmpty() ? "Untitled Track" : split[0];
        tags.artist = split[1].isEmpty() ? "Unknown Artist" : split[1];
        return tags;
    }

    private Uri extractSafUriFromStreamUrl(String streamUrl) {
        if (streamUrl == null) return null;
        if (streamUrl.startsWith("content://")) {
            return Uri.parse(streamUrl);
        }
        int qIdx = streamUrl.indexOf('?');
        if (streamUrl.contains("/api/local-folder/stream") && qIdx >= 0) {
            String query = streamUrl.substring(qIdx + 1);
            for (String pair : query.split("&")) {
                int eq = pair.indexOf('=');
                if (eq > 0 && "uri".equals(pair.substring(0, eq))) {
                    try {
                        String raw = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                        if (raw.startsWith("content://")) return Uri.parse(raw);
                    } catch (Throwable ignored) {
                    }
                }
            }
        }
        return null;
    }

    private byte[] readAudioHeaderBytes(String streamUrl) {
        if (streamUrl == null || streamUrl.trim().isEmpty()) return null;
        String trimmed = streamUrl.trim();
        // Read directly via ContentResolver if local SAF URI
        Uri safUri = extractSafUriFromStreamUrl(trimmed);
        if (safUri != null && appContext != null) {
            InputStream in = null;
            try {
                in = appContext.getContentResolver().openInputStream(safUri);
                if (in != null) {
                    return readUpToBytes(in, 262144);
                }
            } catch (Throwable ignored) {
            } finally {
                if (in != null) try { in.close(); } catch (Throwable ignored) {}
            }
            return null;
        }
        if (trimmed.startsWith("file://")) {
            FileInputStream fis = null;
            try {
                File f = new File(Uri.parse(trimmed).getPath());
                if (f.exists() && f.isFile()) {
                    fis = new FileInputStream(f);
                    return readUpToBytes(fis, 262144);
                }
            } catch (Throwable ignored) {
            } finally {
                if (fis != null) try { fis.close(); } catch (Throwable ignored) {}
            }
            return null;
        }
        if (trimmed.startsWith("http://127.0.0.1:") || trimmed.startsWith("https://")) {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(trimmed).openConnection();
                conn.setConnectTimeout(3000);
                conn.setReadTimeout(4500);
                conn.setRequestProperty("Range", "bytes=0-262143");
                conn.setRequestProperty("User-Agent", USER_AGENT);
                int code = conn.getResponseCode();
                if (code >= 200 && code < 300) {
                    InputStream in = conn.getInputStream();
                    return readUpToBytes(in, 262144);
                }
            } catch (Throwable ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        return null;
    }

    private static byte[] readUpToBytes(InputStream in, int maxBytes) {
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream(Math.min(maxBytes, 65536));
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while (total < maxBytes && (n = in.read(buf, 0, Math.min(buf.length, maxBytes - total))) > 0) {
                baos.write(buf, 0, n);
                total += n;
            }
            return baos.toByteArray();
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static int pickPaletteIndex(String artist, String title) {
        String key = normalizeCacheKey(artist, title, "");
        String hash = sha256Hex(key);
        long v = Long.parseLong(hash.substring(0, 8), 16);
        return (int) (Math.abs(v) % PALETTES.length);
    }

    public static Bitmap generateGradientBitmap(String rawTitle, String rawArtist, int sizePx) {
        int size = Math.max(MIN_COVER_SIZE_PX, sizePx);
        String title = (rawTitle == null || rawTitle.trim().isEmpty()) ? "Untitled Track" : rawTitle.trim();
        String artist = (rawArtist == null || rawArtist.trim().isEmpty()) ? "Unknown Artist" : rawArtist.trim();
        int[] pal = PALETTES[pickPaletteIndex(artist, title)];

        Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);

        // Diagonal gradient background
        p.setShader(new LinearGradient(0f, 0f, size, size, pal[0], pal[1], Shader.TileMode.CLAMP));
        canvas.drawRect(0f, 0f, size, size, p);
        p.setShader(null);

        // Soft orbital highlight
        float s = size / 600f;
        p.setShader(new RadialGradient(468f * s, 132f * s, 360f * s,
                Color.argb(95, Color.red(pal[2]), Color.green(pal[2]), Color.blue(pal[2])),
                Color.TRANSPARENT, Shader.TileMode.CLAMP));
        canvas.drawRect(0f, 0f, size, size, p);
        p.setShader(null);

        // Decorative orbital arcs
        Paint ringPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        ringPaint.setStyle(Paint.Style.STROKE);
        ringPaint.setColor(Color.argb(38, 255, 255, 255));
        ringPaint.setStrokeWidth(Math.max(2f, 3f * s));
        canvas.drawCircle(450f * s, 150f * s, 210f * s, ringPaint);
        ringPaint.setColor(Color.argb(72, Color.red(pal[2]), Color.green(pal[2]), Color.blue(pal[2])));
        ringPaint.setStrokeWidth(Math.max(2f, 4f * s));
        canvas.drawCircle(450f * s, 150f * s, 135f * s, ringPaint);

        // Bottom contrast scrim
        p.setShader(new LinearGradient(0f, 240f * s, 0f, size,
                Color.TRANSPARENT, Color.argb(150, 0, 0, 0), Shader.TileMode.CLAMP));
        canvas.drawRect(0f, 240f * s, size, size, p);
        p.setShader(null);

        // Top-left monogram badge
        float pad = 48f * s;
        RectF badgeRect = new RectF(pad, pad, pad + 88f * s, pad + 88f * s);
        Paint badgeFill = new Paint(Paint.ANTI_ALIAS_FLAG);
        badgeFill.setColor(Color.argb(76, 0, 0, 0));
        canvas.drawRoundRect(badgeRect, 22f * s, 22f * s, badgeFill);
        Paint badgeStroke = new Paint(Paint.ANTI_ALIAS_FLAG);
        badgeStroke.setStyle(Paint.Style.STROKE);
        badgeStroke.setColor(Color.argb(58, 255, 255, 255));
        badgeStroke.setStrokeWidth(Math.max(1.5f, 2f * s));
        canvas.drawRoundRect(badgeRect, 22f * s, 22f * s, badgeStroke);

        String initials = buildInitials(title, artist);
        Paint initPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        initPaint.setColor(Color.WHITE);
        initPaint.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));
        initPaint.setTextSize(36f * s);
        initPaint.setTextAlign(Paint.Align.CENTER);
        canvas.drawText(initials, badgeRect.centerX(), badgeRect.centerY() + (12f * s), initPaint);

        // Accent bar
        Paint accentBar = new Paint(Paint.ANTI_ALIAS_FLAG);
        accentBar.setColor(pal[2]);
        canvas.drawRoundRect(new RectF(pad, 308f * s, pad + 56f * s, 314f * s), 3f * s, 3f * s, accentBar);

        // Title lines (up to 2 lines)
        Paint titlePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        titlePaint.setColor(Color.WHITE);
        titlePaint.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD));
        titlePaint.setTextSize(46f * s);
        float maxTextWidth = size - (pad * 2f);
        List<String> titleLines = wrapLinesForPaint(title, titlePaint, maxTextWidth, 2);
        float titleY = titleLines.size() > 1 ? (375f * s) : (418f * s);
        float titleStep = 58f * s;
        for (int i = 0; i < titleLines.size(); i++) {
            canvas.drawText(titleLines.get(i), pad, titleY + (i * titleStep), titlePaint);
        }

        // Artist subtitle
        Paint artistPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        artistPaint.setColor(pal[2]);
        artistPaint.setTypeface(Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL));
        artistPaint.setTextSize(28f * s);
        List<String> artistLines = wrapLinesForPaint(artist, artistPaint, maxTextWidth, 1);
        canvas.drawText(artistLines.get(0), pad, 495f * s, artistPaint);

        return bmp;
    }

    private static String buildInitials(String title, String artist) {
        String c1 = title.isEmpty() ? "" : title.substring(0, 1).toUpperCase(Locale.US);
        String c2 = artist.isEmpty() ? "" : artist.substring(0, 1).toUpperCase(Locale.US);
        String combined = (c1 + c2).replaceAll("[^A-Z0-9]", "");
        return combined.isEmpty() ? "ST" : combined;
    }

    private static List<String> wrapLinesForPaint(String text, Paint paint, float maxWidth, int maxLines) {
        String cleaned = text == null ? "" : text.replaceAll("\\s+", " ").trim();
        if (cleaned.isEmpty()) cleaned = "Untitled";
        String[] words = cleaned.split(" ");
        List<String> lines = new ArrayList<String>();
        StringBuilder current = new StringBuilder();
        for (int i = 0; i < words.length; i++) {
            String w = words[i];
            String candidate = current.length() == 0 ? w : (current + " " + w);
            if (paint.measureText(candidate) <= maxWidth) {
                current.setLength(0);
                current.append(candidate);
            } else {
                if (current.length() > 0) {
                    lines.add(current.toString());
                    if (lines.size() >= maxLines) break;
                    current.setLength(0);
                    current.append(w);
                } else {
                    lines.add(trimToWidth(w, paint, maxWidth, false));
                    if (lines.size() >= maxLines) break;
                }
            }
        }
        if (current.length() > 0 && lines.size() < maxLines) {
            lines.add(trimToWidth(current.toString(), paint, maxWidth, lines.size() == maxLines - 1));
        }
        if (lines.isEmpty()) {
            lines.add(trimToWidth(cleaned, paint, maxWidth, true));
        } else if (lines.size() == maxLines && words.length > 1) {
            String last = lines.get(maxLines - 1);
            if (paint.measureText(last) > maxWidth) {
                lines.set(maxLines - 1, trimToWidth(last, paint, maxWidth, true));
            }
        }
        return lines;
    }

    private static String trimToWidth(String text, Paint paint, float maxWidth, boolean ellipsis) {
        if (paint.measureText(text) <= maxWidth) return text;
        String suffix = ellipsis ? "..." : "";
        int end = text.length();
        while (end > 1 && paint.measureText(text.substring(0, end) + suffix) > maxWidth) {
            end--;
        }
        return text.substring(0, end) + suffix;
    }

    public static int extractDominantColor(Bitmap bmp) {
        if (bmp == null) return Color.rgb(30, 27, 75);
        int w = bmp.getWidth();
        int h = bmp.getHeight();
        if (w <= 0 || h <= 0) return Color.rgb(30, 27, 75);
        long rSum = 0;
        long gSum = 0;
        long bSum = 0;
        long wSum = 0;
        int stepX = Math.max(1, w / 24);
        int stepY = Math.max(1, h / 24);
        for (int y = 0; y < h; y += stepY) {
            for (int x = 0; x < w; x += stepX) {
                int c = bmp.getPixel(x, y);
                int r = Color.red(c);
                int g = Color.green(c);
                int b = Color.blue(c);
                int max = Math.max(r, Math.max(g, b));
                int min = Math.min(r, Math.min(g, b));
                int sat = max - min;
                int weight = 1 + (sat / 16);
                rSum += (long) r * weight;
                gSum += (long) g * weight;
                bSum += (long) b * weight;
                wSum += weight;
            }
        }
        if (wSum <= 0) return Color.rgb(30, 27, 75);
        return Color.rgb((int) (rSum / wSum), (int) (gSum / wSum), (int) (bSum / wSum));
    }

    public static String colorToHex(int color) {
        return String.format(Locale.US, "#%02X%02X%02X",
                Color.red(color), Color.green(color), Color.blue(color));
    }

    /**
     * Strictly non-blocking, RAM-only instant artwork resolver for PlaybackService track transitions.
     * NEVER performs synchronous disk I/O or full-size JPEG decoding on the main thread.
     * Returns RAM-cached cover if available, otherwise a lightweight cached 256x256 placeholder gradient
     * so previous song artwork is replaced immediately and atomically.
     */
    public ResolvedArtwork resolveInstantCachedOrGradient(String title, String artist, String album, String fileName) {
        String cacheKey = normalizeCacheKey(artist, title, fallbackName(fileName, title));
        String hashHex = sha256Hex(cacheKey);
        String[] split = splitEmbeddedArtistTitle(title, artist, album);
        String cleanT = split[0].isEmpty() ? "Untitled Track" : split[0];
        String cleanA = split[1].isEmpty() ? "Unknown Artist" : split[1];

        Bitmap cachedBmp = bitmapCache.get(hashHex);
        if (cachedBmp != null && !cachedBmp.isRecycled()) {
            JSONObject meta = metaMemCache.get(hashHex);
            ResolvedArtwork hit = new ResolvedArtwork();
            hit.cacheKey = cacheKey;
            hit.hashHex = hashHex;
            hit.title = meta != null ? meta.optString("title", cleanT) : cleanT;
            hit.artist = meta != null ? meta.optString("artist", cleanA) : cleanA;
            hit.album = meta != null ? meta.optString("album", album == null ? "" : album) : (album == null ? "" : album);
            hit.tagSource = meta != null ? meta.optString("tagSource", "metadata") : "metadata";
            hit.source = meta != null ? meta.optString("source", "cache") : "cache";
            hit.width = cachedBmp.getWidth();
            hit.height = cachedBmp.getHeight();
            hit.mimeType = "image/jpeg";
            hit.dominantColorHex = meta != null ? meta.optString("dominantColorHex", "#1E1B4B") : colorToHex(extractDominantColor(cachedBmp));
            try {
                hit.dominantColorInt = Color.parseColor(hit.dominantColorHex);
            } catch (Throwable ignored) {
                hit.dominantColorInt = extractDominantColor(cachedBmp);
            }
            hit.fromCache = true;
            hit.bitmap = cachedBmp;
            return hit;
        }

        Bitmap grad = bitmapCache.get("grad256:" + hashHex);
        if (grad == null || grad.isRecycled()) {
            grad = generateGradientBitmap(cleanT, cleanA, 256);
            bitmapCache.put("grad256:" + hashHex, grad);
        }
        int dom = extractDominantColor(grad);
        ResolvedArtwork res = new ResolvedArtwork();
        res.cacheKey = cacheKey;
        res.hashHex = hashHex;
        res.title = cleanT;
        res.artist = cleanA;
        res.album = album == null ? "" : album;
        res.tagSource = "filename";
        res.source = "gradient";
        res.width = grad.getWidth();
        res.height = grad.getHeight();
        res.mimeType = "image/jpeg";
        res.dominantColorInt = dom;
        res.dominantColorHex = colorToHex(dom);
        res.fromCache = false;
        res.bitmap = grad;
        return res;
    }

    /**
     * Full blocking resolution pipeline (default 600px full cover, backwards-compatible).
     */
    public ResolvedArtwork resolveBlocking(String rawTitle, String rawArtist, String rawAlbum, String fileName, String streamUrl) {
        return resolveBlocking(rawTitle, rawArtist, rawAlbum, fileName, streamUrl, MIN_COVER_SIZE_PX, false);
    }

    /**
     * Cache-first, thumbnail-aware blocking resolution pipeline:
     * 1. Check RAM & disk cache FIRST using normalized artist+title BEFORE ever touching remote streams
     * 2. On cache miss in thumbMode (list scrolling), NEVER download 256 KB from remote Google Drive streams
     * 3. Decode bitmaps using BitmapFactory.Options.inSampleSize for requested thumbnail size (128 / 256 / 600)
     * 4. Persist full cover + sized thumbnail variant to disk with 40 MB LRU eviction cap
     */
    public ResolvedArtwork resolveBlocking(
            String rawTitle,
            String rawArtist,
            String rawAlbum,
            String fileName,
            String streamUrl,
            int requestedSizePx,
            boolean thumbMode
    ) {
        statRequests.incrementAndGet();
        final int targetSize = normalizeTargetSize(requestedSizePx);
        final boolean isThumb = thumbMode || targetSize <= 256;

        // Fast-path: check RAM + disk cache BEFORE probing audio stream headers!
        String[] initialSplit = splitEmbeddedArtistTitle(rawTitle, rawArtist, rawAlbum);
        String fastTitle = initialSplit[0];
        String fastArtist = initialSplit[1];
        if ((fastTitle.isEmpty() || fastArtist.isEmpty()) && fileName != null && !fileName.isEmpty()) {
            String[] fnSplit = splitEmbeddedArtistTitle(fileName, fastArtist, rawAlbum);
            if (fastTitle.isEmpty()) fastTitle = fnSplit[0];
            if (fastArtist.isEmpty()) fastArtist = fnSplit[1];
        }
        String initialCacheKey = normalizeCacheKey(fastArtist, fastTitle, fallbackName(fileName, rawTitle));
        String initialHashHex = sha256Hex(initialCacheKey);

        ResolvedArtwork fastHit = tryReadCachedEntrySized(initialHashHex, initialCacheKey, targetSize, !isThumb);
        if (fastHit != null) {
            return fastHit;
        }

        // Only probe audio stream tags on cache miss — and NEVER fetch 256 KB from remote Drive streams for list thumbnails!
        ParsedTags tags;
        boolean isRemoteDrive = streamUrl != null
                && (streamUrl.contains("/api/drive/stream/") || streamUrl.contains("/api/drive/auth-stream/"));
        if (isThumb && isRemoteDrive) {
            statSkippedRemoteProbes.incrementAndGet();
            tags = new ParsedTags();
            tags.title = fastTitle.isEmpty() ? cleanTrackTitle(fallbackName(fileName, rawTitle)) : fastTitle;
            tags.artist = fastArtist.isEmpty() ? "Unknown Artist" : fastArtist;
            tags.album = rawAlbum == null ? "" : rawAlbum;
            tags.tagSource = (rawTitle != null && !rawTitle.trim().isEmpty()) ? "metadata" : "filename";
        } else {
            tags = probeTagsFromSource(streamUrl, rawTitle, rawArtist, rawAlbum, fileName);
        }

        String cacheKey = normalizeCacheKey(tags.artist, tags.title, fileName);
        String hashHex = sha256Hex(cacheKey);

        if (!hashHex.equals(initialHashHex)) {
            ResolvedArtwork quickHit = tryReadCachedEntrySized(hashHex, cacheKey, targetSize, !isThumb);
            if (quickHit != null) {
                quickHit.tagSource = tags.tagSource;
                return quickHit;
            }
        }

        synchronized (lockForKey(hashHex)) {
            ResolvedArtwork doubleCheck = tryReadCachedEntrySized(hashHex, cacheKey, targetSize, !isThumb);
            if (doubleCheck != null) {
                doubleCheck.tagSource = tags.tagSource;
                return doubleCheck;
            }

            statMisses.incrementAndGet();
            byte[] chosenBytes = null;
            Bitmap chosenBitmap = null;
            String chosenSource = "gradient";
            String chosenMime = "image/jpeg";
            int fullW = MIN_COVER_SIZE_PX;
            int fullH = MIN_COVER_SIZE_PX;

            // 1. Embedded cover art >= 600x600
            if (tags.embeddedCoverBytes != null
                    && tags.embeddedWidth >= MIN_COVER_SIZE_PX
                    && tags.embeddedHeight >= MIN_COVER_SIZE_PX) {
                Bitmap decoded = decodeSampledBitmap(tags.embeddedCoverBytes, MIN_COVER_SIZE_PX);
                if (decoded != null) {
                    chosenBytes = tags.embeddedCoverBytes;
                    chosenBitmap = decoded;
                    chosenSource = "embedded";
                    chosenMime = tags.embeddedMime;
                    fullW = tags.embeddedWidth;
                    fullH = tags.embeddedHeight;
                }
            }

            // 2. Real cover lookup: iTunes first, then MusicBrainz (skip slow MusicBrainz hops in list thumbMode)
            if (chosenBitmap == null && !isGenericUntaggedQuery(tags.artist, tags.title)) {
                byte[] itunesBytes = searchItunesCoverArt(tags.title, tags.artist);
                if (itunesBytes != null) {
                    int[] dims = inspectImageBounds(itunesBytes);
                    Bitmap bmp = decodeSampledBitmap(itunesBytes, isThumb ? targetSize : MIN_COVER_SIZE_PX);
                    if (bmp != null && dims != null && dims[0] >= MIN_COVER_SIZE_PX && dims[1] >= MIN_COVER_SIZE_PX) {
                        chosenBytes = itunesBytes;
                        chosenBitmap = bmp;
                        chosenSource = "itunes";
                        chosenMime = detectMime(itunesBytes);
                        fullW = dims[0];
                        fullH = dims[1];
                    }
                }
                if (chosenBitmap == null && !isThumb) {
                    byte[] mbBytes = searchMusicBrainzCoverArt(tags.title, tags.artist);
                    if (mbBytes != null) {
                        int[] dims = inspectImageBounds(mbBytes);
                        Bitmap bmp = decodeSampledBitmap(mbBytes, MIN_COVER_SIZE_PX);
                        if (bmp != null && dims != null && dims[0] >= MIN_COVER_SIZE_PX && dims[1] >= MIN_COVER_SIZE_PX) {
                            chosenBytes = mbBytes;
                            chosenBitmap = bmp;
                            chosenSource = "musicbrainz";
                            chosenMime = detectMime(mbBytes);
                            fullW = dims[0];
                            fullH = dims[1];
                        }
                    }
                }
            }

            // 3. Gradient artwork fallback with title + artist text (never empty)
            if (chosenBitmap == null) {
                chosenBitmap = generateGradientBitmap(tags.title, tags.artist, isThumb ? Math.max(256, targetSize) : MIN_COVER_SIZE_PX);
                ByteArrayOutputStream baos = new ByteArrayOutputStream(24 * 1024);
                chosenBitmap.compress(Bitmap.CompressFormat.JPEG, 88, baos);
                chosenBytes = baos.toByteArray();
                chosenSource = "gradient";
                chosenMime = "image/jpeg";
                fullW = chosenBitmap.getWidth();
                fullH = chosenBitmap.getHeight();
            }

            int dom = extractDominantColor(chosenBitmap);
            String domHex = colorToHex(dom);
            if (!isThumb) {
                bitmapCache.put(hashHex, chosenBitmap);
            }

            ResolvedArtwork rec = new ResolvedArtwork();
            rec.cacheKey = cacheKey;
            rec.hashHex = hashHex;
            rec.title = tags.title;
            rec.artist = tags.artist;
            rec.album = tags.album;
            rec.tagSource = tags.tagSource;
            rec.source = chosenSource;
            rec.width = fullW;
            rec.height = fullH;
            rec.mimeType = chosenMime;
            rec.dominantColorInt = dom;
            rec.dominantColorHex = domHex;
            rec.fromCache = false;
            rec.bitmap = chosenBitmap;
            rec.imageBytes = chosenBytes;

            writeDiskCache(rec);

            // If caller requested a smaller thumbnail (128 or 256), return/cache the compact thumbnail bytes
            if (targetSize < MIN_COVER_SIZE_PX) {
                byte[] thumbBytes = buildAndCacheThumbBytes(hashHex, chosenBytes, targetSize);
                if (thumbBytes != null && thumbBytes.length >= 64) {
                    statThumbsServed.incrementAndGet();
                    rec.imageBytes = thumbBytes;
                    rec.mimeType = "image/jpeg";
                    rec.width = targetSize;
                    rec.height = targetSize;
                }
            }
            return rec;
        }
    }

    private ResolvedArtwork tryReadCachedEntry(String hashHex, String cacheKey) {
        return tryReadCachedEntrySized(hashHex, cacheKey, MIN_COVER_SIZE_PX, true);
    }

    private ResolvedArtwork tryReadCachedEntrySized(
            String hashHex,
            String cacheKey,
            int targetSize,
            boolean needBitmap
    ) {
        try {
            JSONObject meta = metaMemCache.get(hashHex);
            boolean metaFromRam = (meta != null);
            if (meta == null) {
                File metaFile = new File(cacheDir, hashHex + ".json");
                if (!metaFile.exists()) return null;
                byte[] metaRaw = readAllFile(metaFile);
                if (metaRaw == null || metaRaw.length == 0) return null;
                meta = new JSONObject(new String(metaRaw, StandardCharsets.UTF_8));
                metaMemCache.put(hashHex, meta);
            }

            // Fast thumbnail path (128px / 256px) — zero full-size 600px decode!
            if (targetSize < MIN_COVER_SIZE_PX && !needBitmap) {
                String thumbKey = hashHex + "_" + targetSize;
                byte[] ramThumb = encodedThumbCache.get(thumbKey);
                if (ramThumb != null && ramThumb.length >= 64) {
                    statRamHits.incrementAndGet();
                    statThumbsServed.incrementAndGet();
                    return buildResolvedFromMeta(meta, hashHex, cacheKey, null, ramThumb, "image/jpeg", targetSize, targetSize);
                }
                File thumbFile = new File(cacheDir, thumbKey + ".jpg");
                if (thumbFile.exists() && thumbFile.length() >= 64) {
                    byte[] diskThumb = readAllFile(thumbFile);
                    if (diskThumb != null && diskThumb.length >= 64) {
                        encodedThumbCache.put(thumbKey, diskThumb);
                        statDiskHits.incrementAndGet();
                        statThumbsServed.incrementAndGet();
                        return buildResolvedFromMeta(meta, hashHex, cacheKey, null, diskThumb, "image/jpeg", targetSize, targetSize);
                    }
                }
                // Full image exists on disk -> downsample with inSampleSize once and cache thumb
                String imgName = meta.optString("imageFile", "");
                if (imgName.isEmpty()) return null;
                File imgFile = new File(cacheDir, imgName);
                if (!imgFile.exists() || imgFile.length() < 64) return null;
                byte[] fullBytes = readAllFile(imgFile);
                if (fullBytes == null || fullBytes.length < 64) return null;
                byte[] generatedThumb = buildAndCacheThumbBytes(hashHex, fullBytes, targetSize);
                if (generatedThumb != null && generatedThumb.length >= 64) {
                    statDiskHits.incrementAndGet();
                    statThumbsServed.incrementAndGet();
                    return buildResolvedFromMeta(meta, hashHex, cacheKey, null, generatedThumb, "image/jpeg", targetSize, targetSize);
                }
            }

            // Full cover path (600px or notification bitmap needed)
            String imgName = meta.optString("imageFile", "");
            if (imgName.isEmpty()) return null;
            File imgFile = new File(cacheDir, imgName);
            if (!imgFile.exists() || imgFile.length() < 64) return null;
            byte[] imgBytes = readAllFile(imgFile);
            if (imgBytes == null || imgBytes.length < 64) return null;

            Bitmap bmp = null;
            if (needBitmap) {
                bmp = bitmapCache.get(hashHex);
                if (bmp == null || bmp.isRecycled()) {
                    bmp = decodeSampledBitmap(imgBytes, targetSize);
                    if (bmp == null) return null;
                    bitmapCache.put(hashHex, bmp);
                    statDiskHits.incrementAndGet();
                } else if (metaFromRam) {
                    statRamHits.incrementAndGet();
                } else {
                    statDiskHits.incrementAndGet();
                }
            } else {
                statDiskHits.incrementAndGet();
            }

            int w = bmp != null ? bmp.getWidth() : meta.optInt("width", MIN_COVER_SIZE_PX);
            int h = bmp != null ? bmp.getHeight() : meta.optInt("height", MIN_COVER_SIZE_PX);
            return buildResolvedFromMeta(
                    meta,
                    hashHex,
                    cacheKey,
                    bmp,
                    imgBytes,
                    meta.optString("mimeType", "image/jpeg"),
                    w,
                    h
            );
        } catch (Throwable ignored) {
            return null;
        }
    }

    private ResolvedArtwork buildResolvedFromMeta(
            JSONObject meta,
            String hashHex,
            String cacheKey,
            Bitmap bmp,
            byte[] imgBytes,
            String mimeType,
            int w,
            int h
    ) {
        ResolvedArtwork rec = new ResolvedArtwork();
        rec.cacheKey = cacheKey;
        rec.hashHex = hashHex;
        rec.title = meta.optString("title", "Untitled Track");
        rec.artist = meta.optString("artist", "Unknown Artist");
        rec.album = meta.optString("album", "");
        rec.tagSource = meta.optString("tagSource", "filename");
        rec.source = meta.optString("source", "gradient");
        rec.width = w;
        rec.height = h;
        rec.mimeType = mimeType;
        rec.dominantColorHex = meta.optString("dominantColorHex", "#1E1B4B");
        try {
            rec.dominantColorInt = Color.parseColor(rec.dominantColorHex);
        } catch (Throwable ignored) {
            rec.dominantColorInt = bmp != null ? extractDominantColor(bmp) : 0xFF1E1B4B;
        }
        rec.fromCache = true;
        rec.bitmap = bmp;
        rec.imageBytes = imgBytes;
        return rec;
    }

    /**
     * Decode image bytes using BitmapFactory.Options.inSampleSize so Android never allocates
     * a full-resolution 1000x1000 ARGB_8888 bitmap just to build a 128px list thumbnail.
     */
    private static Bitmap decodeSampledBitmap(byte[] bytes, int targetMaxPx) {
        if (bytes == null || bytes.length == 0) return null;
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            int srcW = bounds.outWidth;
            int srcH = bounds.outHeight;
            if (srcW <= 0 || srcH <= 0) return null;

            int inSample = 1;
            int req = Math.max(64, targetMaxPx);
            while ((srcW / (inSample * 2)) >= req && (srcH / (inSample * 2)) >= req) {
                inSample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = inSample;
            opts.inPreferredConfig = targetMaxPx <= 256 ? Bitmap.Config.RGB_565 : Bitmap.Config.ARGB_8888;
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
        } catch (Throwable ignored) {
            return null;
        }
    }

    private byte[] buildAndCacheThumbBytes(String hashHex, byte[] sourceBytes, int targetSize) {
        String thumbKey = hashHex + "_" + targetSize;
        byte[] existing = encodedThumbCache.get(thumbKey);
        if (existing != null && existing.length >= 64) {
            return existing;
        }
        Bitmap sampled = null;
        Bitmap scaled = null;
        try {
            sampled = decodeSampledBitmap(sourceBytes, targetSize);
            if (sampled == null) return null;
            if (sampled.getWidth() == targetSize && sampled.getHeight() == targetSize) {
                scaled = sampled;
            } else {
                scaled = Bitmap.createScaledBitmap(sampled, targetSize, targetSize, true);
            }
            ByteArrayOutputStream baos = new ByteArrayOutputStream(8192);
            scaled.compress(Bitmap.CompressFormat.JPEG, 82, baos);
            byte[] out = baos.toByteArray();
            if (out.length >= 64) {
                encodedThumbCache.put(thumbKey, out);
                File tmp = new File(cacheDir, thumbKey + ".jpg.tmp");
                File dst = new File(cacheDir, thumbKey + ".jpg");
                FileOutputStream fos = null;
                try {
                    fos = new FileOutputStream(tmp);
                    fos.write(out);
                    fos.close();
                    fos = null;
                    //noinspection ResultOfMethodCallIgnored
                    tmp.renameTo(dst);
                } catch (Throwable ignored) {
                    if (fos != null) try { fos.close(); } catch (Throwable ignored2) {}
                }
                return out;
            }
        } catch (Throwable ignored) {
        } finally {
            if (scaled != null && scaled != sampled && !scaled.isRecycled()) {
                scaled.recycle();
            }
            if (sampled != null && !sampled.isRecycled()) {
                sampled.recycle();
            }
        }
        return null;
    }

    private void pruneDiskCacheIfNeeded() {
        long now = System.currentTimeMillis();
        if (now - lastDiskPruneMs < 60_000L) return;
        lastDiskPruneMs = now;
        try {
            File[] files = cacheDir.listFiles();
            if (files == null || files.length == 0) return;
            long total = 0L;
            for (File f : files) {
                if (f.isFile()) total += f.length();
            }
            if (total <= MAX_DISK_CACHE_BYTES) return;
            Arrays.sort(files, new Comparator<File>() {
                @Override
                public int compare(File a, File b) {
                    long diff = a.lastModified() - b.lastModified();
                    return diff < 0 ? -1 : (diff > 0 ? 1 : 0);
                }
            });
            long target = (long) (MAX_DISK_CACHE_BYTES * 0.8);
            for (File f : files) {
                if (total <= target) break;
                if (f.isFile()) {
                    long len = f.length();
                    if (f.delete()) {
                        total -= len;
                    }
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private void writeDiskCache(ResolvedArtwork rec) {
        try {
            String ext = rec.mimeType.contains("png") ? "png" : "jpg";
            String imgName = rec.hashHex + "." + ext;
            File tmpImg = new File(cacheDir, imgName + ".tmp");
            File dstImg = new File(cacheDir, imgName);
            FileOutputStream fos = new FileOutputStream(tmpImg);
            fos.write(rec.imageBytes);
            fos.close();
            //noinspection ResultOfMethodCallIgnored
            tmpImg.renameTo(dstImg);

            JSONObject meta = new JSONObject();
            meta.put("cacheKey", rec.cacheKey);
            meta.put("hashHex", rec.hashHex);
            meta.put("title", rec.title);
            meta.put("artist", rec.artist);
            meta.put("album", rec.album);
            meta.put("tagSource", rec.tagSource);
            meta.put("source", rec.source);
            meta.put("width", rec.width);
            meta.put("height", rec.height);
            meta.put("mimeType", rec.mimeType);
            meta.put("imageFile", imgName);
            meta.put("dominantColorHex", rec.dominantColorHex);
            meta.put("updatedAtMs", System.currentTimeMillis());
            metaMemCache.put(rec.hashHex, meta);

            File tmpMeta = new File(cacheDir, rec.hashHex + ".json.tmp");
            File dstMeta = new File(cacheDir, rec.hashHex + ".json");
            FileOutputStream mfos = new FileOutputStream(tmpMeta);
            mfos.write(meta.toString().getBytes(StandardCharsets.UTF_8));
            mfos.close();
            //noinspection ResultOfMethodCallIgnored
            tmpMeta.renameTo(dstMeta);
            pruneDiskCacheIfNeeded();
        } catch (Throwable ignored) {
        }
    }

    private byte[] searchItunesCoverArt(String title, String artist) {
        String cleanA = cleanArtistName(artist, "");
        String[] queries = cleanA.isEmpty() ? new String[]{title} : new String[]{cleanA + " " + title, title};
        for (String q : queries) {
            try {
                String url = "https://itunes.apple.com/search?term="
                        + URLEncoder.encode(q, "UTF-8") + "&media=music&entity=song&limit=8";
                String jsonStr = httpGetString(url, 6000);
                if (jsonStr == null || jsonStr.isEmpty()) continue;
                JSONObject root = new JSONObject(jsonStr);
                JSONArray arr = root.optJSONArray("results");
                if (arr == null) continue;
                int bestScore = -1;
                String bestUrl = null;
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject item = arr.optJSONObject(i);
                    if (item == null) continue;
                    String rawArt = item.optString("artworkUrl100", item.optString("artworkUrl60", ""));
                    String tName = item.optString("trackName", "");
                    String aName = item.optString("artistName", "");
                    if (rawArt.isEmpty() || tName.isEmpty()) continue;
                    int sc = scoreArtworkCandidate(tName, aName, title, cleanA);
                    if (sc >= 65 && sc > bestScore) {
                        bestScore = sc;
                        bestUrl = rawArt;
                    }
                }
                if (bestUrl != null) {
                    String hi600 = ITUNES_DIM_RE.matcher(bestUrl).replaceAll("/600x600bb.$1");
                    byte[] img = downloadValidHiResImage(hi600, MIN_COVER_SIZE_PX);
                    if (img != null) return img;
                    String hi1000 = ITUNES_DIM_RE.matcher(bestUrl).replaceAll("/1000x1000bb.$1");
                    if (!hi1000.equals(hi600)) {
                        img = downloadValidHiResImage(hi1000, MIN_COVER_SIZE_PX);
                        if (img != null) return img;
                    }
                }
            } catch (Throwable ignored) {
            }
        }
        return null;
    }

    private byte[] searchMusicBrainzCoverArt(String title, String artist) {
        try {
            String cleanA = cleanArtistName(artist, "");
            String safeT = title.replace("\"", "").trim();
            String safeA = cleanA.replace("\"", "").trim();
            String lucene = safeA.isEmpty()
                    ? ("recording:\"" + safeT + "\"")
                    : ("recording:\"" + safeT + "\" AND artist:\"" + safeA + "\"");
            String mbUrl = "https://musicbrainz.org/ws/2/recording/?query="
                    + URLEncoder.encode(lucene, "UTF-8") + "&fmt=json&limit=5";
            String jsonStr = httpGetString(mbUrl, 7000);
            if (jsonStr == null || jsonStr.isEmpty()) return null;
            JSONObject root = new JSONObject(jsonStr);
            JSONArray recs = root.optJSONArray("recordings");
            if (recs == null) return null;

            List<String> releaseIds = new ArrayList<String>();
            Set<String> seen = new HashSet<String>();
            for (int i = 0; i < recs.length(); i++) {
                JSONObject rec = recs.optJSONObject(i);
                if (rec == null) continue;
                String recTitle = rec.optString("title", "");
                StringBuilder recArtistSb = new StringBuilder();
                JSONArray ac = rec.optJSONArray("artist-credit");
                if (ac != null) {
                    for (int j = 0; j < ac.length(); j++) {
                        JSONObject aObj = ac.optJSONObject(j);
                        if (aObj != null) {
                            String n = aObj.optString("name", "");
                            if (!n.isEmpty()) {
                                if (recArtistSb.length() > 0) recArtistSb.append(' ');
                                recArtistSb.append(n);
                            }
                        }
                    }
                }
                if (scoreArtworkCandidate(recTitle, recArtistSb.toString(), title, cleanA) < 65) {
                    continue;
                }
                JSONArray releases = rec.optJSONArray("releases");
                if (releases == null) continue;
                for (int r = 0; r < releases.length(); r++) {
                    JSONObject rel = releases.optJSONObject(r);
                    String id = rel != null ? rel.optString("id", "") : "";
                    if (!id.isEmpty() && !seen.contains(id)) {
                        seen.add(id);
                        releaseIds.add(id);
                    }
                }
            }

            int limit = Math.min(4, releaseIds.size());
            for (int i = 0; i < limit; i++) {
                String mbid = releaseIds.get(i);
                String caaJsonStr = httpGetString("https://coverartarchive.org/release/" + URLEncoder.encode(mbid, "UTF-8"), 7000);
                if (caaJsonStr != null && caaJsonStr.trim().startsWith("{")) {
                    JSONObject caa = new JSONObject(caaJsonStr);
                    JSONArray imgs = caa.optJSONArray("images");
                    if (imgs != null && imgs.length() > 0) {
                        JSONObject chosen = imgs.optJSONObject(0);
                        for (int k = 0; k < imgs.length(); k++) {
                            JSONObject cand = imgs.optJSONObject(k);
                            if (cand != null && cand.optBoolean("front", false)) {
                                chosen = cand;
                                break;
                            }
                        }
                        if (chosen != null) {
                            JSONObject thumbs = chosen.optJSONObject("thumbnails");
                            String u1200 = thumbs != null ? thumbs.optString("1200", "") : "";
                            String uFull = chosen.optString("image", "");
                            if (!u1200.isEmpty()) {
                                byte[] img = downloadValidHiResImage(u1200, MIN_COVER_SIZE_PX);
                                if (img != null) return img;
                            }
                            if (!uFull.isEmpty()) {
                                byte[] img = downloadValidHiResImage(uFull, MIN_COVER_SIZE_PX);
                                if (img != null) return img;
                            }
                        }
                    }
                }
                byte[] direct = downloadValidHiResImage(
                        "https://coverartarchive.org/release/" + URLEncoder.encode(mbid, "UTF-8") + "/front-1200",
                        MIN_COVER_SIZE_PX);
                if (direct != null) return direct;
            }
        } catch (Throwable ignored) {
        }
        return null;
    }

    private static byte[] downloadValidHiResImage(String rawUrl, int minPx) {
        byte[] bytes = httpGetBytesFollowRedirects(rawUrl, 8000, 3 * 1024 * 1024);
        if (bytes == null || bytes.length < 256) return null;
        int[] dims = inspectImageBounds(bytes);
        if (dims == null || dims[0] < minPx || dims[1] < minPx) return null;
        return bytes;
    }

    private static String httpGetString(String urlStr, int timeoutMs) {
        byte[] bytes = httpGetBytesFollowRedirects(urlStr, timeoutMs, 1024 * 1024);
        if (bytes == null) return null;
        return new String(bytes, StandardCharsets.UTF_8);
    }

    private static byte[] httpGetBytesFollowRedirects(String urlStr, int timeoutMs, int maxBytes) {
        String current = urlStr;
        for (int hops = 0; hops < 5; hops++) {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(current).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(timeoutMs);
                conn.setReadTimeout(timeoutMs);
                conn.setRequestProperty("User-Agent", USER_AGENT);
                conn.setRequestProperty("Accept", "application/json,image/*,*/*;q=0.8");
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.isEmpty()) return null;
                    current = new URL(new URL(current), loc).toString();
                    continue;
                }
                if (code < 200 || code >= 300) return null;
                InputStream in = conn.getInputStream();
                return readUpToBytes(in, maxBytes);
            } catch (Throwable ignored) {
                return null;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        return null;
    }

    private static String detectMime(byte[] bytes) {
        if (bytes != null && bytes.length >= 4 && (bytes[0] & 0xFF) == 0x89 && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G') {
            return "image/png";
        }
        return "image/jpeg";
    }

    private static byte[] readAllFile(File f) {
        FileInputStream fis = null;
        try {
            fis = new FileInputStream(f);
            ByteArrayOutputStream baos = new ByteArrayOutputStream((int) Math.min(f.length(), 2 * 1024 * 1024));
            byte[] buf = new byte[8192];
            int n;
            while ((n = fis.read(buf)) > 0) {
                baos.write(buf, 0, n);
            }
            return baos.toByteArray();
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (fis != null) try { fis.close(); } catch (Throwable ignored) {}
        }
    }

    private static String fallbackName(String fileName, String title) {
        return (fileName != null && !fileName.isEmpty()) ? fileName : (title == null ? "" : title);
    }
}
