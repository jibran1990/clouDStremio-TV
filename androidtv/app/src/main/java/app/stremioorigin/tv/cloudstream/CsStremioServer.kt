package app.stremioorigin.tv.cloudstream

import com.lagradost.cloudstream3.AnimeLoadResponse
import com.lagradost.cloudstream3.DubStatus
import com.lagradost.cloudstream3.Episode
import com.lagradost.cloudstream3.LiveStreamLoadResponse
import com.lagradost.cloudstream3.LoadResponse
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.MainPageRequest
import com.lagradost.cloudstream3.MovieLoadResponse
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.SubtitleFile
import com.lagradost.cloudstream3.TvSeriesLoadResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.utils.ExtractorLink
import com.lagradost.cloudstream3.utils.ExtractorLinkType
import com.lagradost.cloudstream3.utils.Qualities
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.ThreadFactory
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Embedded loopback HTTP/1.1 server speaking the Stremio addon protocol so Origin's C core
 * consumes enabled CloudStream (.cs3) extensions natively as a local device-only addon.
 */
class CsStremioServer(private val manager: CsPluginManager) {
    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private val threadCounter = AtomicInteger(1)
    private val pool = Executors.newFixedThreadPool(16, ThreadFactory { r ->
        Thread(r, "cs3-http-${threadCounter.getAndIncrement()}").apply { isDaemon = true }
    })
    private val cinemetaCache = ConcurrentHashMap<String, CinemetaMeta>()
    private val catalogCache = ConcurrentHashMap<String, Pair<Long, String>>()

    @Volatile
    var port: Int = 0
        private set

    private data class CinemetaMeta(val title: String, val year: Int?, val ts: Long)
    private data class ProviderRef(val key: String, val api: MainAPI)

    private fun providerRefs(): List<ProviderRef> {
        val seen = HashMap<String, Int>()
        return manager.getActiveProviders().map { api ->
            val base = api.javaClass.name.substringAfterLast('.').replace(Regex("[^A-Za-z0-9_-]"), "")
            val n = (seen[base] ?: 0) + 1
            seen[base] = n
            ProviderRef("$base-$n", api)
        }
    }

    private fun providerManifest(ref: ProviderRef): JSONObject {
        val types = JSONArray().put("movie").put("series")
        return JSONObject()
            .put("id", "local.origin.cloudstream.${ref.key}")
            .put("version", "1.0.0")
            .put("name", ref.api.name)
            .put("description", "CloudStream provider")
            .put(
                "resources",
                JSONArray()
                    .put(JSONObject().put("name", "catalog").put("types", types))
                    .put(JSONObject().put("name", "meta").put("types", types).put("idPrefixes", JSONArray().put("cs:")))
                    .put(JSONObject().put("name", "stream").put("types", types).put("idPrefixes", JSONArray().put("tt").put("cs:")))
            )
            .put("types", types)
            .put("idPrefixes", JSONArray().put("tt").put("cs:"))
            .put(
                "catalogs",
                JSONArray().put(
                    JSONObject()
                        .put("type", "movie")
                        .put("id", "cs_p")
                        .put("name", ref.api.name)
                        .put("extra", JSONArray().put(JSONObject().put("name", "search").put("isRequired", true)))
                )
            )
    }

    private val STREAM_TAG_RX = Regex(
        """(?i)(?<![a-z0-9])(2160p|4k|uhd|1440p|2k|1080p|fhd|720p|480p|360p|hevc|x265|h\.?265|av1|x264|h\.?264|avc|dolby[\s-]?vision|dovi|dv|hdr10\+|hdr10plus|hdr10|hdr|hlg|atmos|truehd|dts-?hd|dts:x|eac3|e-?ac-?3|dd\+|ddp|ac3|5\.1|7\.1|2\.0|hindi|dual[\s-]?audio|multi[\s-]?audio|multi|english|tamil|telugu|malayalam|kannada|bengali|punjabi|\d+(?:[.,]\d+)?\s*(?:gb|gib|mb|mib))(?![a-z0-9])"""
    )
    private val SIZE_RX = Regex("""(?i)^(\d+(?:[.,]\d+)?)\s*(gb|gib|mb|mib)$""")

    private companion object {
        const val PROVIDER_TIMEOUT_MS = 6000L
        const val CATALOG_TOTAL_MS = 6500L
        const val CATALOG_CACHE_MS = 90_000L
        const val STREAM_TOTAL_MS = 6500L
        const val STREAM_EARLY_STREAMS = 8
        const val STREAM_SEARCH_MS = 1400L
        const val STREAM_LOAD_MS = 1600L
        const val STREAM_LINKS_MS = 3800L
        const val DIRECT_LINKS_MS = 6000L
        const val HEAD_TIMEOUT_MS = 2500L
        const val HEAD_UA = "OriginCloudStream/1.0"
        const val MAX_CATALOG_METAS = 80
    }

    fun invalidateCache() {
        catalogCache.clear()
    }

    fun start(bindLan: Boolean = true, preferredPort: Int = 11470): Int {
        if (running.get()) return port
        return try {
            val host = if (bindLan) "0.0.0.0" else "127.0.0.1"
            val ss = try {
                ServerSocket(preferredPort, 32, InetAddress.getByName(host))
            } catch (_: Throwable) {
                try {
                    ServerSocket(0, 32, InetAddress.getByName(host))
                } catch (_: Throwable) {
                    ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
                }
            }
            serverSocket = ss
            port = ss.localPort
            running.set(true)
            pool.execute { acceptLoop(ss) }
            val lan = if (bindLan) localLanIp() else "127.0.0.1"
            CsStorage.log("Stremio bridge listening on http://$lan:$port/manifest.json (loopback 127.0.0.1:$port)")
            port
        } catch (t: Throwable) {
            CsStorage.log("Failed starting local bridge server: ${t.message}")
            0
        }
    }

    fun localLanIp(): String {
        return try {
            val en = java.net.NetworkInterface.getNetworkInterfaces()
            while (en != null && en.hasMoreElements()) {
                val ni = en.nextElement()
                if (!ni.isUp || ni.isLoopback) continue
                val addrs = ni.inetAddresses
                while (addrs.hasMoreElements()) {
                    val a = addrs.nextElement()
                    if (!a.isLoopbackAddress && a is java.net.Inet4Address) {
                        return a.hostAddress ?: "127.0.0.1"
                    }
                }
            }
            "127.0.0.1"
        } catch (_: Throwable) {
            "127.0.0.1"
        }
    }

    fun stop() {
        running.set(false)
        try {
            serverSocket?.close()
        } catch (_: Throwable) {
        }
        serverSocket = null
        port = 0
    }

    private fun acceptLoop(ss: ServerSocket) {
        while (running.get() && !ss.isClosed) {
            try {
                val sock = ss.accept()
                sock.soTimeout = 30000
                pool.execute { handleSocket(sock) }
            } catch (_: Throwable) {
                if (!running.get()) break
            }
        }
    }

    private fun handleSocket(sock: Socket) {
        sock.use { s ->
            try {
                val ins = s.getInputStream()
                val reqLine = readAsciiLine(ins) ?: return
                val parts = reqLine.split(" ")
                if (parts.size < 2) return
                val method = parts[0].uppercase(Locale.US)
                val fullTarget = parts[1]
                var contentLength = 0
                while (true) {
                    val h = readAsciiLine(ins) ?: break
                    if (h.isEmpty()) break
                    if (h.startsWith("Content-Length:", ignoreCase = true)) {
                        contentLength = h.substringAfter(":").trim().toIntOrNull() ?: 0
                    }
                }
                val reqBody = if (method == "POST" && contentLength > 0 && contentLength <= 2_000_000) {
                    val buf = ByteArray(contentLength)
                    var read = 0
                    while (read < contentLength) {
                        val n = ins.read(buf, read, contentLength - read)
                        if (n <= 0) break
                        read += n
                    }
                    String(buf, 0, read, Charsets.UTF_8)
                } else ""

                val out = s.getOutputStream()
                if (method == "OPTIONS") {
                    sendResponse(out, 204, "text/plain", ByteArray(0))
                    return
                }
                val pathOnly = fullTarget.substringBefore("?")
                val body = route(method, pathOnly, reqBody)
                val bytes = if (method == "HEAD") ByteArray(0) else body.second.toByteArray(Charsets.UTF_8)
                sendResponse(out, body.first, "application/json; charset=utf-8", bytes)
            } catch (t: Throwable) {
                try {
                    val err = JSONObject().put("error", t.message ?: "server error").toString()
                    sendResponse(s.getOutputStream(), 500, "application/json; charset=utf-8", err.toByteArray(Charsets.UTF_8))
                } catch (_: Throwable) {
                }
            }
        }
    }

