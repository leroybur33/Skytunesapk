import type { RepeatMode, ShuffleMode, Track } from '../types/skytunes';

const GENERIC_ARTIST_KEYS = new Set([
  '',
  'unknown',
  'unknown artist',
  'skytunes',
  'various artists',
  'drive stream',
]);

export function cycleShuffleMode(current: ShuffleMode): ShuffleMode {
  if (current === 'off') return 'shuffle';
  if (current === 'shuffle') return 'smart';
  return 'off';
}

export function normalizeArtistKey(artist?: string | null): string {
  const cleaned = (artist || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || GENERIC_ARTIST_KEYS.has(cleaned)) return '';
  return cleaned;
}

export interface SmartNextParams {
  queue: Track[];
  currentIndex: number;
  shuffleMode: ShuffleMode;
  repeat: RepeatMode;
  fromManualNext: boolean;
  playedIds: Set<string>;
  recentIds: string[];
  allLibraryTracks?: Track[];
  playedSinceDiscovery?: number;
  rng?: () => number;
}

export interface SmartNextResult {
  nextIndex: number;
  resetCycle: boolean;
  injectedTrack?: Track;
}

function pickWeightedIndex(
  candidates: Array<{ index: number; weight: number }>,
  rng: () => number
): number {
  if (candidates.length === 0) return -1;
  let totalWeight = 0;
  for (const c of candidates) {
    totalWeight += Math.max(0.001, c.weight);
  }
  if (totalWeight <= 0) return candidates[0].index;

  const target = Math.max(0, Math.min(0.999999, rng())) * totalWeight;
  let cumulative = 0;
  for (const c of candidates) {
    cumulative += Math.max(0.001, c.weight);
    if (target <= cumulative) {
      return c.index;
    }
  }
  return candidates[candidates.length - 1].index;
}

function getRecentTrackContexts(
  queue: Track[],
  allLibraryTracks: Track[] | undefined,
  recentIds: string[],
  currentIndex: number
): {
  currentTrack: Track | null;
  recentArtists: string[];
  recentFolders: string[];
  recentTrackSet: Set<string>;
} {
  const byId = new Map<string, Track>();
  for (const t of queue) byId.set(t.id, t);
  if (allLibraryTracks) {
    for (const t of allLibraryTracks) {
      if (!byId.has(t.id)) byId.set(t.id, t);
    }
  }

  const currentTrack =
    currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null;

  const recentArtists: string[] = [];
  const recentFolders: string[] = [];
  const historyWindow = Math.max(2, Math.min(6, Math.floor(queue.length / 2)));
  const recentTrackSet = new Set<string>(recentIds.slice(0, historyWindow));
  if (currentTrack) {
    recentTrackSet.add(currentTrack.id);
    const curArtist = normalizeArtistKey(currentTrack.artist);
    if (curArtist) recentArtists.push(curArtist);
    if (currentTrack.folderId) recentFolders.push(currentTrack.folderId);
  }

  for (const id of recentIds) {
    const t = byId.get(id);
    if (!t) continue;
    const artist = normalizeArtistKey(t.artist);
    if (artist && !recentArtists.includes(artist) && recentArtists.length < 4) {
      recentArtists.push(artist);
    }
    if (t.folderId && !recentFolders.includes(t.folderId) && recentFolders.length < 3) {
      recentFolders.push(t.folderId);
    }
  }

  return { currentTrack, recentArtists, recentFolders, recentTrackSet };
}

function pickSmartDiscoveryTrack(
  queue: Track[],
  allLibraryTracks: Track[],
  recentIds: string[],
  currentTrack: Track | null,
  recentArtists: string[],
  recentFolders: string[],
  rng: () => number
): Track | undefined {
  const queuedIds = new Set(queue.map((t) => t.id));
  const recentSet = new Set(recentIds.slice(0, 12));
  const queueArtists = new Set(
    queue.map((t) => normalizeArtistKey(t.artist)).filter(Boolean)
  );
  const currentArtist = normalizeArtistKey(currentTrack?.artist);

  const candidates = allLibraryTracks.filter(
    (t) => !queuedIds.has(t.id) && !recentSet.has(t.id) && Boolean(t.streamUrl || t.driveFileId)
  );
  if (candidates.length === 0) return undefined;

  const scored = candidates.map((track, index) => {
    let weight = 100;
    const artist = normalizeArtistKey(track.artist);

    // Favor complementary taste: same artist pool as playlist, but avoid back-to-back identical artist
    if (artist && currentArtist && artist === currentArtist) {
      weight *= 0.08;
    } else if (artist && queueArtists.has(artist)) {
      weight *= 1.8;
    }

    if (artist && recentArtists.includes(artist)) {
      weight *= 0.35;
    }

    if (track.folderId && recentFolders.includes(track.folderId)) {
      weight *= 0.6;
    } else if (track.folderId) {
      weight *= 1.3;
    }

    return { index, weight };
  });

  const chosenIdx = pickWeightedIndex(scored, rng);
  return chosenIdx >= 0 ? candidates[chosenIdx] : undefined;
}

