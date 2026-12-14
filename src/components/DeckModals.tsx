import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Car,
  Cast,
  Check,
  Copy,
  GripVertical,
  Heart,
  ListMusic,
  Mic,
  MicOff,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Save,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import type {
  LyricsResult,
  RepeatMode,
  ShuffleMode,
  SleepTimerState,
  Track,
} from '../types/skytunes';
import { formatDuration, formatTotalRuntime } from '../utils/audioMath';
import {
  cleanLyricsArtistName,
  findActiveLyricIndex,
  parseManualLyricsQuery,
  splitEmbeddedArtistTitle,
} from '../utils/lyricsParser';

interface QueueModalProps {
  open: boolean;
  onClose: () => void;
  queue: Track[];
  queueIndex: number;
  onJumpToIndex: (index: number) => void;
  onReorderQueue: (fromIndex: number, toIndex: number) => void;
  onRemoveFromQueue: (index: number) => void;
  onClearUpcoming: () => void;
  onShuffleUpcoming?: () => void;
  onSaveQueueAsPlaylist: (name: string) => void;
}

export const QueueModal: React.FC<QueueModalProps> = ({
  open,
  onClose,
  queue,
  queueIndex,
  onJumpToIndex,
  onReorderQueue,
  onRemoveFromQueue,
  onClearUpcoming,
  onShuffleUpcoming,
  onSaveQueueAsPlaylist,
}) => {
  const [playlistName, setPlaylistName] = useState('');
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  if (!open) return null;

  const upcomingCount = Math.max(0, queue.length - Math.max(0, queueIndex + 1));
  const totalSec = queue.reduce((sum, t) => sum + (t.durationSec > 0 ? t.durationSec : 0), 0);
  const totalRuntimeLabel = formatTotalRuntime(totalSec);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (queue.length === 0) return;
    const finalName = playlistName.trim() || `Queue Mix ${new Date().toLocaleDateString()}`;
    onSaveQueueAsPlaylist(finalName);
    setPlaylistName('');
    setSavedFeedback(`Saved "${finalName}" (${queue.length} tracks)`);
    window.setTimeout(() => setSavedFeedback(null), 2600);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Play Queue"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="hull-panel flex max-h-[88vh] w-full max-w-xl flex-col rounded-t-2xl sm:rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-slate-800/80">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
              Up Next Queue
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {queue.length} {queue.length === 1 ? 'track' : 'tracks'}
              {totalRuntimeLabel ? ` · ${totalRuntimeLabel}` : ''} · {upcomingCount} up next
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {upcomingCount > 1 && onShuffleUpcoming && (
              <button
                type="button"
                onClick={onShuffleUpcoming}
                data-testid="shuffle-upcoming-btn"
                title="Shuffle upcoming tracks in queue"
                className="flex min-h-[38px] items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 text-xs font-semibold neon-text hover:opacity-90"
              >
                <Shuffle className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Shuffle Next</span>
              </button>
            )}
            {upcomingCount > 0 && (
              <button
                type="button"
                onClick={onClearUpcoming}
                className="min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs font-medium text-slate-600 hover:text-rose-500 dark:border-slate-700 dark:text-slate-300"
              >
                Clear Up Next
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close queue"
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Save Queue as Playlist Bar */}
        {queue.length > 0 && (
          <form
            onSubmit={handleSave}
            className="flex flex-wrap items-center gap-2 border-b border-slate-200/80 px-5 py-3 dark:border-slate-800/80"
          >
            <label htmlFor="save-queue-name" className="sr-only">
              Playlist name for queue
            </label>
            <input
              id="save-queue-name"
              type="text"
              value={playlistName}
              onChange={(e) => setPlaylistName(e.target.value)}
              placeholder="Name to save queue as playlist..."
              className="h-10 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
            />
            <button
              type="submit"
              className="neon-bg flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save Queue</span>
            </button>
            {savedFeedback && (
              <span className="w-full font-mono text-xs neon-text">{savedFeedback}</span>
            )}
          </form>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-3">
          {queue.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Queue is empty. Play a song or tap Add to Queue from your Library.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {queue.map((track, idx) => {
                const isCurrent = idx === queueIndex;
                const isDropTarget =
                  dragOverIdx === idx && draggedIdx !== null && draggedIdx !== idx;
                return (
                  <div
                    key={`${track.id}-${idx}`}
                    draggable
                    data-testid={`queue-track-row-${idx}`}
                    onDragStart={(e) => {
                      setDraggedIdx(idx);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', String(idx));
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverIdx !== idx) {
                        setDragOverIdx(idx);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const rawFrom = e.dataTransfer.getData('text/plain');
                      const from =
                        draggedIdx !== null
                          ? draggedIdx
                          : rawFrom !== ''
                            ? Number(rawFrom)
                            : -1;
                      if (from >= 0 && from !== idx) {
                        onReorderQueue(from, idx);
                      }
                      setDraggedIdx(null);
                      setDragOverIdx(null);
                    }}
                    onDragEnd={() => {
                      setDraggedIdx(null);
                      setDragOverIdx(null);
                    }}
                    className={`flex items-center justify-between gap-2 py-2.5 transition-colors ${
                      isCurrent ? 'neon-bg-soft -mx-2 rounded-xl px-2' : ''
                    } ${draggedIdx === idx ? 'opacity-50' : ''} ${
                      isDropTarget ? 'ring-2 ring-cyan-400/70 rounded-xl' : ''
                    }`}
                  >
                    <span
                      title="Drag to reorder queue"
                      aria-hidden="true"
                      className="flex h-8 w-5 shrink-0 cursor-grab items-center justify-center text-slate-400 active:cursor-grabbing dark:text-slate-500"
                    >
                      <GripVertical className="h-4 w-4" />
                    </span>
                    <button
                      type="button"
                      onClick={() => onJumpToIndex(idx)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <span className="w-5 shrink-0 text-right font-mono text-xs text-slate-400">
                        {isCurrent ? '▶' : idx + 1}
                      </span>
                      <img
                        src={track.artworkUrl || '/pwa-192x192.png'}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-10 w-10 shrink-0 rounded-lg object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-sm font-semibold ${
                            isCurrent ? 'neon-text' : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {track.title}
                        </p>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          {track.artist} · {isCurrent ? 'Now Playing' : idx < queueIndex ? 'Played' : 'Up Next'}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => onReorderQueue(idx, idx - 1)}
                        aria-label={`Move ${track.title} up`}
                        className="flex min-h-[38px] min-w-[36px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === queue.length - 1}
                        onClick={() => onReorderQueue(idx, idx + 1)}
                        aria-label={`Move ${track.title} down`}
                        className="flex min-h-[38px] min-w-[36px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-800"
                      >
                        <ArrowDown className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveFromQueue(idx)}
                        aria-label={`Remove ${track.title} from queue`}
                        className="flex min-h-[38px] min-w-[36px] items-center justify-center rounded-lg text-slate-500 hover:text-rose-500 dark:text-slate-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface LyricsModalProps {
  open: boolean;
  onClose: () => void;
  track: Track | null;
  currentTime: number;
  onSeek: (sec: number) => void;
  cachedLyrics?: LyricsResult | null;
  onSaveTrackLyricsMeta?: (
    track: Track,
    update: {
      artist?: string;
      title?: string;
      lyricsQuery?: string;
      resolvedLyrics?: LyricsResult;
    }
  ) => void;
}

export const LyricsModal: React.FC<LyricsModalProps> = ({
  open,
  onClose,
  track,
  currentTime,
  onSeek,
  cachedLyrics,
  onSaveTrackLyricsMeta,
}) => {
  const [loading, setLoading] = useState(false);
  const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customQuery, setCustomQuery] = useState('');
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  const loadLyrics = async (
    trackName: string,
    artistName: string,
    albumName?: string,
    duration?: number,
    rawQuery?: string
  ): Promise<LyricsResult | null> => {
    const effectiveTrack = trackName.trim() || (rawQuery || '').trim();
    if (!effectiveTrack) return null;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        track_name: effectiveTrack,
        artist_name: artistName || '',
        album_name: albumName || '',
        duration: duration && duration > 0 ? String(Math.round(duration)) : '0',
      });
      if (rawQuery && rawQuery.trim()) {
        qs.set('raw_query', rawQuery.trim());
      }
      const res = await fetch(`/api/lyrics?${qs.toString()}`);
      if (!res.ok) throw new Error('Lyrics service unreachable');
      const data = (await res.json()) as LyricsResult;
      setLyrics(data);
      return data;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to fetch lyrics');
      return null;
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !track) return;
    setSavedNote(null);
    setError(null);
    const cleaned = splitEmbeddedArtistTitle(track.title, track.artist, track.album || track.folderName);
    const initialInput =
      track.lyricsQuery?.trim() ||
      `${cleaned.title}${cleaned.artist ? ` ${cleaned.artist}` : ''}`.trim();
    setCustomQuery(initialInput);

    if (cachedLyrics?.found) {
      setLyrics(cachedLyrics);
      setLoading(false);
      return;
    }

    const initialParsed = track.lyricsQuery
      ? parseManualLyricsQuery(
          track.lyricsQuery,
          track.title,
          track.artist,
          track.album || track.folderName
        )
      : null;
    const queryTrack = initialParsed?.trackName || cleaned.title;
    const queryArtist = initialParsed?.artistName || cleaned.artist;

    void loadLyrics(
      queryTrack,
      queryArtist,
      track.album,
      track.durationSec,
      track.lyricsQuery
    ).then((data) => {
      if (data?.found && onSaveTrackLyricsMeta) {
        onSaveTrackLyricsMeta(track, { resolvedLyrics: data });
      }
    });
  }, [open, track?.id]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const activeLineIndex = useMemo(() => {
    if (!lyrics || lyrics.syncedLines.length === 0) return -1;
    return findActiveLyricIndex(lyrics.syncedLines, currentTime);
  }, [lyrics, currentTime]);

  useEffect(() => {
    if (!open || activeLineIndex < 0) return;
    activeLineRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [open, activeLineIndex]);

  const handleManualLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!track) return;
    setSavedNote(null);

    const parsed = parseManualLyricsQuery(
      customQuery || track.title,
      track.title,
      track.artist,
      track.album || track.folderName
    );
    const data = await loadLyrics(
      parsed.trackName,
      parsed.artistName,
      track.album,
      track.durationSec,
      parsed.query
    );

    const matchedArtist = data?.found
      ? cleanLyricsArtistName(data.artistName || '', track.album || track.folderName)
      : '';
    const artistToSave =
      parsed.artistFromInput && matchedArtist && matchedArtist.toLowerCase() === parsed.artistFromInput.toLowerCase()
        ? matchedArtist
        : parsed.artistFromInput || matchedArtist;

    if (onSaveTrackLyricsMeta && (data?.found || parsed.artistFromInput)) {
      const normalizedCustomQuery = parsed.query;
      onSaveTrackLyricsMeta(track, {
        ...(artistToSave ? { artist: artistToSave } : {}),
        lyricsQuery: normalizedCustomQuery,
        ...(data?.found ? { resolvedLyrics: data } : {}),
      });
      if (artistToSave) {
        setSavedNote(`Saved artist "${artistToSave}" — remembered for seamless lyrics next time.`);
      } else if (data?.found) {
        setSavedNote('Saved lyrics search match for next time.');
      }
    }
  };

  if (!open) return null;

  const displayMeta = track
    ? splitEmbeddedArtistTitle(track.title, track.artist, track.album || track.folderName)
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Synced Lyrics"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="hull-panel flex max-h-[88vh] w-full max-w-xl flex-col rounded-t-2xl sm:rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-slate-800/80">
          <div className="min-w-0 flex-1 pr-3">
            <h2 className="truncate font-display text-lg font-bold text-slate-900 dark:text-slate-50">
              {displayMeta ? displayMeta.title : 'Lyrics'}
            </h2>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {displayMeta
                ? `${displayMeta.artist || 'Unknown Artist'} · Powered by LRCLIB`
                : 'Play a track to view synced lyrics'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close lyrics"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Manual Lyric Search Refinement (typing artist after song name saves automatically) */}
        {track && (
          <div className="border-b border-slate-200/80 px-5 py-2.5 dark:border-slate-800/80">
            <form onSubmit={(e) => void handleManualLookup(e)} className="flex items-center gap-2">
              <label htmlFor="lyrics-manual-query" className="sr-only">
                Search lyrics query
              </label>
              <input
                id="lyrics-manual-query"
                type="text"
                value={customQuery}
                onChange={(e) => setCustomQuery(e.target.value)}
                placeholder="Type artist after song name (auto-saves for next time)..."
                className="h-9 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950/70 dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={loading}
                className="flex h-9 items-center gap-1 rounded-xl border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Lookup</span>
              </button>
            </form>
            {savedNote && (
              <p className="mt-1.5 font-mono text-[11px] neon-text" role="status">
                {savedNote}
              </p>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-5">
          {!track ? (
            <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Start streaming any song to view live synced lyrics.
            </p>
          ) : loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-sm text-slate-500 dark:text-slate-400">
              <RefreshCw className="h-6 w-6 animate-spin neon-text" />
              <span>Fetching synced lyrics from LRCLIB...</span>
            </div>
          ) : error ? (
            <p className="py-10 text-center text-sm text-rose-500">{error}</p>
          ) : lyrics?.instrumental ? (
            <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Instrumental track — no vocals detected.
            </p>
          ) : lyrics && lyrics.syncedLines.length > 0 ? (
            <div className="flex flex-col gap-2">
              {lyrics.syncedLines.map((line, idx) => {
                const isActive = idx === activeLineIndex;
                return (
                  <button
                    key={`${line.timeSec}-${idx}`}
                    ref={isActive ? activeLineRef : undefined}
                    type="button"
                    onClick={() => onSeek(line.timeSec)}
                    className={`skytunes-gpu-layer w-full rounded-xl px-3 py-2 text-left transition-colors ${
                      isActive
                        ? 'neon-bg-soft neon-text text-base font-bold scale-[1.01]'
                        : idx < activeLineIndex
                          ? 'text-sm text-slate-400 dark:text-slate-500'
                          : 'text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <span className="mr-2 font-mono text-[10px] opacity-60 tabular-nums">
                      {formatDuration(line.timeSec)}
                    </span>
                    <span>{line.text}</span>
                  </button>
                );
              })}
            </div>
          ) : lyrics?.plainLyrics ? (
            <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-700 dark:text-slate-200">
              {lyrics.plainLyrics}
            </pre>
          ) : (
            <div className="py-12 text-center">
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                No matching lyrics found on LRCLIB for this title yet.
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Type the artist name after the song title above and tap Lookup — it will remember it for next time.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface SleepTimerModalProps {
  open: boolean;
  onClose: () => void;
  sleepTimer: SleepTimerState;
  sleepRemainingSec: number;
  onSetSleepTimer: (
    mode: SleepTimerState['mode'],
    durationMin?: number | null,
    fadeOut?: boolean
  ) => void;
}

export const SleepTimerModal: React.FC<SleepTimerModalProps> = ({
  open,
  onClose,
  sleepTimer,
  sleepRemainingSec,
  onSetSleepTimer,
}) => {
  const [fadeOut, setFadeOut] = useState(sleepTimer.fadeOut);

  useEffect(() => {
    setFadeOut(sleepTimer.fadeOut);
  }, [sleepTimer.fadeOut]);

  if (!open) return null;

  const presets = [10, 15, 30, 60];
  const mins = Math.floor(sleepRemainingSec / 60);
  const secs = sleepRemainingSec % 60;
  const countdownText = `${mins}:${secs.toString().padStart(2, '0')}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sleep Timer"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="hull-panel w-full max-w-md rounded-t-2xl p-5 sm:rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200/80 pb-3.5 dark:border-slate-800/80">
          <div className="flex items-center gap-2">
            <Moon className="h-5 w-5 neon-text" />
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
              Sleep Timer
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sleep timer"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Live Status */}
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-100/70 p-3.5 text-center dark:border-slate-800 dark:bg-slate-950/60">
          {sleepTimer.mode === 'duration' ? (
            <>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pausing playback in
              </p>
              <p className="mt-0.5 font-mono text-2xl font-bold tabular-nums neon-text">
                {countdownText}
              </p>
            </>
          ) : sleepTimer.mode === 'end-of-song' ? (
            <p className="text-sm font-semibold neon-text">
              Stopping automatically at end of current song
            </p>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Timer off — select a quick preset below
            </p>
          )}
        </div>

        {/* Quick Presets 10 / 15 / 30 / 60 min */}
        <div className="mt-4 grid grid-cols-4 gap-2">
          {presets.map((m) => {
            const active = sleepTimer.mode === 'duration' && sleepTimer.durationMin === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => onSetSleepTimer('duration', m, fadeOut)}
                className={`min-h-[46px] rounded-xl font-mono text-sm font-bold transition-colors ${
                  active
                    ? 'neon-bg'
                    : 'border border-slate-300 text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {m}m
              </button>
            );
          })}
        </div>

        {/* End of Song + Fade Out Switch */}
        <div className="mt-3 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => onSetSleepTimer('end-of-song', null, fadeOut)}
            className={`flex min-h-[46px] items-center justify-between rounded-xl px-4 text-xs font-semibold transition-colors ${
              sleepTimer.mode === 'end-of-song'
                ? 'neon-bg'
                : 'border border-slate-300 text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <span className="flex items-center gap-2">
              <Timer className="h-4 w-4" />
              <span>Stop at End of Current Song</span>
            </span>
            {sleepTimer.mode === 'end-of-song' && <Check className="h-4 w-4" />}
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={fadeOut}
            onClick={() => {
              const nextFade = !fadeOut;
              setFadeOut(nextFade);
              if (sleepTimer.mode !== 'off') {
                onSetSleepTimer(sleepTimer.mode, sleepTimer.durationMin, nextFade);
              }
            }}
            className="flex min-h-[46px] items-center justify-between rounded-xl border border-slate-200 px-4 text-xs font-medium text-slate-700 dark:border-slate-800 dark:text-slate-200"
          >
            <span>Gentle 15s Fade-Out Before Stop</span>
            <span className={`font-mono font-bold ${fadeOut ? 'neon-text' : 'text-slate-400'}`}>
              {fadeOut ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>

        {sleepTimer.mode !== 'off' && (
          <button
            type="button"
            onClick={() => onSetSleepTimer('off', null, fadeOut)}
            className="mt-4 h-11 w-full rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs font-semibold text-rose-500 hover:bg-rose-500/20"
          >
            Cancel Sleep Timer
          </button>
        )}
      </div>
    </div>
  );
};

interface CastModalProps {
  open: boolean;
  onClose: () => void;
  currentTrack: Track | null;
  activeDeckRef: React.RefObject<HTMLAudioElement | null>;
  resolveTrackStreamUrl: (track: Track) => Promise<string>;
}

export const CastModal: React.FC<CastModalProps> = ({
  open,
  onClose,
  currentTrack,
  activeDeckRef,
  resolveTrackStreamUrl,
}) => {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [lanBaseUrl, setLanBaseUrl] = useState<string>('');
  const [directStreamUrl, setDirectStreamUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStatusMsg(null);
    void (async () => {
      try {
        const res = await fetch('/api/cast/network-info');
        if (res.ok) {
          const data = (await res.json()) as { primaryUrl?: string };
          if (data.primaryUrl) setLanBaseUrl(data.primaryUrl);
        }
      } catch {
        // ignore network lookup error
      }
      if (currentTrack) {
        const pathUrl = await resolveTrackStreamUrl(currentTrack);
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        const abs = pathUrl.startsWith('http') ? pathUrl : `${origin}${pathUrl}`;
        setDirectStreamUrl(abs);
      } else {
        setDirectStreamUrl('');
      }
    })();
  }, [open, currentTrack, resolveTrackStreamUrl]);

  const lanStreamLink = useMemo(() => {
    if (!directStreamUrl) return lanBaseUrl || '';
    if (lanBaseUrl && directStreamUrl.includes('localhost')) {
      return directStreamUrl.replace(/http:\/\/localhost:\d+/, lanBaseUrl);
    }
    if (lanBaseUrl && directStreamUrl.includes('127.0.0.1')) {
      return directStreamUrl.replace(/http:\/\/127\.0\.0\.1:\d+/, lanBaseUrl);
    }
    return directStreamUrl;
  }, [directStreamUrl, lanBaseUrl]);

  if (!open) return null;

  const isAndroidNative = Boolean(window.SkytunesAndroidBridge?.openCastPicker);

  const handleBrowserRemoteCast = async () => {
    setStatusMsg(null);
    if (isAndroidNative && window.SkytunesAndroidBridge?.openCastPicker) {
      window.SkytunesAndroidBridge.openCastPicker();
      setStatusMsg('Opened Android system Cast & Audio Output picker.');
      return;
    }

    const deck = activeDeckRef.current as (HTMLAudioElement & {
      remote?: { prompt?: () => Promise<void> };
    }) | null;
    if (deck?.remote?.prompt) {
      try {
        await deck.remote.prompt();
        setStatusMsg('Connected or awaiting device selection.');
        return;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('cancel')) {
          setStatusMsg('Device selection cancelled.');
          return;
        }
      }
    }
    setStatusMsg(
      'Open Chrome menu (⋮) → Cast / Cast tab to send audio directly to Chromecast, Google TV, or Nest speakers.'
    );
  };

  const handleCopyUrl = async () => {
    if (!lanStreamLink) return;
    try {
      await navigator.clipboard.writeText(lanStreamLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restriction
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Cast to TV or Speaker"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="hull-panel w-full max-w-md rounded-t-2xl p-5 sm:rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200/80 pb-3.5 dark:border-slate-800/80">
          <div className="flex items-center gap-2">
            <Cast className="h-5 w-5 neon-text" />
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
              Cast to TV or Speaker
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cast dialog"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">
          Stream {currentTrack ? `"${currentTrack.title}"` : 'your Skytunes deck'} wirelessly to Chromecast TVs, Nest / Google Home speakers, Bluetooth Hi-Fi, or DLNA receivers.
        </p>

        <button
          type="button"
          onClick={() => void handleBrowserRemoteCast()}
          className="neon-bg mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold"
        >
          <Cast className="h-4 w-4" />
          <span>{isAndroidNative ? 'Open Android Cast / Output Picker' : 'Select Cast / Wireless Device'}</span>
        </button>

        {statusMsg && (
          <p className="mt-3 rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-800 dark:text-cyan-200">
            {statusMsg}
          </p>
        )}

        {lanStreamLink && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-100/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
            <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              Direct Cast / DLNA Stream URL
            </p>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={lanStreamLink}
                aria-label="Direct Cast stream URL"
                className="h-9 min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-[11px] text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              />
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                aria-label="Copy stream URL"
                className="flex h-9 items-center gap-1 rounded-lg border border-slate-300 px-2.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                {copied ? <Check className="h-3.5 w-3.5 neon-text" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface CarModeOverlayProps {
  open: boolean;
  onClose: () => void;
  currentTrack: Track | null;
  isPlaying: boolean;
  isFavorite: boolean;
  shuffleMode: ShuffleMode;
  repeat: RepeatMode;
  currentTime: number;
  duration: number;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onToggleFavorite: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onVoiceCommand: (transcript: string) => string;
}

export const CarModeOverlay: React.FC<CarModeOverlayProps> = ({
  open,
  onClose,
  currentTrack,
  isPlaying,
  isFavorite,
  shuffleMode,
  repeat,
  currentTime,
  duration,
  onTogglePlay,
  onNext,
  onPrev,
  onToggleFavorite,
  onToggleShuffle,
  onCycleRepeat,
  onVoiceCommand,
}) => {
  const [listening, setListening] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);

  useEffect(() => {
    window.__skytunesVoiceResult = (transcript: string) => {
      setListening(false);
      if (transcript.trim()) {
        const result = onVoiceCommand(transcript);
        setVoiceFeedback(result);
      } else {
        setVoiceFeedback('No speech detected.');
      }
    };
    return () => {
      delete window.__skytunesVoiceResult;
    };
  }, [onVoiceCommand]);

  if (!open) return null;

  const progress = duration > 0 ? Math.min(100, Math.round((currentTime / duration) * 100)) : 0;

  const handleVoicePress = () => {
    setVoiceFeedback(null);
    if (window.SkytunesAndroidBridge?.startVoiceRecognition) {
      setListening(true);
      window.SkytunesAndroidBridge.startVoiceRecognition();
      return;
    }

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceFeedback('Voice commands work natively in the Android APK & Chrome. Try: "Next", "Pause", "Shuffle", "Like".');
      return;
    }

    try {
      const rec = new SpeechRec() as {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      setListening(true);
      rec.onresult = (ev) => {
        const text = ev.results?.[0]?.[0]?.transcript || '';
        setListening(false);
        if (text) {
          setVoiceFeedback(onVoiceCommand(text));
        }
      };
      rec.onerror = () => {
        setListening(false);
        setVoiceFeedback('Microphone unavailable or permission denied.');
      };
      rec.onend = () => {
        setListening(false);
      };
      rec.start();
    } catch {
      setListening(false);
      setVoiceFeedback('Voice recognition could not start in this browser.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Android Auto Car Mode"
      className="fixed inset-0 z-[60] flex flex-col justify-between bg-[#05070C] p-5 text-slate-50 sm:p-8"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Car className="h-6 w-6 neon-text" />
          <span className="font-display text-lg font-bold tracking-tight">
            Skytunes Car Mode
          </span>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleVoicePress}
            className={`flex min-h-[52px] items-center gap-2 rounded-2xl px-5 text-sm font-bold transition-colors ${
              listening
                ? 'bg-rose-600 text-white'
                : 'border border-cyan-500/40 bg-cyan-500/15 neon-text'
            }`}
          >
            {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            <span>{listening ? 'Listening...' : 'Voice Command'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Exit Car Mode"
            className="flex min-h-[52px] items-center gap-1.5 rounded-2xl border border-slate-700 bg-slate-900 px-4 text-sm font-semibold text-slate-200 hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
            <span>Exit</span>
          </button>
        </div>
      </div>

      {voiceFeedback && (
        <div className="mx-auto mt-3 w-full max-w-2xl rounded-2xl border border-cyan-500/35 bg-cyan-500/10 px-4 py-3 text-center text-sm font-medium text-cyan-200">
          {voiceFeedback}
        </div>
      )}

      {/* Oversized Track Identity & Progress */}
      <div className="mx-auto my-auto flex w-full max-w-2xl flex-col items-center gap-5 text-center">
        <img
          src={currentTrack?.artworkUrl || '/pwa-512x512.png'}
          alt=""
          referrerPolicy="no-referrer"
          className="h-36 w-36 rounded-3xl object-cover shadow-2xl ring-2 ring-cyan-400/40 sm:h-48 sm:w-48"
        />
        <div className="w-full px-2">
          <h2 className="truncate font-display text-2xl font-extrabold sm:text-3xl">
            {currentTrack ? currentTrack.title : 'Ready to Drive'}
          </h2>
          <p className="mt-1 truncate text-base text-slate-400 sm:text-lg">
            {currentTrack ? `${currentTrack.artist} · ${currentTrack.folderName}` : 'Choose music or say "Play"'}
          </p>
        </div>

        <div className="w-full">
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="neon-bg skytunes-gpu-layer h-full w-full origin-left will-change-transform transition-transform duration-150"
              style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress / 100))})` }}
            />
          </div>
          <div className="mt-2 flex justify-between font-mono text-sm text-slate-400 tabular-nums">
            <span>{formatDuration(currentTime)}</span>
            <span>{formatDuration(duration)}</span>
          </div>
        </div>
      </div>

      {/* Oversized Car Controls */}
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
        <div className="grid grid-cols-3 gap-4">
          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous track"
            className="flex min-h-[76px] items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/90 text-slate-100 active:scale-95"
          >
            <SkipBack className="h-9 w-9 fill-current" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="neon-bg flex min-h-[76px] items-center justify-center rounded-2xl shadow-lg active:scale-95"
          >
            {isPlaying ? (
              <Pause className="h-10 w-10 fill-current" />
            ) : (
              <Play className="h-10 w-10 fill-current" />
            )}
          </button>
          <button
            type="button"
            onClick={onNext}
            aria-label="Next track"
            className="flex min-h-[76px] items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/90 text-slate-100 active:scale-95"
          >
            <SkipForward className="h-9 w-9 fill-current" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-4">
          <button
            type="button"
            onClick={onToggleShuffle}
            className={`flex min-h-[56px] items-center justify-center gap-2 rounded-2xl text-sm font-bold ${
              shuffleMode === 'smart'
                ? 'neon-bg'
                : shuffleMode === 'shuffle'
                  ? 'neon-bg-soft neon-text'
                  : 'border border-slate-800 bg-slate-900 text-slate-300'
            }`}
          >
            {shuffleMode === 'smart' ? <Sparkles className="h-5 w-5" /> : <Shuffle className="h-5 w-5" />}
            <span>{shuffleMode === 'smart' ? 'Smart' : shuffleMode === 'shuffle' ? 'Shuffle' : 'Linear'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleFavorite}
            className={`flex min-h-[56px] items-center justify-center gap-2 rounded-2xl text-sm font-bold ${
              isFavorite
                ? 'border border-rose-500/50 bg-rose-500/20 text-rose-400'
                : 'border border-slate-800 bg-slate-900 text-slate-300'
            }`}
          >
            <Heart className={`h-5 w-5 ${isFavorite ? 'fill-current' : ''}`} />
            <span>{isFavorite ? 'Liked' : 'Like'}</span>
          </button>

          <button
            type="button"
            onClick={onCycleRepeat}
            className={`flex min-h-[56px] items-center justify-center gap-2 rounded-2xl text-sm font-bold ${
              repeat !== 'off'
                ? 'neon-bg-soft neon-text'
                : 'border border-slate-800 bg-slate-900 text-slate-300'
            }`}
          >
            {repeat === 'one' ? <Repeat1 className="h-5 w-5" /> : <Repeat className="h-5 w-5" />}
            <span>Repeat: {repeat.toUpperCase()}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
