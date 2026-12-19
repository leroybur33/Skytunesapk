package app.skytunes.nativeapp.ui.components

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

/**
 * Lightweight 24x24 Material vector icons for SkyTunes Native.
 * Replaces the 42 MB material-icons-extended jar (3,500+ unused icon classes),
 * keeping DEX memory, cold-start classloading, and APK size lean.
 */
object SkyIcons {
    private fun vec(name: String, block: ImageVector.Builder.() -> Unit): ImageVector =
        ImageVector.Builder(
            name = name,
            defaultWidth = 24.dp,
            defaultHeight = 24.dp,
            viewportWidth = 24f,
            viewportHeight = 24f
        ).apply(block).build()

    val Pause: ImageVector by lazy {
        vec("Pause") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(6f, 19f); horizontalLineTo(10f); verticalLineTo(5f); horizontalLineTo(6f); close()
                moveTo(14f, 5f); verticalLineTo(19f); horizontalLineTo(18f); verticalLineTo(5f); close()
            }
        }
    }

    val SkipNext: ImageVector by lazy {
        vec("SkipNext") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(6f, 18f); lineTo(14.5f, 12f); lineTo(6f, 6f); close()
                moveTo(16f, 6f); horizontalLineTo(18f); verticalLineTo(18f); horizontalLineTo(16f); close()
            }
        }
    }

    val SkipPrevious: ImageVector by lazy {
        vec("SkipPrevious") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(6f, 6f); horizontalLineTo(8f); verticalLineTo(18f); horizontalLineTo(6f); close()
                moveTo(9.5f, 12f); lineTo(18f, 18f); verticalLineTo(6f); close()
            }
        }
    }

    val Shuffle: ImageVector by lazy {
        vec("Shuffle") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(10.59f, 9.17f); lineTo(5.41f, 4f); lineTo(4f, 5.41f); lineTo(9.17f, 10.58f); close()
                moveTo(14.5f, 4f); lineTo(16.54f, 6.04f); lineTo(4f, 18.59f); lineTo(5.41f, 20f); lineTo(17.96f, 7.46f); lineTo(20f, 9.5f); verticalLineTo(4f); close()
                moveTo(14.83f, 13.41f); lineTo(13.42f, 14.82f); lineTo(16.55f, 17.95f); lineTo(14.5f, 20f); horizontalLineTo(20f); verticalLineTo(14.5f); lineTo(17.96f, 16.54f); close()
            }
        }
    }

    val Repeat: ImageVector by lazy {
        vec("Repeat") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(7f, 7f); horizontalLineTo(17f); verticalLineTo(10f); lineTo(21f, 6f); lineTo(17f, 2f); verticalLineTo(5f); horizontalLineTo(5f); verticalLineTo(11f); horizontalLineTo(7f); close()
                moveTo(17f, 17f); horizontalLineTo(7f); verticalLineTo(14f); lineTo(3f, 18f); lineTo(7f, 22f); verticalLineTo(19f); horizontalLineTo(19f); verticalLineTo(13f); horizontalLineTo(17f); close()
            }
        }
    }

    val RepeatOne: ImageVector by lazy {
        vec("RepeatOne") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(7f, 7f); horizontalLineTo(17f); verticalLineTo(10f); lineTo(21f, 6f); lineTo(17f, 2f); verticalLineTo(5f); horizontalLineTo(5f); verticalLineTo(11f); horizontalLineTo(7f); close()
                moveTo(17f, 17f); horizontalLineTo(7f); verticalLineTo(14f); lineTo(3f, 18f); lineTo(7f, 22f); verticalLineTo(19f); horizontalLineTo(19f); verticalLineTo(13f); horizontalLineTo(17f); close()
                moveTo(13f, 15f); verticalLineTo(9f); horizontalLineTo(12f); lineTo(10f, 10f); verticalLineTo(11.5f); horizontalLineTo(11.5f); verticalLineTo(15f); close()
            }
        }
    }

    val LibraryMusic: ImageVector by lazy {
        vec("LibraryMusic") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(20f, 2f); horizontalLineTo(8f); verticalLineTo(18f); horizontalLineTo(20f); close()
                moveTo(4f, 6f); horizontalLineTo(2f); verticalLineTo(22f); horizontalLineTo(18f); verticalLineTo(20f); horizontalLineTo(4f); close()
            }
        }
    }

    val SwapHoriz: ImageVector by lazy {
        vec("SwapHoriz") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(6.99f, 11f); lineTo(3f, 15f); lineTo(6.99f, 19f); verticalLineTo(16f); horizontalLineTo(14f); verticalLineTo(14f); horizontalLineTo(6.99f); close()
                moveTo(21f, 9f); lineTo(17.01f, 5f); verticalLineTo(8f); horizontalLineTo(10f); verticalLineTo(10f); horizontalLineTo(17.01f); verticalLineTo(13f); close()
            }
        }
    }

    val FolderOpen: ImageVector by lazy {
        vec("FolderOpen") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(20f, 6f); horizontalLineTo(12f); lineTo(10f, 4f); horizontalLineTo(4f); verticalLineTo(20f); horizontalLineTo(20f); close()
            }
        }
    }

    val CloudQueue: ImageVector by lazy {
        vec("CloudQueue") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(19.35f, 10.04f); curveTo(18.67f, 6.59f, 15.64f, 4f, 12f, 4f)
                curveTo(9.11f, 4f, 6.6f, 5.64f, 5.35f, 8.04f)
                curveTo(2.34f, 8.36f, 0f, 10.91f, 0f, 14f)
                curveTo(0f, 17.31f, 2.69f, 20f, 6f, 20f)
                horizontalLineTo(19f)
                curveTo(21.76f, 20f, 24f, 17.76f, 24f, 15f)
                curveTo(24f, 12.36f, 21.95f, 10.22f, 19.35f, 10.04f); close()
            }
        }
    }

    val Download: ImageVector by lazy {
        vec("Download") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(5f, 20f); horizontalLineTo(19f); verticalLineTo(18f); horizontalLineTo(5f); close()
                moveTo(19f, 9f); horizontalLineTo(15f); verticalLineTo(3f); horizontalLineTo(9f); verticalLineTo(9f); horizontalLineTo(5f); lineTo(12f, 16f); close()
            }
        }
    }

    val DownloadDone: ImageVector by lazy {
        vec("DownloadDone") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(5f, 18f); horizontalLineTo(19f); verticalLineTo(20f); horizontalLineTo(5f); close()
                moveTo(9.6f, 15.3f); lineTo(5f, 10.7f); lineTo(7f, 8.8f); lineTo(9.6f, 11.4f); lineTo(17f, 4f); lineTo(19f, 6f); close()
            }
        }
    }

    val QueueMusic: ImageVector by lazy {
        vec("QueueMusic") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(3f, 6f); horizontalLineTo(15f); verticalLineTo(8f); horizontalLineTo(3f); close()
                moveTo(3f, 10f); horizontalLineTo(15f); verticalLineTo(12f); horizontalLineTo(3f); close()
                moveTo(3f, 14f); horizontalLineTo(11f); verticalLineTo(16f); horizontalLineTo(3f); close()
                moveTo(17f, 6f); horizontalLineTo(21f); verticalLineTo(8f); horizontalLineTo(19f); verticalLineTo(17f); horizontalLineTo(17f); close()
            }
        }
    }

    val Equalizer: ImageVector by lazy {
        vec("Equalizer") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(10f, 20f); horizontalLineTo(14f); verticalLineTo(4f); horizontalLineTo(10f); close()
                moveTo(4f, 20f); horizontalLineTo(8f); verticalLineTo(12f); horizontalLineTo(4f); close()
                moveTo(16f, 9f); verticalLineTo(20f); horizontalLineTo(20f); verticalLineTo(9f); close()
            }
        }
    }

    val GraphicEq: ImageVector by lazy {
        vec("GraphicEq") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(7f, 18f); horizontalLineTo(9f); verticalLineTo(6f); horizontalLineTo(7f); close()
                moveTo(11f, 22f); horizontalLineTo(13f); verticalLineTo(2f); horizontalLineTo(11f); close()
                moveTo(3f, 14f); horizontalLineTo(5f); verticalLineTo(10f); horizontalLineTo(3f); close()
                moveTo(15f, 18f); horizontalLineTo(17f); verticalLineTo(6f); horizontalLineTo(15f); close()
                moveTo(19f, 14f); horizontalLineTo(21f); verticalLineTo(10f); horizontalLineTo(19f); close()
            }
        }
    }

    val Lyrics: ImageVector by lazy {
        vec("Lyrics") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(4f, 4f); horizontalLineTo(20f); verticalLineTo(16f); horizontalLineTo(6f); lineTo(4f, 18f); close()
            }
        }
    }

    val Timer: ImageVector by lazy {
        vec("Timer") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(9f, 1f); horizontalLineTo(15f); verticalLineTo(3f); horizontalLineTo(9f); close()
                moveTo(11f, 8f); horizontalLineTo(13f); verticalLineTo(14f); horizontalLineTo(11f); close()
                moveTo(12f, 4f); curveTo(7.03f, 4f, 3f, 8.03f, 3f, 13f)
                curveTo(3f, 17.97f, 7.03f, 22f, 12f, 22f)
                curveTo(16.97f, 22f, 21f, 17.97f, 21f, 13f)
                curveTo(21f, 8.03f, 16.97f, 4f, 12f, 4f); close()
            }
        }
    }

    val MonitorHeart: ImageVector by lazy {
        vec("MonitorHeart") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(2f, 12f); horizontalLineTo(6f); lineTo(9f, 5f); lineTo(14f, 19f); lineTo(17f, 12f); horizontalLineTo(22f)
                verticalLineTo(14f); horizontalLineTo(18.4f); lineTo(14f, 23f); lineTo(9f, 9f); lineTo(7.4f, 14f); horizontalLineTo(2f); close()
            }
        }
    }

    val ImageSearch: ImageVector by lazy {
        vec("ImageSearch") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(3f, 5f); horizontalLineTo(21f); verticalLineTo(19f); horizontalLineTo(3f); close()
            }
        }
    }

    val BookmarkAdd: ImageVector by lazy {
        vec("BookmarkAdd") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(6f, 3f); horizontalLineTo(18f); verticalLineTo(21f); lineTo(12f, 17f); lineTo(6f, 21f); close()
            }
        }
    }

    val Cancel: ImageVector by lazy {
        vec("Cancel") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(12f, 2f); curveTo(6.47f, 2f, 2f, 6.47f, 2f, 12f)
                curveTo(2f, 17.53f, 6.47f, 22f, 12f, 22f)
                curveTo(17.53f, 22f, 22f, 17.53f, 22f, 12f)
                curveTo(22f, 6.47f, 17.53f, 2f, 12f, 2f); close()
            }
        }
    }

    val DeleteSweep: ImageVector by lazy {
        vec("DeleteSweep") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(3f, 6f); horizontalLineTo(15f); verticalLineTo(8f); horizontalLineTo(3f); close()
                moveTo(5f, 10f); horizontalLineTo(13f); verticalLineTo(19f); horizontalLineTo(5f); close()
                moveTo(16f, 12f); horizontalLineTo(21f); verticalLineTo(14f); horizontalLineTo(16f); close()
            }
        }
    }

    val StarOutline: ImageVector by lazy {
        vec("StarOutline") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(12f, 2f); lineTo(14.9f, 8.6f); lineTo(22f, 9.3f); lineTo(16.6f, 14f)
                lineTo(18.2f, 21f); lineTo(12f, 17.3f); lineTo(5.8f, 21f); lineTo(7.4f, 14f)
                lineTo(2f, 9.3f); lineTo(9.1f, 8.6f); close()
            }
        }
    }

    val ArrowUp: ImageVector by lazy {
        vec("ArrowUp") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(4f, 12f); lineTo(5.41f, 13.41f); lineTo(11f, 7.83f); verticalLineTo(20f)
                horizontalLineTo(13f); verticalLineTo(7.83f); lineTo(18.58f, 13.42f); lineTo(20f, 12f); lineTo(12f, 4f); close()
            }
        }
    }

    val ArrowDown: ImageVector by lazy {
        vec("ArrowDown") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(20f, 12f); lineTo(18.59f, 10.59f); lineTo(13f, 16.17f); verticalLineTo(4f)
                horizontalLineTo(11f); verticalLineTo(16.17f); lineTo(5.42f, 10.58f); lineTo(4f, 12f); lineTo(12f, 20f); close()
            }
        }
    }

    val ArrowBack: ImageVector by lazy {
        vec("ArrowBack") {
            path(fill = SolidColor(Color.Black)) {
                moveTo(20f, 11f); horizontalLineTo(7.83f); lineTo(13.42f, 5.41f); lineTo(12f, 4f)
                lineTo(4f, 12f); lineTo(12f, 20f); lineTo(13.41f, 18.59f); lineTo(7.83f, 13f); horizontalLineTo(20f); close()
            }
        }
    }
}
