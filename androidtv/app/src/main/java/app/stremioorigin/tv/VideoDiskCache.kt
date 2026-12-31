package app.stremioorigin.tv

import android.content.Context
import android.util.Log
import java.io.BufferedReader
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Localhost Range-capable HTTP disk caching proxy for smooth, buffer-free video playback.
 * Stores direct HTTP/HTTPS video streams in 1 MB aligned chunks under cacheDir/video_disk_cache,
 * prefetches up to 64 MB ahead of the playback cursor, forwards Referer/User-Agent/Cookie headers,
 * and enforces a 1.5 GB LRU disk size cap (kept on exit for adopted USB / internal storage).
 */
object VideoDiskCache {
    private const val TAG = "clouDS-Cache"
    private const val CHUNK_SIZE = 1024 * 1024 // 1 MB
    private const val PREFETCH_AHEAD = 64      // 64 MB read-ahead
    private const val DEFAULT_UA = "StremioOrigin/1.1 (Android TV)"
    private const val PREFS_NAME = "cloudstremio_cache"
    private const val KEY_MAX_MB = "video_cache_mb"
    private const val KEY_CLEAR_ON_EXIT = "video_cache_clear_on_exit"

    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private val clientPool = Executors.newCachedThreadPool()
    private val prefetchPool = Executors.newFixedThreadPool(2)
    private val sessions = ConcurrentHashMap<String, StreamSession>()
    private val chunkLocks = ConcurrentHashMap<String, Any>()
    private val activeGen = AtomicInteger(0)

    @Volatile
    private var cacheRoot: File? = null

    @Volatile
    private var port: Int = 0

    @Volatile
    private var maxBytes: Long = 1536L * 1024L * 1024L // 1.5 GB default

    @Volatile
    private var clearOnExit: Boolean = false

    @Volatile
    private var currentStreamId: String = ""

    private class StreamSession(
        val id: String,
        val originalUrl: String,
        val headers: Map<String, String>,
        val dir: File,
        @Volatile var resolvedUrl: String = originalUrl,
        @Volatile var contentLength: Long = -1L,
        @Volatile var contentType: String = "video/mp4",
        @Volatile var rangeSupported: Boolean = true,
        @Volatile var lastTouch: Long = System.currentTimeMillis(),
        @Volatile var lastChunkRequested: Int = -1
    )

    @JvmStatic
    fun init(context: Context) {
        if (cacheRoot != null) return
        val appCtx = context.applicationContext ?: context
        val dir = File(appCtx.cacheDir, "video_disk_cache")
        if (!dir.exists()) dir.mkdirs()
        cacheRoot = dir
        val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val mb = prefs.getInt(KEY_MAX_MB, 1536)
        clearOnExit = prefs.getBoolean(KEY_CLEAR_ON_EXIT, false)
        maxBytes = mb.toLong() * 1024L * 1024L
        if (clearOnExit) {
            // Also clean leftovers if Android killed the previous process without calling onDestroy()
            clearAll()
        }
        startServer()
        clientPool.execute { evictIfNeeded() }
    }

    @JvmStatic
    fun setClearOnExit(context: Context?, enabled: Boolean) {
        clearOnExit = enabled
        context?.applicationContext
            ?.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            ?.edit()?.putBoolean(KEY_CLEAR_ON_EXIT, enabled)?.apply()
    }

    @JvmStatic
    fun isClearOnExit(): Boolean = clearOnExit

    @JvmStatic
    fun onAppExit() {
        stop()
        if (clearOnExit) {
            val freed = clearAll()
            Log.i(TAG, "Auto-cleaned video cache on exit (${freed / (1024L * 1024L)} MB)")
        }
    }

    private fun clearAll(): Long {
        activeGen.incrementAndGet()
        currentStreamId = ""
        val root = cacheRoot ?: return 0L
        val before = dirSize(root)
        try {
            root.listFiles()?.forEach { it.deleteRecursively() }
        } catch (_: Throwable) {
        }
        sessions.clear()
        return before
    }

    @JvmStatic
    fun setMaxMb(context: Context?, mb: Int) {
        val clamped = if (mb <= 0) 0 else mb.coerceIn(128, 16384)
        maxBytes = clamped.toLong() * 1024L * 1024L
        context?.applicationContext
            ?.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            ?.edit()?.putInt(KEY_MAX_MB, clamped)?.apply()
        if (clamped == 0) {
            clear()
        } else {
            clientPool.execute { evictIfNeeded() }
        }
    }

    @JvmStatic
    fun getMaxMb(): Int = (maxBytes / (1024L * 1024L)).toInt()

