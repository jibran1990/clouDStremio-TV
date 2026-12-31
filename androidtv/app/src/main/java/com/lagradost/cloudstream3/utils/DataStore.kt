package com.lagradost.cloudstream3.utils

import android.content.Context
import android.content.SharedPreferences
import com.lagradost.cloudstream3.CloudStreamApp

const val DOWNLOAD_HEADER_CACHE = "download_header_cache"
const val DOWNLOAD_HEADER_CACHE_BACKUP = "BACKUP_download_header_cache"
const val DOWNLOAD_EPISODE_CACHE = "download_episode_cache"
const val DOWNLOAD_EPISODE_CACHE_BACKUP = "BACKUP_download_episode_cache"
const val VIDEO_PLAYER_BRIGHTNESS = "video_player_alpha_key"
const val USER_SELECTED_HOMEPAGE_API = "home_api_used"
const val USER_PROVIDER_API = "user_custom_sites"
const val PREFERENCES_NAME = "cs3_plugin_datastore"

data class Editor(
    val editor: SharedPreferences.Editor
) {
    fun <T> setKeyRaw(path: String, value: T) {
        @Suppress("UNCHECKED_CAST")
        if (isStringSet(value)) {
            editor.putStringSet(path, value as Set<String>)
        } else {
            when (value) {
                is Boolean -> editor.putBoolean(path, value)
                is Int -> editor.putInt(path, value)
                is String -> editor.putString(path, value)
                is Float -> editor.putFloat(path, value)
                is Long -> editor.putLong(path, value)
            }
        }
    }

    private fun isStringSet(value: Any?): Boolean {
        if (value is Set<*>) {
            return value.filterIsInstance<String>().size == value.size
        }
        return false
    }

    fun apply() {
        editor.apply()
    }
}

/**
 * Host compatibility implementation of upstream com.lagradost.cloudstream3.utils.DataStore.
 * Used heavily by Phisher Repo extensions (e.g. CfHostSession cookie storage) and other plugins.
 */
object DataStore {
    @JvmField
    val `$stable`: Int = 8

    val mapper get() = CloudStreamApp.mapper

    private fun getPreferences(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)

    fun Context.getSharedPrefs(): SharedPreferences = getPreferences(this)

    fun getFolderName(folder: String, path: String): String = "$folder/$path"

    fun editor(context: Context, isEditingAppSettings: Boolean = false): Editor {
        val sp = if (isEditingAppSettings) context.getDefaultSharedPrefs() else context.getSharedPrefs()
        return Editor(sp.edit())
    }

    fun Context.getDefaultSharedPrefs(): SharedPreferences =
        getSharedPreferences("${packageName}_preferences", Context.MODE_PRIVATE)

    fun Context.getKeys(folder: String): List<String> {
        val fixedFolder = folder.trimEnd('/') + "/"
        return getSharedPrefs().all.keys.filter { it.startsWith(fixedFolder) }
    }

    fun Context.removeKey(folder: String, path: String) {
        removeKey(getFolderName(folder, path))
    }

    fun Context.containsKey(folder: String, path: String): Boolean =
        containsKey(getFolderName(folder, path))

    fun Context.containsKey(path: String): Boolean =
        getSharedPrefs().contains(path)

    fun Context.removeKey(path: String) {
        try {
            val prefs = getSharedPrefs()
            if (prefs.contains(path)) {
                prefs.edit().remove(path).apply()
            }
        } catch (_: Throwable) {
        }
    }

    fun Context.removeKeys(folder: String): Int {
        val keys = getKeys("$folder/")
        return try {
            val ed = getSharedPrefs().edit()
            keys.forEach { ed.remove(it) }
            ed.apply()
            keys.size
        } catch (_: Throwable) {
            0
        }
    }

    fun <T> Context.setKey(path: String, value: T) {
        try {
            val ed = getSharedPrefs().edit()
            if (value == null) {
                ed.remove(path).apply()
            } else {
                ed.putString(path, CloudStreamApp.mapper.writeValueAsString(value)).apply()
            }
            try { CloudStreamApp.onDataChanged?.invoke() } catch (_: Throwable) {}
        } catch (_: Throwable) {
        }
    }

    fun <T : Any> Context.getKey(path: String, valueType: Class<T>): T? {
        return try {
            val json = getSharedPrefs().getString(path, null) ?: return null
            CloudStreamApp.mapper.readValue(json, valueType)
        } catch (_: Throwable) {
            null
        }
    }

    fun <T> Context.setKey(folder: String, path: String, value: T) {
        setKey(getFolderName(folder, path), value)
    }

    inline fun <reified T : Any> String.toKotlinObject(): T =
        CloudStreamApp.mapper.readValue(this, T::class.java)

    fun <T : Any> String.toKotlinObject(valueType: Class<T>): T =
        CloudStreamApp.mapper.readValue(this, valueType)

    inline fun <reified T : Any> Context.getKey(path: String, defVal: T?): T? {
        return try {
            val json = getSharedPrefs().getString(path, null) ?: return defVal
            CloudStreamApp.mapper.readValue(json, T::class.java)
        } catch (_: Throwable) {
            defVal
        }
    }

    inline fun <reified T : Any> Context.getKey(path: String): T? =
        getKey(path, null)

    inline fun <reified T : Any> Context.getKey(folder: String, path: String): T? =
        getKey(getFolderName(folder, path), null)

    inline fun <reified T : Any> Context.getKey(folder: String, path: String, defVal: T?): T? =
        getKey(getFolderName(folder, path), defVal) ?: defVal
}
