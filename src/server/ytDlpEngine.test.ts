import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { DEFAULT_SETTINGS } from '../utils/audioMath';
import {
  YTDLP_AUTO_UPDATE_INTERVAL_MS,
  ensureYtDlpInitialized,
  getYtDlpSnapshotFast,
  humanizeYtDlpError,
  resetYtDlpRuntimeStateForTests,
  shouldRunYtDlpAutoUpdate,
  verifyPlayableAudioFileOnDisk,
} from './ytDlpEngine';

const execFileAsync = promisify(execFile);

test('yt-dlp engine remains strictly lazy until ensureYtDlpInitialized() is called', async () => {
  const prevDir = process.env.SKYTUNES_DATA_DIR;
  const tmpDataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'skytunes-ytdlp-test-'));
  process.env.SKYTUNES_DATA_DIR = tmpDataDir;
  resetYtDlpRuntimeStateForTests();

  try {
    const before = getYtDlpSnapshotFast();
    assert.equal(before.initialized, false, 'Must not initialize before first Convert open');
    assert.equal(before.initializing, false);
    assert.match(before.version, /^\d{4}\.\d{2}\.\d{2}/);

    const ok = await ensureYtDlpInitialized();
    assert.equal(ok, true, 'Lazy initialization should succeed from bundled yt-dlp');

    const after = getYtDlpSnapshotFast();
    assert.equal(after.initialized, true);
    assert.match(after.version, /^\d{4}\.\d{2}\.\d{2}/);
    assert.ok(after.initDurationMs > 0);
  } finally {
    resetYtDlpRuntimeStateForTests();
    if (prevDir === undefined) {
      delete process.env.SKYTUNES_DATA_DIR;
    } else {
      process.env.SKYTUNES_DATA_DIR = prevDir;
    }
    await fsp.rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('shouldRunYtDlpAutoUpdate enforces 24-hour throttle interval', () => {
  const now = 1_800_000_000_000;
  assert.equal(shouldRunYtDlpAutoUpdate(0, now), true);
  assert.equal(shouldRunYtDlpAutoUpdate(Number.NaN, now), true);
  assert.equal(shouldRunYtDlpAutoUpdate(now - 60_000, now), false);
  assert.equal(shouldRunYtDlpAutoUpdate(now - (YTDLP_AUTO_UPDATE_INTERVAL_MS - 1_000), now), false);
  assert.equal(shouldRunYtDlpAutoUpdate(now - YTDLP_AUTO_UPDATE_INTERVAL_MS, now), true);
  assert.equal(shouldRunYtDlpAutoUpdate(now - YTDLP_AUTO_UPDATE_INTERVAL_MS - 5_000, now), true);
});

test('humanizeYtDlpError converts raw stderr into clear plain-English errors', () => {
  assert.match(
    humanizeYtDlpError('ERROR: [youtube] abc123: Private video. Sign in if you have been granted access'),
    /private/i
  );
  assert.match(
    humanizeYtDlpError('ERROR: [youtube] xyz999: Video unavailable'),
    /unavailable/i
  );
  assert.match(
    humanizeYtDlpError('ERROR: Sign in to confirm you’re not a bot.'),
    /sign-in verification/i
  );
  assert.match(
    humanizeYtDlpError('ERROR: Sign in to confirm your age. This video may be inappropriate'),
    /age-restricted/i
  );
  assert.match(
    humanizeYtDlpError('ERROR: This video contains content from SME, who has blocked it on copyright grounds.'),
    /copyright/i
  );
  assert.match(
    humanizeYtDlpError("ERROR: 'not-a-url' is not a valid URL."),
    /not a valid/i
  );
  assert.match(
    humanizeYtDlpError('ERROR: Unable to download webpage: <urlopen error timed out>'),
    /Network error/i
  );
  assert.equal(
    humanizeYtDlpError('WARNING: something\nERROR: Custom extractor message'),
    'Custom extractor message'
  );
});

test('verifyPlayableAudioFileOnDisk rejects empty, HTML, and corrupt files, and accepts valid playable audio', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'skytunes-verify-audio-'));
  try {
    // 1. Empty file
    const emptyFile = path.join(tmpDir, 'empty.mp3');
    await fsp.writeFile(emptyFile, Buffer.alloc(0));
    const emptyRes = await verifyPlayableAudioFileOnDisk(emptyFile, 'mp3');
    assert.equal(emptyRes.ok, false);

    // 2. HTML disguised as MP3
    const htmlFile = path.join(tmpDir, 'fake.mp3');
    await fsp.writeFile(htmlFile, '<!DOCTYPE html><html><body>Error 403</body></html>'.repeat(100));
    const htmlRes = await verifyPlayableAudioFileOnDisk(htmlFile, 'mp3');
    assert.equal(htmlRes.ok, false);

    // 3. Corrupt zero-filled MP3 header
    const corruptFile = path.join(tmpDir, 'corrupt.mp3');
    const corruptBuf = Buffer.alloc(16 * 1024, 0);
    corruptBuf.write('ID3', 0, 'ascii');
    await fsp.writeFile(corruptFile, corruptBuf);
    const corruptRes = await verifyPlayableAudioFileOnDisk(corruptFile, 'mp3');
    assert.equal(corruptRes.ok, false);

    // 4. Real playable 2-second MP3 generated via FFmpeg
    const validMp3 = path.join(tmpDir, 'valid.mp3');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      validMp3,
    ]);
    const validRes = await verifyPlayableAudioFileOnDisk(validMp3, 'mp3');
    assert.equal(validRes.ok, true, `Expected valid MP3 to pass, got: ${validRes.reason}`);
    assert.ok(validRes.durationSec >= 1.5 && validRes.durationSec <= 2.5);
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Volume normalization remains OFF by default (owner requirement)', () => {
  assert.equal(DEFAULT_SETTINGS.volumeNormalization, false);
});
