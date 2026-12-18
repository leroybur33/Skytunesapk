import type { DriveFolderSource, Playlist, Track } from '../types/skytunes';
import { buildArtworkImageUrl } from '../utils/artworkEngine';

export const ARTWORK_ORBITER = '/src/assets/images/skytunes_orbiter_art_1795399162770.jpg';
export const ARTWORK_NEBULA = '/src/assets/images/skytunes_nebula_art_1795399163762.jpg';
export const ARTWORK_HYPERDRIVE = '/src/assets/images/skytunes_hyperdrive_art_1795399162872.jpg';

export function pickArtworkByIndex(index: number): string {
  const pool = [ARTWORK_ORBITER, ARTWORK_NEBULA, ARTWORK_HYPERDRIVE];
  return pool[Math.abs(index) % pool.length];
}

export const BUILTIN_FOLDER_SOURCE: DriveFolderSource = {
  id: 'orbital-relay-vault',
  name: 'Deep Space Relay (Open Broadcast)',
  url: 'https://drive.google.com/drive/folders/orbital-relay-vault',
  isBuiltin: true,
  addedAt: '2026-11-22T00:00:00.000Z',
  trackCount: 4,
  lastSyncedAt: '2026-11-22T00:00:00.000Z',
};

export const BUILTIN_TRACKS: Track[] = [
  {
    id: 'relay-orbiter-horizon',
    title: 'Orbiter Horizon',
    artist: 'Vega Propulsion',
    album: 'Deep Space Relay I',
    durationSec: 28,
    fileName: 'Vega Propulsion - Orbiter Horizon.mp3',
    sizeLabel: '672 KB · MP3',
    mimeType: 'audio/mpeg',
    folderId: 'orbital-relay-vault',
    folderName: 'Deep Space Relay (Open Broadcast)',
    streamUrl: '/api/demo-audio/orbiter-horizon',
    downloadUrl: '/api/demo-audio/orbiter-horizon?download=1',
    artworkUrl: buildArtworkImageUrl({
      trackId: 'relay-orbiter-horizon',
      title: 'Orbiter Horizon',
      artist: 'Vega Propulsion',
      album: 'Deep Space Relay I',
      fileName: 'Vega Propulsion - Orbiter Horizon.mp3',
      streamUrl: '/api/demo-audio/orbiter-horizon',
    }),
    sourceType: 'station-relay',
  },
  {
    id: 'relay-ion-drift',
    title: 'Ion Drift Telemetry',
    artist: 'Kepler Synth Core',
    album: 'Deep Space Relay I',
    durationSec: 26,
    fileName: 'Kepler Synth Core - Ion Drift Telemetry.mp3',
    sizeLabel: '624 KB · MP3',
    mimeType: 'audio/mpeg',
    folderId: 'orbital-relay-vault',
    folderName: 'Deep Space Relay (Open Broadcast)',
    streamUrl: '/api/demo-audio/ion-drift',
    downloadUrl: '/api/demo-audio/ion-drift?download=1',
    artworkUrl: buildArtworkImageUrl({
      trackId: 'relay-ion-drift',
      title: 'Ion Drift Telemetry',
      artist: 'Kepler Synth Core',
      album: 'Deep Space Relay I',
      fileName: 'Kepler Synth Core - Ion Drift Telemetry.mp3',
      streamUrl: '/api/demo-audio/ion-drift',
    }),
    sourceType: 'station-relay',
  },
  {
    id: 'relay-nebula-resonance',
    title: 'Nebula Resonance',
    artist: 'Aetheris Array',
    album: 'Orbital Chamber',
    durationSec: 30,
    fileName: 'Aetheris Array - Nebula Resonance.mp3',
    sizeLabel: '720 KB · MP3',
    mimeType: 'audio/mpeg',
    folderId: 'orbital-relay-vault',
    folderName: 'Deep Space Relay (Open Broadcast)',
    streamUrl: '/api/demo-audio/nebula-resonance',
    downloadUrl: '/api/demo-audio/nebula-resonance?download=1',
    artworkUrl: buildArtworkImageUrl({
      trackId: 'relay-nebula-resonance',
      title: 'Nebula Resonance',
      artist: 'Aetheris Array',
      album: 'Orbital Chamber',
      fileName: 'Aetheris Array - Nebula Resonance.mp3',
      streamUrl: '/api/demo-audio/nebula-resonance',
    }),
    sourceType: 'station-relay',
  },
  {
    id: 'relay-warp-harmonics',
    title: 'Warp Harmonics',
    artist: 'Solstice Hull',
    album: 'Hyperdrive Vault',
    durationSec: 24,
    fileName: 'Solstice Hull - Warp Harmonics.mp3',
    sizeLabel: '576 KB · MP3',
    mimeType: 'audio/mpeg',
    folderId: 'orbital-relay-vault',
    folderName: 'Deep Space Relay (Open Broadcast)',
    streamUrl: '/api/demo-audio/warp-harmonics',
    downloadUrl: '/api/demo-audio/warp-harmonics?download=1',
    artworkUrl: buildArtworkImageUrl({
      trackId: 'relay-warp-harmonics',
      title: 'Warp Harmonics',
      artist: 'Solstice Hull',
      album: 'Hyperdrive Vault',
      fileName: 'Solstice Hull - Warp Harmonics.mp3',
      streamUrl: '/api/demo-audio/warp-harmonics',
    }),
    sourceType: 'station-relay',
  },
];

export const BUILTIN_PLAYLISTS: Playlist[] = [
  {
    id: 'pl-bridge-rotation',
    name: 'Bridge Night Rotation',
    description: 'Continuous zero-cache orbital synth streams for long-haul flight decks.',
    trackIds: [
      'relay-orbiter-horizon',
      'relay-ion-drift',
      'relay-nebula-resonance',
      'relay-warp-harmonics',
    ],
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  },
  {
    id: 'pl-sublight-ambient',
    name: 'Sublight Chamber',
    description: 'Warm low-frequency resonances tuned for custom sub-bass EQ.',
    trackIds: ['relay-nebula-resonance', 'relay-orbiter-horizon'],
    createdAt: '2026-11-22T00:00:00.000Z',
    updatedAt: '2026-11-22T00:00:00.000Z',
  },
];