    private fun sendResponse(out: OutputStream, status: Int, contentType: String, body: ByteArray) {
        val statusText = when (status) {
            200 -> "OK"
            204 -> "No Content"
            400 -> "Bad Request"
            404 -> "Not Found"
            else -> "Internal Server Error"
        }
        val headers = buildString {
            append("HTTP/1.1 ").append(status).append(' ').append(statusText).append("\r\n")
            append("Content-Type: ").append(contentType).append("\r\n")
            append("Content-Length: ").append(body.size).append("\r\n")
            append("Access-Control-Allow-Origin: *\r\n")
            append("Access-Control-Allow-Methods: GET, POST, HEAD, OPTIONS\r\n")
            append("Access-Control-Allow-Headers: *\r\n")
            append("Connection: close\r\n\r\n")
        }
        out.write(headers.toByteArray(Charsets.ISO_8859_1))
        if (body.isNotEmpty()) out.write(body)
        out.flush()
    }

    private fun route(method: String, rawPath: String, reqBody: String): Pair<Int, String> {
        val path = rawPath.trimEnd('/')
        if (path == "/health" || path == "/cs/status") {
            val lan = localLanIp()
            val status = JSONObject()
                .put("ok", true)
                .put("bridge", "cloudstremio-cs3")
                .put("host", lan)
                .put("port", port)
                .put("url", "http://$lan:$port")
                .put("manifestUrl", "http://$lan:$port/manifest.json")
                .put("repos", manager.getRepos().size)
                .put("installed", manager.getInstalled().size)
                .put("enabled", manager.getInstalled().count { it.enabled })
                .put("providers", manager.getActiveProviders().size)
                .put("extractors", manager.getActiveExtractorCount())
            return 200 to status.toString()
        }
        if (path == "/cs/providers/manifest.json") {
            val arr = JSONArray()
            for (ref in providerRefs()) {
                arr.put(
                    JSONObject()
                        .put("key", ref.key)
                        .put("name", ref.api.name)
                        .put("manifest", providerManifest(ref))
                )
            }
            return 200 to JSONObject().put("providers", arr).toString()
        }
        if (path.startsWith("/cs/p/")) {
            val rest = path.removePrefix("/cs/p/")
            val slash = rest.indexOf('/')
            if (slash <= 0) return 404 to """{"error":"bad provider path"}"""
            val key = dec(rest.substring(0, slash))
            val ref = providerRefs().firstOrNull { it.key == key }
                ?: return 404 to """{"error":"unknown provider"}"""
            val tail = rest.substring(slash + 1)
            if (tail == "manifest.json") return 200 to providerManifest(ref).toString()
            if (tail.startsWith("catalog/") && tail.endsWith(".json")) {
                val segs = tail.removePrefix("catalog/").removeSuffix(".json").split("/")
                if (segs.size < 2) return 400 to """{"metas":[]}"""
                val extra = if (segs.size >= 3) parseExtra(segs.subList(2, segs.size).joinToString("/")) else emptyMap()
                return 200 to runBlocking { handleProviderCatalog(ref, dec(segs[0]), dec(segs[1]), extra).toString() }
            }
            if (tail.startsWith("meta/") && tail.endsWith(".json")) {
                val segs = tail.removePrefix("meta/").removeSuffix(".json").split("/")
                if (segs.size < 2) return 400 to """{"meta":null}"""
                return 200 to runBlocking { handleProviderMeta(ref, dec(segs[0]), dec(segs.subList(1, segs.size).joinToString("/"))).toString() }
            }
            if (tail.startsWith("stream/") && tail.endsWith(".json")) {
                val segs = tail.removePrefix("stream/").removeSuffix(".json").split("/")
                if (segs.size < 2) return 400 to """{"streams":[]}"""
                return 200 to runBlocking { handleProviderStream(ref, dec(segs[0]), dec(segs.subList(1, segs.size).joinToString("/"))).toString() }
            }
            return 404 to """{"error":"not found"}"""
        }
        if (path.startsWith("/cs/")) {
            return handleCsAdmin(method, path, reqBody)
        }
        if (path == "/manifest.json") {
            val provCount = manager.getActiveProviders().size
            CsStorage.log("Bridge /manifest.json served ($provCount provider(s))")
            return 200 to buildManifest().toString()
        }
        if (path.startsWith("/catalog/") && path.endsWith(".json")) {
            val segs = path.removePrefix("/catalog/").removeSuffix(".json").split("/")
            if (segs.size < 2) return 400 to """{"metas":[]}"""
            val type = dec(segs[0])
            val id = dec(segs[1])
            val extra = if (segs.size >= 3) parseExtra(segs.subList(2, segs.size).joinToString("/")) else emptyMap()
            val cacheKey = "$type|$id|${extra.toSortedMap()}"
            val cached = catalogCache[cacheKey]
            if (cached != null && System.currentTimeMillis() - cached.first < CATALOG_CACHE_MS) {
                return 200 to cached.second
            }
            val body = runBlocking { handleCatalog(type, id, extra).toString() }
            val metas = try { JSONObject(body).optJSONArray("metas") } catch (_: Throwable) { null }
            if (metas != null && metas.length() > 0) {
                synchronized(catalogCache) {
                    if (catalogCache.size > 160) catalogCache.clear()
                    catalogCache[cacheKey] = System.currentTimeMillis() to body
                }
            }
            return 200 to body
        }
        if (path.startsWith("/meta/") && path.endsWith(".json")) {
            val segs = path.removePrefix("/meta/").removeSuffix(".json").split("/")
            if (segs.size < 2) return 400 to """{"meta":null}"""
            val type = dec(segs[0])
            val id = dec(segs.subList(1, segs.size).joinToString("/"))
            return 200 to runBlocking { handleMeta(type, id).toString() }
        }
        if (path.startsWith("/stream/") && path.endsWith(".json")) {
            val segs = path.removePrefix("/stream/").removeSuffix(".json").split("/")
            if (segs.size < 2) return 400 to """{"streams":[]}"""
            val type = dec(segs[0])
            val id = dec(segs.subList(1, segs.size).joinToString("/"))
            CsStorage.log("Bridge /stream/$type/$id")
            return 200 to runBlocking { handleStream(type, id).toString() }
        }
        return 404 to """{"error":"not found"}"""
    }

    private fun buildManifest(): JSONObject {
        val providers = manager.getActiveProviders()
        val types = JSONArray().put("movie").put("series").put("anime")
        val resources = JSONArray()
            .put(JSONObject().put("name", "catalog").put("types", types))
            .put(JSONObject().put("name", "meta").put("types", types).put("idPrefixes", JSONArray().put("cs:")))
            .put(JSONObject().put("name", "stream").put("types", types).put("idPrefixes", JSONArray().put("tt").put("cs:")))

        val catalogs = JSONArray()
        if (providers.isNotEmpty()) {
            /* Search is served per-provider via /cs/providers/manifest.json so each provider is its own
               virtual addon with independent 6s timeout and incremental results. This aggregate addon
               keeps only Home's compact rows. */
            // First mainPage row from each provider (kept compact so Home stays snappy)
            for (api in providers.take(12)) {
                try {
                    val pages = api.mainPage
                    val first = pages.firstOrNull { it.data.isNotBlank() } ?: continue
                    val catType = if (api.supportedTypes.any {
                            it == TvType.Movie || it == TvType.AnimeMovie || it == TvType.Documentary
                        }
                    ) "movie" else "series"
                    val label = if (first.name.isNotBlank()) "${api.name} · ${first.name}" else api.name
                    catalogs.put(
                        JSONObject()
                            .put("type", catType)
                            .put("id", "cs_home_${enc(api.name)}")
                            .put("name", label)
                            .put(
                                "extra",
                                JSONArray()
                                    .put(JSONObject().put("name", "skip").put("isRequired", false))
                            )
                    )
                } catch (t: Throwable) {
                    CsStorage.log("Manifest skipped broken provider: ${t.javaClass.simpleName}: ${t.message}")
                }
            }
        }

        val desc = if (providers.isEmpty()) {
            "No CloudStream extensions active. Open Settings → Addons → CloudStream Extensions to add repositories."
        } else {
            "Local CloudStream bridge (${providers.size} active provider(s))."
        }
        return JSONObject()
            .put("id", "local.origin.cloudstream")
            .put("version", "1.0.0")
            .put("name", "CloudStream Extensions")
            .put("description", desc)
            .put("resources", resources)
            .put("types", types)
            .put("idPrefixes", JSONArray().put("tt").put("cs:"))
            .put("catalogs", catalogs)
    }