    @JvmStatic
    fun usedBytes(): Long {
        val root = cacheRoot ?: return 0L
        return dirSize(root)
    }

    @JvmStatic
    fun clear(): Long {
        activeGen.incrementAndGet()
        val root = cacheRoot ?: return 0L
        val before = dirSize(root)
        try {
            root.listFiles()?.forEach { child ->
                if (child.name != currentStreamId) {
                    child.deleteRecursively()
                }
            }
            if (currentStreamId.isEmpty()) {
                root.listFiles()?.forEach { it.deleteRecursively() }
            }
        } catch (_: Throwable) {
        }
        return before
    }

    @JvmStatic
    fun stop() {
        running.set(false)
        activeGen.incrementAndGet()
        currentStreamId = ""
        try {
            serverSocket?.close()
        } catch (_: Throwable) {
        }
        serverSocket = null
        port = 0
    }

    @JvmStatic
    fun onPlaybackStopped() {
        activeGen.incrementAndGet()
        currentStreamId = ""
    }

    /**
     * Registers a direct HTTP/HTTPS video stream and returns its localhost caching proxy URL.
     * Returns the original URL untouched for non-HTTP, HLS/DASH playlists, local, or P2P streams,
     * or when the disk cache is switched off.
     */
    @JvmStatic
    fun wrapUrl(url: String, headersRaw: String?): String {
        if (maxBytes <= 0L) return url
        val root = cacheRoot ?: return url
        if (!shouldCache(url)) return url
        if (port <= 0 && startServer() <= 0) return url

        val hdrs = parseHeaders(headersRaw)
        val id = sha256Short(url)
        val dir = File(root, id)
        if (!dir.exists()) dir.mkdirs()

        val existing = sessions[id]
        val session = if (existing != null) {
            existing.lastTouch = System.currentTimeMillis()
            if (hdrs.isNotEmpty()) {
                StreamSession(
                    id = id,
                    originalUrl = url,
                    headers = hdrs,
                    dir = dir,
                    resolvedUrl = existing.resolvedUrl,
                    contentLength = existing.contentLength,
                    contentType = existing.contentType,
                    rangeSupported = existing.rangeSupported
                )
            } else existing
        } else {
            StreamSession(id = id, originalUrl = url, headers = hdrs, dir = dir)
        }
        sessions[id] = session
        currentStreamId = id
        activeGen.incrementAndGet()
        touchMarker(dir)
        clientPool.execute { evictIfNeeded() }
        return "http://127.0.0.1:$port/v/$id"
    }

    /**
     * A direct stream may arrive through C's header proxy (127.0.0.1) so its Referer/User-Agent reach the
     * upstream host. If we know the original address, cache that directly with the same headers instead of
     * bypassing the disk cache because the playback URL is local. HLS/DASH and subtitle relays are left alone.
     */
    @JvmStatic
    fun wrapFilmUrl(playbackUrl: String, upstreamUrl: String?, headersRaw: String?): String {
        if (maxBytes <= 0L) return playbackUrl
        if (cacheRoot == null) return playbackUrl
        if (!upstreamUrl.isNullOrBlank() && shouldCache(upstreamUrl)) {
            return wrapUrl(upstreamUrl, headersRaw)
        }
        return wrapUrl(playbackUrl, headersRaw)
    }

