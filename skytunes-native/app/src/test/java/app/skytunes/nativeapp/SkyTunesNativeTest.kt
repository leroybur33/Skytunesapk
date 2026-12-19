package app.skytunes.nativeapp

import app.skytunes.nativeapp.data.crypto.SecureVault
import app.skytunes.nativeapp.data.db.PlayHistoryEntity
import app.skytunes.nativeapp.data.db.PlaylistEntity
import app.skytunes.nativeapp.data.db.PlaylistTrackCrossRef
import app.skytunes.nativeapp.data.db.SmartPlaylistEntity
import app.skytunes.nativeapp.data.db.TrackEntity
import app.skytunes.nativeapp.data.migration.LegacyStateParser
import app.skytunes.nativeapp.data.prefs.SkyTunesSettings
import app.skytunes.nativeapp.domain.DriveRepository
import app.skytunes.nativeapp.domain.LibraryIntelligence
import app.skytunes.nativeapp.domain.SmartRule
import app.skytunes.nativeapp.worker.ConversionWorker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Automated JVM unit tests verifying Checkpoints D, F, H, I & Security invariants.
 * Hardware-only checks (Galaxy A16 scroll FPS, Bluetooth buttons, lock screen, real Drive streaming)
 * remain explicitly marked NOT TESTED in our changelog until tested on physical hardware.
 */
class SkyTunesNativeTest {

    @Test
    fun checkpointD_defaultSettingsKeepNormalizationOffAndCache500Mb() {
        val defaults = SkyTunesSettings()
        assertFalse("Normalization MUST be OFF by default", defaults.normalizationEnabled)
        assertEquals("Crossfade MUST be 0 (gapless) by default", 0, defaults.crossfadeSeconds)
        assertEquals("SimpleCache default cap MUST be 500 MB", 500, defaults.streamCacheLimitMb)
        assertEquals("Playback speed default MUST be 1.0x", 1.0f, defaults.playbackRate, 0.001f)
    }

    @Test
    fun checkpointD_driveFolderIdAndFilenameParsing() {
        assertEquals(
            "1AbCdEfGhIjKlMnOpQrStUv",
            DriveRepository.extractDriveFolderId("https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUv?usp=sharing")
        )
        assertEquals(
            "1XyZ9876543210abcd",
            DriveRepository.extractDriveFolderId("https://drive.google.com/open?id=1XyZ9876543210abcd")
        )
        val (artist, title) = DriveRepository.parseArtistAndTitleFromFileName("Daft Punk - Instant Crush (Official Audio).mp3")
        assertEquals("Daft Punk", artist)
        assertEquals("Instant Crush", title)
    }

    @Test
    fun checkpointF_fuzzySearchAcross1200TracksIsFastAndAccurate() {
        val catalog = (1..1200).map { i ->
            TrackEntity(
                id = "trk_$i",
                title = if (i == 777) "Midnight City Synthwave" else "Track Number $i",
                artist = if (i == 777) "M83" else "Artist ${i % 45}",
                album = "Album ${i % 80}",
                genre = if (i % 3 == 0) "Electronic" else "Rock",
                durationMs = 210_000L,
                playCount = i % 12,
                rating = (i % 5) + 1,
                lyricsText = if (i == 999) "waiting in a car waiting for a ride in the dark" else ""
            )
        }

        val t0 = System.nanoTime()
        val titleHits = LibraryIntelligence.fuzzySearchTracks(catalog, "midnight m83")
        val lyricHits = LibraryIntelligence.fuzzySearchTracks(catalog, "waiting for a ride")
        val elapsedMs = (System.nanoTime() - t0) / 1_000_000L

        assertEquals(1, titleHits.size)
        assertEquals("trk_777", titleHits.first().id)
        assertEquals(1, lyricHits.size)
        assertEquals("trk_999", lyricHits.first().id)
        assertTrue("Fuzzy search across 1,200 tracks should run well under 250ms (was ${elapsedMs}ms)", elapsedMs < 250L)
    }