    /* One virtual addon per CloudStream provider: 6s strict timeout, independent result batch */
    private suspend fun handleProviderCatalog(
        ref: ProviderRef,
        type: String,
        id: String,
        extra: Map<String, String>
    ): JSONObject {
        val started = System.currentTimeMillis()
        val query = extra["search"]?.trim().orEmpty()
        val metas = JSONArray()
        if (query.isEmpty()) return JSONObject().put("metas", metas).put("cacheMaxAge", 0)
        val list = withTimeoutOrNull(PROVIDER_TIMEOUT_MS) {
            searchCatalogApi(ref.api, query)
        }
        if (list == null) {
            CsStorage.log("${ref.api.name}: catalog '$query' timed out (6s)")
        } else if (list.isEmpty()) {
            CsStorage.log("${ref.api.name}: catalog '$query' returned 0")
        } else {
            val ranked = list.map { it to scoreMatch(query, it.name) }.sortedByDescending { it.second }
            val titles = HashSet<String>()
            for ((item, _) in ranked) {
                val k = normalize(item.name)
                if (!titles.add(k)) continue
                metas.put(searchToMeta(ref.api, item))
                if (metas.length() >= 40) break
            }
            CsStorage.log("${ref.api.name}: catalog '$query' (${System.currentTimeMillis() - started} ms) -> ${metas.length()} meta(s)")
        }
        return JSONObject()
            .put("metas", metas)
            .put("cacheMaxAge", 0)
    }

    private suspend fun handleProviderMeta(ref: ProviderRef, type: String, id: String): JSONObject {
        val parsed = parseCsId(id) ?: return JSONObject().put("meta", JSONObject.NULL)
        val load = withTimeoutOrNull(8000L) { safeSuspend { ref.api.load(parsed.second) } }
            ?: return JSONObject().put("meta", JSONObject.NULL)
        return JSONObject().put("meta", loadToMeta(ref.api, id, type, load))
    }

    private suspend fun handleProviderStream(ref: ProviderRef, type: String, id: String): JSONObject {
        val streams = JSONArray()
        val collected = CopyOnWriteArrayList<JSONObject>()
        if (id.startsWith("cs:")) {
            val parsed = parseCsId(id)
            if (parsed != null) {
                val dataUrl = resolveDirectData(ref.api, parsed.second)
                if (dataUrl != null) collected.addAll(fetchLinks(ref.api, dataUrl, STREAM_LINKS_MS))
            }
        } else if (id.startsWith("tt")) {
            val parts = id.split(":")
            val imdbId = parts[0]
            val season = parts.getOrNull(1)?.toIntOrNull()
            val episode = parts.getOrNull(2)?.toIntOrNull()
            val isSeries = season != null && episode != null
            val meta = fetchCinemeta(if (isSeries) "series" else "movie", imdbId)
                ?: return JSONObject().put("streams", streams)
            val done = withTimeoutOrNull(PROVIDER_TIMEOUT_MS) {
                resolveProviderForImdb(ref.api, imdbId, meta.title, meta.year, season, episode, collected)
                true
            }
            if (done == null) CsStorage.log("${ref.api.name}: timed out (6s) for '${meta.title}'")
        }
        for (r in dedupeAndSortStreams(collected.toList())) streams.put(r)
        return JSONObject().put("streams", streams)
    }

    private suspend fun handleCatalog(type: String, id: String, extra: Map<String, String>): JSONObject {
        val started = System.currentTimeMillis()
        val providers = manager.getActiveProviders()
        val metas = JSONArray()
        val query = extra["search"]?.trim().orEmpty()
        val skip = extra["skip"]?.toIntOrNull() ?: 0
        val page = (skip / 20) + 1

        if (id == "cs_search" && query.isNotEmpty()) {
            val variants = searchVariants(query)
            val hits = CopyOnWriteArrayList<Triple<MainAPI, SearchResponse, String>>()
            val seen = ConcurrentHashMap.newKeySet<String>()
            coroutineScope {
                val jobs = providers.flatMap { api ->
                    variants.map { q ->
                        async(Dispatchers.IO) {
                            var got = 0
                            val done = withTimeoutOrNull(PROVIDER_TIMEOUT_MS) {
                                val list = searchCatalogApi(api, q)
                                for (item in list) {
                                    val key = "${System.identityHashCode(api)}|${item.url}"
                                    if (key.isNotBlank() && seen.add(key)) {
                                        hits.add(Triple(api, item, q))
                                        got++
                                    }
                                }
                                true
                            }
                            if (done == null) CsStorage.log("${api.name}: catalog '$q' timed out (${PROVIDER_TIMEOUT_MS / 1000}s)")
                            else if (got == 0) CsStorage.log("${api.name}: catalog '$q' returned 0")
                        }
                    }
                }
                withTimeoutOrNull(CATALOG_TOTAL_MS) { jobs.awaitAll() }
                jobs.forEach { it.cancel() }
            }
            val ranked = hits.map { (api, item, q) ->
                val score = maxOf(scoreMatch(query, item.name), scoreMatch(q, item.name))
                val qNorm = normalize(q)
                val exactBonus = if (qNorm.isNotEmpty() && normalize(item.name).contains(qNorm)) 0.05 else 0.0
                Triple(api, item, score + exactBonus)
            }.sortedWith(compareByDescending<Triple<MainAPI, SearchResponse, Double>> { it.third }
                .thenBy { it.second.name })
            val titles = HashSet<String>()
            for ((api, item, _) in ranked) {
                val titleKey = "${item.type}:${normalize(item.name)}"
                if (!titles.add(titleKey)) continue
                try {
                    metas.put(searchToMeta(api, item))
                } catch (_: Throwable) {
                }
                if (metas.length() >= MAX_CATALOG_METAS) break
            }
            CsStorage.log(
                "Deep catalog search (${System.currentTimeMillis() - started} ms): " +
                    "${providers.size} provider(s), ${hits.size} hit(s), ${metas.length()} meta(s)"
            )
            return JSONObject()
                .put("metas", metas)
                .put("cacheMaxAge", 0)
        }

        if (id.startsWith("cs_home_")) {
            val targetName = dec(id.removePrefix("cs_home_"))
            val api = providers.firstOrNull {
                try { it.name.equals(targetName, ignoreCase = true) } catch (_: Throwable) { false }
            }
            if (api != null) {
                val mp = try { api.mainPage.firstOrNull { it.data.isNotBlank() } } catch (_: Throwable) { null }
                if (mp != null) {
                    val resp = withTimeoutOrNull(10000L) {
                        try {
                            api.getMainPage(page, MainPageRequest(mp.name, mp.data, mp.horizontalImages))
                        } catch (t: Throwable) {
                            CsStorage.log("getMainPage failed (${api.name}): ${t.message}")
                            null
                        }
                    }
                    val items = resp?.items?.flatMap { it.list }.orEmpty()
                    for (item in items.take(40)) {
                        try {
                            metas.put(searchToMeta(api, item))
                        } catch (_: Throwable) {
                        }
                    }
                }
            }
        }
        return JSONObject()
            .put("metas", metas)
            .put("cacheMaxAge", 0)
    }

