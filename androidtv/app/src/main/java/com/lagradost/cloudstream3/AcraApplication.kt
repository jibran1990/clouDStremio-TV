package com.lagradost.cloudstream3

import android.content.Context
import android.widget.Toast

/**
 * Legacy compatibility shim for older CloudStream (.cs3) extensions compiled against
 * AcraApplication before upstream renamed it to CloudStreamApp.
 */
@Deprecated("Use CloudStreamApp instead")
open class AcraApplication : CloudStreamApp() {
    companion object {
        @JvmField
        val `$stable`: Int = 8

        val mapper get() = CloudStreamApp.mapper

        @JvmStatic
        var context: Context?
            get() = CloudStreamApp.context
            set(value) {
                CloudStreamApp.context = value
            }

        @JvmStatic
        fun setKeyRaw(path: String, value: Any?) = CloudStreamApp.setKeyRaw(path, value)

        inline fun <reified T : Any> setKey(path: String, value: T?) =
            CloudStreamApp.setKey(path, value)

        inline fun <reified T : Any> setKey(folder: String, path: String, value: T?) =
            CloudStreamApp.setKey(folder, path, value)

        @JvmStatic
        fun getKeyRaw(path: String): String? = CloudStreamApp.getKeyRaw(path)

        inline fun <reified T : Any> getKey(path: String, defVal: T?): T? =
            CloudStreamApp.getKey(path, defVal)

        inline fun <reified T : Any> getKey(path: String): T? =
            CloudStreamApp.getKey(path)

        inline fun <reified T : Any> getKey(folder: String, path: String, defVal: T?): T? =
            CloudStreamApp.getKey(folder, path, defVal)

        inline fun <reified T : Any> getKey(folder: String, path: String): T? =
            CloudStreamApp.getKey(folder, path)

        @JvmStatic
        fun removeKey(path: String) = CloudStreamApp.removeKey(path)

        @JvmStatic
        fun removeKey(folder: String, path: String) = CloudStreamApp.removeKey(folder, path)

        @JvmStatic
        fun removeKeys(folder: String): Int = CloudStreamApp.removeKeys(folder)

        @JvmStatic
        fun getKeys(folder: String): List<String> = CloudStreamApp.getKeys(folder)

        @JvmStatic
        fun showToast(message: String?, duration: Int = Toast.LENGTH_SHORT) =
            CloudStreamApp.showToast(message, duration)

        @JvmStatic
        fun showToast(resId: Int, duration: Int = Toast.LENGTH_SHORT) =
            CloudStreamApp.showToast(resId, duration)
    }
}
