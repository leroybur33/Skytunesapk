package app.skytunes.android;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaDescription;
import android.media.MediaMetadata;
import android.media.MediaPlayer;
import android.media.audiofx.Equalizer;
import android.media.browse.MediaBrowser;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.service.media.MediaBrowserService;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class PlaybackService extends MediaBrowserService {
    private static final String TAG = "SkytunesPlayback";

    public static final String ACTION_INIT = "app.skytunes.android.ACTION_INIT";
    public static final String ACTION_WATCHDOG_PING = "app.skytunes.android.ACTION_WATCHDOG_PING";
    public static final String ACTION_PLAY = "app.skytunes.android.ACTION_PLAY";
    public static final String ACTION_PAUSE = "app.skytunes.android.ACTION_PAUSE";
    public static final String ACTION_TOGGLE_PLAY = "app.skytunes.android.ACTION_TOGGLE_PLAY";
    public static final String ACTION_NEXT = "app.skytunes.android.ACTION_NEXT";
    public static final String ACTION_PREV = "app.skytunes.android.ACTION_PREV";
    public static final String ACTION_FF_15S = "app.skytunes.android.ACTION_FF_15S";
    public static final String ACTION_REW_15S = "app.skytunes.android.ACTION_REW_15S";
    public static final String ACTION_STOP = "app.skytunes.android.ACTION_STOP";
    public static final String ACTION_PLAY_QUEUE_FILE = "app.skytunes.android.ACTION_PLAY_QUEUE_FILE";
    public static final String ACTION_UPDATE_QUEUE_ONLY = "app.skytunes.android.ACTION_UPDATE_QUEUE_ONLY";
    public static final String ACTION_NATIVE_CONTROL = "app.skytunes.android.ACTION_NATIVE_CONTROL";
    public static final String ACTION_UPDATE_SETTINGS = "app.skytunes.android.ACTION_UPDATE_SETTINGS";
    public static final String ACTION_SET_NORMALIZATION = "app.skytunes.android.ACTION_SET_NORMALIZATION";
    public static final String ACTION_SET_SLEEP_TIMER = "app.skytunes.android.ACTION_SET_SLEEP_TIMER";
    public static final String ACTION_UPDATE_FAVORITE = "app.skytunes.android.ACTION_UPDATE_FAVORITE";
    public static final String ACTION_TOGGLE_FAVORITE = "app.skytunes.android.ACTION_TOGGLE_FAVORITE";
    public static final String ACTION_SYNC_WEB_STATE = "app.skytunes.android.ACTION_SYNC_WEB_STATE";
    public static final String ACTION_REQUEST_SYNC = "app.skytunes.android.ACTION_REQUEST_SYNC";

    public static final String BROADCAST_NATIVE_SNAPSHOT = "app.skytunes.android.BROADCAST_NATIVE_SNAPSHOT";
    public static final String BROADCAST_MEDIA_ACTION = "app.skytunes.android.BROADCAST_MEDIA_ACTION";
    public static final String EXTRA_SNAPSHOT_JSON = "snapshotJson";
    public static final String EXTRA_ACTION_NAME = "actionName";
    public static final String EXTRA_ACTION_VALUE_MS = "valueMs";
    public static final String EXTRA_CONTROL_ACTION = "controlAction";
    public static final String EXTRA_CONTROL_VALUE_MS = "controlValueMs";
    public static final String EXTRA_QUEUE_FILE = "queueFile";
    public static final String EXTRA_CROSSFADE_SEC = "crossfadeSec";
    public static final String EXTRA_SHUFFLE = "shuffle";
    public static final String EXTRA_SHUFFLE_MODE = "shuffleMode";
    public static final String EXTRA_REPEAT = "repeat";
    public static final String EXTRA_EQ_ENABLED = "eqEnabled";
    public static final String EXTRA_EQ_GAINS_JSON = "eqGainsJson";
    public static final String EXTRA_NORMALIZATION_ENABLED = "normalizationEnabled";
    public static final String EXTRA_SLEEP_MODE = "sleepMode";
    public static final String EXTRA_SLEEP_DURATION_MS = "sleepDurationMs";
    public static final String EXTRA_SLEEP_FADE_OUT = "sleepFadeOut";
    public static final String EXTRA_IS_FAVORITE = "isFavorite";

    private static final String MEDIA_ROOT_ID = "skytunes_root";
    private static final String MEDIA_CAT_QUEUE = "cat_queue";
    private static final String MEDIA_CAT_ALL = "cat_all";
    private static final int NOTIFICATION_ID = 1001;
    private static final String CHANNEL_ID = "skytunes_playback_v2";
    private static final String AUDIO_STATE_FILE = "skytunes_native_audio_state.json";
    private static final int[] EQ_BAND_FREQS = {31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000};
    private static final long[] RETRY_BACKOFF_MS = {500L, 1000L, 1800L, 3000L, 4500L, 6000L, 8000L, 10000L, 12000L, 15000L, 15000L, 15000L};

    public interface MediaActionListener {
        void onMediaAction(String action, long valueMs);
    }

    public interface NativeSyncListener {
        void onNativeStateChanged(String snapshotJson);
    }

    private static final class NativeTrackItem {
        String id;
        String title;
        String artist;
        String album;
        String streamUrl;
        String artworkUrl;
        double durationSec;
    }

    private static volatile PlaybackService instance;
    private static volatile MediaActionListener actionListener;
    private static volatile NativeSyncListener nativeSyncListener;
    private static volatile int localServerPort = SkytunesLocalServer.DEFAULT_PORT;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService stateIoPool = Executors.newSingleThreadExecutor();
    private final Random random = new Random();

    private SkytunesLocalServer localServer;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private AudioManager audioManager;
    private MediaSession mediaSession;
    private Bitmap defaultArtwork;
    private Bitmap currentArtwork;
    private String currentArtworkUrl = "";

    // Native dual-deck MediaPlayer engine
    private final List<NativeTrackItem> queue = new ArrayList<NativeTrackItem>();
    private int queueIndex = -1;
    private MediaPlayer playerA;
    private MediaPlayer playerB;
    private Equalizer equalizer;
    private Object loudnessEnhancer;
    private int equalizerSessionId = -1;
    private int loudnessSessionId = -1;
    private char activeDeck = 'A';
    private boolean playerAPrepared = false;
    private boolean playerBPrepared = false;
    private long playSessionSeq = 0L;
    private int streamRetryCount = 0;
    private int midStreamDropRetries = 0;
    private boolean pendingNetworkRecovery = false;
    private long pendingSeekAfterPrepareMs = 0L;

    // Crossfade, EQ, Normalization & Sleep Timer settings
    private boolean isCrossfading = false;
    private long crossfadeStartedAtMs = 0L;
    private long crossfadeDurationMs = 0L;
    private char outgoingDeck = 0;
    private int crossfadeSeconds = 0;
    private boolean shuffleEnabled = false;
    private String shuffleMode = "off"; // "off" | "shuffle" | "smart"
    private String repeatMode = "all"; // "off" | "all" | "one"
    private boolean eqEnabled = false;
    private boolean normalizationEnabled = true;
    private final float[] eqGains = new float[10];
    private final Set<String> playedIdsInCycle = new HashSet<String>();
    private final List<String> recentTrackIds = new ArrayList<String>();
    private final List<Integer> shuffleHistoryIndices = new ArrayList<Integer>();

    private String sleepMode = "off"; // "off" | "duration" | "end-of-song"
    private long sleepEndsAtMs = 0L;
    private int sleepDurationMin = 0;
    private boolean sleepFadeOut = true;
    private float sleepFadeFactor = 1.0f;
    private boolean currentIsFavorite = false;

    // Live playback state
    private boolean nativeEngineActive = false;
    private String currentTrackId = "";
    private String currentTitle = "Skytunes Audio Deck";
    private String currentArtist = "Ready to stream";
    private String currentAlbum = "Skytunes";
    private boolean currentIsPlaying = false;
    private boolean currentIsBuffering = false;
    private String playbackError = "";
    private long currentPositionMs = 0L;
    private long currentDurationMs = 0L;
    private float masterVolume = 0.85f;
    private boolean isMuted = false;

    private long lastSyncElapsedMs = 0L;
    private long lastPersistElapsedMs = 0L;
    private long lastProgressValueMs = -1L;
    private long lastProgressAdvancedAtMs = 0L;
    private boolean notificationPosted = false;
    private volatile boolean explicitlyStopped = false;
    private boolean hasAudioFocus = false;
    private boolean pausedByTransientFocusLoss = false;
    private float focusDuckFactor = 1.0f;
    private Object audioFocusRequestObj = null;

    private final Runnable tickerRunnable = new Runnable() {
        @Override
        public void run() {
            if (nativeEngineActive) {
                onNativeTick();
                mainHandler.postDelayed(this, isCrossfading ? 80L : 450L);
            }
        }
    };

    private final Runnable watchdogRunnable = new Runnable() {
        @Override
        public void run() {
            runHealthWatchdog();
            mainHandler.postDelayed(this, currentIsPlaying ? 2500L : 5000L);
        }
    };

    private final AudioManager.OnAudioFocusChangeListener audioFocusListener =
            new AudioManager.OnAudioFocusChangeListener() {
                @Override
                public void onAudioFocusChange(int focusChange) {
                    if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
                        hasAudioFocus = false;
                        focusDuckFactor = 1.0f;
                        pausedByTransientFocusLoss = false;
                        if (currentIsPlaying) {
                            handleTransportPause();
                        }
                    } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                        focusDuckFactor = 1.0f;
                        if (currentIsPlaying) {
                            pausedByTransientFocusLoss = true;
                            handleTransportPause();
                        }
                    } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                        focusDuckFactor = 0.30f;
                        applyDeckVolumes();
                    } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                        hasAudioFocus = true;
                        focusDuckFactor = 1.0f;
                        if (pausedByTransientFocusLoss) {
                            pausedByTransientFocusLoss = false;
                            handleTransportPlay();
                        } else {
                            applyDeckVolumes();
                        }
                    }
                }
            };

    private final BroadcastReceiver noisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent != null && AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                if (currentIsPlaying) {
                    handleTransportPause();
                }
            }
        }
    };

    private final BroadcastReceiver connectivityReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (!explicitlyStopped && isNetworkConnected() && nativeEngineActive
                    && queueIndex >= 0 && queueIndex < queue.size()
                    && (pendingNetworkRecovery || (!currentIsPlaying && !playbackError.isEmpty()))) {
                pendingNetworkRecovery = false;
                streamRetryCount = 0;
                midStreamDropRetries = 0;
                final NativeTrackItem track = queue.get(queueIndex);
                final long resumePos = currentPositionMs;
                final long seq = playSessionSeq;
                retryStreamTrack(activeDeck, track, resumePos, seq);
            }
        }
    };

    public static void setMediaActionListener(MediaActionListener listener) {
        actionListener = listener;
    }

    public static void setNativeSyncListener(NativeSyncListener listener) {
        nativeSyncListener = listener;
        PlaybackService svc = instance;
        if (svc != null && listener != null) {
            svc.emitNativeSnapshot();
        }
    }

    public static void dismissFromReceiver() {
        final PlaybackService svc = instance;
        if (svc != null) {
            svc.mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    svc.stopPlaybackAndDismissNotification();
                }
            });
        }
    }

    public static void setLocalServerPort(int port) {
        if (port > 0) localServerPort = port;
    }

    public static void updateState(String title, String artist, String album,
                                   boolean isPlaying, long positionMs, long durationMs,
                                   String artworkUrl) {
        PlaybackService svc = instance;
        if (svc != null && !svc.nativeEngineActive) {
            svc.applyWebPlaybackState(title, artist, album, isPlaying, positionMs, durationMs, artworkUrl);
        }
    }

    public static void playQueue(final String queueJson, final int startIndex, final int crossfadeSec,
                                 final boolean shuffle, final String repeat, final boolean eqOn,
                                 final String eqGainsJson) {
        playQueue(queueJson, startIndex, crossfadeSec, shuffle ? "shuffle" : "off", repeat, eqOn, eqGainsJson);
    }

    public static void playQueue(final String queueJson, final int startIndex, final int crossfadeSec,
                                 final String shufMode, final String repeat, final boolean eqOn,
                                 final String eqGainsJson) {
        PlaybackService svc = instance;
        if (svc != null) {
            svc.mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    svc.handlePlayQueue(queueJson, startIndex, crossfadeSec, shufMode, repeat, eqOn, eqGainsJson, 0L, true);
                }
            });
        }
    }

    public static void control(final String action, final long valueMs) {
        PlaybackService svc = instance;
        if (svc != null) {
            svc.mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    svc.handleNativeControl(action, valueMs);
                }
            });
        }
    }

    public static void requestStateSync() {
        final PlaybackService svc = instance;
        if (svc != null) {
            svc.mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    svc.emitNativeSnapshot();
                }
            });
        }
    }

    public static void updateSettings(final int crossfadeSec, final boolean shuffle, final String repeat,
                                      final boolean eqOn, final String eqGainsJson) {
        updateSettings(crossfadeSec, shuffle ? "shuffle" : "off", repeat, eqOn, eqGainsJson);
    }

    public static void updateSettings(final int crossfadeSec, final String shufMode, final String repeat,
                                      final boolean eqOn, final String eqGainsJson) {
        PlaybackService svc = instance;
        if (svc != null) {
            svc.mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    svc.applySettings(crossfadeSec, shufMode, repeat, eqOn, eqGainsJson);
                }
            });
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;

        ensureLocalServerRunning();

        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "skytunes:AudioWakeLock");
            wakeLock.setReferenceCounted(false);
        }

        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wm != null) {
            wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "skytunes:WifiLock");
            wifiLock.setReferenceCounted(false);
        }

        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        defaultArtwork = loadDefaultArtwork();

        initMediaSession();
        registerSystemReceiverCompat(noisyReceiver, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
        registerSystemReceiverCompat(connectivityReceiver, new IntentFilter(ConnectivityManager.CONNECTIVITY_ACTION));

        restorePersistedAudioState();
        mainHandler.postDelayed(watchdogRunnable, 2500L);
    }

    private void registerSystemReceiverCompat(BroadcastReceiver receiver, IntentFilter filter) {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                Method m = Context.class.getMethod(
                        "registerReceiver", BroadcastReceiver.class, IntentFilter.class, int.class);
                // 2 = RECEIVER_EXPORTED (needed for system broadcasts)
                m.invoke(this, receiver, filter, 2);
                return;
            } catch (Throwable ignored) {
            }
        }
        registerReceiver(receiver, filter);
    }

    private synchronized void ensureLocalServerRunning() {
        if (localServer != null && localServer.isRunning()) {
            return;
        }
        try {
            localServer = new SkytunesLocalServer(this, getAssets(), AppConfig.REMOTE_API_BASE);
            localServer.start();
            localServerPort = localServer.getPort();
            SkytunesApp.saveServerPort(this, localServerPort);
        } catch (Throwable t) {
            Log.e(TAG, "Failed to start Skytunes local server in :audio", t);
        }
    }

    @Override
    public BrowserRoot onGetRoot(String clientPackageName, int clientUid, Bundle rootHints) {
        return new BrowserRoot(MEDIA_ROOT_ID, null);
    }

    @Override
    public void onLoadChildren(String parentId, Result<List<MediaBrowser.MediaItem>> result) {
        List<MediaBrowser.MediaItem> items = new ArrayList<MediaBrowser.MediaItem>();
        Bitmap art = currentArtwork != null ? currentArtwork : defaultArtwork;
        if (MEDIA_ROOT_ID.equals(parentId)) {
            MediaDescription.Builder qFolder = new MediaDescription.Builder()
                    .setMediaId(MEDIA_CAT_QUEUE)
                    .setTitle("Up Next Queue")
                    .setSubtitle(queue.isEmpty() ? "Open Skytunes to mount tracks" : (queue.size() + " tracks"));
            if (art != null) qFolder.setIconBitmap(art);
            items.add(new MediaBrowser.MediaItem(qFolder.build(), MediaBrowser.MediaItem.FLAG_BROWSABLE));

            MediaDescription.Builder allFolder = new MediaDescription.Builder()
                    .setMediaId(MEDIA_CAT_ALL)
                    .setTitle("Library & Queue")
                    .setSubtitle("Tap any track to stream");
            if (art != null) allFolder.setIconBitmap(art);
            items.add(new MediaBrowser.MediaItem(allFolder.build(), MediaBrowser.MediaItem.FLAG_BROWSABLE));

            if (!queue.isEmpty() && queueIndex >= 0 && queueIndex < queue.size()) {
                NativeTrackItem cur = queue.get(queueIndex);
                MediaDescription.Builder nowItem = new MediaDescription.Builder()
                        .setMediaId(cur.id != null ? cur.id : "skytunes_current")
                        .setTitle("Now: " + cur.title)
                        .setSubtitle(cur.artist);
                if (art != null) nowItem.setIconBitmap(art);
                items.add(new MediaBrowser.MediaItem(nowItem.build(), MediaBrowser.MediaItem.FLAG_PLAYABLE));
            }
        } else if (MEDIA_CAT_QUEUE.equals(parentId) || MEDIA_CAT_ALL.equals(parentId)) {
            if (!queue.isEmpty()) {
                int start = MEDIA_CAT_QUEUE.equals(parentId) && queueIndex >= 0 ? queueIndex : 0;
                int limit = Math.min(queue.size(), start + 50);
                for (int i = start; i < limit; i++) {
                    NativeTrackItem t = queue.get(i);
                    MediaDescription.Builder desc = new MediaDescription.Builder()
                            .setMediaId(t.id != null ? t.id : ("track_" + i))
                            .setTitle(t.title)
                            .setSubtitle(t.artist);
                    if (art != null) desc.setIconBitmap(art);
                    items.add(new MediaBrowser.MediaItem(desc.build(), MediaBrowser.MediaItem.FLAG_PLAYABLE));
                }
            } else {
                MediaDescription.Builder desc = new MediaDescription.Builder()
                        .setMediaId("skytunes_current")
                        .setTitle(currentTitle)
                        .setSubtitle(currentArtist);
                if (art != null) desc.setIconBitmap(art);
                items.add(new MediaBrowser.MediaItem(desc.build(), MediaBrowser.MediaItem.FLAG_PLAYABLE));
            }
        }
        result.sendResult(items);
    }

    private Bitmap loadDefaultArtwork() {
        try {
            InputStream is = getAssets().open("www/pwa-512x512.png");
            Bitmap bmp = BitmapFactory.decodeStream(is);
            is.close();
            if (bmp != null) return bmp;
        } catch (Throwable ignored) {
        }
        return BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
    }

    private void initMediaSession() {
        mediaSession = new MediaSession(this, "SkytunesMediaSession");
        mediaSession.setFlags(
                MediaSession.FLAG_HANDLES_MEDIA_BUTTONS |
                        MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);

        AudioAttributes musicAttrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
        mediaSession.setPlaybackToLocal(musicAttrs);

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        mediaSession.setSessionActivity(PendingIntent.getActivity(this, 0, launchIntent, piFlags));

        Intent mediaButtonIntent = new Intent(Intent.ACTION_MEDIA_BUTTON);
        mediaButtonIntent.setComponent(new ComponentName(this, MediaButtonReceiver.class));
        mediaSession.setMediaButtonReceiver(PendingIntent.getBroadcast(this, 0, mediaButtonIntent, piFlags));

        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                handleTransportPlay();
            }

            @Override
            public void onPause() {
                handleTransportPause();
            }

            @Override
            public void onSkipToNext() {
                handleTransportNext();
            }

            @Override
            public void onSkipToPrevious() {
                handleTransportPrev();
            }

            @Override
            public void onSeekTo(long pos) {
                handleTransportSeek(pos);
            }

            @Override
            public void onFastForward() {
                handleTransportSeek(currentPositionMs + 15000L);
            }

            @Override
            public void onRewind() {
                handleTransportSeek(Math.max(0L, currentPositionMs - 15000L));
            }

            @Override
            public void onPlayFromMediaId(String mediaId, Bundle extras) {
                if (mediaId == null || queue.isEmpty()) {
                    handleTransportPlay();
                    return;
                }
                for (int i = 0; i < queue.size(); i++) {
                    if (mediaId.equals(queue.get(i).id) || ("track_" + i).equals(mediaId)) {
                        startNativeTrackAt(i, false, 0L);
                        return;
                    }
                }
                handleTransportPlay();
            }

            @Override
            public void onPlayFromSearch(String query, Bundle extras) {
                if (query == null || query.trim().isEmpty() || queue.isEmpty()) {
                    handleTransportPlay();
                    return;
                }
                String q = query.trim().toLowerCase(Locale.US);
                for (int i = 0; i < queue.size(); i++) {
                    NativeTrackItem item = queue.get(i);
                    String title = item.title != null ? item.title.toLowerCase(Locale.US) : "";
                    String artist = item.artist != null ? item.artist.toLowerCase(Locale.US) : "";
                    String album = item.album != null ? item.album.toLowerCase(Locale.US) : "";
                    if (title.contains(q) || artist.contains(q) || album.contains(q)) {
                        startNativeTrackAt(i, false, 0L);
                        return;
                    }
                }
                handleTransportPlay();
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                if ("ACTION_FAVORITE".equals(action)) {
                    currentIsFavorite = !currentIsFavorite;
                    dispatchToWeb("toggle_favorite", 0);
                    updateMediaSessionPlaybackState();
                }
            }

            @Override
            public void onStop() {
                stopPlaybackAndDismissNotification();
            }
        });
        mediaSession.setActive(false);
        setSessionToken(mediaSession.getSessionToken());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureLocalServerRunning();

        if (intent != null && intent.getAction() != null) {
            String act = intent.getAction();
            if (ACTION_PLAY.equals(act)) {
                explicitlyStopped = false;
                handleTransportPlay();
            } else if (ACTION_PAUSE.equals(act)) {
                handleTransportPause();
            } else if (ACTION_TOGGLE_PLAY.equals(act)) {
                if (currentIsPlaying) {
                    handleTransportPause();
                } else {
                    explicitlyStopped = false;
                    handleTransportPlay();
                }
            } else if (ACTION_NEXT.equals(act)) {
                explicitlyStopped = false;
                handleTransportNext();
            } else if (ACTION_PREV.equals(act)) {
                explicitlyStopped = false;
                handleTransportPrev();
            } else if (ACTION_FF_15S.equals(act)) {
                handleTransportSeek(currentPositionMs + 15000L);
            } else if (ACTION_REW_15S.equals(act)) {
                handleTransportSeek(Math.max(0L, currentPositionMs - 15000L));
            } else if (ACTION_TOGGLE_FAVORITE.equals(act)) {
                currentIsFavorite = !currentIsFavorite;
                dispatchToWeb("toggle_favorite", 0);
                updateMediaSessionPlaybackState();
            } else if (ACTION_UPDATE_FAVORITE.equals(act)) {
                currentIsFavorite = intent.getBooleanExtra(EXTRA_IS_FAVORITE, false);
                updateMediaSessionPlaybackState();
            } else if (ACTION_SET_NORMALIZATION.equals(act)) {
                normalizationEnabled = intent.getBooleanExtra(EXTRA_NORMALIZATION_ENABLED, true);
                applyLoudnessToActiveSession();
                persistAudioStateAsync();
            } else if (ACTION_SET_SLEEP_TIMER.equals(act)) {
                String mode = intent.getStringExtra(EXTRA_SLEEP_MODE);
                long durMs = intent.getLongExtra(EXTRA_SLEEP_DURATION_MS, 0L);
                boolean fade = intent.getBooleanExtra(EXTRA_SLEEP_FADE_OUT, true);
                applySleepTimer(mode, durMs, fade);
            } else if (ACTION_UPDATE_QUEUE_ONLY.equals(act)) {
                String qFile = intent.getStringExtra(EXTRA_QUEUE_FILE);
                int qIdx = intent.getIntExtra("queueIndex", queueIndex);
                String qJson = readTextFile(qFile);
                if (qJson != null && !qJson.isEmpty()) {
                    applyQueueReorderInPlace(qJson, qIdx);
                }
            } else if (ACTION_STOP.equals(act)) {
                if (Build.VERSION.SDK_INT >= 26) {
                    startForegroundWithMedia(buildMediaNotification());
                }
                stopPlaybackAndDismissNotification();
                return START_NOT_STICKY;
            } else if (ACTION_PLAY_QUEUE_FILE.equals(act)) {
                explicitlyStopped = false;
                String queueFileName = intent.getStringExtra(EXTRA_QUEUE_FILE);
                int startIndex = intent.getIntExtra("startIndex", 0);
                int cf = intent.getIntExtra(EXTRA_CROSSFADE_SEC, 0);
                boolean shuf = intent.getBooleanExtra(EXTRA_SHUFFLE, false);
                String shufMode = intent.getStringExtra(EXTRA_SHUFFLE_MODE);
                if (shufMode == null || shufMode.isEmpty()) {
                    shufMode = shuf ? "shuffle" : "off";
                }
                String rep = intent.getStringExtra(EXTRA_REPEAT);
                boolean eqOn = intent.getBooleanExtra(EXTRA_EQ_ENABLED, false);
                String eqJson = intent.getStringExtra(EXTRA_EQ_GAINS_JSON);
                String qJson = readTextFile(queueFileName);
                if (qJson != null && !qJson.isEmpty()) {
                    handlePlayQueue(qJson, startIndex, cf, shufMode, rep, eqOn, eqJson, 0L, true);
                } else if (Build.VERSION.SDK_INT >= 26) {
                    startForegroundWithMedia(buildMediaNotification());
                    if (!currentIsPlaying && !currentIsBuffering) {
                        stopForeground(true);
                    }
                }
            } else if (ACTION_NATIVE_CONTROL.equals(act)) {
                String ctrl = intent.getStringExtra(EXTRA_CONTROL_ACTION);
                long val = intent.getLongExtra(EXTRA_CONTROL_VALUE_MS, 0L);
                if ("stop".equals(ctrl)) {
                    if (Build.VERSION.SDK_INT >= 26) {
                        startForegroundWithMedia(buildMediaNotification());
                    }
                    stopPlaybackAndDismissNotification();
                    return START_NOT_STICKY;
                }
                if (ctrl != null && !ctrl.isEmpty()) {
                    if ("play".equals(ctrl) || "next".equals(ctrl) || "prev".equals(ctrl) || ("toggle".equals(ctrl) && !currentIsPlaying)) {
                        explicitlyStopped = false;
                    }
                    handleNativeControl(ctrl, val);
                }
            } else if (ACTION_UPDATE_SETTINGS.equals(act)) {
                int cf = intent.getIntExtra(EXTRA_CROSSFADE_SEC, crossfadeSeconds);
                boolean shuf = intent.getBooleanExtra(EXTRA_SHUFFLE, shuffleEnabled);
                String shufMode = intent.getStringExtra(EXTRA_SHUFFLE_MODE);
                if (shufMode == null || shufMode.isEmpty()) {
                    shufMode = shuf ? ("smart".equals(shuffleMode) ? "smart" : "shuffle") : "off";
                }
                String rep = intent.getStringExtra(EXTRA_REPEAT);
                boolean eqOn = intent.getBooleanExtra(EXTRA_EQ_ENABLED, eqEnabled);
                String eqJson = intent.getStringExtra(EXTRA_EQ_GAINS_JSON);
                applySettings(cf, shufMode, rep, eqOn, eqJson);
            } else if (ACTION_SYNC_WEB_STATE.equals(act)) {
                if (!nativeEngineActive) {
                    applyWebPlaybackState(
                            intent.getStringExtra("title"),
                            intent.getStringExtra("artist"),
                            intent.getStringExtra("album"),
                            intent.getBooleanExtra("isPlaying", false),
                            intent.getLongExtra("positionMs", 0L),
                            intent.getLongExtra("durationMs", 0L),
                            intent.getStringExtra("artworkUrl")
                    );
                }
            } else if (ACTION_REQUEST_SYNC.equals(act)) {
                emitNativeSnapshot();
            } else if (ACTION_WATCHDOG_PING.equals(act)) {
                if (nativeEngineActive && !explicitlyStopped && (currentIsPlaying || currentIsBuffering)) {
                    runHealthWatchdog();
                    refreshNotificationAndSession();
                    emitNativeSnapshot();
                } else {
                    if (Build.VERSION.SDK_INT >= 26) {
                        startForegroundWithMedia(buildMediaNotification());
                    }
                    stopPlaybackAndDismissNotification();
                    return START_NOT_STICKY;
                }
            } else if (ACTION_INIT.equals(act)) {
                if (currentIsPlaying || currentIsBuffering) {
                    runHealthWatchdog();
                    refreshNotificationAndSession();
                }
                emitNativeSnapshot();
            }
        } else {
            // Restarted by OS via START_STICKY with null intent
            if (nativeEngineActive && !explicitlyStopped && (currentIsPlaying || currentIsBuffering)) {
                runHealthWatchdog();
                refreshNotificationAndSession();
                emitNativeSnapshot();
            } else {
                stopPlaybackAndDismissNotification();
                return START_NOT_STICKY;
            }
        }
        return (currentIsPlaying || currentIsBuffering) ? START_STICKY : START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        // Never die when user is actively listening; if paused/done, shut down cleanly so controls don't respawn.
        if (nativeEngineActive && !explicitlyStopped && (currentIsPlaying || currentIsBuffering)) {
            persistAudioStateNow();
            scheduleWatchdogResurrection(400L);
        } else {
            stopPlaybackAndDismissNotification();
        }
    }

    private void scheduleWatchdogResurrection(long delayMs) {
        try {
            Intent restartIntent = new Intent(getApplicationContext(), WatchdogReceiver.class);
            restartIntent.setAction(WatchdogReceiver.ACTION_RESURRECT);
            restartIntent.setPackage(getPackageName());
            int flags = PendingIntent.FLAG_ONE_SHOT | PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getBroadcast(getApplicationContext(), 77, restartIntent, flags);
            AlarmManager am = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
            if (am != null) {
                long triggerAt = SystemClock.elapsedRealtime() + delayMs;
                if (Build.VERSION.SDK_INT >= 23) {
                    try {
                        am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
                    } catch (Throwable exactErr) {
                        try {
                            am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
                        } catch (Throwable fallbackErr) {
                            am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
                        }
                    }
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi);
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private void cancelWatchdogResurrection() {
        PlaybackDismissReceiver.cancelWatchdogAlarm(this);
    }

    private void acquirePowerAndWifiLocks() {
        if (wakeLock != null && !wakeLock.isHeld()) {
            try {
                wakeLock.acquire();
            } catch (Throwable ignored) {
            }
        }
        if (wifiLock != null && !wifiLock.isHeld()) {
            try {
                wifiLock.acquire();
            } catch (Throwable ignored) {
            }
        }
    }

    private void releasePowerAndWifiLocks() {
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Throwable ignored) {
            }
        }
        if (wifiLock != null && wifiLock.isHeld()) {
            try {
                wifiLock.release();
            } catch (Throwable ignored) {
            }
        }
    }

    private void stopPlaybackAndDismissNotification() {
        explicitlyStopped = true;
        currentIsPlaying = false;
        currentIsBuffering = false;
        pausedByTransientFocusLoss = false;
        playSessionSeq++;
        clearCrossfadeState();
        mainHandler.removeCallbacks(tickerRunnable);
        releaseEqualizer();
        releasePlayer('A');
        releasePlayer('B');
        clearPersistedPlayingFlag();
        nativeEngineActive = false;
        abandonAudioFocus();
        releasePowerAndWifiLocks();
        cancelWatchdogResurrection();
        if (mediaSession != null) {
            try {
                PlaybackState stopState = new PlaybackState.Builder()
                        .setActions(0L)
                        .setState(PlaybackState.STATE_STOPPED, currentPositionMs, 0.0f)
                        .build();
                mediaSession.setPlaybackState(stopState);
                mediaSession.setActive(false);
            } catch (Throwable ignored) {
            }
        }
        notificationPosted = false;
        SkytunesWidgetProvider.updateAllWidgets(this, currentTitle, currentArtist, false);
        try {
            stopForeground(true);
        } catch (Throwable ignored) {
        }
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(NOTIFICATION_ID);
            }
        } catch (Throwable ignored) {
        }
        emitNativeSnapshot();
        stopSelf();
    }

    @Override
    public void onDestroy() {
        persistAudioStateNow();
        boolean shouldResurrect = nativeEngineActive && !explicitlyStopped && (currentIsPlaying || currentIsBuffering);
        instance = null;
        mainHandler.removeCallbacksAndMessages(null);
        releaseEqualizer();
        releasePlayer('A');
        releasePlayer('B');
        try {
            unregisterReceiver(noisyReceiver);
        } catch (Throwable ignored) {
        }
        try {
            unregisterReceiver(connectivityReceiver);
        } catch (Throwable ignored) {
        }
        abandonAudioFocus();
        if (mediaSession != null) {
            try {
                mediaSession.setActive(false);
                mediaSession.release();
            } catch (Throwable ignored) {
            }
        }
        releasePowerAndWifiLocks();
        if (localServer != null) {
            localServer.stop();
            localServer = null;
        }
        stateIoPool.shutdown();
        stopForeground(true);
        if (shouldResurrect) {
            scheduleWatchdogResurrection(350L);
        } else {
            cancelWatchdogResurrection();
            try {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(NOTIFICATION_ID);
            } catch (Throwable ignored) {
            }
        }
        super.onDestroy();
    }

    private void runHealthWatchdog() {
        ensureLocalServerRunning();

        if ((currentIsPlaying || currentIsBuffering) && !explicitlyStopped) {
            acquirePowerAndWifiLocks();
            if (!notificationPosted) {
                startForegroundWithMedia(buildMediaNotification());
                notificationPosted = true;
            }
            if (mediaSession != null && !mediaSession.isActive()) {
                try {
                    mediaSession.setActive(true);
                } catch (Throwable ignored) {
                }
            }
        } else {
            releasePowerAndWifiLocks();
        }

        if (nativeEngineActive && currentIsPlaying && !currentIsBuffering) {
            MediaPlayer active = getPlayer(activeDeck);
            long now = SystemClock.elapsedRealtime();
            if (active == null || !isDeckPrepared(activeDeck)) {
                if (queueIndex >= 0 && queueIndex < queue.size()) {
                    retryStreamTrack(activeDeck, queue.get(queueIndex), currentPositionMs, playSessionSeq);
                }
            } else {
                boolean isActuallyPlaying = false;
                int pos = 0;
                try {
                    isActuallyPlaying = active.isPlaying();
                    pos = active.getCurrentPosition();
                } catch (Throwable ignored) {
                }
                if (!isActuallyPlaying) {
                    try {
                        requestAudioFocus();
                        active.start();
                    } catch (Throwable ignored) {
                        if (queueIndex >= 0 && queueIndex < queue.size()) {
                            retryStreamTrack(activeDeck, queue.get(queueIndex), currentPositionMs, playSessionSeq);
                        }
                    }
                } else {
                    if (pos != lastProgressValueMs) {
                        lastProgressValueMs = pos;
                        lastProgressAdvancedAtMs = now;
                    } else if (lastProgressAdvancedAtMs > 0 && (now - lastProgressAdvancedAtMs) > 14000L) {
                        // Watchdog detected frozen stream buffer for > 14s while playing; auto-recover!
                        lastProgressAdvancedAtMs = now;
                        if (queueIndex >= 0 && queueIndex < queue.size()) {
                            retryStreamTrack(activeDeck, queue.get(queueIndex), currentPositionMs, playSessionSeq);
                        }
                    }
                }
            }
        }

        if (currentIsPlaying && (SystemClock.elapsedRealtime() - lastPersistElapsedMs) > 4000L) {
            persistAudioStateAsync();
        }
    }

    private boolean isNetworkConnected() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            NetworkInfo info = cm.getActiveNetworkInfo();
            return info != null && info.isConnected();
        } catch (Throwable ignored) {
            return true;
        }
    }

    private void handleTransportPlay() {
        if (nativeEngineActive) {
            handleNativeControl("play", 0);
        } else {
            dispatchToWeb("play", 0);
        }
    }

    private void handleTransportPause() {
        if (nativeEngineActive) {
            handleNativeControl("pause", 0);
        } else {
            dispatchToWeb("pause", 0);
        }
    }

    private void handleTransportNext() {
        if (nativeEngineActive) {
            handleNativeControl("next", 0);
        } else {
            dispatchToWeb("next", 0);
        }
    }

    private void handleTransportPrev() {
        if (nativeEngineActive) {
            handleNativeControl("prev", 0);
        } else {
            dispatchToWeb("prev", 0);
        }
    }

    private void handleTransportSeek(long posMs) {
        if (nativeEngineActive) {
            handleNativeControl("seek", posMs);
        } else {
            dispatchToWeb("seek", posMs);
        }
    }

    private void dispatchToWeb(String action, long valueMs) {
        MediaActionListener listener = actionListener;
        if (listener != null) {
            listener.onMediaAction(action, valueMs);
        }
        try {
            Intent b = new Intent(BROADCAST_MEDIA_ACTION);
            b.setPackage(getPackageName());
            b.putExtra(EXTRA_ACTION_NAME, action);
            b.putExtra(EXTRA_ACTION_VALUE_MS, valueMs);
            sendBroadcast(b);
        } catch (Throwable ignored) {
        }
    }

    private String normalizeShuffleMode(String rawMode) {
        if ("smart".equals(rawMode)) return "smart";
        if ("shuffle".equals(rawMode)) return "shuffle";
        return "off";
    }

    private void applySettings(int crossfadeSec, String shufMode, String repeat,
                               boolean eqOn, String eqGainsJson) {
        this.crossfadeSeconds = Math.max(0, Math.min(12, crossfadeSec));
        this.shuffleMode = normalizeShuffleMode(shufMode);
        this.shuffleEnabled = !"off".equals(this.shuffleMode);
        if ("off".equals(repeat) || "all".equals(repeat) || "one".equals(repeat)) {
            this.repeatMode = repeat;
        }
        this.eqEnabled = eqOn;
        parseEqGainsJson(eqGainsJson);
        applyEqualizerToActiveSession();
        if (nativeEngineActive) {
            emitNativeSnapshot();
            persistAudioStateAsync();
        }
    }

    private void parseEqGainsJson(String eqGainsJson) {
        if (eqGainsJson == null || eqGainsJson.isEmpty()) return;
        try {
            JSONArray arr = new JSONArray(eqGainsJson);
            for (int i = 0; i < Math.min(10, arr.length()); i++) {
                double val = arr.optDouble(i, 0.0);
                eqGains[i] = (float) Math.max(-12.0, Math.min(12.0, val));
            }
        } catch (Throwable ignored) {
        }
    }

    private void handlePlayQueue(String queueJson, int startIndex, int crossfadeSec,
                                 String shufMode, String repeat, boolean eqOn, String eqGainsJson,
                                 long initialSeekMs, boolean autoStartPlayback) {
        applySettings(crossfadeSec, shufMode, repeat, eqOn, eqGainsJson);

        List<NativeTrackItem> parsed = new ArrayList<NativeTrackItem>();
        try {
            JSONArray arr = new JSONArray(queueJson);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String streamUrl = o.optString("streamUrl", "").trim();
                if (streamUrl.isEmpty()) continue;
                NativeTrackItem item = new NativeTrackItem();
                item.id = o.optString("id", "track_" + i);
                item.title = o.optString("title", "Untitled Track");
                item.artist = o.optString("artist", "Skytunes");
                item.album = o.optString("album", "Skytunes");
                item.streamUrl = resolveLocalStreamUrl(streamUrl);
                item.artworkUrl = o.optString("artworkUrl", "");
                item.durationSec = o.optDouble("durationSec", 0.0);
                parsed.add(item);
            }
        } catch (Throwable err) {
            playbackError = "Unable to load track queue.";
            emitNativeSnapshot();
            return;
        }

        if (parsed.isEmpty()) {
            playbackError = "No playable audio stream URL found.";
            emitNativeSnapshot();
            return;
        }

        queue.clear();
        queue.addAll(parsed);
        playedIdsInCycle.clear();
        recentTrackIds.clear();
        shuffleHistoryIndices.clear();
        nativeEngineActive = true;

        int safeIdx = Math.max(0, Math.min(startIndex, queue.size() - 1));
        if (autoStartPlayback) {
            explicitlyStopped = false;
            boolean shouldFade = currentIsPlaying && this.crossfadeSeconds > 0 && queueIndex >= 0;
            startNativeTrackAt(safeIdx, shouldFade, initialSeekMs, true);
        } else {
            queueIndex = safeIdx;
            NativeTrackItem track = queue.get(safeIdx);
            playedIdsInCycle.add(track.id);
            recentTrackIds.add(track.id);
            currentTrackId = track.id;
            currentTitle = track.title;
            currentArtist = track.artist;
            currentAlbum = track.album;
            currentPositionMs = Math.max(0L, initialSeekMs);
            currentDurationMs = track.durationSec > 0 ? Math.round(track.durationSec * 1000.0) : 0L;
            currentIsPlaying = false;
            currentIsBuffering = false;
            emitNativeSnapshot();
        }
    }

    private String resolveLocalStreamUrl(String rawUrl) {
        if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
            return rawUrl;
        }
        int port = localServerPort > 0 ? localServerPort : SkytunesLocalServer.DEFAULT_PORT;
        if (rawUrl.startsWith("/")) {
            return "http://127.0.0.1:" + port + rawUrl;
        }
        return rawUrl;
    }

    private void startNativeTrackAt(final int index, final boolean useCrossfade, final long initialSeekMs) {
        startNativeTrackAt(index, useCrossfade, initialSeekMs, false);
    }

    private void startNativeTrackAt(final int index, final boolean useCrossfade, final long initialSeekMs, final boolean isBackNavigation) {
        if (index < 0 || index >= queue.size()) return;
        explicitlyStopped = false;
        final NativeTrackItem track = queue.get(index);
        if (track.streamUrl == null || track.streamUrl.isEmpty()) return;

        if (!isBackNavigation && queueIndex >= 0 && queueIndex < queue.size() && queueIndex != index) {
            shuffleHistoryIndices.add(queueIndex);
            if (shuffleHistoryIndices.size() > 60) {
                shuffleHistoryIndices.remove(0);
            }
        }
        playedIdsInCycle.add(track.id);
        recentTrackIds.remove(track.id);
        recentTrackIds.add(0, track.id);
        while (recentTrackIds.size() > 16) {
            recentTrackIds.remove(recentTrackIds.size() - 1);
        }

        streamRetryCount = 0;
        midStreamDropRetries = 0;
        pendingNetworkRecovery = false;
        pendingSeekAfterPrepareMs = Math.max(0L, initialSeekMs);
        final long mySeq = ++playSessionSeq;
        queueIndex = index;

        final char prevDeck = activeDeck;
        final MediaPlayer prevPlayer = getPlayer(prevDeck);
        final boolean prevPrepared = isDeckPrepared(prevDeck);

        final char targetDeck = (useCrossfade && prevPlayer != null && prevPrepared && crossfadeSeconds > 0)
                ? (prevDeck == 'A' ? 'B' : 'A')
                : prevDeck;

        final boolean willCrossfade = (targetDeck != prevDeck);
        clearCrossfadeState();

        if (!willCrossfade) {
            char otherDeck = (targetDeck == 'A' ? 'B' : 'A');
            releasePlayer(otherDeck);
        }

        releasePlayer(targetDeck);

        currentTrackId = track.id;
        currentTitle = track.title != null && !track.title.isEmpty() ? track.title : "Skytunes Audio Deck";
        currentArtist = track.artist != null && !track.artist.isEmpty() ? track.artist : "Drive Stream";
        currentAlbum = track.album != null && !track.album.isEmpty() ? track.album : "Skytunes";
        currentIsBuffering = true;
        currentIsPlaying = false;
        playbackError = "";
        currentPositionMs = Math.max(0L, initialSeekMs);
        currentDurationMs = track.durationSec > 0 ? Math.round(track.durationSec * 1000.0) : 0L;
        isCrossfading = willCrossfade;
        lastProgressValueMs = -1L;
        lastProgressAdvancedAtMs = SystemClock.elapsedRealtime();

        String artUrl = track.artworkUrl == null ? "" : track.artworkUrl.trim();
        if (!artUrl.equals(currentArtworkUrl)) {
            currentArtworkUrl = artUrl;
            currentArtwork = loadArtworkFromAsset(artUrl);
        }

        refreshNotificationAndSession();
        emitNativeSnapshot();
        persistAudioStateAsync();

        prepareDeckPlayer(targetDeck, track, mySeq, willCrossfade, prevDeck, pendingSeekAfterPrepareMs);
    }

    private void prepareDeckPlayer(final char targetDeck, final NativeTrackItem track,
                                   final long seq, final boolean willCrossfade,
                                   final char prevDeck, final long resumePosMs) {
        if (seq != playSessionSeq) return;
        releasePlayer(targetDeck);

        final MediaPlayer mp = new MediaPlayer();
        setPlayer(targetDeck, mp);
        setDeckPrepared(targetDeck, false);

        try {
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build();
            mp.setAudioAttributes(attrs);
            mp.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);

            mp.setOnPreparedListener(new MediaPlayer.OnPreparedListener() {
                @Override
                public void onPrepared(MediaPlayer readyPlayer) {
                    if (seq != playSessionSeq) return;
                    setDeckPrepared(targetDeck, true);
                    streamRetryCount = 0;
                    pendingNetworkRecovery = false;

                    int dur = readyPlayer.getDuration();
                    if (dur > 0) {
                        currentDurationMs = dur;
                    }
                    if (resumePosMs > 0) {
                        try {
                            int safeSeek = dur > 0 ? (int) Math.min(resumePosMs, Math.max(0, dur - 500)) : (int) resumePosMs;
                            if (safeSeek > 0) readyPlayer.seekTo(safeSeek);
                        } catch (Throwable ignored) {
                        }
                    }

                    requestAudioFocus();
                    if (wakeLock != null && !wakeLock.isHeld()) wakeLock.acquire();
                    if (wifiLock != null && !wifiLock.isHeld()) wifiLock.acquire();

                    activeDeck = targetDeck;
                    if (willCrossfade) {
                        isCrossfading = true;
                        outgoingDeck = prevDeck;
                        crossfadeStartedAtMs = SystemClock.elapsedRealtime();
                        crossfadeDurationMs = Math.max(500L, crossfadeSeconds * 1000L);
                        readyPlayer.setVolume(0f, 0f);
                    } else {
                        float v = effectiveVolume();
                        readyPlayer.setVolume(v, v);
                    }

                    attachEqualizerToPlayer(readyPlayer);
                    readyPlayer.start();
                    currentIsBuffering = false;
                    currentIsPlaying = true;
                    playbackError = "";
                    lastSyncElapsedMs = SystemClock.elapsedRealtime();
                    lastProgressAdvancedAtMs = lastSyncElapsedMs;

                    refreshNotificationAndSession();
                    emitNativeSnapshot();
                    restartTicker();
                    persistAudioStateAsync();
                }
            });

            mp.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                @Override
                public void onCompletion(MediaPlayer donePlayer) {
                    if (seq != playSessionSeq || activeDeck != targetDeck) return;
                    onTrackCompleted();
                }
            });

            mp.setOnInfoListener(new MediaPlayer.OnInfoListener() {
                @Override
                public boolean onInfo(MediaPlayer player, int what, int extra) {
                    if (seq != playSessionSeq || activeDeck != targetDeck) return false;
                    if (what == MediaPlayer.MEDIA_INFO_BUFFERING_START) {
                        currentIsBuffering = true;
                        emitNativeSnapshot();
                    } else if (what == MediaPlayer.MEDIA_INFO_BUFFERING_END) {
                        currentIsBuffering = false;
                        lastProgressAdvancedAtMs = SystemClock.elapsedRealtime();
                        emitNativeSnapshot();
                    }
                    return false;
                }
            });

            mp.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                @Override
                public boolean onError(MediaPlayer errPlayer, int what, int extra) {
                    if (seq != playSessionSeq) return true;
                    if (streamRetryCount < RETRY_BACKOFF_MS.length && track.streamUrl != null && !track.streamUrl.isEmpty()) {
                        long backoff = RETRY_BACKOFF_MS[streamRetryCount];
                        streamRetryCount++;
                        currentIsBuffering = true;
                        playbackError = "Reconnecting stream (" + streamRetryCount + "/" + RETRY_BACKOFF_MS.length + ")...";
                        emitNativeSnapshot();
                        final long resumePos = currentPositionMs;
                        if (!isNetworkConnected()) {
                            pendingNetworkRecovery = true;
                        }
                        mainHandler.postDelayed(new Runnable() {
                            @Override
                            public void run() {
                                if (seq == playSessionSeq) {
                                    retryStreamTrack(targetDeck, track, resumePos, seq);
                                }
                            }
                        }, backoff);
                        return true;
                    }
                    releasePlayer(targetDeck);
                    clearCrossfadeState();
                    currentIsBuffering = false;
                    currentIsPlaying = false;
                    pendingNetworkRecovery = !explicitlyStopped;
                    playbackError = "Unable to stream track from Google Drive (" + what + "/" + extra + "). Waiting for network to resume.";
                    refreshNotificationAndSession();
                    emitNativeSnapshot();
                    persistAudioStateAsync();
                    return true;
                }
            });

            mp.setDataSource(resolveLocalStreamUrl(track.streamUrl));
            mp.prepareAsync();
        } catch (Throwable err) {
            releasePlayer(targetDeck);
            clearCrossfadeState();
            currentIsBuffering = false;
            currentIsPlaying = false;
            playbackError = err.getMessage() != null ? err.getMessage() : "Unable to start native audio stream.";
            refreshNotificationAndSession();
            emitNativeSnapshot();
        }
    }

    private void retryStreamTrack(final char targetDeck, final NativeTrackItem track,
                                  final long resumePos, final long seq) {
        if (seq != playSessionSeq) return;
        ensureLocalServerRunning();
        prepareDeckPlayer(targetDeck, track, seq, false, targetDeck, resumePos);
    }

    private void onTrackCompleted() {
        if (isCrossfading) {
            finishCrossfade();
        }
        if (!isCrossfading
                && !explicitlyStopped
                && midStreamDropRetries < 3
                && currentDurationMs > 15000L
                && currentPositionMs > 1000L
                && currentPositionMs < currentDurationMs - 6000L
                && queueIndex >= 0
                && queueIndex < queue.size()) {
            midStreamDropRetries++;
            final long resumePos = currentPositionMs;
            final long seq = playSessionSeq;
            currentIsBuffering = true;
            playbackError = "Resuming interrupted stream (" + midStreamDropRetries + "/3)...";
            emitNativeSnapshot();
            mainHandler.postDelayed(new Runnable() {
                @Override
                public void run() {
                    if (seq == playSessionSeq && !explicitlyStopped && queueIndex >= 0 && queueIndex < queue.size()) {
                        retryStreamTrack(activeDeck, queue.get(queueIndex), resumePos, seq);
                    }
                }
            }, 600L);
            return;
        }
        midStreamDropRetries = 0;
        streamRetryCount = 0;

        if ("end-of-song".equals(sleepMode)) {
            sleepMode = "off";
            sleepEndsAtMs = 0L;
            sleepDurationMin = 0;
            sleepFadeFactor = 1.0f;
            applyDeckVolumes();
            currentIsPlaying = false;
            currentIsBuffering = false;
            releasePowerAndWifiLocks();
            refreshNotificationAndSession();
            emitNativeSnapshot();
            persistAudioStateAsync();
            return;
        }

        if ("one".equals(repeatMode)) {
            MediaPlayer active = getPlayer(activeDeck);
            if (active != null && isDeckPrepared(activeDeck)) {
                try {
                    active.seekTo(0);
                    active.start();
                    currentIsPlaying = true;
                    currentPositionMs = 0L;
                    refreshNotificationAndSession();
                    emitNativeSnapshot();
                    persistAudioStateAsync();
                    return;
                } catch (Throwable t) {
                    Log.w(TAG, "Failed to loop active track via seekTo(0), restarting deck cleanly", t);
                }
            }
            startNativeTrackAt(queueIndex, false, 0L);
            return;
        }

        int nextIdx = getNextIndex(false);
        if (nextIdx >= 0) {
            startNativeTrackAt(nextIdx, false, 0L);
        } else {
            currentIsPlaying = false;
            currentPositionMs = 0L;
            refreshNotificationAndSession();
            emitNativeSnapshot();
            persistAudioStateAsync();
        }
    }

    private void handleNativeControl(String action, long valueMs) {
        if ("play".equals(action)) {
            explicitlyStopped = false;
            MediaPlayer active = getPlayer(activeDeck);
            if (active != null && isDeckPrepared(activeDeck)) {
                if (!active.isPlaying()) {
                    requestAudioFocus();
                    active.start();
                }
                acquirePowerAndWifiLocks();
                currentIsPlaying = true;
                playbackError = "";
                lastProgressAdvancedAtMs = SystemClock.elapsedRealtime();
                refreshNotificationAndSession();
                emitNativeSnapshot();
                restartTicker();
                persistAudioStateAsync();
            } else if (!queue.isEmpty()) {
                startNativeTrackAt(Math.max(0, queueIndex), false, currentPositionMs);
            }
        } else if ("pause".equals(action)) {
            MediaPlayer active = getPlayer(activeDeck);
            if (active != null && isDeckPrepared(activeDeck) && active.isPlaying()) {
                try {
                    currentPositionMs = Math.max(0, active.getCurrentPosition());
                    active.pause();
                } catch (Throwable ignored) {
                }
            }
            if (isCrossfading) {
                finishCrossfade();
            }
            currentIsPlaying = false;
            currentIsBuffering = false;
            releasePowerAndWifiLocks();
            if (notificationPosted) {
                refreshNotificationAndSession();
            } else {
                updateMediaSessionPlaybackState();
            }
            emitNativeSnapshot();
            persistAudioStateAsync();
        } else if ("stop".equals(action)) {
            stopPlaybackAndDismissNotification();
        } else if ("toggle".equals(action)) {
            if (currentIsPlaying) {
                handleNativeControl("pause", 0);
            } else {
                handleNativeControl("play", 0);
            }
        } else if ("next".equals(action)) {
            int nextIdx = getNextIndex(true);
            if (nextIdx >= 0) {
                startNativeTrackAt(nextIdx, currentIsPlaying && crossfadeSeconds > 0, 0L);
            }
        } else if ("prev".equals(action)) {
            MediaPlayer active = getPlayer(activeDeck);
            if (active != null && isDeckPrepared(activeDeck)) {
                try {
                    if (active.getCurrentPosition() > 3000) {
                        active.seekTo(0);
                        currentPositionMs = 0L;
                        updateMediaSessionPlaybackState();
                        emitNativeSnapshot();
                        persistAudioStateAsync();
                        return;
                    }
                } catch (Throwable ignored) {
                }
            }
            if (!queue.isEmpty()) {
                if (shuffleEnabled && !shuffleHistoryIndices.isEmpty()) {
                    while (!shuffleHistoryIndices.isEmpty()) {
                        int prevIdx = shuffleHistoryIndices.remove(shuffleHistoryIndices.size() - 1);
                        if (prevIdx >= 0 && prevIdx < queue.size() && prevIdx != queueIndex) {
                            startNativeTrackAt(prevIdx, false, 0L, true);
                            return;
                        }
                    }
                }
                int prevIdx = queueIndex > 0 ? (queueIndex - 1) : (queue.size() - 1);
                startNativeTrackAt(prevIdx, false, 0L, true);
            }
        } else if ("seek".equals(action)) {
            MediaPlayer active = getPlayer(activeDeck);
            if (active != null && isDeckPrepared(activeDeck)) {
                int dur = active.getDuration();
                int clamped = (int) Math.max(0L, dur > 0 ? Math.min(valueMs, dur) : valueMs);
                active.seekTo(clamped);
                currentPositionMs = clamped;
                updateMediaSessionPlaybackState();
                emitNativeSnapshot();
                persistAudioStateAsync();
            }
        } else if ("volume".equals(action)) {
            masterVolume = Math.max(0.0f, Math.min(1.0f, valueMs / 1000.0f));
            isMuted = (masterVolume <= 0.001f);
            applyDeckVolumes();
            emitNativeSnapshot();
            persistAudioStateAsync();
        } else if ("mute".equals(action)) {
            isMuted = !isMuted;
            applyDeckVolumes();
            emitNativeSnapshot();
            persistAudioStateAsync();
        } else if ("shuffle".equals(action)) {
            if ("off".equals(shuffleMode)) {
                shuffleMode = "shuffle";
            } else if ("shuffle".equals(shuffleMode)) {
                shuffleMode = "smart";
            } else {
                shuffleMode = "off";
            }
            shuffleEnabled = !"off".equals(shuffleMode);
            emitNativeSnapshot();
            persistAudioStateAsync();
        } else if ("smart_shuffle".equals(action)) {
            shuffleMode = "smart";
            shuffleEnabled = true;
            emitNativeSnapshot();
            persistAudioStateAsync();
        } else if ("repeat".equals(action)) {
            if ("off".equals(repeatMode)) repeatMode = "all";
            else if ("all".equals(repeatMode)) repeatMode = "one";
            else repeatMode = "off";
            emitNativeSnapshot();
            persistAudioStateAsync();
        }
    }

    private String normalizeArtistForSmart(String raw) {
        if (raw == null) return "";
        String cleaned = raw.toLowerCase(Locale.US).replaceAll("\\s+", " ").trim();
        if (cleaned.isEmpty() || "unknown".equals(cleaned) || "unknown artist".equals(cleaned)
                || "skytunes".equals(cleaned) || "drive stream".equals(cleaned)) {
            return "";
        }
        return cleaned;
    }

    private NativeTrackItem findQueueTrackById(String id) {
        if (id == null) return null;
        for (int i = 0; i < queue.size(); i++) {
            if (id.equals(queue.get(i).id)) return queue.get(i);
        }
        return null;
    }

    private int getNextIndex(boolean fromManualNext) {
        if (queue.isEmpty()) return -1;
        if ("one".equals(repeatMode) && !fromManualNext) return queueIndex;
        if (shuffleEnabled && queue.size() > 1) {
            List<Integer> unplayed = new ArrayList<Integer>();
            for (int i = 0; i < queue.size(); i++) {
                if (i == queueIndex) continue;
                if (!playedIdsInCycle.contains(queue.get(i).id)) {
                    unplayed.add(i);
                }
            }
            if (unplayed.isEmpty()) {
                if ("off".equals(repeatMode) && !fromManualNext) {
                    return -1;
                }
                playedIdsInCycle.clear();
                if (queueIndex >= 0 && queueIndex < queue.size()) {
                    playedIdsInCycle.add(queue.get(queueIndex).id);
                }
                for (int i = 0; i < queue.size(); i++) {
                    if (i != queueIndex) unplayed.add(i);
                }
                if (unplayed.isEmpty()) return 0;
            }

            if (!"smart".equals(shuffleMode)) {
                return unplayed.get(random.nextInt(unplayed.size()));
            }

            // Smart Shuffle weighted scoring: avoid back-to-back artists, albums, and recent cycle tracks
            NativeTrackItem cur = (queueIndex >= 0 && queueIndex < queue.size()) ? queue.get(queueIndex) : null;
            String curArtist = cur != null ? normalizeArtistForSmart(cur.artist) : "";
            String curAlbum = cur != null && cur.album != null ? cur.album.trim().toLowerCase(Locale.US) : "";

            List<String> recentArtists = new ArrayList<String>();
            if (!curArtist.isEmpty()) recentArtists.add(curArtist);
            List<String> recentAlbums = new ArrayList<String>();
            if (!curAlbum.isEmpty()) recentAlbums.add(curAlbum);
            Set<String> recentWindowSet = new HashSet<String>();
            int window = Math.max(2, Math.min(6, queue.size() / 2));
            for (int r = 0; r < recentTrackIds.size(); r++) {
                String rid = recentTrackIds.get(r);
                if (r < window) recentWindowSet.add(rid);
                NativeTrackItem rt = findQueueTrackById(rid);
                if (rt != null) {
                    String ra = normalizeArtistForSmart(rt.artist);
                    if (!ra.isEmpty() && !recentArtists.contains(ra) && recentArtists.size() < 4) {
                        recentArtists.add(ra);
                    }
                    String rAlb = rt.album != null ? rt.album.trim().toLowerCase(Locale.US) : "";
                    if (!rAlb.isEmpty() && !recentAlbums.contains(rAlb) && recentAlbums.size() < 3) {
                        recentAlbums.add(rAlb);
                    }
                }
            }

            Set<String> distinctArtists = new HashSet<String>();
            Set<String> distinctAlbums = new HashSet<String>();
            for (int i = 0; i < queue.size(); i++) {
                String a = normalizeArtistForSmart(queue.get(i).artist);
                if (!a.isEmpty()) distinctArtists.add(a);
                String alb = queue.get(i).album != null ? queue.get(i).album.trim().toLowerCase(Locale.US) : "";
                if (!alb.isEmpty()) distinctAlbums.add(alb);
            }

            double[] weights = new double[unplayed.size()];
            double totalWeight = 0.0;
            for (int u = 0; u < unplayed.size(); u++) {
                NativeTrackItem cand = queue.get(unplayed.get(u));
                double w = 100.0;
                if (recentWindowSet.contains(cand.id)) {
                    w *= 0.08;
                }
                String candArtist = normalizeArtistForSmart(cand.artist);
                if (distinctArtists.size() > 1 && !candArtist.isEmpty()) {
                    if (!curArtist.isEmpty() && candArtist.equals(curArtist)) {
                        w *= 0.02;
                    } else if (recentArtists.contains(candArtist)) {
                        w *= 0.25;
                    } else {
                        w *= 1.3;
                    }
                }
                String candAlbum = cand.album != null ? cand.album.trim().toLowerCase(Locale.US) : "";
                if (distinctAlbums.size() > 1 && !candAlbum.isEmpty()) {
                    if (!curAlbum.isEmpty() && candAlbum.equals(curAlbum)) {
                        w *= 0.15;
                    } else if (recentAlbums.contains(candAlbum)) {
                        w *= 0.45;
                    } else {
                        w *= 1.25;
                    }
                }
                w = Math.max(0.01, w);
                weights[u] = w;
                totalWeight += w;
            }

            double target = random.nextDouble() * totalWeight;
            double cum = 0.0;
            for (int u = 0; u < unplayed.size(); u++) {
                cum += weights[u];
                if (target <= cum) {
                    return unplayed.get(u);
                }
            }
            return unplayed.get(unplayed.size() - 1);
        }
        int nextIdx = queueIndex + 1;
        if (nextIdx < queue.size()) return nextIdx;
        return "all".equals(repeatMode) ? 0 : -1;
    }

    private void onNativeTick() {
        MediaPlayer active = getPlayer(activeDeck);
        if (active == null || !isDeckPrepared(activeDeck)) return;

        if (isCrossfading) {
            long elapsed = SystemClock.elapsedRealtime() - crossfadeStartedAtMs;
            double ratio = crossfadeDurationMs > 0 ? Math.min(1.0, (double) elapsed / crossfadeDurationMs) : 1.0;
            float outGain = (float) Math.cos(ratio * Math.PI * 0.5);
            float inGain = (float) Math.sin(ratio * Math.PI * 0.5);
            float mv = effectiveVolume();

            MediaPlayer outP = outgoingDeck != 0 ? getPlayer(outgoingDeck) : null;
            if (outP != null && isDeckPrepared(outgoingDeck)) {
                float ov = outGain * mv;
                try {
                    outP.setVolume(ov, ov);
                } catch (Throwable ignored) {
                }
            }
            float iv = inGain * mv;
            try {
                active.setVolume(iv, iv);
            } catch (Throwable ignored) {
            }

            if (ratio >= 1.0) {
                finishCrossfade();
            }
        }

        try {
            if (active.isPlaying()) {
                int pos = active.getCurrentPosition();
                int dur = active.getDuration();
                if (pos >= 0) {
                    currentPositionMs = pos;
                    if (pos != lastProgressValueMs) {
                        lastProgressValueMs = pos;
                        lastProgressAdvancedAtMs = SystemClock.elapsedRealtime();
                        if (pos > 8000) {
                            if (streamRetryCount > 0) streamRetryCount = 0;
                            if (midStreamDropRetries > 0) midStreamDropRetries = 0;
                        }
                    }
                }
                if (dur > 0) currentDurationMs = dur;

                if (crossfadeSeconds > 0 && dur > (crossfadeSeconds * 1000 + 2000)
                        && pos >= dur - (crossfadeSeconds * 1000)
                        && !isCrossfading) {
                    int nextIdx = getNextIndex(false);
                    if (nextIdx >= 0) {
                        startNativeTrackAt(nextIdx, true, 0L);
                        return;
                    }
                }
            }
        } catch (Throwable ignored) {
        }

        if ("duration".equals(sleepMode) && sleepEndsAtMs > 0L) {
            long remMs = sleepEndsAtMs - System.currentTimeMillis();
            if (sleepFadeOut && remMs > 0L && remMs <= 15000L) {
                sleepFadeFactor = Math.max(0.0f, Math.min(1.0f, remMs / 15000.0f));
                applyDeckVolumes();
            } else if (!sleepFadeOut && sleepFadeFactor < 1.0f) {
                sleepFadeFactor = 1.0f;
                applyDeckVolumes();
            }
            if (remMs <= 0L) {
                sleepMode = "off";
                sleepEndsAtMs = 0L;
                sleepDurationMin = 0;
                sleepFadeFactor = 1.0f;
                applyDeckVolumes();
                handleNativeControl("pause", 0L);
                return;
            }
        }

        emitNativeSnapshot();
    }

    private void applySleepTimer(String rawMode, long durationMs, boolean fadeOut) {
        this.sleepFadeOut = fadeOut;
        if ("duration".equals(rawMode) && durationMs > 0L) {
            this.sleepMode = "duration";
            this.sleepDurationMin = (int) Math.max(1L, Math.round(durationMs / 60000.0));
            this.sleepEndsAtMs = System.currentTimeMillis() + durationMs;
            this.sleepFadeFactor = 1.0f;
        } else if ("end-of-song".equals(rawMode)) {
            this.sleepMode = "end-of-song";
            this.sleepDurationMin = 0;
            this.sleepEndsAtMs = 0L;
            this.sleepFadeFactor = 1.0f;
        } else {
            this.sleepMode = "off";
            this.sleepDurationMin = 0;
            this.sleepEndsAtMs = 0L;
            this.sleepFadeFactor = 1.0f;
        }
        applyDeckVolumes();
        emitNativeSnapshot();
    }

    private void applyQueueReorderInPlace(String queueJson, int nextQueueIdx) {
        try {
            JSONArray arr = new JSONArray(queueJson);
            List<NativeTrackItem> parsed = new ArrayList<NativeTrackItem>();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String streamUrl = o.optString("streamUrl", "").trim();
                if (streamUrl.isEmpty()) continue;
                NativeTrackItem item = new NativeTrackItem();
                item.id = o.optString("id", "track_" + i);
                item.title = o.optString("title", "Untitled Track");
                item.artist = o.optString("artist", "Skytunes");
                item.album = o.optString("album", "Skytunes");
                item.streamUrl = resolveLocalStreamUrl(streamUrl);
                item.artworkUrl = o.optString("artworkUrl", "");
                item.durationSec = o.optDouble("durationSec", 0.0);
                parsed.add(item);
            }
            if (!parsed.isEmpty()) {
                queue.clear();
                queue.addAll(parsed);
                if (nextQueueIdx >= 0 && nextQueueIdx < queue.size()) {
                    queueIndex = nextQueueIdx;
                }
                notifyChildrenChanged(MEDIA_ROOT_ID);
                notifyChildrenChanged(MEDIA_CAT_QUEUE);
                notifyChildrenChanged(MEDIA_CAT_ALL);
                emitNativeSnapshot();
                persistAudioStateAsync();
            }
        } catch (Throwable ignored) {
        }
    }

    private void finishCrossfade() {
        if (outgoingDeck != 0 && outgoingDeck != activeDeck) {
            releasePlayer(outgoingDeck);
        }
        clearCrossfadeState();
        applyDeckVolumes();
    }

    private void clearCrossfadeState() {
        isCrossfading = false;
        outgoingDeck = 0;
        crossfadeStartedAtMs = 0L;
        crossfadeDurationMs = 0L;
    }

    private void restartTicker() {
        mainHandler.removeCallbacks(tickerRunnable);
        if (nativeEngineActive) {
            mainHandler.post(tickerRunnable);
        }
    }

    private float effectiveVolume() {
        return isMuted ? 0.0f : (masterVolume * focusDuckFactor * sleepFadeFactor);
    }

    private void applyDeckVolumes() {
        if (isCrossfading) return;
        MediaPlayer active = getPlayer(activeDeck);
        if (active != null && isDeckPrepared(activeDeck)) {
            float v = effectiveVolume();
            try {
                active.setVolume(v, v);
            } catch (Throwable ignored) {
            }
        }
    }

    private void attachEqualizerToPlayer(MediaPlayer mp) {
        if (mp == null) return;
        try {
            int sid = mp.getAudioSessionId();
            if (sid <= 0) return;
            if (equalizer == null || equalizerSessionId != sid) {
                releaseEqualizer();
                equalizer = new Equalizer(0, sid);
                equalizerSessionId = sid;
            }
            applyEqualizerToActiveSession();
            if (loudnessEnhancer == null || loudnessSessionId != sid) {
                releaseLoudnessEnhancer();
                try {
                    Class<?> leClass = Class.forName("android.media.audiofx.LoudnessEnhancer");
                    Constructor<?> ctor = leClass.getConstructor(int.class);
                    loudnessEnhancer = ctor.newInstance(sid);
                    loudnessSessionId = sid;
                } catch (Throwable ignored) {
                    loudnessEnhancer = null;
                    loudnessSessionId = -1;
                }
            }
            applyLoudnessToActiveSession();
        } catch (Throwable ignored) {
        }
    }

    private void applyLoudnessToActiveSession() {
        if (loudnessEnhancer == null) return;
        try {
            Class<?> leClass = loudnessEnhancer.getClass();
            Method setTarget = leClass.getMethod("setTargetGain", int.class);
            Method setEnabled = leClass.getMethod("setEnabled", boolean.class);
            setTarget.invoke(loudnessEnhancer, normalizationEnabled ? 450 : 0);
            setEnabled.invoke(loudnessEnhancer, normalizationEnabled);
        } catch (Throwable ignored) {
        }
    }

    private void releaseLoudnessEnhancer() {
        if (loudnessEnhancer != null) {
            try {
                loudnessEnhancer.getClass().getMethod("release").invoke(loudnessEnhancer);
            } catch (Throwable ignored) {
            }
            loudnessEnhancer = null;
            loudnessSessionId = -1;
        }
    }

    private void applyEqualizerToActiveSession() {
        if (equalizer == null) return;
        try {
            equalizer.setEnabled(eqEnabled);
            if (!eqEnabled) return;
            short bands = equalizer.getNumberOfBands();
            short[] range = equalizer.getBandLevelRange();
            short minMb = range != null && range.length >= 2 ? range[0] : -1200;
            short maxMb = range != null && range.length >= 2 ? range[1] : 1200;

            for (short b = 0; b < bands; b++) {
                int centerHz = equalizer.getCenterFreq(b) / 1000;
                float bestGainDb = interpolateEqGain(centerHz);
                short mb = (short) Math.max(minMb, Math.min(maxMb, Math.round(bestGainDb * 100.0f)));
                equalizer.setBandLevel(b, mb);
            }
        } catch (Throwable ignored) {
        }
    }

    private float interpolateEqGain(int freqHz) {
        int closestIdx = 0;
        int bestDiff = Integer.MAX_VALUE;
        for (int i = 0; i < EQ_BAND_FREQS.length; i++) {
            int diff = Math.abs(EQ_BAND_FREQS[i] - freqHz);
            if (diff < bestDiff) {
                bestDiff = diff;
                closestIdx = i;
            }
        }
        return eqGains[closestIdx];
    }

    private void releaseEqualizer() {
        if (equalizer != null) {
            try {
                equalizer.release();
            } catch (Throwable ignored) {
            }
            equalizer = null;
            equalizerSessionId = -1;
        }
        releaseLoudnessEnhancer();
    }

    private MediaPlayer getPlayer(char deck) {
        return deck == 'B' ? playerB : playerA;
    }

    private void setPlayer(char deck, MediaPlayer mp) {
        if (deck == 'B') playerB = mp;
        else playerA = mp;
    }

    private boolean isDeckPrepared(char deck) {
        return deck == 'B' ? playerBPrepared : playerAPrepared;
    }

    private void setDeckPrepared(char deck, boolean prepared) {
        if (deck == 'B') playerBPrepared = prepared;
        else playerAPrepared = prepared;
    }

    private void releasePlayer(char deck) {
        MediaPlayer mp = getPlayer(deck);
        setDeckPrepared(deck, false);
        setPlayer(deck, null);
        if (mp != null) {
            try {
                if (mp.isPlaying()) mp.stop();
            } catch (Throwable ignored) {
            }
            try {
                mp.reset();
            } catch (Throwable ignored) {
            }
            try {
                mp.release();
            } catch (Throwable ignored) {
            }
        }
    }

    private void emitNativeSnapshot() {
        try {
            JSONObject obj = new JSONObject();
            obj.put("trackId", currentTrackId);
            obj.put("queueIndex", queueIndex);
            obj.put("title", currentTitle);
            obj.put("artist", currentArtist);
            obj.put("album", currentAlbum);
            obj.put("isPlaying", currentIsPlaying);
            obj.put("isBuffering", currentIsBuffering);
            obj.put("isCrossfading", isCrossfading);
            obj.put("currentTime", currentPositionMs / 1000.0);
            obj.put("duration", currentDurationMs / 1000.0);
            obj.put("volume", masterVolume);
            obj.put("isMuted", isMuted);
            obj.put("shuffle", shuffleEnabled);
            obj.put("shuffleMode", shuffleMode);
            obj.put("repeat", repeatMode);
            obj.put("normalizationEnabled", normalizationEnabled);
            obj.put("sleepMode", sleepMode);
            obj.put("sleepEndsAtMs", sleepEndsAtMs > 0L ? sleepEndsAtMs : JSONObject.NULL);
            obj.put("sleepDurationMin", sleepDurationMin > 0 ? sleepDurationMin : JSONObject.NULL);
            obj.put("sleepFadeOut", sleepFadeOut);
            obj.put("playbackError", playbackError.isEmpty() ? JSONObject.NULL : playbackError);
            String json = obj.toString();

            NativeSyncListener listener = nativeSyncListener;
            if (listener != null) {
                listener.onNativeStateChanged(json);
            }

            Intent b = new Intent(BROADCAST_NATIVE_SNAPSHOT);
            b.setPackage(getPackageName());
            b.putExtra(EXTRA_SNAPSHOT_JSON, json);
            sendBroadcast(b);
        } catch (Throwable ignored) {
        }
    }

    private JSONObject buildPersistedStateJson() throws Exception {
        JSONObject state = new JSONObject();
        state.put("queueIndex", queueIndex);
        state.put("positionMs", currentPositionMs);
        state.put("wasPlaying", currentIsPlaying || currentIsBuffering);
        state.put("crossfadeSeconds", crossfadeSeconds);
        state.put("shuffleEnabled", shuffleEnabled);
        state.put("shuffleMode", shuffleMode);
        state.put("repeatMode", repeatMode);
        state.put("eqEnabled", eqEnabled);
        state.put("normalizationEnabled", normalizationEnabled);
        state.put("masterVolume", masterVolume);
        state.put("isMuted", isMuted);

        JSONArray eqArr = new JSONArray();
        for (int i = 0; i < eqGains.length; i++) {
            eqArr.put(eqGains[i]);
        }
        state.put("eqGains", eqArr);

        JSONArray qArr = new JSONArray();
        for (int i = 0; i < queue.size(); i++) {
            NativeTrackItem t = queue.get(i);
            JSONObject item = new JSONObject();
            item.put("id", t.id);
            item.put("title", t.title);
            item.put("artist", t.artist);
            item.put("album", t.album);
            item.put("streamUrl", t.streamUrl);
            item.put("artworkUrl", t.artworkUrl);
            item.put("durationSec", t.durationSec);
            qArr.put(item);
        }
        state.put("queue", qArr);
        return state;
    }

    private void persistAudioStateAsync() {
        lastPersistElapsedMs = SystemClock.elapsedRealtime();
        if (!nativeEngineActive || queue.isEmpty()) return;
        try {
            final String json = buildPersistedStateJson().toString();
            stateIoPool.execute(new Runnable() {
                @Override
                public void run() {
                    writeTextFile(AUDIO_STATE_FILE, json);
                }
            });
        } catch (Throwable ignored) {
        }
    }

    private void persistAudioStateNow() {
        lastPersistElapsedMs = SystemClock.elapsedRealtime();
        if (!nativeEngineActive || queue.isEmpty()) return;
        try {
            writeTextFile(AUDIO_STATE_FILE, buildPersistedStateJson().toString());
        } catch (Throwable ignored) {
        }
    }

    private void clearPersistedPlayingFlag() {
        try {
            currentIsPlaying = false;
            currentIsBuffering = false;
            persistAudioStateNow();
        } catch (Throwable ignored) {
        }
    }

    private void restorePersistedAudioState() {
        String raw = readTextFile(AUDIO_STATE_FILE);
        if (raw == null || raw.isEmpty()) return;
        try {
            JSONObject obj = new JSONObject(raw);
            JSONArray qArr = obj.optJSONArray("queue");
            if (qArr == null || qArr.length() == 0) return;

            int savedIdx = obj.optInt("queueIndex", 0);
            long savedPosMs = Math.max(0L, obj.optLong("positionMs", 0L));
            boolean wasPlaying = obj.optBoolean("wasPlaying", false);
            int cf = obj.optInt("crossfadeSeconds", 0);
            boolean shuf = obj.optBoolean("shuffleEnabled", false);
            String shufMode = obj.optString("shuffleMode", "");
            if (shufMode == null || shufMode.isEmpty()) {
                shufMode = shuf ? "shuffle" : "off";
            }
            String rep = obj.optString("repeatMode", "all");
            boolean eqOn = obj.optBoolean("eqEnabled", false);
            normalizationEnabled = obj.optBoolean("normalizationEnabled", true);
            masterVolume = (float) Math.max(0.0, Math.min(1.0, obj.optDouble("masterVolume", 0.85)));
            isMuted = obj.optBoolean("isMuted", false);
            JSONArray eqArr = obj.optJSONArray("eqGains");
            String eqJson = eqArr != null ? eqArr.toString() : "[]";

            handlePlayQueue(qArr.toString(), savedIdx, cf, shufMode, rep, eqOn, eqJson, savedPosMs, wasPlaying);
        } catch (Throwable ignored) {
        }
    }

    private void writeTextFile(String fileName, String content) {
        if (fileName == null || content == null) return;
        File f = new File(getFilesDir(), fileName);
        FileOutputStream fos = null;
        try {
            fos = new FileOutputStream(f, false);
            fos.write(content.getBytes(StandardCharsets.UTF_8));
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

    private String readTextFile(String fileName) {
        if (fileName == null || fileName.isEmpty()) return null;
        File f = new File(getFilesDir(), fileName);
        if (!f.exists()) return null;
        FileInputStream fis = null;
        try {
            fis = new FileInputStream(f);
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
            return new String(baos.toByteArray(), StandardCharsets.UTF_8);
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (fis != null) {
                try {
                    fis.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    private void applyWebPlaybackState(String title, String artist, String album,
                                       boolean isPlaying, long positionMs, long durationMs,
                                       String artworkUrl) {
        String nextTitle = (title != null && !title.isEmpty()) ? title : "Skytunes Audio Deck";
        String nextArtist = (artist != null && !artist.isEmpty()) ? artist : "Public Drive Relay";
        String nextAlbum = (album != null && !album.isEmpty()) ? album : "Skytunes";
        long nextPos = Math.max(0L, positionMs);
        long nextDur = Math.max(0L, durationMs);
        String normalizedArt = artworkUrl == null ? "" : artworkUrl.trim();
        long nowElapsed = SystemClock.elapsedRealtime();

        if (!isPlaying && !notificationPosted) {
            this.currentTitle = nextTitle;
            this.currentArtist = nextArtist;
            this.currentAlbum = nextAlbum;
            this.currentIsPlaying = false;
            this.currentPositionMs = nextPos;
            this.currentDurationMs = nextDur;
            this.lastSyncElapsedMs = nowElapsed;
            return;
        }

        boolean metadataOrStateChanged = !notificationPosted
                || !nextTitle.equals(this.currentTitle)
                || !nextArtist.equals(this.currentArtist)
                || !nextAlbum.equals(this.currentAlbum)
                || isPlaying != this.currentIsPlaying
                || nextDur != this.currentDurationMs
                || !normalizedArt.equals(this.currentArtworkUrl);

        long expectedPos = this.currentIsPlaying
                ? this.currentPositionMs + Math.max(0L, nowElapsed - lastSyncElapsedMs)
                : this.currentPositionMs;
        boolean positionJumped = Math.abs(nextPos - expectedPos) > 2500L;

        this.currentTitle = nextTitle;
        this.currentArtist = nextArtist;
        this.currentAlbum = nextAlbum;
        this.currentIsPlaying = isPlaying;
        this.currentPositionMs = nextPos;
        this.currentDurationMs = nextDur;
        this.lastSyncElapsedMs = nowElapsed;

        if (!normalizedArt.equals(this.currentArtworkUrl)) {
            this.currentArtworkUrl = normalizedArt;
            this.currentArtwork = loadArtworkFromAsset(normalizedArt);
        }

        if (isPlaying) {
            explicitlyStopped = false;
            requestAudioFocus();
            acquirePowerAndWifiLocks();
        } else {
            releasePowerAndWifiLocks();
        }

        if (metadataOrStateChanged) {
            refreshNotificationAndSession();
        } else if (positionJumped) {
            updateMediaSessionPlaybackState();
        }
    }

    private Bitmap loadArtworkFromAsset(String artworkUrl) {
        if (artworkUrl != null && artworkUrl.startsWith("/")) {
            String assetPath = "www" + artworkUrl;
            try {
                InputStream is = getAssets().open(assetPath);
                Bitmap bmp = BitmapFactory.decodeStream(is);
                is.close();
                if (bmp != null) return bmp;
            } catch (Throwable ignored) {
            }
        }
        return defaultArtwork;
    }

    @SuppressWarnings("deprecation")
    private void requestAudioFocus() {
        if (hasAudioFocus || audioManager == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                Class<?> afrClass = Class.forName("android.media.AudioFocusRequest");
                Class<?> builderClass = Class.forName("android.media.AudioFocusRequest$Builder");
                Object builder = builderClass.getConstructor(int.class).newInstance(AudioManager.AUDIOFOCUS_GAIN);
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build();
                builderClass.getMethod("setAudioAttributes", AudioAttributes.class).invoke(builder, attrs);
                builderClass.getMethod("setOnAudioFocusChangeListener", AudioManager.OnAudioFocusChangeListener.class)
                        .invoke(builder, audioFocusListener);
                builderClass.getMethod("setWillPauseWhenDucked", boolean.class).invoke(builder, false);
                audioFocusRequestObj = builderClass.getMethod("build").invoke(builder);
                int res = (Integer) AudioManager.class.getMethod("requestAudioFocus", afrClass)
                        .invoke(audioManager, audioFocusRequestObj);
                hasAudioFocus = (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
                return;
            } catch (Throwable ignored) {
            }
        }
        int res = audioManager.requestAudioFocus(
                audioFocusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN);
        hasAudioFocus = (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
    }

    @SuppressWarnings("deprecation")
    private void abandonAudioFocus() {
        if (audioManager == null || !hasAudioFocus) return;
        if (Build.VERSION.SDK_INT >= 26 && audioFocusRequestObj != null) {
            try {
                Class<?> afrClass = Class.forName("android.media.AudioFocusRequest");
                AudioManager.class.getMethod("abandonAudioFocusRequest", afrClass)
                        .invoke(audioManager, audioFocusRequestObj);
                hasAudioFocus = false;
                return;
            } catch (Throwable ignored) {
            }
        }
        audioManager.abandonAudioFocus(audioFocusListener);
        hasAudioFocus = false;
    }

    private void updateMediaSessionPlaybackState() {
        if (mediaSession == null) return;
        long actions = PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                | PlaybackState.ACTION_SKIP_TO_NEXT
                | PlaybackState.ACTION_FAST_FORWARD
                | PlaybackState.ACTION_REWIND
                | PlaybackState.ACTION_SEEK_TO
                | PlaybackState.ACTION_PLAY_FROM_MEDIA_ID
                | PlaybackState.ACTION_PLAY_FROM_SEARCH
                | PlaybackState.ACTION_STOP;

        int pbState = currentIsBuffering
                ? PlaybackState.STATE_BUFFERING
                : (currentIsPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED);

        PlaybackState.Builder stateBuilder = new PlaybackState.Builder()
                .setActions(actions)
                .setState(pbState, currentPositionMs, currentIsPlaying ? 1.0f : 0.0f);

        stateBuilder.addCustomAction(new PlaybackState.CustomAction.Builder(
                "ACTION_FAVORITE",
                currentIsFavorite ? "Liked" : "Like",
                currentIsFavorite ? android.R.drawable.btn_star_big_on : android.R.drawable.btn_star_big_off
        ).build());

        mediaSession.setPlaybackState(stateBuilder.build());
    }

    private void refreshNotificationAndSession() {
        if (mediaSession != null) {
            MediaMetadata.Builder meta = new MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
                    .putString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE, currentTitle)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
                    .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, currentArtist)
                    .putString(MediaMetadata.METADATA_KEY_ALBUM, currentAlbum)
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, currentDurationMs);
            Bitmap art = currentArtwork != null ? currentArtwork : defaultArtwork;
            if (art != null) {
                meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
                meta.putBitmap(MediaMetadata.METADATA_KEY_ART, art);
            }
            mediaSession.setMetadata(meta.build());
            updateMediaSessionPlaybackState();
            mediaSession.setActive(true);
        }

        SkytunesWidgetProvider.updateAllWidgets(this, currentTitle, currentArtist, currentIsPlaying);

        Notification notification = buildMediaNotification();
        boolean shouldForeground = currentIsPlaying || currentIsBuffering;
        if (shouldForeground) {
            startForegroundWithMedia(notification);
            notificationPosted = true;
        } else {
            if (Build.VERSION.SDK_INT >= 26) {
                startForegroundWithMedia(notification);
            }
            stopForeground(false);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, notification);
                notificationPosted = true;
            }
        }
    }

    private void startForegroundWithMedia(Notification notification) {
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                Method m = Service.class.getMethod("startForeground", int.class, Notification.class, int.class);
                m.invoke(this, NOTIFICATION_ID, notification, 2); // 2 = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                return;
            } catch (Throwable ignored) {
            }
        }
        startForeground(NOTIFICATION_ID, notification);
    }

    private PendingIntent serviceActionIntent(String action, int reqCode) {
        Intent intent = new Intent(this, PlaybackService.class);
        intent.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                Method m = PendingIntent.class.getMethod(
                        "getForegroundService", Context.class, int.class, Intent.class, int.class);
                return (PendingIntent) m.invoke(null, this, reqCode, intent, flags);
            } catch (Throwable ignored) {
            }
        }
        return PendingIntent.getService(this, reqCode, intent, flags);
    }

    private PendingIntent dismissActionPendingIntent(int reqCode) {
        Intent intent = new Intent(this, PlaybackDismissReceiver.class);
        intent.setAction(PlaybackDismissReceiver.ACTION_DISMISS_STOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(this, reqCode, intent, flags);
    }

    @SuppressWarnings("deprecation")
    private Notification buildMediaNotification() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, launchIntent, piFlags);

        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= 26) {
            ensureNotificationChannel();
            builder = createChannelBuilder();
        } else {
            builder = new Notification.Builder(this);
        }

        Notification.Action prevAction = new Notification.Action.Builder(
                android.R.drawable.ic_media_previous,
                "Previous",
                serviceActionIntent(ACTION_PREV, 1)).build();

        Notification.Action playPauseAction = new Notification.Action.Builder(
                currentIsPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                currentIsPlaying ? "Pause" : "Play",
                serviceActionIntent(ACTION_TOGGLE_PLAY, 2)).build();

        Notification.Action nextAction = new Notification.Action.Builder(
                android.R.drawable.ic_media_next,
                "Next",
                serviceActionIntent(ACTION_NEXT, 3)).build();

        Notification.Action closeAction = new Notification.Action.Builder(
                android.R.drawable.ic_menu_close_clear_cancel,
                "Close",
                dismissActionPendingIntent(5)).build();

        Notification.MediaStyle mediaStyle = new Notification.MediaStyle()
                .setShowActionsInCompactView(0, 1, 2);
        if (mediaSession != null) {
            mediaStyle.setMediaSession(mediaSession.getSessionToken());
        }

        builder.setContentTitle(currentTitle)
                .setContentText(currentArtist)
                .setSubText(currentAlbum)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentIntent(contentIntent)
                .setDeleteIntent(dismissActionPendingIntent(4))
                .setCategory(Notification.CATEGORY_TRANSPORT)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(currentIsPlaying || currentIsBuffering)
                .setShowWhen(false)
                .addAction(prevAction)
                .addAction(playPauseAction)
                .addAction(nextAction)
                .addAction(closeAction)
                .setStyle(mediaStyle);

        Bitmap art = currentArtwork != null ? currentArtwork : defaultArtwork;
        if (art != null) {
            builder.setLargeIcon(art);
        }

        return builder.build();
    }

    private void ensureNotificationChannel() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            Class<?> channelClass = Class.forName("android.app.NotificationChannel");
            Constructor<?> ctor = channelClass.getConstructor(String.class, CharSequence.class, int.class);
            // Importance 3 = IMPORTANCE_DEFAULT (silent + visible on lockscreen & resists OEM throttling)
            Object channel = ctor.newInstance(CHANNEL_ID, "Skytunes Media Playback", 3);
            Method setSound = channelClass.getMethod("setSound", android.net.Uri.class, android.media.AudioAttributes.class);
            setSound.invoke(channel, null, null);
            Method enableVibration = channelClass.getMethod("enableVibration", boolean.class);
            enableVibration.invoke(channel, false);
            Method setLockscreenVisibility = channelClass.getMethod("setLockscreenVisibility", int.class);
            setLockscreenVisibility.invoke(channel, Notification.VISIBILITY_PUBLIC);
            Method createMethod = NotificationManager.class.getMethod("createNotificationChannel", channelClass);
            createMethod.invoke(nm, channel);
        } catch (Throwable ignored) {
        }
    }

    private Notification.Builder createChannelBuilder() {
        try {
            Constructor<Notification.Builder> ctor =
                    Notification.Builder.class.getConstructor(Context.class, String.class);
            return ctor.newInstance(this, CHANNEL_ID);
        } catch (Throwable ignored) {
            return new Notification.Builder(this);
        }
    }
}