    @Test
    fun checkpointF_smartPlaylistsDuplicatesStatsM3uAndBackupJson() {
        val t1 = TrackEntity(id = "a", title = "Starlight", artist = "Muse", album = "BH&R", durationMs = 240_000L, playCount = 8, totalListenMs = 600_000L, isFavorite = true, rating = 5, fileName = "starlight.mp3", localUri = "file:///music/starlight.mp3")
        val t2 = TrackEntity(id = "b", title = "Starlight", artist = "Muse", album = "BH&R Copy", durationMs = 240_500L, playCount = 1, fileName = "starlight_dup.mp3")
        val t3 = TrackEntity(id = "c", title = "Time", artist = "Hans Zimmer", album = "Inception", durationMs = 275_000L, playCount = 4, totalListenMs = 300_000L, rating = 4)
        val all = listOf(t1, t2, t3)

        // Smart Playlist evaluation
        val rulesJson = LibraryIntelligence.serializeSmartRules(listOf(SmartRule("playCount", "gte", "4")))
        val sp = SmartPlaylistEntity(id = "sp1", name = "Heavy Rotation", rulesJson = rulesJson, matchAll = true, maxTracks = 50)
        val matched = LibraryIntelligence.evaluateSmartPlaylist(sp, all)
        assertEquals(listOf("a", "c"), matched.map { it.id })

        // Duplicate Finder
        val dups = LibraryIntelligence.findDuplicateGroups(all)
        assertEquals(1, dups.size)
        assertEquals(2, dups.first().tracks.size)

        // Listening Stats & Day Streak
        val now = System.currentTimeMillis()
        val hist = listOf(
            PlayHistoryEntity(trackId = "a", title = "Starlight", artist = "Muse", album = "BH&R", artworkUrl = "", durationListenedMs = 240_000L, playedAtMs = now),
            PlayHistoryEntity(trackId = "c", title = "Time", artist = "Hans Zimmer", album = "Inception", artworkUrl = "", durationListenedMs = 275_000L, playedAtMs = now - 86_400_000L)
        )
        val stats = LibraryIntelligence.computeListeningStats(all, hist)
        assertEquals(13, stats.totalPlays)
        assertEquals(15L, stats.totalMinutes)
        assertTrue(stats.currentDayStreak >= 2)

        // M3U round-trip
        val m3u = LibraryIntelligence.exportM3u("Favorites", listOf(t1))
        assertTrue(m3u.contains("#EXTM3U"))
        val imported = LibraryIntelligence.importM3uLines(m3u, all)
        assertEquals(listOf("a"), imported.map { it.id })

        // Backup JSON
        val backup = LibraryIntelligence.exportBackupJson(
            playlists = listOf(PlaylistEntity(id = "p1", name = "Roadtrip")),
            refs = listOf(PlaylistTrackCrossRef("p1", "a", 0)),
            smartPlaylists = listOf(sp),
            bookmarks = emptyList(),
            tracks = all
        )
        assertTrue(backup.contains("skytunes-native-backup-v1"))
        assertTrue(backup.contains("Roadtrip"))
    }

    @Test
    fun checkpointH_converterHumanizesErrorsHonestly() {
        val bot = ConversionWorker.humanizeConverterError("ERROR: Sign in to confirm you're not a bot", "Server HTTP 502")
        assertTrue(bot.contains("bot verification", ignoreCase = true))
        assertTrue(bot.contains("Server HTTP 502"))

        val priv = ConversionWorker.humanizeConverterError("ERROR: Private video. Sign in if you have been granted access.")
        assertTrue(priv.contains("private", ignoreCase = true))
    }

    @Test
    fun checkpointI_legacyV1611AudioStateMigrationPreservesQueueEqAndDriveTracks() {
        val legacyJson = """
            {
              "queue": [
                {
                  "id": "track-drive-1",
                  "title": "Blinding Lights",
                  "artist": "The Weeknd",
                  "album": "After Hours",
                  "fileId": "1DriveFileIdExample999",
                  "duration": 200,
                  "coverUrl": "https://example.com/art.jpg",
                  "sourceType": "drive"
                }
              ],
              "currentIndex": 0,
              "currentTime": 42.5,
              "shuffle": true,
              "repeatMode": "one",
              "crossfadeSeconds": 4,
              "eqGains": [5, 4, 2, 0, -1, 0, 1, 3, 4, 3]
            }
        """.trimIndent()

        val parsed = LegacyStateParser.parseAudioStateJson(legacyJson)
        assertNotNull(parsed)
        assertEquals(1, parsed!!.tracks.size)
        val trk = parsed.tracks.first()
        assertEquals("Blinding Lights", trk.title)
        assertEquals("1DriveFileIdExample999", trk.driveFileId)
        assertTrue(trk.streamUrl.contains("1DriveFileIdExample999"))
        assertEquals(42_500L, parsed.positionMs)
        assertTrue(parsed.shuffleEnabled)
        assertEquals("one", parsed.repeatMode)
        assertEquals(4, parsed.crossfadeSeconds)
        assertEquals(10, parsed.eqGains.size)
    }

    @Test
    fun security_vaultMaskTokenRedactsSecrets() {
        assertEquals("ya2••••••876", SecureVault.maskToken("ya29.a0ARrdaM999999999876"))
        assertEquals("••••••", SecureVault.maskToken("short"))
        val testKey = ByteArray(32) { (it + 7).toByte() }
        val secret = "ya29.real_oauth_access_token_sample"
        val enc = SecureVault.encrypt(secret, testKey)
        assertTrue(enc.isNotBlank() && !enc.contains(secret))
        assertEquals(secret, SecureVault.decrypt(enc, testKey))
    }
}
