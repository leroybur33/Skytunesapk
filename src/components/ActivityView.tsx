import React, { memo, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Clock,
  CopyCheck,
  History,
  Play,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { ListeningStats, PlayHistoryEntry, Track } from '../types/skytunes';
import {
  collectDuplicateIdsToRemove,
  findDuplicateTracks,
  formatListeningDuration,
} from '../utils/libraryInsights';

interface ActivityViewProps {
  tracks: Track[];
  favoriteTrackIds: string[];
  history: PlayHistoryEntry[];
  stats: ListeningStats;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onClearHistory: () => void;
  onRemoveTrackIds: (ids: string[]) => void;
}

const ActivityViewComponent: React.FC<ActivityViewProps> = ({
  tracks,
  favoriteTrackIds,
  history,
  stats,
  onPlayTrack,
  onClearHistory,
  onRemoveTrackIds,
}) => {
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);

  const trackById = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);

  const totalPlaysCount = useMemo(
    () => Object.values(stats.trackPlayCounts).reduce((acc, v) => acc + v, 0),
    [stats.trackPlayCounts]
  );

  const topArtists = useMemo(() => {
    const entries = Object.entries(stats.artistListeningSec)
      .filter(([artist, sec]) => artist && artist !== 'Unknown Artist' && sec > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    const maxSec = entries[0]?.[1] || 1;
    return entries.map(([artist, sec]) => ({
      artist,
      sec,
      pct: Math.max(8, Math.round((sec / maxSec) * 100)),
    }));
  }, [stats.artistListeningSec]);

  const topSongs = useMemo(() => {
    return Object.entries(stats.trackPlayCounts)
      .map(([trackId, plays]) => ({
        trackId,
        plays,
        sec: stats.trackListeningSec[trackId] || 0,
        track: trackById.get(trackId),
      }))
      .filter((item): item is { trackId: string; plays: number; sec: number; track: Track } =>
        Boolean(item.track && item.plays > 0)
      )
      .sort((a, b) => b.plays - a.plays || b.sec - a.sec)
      .slice(0, 8);
  }, [stats.trackListeningSec, stats.trackPlayCounts, trackById]);

  const duplicateGroups = useMemo(() => findDuplicateTracks(tracks), [tracks]);
  const duplicateRemoveIds = useMemo(() => collectDuplicateIdsToRemove(tracks), [tracks]);

  const handleRemoveAllDuplicates = () => {
    if (duplicateRemoveIds.length === 0) return;
    onRemoveTrackIds(duplicateRemoveIds);
    setCleanupNotice(`Removed ${duplicateRemoveIds.length} duplicate track(s) cleanly.`);
    window.setTimeout(() => setCleanupNotice(null), 3200);
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Listening Stats Dashboard */}
      <section className="hull-panel rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 font-display text-xl font-bold text-slate-900 dark:text-slate-50">
              <BarChart3 className="h-5 w-5 neon-text" />
              <span>Listening Stats & Activity</span>
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Your local playback time, top artists, top songs, recently played log, and duplicate library hygiene.
            </p>
          </div>
        </div>

        {/* Summary Metrics Row */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl bg-slate-50/80 p-3.5 dark:bg-slate-950/60">
            <p className="text-xs text-slate-500 dark:text-slate-400">Total Listening Time</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums neon-text">
              {formatListeningDuration(stats.totalListeningSec)}
            </p>
          </div>
          <div className="rounded-xl bg-slate-50/80 p-3.5 dark:bg-slate-950/60">
            <p className="text-xs text-slate-500 dark:text-slate-400">Tracks Streamed</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
              {totalPlaysCount}
            </p>
          </div>
          <div className="rounded-xl bg-slate-50/80 p-3.5 dark:bg-slate-950/60">
            <p className="text-xs text-slate-500 dark:text-slate-400">Favorites Liked</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
              {favoriteTrackIds.length}
            </p>
          </div>
          <div className="rounded-xl bg-slate-50/80 p-3.5 dark:bg-slate-950/60">
            <p className="text-xs text-slate-500 dark:text-slate-400">Library Duplicates</p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-50">
              {duplicateRemoveIds.length}
            </p>
          </div>
        </div>

        {/* Top Artists & Top Songs Columns */}
        <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Top Artists */}
          <div className="border-t border-slate-200/80 pt-4 lg:border-t-0 lg:pt-0 dark:border-slate-800/80">
            <h2 className="flex items-center gap-1.5 font-display text-sm font-bold text-slate-900 dark:text-slate-50">
              <Sparkles className="h-4 w-4 neon-text" />
              <span>Top Artists</span>
            </h2>
            {topArtists.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Stream any tracks to build your Top Artists chart.
              </p>
            ) : (
              <div className="mt-3 flex flex-col gap-3">
                {topArtists.map((item, idx) => (
                  <div key={item.artist}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
                        {idx + 1}. {item.artist}
                      </span>
                      <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                        {formatListeningDuration(item.sec)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div
                        className="neon-bg h-full w-full origin-left rounded-full will-change-transform transition-transform duration-300"
                        style={{ transform: `scaleX(${Math.max(0.06, item.pct / 100)})` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Top Songs */}
          <div className="border-t border-slate-200/80 pt-4 lg:border-t-0 lg:border-l lg:pl-5 lg:pt-0 dark:border-slate-800/80">
            <h2 className="flex items-center gap-1.5 font-display text-sm font-bold text-slate-900 dark:text-slate-50">
              <Activity className="h-4 w-4 neon-text" />
              <span>Top Songs</span>
            </h2>
            {topSongs.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Play counts appear here automatically as you listen.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {topSongs.map((item, idx) => (
                  <button
                    key={item.trackId}
                    type="button"
                    onClick={() => onPlayTrack(item.track, topSongs.map((s) => s.track))}
                    className="flex min-h-[46px] w-full items-center justify-between gap-2 py-2 text-left hover:opacity-85"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="w-5 shrink-0 font-mono text-xs text-slate-400">
                        {idx + 1}
                      </span>
                      <img
                        src={item.track.artworkUrl || '/pwa-192x192.png'}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-9 w-9 shrink-0 rounded-lg object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {item.track.title}
                        </p>
                        <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {item.track.artist}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono text-xs font-semibold neon-text tabular-nums shrink-0">
                      {item.plays} {item.plays === 1 ? 'play' : 'plays'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Recently Played History & Duplicate Finder */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Recently Played History */}
        <section className="hull-panel rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 pb-3.5 dark:border-slate-800/80">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-slate-900 dark:text-slate-50">
              <History className="h-5 w-5 neon-text" />
              <span>Recently Played</span>
            </h2>
            {history.length > 0 && (
              <button
                type="button"
                onClick={onClearHistory}
                className="min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-600 hover:text-rose-500 dark:border-slate-700 dark:text-slate-300"
              >
                Clear History
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              No playback history yet. Start listening to log your sessions here.
            </p>
          ) : (
            <div className="skytunes-scroll mt-3 max-h-96 divide-y divide-slate-200/70 overflow-y-auto dark:divide-slate-800/70">
              {history.map((entry) => {
                const liveTrack = trackById.get(entry.trackId);
                return (
                  <div
                    key={entry.id}
                    className="skytunes-fast-row flex items-center justify-between gap-3 py-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <img
                        src={entry.artworkUrl || '/pwa-192x192.png'}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-10 w-10 shrink-0 rounded-lg object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {entry.title}
                        </p>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                          {entry.artist} · {new Date(entry.playedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    </div>
                    {liveTrack && (
                      <button
                        type="button"
                        onClick={() => onPlayTrack(liveTrack, tracks)}
                        aria-label={`Replay ${entry.title}`}
                        className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <Play className="h-4 w-4 fill-current" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Duplicate Finder */}
        <section className="hull-panel rounded-2xl p-5" id="duplicate-finder-section">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3.5 dark:border-slate-800/80">
            <div>
              <h2 className="flex items-center gap-2 font-display text-lg font-bold text-slate-900 dark:text-slate-50">
                <CopyCheck className="h-5 w-5 neon-text" />
                <span>Duplicate Finder</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {duplicateGroups.length === 0
                  ? 'Library is clean — no duplicate songs detected.'
                  : `${duplicateGroups.length} duplicate song group(s) found`}
                {' · On-Device music and Cloud Storage music are kept strictly separate.'}
              </p>
            </div>
            {duplicateRemoveIds.length > 0 && (
              <button
                type="button"
                onClick={handleRemoveAllDuplicates}
                className="neon-bg flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove {duplicateRemoveIds.length} Duplicates</span>
              </button>
            )}
          </div>

          {cleanupNotice && (
            <p className="mt-3 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-800 dark:text-cyan-200">
              {cleanupNotice}
            </p>
          )}

          {duplicateGroups.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <Clock className="h-7 w-7 text-slate-400" />
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Every track across your mounted folders has a unique title/artist signature within its storage scope.
              </p>
            </div>
          ) : (
            <div className="mt-3 max-h-96 space-y-3 overflow-y-auto">
              {duplicateGroups.map((group) => (
                <div
                  key={group.key}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                      {group.label} · {group.tracks.length} copies
                    </p>
                    <span className="font-mono text-[10px] font-semibold text-cyan-600 dark:text-cyan-400 shrink-0">
                      {group.storageBucket === 'device' ? 'On-Device Folder' : 'Cloud Storage'}
                    </span>
                  </div>
                  <div className="mt-2 divide-y divide-slate-200/70 dark:divide-slate-800/70">
                    {group.tracks.map((copy, copyIdx) => (
                      <div
                        key={copy.id}
                        className="flex items-center justify-between gap-2 py-1.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <span className="truncate text-slate-700 dark:text-slate-300">
                            {copy.folderName} · {copy.fileName}
                          </span>
                          {copyIdx === 0 && (
                            <span className="ml-2 font-mono text-[10px] neon-text">Primary</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveTrackIds([copy.id])}
                          aria-label={`Remove duplicate ${copy.fileName}`}
                          className="flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-slate-500 hover:text-rose-500 dark:text-slate-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export const ActivityView = memo(ActivityViewComponent);

