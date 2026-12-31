package app.stremioorigin.tv.cloudstream

import android.content.Context
import android.content.Intent
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Process-wide coordinator bridging Origin's native C core (via MainActivity static methods)
 * to the embedded CloudStream (.cs3) plugin runtime and local Stremio addon server.
 */
object CloudStreamBridge {
    @Volatile
    private var manager: CsPluginManager? = null

    @Volatile
    private var server: CsStremioServer? = null

    private val dirty = AtomicBoolean(false)
    private val initExec = Executors.newSingleThreadExecutor()

    @JvmStatic
    fun init(context: Context) {
        if (manager != null) return
        val appCtx = context.applicationContext ?: context
        val mgr = CsPluginManager(appCtx)
        val srv = CsStremioServer(mgr)
        mgr.onChanged = {
            dirty.set(true)
            srv.invalidateCache()
        }
        CsCloudSync.init(appCtx, mgr)
        manager = mgr
        server = srv
        srv.start()
        initExec.execute {
            try {
                mgr.loadAllEnabled()
                dirty.set(true)
            } catch (t: Throwable) {
                CsStorage.log("Startup plugin load failed: ${t.message}")
            }
        }
    }

    @JvmStatic
    fun stop() {
        server?.stop()
    }

    fun getManager(): CsPluginManager? = manager
    fun getServer(): CsStremioServer? = server

    @JvmStatic
    fun markDirty() {
        dirty.set(true)
    }

    @JvmStatic
    fun port(): Int = server?.port ?: 0

    @JvmStatic
    fun takeDirty(): Boolean = dirty.getAndSet(false)

    @JvmStatic
    fun summary(): String {
        val m = manager ?: return "CloudStream engine starting…"
        val inst = m.getInstalled()
        val enabled = inst.count { it.enabled }
        val provs = m.getActiveProviders().size
        return if (inst.isEmpty()) {
            "Add repositories and install .cs3 extensions"
        } else {
            "$enabled/${inst.size} enabled · $provs provider(s)"
        }
    }

    @JvmStatic
    fun setAuthKey(key: String?) {
        CsCloudSync.setAuthKey(key)
    }

    @JvmStatic
    fun isPluginClassName(className: String?): Boolean {
        if (className.isNullOrEmpty()) return false
        return manager?.isPluginClassName(className) ?: false
    }

    @JvmStatic
    fun logCrash(msg: String) {
        CsStorage.log(msg)
    }

    @JvmStatic
    fun openUi(context: Context) {
        val intent = Intent(context, CloudStreamActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }
}