    private fun shouldCache(url: String): Boolean {
        val lower = url.lowercase(Locale.US)
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) return false
        if (lower.startsWith("http://127.0.0.1") || lower.startsWith("http://localhost")) return false
        val path = lower.substringBefore("?").substringBefore("#")
        if (path.endsWith(".m3u8") || path.endsWith(".mpd") || path.endsWith(".m3u")) return false
        return true
    }

    private fun startServer(): Int {
        if (running.get() && port > 0) return port
        return try {
            val ss = ServerSocket(0, 64, InetAddress.getByName("127.0.0.1"))
            serverSocket = ss
            port = ss.localPort
            running.set(true)
            clientPool.execute { acceptLoop(ss) }
            Log.i(TAG, "Disk video cache proxy listening on 127.0.0.1:$port")
            port
        } catch (t: Throwable) {
            Log.w(TAG, "Failed starting disk video cache proxy: ${t.message}")
            0
        }
    }

    private fun acceptLoop(ss: ServerSocket) {
        while (running.get() && !ss.isClosed) {
            try {
                val sock = ss.accept()
                sock.soTimeout = 30000
                sock.tcpNoDelay = true
                clientPool.execute { handleClient(sock) }
            } catch (_: Throwable) {
                if (!running.get()) break
            }
        }
    }

    private fun handleClient(sock: Socket) {
        sock.use { s ->
            try {
                val reader = BufferedReader(InputStreamReader(s.getInputStream(), Charsets.ISO_8859_1))
                val reqLine = reader.readLine() ?: return
                val parts = reqLine.split(" ")
                if (parts.size < 2) return
                val method = parts[0].uppercase(Locale.US)
                val target = parts[1].substringBefore("?")
                var rangeHeader: String? = null
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isEmpty()) break
                    if (line.startsWith("Range:", ignoreCase = true)) {
                        rangeHeader = line.substringAfter(":").trim()
                    }
                }

                val out = s.getOutputStream()
                if (!target.startsWith("/v/")) {
                    sendSimple(out, 404, "text/plain", "not found")
                    return
                }
                val id = target.removePrefix("/v/").trim()
                val session = sessions[id]
                if (session == null) {
                    sendSimple(out, 404, "text/plain", "session expired")
                    return
                }
                session.lastTouch = System.currentTimeMillis()
                touchMarker(session.dir)

                if (!ensureMeta(session)) {
                    // Metadata probe failed — pass through directly from upstream
                    passthrough(session, rangeHeader, method == "HEAD", out)
                    return
                }
                if (!session.rangeSupported || session.contentLength <= 0L) {
                    passthrough(session, rangeHeader, method == "HEAD", out)
                    return
                }

                val total = session.contentLength
                var start = 0L
                var end = total - 1L
                var isPartial = false
                if (!rangeHeader.isNullOrBlank() && rangeHeader.startsWith("bytes=")) {
                    val spec = rangeHeader.removePrefix("bytes=").substringBefore(",").trim()
                    val dash = spec.indexOf('-')
                    if (dash >= 0) {
                        val sStr = spec.substring(0, dash).trim()
                        val eStr = spec.substring(dash + 1).trim()
                        if (sStr.isNotEmpty()) {
                            start = sStr.toLongOrNull() ?: 0L
                            end = if (eStr.isNotEmpty()) (eStr.toLongOrNull() ?: (total - 1L)) else (total - 1L)
                            isPartial = true
                        } else if (eStr.isNotEmpty()) {
                            val suffix = eStr.toLongOrNull() ?: 0L
                            start = maxOf(0L, total - suffix)
                            end = total - 1L
                            isPartial = true
                        }
                    }
                }

                if (start >= total || start < 0L) {
                    val h = "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */$total\r\nConnection: close\r\n\r\n"
                    out.write(h.toByteArray(Charsets.ISO_8859_1))
                    out.flush()
                    return
                }
                end = minOf(end, total - 1L)
                val bodyLen = end - start + 1L

                val headers = buildString {
                    append(if (isPartial) "HTTP/1.1 206 Partial Content\r\n" else "HTTP/1.1 200 OK\r\n")
                    append("Content-Type: ").append(session.contentType).append("\r\n")
                    append("Accept-Ranges: bytes\r\n")
                    append("Content-Length: ").append(bodyLen).append("\r\n")
                    if (isPartial) {
                        append("Content-Range: bytes ").append(start).append('-').append(end).append('/').append(total).append("\r\n")
                    }
                    append("Connection: close\r\n\r\n")
                }
                out.write(headers.toByteArray(Charsets.ISO_8859_1))
                out.flush()
                if (method == "HEAD") return

                val gen = activeGen.get()
                var pos = start
                val copyBuf = ByteArray(64 * 1024)
                while (pos <= end) {
                    val chunkIdx = (pos / CHUNK_SIZE).toInt()
                    val chunkOff = (pos % CHUNK_SIZE).toInt()
                    val chunkFile = ensureChunk(session, chunkIdx)
                    if (chunkFile == null || !chunkFile.exists()) {
                        // Upstream read failed mid-chunk; close so the player retries cleanly
                        break
                    }
                    if (chunkIdx != session.lastChunkRequested) {
                        session.lastChunkRequested = chunkIdx
                        schedulePrefetch(session, chunkIdx + 1, gen)
                    }
                    val maxInChunk = minOf((end - pos + 1L), (CHUNK_SIZE - chunkOff).toLong()).toInt()
                    RandomAccessFile(chunkFile, "r").use { raf ->
                        if (chunkOff >= raf.length()) return
                        raf.seek(chunkOff.toLong())
                        var remain = minOf(maxInChunk.toLong(), raf.length() - chunkOff).toInt()
                        while (remain > 0) {
                            val r = raf.read(copyBuf, 0, minOf(remain, copyBuf.size))
                            if (r <= 0) break
                            out.write(copyBuf, 0, r)
                            remain -= r
                            pos += r
                        }
                    }
                    out.flush()
                    if (chunkOff + maxInChunk >= CHUNK_SIZE && pos <= end) continue
                }
            } catch (_: Throwable) {
                // Client disconnected (seek / close) — expected
            }
        }
    }

    private fun schedulePrefetch(session: StreamSession, fromChunk: Int, gen: Int) {
        if (maxBytes <= 0L || session.contentLength <= 0L) return
        val maxChunk = ((session.contentLength - 1L) / CHUNK_SIZE).toInt()
        val endChunk = minOf(maxChunk, fromChunk + PREFETCH_AHEAD - 1)
        if (fromChunk > endChunk) return
        prefetchPool.execute {
            for (idx in fromChunk..endChunk) {
                if (activeGen.get() != gen) break
                if (session.id != currentStreamId) break
                val target = chunkFile(session, idx)
                if (target.exists() && target.length() > 0L) continue
                ensureChunk(session, idx)
            }
        }
    }

    private fun ensureMeta(session: StreamSession): Boolean {
        if (session.contentLength > 0L) return true
        val metaFile = File(session.dir, "meta.txt")
        if (metaFile.exists()) {
            try {
                val lines = metaFile.readLines(Charsets.UTF_8)
                val len = lines.getOrNull(0)?.toLongOrNull() ?: -1L
                val ctype = lines.getOrNull(1)?.ifBlank { "video/mp4" } ?: "video/mp4"
                if (len > 0L) {
                    session.contentLength = len
                    session.contentType = ctype
                    session.rangeSupported = true
                    return true
                }
            } catch (_: Throwable) {
            }
        }

        synchronized(chunkLock(session.id, -1)) {
            if (session.contentLength > 0L) return true
            return try {
                val conn = openUpstream(session, "bytes=0-0")
                try {
                    val code = conn.responseCode
                    session.resolvedUrl = conn.url?.toString() ?: session.originalUrl
                    val ctype = conn.contentType?.substringBefore(";")?.ifBlank { "video/mp4" } ?: "video/mp4"
                    session.contentType = ctype
                    if (code == 206) {
                        val cr = conn.getHeaderField("Content-Range") ?: ""
                        val total = cr.substringAfter("/", "").trim().toLongOrNull() ?: -1L
                        if (total > 0L) {
                            session.contentLength = total
                            session.rangeSupported = true
                            try {
                                metaFile.writeText("$total\n$ctype\n", Charsets.UTF_8)
                            } catch (_: Throwable) {
                            }
                            return true
                        }
                    } else if (code == 200) {
                        val cl = conn.contentLengthLong
                        val accept = conn.getHeaderField("Accept-Ranges") ?: ""
                        session.contentLength = cl
                        session.rangeSupported = accept.contains("bytes", ignoreCase = true) && cl > 0L
                        return session.rangeSupported
                    }
                    false
                } finally {
                    conn.disconnect()
                }
            } catch (t: Throwable) {
                Log.w(TAG, "Metadata probe failed: ${t.message}")
                false
            }
        }
    }

    private fun ensureChunk(session: StreamSession, chunkIdx: Int): File? {
        val dest = chunkFile(session, chunkIdx)
        val expectedStart = chunkIdx.toLong() * CHUNK_SIZE
        if (expectedStart >= session.contentLength) return null
        val expectedLen = minOf(CHUNK_SIZE.toLong(), session.contentLength - expectedStart)
        if (dest.exists() && dest.length() == expectedLen) {
            return dest
        }

        synchronized(chunkLock(session.id, chunkIdx)) {
            if (dest.exists() && dest.length() == expectedLen) return dest
            val tmp = File(session.dir, "chunk_${chunkIdx}.tmp")
            val expectedEnd = expectedStart + expectedLen - 1L
            return try {
                val conn = openUpstream(session, "bytes=$expectedStart-$expectedEnd")
                try {
                    val code = conn.responseCode
                    if (code !in 200..299) return null
                    conn.inputStream.use { input ->
                        FileOutputStream(tmp).use { out ->
                            val buf = ByteArray(32 * 1024)
                            var written = 0L
                            while (written < expectedLen) {
                                val r = input.read(buf, 0, minOf(buf.size.toLong(), expectedLen - written).toInt())
                                if (r <= 0) break
                                out.write(buf, 0, r)
                                written += r
                            }
                        }
                    }
                    if (tmp.length() <= 0L) {
                        tmp.delete()
                        return null
                    }
                    if (dest.exists()) dest.delete()
                    if (!tmp.renameTo(dest)) {
                        tmp.copyTo(dest, overwrite = true)
                        tmp.delete()
                    }
                    dest
                } finally {
                    conn.disconnect()
                }
            } catch (_: Throwable) {
                tmp.delete()
                null
            }
        }
    }

    private fun passthrough(session: StreamSession, rangeHeader: String?, headOnly: Boolean, out: OutputStream) {
        val conn = openUpstream(session, rangeHeader)
        try {
            val code = conn.responseCode
            val ctype = conn.contentType?.ifBlank { "application/octet-stream" } ?: "application/octet-stream"
            val cl = conn.contentLengthLong
            val cr = conn.getHeaderField("Content-Range")
            val ar = conn.getHeaderField("Accept-Ranges")
            val h = buildString {
                append("HTTP/1.1 ").append(code).append(" OK\r\n")
                append("Content-Type: ").append(ctype).append("\r\n")
                if (cl >= 0L) append("Content-Length: ").append(cl).append("\r\n")
                if (!cr.isNullOrBlank()) append("Content-Range: ").append(cr).append("\r\n")
                if (!ar.isNullOrBlank()) append("Accept-Ranges: ").append(ar).append("\r\n")
                append("Connection: close\r\n\r\n")
            }
            out.write(h.toByteArray(Charsets.ISO_8859_1))
            out.flush()
            if (headOnly || code !in 200..299) return
            conn.inputStream.use { input ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val r = input.read(buf)
                    if (r <= 0) break
                    out.write(buf, 0, r)
                }
            }
            out.flush()
        } finally {
            conn.disconnect()
        }
    }

    private fun openUpstream(session: StreamSession, rangeHeader: String?): HttpURLConnection {
        var cur = session.resolvedUrl
        repeat(6) {
            val conn = (URL(cur).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15000
                readTimeout = 25000
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", session.headers["User-Agent"] ?: DEFAULT_UA)
                for ((k, v) in session.headers) {
                    if (!k.equals("Range", ignoreCase = true) && !k.equals("Host", ignoreCase = true)) {
                        setRequestProperty(k, v)
                    }
                }
                if (!rangeHeader.isNullOrBlank()) {
                    setRequestProperty("Range", rangeHeader)
                }
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) return conn
                cur = URL(URL(cur), loc).toString()
            } else {
                return conn
            }
        }
        throw IllegalStateException("Too many redirects for ${session.originalUrl}")
    }

    private fun chunkFile(session: StreamSession, idx: Int): File =
        File(session.dir, "chunk_$idx.bin")

    private fun chunkLock(id: String, idx: Int): Any =
        chunkLocks.computeIfAbsent("$id:$idx") { Any() }

    private fun touchMarker(dir: File) {
        try {
            val f = File(dir, ".touch")
            if (!f.exists()) f.createNewFile() else f.setLastModified(System.currentTimeMillis())
        } catch (_: Throwable) {
        }
    }

    private fun evictIfNeeded() {
        val root = cacheRoot ?: return
        val limit = maxBytes
        if (limit <= 0L) return
        val children = root.listFiles()?.filter { it.isDirectory } ?: return
        var total = children.sumOf { dirSize(it) }
        if (total <= limit) return
        val sorted = children.sortedBy { d ->
            val touch = File(d, ".touch")
            if (touch.exists()) touch.lastModified() else d.lastModified()
        }
        for (d in sorted) {
            if (total <= limit * 9 / 10) break
            if (d.name == currentStreamId) continue
            val s = dirSize(d)
            d.deleteRecursively()
            sessions.remove(d.name)
            total -= s
        }
    }

    private fun dirSize(f: File): Long {
        if (!f.exists()) return 0L
        if (f.isFile) return f.length()
        return f.listFiles()?.sumOf { dirSize(it) } ?: 0L
    }

    private fun parseHeaders(raw: String?): Map<String, String> {
        if (raw.isNullOrBlank()) return emptyMap()
        val out = LinkedHashMap<String, String>()
        for (line in raw.split("\n")) {
            val c = line.indexOf(':')
            if (c <= 0) continue
            val k = line.substring(0, c).trim()
            val v = line.substring(c + 1).trim()
            if (k.isNotEmpty() && v.isNotEmpty()) out[k] = v
        }
        return out
    }

    private fun sendSimple(out: OutputStream, status: Int, ctype: String, body: String) {
        val bytes = body.toByteArray(Charsets.UTF_8)
        val h = "HTTP/1.1 $status\r\nContent-Type: $ctype\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n"
        out.write(h.toByteArray(Charsets.ISO_8859_1))
        out.write(bytes)
        out.flush()
    }

    private fun sha256Short(s: String): String {
        val md = MessageDigest.getInstance("SHA-256")
        return md.digest(s.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }.take(24)
    }
}
