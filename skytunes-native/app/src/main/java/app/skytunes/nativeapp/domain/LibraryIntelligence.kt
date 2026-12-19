package app.skytunes.nativeapp.domain

import app.skytunes.nativeapp.data.db.PlayHistoryEntity
import app.skytunes.nativeapp.data.db.PlaylistEntity
import app.skytunes.nativeapp.data.db.PlaylistTrackCrossRef
import app.skytunes.nativeapp.data.db.SmartPlaylistEntity
import app.skytunes.nativeapp.data.db.TrackBookmarkEntity
import app.skytunes.nativeapp.data.db.TrackEntity
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar

data class SmartRule(
    val field: String, // "artist" | "genre" | "year" | "playCount" | "rating" | "durationSec" | "sourceType" | "favorite"
    val op: String,    // "contains" | "equals" | "gte" | "lte"
    val value: String
)

data class DuplicateGroup(
    val key: String,
    val label: String,
    val tracks: List<TrackEntity>
)

data class ListeningStatsSummary(
    val totalPlays: Int,
    val totalMinutes: Long,
    val uniqueTracksPlayed: Int,
    val currentDayStreak: Int,
    val topTracks: List<TrackEntity>,
    val topArtists: List<Pair<String, Int>>
)

/**
 * Pure Kotlin domain engines for:
 * - Fuzzy search across title/artist/album/lyrics
 * - Smart Playlist rule evaluation
 * - Duplicate track detection (same normalized title+artist+duration or contentHash)
 * - Listening statistics & day streak calculation
 * - M3U playlist import/export & full JSON backup/restore
 */
object LibraryIntelligence {

    fun fuzzySearchTracks(tracks: List<TrackEntity>, query: String): List<TrackEntity> {
        val tokens = query.trim().lowercase().split(Regex("\\s+")).filter { it.isNotBlank() }
        if (tokens.isEmpty()) return tracks
        return tracks.mapNotNull { track ->
            val haystack = "${track.title} ${track.artist} ${track.album} ${track.genre} ${track.lyricsText}".lowercase()
            var score = 0
            for (tok in tokens) {
                when {
                    track.title.lowercase().startsWith(tok) -> score += 10
                    track.title.lowercase().contains(tok) -> score += 7
                    track.artist.lowercase().contains(tok) -> score += 6
                    track.album.lowercase().contains(tok) -> score += 4
                    track.lyricsText.lowercase().contains(tok) -> score += 2
                    isSubsequence(tok, haystack) -> score += 1
                    else -> return@mapNotNull null
                }
            }
            track to score
        }.sortedByDescending { it.second }.map { it.first }
    }

    private fun isSubsequence(needle: String, haystack: String): Boolean {
        if (needle.length < 3) return false
        var ni = 0
        for (ch in haystack) {
            if (ch == needle[ni]) {
                ni++
                if (ni == needle.length) return true
            }
        }
        return false
    }

    fun evaluateSmartPlaylist(smart: SmartPlaylistEntity, allTracks: List<TrackEntity>): List<TrackEntity> {
        val rules = parseSmartRules(smart.rulesJson)
        if (rules.isEmpty()) return allTracks.take(smart.maxTracks)
        return allTracks.filter { track ->
            if (smart.matchAll) rules.all { matchesRule(track, it) }
            else rules.any { matchesRule(track, it) }
        }.take(smart.maxTracks.coerceAtLeast(1))
    }

