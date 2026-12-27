package com.planrova.app

import android.app.AlarmManager
import android.app.AppOpsManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Binder
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.module.annotations.ReactModule
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@ReactModule(name = "AlarmModule")
class AlarmModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "AlarmModule"

    @ReactMethod
    fun getAlarms(promise: Promise) {
        promise.resolve(AlarmPrefs.getAlarmsJson(reactContext))
    }

    @ReactMethod
    fun saveAlarms(alarmsJson: String, promise: Promise) {
        try {
            // Cancel all previously scheduled alarm IDs BEFORE overwriting planrova_alarms.json
            // so deleted alarms or disabled Hero Wake Up alarms never stay armed in AlarmManager.
            AlarmScheduler.cancelAllKnownAlarms(reactContext)
            AlarmPrefs.saveAlarmsJson(reactContext, alarmsJson)
            val summary = AlarmScheduler.rescheduleAllAlarms(reactContext)
            AlarmKeepAliveService.sync(reactContext)
            promise.resolve(summary)
        } catch (e: Exception) {
            AlarmPrefs.logEvent(reactContext, "SAVE_ERROR", e.message ?: "unknown")
            promise.reject("SAVE_ALARMS_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun scheduleTestAlarm(seconds: Int, mission: String, promise: Promise) {
        try {
            val safeSeconds = seconds.coerceIn(5, 120)
            val id = "test-${System.currentTimeMillis()}"
            val triggerAt = System.currentTimeMillis() + (safeSeconds * 1000L)
            AlarmPrefs.saveTestAlarm(
                reactContext,
                id = id,
                label = "Test Alarm (${safeSeconds}s)",
                mission = mission.ifBlank { "none" },
                ringtone = "lofi",
                snoozeMinutes = 1,
                triggerAtMs = triggerAt
            )
            val ok = AlarmScheduler.scheduleAlarm(reactContext, id, triggerAt)
            AlarmKeepAliveService.sync(reactContext)
            if (ok) {
                promise.resolve("Test alarm set for ${safeSeconds}s from now")
            } else {
                promise.reject("TEST_ALARM_FAILED", "AlarmManager rejected test alarm. Check logs.")
            }
        } catch (e: Exception) {
            promise.reject("TEST_ALARM_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun setKeepAliveEnabled(enabled: Boolean, promise: Promise) {
        try {
            AlarmPrefs.setKeepAliveEnabled(reactContext, enabled)
            AlarmPrefs.logEvent(reactContext, "KEEPALIVE_TOGGLED", "enabled=$enabled")
            AlarmKeepAliveService.sync(reactContext)
            promise.resolve(enabled)
        } catch (e: Exception) {
            promise.reject("KEEPALIVE_TOGGLE_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun getDiagnostics(promise: Promise) {
        try {
            val map = Arguments.createMap()
            map.putBoolean("moduleActive", true)
            map.putBoolean("keepAliveEnabled", AlarmPrefs.isKeepAliveEnabled(reactContext))
            map.putBoolean("keepAliveRunning", AlarmPrefs.isKeepAliveRunning(reactContext))
            map.putString("manufacturer", Build.MANUFACTURER ?: "unknown")
            map.putString("brand", Build.BRAND ?: "unknown")
            map.putString("model", Build.MODEL ?: "unknown")
            map.putInt("sdkInt", Build.VERSION.SDK_INT)
            map.putString("androidRelease", Build.VERSION.RELEASE ?: "unknown")
            map.putString("lastScheduleSummary", AlarmPrefs.getLastScheduleSummary(reactContext))

            val alarmManager = reactContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val nextClock = alarmManager.nextAlarmClock
            if (nextClock != null) {
                val fmt = SimpleDateFormat("EEE, MMM d HH:mm:ss", Locale.getDefault())
                map.putString("osNextAlarm", fmt.format(Date(nextClock.triggerTime)))
                map.putDouble("osNextAlarmMs", nextClock.triggerTime.toDouble())
            } else {
                map.putString("osNextAlarm", "NONE")
                map.putDouble("osNextAlarmMs", 0.0)
            }

            val logsArr = Arguments.createArray()
            for (line in AlarmPrefs.getLogs(reactContext)) {
                logsArr.pushString(line)
            }
            map.putArray("logs", logsArr)
            promise.resolve(map)
        } catch (e: Exception) {
            promise.reject("DIAG_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun clearDiagnostics(promise: Promise) {
        AlarmPrefs.clearLogs(reactContext)
        promise.resolve(true)
    }

    @ReactMethod
    fun consumePendingXpDelta(promise: Promise) {
        promise.resolve(AlarmPrefs.consumePendingXpDelta(reactContext))
    }

    @ReactMethod
    fun stopRinging(promise: Promise) {
        AlarmPrefs.clearActiveAlarm(reactContext)
        reactContext.stopService(Intent(reactContext, AlarmService::class.java))
        promise.resolve(true)
    }

    @ReactMethod
    fun snoozeAlarm(alarmId: String, snoozeMinutes: Int, promise: Promise) {
        val safeMins = snoozeMinutes.coerceAtLeast(1)
        val snoozeTriggerTime = System.currentTimeMillis() + (safeMins * 60 * 1000L)
        AlarmScheduler.scheduleAlarm(reactContext, alarmId, snoozeTriggerTime)
        AlarmPrefs.setNextScheduledAlarm(reactContext, alarmId, snoozeTriggerTime)
        AlarmPrefs.addPendingXpDelta(reactContext, -5)
        AlarmPrefs.clearActiveAlarm(reactContext)
        reactContext.stopService(Intent(reactContext, AlarmService::class.java))
        AlarmKeepAliveService.sync(reactContext)
        promise.resolve(true)
    }

    @ReactMethod
    fun getTriggeredAlarm(promise: Promise) {
        val activeFromService = AlarmService.activeAlarmId
        if (!activeFromService.isNullOrEmpty()) {
            promise.resolve(activeFromService)
            return
        }
        promise.resolve(AlarmPrefs.getActiveAlarmId(reactContext))
    }

    private fun isXiaomiOrMiui(): Boolean {
        val manufacturer = Build.MANUFACTURER?.lowercase() ?: ""
        val brand = Build.BRAND?.lowercase() ?: ""
        return manufacturer.contains("xiaomi") ||
            manufacturer.contains("redmi") ||
            manufacturer.contains("poco") ||
            brand.contains("xiaomi") ||
            brand.contains("redmi") ||
            brand.contains("poco")
    }

    private fun checkMiuiOp(opCode: Int): Boolean {
        if (!isXiaomiOrMiui()) return true
        return try {
            val appOps = reactContext.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
            val method = appOps.javaClass.getMethod(
                "checkOpNoThrow",
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType,
                String::class.java
            )
            val result = method.invoke(
                appOps,
                opCode,
                Binder.getCallingUid(),
                reactContext.packageName
            ) as Int
            result == AppOpsManager.MODE_ALLOWED
        } catch (e: Exception) {
            true
        }
    }

    @ReactMethod
    fun checkPermissions(promise: Promise) {
        val map = Arguments.createMap()

        var canScheduleExact = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val alarmManager = reactContext.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            canScheduleExact = alarmManager.canScheduleExactAlarms()
        }
        map.putBoolean("canScheduleExactAlarms", canScheduleExact)

        val notificationsEnabled = NotificationManagerCompat.from(reactContext).areNotificationsEnabled()
        map.putBoolean("areNotificationsEnabled", notificationsEnabled)

        val pm = reactContext.getSystemService(Context.POWER_SERVICE) as PowerManager
        var isIgnoringBattery = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            isIgnoringBattery = pm.isIgnoringBatteryOptimizations(reactContext.packageName)
        }
        map.putBoolean("isIgnoringBatteryOptimizations", isIgnoringBattery)

        var canDrawOverlays = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            canDrawOverlays = Settings.canDrawOverlays(reactContext)
        }
        map.putBoolean("canDrawOverlays", canDrawOverlays)

        var canUseFullScreenIntent = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val nm = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            canUseFullScreenIntent = nm.canUseFullScreenIntent()
        }
        map.putBoolean("canUseFullScreenIntent", canUseFullScreenIntent)

        val isXiaomi = isXiaomiOrMiui()
        map.putBoolean("isXiaomiDevice", isXiaomi)
        map.putBoolean("canShowOnLockScreenMiui", checkMiuiOp(10020))
        map.putBoolean("canBackgroundStartMiui", checkMiuiOp(10021))

        promise.resolve(map)
    }

    @ReactMethod
    fun requestExactAlarmPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                val intent = Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(intent)
            } catch (e: Exception) {
                Log.e("AlarmModule", "Error requesting exact alarm permission", e)
            }
        }
    }

    @ReactMethod
    fun requestFullScreenIntentPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            try {
                val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(intent)
                return
            } catch (e: Exception) {
                Log.w("AlarmModule", "ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT failed, falling back", e)
            }
        }
        try {
            val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, reactContext.packageName)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            reactContext.startActivity(intent)
        } catch (e: Exception) {
            Log.e("AlarmModule", "Error opening notification settings", e)
        }
    }

    @ReactMethod
    fun requestDisableBatteryOptimization() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(intent)
            } catch (e: Exception) {
                try {
                    val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                        flags = Intent.FLAG_ACTIVITY_NEW_TASK
                    }
                    reactContext.startActivity(intent)
                } catch (ex: Exception) {
                    Log.e("AlarmModule", "Error opening battery optimization settings", ex)
                }
            }
        }
    }

    @ReactMethod
    fun requestOverlayPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                val intent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:${reactContext.packageName}")
                ).apply {
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(intent)
            } catch (e: Exception) {
                Log.e("AlarmModule", "Error requesting overlay permission", e)
            }
        }
    }

    @ReactMethod
    fun requestMiuiPermission() {
        try {
            val intent = Intent("miui.intent.action.APP_PERM_EDITOR").apply {
                setClassName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity")
                putExtra("extra_pkgname", reactContext.packageName)
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            reactContext.startActivity(intent)
        } catch (e: Exception) {
            try {
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:${reactContext.packageName}")
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(intent)
            } catch (ex: Exception) {
                Log.e("AlarmModule", "Error opening standard app details settings fallback", ex)
            }
        }
    }

    @ReactMethod
    fun requestAppInfoSettings() {
        try {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.parse("package:${reactContext.packageName}")
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            reactContext.startActivity(intent)
        } catch (e: Exception) {
            Log.e("AlarmModule", "Error opening app details settings", e)
        }
    }

    @ReactMethod
    fun requestAutostartPermission() {
        val components = arrayOf(
            // Oppo / Realme / OnePlus (ColorOS 12–15 / Realme UI 3–6)
            android.content.ComponentName("com.oplus.safecenter", "com.oplus.safecenter.startupapp.view.StartupAppListActivity"),
            android.content.ComponentName("com.oplus.battery", "com.oplus.startupapp.view.StartupAppListActivity"),
            android.content.ComponentName("com.oplus.battery", "com.oplus.powermanager.fuelgaue.PowerControlActivity"),
            android.content.ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
            android.content.ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
            android.content.ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
            // Xiaomi / POCO / Redmi (MIUI / HyperOS)
            android.content.ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
            // Vivo / iQOO
            android.content.ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
            android.content.ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
            // Huawei / Honor
            android.content.ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
            android.content.ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
            // OnePlus legacy
            android.content.ComponentName("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"),
            // Asus
            android.content.ComponentName("com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity"),
            // Samsung Device Care
            android.content.ComponentName("com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity")
        )

        for (comp in components) {
            try {
                val intent = Intent().apply {
                    component = comp
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK
                }
                reactContext.startActivity(intent)
                return
            } catch (e: Exception) {
                // try next component (ColorOS 14 may throw SecurityException for unexported activities)
            }
        }

        requestAppInfoSettings()
    }
}