    private suspend fun searchCatalogApi(api: MainAPI, query: String): List<SearchResponse> {
        val primary = safeSuspend { api.search(query) }.orEmpty()
        if (primary.isNotEmpty()) return primary
        val paged = safeSuspend { api.search(query, 1)?.items }.orEmpty()
        if (paged.isNotEmpty()) return paged
        return safeSuspend { api.quickSearch(query) }.orEmpty()
    }

    private fun searchVariants(query: String): List<String> {
        val raw = query.trim().replace(Regex("\\s+"), " ")
        val clean = cleanSearchQuery(raw)
        val out = LinkedHashSet<String>()
        if (raw.isNotEmpty()) out.add(raw)
        if (clean.isNotEmpty() && !clean.equals(raw, ignoreCase = true)) out.add(clean)
        val beforeColon = clean.substringBefore(":").trim()
        if (beforeColon.length >= 4 && beforeColon != clean) out.add(beforeColon)
        return out.take(3).toList().ifEmpty { listOf(raw) }
    }

    private fun cleanSearchQuery(s: String): String {
        var t = s.lowercase(Locale.US)
        t = t.replace(Regex("""\b(19|20)\d{2}\b"""), " ")
        t = t.replace(
            Regex("""\b(2160p|1440p|1080p|720p|480p|360p|4k|uhd|fhd|hdr|hdr10|10bit|hevc|x264|x265|web-?dl|web-?rip|bluray|brrip|bdrip|dvdrip|dual[\s-]?audio|multi[\s-]?audio)\b"""),
            " "
        )
        t = t.replace(Regex("""\bs\d{1,2}\s?e\d{1,2}\b"""), " ")
        t = t.replace(Regex("""\bseason\s+\d{1,2}\b"""), " ")
        t = t.replace(Regex("""\bepisode\s+\d{1,3}\b"""), " ")
        t = t.replace(Regex("""[^\p{L}\p{N}]+"""), " ")
        return t.trim().replace(Regex("""\s+"""), " ")
    }

    private suspend fun <T> safeSuspend(block: suspend () -> T): T? =
        try { block() } catch (_: Throwable) { null }

    private suspend fun handleMeta(type: String, id: String): JSONObject {
        if (!id.startsWith("cs:")) return JSONObject().put("meta", JSONObject.NULL)
        val parsed = parseCsId(id) ?: return JSONObject().put("meta", JSONObject.NULL)
        val api = manager.getActiveProviders().firstOrNull { it.name.equals(parsed.first, ignoreCase = true) }
            ?: return JSONObject().put("meta", JSONObject.NULL)
        val load = withTimeoutOrNull(8000L) {
            try {
                api.load(parsed.second)
            } catch (t: Throwable) {
                CsStorage.log("load failed (${api.name}): ${t.message}")
                null
            }
        } ?: return JSONObject().put("meta", JSONObject.NULL)

        return JSONObject().put("meta", loadToMeta(api, id, type, load))
    }

    private suspend fun handleStream(type: String, id: String): JSONObject {
        val started = System.currentTimeMillis()
        val streams = JSONArray()
        val providers = manager.getActiveProviders()
        if (providers.isEmpty()) return JSONObject().put("streams", streams)

        // Direct CloudStream item ID: cs:<provider>:<encodedData>
        if (id.startsWith("cs:")) {
            val parsed = parseCsId(id) ?: return JSONObject().put("streams", streams)
            val api = providers.firstOrNull { it.name.equals(parsed.first, ignoreCase = true) }
                ?: return JSONObject().put("streams", streams)
            val dataUrl = resolveDirectData(api, parsed.second)
            if (dataUrl != null) {
                val results = dedupeAndSortStreams(fetchLinks(api, dataUrl, DIRECT_LINKS_MS))
                for (r in results) streams.put(r)
            }
            CsStorage.log("Direct CS streams (${System.currentTimeMillis() - started} ms): ${streams.length()} stream(s)")
            return JSONObject().put("streams", streams)
        }

        // Standard IMDb ID: tt1234567 or tt1234567:season:episode
        if (id.startsWith("tt")) {
            val parts = id.split(":")
            val imdbId = parts[0]
            val season = parts.getOrNull(1)?.toIntOrNull()
            val episode = parts.getOrNull(2)?.toIntOrNull()
            val isSeries = season != null && episode != null
            val meta = fetchCinemeta(if (isSeries) "series" else "movie", imdbId)
                ?: return JSONObject().put("streams", streams)

            CsStorage.log("Resolving ${meta.title} (${meta.year ?: "?"})" +
                if (isSeries) " S${season}E${episode}" else "")

            val matchingProviders = providers.filter { api ->
                try {
                    val st = api.supportedTypes
                    if (isSeries) {
                        st.any { it == TvType.TvSeries || it == TvType.Anime || it == TvType.Cartoon || it == TvType.AsianDrama || it == TvType.OVA }
                    } else {
                        st.any { it == TvType.Movie || it == TvType.AnimeMovie || it == TvType.Documentary || it == TvType.Anime }
                    }
                } catch (_: Throwable) {
                    false
                }
            }.ifEmpty { providers }

            val collected = CopyOnWriteArrayList<JSONObject>()
            val answered = AtomicInteger(0)
            val timedOut = CopyOnWriteArrayList<String>()
            coroutineScope {
                val jobs = matchingProviders.map { api ->
                    async(Dispatchers.IO) {
                        try {
                            val done = withTimeoutOrNull(PROVIDER_TIMEOUT_MS) {
                                resolveProviderForImdb(api, imdbId, meta.title, meta.year, season, episode, collected)
                                true
                            }
                            if (done == null) {
                                timedOut.add(api.name)
                                CsStorage.log("${api.name}: timed out (${PROVIDER_TIMEOUT_MS / 1000}s) for '${meta.title}'")
                            } else answered.incrementAndGet()
                        } catch (t: Throwable) {
                            CsStorage.log("Provider crashed (${t.javaClass.simpleName}): ${t.message}")
                            answered.incrementAndGet()
                        }
                    }
                }
                /* never hold Stremio results or the UI for a slow scraper: flush as soon as fast providers gave enough,
                   or once every provider answered, or at the strict 6 s cap */
                val deadline = System.currentTimeMillis() + STREAM_TOTAL_MS
                while (System.currentTimeMillis() < deadline) {
                    if (answered.get() >= matchingProviders.size) break
                    if (answered.get() >= 2 && collected.size >= STREAM_EARLY_STREAMS) break
                    delay(120L)
                }
                jobs.forEach { it.cancel() }
            }
            if (timedOut.isNotEmpty()) CsStorage.log("Timed-out scraper(s): ${timedOut.joinToString(", ")}")
            val uniqueSorted = dedupeAndSortStreams(collected.toList())
            val dropped = collected.size - uniqueSorted.size
            for (obj in uniqueSorted) streams.put(obj)
            CsStorage.log(
                "Found ${uniqueSorted.size} unique stream(s) for ${meta.title} " +
                    "(${System.currentTimeMillis() - started} ms)" +
                    if (dropped > 0) " (deduped $dropped duplicate(s))" else ""
            )
        }
        return JSONObject().put("streams", streams)
    }

    private fun dedupeAndSortStreams(items: List<JSONObject>): List<JSONObject> {
        if (items.isEmpty()) return emptyList()
        val byUrl = LinkedHashMap<String, JSONObject>()
        for (obj in items) {
            val rawUrl = obj.optString("url").trim()
            if (rawUrl.isEmpty()) continue
            val key = canonicalStreamKey(rawUrl)
            val existing = byUrl[key]
            if (existing == null || streamRankScore(obj) > streamRankScore(existing)) {
                byUrl[key] = obj
            }
        }
        return byUrl.values.sortedWith(
            compareByDescending<JSONObject> {
                if (it.optString("url").startsWith("magnet:", ignoreCase = true)) 0 else 1
            }
                .thenByDescending { streamQualityScore(it) }
                .thenByDescending { streamHostScore(it) }
                .thenBy { it.optString("title") }
        )
    }