    fun parseSmartRules(json: String): List<SmartRule> {
        return try {
            val arr = JSONArray(json)
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                SmartRule(
                    field = o.optString("field", ""),
                    op = o.optString("op", "contains"),
                    value = o.optString("value", "")
                )
            }
        } catch (_: Throwable) {
            emptyList()
        }
    }

    fun serializeSmartRules(rules: List<SmartRule>): String {
        val arr = JSONArray()
        for (r in rules) {
            arr.put(JSONObject().put("field", r.field).put("op", r.op).put("value", r.value))
        }
        return arr.toString()
    }

    private fun matchesRule(track: TrackEntity, rule: SmartRule): Boolean {
        val v = rule.value.trim()
        return when (rule.field) {
            "artist" -> matchString(track.artist, rule.op, v)
            "genre" -> matchString(track.genre, rule.op, v)
            "sourceType" -> matchString(track.sourceType, rule.op, v)
            "year" -> matchInt(track.year, rule.op, v.toIntOrNull() ?: 0)
            "playCount" -> matchInt(track.playCount, rule.op, v.toIntOrNull() ?: 0)
            "rating" -> matchInt(track.rating, rule.op, v.toIntOrNull() ?: 0)
            "durationSec" -> matchInt((track.durationMs / 1000L).toInt(), rule.op, v.toIntOrNull() ?: 0)
            "favorite" -> track.isFavorite == (v.equals("true", true) || v == "1")
            else -> true
        }
    }

    private fun matchString(actual: String, op: String, target: String): Boolean {
        return when (op) {
            "equals" -> actual.equals(target, ignoreCase = true)
            else -> actual.contains(target, ignoreCase = true)
        }
    }

    private fun matchInt(actual: Int, op: String, target: Int): Boolean {
        return when (op) {
            "equals" -> actual == target
            "lte" -> actual <= target
            else -> actual >= target
        }
    }

    fun findDuplicateGroups(tracks: List<TrackEntity>): List<DuplicateGroup> {
        val grouped = tracks.groupBy { t ->
            if (t.contentHash.isNotBlank()) t.contentHash
            else "${t.title.trim().lowercase()}|${t.artist.trim().lowercase()}|${t.durationMs / 3000L}"
        }
        return grouped.entries
            .filter { it.value.size > 1 }
            .map { (k, list) ->
                val first = list.first()
                DuplicateGroup(
                    key = k,
                    label = "${first.title} — ${first.artist} (${list.size} copies)",
                    tracks = list
                )
            }
            .sortedByDescending { it.tracks.size }
    }

    fun computeListeningStats(
        tracks: List<TrackEntity>,
        history: List<PlayHistoryEntity>
    ): ListeningStatsSummary {
        val totalPlays = tracks.sumOf { it.playCount }
        val totalMinutes = tracks.sumOf { it.totalListenMs } / 60_000L
        val uniquePlayed = tracks.count { it.playCount > 0 }
        val topTracks = tracks.filter { it.playCount > 0 }
            .sortedByDescending { it.playCount }
            .take(10)
        val topArtists = tracks.filter { it.playCount > 0 }
            .groupBy { it.artist.ifBlank { "Unknown Artist" } }
            .mapValues { (_, list) -> list.sumOf { it.playCount } }
            .entries.sortedByDescending { it.value }
            .take(10)
            .map { it.key to it.value }

        val days = history.map { dayStamp(it.playedAtMs) }.toSortedSet(compareByDescending { it })
        var streak = 0
        if (days.isNotEmpty()) {
            val cal = Calendar.getInstance()
            var expected = dayStamp(cal.timeInMillis)
            if (expected !in days) {
                cal.add(Calendar.DAY_OF_YEAR, -1)
                expected = dayStamp(cal.timeInMillis)
            }
            while (expected in days) {
                streak++
                cal.add(Calendar.DAY_OF_YEAR, -1)
                expected = dayStamp(cal.timeInMillis)
            }
        }

        return ListeningStatsSummary(
            totalPlays = totalPlays,
            totalMinutes = totalMinutes,
            uniqueTracksPlayed = uniquePlayed,
            currentDayStreak = streak,
            topTracks = topTracks,
            topArtists = topArtists
        )
    }

    private fun dayStamp(ms: Long): Int {
        val cal = Calendar.getInstance().apply { timeInMillis = ms }
        return cal.get(Calendar.YEAR) * 1000 + cal.get(Calendar.DAY_OF_YEAR)
    }

    fun exportM3u(playlistName: String, tracks: List<TrackEntity>): String = buildString {
        appendLine("#EXTM3U")
        appendLine("#PLAYLIST:$playlistName")
        for (t in tracks) {
            appendLine("#EXTINF:${(t.durationMs / 1000L).coerceAtLeast(0L)},${t.artist} - ${t.title}")
            appendLine(t.offlinePath?.takeIf { it.isNotBlank() } ?: t.localUri.ifBlank { t.streamUrl })
        }
    }

    fun importM3uLines(content: String, allTracks: List<TrackEntity>): List<TrackEntity> {
        val lines = content.lines().map { it.trim() }.filter { it.isNotBlank() && !it.startsWith("#") }
        val byPath = allTracks.associateBy { it.offlinePath ?: it.localUri.ifBlank { it.streamUrl } }
        val byFileName = allTracks.associateBy { it.fileName.lowercase() }
        return lines.mapNotNull { line ->
            byPath[line] ?: byFileName[line.substringAfterLast('/').lowercase()]
        }.distinctBy { it.id }
    }

    fun exportBackupJson(
        playlists: List<PlaylistEntity>,
        refs: List<PlaylistTrackCrossRef>,
        smartPlaylists: List<SmartPlaylistEntity>,
        bookmarks: List<TrackBookmarkEntity>,
        tracks: List<TrackEntity>
    ): String {
        val root = JSONObject()
        root.put("schema", "skytunes-native-backup-v1")
        root.put("exportedAtMs", System.currentTimeMillis())

        val plArr = JSONArray()
        val refsByPl = refs.groupBy { it.playlistId }
        for (pl in playlists) {
            val o = JSONObject()
            o.put("id", pl.id).put("name", pl.name).put("description", pl.description)
            val ids = JSONArray()
            refsByPl[pl.id].orEmpty().sortedBy { it.position }.forEach { ids.put(it.trackId) }
            o.put("trackIds", ids)
            plArr.put(o)
        }
        root.put("playlists", plArr)

        val spArr = JSONArray()
        for (sp in smartPlaylists) {
            spArr.put(
                JSONObject()
                    .put("id", sp.id)
                    .put("name", sp.name)
                    .put("rulesJson", sp.rulesJson)
                    .put("matchAll", sp.matchAll)
                    .put("maxTracks", sp.maxTracks)
            )
        }
        root.put("smartPlaylists", spArr)

        val favRatings = JSONArray()
        for (t in tracks.filter { it.isFavorite || it.rating > 0 || it.playCount > 0 }) {
            favRatings.put(
                JSONObject()
                    .put("trackId", t.id)
                    .put("isFavorite", t.isFavorite)
                    .put("rating", t.rating)
                    .put("playCount", t.playCount)
                    .put("totalListenMs", t.totalListenMs)
            )
        }
        root.put("trackStats", favRatings)

        val bmArr = JSONArray()
        for (b in bookmarks) {
            bmArr.put(JSONObject().put("trackId", b.trackId).put("positionMs", b.positionMs).put("label", b.label))
        }
        root.put("bookmarks", bmArr)
        return root.toString(2)
    }
}
