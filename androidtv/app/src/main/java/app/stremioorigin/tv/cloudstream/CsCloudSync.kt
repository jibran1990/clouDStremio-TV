package app.stremioorigin.tv.cloudstream

import android.content.Context
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import java.util.zip.GZIPOutputStream

/**
 * Syncs CloudStream repositories, installed .cs3 extension records (including enabled/disabled
 * states), and per-extension settings (cs3_plugin_datastore) across clouDStremio devices via a
 * single hidden libraryItem entry ("cloudstremio:sync") in the user's Stremio account.
 *
 * The Stremio authKey is kept strictly in memory (never persisted or logged).
 */
object CsCloudSync {
    private const val STREMIO_API = "https://api.strem.io"
    private const val SYNC_DOC_ID = "cloudstremio:sync"
    private const val PREFS_STATE = "origin_cloudstream_sync"
    private const val KEY_LOCAL_TS = "local_ts"
    private const val KEY_LAST_SYNC_LABEL = "last_sync_label"
    private const val PLUGIN_DATASTORE = "cs3_plugin_datastore"

    private val scheduler = Executors.newSingleThreadScheduledExecutor()

    @Volatile
    private var appContext: Context? = null

    @Volatile
    private var manager: CsPluginManager? = null

    @Volatile
    private var authKey: String = ""

    @Volatile
    private var pendingPush: ScheduledFuture<*>? = null

    @Volatile
    private var applyingRemote: Boolean = false

    @JvmStatic
    var lastStatus: String = "Not synced yet"
        private set