    private fun canonicalStreamKey(url: String): String {
        if (url.startsWith("magnet:", ignoreCase = true)) {
            val btih = Regex("xt=urn:btih:([A-Za-z0-9]+)", RegexOption.IGNORE_CASE).find(url)?.groupValues?.get(1)
            return if (btih != null) "magnet:${btih.lowercase(Locale.US)}" else url.lowercase(Locale.US)
        }
        return url.substringBefore("#").trimEnd('/').let { clean ->
            try {
                val u = URL(clean)
                val portPart = if (u.port > 0 && u.port != u.defaultPort) ":${u.port}" else ""
                val queryPart = if (!u.query.isNullOrEmpty()) "?${u.query}" else ""
                "${u.protocol.lowercase(Locale.US)}://${u.host.lowercase(Locale.US)}$portPart${u.path.trimEnd('/')}$queryPart"
            } catch (_: Throwable) {
                clean
            }
        }
    }

    private fun streamQualityScore(obj: JSONObject): Int {
        val text = "${obj.optString("name")} ${obj.optString("title")} ${obj.optString("url")}".lowercase(Locale.US)
        return when {
            text.contains("2160p") || text.contains("4k") || text.contains("uhd") -> 2160
            text.contains("1440p") || text.contains("2k") -> 1440
            text.contains("1080p") || text.contains("fhd") -> 1080
            text.contains("720p") -> 720
            text.contains("480p") -> 480
            text.contains("360p") -> 360
            else -> 0
        }
    }

    private fun streamHostScore(obj: JSONObject): Int {
        val url = obj.optString("url").lowercase(Locale.US)
        val title = obj.optString("title").lowercase(Locale.US)
        return when {
            url.startsWith("magnet:") -> -10
            url.contains("pixeldrain.") || title.contains("pixeldrain") -> 100
            url.contains("r2.dev") || url.contains("r2.cloudflarestorage.com") || title.contains("r2") -> 90
            url.contains("googleusercontent.com") || url.contains("googleapis.com") -> 85
            url.contains("workers.dev") -> 60
            url.contains("hubcloud.") || url.contains("gdflix.") || url.contains("fsl") || title.contains("fsl") -> 75
            title.contains("hls") || url.contains(".m3u8") -> 50
            title.contains("dash") || url.contains(".mpd") -> 45
            else -> 40
        }
    }

    private fun streamRankScore(obj: JSONObject): Int =
        (if (obj.optString("url").startsWith("magnet:", ignoreCase = true)) 0 else 1000) +
            streamQualityScore(obj) * 10 + streamHostScore(obj) + if (obj.has("subtitles")) 5 else 0

    private suspend fun resolveDirectData(api: MainAPI, rawData: String): String? {
        if (!rawData.startsWith("http://") && !rawData.startsWith("https://")) {
            return rawData
        }
        // Try load() first if this is a title page URL; fall back to passing it directly
        val loaded = withTimeoutOrNull(4000L) {
            safeSuspend { api.load(rawData) }
        }
        return when (loaded) {
            is MovieLoadResponse -> loaded.dataUrl
            is LiveStreamLoadResponse -> loaded.dataUrl
            is TvSeriesLoadResponse -> loaded.episodes.firstOrNull()?.data
            is AnimeLoadResponse -> loaded.episodes.values.flatten().firstOrNull()?.data
            else -> rawData
        }
    }

    private fun streamQueryVariants(title: String, imdbId: String, season: Int?, episode: Int?): List<String> {
        val clean = cleanSearchQuery(title)
        val stops = setOf("the", "of", "our", "all", "a", "an", "in", "to", "for", "and", "my", "your")
        val short = clean.split(" ").filter { it.isNotEmpty() && it !in stops }.take(3).joinToString(" ")
        val out = LinkedHashSet<String>()
        if (title.isNotBlank()) out.add(title)
        if (imdbId.isNotBlank()) out.add(imdbId)
        if (short.isNotEmpty() && short != clean) out.add(short)
        if (season != null && episode != null && clean.isNotEmpty()) {
            out.add("$clean S${"%02d".format(season)}E${"%02d".format(episode)}")
        }
        return out.take(3).toList().ifEmpty { listOf(title) }
    }

    private suspend fun searchProviderFast(
        api: MainAPI,
        title: String,
        imdbId: String,
        season: Int?,
        episode: Int?
    ): List<SearchResponse> {
        val out = CopyOnWriteArrayList<SearchResponse>()
        val variants = streamQueryVariants(title, imdbId, season, episode)
        coroutineScope {
            val jobs = variants.flatMap { q ->
                listOf(
                    async(Dispatchers.IO) { out.addAll(safeSuspend { api.search(q) }.orEmpty()) },
                    async(Dispatchers.IO) { out.addAll(safeSuspend { api.quickSearch(q) }.orEmpty()) }
                )
            }
            withTimeoutOrNull(STREAM_SEARCH_MS) { jobs.awaitAll() }
            jobs.forEach { it.cancel() }
        }
        if (out.isNotEmpty()) return out.distinctBy { it.url }
        return withTimeoutOrNull(1200L) {
            safeSuspend { api.search(title, 1)?.items }.orEmpty()
        } ?: emptyList()
    }

    private suspend fun resolveProviderForImdb(
        api: MainAPI,
        imdbId: String,
        title: String,
        year: Int?,
        season: Int?,
        episode: Int?,
        sink: CopyOnWriteArrayList<JSONObject>
    ) {
        try {
            val results = searchProviderFast(api, title, imdbId, season, episode)
            if (results.isEmpty()) {
                CsStorage.log("${api.name}: search returned 0 for '$title'")
                return
            }
            val scored = results.map { it to scoreMatch(title, it.name, year) }
                .sortedByDescending { it.second }
            val candidates = scored.take(5).filter { it.second >= 0.24 }
            if (candidates.isEmpty()) {
                val best = scored.first()
                CsStorage.log("${api.name}: no match (best='${best.first.name}' score=${"%.2f".format(best.second)})")
                return
            }

            val loads = coroutineScope {
                candidates.map { (resp, _) ->
                    async(Dispatchers.IO) {
                        val load = withTimeoutOrNull(STREAM_LOAD_MS) {
                            safeSuspend { api.load(resp.url) }
                        }
                        load?.let { resp to it }
                    }
                }.awaitAll().filterNotNull()
            }
            if (loads.isEmpty()) {
                CsStorage.log("${api.name}: ${candidates.size} candidate(s) but load() returned none")
                return
            }
            CsStorage.log("${api.name}: trying ${loads.size} candidate(s): ${loads.joinToString(" | ") { it.second.name.take(48) }}")
            val dataUrls = LinkedHashSet<String>()
            for ((_, load) in loads) {
                if (year != null && load.year != null && kotlin.math.abs(load.year!! - year) > 3) {
                    CsStorage.log("${api.name}: year mismatch '${load.name}' (${load.year} vs $year)")
                    continue
                }
                val data = if (season != null && episode != null) {
                    val eps: List<Episode> = when (load) {
                        is TvSeriesLoadResponse -> load.episodes
                        is AnimeLoadResponse -> load.episodes[DubStatus.Subbed]
                            ?: load.episodes[DubStatus.Dubbed]
                            ?: load.episodes.values.flatten()
                        else -> emptyList()
                    }
                    eps.firstOrNull { (it.season ?: 1) == season && it.episode == episode }?.data
                        ?: eps.firstOrNull { it.episode == episode }?.data
                        ?: run {
                            CsStorage.log("${api.name}: S${season}E${episode} not found in ${eps.size} ep(s) for '${load.name}'")
                            null
                        }
                } else {
                    when (load) {
                        is MovieLoadResponse -> load.dataUrl
                        is LiveStreamLoadResponse -> load.dataUrl
                        is TvSeriesLoadResponse -> load.episodes.firstOrNull()?.data
                        is AnimeLoadResponse -> load.episodes.values.flatten().firstOrNull()?.data
                        else -> {
                            CsStorage.log("${api.name}: unsupported load response ${load.javaClass.simpleName}")
                            null
                        }
                    }
                }
                if (data != null && data.isNotBlank()) dataUrls.add(data)
            }
            if (dataUrls.isEmpty()) {
                CsStorage.log("${api.name}: ${loads.size} candidate(s) -> no episode data URL")
                return
            }
            val before = sink.size
            coroutineScope {
                dataUrls.take(3).map { url ->
                    async(Dispatchers.IO) {
                        withTimeoutOrNull(STREAM_LINKS_MS) {
                            fetchLinks(api, url, STREAM_LINKS_MS)
                        } ?: emptyList()
                    }
                }.awaitAll().forEach { sink.addAll(it) }
            }
            CsStorage.log("${api.name}: ${loads.size} candidate(s) -> ${sink.size - before} stream(s)")
        } catch (t: Throwable) {
            CsStorage.log("Stream error (${api.name}): ${t.javaClass.simpleName}: ${t.message}")
        }
    }