export function pickNextShuffledIndex({
  queue,
  currentIndex,
  shuffleMode,
  repeat,
  fromManualNext,
  playedIds,
  recentIds,
  allLibraryTracks,
  playedSinceDiscovery = 0,
  rng = Math.random,
}: SmartNextParams): SmartNextResult {
  if (queue.length === 0) {
    return { nextIndex: -1, resetCycle: false };
  }

  if (repeat === 'one' && !fromManualNext && currentIndex >= 0 && currentIndex < queue.length) {
    return { nextIndex: currentIndex, resetCycle: false };
  }

  if (shuffleMode === 'off') {
    const nextIdx = currentIndex + 1;
    if (nextIdx < queue.length) {
      return { nextIndex: nextIdx, resetCycle: false };
    }
    return { nextIndex: repeat === 'all' ? 0 : -1, resetCycle: false };
  }

  const { currentTrack, recentArtists, recentFolders, recentTrackSet } =
    getRecentTrackContexts(queue, allLibraryTracks, recentIds, currentIndex);

  // Smart Shuffle discovery: periodically weave in a complementary library track
  // when playing a playlist or filtered subset and extra library tracks exist.
  if (
    shuffleMode === 'smart' &&
    allLibraryTracks &&
    allLibraryTracks.length > queue.length &&
    playedSinceDiscovery >= 3
  ) {
    const discoveryTrack = pickSmartDiscoveryTrack(
      queue,
      allLibraryTracks,
      recentIds,
      currentTrack,
      recentArtists,
      recentFolders,
      rng
    );
    if (discoveryTrack) {
      return {
        nextIndex: queue.length,
        resetCycle: false,
        injectedTrack: discoveryTrack,
      };
    }
  }

  // Non-repeating shuffle bag over queue tracks
  let unplayedIndices: number[] = [];
  for (let i = 0; i < queue.length; i++) {
    if (i === currentIndex) continue;
    if (!playedIds.has(queue[i].id)) {
      unplayedIndices.push(i);
    }
  }

  let resetCycle = false;
  if (unplayedIndices.length === 0) {
    if (repeat === 'off' && !fromManualNext) {
      return { nextIndex: -1, resetCycle: false };
    }
    resetCycle = true;
    for (let i = 0; i < queue.length; i++) {
      if (queue.length === 1 || i !== currentIndex) {
        unplayedIndices.push(i);
      }
    }
    if (unplayedIndices.length === 0) {
      return { nextIndex: 0, resetCycle: true };
    }
  }

  if (shuffleMode === 'shuffle') {
    const picked = Math.min(
      unplayedIndices.length - 1,
      Math.max(0, Math.floor(rng() * unplayedIndices.length))
    );
    return { nextIndex: unplayedIndices[picked], resetCycle };
  }

  // Smart Shuffle weighted scoring: anti-clumping + recency separation + pacing
  const distinctFolders = new Set(queue.map((t) => t.folderId).filter(Boolean)).size;
  const distinctArtists = new Set(
    queue.map((t) => normalizeArtistKey(t.artist)).filter(Boolean)
  ).size;
  const curArtist = normalizeArtistKey(currentTrack?.artist);
  const curFolder = currentTrack?.folderId || '';

  const scored = unplayedIndices.map((idx) => {
    const candidate = queue[idx];
    let weight = 100;

    if (recentTrackSet.has(candidate.id)) {
      weight *= 0.08;
    }

    const candArtist = normalizeArtistKey(candidate.artist);
    if (distinctArtists > 1 && candArtist) {
      if (curArtist && candArtist === curArtist) {
        weight *= 0.02;
      } else if (recentArtists.includes(candArtist)) {
        weight *= 0.25;
      } else {
        weight *= 1.3;
      }
    }

    if (distinctFolders > 1 && candidate.folderId) {
      if (curFolder && candidate.folderId === curFolder) {
        weight *= 0.15;
      } else if (recentFolders.includes(candidate.folderId)) {
        weight *= 0.45;
      } else {
        weight *= 1.25;
      }
    }

    return { index: idx, weight };
  });

  return {
    nextIndex: pickWeightedIndex(scored, rng),
    resetCycle,
  };
}

export function pickInitialSmartIndex(
  queue: Track[],
  recentIds: string[] = [],
  rng: () => number = Math.random
): number {
  if (queue.length <= 1) return queue.length === 1 ? 0 : -1;
  const recentSet = new Set(recentIds.slice(0, 6));
  const scored = queue.map((t, index) => ({
    index,
    weight: recentSet.has(t.id) ? 10 : 100,
  }));
  return pickWeightedIndex(scored, rng);
}

export function stripSmartDiscoveryTracks(
  queue: Track[],
  smartPickIds: Set<string>,
  currentTrackId: string | null
): { queue: Track[]; queueIndex: number } {
  if (smartPickIds.size === 0) {
    const idx = currentTrackId ? queue.findIndex((t) => t.id === currentTrackId) : -1;
    return { queue, queueIndex: idx };
  }

  const nextQueue = queue.filter((t) => !smartPickIds.has(t.id) || t.id === currentTrackId);
  const idx = currentTrackId ? nextQueue.findIndex((t) => t.id === currentTrackId) : -1;
  return { queue: nextQueue, queueIndex: idx };
}