    fun init(ctx: Context, mgr: CsPluginManager) {
        appContext = ctx.applicationContext ?: ctx
        manager = mgr
        com.lagradost.cloudstream3.CloudStreamApp.onDataChanged = { markLocalChanged() }
        val savedLabel = appContext?.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE)
            ?.getString(KEY_LAST_SYNC_LABEL, "") ?: ""
        if (savedLabel.isNotEmpty()) {
            lastStatus = "Last sync: $savedLabel"
        }
    }

    @JvmStatic
    fun isSignedIn(): Boolean = authKey.isNotEmpty()

    @JvmStatic
    fun setAuthKey(key: String?) {
        val clean = key?.trim().orEmpty()
        val prev = authKey
        authKey = clean
        if (clean.isEmpty()) {
            if (prev.isNotEmpty()) lastStatus = "Signed out (local only)"
            return
        }
        if (clean != prev) {
            CsStorage.log("Cloud sync: Stremio account connected, checking remote settings…")
            scheduler.execute {
                try {
                    syncNowBlocking()
                } catch (t: Throwable) {
                    CsStorage.log("Cloud sync startup error: ${t.message}")
                }
            }
        }
    }

    fun markLocalChanged() {
        if (applyingRemote) return
        val ctx = appContext ?: return
        val now = System.currentTimeMillis()
        ctx.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE)
            .edit().putLong(KEY_LOCAL_TS, now).apply()
        schedulePush()
    }

    private fun schedulePush() {
        if (authKey.isEmpty() || applyingRemote) return
        pendingPush?.cancel(false)
        pendingPush = scheduler.schedule({
            try {
                pushBlocking()
            } catch (t: Throwable) {
                CsStorage.log("Cloud sync auto-push failed: ${t.message}")
            }
        }, 2500L, TimeUnit.MILLISECONDS)
    }

    suspend fun syncNow(): Result<String> = withContext(Dispatchers.IO) {
        try {
            Result.success(syncNowBlocking())
        } catch (t: Throwable) {
            lastStatus = "Sync failed: ${t.message}"
            Result.failure(t)
        }
    }

    suspend fun pushNow(): Result<String> = withContext(Dispatchers.IO) {
        try {
            Result.success(pushBlocking())
        } catch (t: Throwable) {
            lastStatus = "Push failed: ${t.message}"
            Result.failure(t)
        }
    }

    suspend fun pullNow(): Result<String> = withContext(Dispatchers.IO) {
        try {
            Result.success(pullBlocking(force = true))
        } catch (t: Throwable) {
            lastStatus = "Pull failed: ${t.message}"
            Result.failure(t)
        }
    }

    private fun syncNowBlocking(): String {
        val ctx = appContext ?: return "Cloud sync unavailable"
        if (authKey.isEmpty()) return "Sign in to Stremio first"
        val remote = fetchRemoteSnapshot()
        val localTs = ctx.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE)
            .getLong(KEY_LOCAL_TS, 0L)

        return if (remote == null) {
            if (hasLocalData()) pushBlocking()
            else {
                lastStatus = "Up to date (nothing saved yet)"
                lastStatus
            }
        } else {
            val remoteTs = remote.optLong("ts", 0L)
            if (remoteTs > localTs) {
                applySnapshot(remote)
            } else if (localTs > remoteTs) {
                pushBlocking()
            } else {
                recordSynced("Up to date")
            }
        }
    }

    private fun pullBlocking(force: Boolean): String {
        val ctx = appContext ?: return "Cloud sync unavailable"
        if (authKey.isEmpty()) return "Sign in to Stremio first"
        val remote = fetchRemoteSnapshot() ?: return "No CloudStream backup found in Stremio account"
        val localTs = ctx.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE)
            .getLong(KEY_LOCAL_TS, 0L)
        if (!force && remote.optLong("ts", 0L) <= localTs) {
            return recordSynced("Up to date")
        }
        return applySnapshot(remote)
    }

    private fun pushBlocking(): String {
        val ctx = appContext ?: return "Cloud sync unavailable"
        val mgr = manager ?: return "Cloud sync unavailable"
        val ak = authKey
        if (ak.isEmpty()) return "Sign in to Stremio first"

        val now = System.currentTimeMillis()
        val snap = buildSnapshot(ctx, mgr, now)
        val encoded = gzipBase64(snap.toString())
        val iso = isoNow()

        val stateObj = JSONObject()
            .put("lastWatched", iso)
            .put("timeWatched", 0)
            .put("timeOffset", 0)
            .put("overallTimeWatched", 0)
            .put("timesWatched", 0)
            .put("flaggedWatched", 0)
            .put("duration", 0)
            .put("video_id", "")
            .put("watched", "")
            .put("noNotif", true)

        val item = JSONObject()
            .put("_id", SYNC_DOC_ID)
            .put("name", encoded)
            .put("type", "other")
            .put("removed", true)
            .put("temp", false)
            .put("_ctime", iso)
            .put("_mtime", iso)
            .put("state", stateObj)

        val body = JSONObject()
            .put("authKey", ak)
            .put("collection", "libraryItem")
            .put("changes", JSONArray().put(item))

        val resp = postJson("$STREMIO_API/api/datastorePut", body.toString())
        val ok = JSONObject(resp).optJSONObject("result")?.optBoolean("success", true) ?: true
        if (!ok) throw IllegalStateException("Stremio rejected datastorePut")

        ctx.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE)
            .edit().putLong(KEY_LOCAL_TS, now).apply()

        val rCount = mgr.getRepos().size
        val pCount = mgr.getInstalled().size
        val msg = "Pushed $rCount repo(s), $pCount extension(s)"
        CsStorage.log("Cloud sync: $msg")
        return recordSynced(msg)
    }

    private fun fetchRemoteSnapshot(): JSONObject? {
        val ak = authKey
        if (ak.isEmpty()) return null
        val body = JSONObject()
            .put("authKey", ak)
            .put("collection", "libraryItem")
            .put("ids", JSONArray().put(SYNC_DOC_ID))
            .put("all", false)

        val resp = postJson("$STREMIO_API/api/datastoreGet", body.toString())
        val arr = JSONObject(resp).optJSONArray("result") ?: return null
        if (arr.length() == 0) return null
        val item = arr.optJSONObject(0) ?: return null
        val encoded = item.optString("name").trim()
        if (encoded.isEmpty()) return null
        return try {
            val json = gunzipBase64(encoded)
            JSONObject(json)
        } catch (t: Throwable) {
            CsStorage.log("Cloud sync: failed decoding remote snapshot: ${t.message}")
            null
        }
    }

    private fun buildSnapshot(ctx: Context, mgr: CsPluginManager, ts: Long): JSONObject {
        val reposArr = JSONArray()
        for (r in mgr.getRepos()) {
            reposArr.put(
                JSONObject()
                    .put("url", r.url)
                    .put("name", r.name)
                    .put("description", r.description)
                    .put("iconUrl", r.iconUrl)
            )
        }

        val instArr = JSONArray()
        for (p in mgr.getInstalled()) {
            val types = JSONArray()
            p.tvTypes.forEach { types.put(it) }
            instArr.put(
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
                    .put("fileHash", p.fileHash)
            )
        }

        val settingsObj = JSONObject()
        val prefs = ctx.getSharedPreferences(PLUGIN_DATASTORE, Context.MODE_PRIVATE)
        for ((k, v) in prefs.all) {
            if (v is String) settingsObj.put(k, v)
        }

        return JSONObject()
            .put("v", 1)
            .put("ts", ts)
            .put("repos", reposArr)
            .put("installed", instArr)
            .put("extSettings", settingsObj)
    }

    private fun applySnapshot(snap: JSONObject): String {
        val ctx = appContext ?: return "Cloud sync unavailable"
        val mgr = manager ?: return "Cloud sync unavailable"
        applyingRemote = true
        try {
            // 1. Restore repos
            val reposList = mutableListOf<CsRepo>()
            val reposArr = snap.optJSONArray("repos") ?: JSONArray()
            for (i in 0 until reposArr.length()) {
                val o = reposArr.optJSONObject(i) ?: continue
                val url = o.optString("url").trim()
                if (url.isEmpty()) continue
                reposList.add(
                    CsRepo(
                        url = url,
                        name = o.optString("name"),
                        description = o.optString("description"),
                        iconUrl = o.optString("iconUrl")
                    )
                )
            }
            if (reposList.isNotEmpty()) {
                mgr.replaceReposFromSync(reposList)
            }

            // 2. Restore per-extension settings (cs3_plugin_datastore)
            val extSettings = snap.optJSONObject("extSettings")
            if (extSettings != null) {
                val ed = ctx.getSharedPreferences(PLUGIN_DATASTORE, Context.MODE_PRIVATE).edit()
                val keys = extSettings.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val v = extSettings.optString(k, "")
                    if (v.isNotEmpty()) ed.putString(k, v)
                }
                ed.apply()
            }

            // 3. Install missing / update older / apply enabled flags for synced extensions
            val instArr = snap.optJSONArray("installed") ?: JSONArray()
            var syncedExt = 0
            var installedNew = 0
            for (i in 0 until instArr.length()) {
                val o = instArr.optJSONObject(i) ?: continue
                val internalName = o.optString("internalName").trim()
                val dlUrl = o.optString("downloadUrl").trim()
                if (internalName.isEmpty() || dlUrl.isEmpty()) continue
                val wantEnabled = o.optBoolean("enabled", true)
                val wantVersion = o.optInt("version", 1)
                val types = mutableListOf<String>()
                o.optJSONArray("tvTypes")?.let { arr ->
                    for (j in 0 until arr.length()) types.add(arr.optString(j))
                }
                val remote = CsRemotePlugin(
                    repoUrl = o.optString("repoUrl"),
                    repoName = "",
                    internalName = internalName,
                    name = o.optString("name", internalName),
                    url = dlUrl,
                    version = wantVersion,
                    apiVersion = 1,
                    status = 1,
                    authors = emptyList(),
                    description = o.optString("description"),
                    tvTypes = types,
                    language = o.optString("language"),
                    iconUrl = "",
                    fileSize = 0L,
                    fileHash = o.optString("fileHash")
                )
                val local = mgr.getInstalled().firstOrNull { it.internalName == internalName }
                if (local == null || local.version < wantVersion) {
                    val ok = mgr.installFromSyncBlocking(remote, wantEnabled)
                    if (ok) {
                        installedNew++
                        syncedExt++
                    }
                } else {
                    if (local.enabled != wantEnabled) {
                        mgr.setPluginEnabled(internalName, wantEnabled)
                    }
                    syncedExt++
                }
            }

            val remoteTs = snap.optLong("ts", System.currentTimeMillis())
            ctx.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE)
                .edit().putLong(KEY_LOCAL_TS, remoteTs).apply()

            val msg = "Pulled ${reposList.size} repo(s), $syncedExt ext(s)" +
                if (installedNew > 0) " ($installedNew new)" else ""
            CsStorage.log("Cloud sync: $msg")
            CloudStreamBridge.markDirty()
            return recordSynced(msg)
        } finally {
            applyingRemote = false
        }
    }

    private fun hasLocalData(): Boolean {
        val mgr = manager ?: return false
        return mgr.getRepos().isNotEmpty() || mgr.getInstalled().isNotEmpty()
    }

    private fun recordSynced(detail: String): String {
        val label = SimpleDateFormat("HH:mm", Locale.US).format(Date())
        appContext?.getSharedPreferences(PREFS_STATE, Context.MODE_PRIVATE)
            ?.edit()?.putString(KEY_LAST_SYNC_LABEL, "$label ($detail)")?.apply()
        lastStatus = "Last sync: $label · $detail"
        return lastStatus
    }

    private fun isoNow(): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        fmt.timeZone = TimeZone.getTimeZone("UTC")
        return fmt.format(Date())
    }

    private fun postJson(url: String, jsonBody: String): String {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 12000
            readTimeout = 20000
            doOutput = true
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            setRequestProperty("User-Agent", "clouDStremio-TV/1.2.1 (Android TV)")
        }
        try {
            val payload = jsonBody.toByteArray(Charsets.UTF_8)
            conn.outputStream.use { it.write(payload) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else (conn.errorStream ?: conn.inputStream)
            val text = stream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            if (code !in 200..299) throw IllegalStateException("HTTP $code")
            return text
        } finally {
            conn.disconnect()
        }
    }

    private fun gzipBase64(text: String): String {
        val bos = ByteArrayOutputStream()
        GZIPOutputStream(bos).use { it.write(text.toByteArray(Charsets.UTF_8)) }
        return Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP)
    }

    private fun gunzipBase64(encoded: String): String {
        val compressed = Base64.decode(encoded, Base64.DEFAULT)
        GZIPInputStream(ByteArrayInputStream(compressed)).use { gis ->
            return gis.bufferedReader(Charsets.UTF_8).use { it.readText() }
        }
    }
}