    private suspend fun fetchLinks(
        api: MainAPI,
        dataUrl: String,
        budgetMs: Long = STREAM_LINKS_MS
    ): List<JSONObject> {
        val links = CopyOnWriteArrayList<ExtractorLink>()
        val subs = CopyOnWriteArrayList<SubtitleFile>()
        withTimeoutOrNull(budgetMs) {
            try {
                api.loadLinks(
                    data = dataUrl,
                    isCasting = false,
                    subtitleCallback = { sub ->
                        try { subs.add(sub) } catch (_: Throwable) {}
                    },
                    callback = { link ->
                        try { links.add(link) } catch (_: Throwable) {}
                    }
                )
            } catch (t: Throwable) {
                CsStorage.log("loadLinks error (${api.name}): ${t.javaClass.simpleName}: ${t.message}")
            }
        }

        val subsJson = JSONArray()
        subs.forEachIndexed { idx, sub ->
            if (sub.url.startsWith("http")) {
                subsJson.put(
                    JSONObject()
                        .put("id", "cs-sub-$idx")
                        .put("url", sub.url)
                        .put("lang", sub.lang.ifBlank { "und" })
                )
            }
        }

        val mapped = links
            .mapNotNull { link ->
                val rawUrl = link.url.trim()
                val fixedUrl = when {
                    rawUrl.startsWith("//") -> "https:$rawUrl"
                    rawUrl.startsWith("http://") || rawUrl.startsWith("https://") || rawUrl.startsWith("magnet:") -> rawUrl
                    else -> return@mapNotNull null
                }
                link to fixedUrl
            }
            .sortedByDescending { it.first.quality }

        /* a lightweight HEAD for direct links with no size in the title/URL: bounded to 2.5 s and only the top links,
           so it never holds the provider response */
        val headSizes: Map<String, Long> = coroutineScope {
            val headJobs = mapped.take(5).map { (link, fixedUrl) ->
                val parsed = parseStreamText(api, link, fixedUrl)
                async(Dispatchers.IO) {
                    val bytes = if (parsed.second == 0L && shouldHead(fixedUrl)) {
                        headContentLength(fixedUrl, linkHeaders(link))
                    } else 0L
                    fixedUrl to bytes
                }
            }
            val sizes = try {
                withTimeoutOrNull(HEAD_TIMEOUT_MS) { headJobs.awaitAll() }?.toMap()
            } catch (_: Throwable) {
                null
            } ?: emptyMap()
            headJobs.forEach { it.cancel() }
            sizes
        }

        return mapped.map { (link, fixedUrl) ->
            val qLabel = qualityLabel(link.quality)
            val kindLabel = when {
                fixedUrl.startsWith("magnet:") -> "P2P"
                link.type == ExtractorLinkType.M3U8 -> "HLS"
                link.type == ExtractorLinkType.DASH -> "DASH"
                else -> "HTTP"
            }
            val (tags, parsedSize) = parseStreamText(api, link, fixedUrl)
            val finalSize = if (parsedSize > 0L) parsedSize else headSizes[fixedUrl] ?: 0L
            val sizeText = if (finalSize > 0L) formatSize(finalSize) else ""
            val detail = buildString {
                if (tags.isNotEmpty()) append(tags)
                if (sizeText.isNotEmpty()) append(if (isEmpty()) "" else " ").append(sizeText)
            }.trim()
            val name = buildString {
                append(api.name)
                if (qLabel.isNotEmpty()) append("\n").append(qLabel)
            }
            val title = buildString {
                append(link.name.ifBlank { link.source.ifBlank { api.name } })
                append(" · ").append(kindLabel)
                if (qLabel.isNotEmpty()) append(" · ").append(qLabel)
                if (detail.isNotEmpty()) append(" · ").append(detail)
            }
            val obj = JSONObject()
                .put("name", name)
                .put("title", title)
                .put("url", fixedUrl)

            if (subsJson.length() > 0 && !fixedUrl.startsWith("magnet:")) {
                obj.put("subtitles", subsJson)
            }

            if (!fixedUrl.startsWith("magnet:")) {
                val reqHeaders = linkHeaders(link)
                val hints = JSONObject().put("notWebReady", true)
                if (detail.isNotEmpty()) hints.put("filename", detail)
                if (finalSize > 0L) hints.put("videoSize", finalSize)
                if (reqHeaders.isNotEmpty()) {
                    val reqJson = JSONObject()
                    for ((k, v) in reqHeaders) reqJson.put(k, v)
                    hints.put("proxyHeaders", JSONObject().put("request", reqJson))
                }
                obj.put("behaviorHints", hints)
            }
            obj
        }
    }

    private fun linkHeaders(link: ExtractorLink): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        if (link.referer.isNotBlank()) out["Referer"] = link.referer
        for ((k, v) in link.headers) if (k.isNotBlank() && v.isNotBlank()) out[k] = v
        return out
    }

    private fun decodeUrlText(s: String): String = try {
        URLDecoder.decode(s, "UTF-8")
    } catch (_: Throwable) {
        s
    }

    private fun parseStreamText(api: MainAPI, link: ExtractorLink, url: String): Pair<String, Long> {
        val raw = buildString {
            append(link.name).append(' ').append(link.source).append(' ').append(api.name).append(' ')
            append(decodeUrlText(url)).append(' ')
            if (link.referer.isNotBlank()) append(decodeUrlText(link.referer))
        }
        val tokens = LinkedHashSet<String>()
        var sizeBytes = 0L
        for (m in STREAM_TAG_RX.findAll(raw)) {
            val canonical = canonicalTag(m.value)
            if (canonical != null) tokens.add(canonical)
            val sz = parseSizeBytes(m.value)
            if (sz > 0L && sizeBytes == 0L) sizeBytes = sz
        }
        return tokens.joinToString(" ") to sizeBytes
    }

    private fun canonicalTag(raw: String): String? {
        val t = raw.lowercase(Locale.US).replace(' ', '-')
        return when (t) {
            "4k", "uhd" -> "4K"
            "2k" -> "1440p"
            "fhd" -> "1080p"
            "hdr10+" -> "HDR10+"
            "hdr10plus" -> "HDR10+"
            "hdr10" -> "HDR10"
            "dolby-vision", "dovi", "dv" -> "DV"
            "dts:x" -> "DTS:X"
            "dts-hd" -> "DTS-HD"
            "truehd" -> "TrueHD"
            "atmos" -> "Atmos"
            "x265", "h265", "h.265", "hevc" -> "HEVC"
            "x264", "h264", "h.264", "avc" -> "H264"
            "eac3", "e-ac-3", "dd+", "ddp", "dolby-digital-plus" -> "DD+"
            "dual-audio", "multi-audio", "multi" -> "Dual Audio"
            else -> if (parseSizeBytes(raw) > 0L) null else raw
        }
    }

    private fun parseSizeBytes(s: String): Long {
        val m = SIZE_RX.find(s.trim()) ?: return 0L
        val v = m.groupValues[1].replace(',', '.').toDoubleOrNull() ?: return 0L
        val unit = m.groupValues[2].lowercase(Locale.US)
        return (v * if (unit.startsWith("g")) 1024.0 * 1024 * 1024 else 1024.0 * 1024).toLong()
    }

    private fun formatSize(bytes: Long): String =
        if (bytes >= 1024L * 1024L * 1024L) String.format(Locale.US, "%.1f GB", bytes / (1024.0 * 1024 * 1024))
        else String.format(Locale.US, "%.0f MB", bytes / (1024.0 * 1024))

    private fun shouldHead(url: String): Boolean {
        val lower = url.lowercase(Locale.US)
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) return false
        val path = lower.substringBefore("?").substringBefore("#")
        return !path.endsWith(".m3u8") && !path.endsWith(".mpd") && !path.endsWith(".m3u")
    }

    private suspend fun headContentLength(url: String, headers: Map<String, String>): Long =
        withTimeoutOrNull(HEAD_TIMEOUT_MS) {
            var cur = url
            var result = 0L
            repeat(3) {
                val conn = (URL(cur).openConnection() as HttpURLConnection).apply {
                    requestMethod = "HEAD"
                    connectTimeout = 1200
                    readTimeout = 1200
                    instanceFollowRedirects = false
                    setRequestProperty("User-Agent", headers["User-Agent"] ?: HEAD_UA)
                    for ((k, v) in headers) {
                        if (!k.equals("Range", ignoreCase = true) && !k.equals("Host", ignoreCase = true)) {
                            setRequestProperty(k, v)
                        }
                    }
                }
                try {
                    val code = conn.responseCode
                    if (code in 300..399) {
                        val loc = conn.getHeaderField("Location")
                        if (loc.isNullOrBlank()) return@repeat
                        cur = URL(URL(cur), loc).toString()
                    } else {
                        if (code in 200..299) result = conn.contentLengthLong
                        return@repeat
                    }
                } catch (_: Throwable) {
                    return@repeat
                } finally {
                    try { conn.disconnect() } catch (_: Throwable) {}
                }
            }
            if (result > 0L) result else 0L
        } ?: 0L

    private fun searchToMeta(api: MainAPI, item: SearchResponse): JSONObject {
        val stType = when (item.type) {
            TvType.TvSeries, TvType.Anime, TvType.Cartoon, TvType.AsianDrama, TvType.OVA -> "series"
            else -> "movie"
        }
        return JSONObject()
            .put("id", "cs:${enc(api.name)}:${enc(item.url)}")
            .put("type", stType)
            .put("name", item.name)
            .put("poster", item.posterUrl ?: JSONObject.NULL)
    }

    private fun loadToMeta(api: MainAPI, id: String, type: String, load: LoadResponse): JSONObject {
        val m = JSONObject()
            .put("id", id)
            .put("type", type)
            .put("name", load.name)
            .put("poster", load.posterUrl ?: JSONObject.NULL)
            .put("background", load.backgroundPosterUrl ?: load.posterUrl ?: JSONObject.NULL)
            .put("description", load.plot ?: "")
        load.year?.let { m.put("releaseInfo", it.toString()) }
        load.duration?.let { m.put("runtime", "$it min") }
        load.tags?.let { tags ->
            val g = JSONArray()
            tags.forEach { g.put(it) }
            m.put("genres", g)
        }
        val videos = JSONArray()
        when (load) {
            is TvSeriesLoadResponse -> {
                load.episodes.forEachIndexed { idx, ep ->
                    videos.put(
                        JSONObject()
                            .put("id", "cs:${enc(api.name)}:${enc(ep.data)}")
                            .put("title", ep.name ?: "Episode ${ep.episode ?: (idx + 1)}")
                            .put("season", ep.season ?: 1)
                            .put("episode", ep.episode ?: (idx + 1))
                            .put("thumbnail", ep.posterUrl ?: load.posterUrl ?: JSONObject.NULL)
                            .put("overview", ep.description ?: "")
                    )
                }
            }
            is AnimeLoadResponse -> {
                val list = load.episodes[DubStatus.Subbed]
                    ?: load.episodes[DubStatus.Dubbed]
                    ?: load.episodes.values.flatten()
                list.forEachIndexed { idx, ep ->
                    videos.put(
                        JSONObject()
                            .put("id", "cs:${enc(api.name)}:${enc(ep.data)}")
                            .put("title", ep.name ?: "Episode ${ep.episode ?: (idx + 1)}")
                            .put("season", ep.season ?: 1)
                            .put("episode", ep.episode ?: (idx + 1))
                            .put("thumbnail", ep.posterUrl ?: load.posterUrl ?: JSONObject.NULL)
                            .put("overview", ep.description ?: "")
                    )
                }
            }
            else -> {}
        }
        if (videos.length() > 0) m.put("videos", videos)
        return m
    }

    private fun fetchCinemeta(type: String, imdbId: String): CinemetaMeta? {
        val key = "$type:$imdbId"
        val now = System.currentTimeMillis()
        cinemetaCache[key]?.let { if (now - it.ts < 6 * 3600_000L) return it }
        return try {
            val url = "https://v3-cinemeta.strem.io/meta/$type/$imdbId.json"
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 4000
                readTimeout = 4000
                setRequestProperty("User-Agent", "OriginCloudStream/1.0")
            }
            try {
                if (conn.responseCode !in 200..299) return null
                val text = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val meta = JSONObject(text).optJSONObject("meta") ?: return null
                val name = meta.optString("name").trim()
                if (name.isEmpty()) return null
                val yearStr = meta.optString("year").ifBlank { meta.optString("releaseInfo") }
                val year = Regex("""\b(19|20)\d{2}\b""").find(yearStr)?.value?.toIntOrNull()
                val res = CinemetaMeta(name, year, now)
                cinemetaCache[key] = res
                res
            } finally {
                conn.disconnect()
            }
        } catch (_: Throwable) {
            null
        }
    }

    private val NOISE_WORDS = setOf(
        "download", "watch", "online", "free", "full", "movie", "movies", "series", "show", "hd",
        "4k", "2160p", "1080p", "720p", "480p", "360p", "uhd", "fhd", "web", "dl", "webdl",
        "webrip", "bluray", "brrip", "bdrip", "dvdrip", "hdrip", "camrip", "hevc", "x264", "x265",
        "10bit", "dual", "audio", "multi", "hindi", "english", "tamil", "telugu", "malayalam",
        "kannada", "bengali", "punjabi", "dubbed", "subbed", "esub", "esubs", "hq", "org"
    )

    private fun scoreMatch(query: String, candidate: String, year: Int? = null): Double {
        val a = normalize(query)
        val bRaw = normalize(candidate)
        if (a.isEmpty() || bRaw.isEmpty()) return 0.0
        if (a == bRaw) return 1.0

        val qTokens = a.split(" ").filter { it.isNotEmpty() }
        val cTokensRaw = bRaw.split(" ").filter { it.isNotEmpty() }
        val cTokensClean = cTokensRaw.filter {
            it !in NOISE_WORDS && !Regex("""^s\d{1,2}(e\d{1,2})?$""").matches(it) && !Regex("""^(19|20)\d{2}$""").matches(it)
        }.ifEmpty { cTokensRaw }
        val b = cTokensClean.joinToString(" ")

        if (a == b) {
            return if (year != null && bRaw.contains(year.toString())) 0.99 else 0.96
        }
        val qSet = qTokens.toSet()
        val cSet = cTokensClean.toSet()
        val overlap = qSet.intersect(cSet).size.toDouble()
        val recall = overlap / qSet.size
        var score = when {
            " $b ".contains(" $a ") -> 0.90
            b.startsWith(a) || a.startsWith(b) -> 0.86
            else -> recall * 0.85
        }
        /* stopword-aware distinct-token overlap catches shortened or reworded titles */
        val stops = setOf("the", "of", "our", "all", "a", "an", "in", "to", "for", "and", "my", "your", "is", "on", "at", "by")
        val qDistinct = qSet.filter { it !in stops }.ifEmpty { qSet }
        val cDistinct = cSet.filter { it !in stops }.ifEmpty { cSet }
        val dOverlap = qDistinct.intersect(cDistinct).size.toDouble()
        if (dOverlap > 0) {
            val dRecall = dOverlap / qDistinct.size
            val dJaccard = dOverlap / maxOf(1, minOf(qDistinct.size, cDistinct.size))
            score = maxOf(score, dRecall * 0.85, dJaccard * 0.72)
        }
        // Small penalty for unrelated extra non-noise words (so "Avatar" prefers "Avatar" over "Avatar: The Way of Water")
        val extra = (cSet - qSet).size
        if (extra > 0 && score < 0.96) {
            score -= minOf(0.25, extra * 0.04)
        }
        if (year != null && bRaw.contains(year.toString())) {
            score += 0.08
        }
        return score.coerceIn(0.0, 1.0)
    }

    private fun normalize(s: String): String =
        s.lowercase(Locale.US)
            .replace(Regex("""[^\p{L}\p{N} ]+"""), " ")
            .replace(Regex("\\s+"), " ")
            .trim()

    private fun qualityLabel(q: Int): String = when {
        q >= Qualities.P2160.value -> "4K"
        q >= Qualities.P1440.value -> "1440p"
        q >= Qualities.P1080.value -> "1080p"
        q >= Qualities.P720.value -> "720p"
        q >= Qualities.P480.value -> "480p"
        q >= Qualities.P360.value -> "360p"
        else -> ""
    }

    private fun readAsciiLine(ins: java.io.InputStream): String? {
        val sb = StringBuilder()
        while (true) {
            val b = ins.read()
            if (b == -1) return if (sb.isEmpty()) null else sb.toString()
            if (b == '\n'.code) break
            if (b != '\r'.code) sb.append(b.toChar())
        }
        return sb.toString()
    }

    private fun handleCsAdmin(method: String, path: String, reqBody: String): Pair<Int, String> {
        val json = try {
            if (reqBody.isNotBlank()) JSONObject(reqBody) else JSONObject()
        } catch (_: Throwable) {
            JSONObject()
        }
        return when {
            path == "/cs/repos" && method == "GET" -> {
                val arr = JSONArray()
                for (r in manager.getRepos()) {
                    arr.put(
                        JSONObject()
                            .put("url", r.url)
                            .put("name", r.name)
                            .put("description", r.description)
                            .put("iconUrl", r.iconUrl)
                            .put("pluginCount", r.pluginCount)
                            .put("lastError", r.lastError)
                    )
                }
                200 to JSONObject().put("repos", arr).toString()
            }
            path == "/cs/plugins" && method == "GET" -> {
                val loaded = manager.getLoadedInfos()
                val arr = JSONArray()
                for (p in manager.getInstalled()) {
                    val li = loaded[p.internalName]
                    val types = JSONArray()
                    p.tvTypes.forEach { types.put(it) }
                    val provs = JSONArray()
                    li?.providerNames?.forEach { provs.put(it) }
                    arr.put(
                        JSONObject()
                            .put("internalName", p.internalName)
                            .put("name", p.name)
                            .put("repoUrl", p.repoUrl)
                            .put("downloadUrl", p.downloadUrl)
                            .put("version", p.version)
                            .put("enabled", p.enabled)
                            .put("language", p.language)
                            .put("tvTypes", types)
                            .put("description", p.description)
                            .put("loaded", li?.loaded ?: false)
                            .put("providers", provs)
                            .put("error", li?.error ?: "")
                    )
                }
                200 to JSONObject().put("plugins", arr).toString()
            }
            path == "/cs/available" && method == "GET" -> {
                val arr = JSONArray()
                for (p in manager.getAllRemotePlugins()) {
                    val types = JSONArray()
                    p.tvTypes.forEach { types.put(it) }
                    val authors = JSONArray()
                    p.authors.forEach { authors.put(it) }
                    arr.put(
                        JSONObject()
                            .put("repoUrl", p.repoUrl)
                            .put("repoName", p.repoName)
                            .put("internalName", p.internalName)
                            .put("name", p.name)
                            .put("url", p.url)
                            .put("version", p.version)
                            .put("apiVersion", p.apiVersion)
                            .put("status", p.status)
                            .put("authors", authors)
                            .put("description", p.description)
                            .put("tvTypes", types)
                            .put("language", p.language)
                            .put("iconUrl", p.iconUrl)
                            .put("fileSize", p.fileSize)
                            .put("fileHash", p.fileHash)
                    )
                }
                200 to JSONObject().put("plugins", arr).toString()
            }
            path == "/cs/repos/add" && method == "POST" -> {
                val url = json.optString("url").trim()
                if (url.isEmpty()) return 400 to """{"error":"Missing url"}"""
                val res = runBlocking { manager.addRepo(url) }
                if (res.isSuccess) {
                    val r = res.getOrThrow()
                    200 to JSONObject()
                        .put("ok", true)
                        .put("repo", JSONObject().put("url", r.url).put("name", r.name).put("pluginCount", r.pluginCount))
                        .toString()
                } else {
                    400 to JSONObject().put("ok", false).put("error", res.exceptionOrNull()?.message ?: "Failed").toString()
                }
            }
            path == "/cs/repos/remove" && method == "POST" -> {
                val url = json.optString("url").trim()
                if (url.isEmpty()) return 400 to """{"error":"Missing url"}"""
                manager.removeRepo(url)
                200 to """{"ok":true}"""
            }
            path == "/cs/repos/refresh" && method == "POST" -> {
                runBlocking { manager.refreshAllRepos() }
                200 to """{"ok":true}"""
            }
            path == "/cs/plugins/install" && method == "POST" -> {
                val pObj = json.optJSONObject("plugin") ?: json
                val url = pObj.optString("url").trim()
                val internalName = pObj.optString("internalName").trim()
                if (url.isEmpty() || internalName.isEmpty()) {
                    return 400 to """{"error":"Missing plugin url or internalName"}"""
                }
                val tvTypes = mutableListOf<String>()
                val tArr = pObj.optJSONArray("tvTypes")
                if (tArr != null) for (i in 0 until tArr.length()) tvTypes.add(tArr.optString(i))
                val authors = mutableListOf<String>()
                val aArr = pObj.optJSONArray("authors")
                if (aArr != null) for (i in 0 until aArr.length()) authors.add(aArr.optString(i))
                val remote = CsRemotePlugin(
                    repoUrl = pObj.optString("repoUrl"),
                    repoName = pObj.optString("repoName"),
                    internalName = internalName,
                    name = pObj.optString("name", internalName),
                    url = url,
                    version = pObj.optInt("version", 1),
                    apiVersion = pObj.optInt("apiVersion", 1),
                    status = pObj.optInt("status", 1),
                    authors = authors,
                    description = pObj.optString("description"),
                    tvTypes = tvTypes,
                    language = pObj.optString("language"),
                    iconUrl = pObj.optString("iconUrl"),
                    fileSize = pObj.optLong("fileSize", 0L),
                    fileHash = pObj.optString("fileHash")
                )
                val res = runBlocking { manager.installOrUpdate(remote) }
                if (res.isSuccess) {
                    val inst = res.getOrThrow()
                    200 to JSONObject()
                        .put("ok", true)
                        .put("internalName", inst.internalName)
                        .put("name", inst.name)
                        .toString()
                } else {
                    400 to JSONObject().put("ok", false).put("error", res.exceptionOrNull()?.message ?: "Install failed").toString()
                }
            }
            path == "/cs/plugins/toggle" && method == "POST" -> {
                val id = json.optString("internalName").trim()
                val enabled = json.optBoolean("enabled", true)
                if (id.isEmpty()) return 400 to """{"error":"Missing internalName"}"""
                val ok = manager.setPluginEnabled(id, enabled)
                200 to JSONObject().put("ok", ok).put("enabled", enabled).toString()
            }
            path == "/cs/plugins/remove" && method == "POST" -> {
                val id = json.optString("internalName").trim()
                if (id.isEmpty()) return 400 to """{"error":"Missing internalName"}"""
                manager.uninstallPlugin(id)
                200 to """{"ok":true}"""
            }
            else -> 404 to """{"error":"unknown cs endpoint"}"""
        }
    }

    private fun parseExtra(raw: String): Map<String, String> {
        val out = mutableMapOf<String, String>()
        for (pair in raw.split("&")) {
            val eq = pair.indexOf('=')
            if (eq > 0) {
                out[dec(pair.substring(0, eq))] = dec(pair.substring(eq + 1))
            }
        }
        return out
    }

    private fun parseCsId(id: String): Pair<String, String>? {
        val rest = id.removePrefix("cs:")
        val sep = rest.indexOf(':')
        if (sep <= 0) return null
        return dec(rest.substring(0, sep)) to dec(rest.substring(sep + 1))
    }

    private fun enc(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
    private fun dec(s: String): String = try {
        URLDecoder.decode(s, "UTF-8")
    } catch (_: Throwable) {
        s
    }
}
