package com.planrova.app

import android.app.ActivityOptions
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import java.lang.ref.WeakReference
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class AlarmService : Service() {
    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var serviceWakeLock: PowerManager.WakeLock? = null
    private var alarmId: String? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var fallbackOverlayView: View? = null

    companion object {
        private const val CHANNEL_ID = "planrova_alarm_channel_v2"
        private const val NOTIFICATION_ID = 9999

        @Volatile
        var isRinging = false

        @Volatile
        var activeAlarmId: String? = null

        private var instanceRef: WeakReference<AlarmService>? = null

        fun hideFallbackOverlay() {
            instanceRef?.get()?.removeFallbackOverlayOnMainThread()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instanceRef = WeakReference(this)
        Log.d("AlarmService", "AlarmService created")
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val id = intent?.getStringExtra("alarm_id") ?: return START_NOT_STICKY
        alarmId = id
        activeAlarmId = id
        isRinging = true
        Log.d("AlarmService", "AlarmService started for alarm $id")

        getSharedPreferences("com.planrova.app.ALARM_PREFS", Context.MODE_PRIVATE)
            .edit()
            .putString("active_alarm_id", id)
            .putLong("active_alarm_at", System.currentTimeMillis())
            .apply()

        acquireServiceWakeLock()

        // Schedule next repeating alarm or disable one-time alarm immediately
        AlarmScheduler.scheduleNextOccurrenceOfAlarm(this, id)

        // 1. Create Notification Channel
        createNotificationChannel()

        // 2. Build Fullscreen Pending Intent with explicit BAL permission for Android 14/15/16
        val fullScreenIntent = buildAlarmActivityIntent(id)
        val fullScreenOptions = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ActivityOptions.makeBasic()
                .setPendingIntentCreatorBackgroundActivityStartMode(
                    ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                )
                .toBundle()
        } else {
            null
        }
        val fullScreenPendingIntent = PendingIntent.getActivity(
            this,
            id.hashCode(),
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            fullScreenOptions
        )

        // 3. Build Dismiss & Snooze Pending Intents for Notification Actions
        val dismissIntent = Intent(this, AlarmActionReceiver::class.java).apply {
            action = "com.planrova.app.ACTION_DISMISS"
            data = Uri.parse("planrova://dismiss/$id")
            putExtra("alarm_id", id)
        }
        val dismissPendingIntent = PendingIntent.getBroadcast(
            this,
            id.hashCode() + 1,
            dismissIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val snoozeIntent = Intent(this, AlarmActionReceiver::class.java).apply {
            action = "com.planrova.app.ACTION_SNOOZE"
            data = Uri.parse("planrova://snooze/$id")
            putExtra("alarm_id", id)
        }
        val snoozePendingIntent = PendingIntent.getBroadcast(
            this,
            id.hashCode() + 2,
            snoozeIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        // Read saved alarm details
        val alarmDetails = AlarmScheduler.getAlarmDetails(this, id)
        val alarmLabel = alarmDetails?.optString("label")?.takeIf { it.isNotEmpty() } ?: "Alarm"
        val alarmMission = alarmDetails?.optString("mission")?.takeIf { it.isNotEmpty() } ?: "none"
        val snoozeMinutes = alarmDetails?.optInt("snoozeTime")?.takeIf { it > 0 } ?: 5
        val ringtoneKey = alarmDetails?.optString("ringtone") ?: "default"

        val smallIconRes = resources.getIdentifier("notification_icon", "drawable", packageName)
            .takeIf { it != 0 } ?: applicationContext.applicationInfo.icon

        // 4. Build Notification
        val notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(smallIconRes)
            .setContentTitle(alarmLabel)
            .setContentText("Alarm is ringing! Tap to complete mission.")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setFullScreenIntent(fullScreenPendingIntent, true)
            .setContentIntent(fullScreenPendingIntent)
            .setOngoing(true)
            .setAutoCancel(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(0, "Snooze", snoozePendingIntent)
            .addAction(0, "Dismiss", dismissPendingIntent)
            .build()

        // 5. Start Foreground Service
        var fgsSuccess = false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                )
                fgsSuccess = true
            } catch (e: Exception) {
                Log.e("AlarmService", "Failed to start FGS with mediaPlayback type, trying standard FGS", e)
                try {
                    startForeground(NOTIFICATION_ID, notification)
                    fgsSuccess = true
                } catch (ex: Exception) {
                    Log.e("AlarmService", "Failed to start standard FGS as well", ex)
                }
            }
        } else {
            try {
                startForeground(NOTIFICATION_ID, notification)
                fgsSuccess = true
            } catch (e: Exception) {
                Log.e("AlarmService", "Failed to start FGS below Android Q", e)
            }
        }

        if (!fgsSuccess) {
            Log.e("AlarmService", "Failed to transition service into Foreground. Stopping self to avoid ANR/system crash.")
            stopSelf()
            return START_NOT_STICKY
        }

        // 6. Launch AlarmActivity + schedule watchdog/overlay fallback for OEM/unlocked/cold-start reliability
        launchAlarmActivity(fullScreenIntent)
        scheduleActivityWatchdog(id, alarmLabel, alarmMission, snoozeMinutes, fullScreenIntent, fullScreenPendingIntent)

        // 7. Play Alarm Sound & Vibration
        playAlarmSound(ringtoneKey)
        startVibration()

        return START_STICKY
    }

    private fun buildAlarmActivityIntent(id: String): Intent {
        return Intent(this, AlarmActivity::class.java).apply {
            data = Uri.parse("planrova://alarm/$id")
            putExtra("alarm_id", id)
            addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP or
                    Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            )
        }
    }

    private fun launchAlarmActivity(intent: Intent) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val options = ActivityOptions.makeBasic()
                    .setPendingIntentCreatorBackgroundActivityStartMode(
                        ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                    )
                    .toBundle()
                startActivity(intent, options)
            } else {
                startActivity(intent)
            }
            Log.d("AlarmService", "AlarmActivity startActivity invoked from AlarmService")
        } catch (e: Exception) {
            Log.w("AlarmService", "startActivity from AlarmService failed or restricted", e)
        }
    }

    private fun scheduleActivityWatchdog(
        id: String,
        label: String,
        mission: String,
        snoozeMinutes: Int,
        fullScreenIntent: Intent,
        fullScreenPendingIntent: PendingIntent
    ) {
        mainHandler.removeCallbacksAndMessages(null)

        // Step 1 (650ms): Retry launching AlarmActivity if it hasn't resumed yet
        mainHandler.postDelayed({
            if (!isRinging || AlarmActivity.isActive) return@postDelayed
            Log.d("AlarmService", "AlarmActivity not active at 650ms; retrying launch")
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    val sendOpts = ActivityOptions.makeBasic()
                        .setPendingIntentBackgroundActivityStartMode(
                            ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                        )
                        .toBundle()
                    fullScreenPendingIntent.send(this, 0, null, null, null, null, sendOpts)
                } else {
                    fullScreenPendingIntent.send()
                }
            } catch (e: Exception) {
                Log.w("AlarmService", "PendingIntent send retry failed", e)
            }
            launchAlarmActivity(fullScreenIntent)
        }, 650L)

        // Step 2 (1400ms): If Android/OEM still blocked Activity (e.g. phone unlocked or MIUI BG popup denied),
        // display a native full-screen TYPE_APPLICATION_OVERLAY over everything when overlay permission is granted.
        mainHandler.postDelayed({
            if (!isRinging || AlarmActivity.isActive) return@postDelayed
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
                Log.w("AlarmService", "AlarmActivity still not active at 1400ms; showing native full-screen overlay fallback")
                showFallbackOverlay(id, label, mission, snoozeMinutes, fullScreenIntent)
            } else {
                Log.w("AlarmService", "Overlay permission not granted and AlarmActivity blocked; relying on FSI notification")
            }
        }, 1400L)
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()
    }

    private fun showFallbackOverlay(
        id: String,
        label: String,
        mission: String,
        snoozeMinutes: Int,
        fullScreenIntent: Intent
    ) {
        if (fallbackOverlayView != null) return
        val windowManager = getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return

        val layoutType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        @Suppress("DEPRECATION")
        val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
            WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            layoutType,
            flags,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.CENTER
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0F1115"))
            setPadding(dp(28), dp(48), dp(28), dp(48))
        }

        val badgeView = TextView(this).apply {
            text = "⏰  ALARM RINGING"
            setTextColor(Color.parseColor("#E11D48"))
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.14f
            gravity = Gravity.CENTER
        }

        val timeText = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
        val timeView = TextView(this).apply {
            text = timeText
            setTextColor(Color.parseColor("#F3F1EC"))
            textSize = 60f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, dp(16), 0, dp(8))
        }

        val labelView = TextView(this).apply {
            text = label.uppercase(Locale.getDefault())
            setTextColor(Color.parseColor("#C2A878"))
            textSize = 20f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(8))
        }

        val subtitleView = TextView(this).apply {
            text = if (mission != "none") {
                "Wake-up mission active (${mission.uppercase(Locale.getDefault())}). Open mission to stop."
            } else {
                "Tap Dismiss to stop or Snooze to rest."
            }
            setTextColor(Color.parseColor("#8B92A0"))
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(36))
        }

        val primaryBtnBg = GradientDrawable().apply {
            setColor(Color.parseColor("#C2A878"))
            cornerRadius = dp(16).toFloat()
        }
        val primaryBtn = Button(this).apply {
            text = if (mission != "none") "Start Wake-Up Mission" else "Open Full Alarm"
            setTextColor(Color.parseColor("#0F1115"))
            textSize = 16f
            typeface = Typeface.DEFAULT_BOLD
            background = primaryBtnBg
            isAllCaps = false
            setPadding(dp(24), dp(16), dp(24), dp(16))
            setOnClickListener {
                // User interaction on an overlay grants full foreground Activity launch privileges
                launchAlarmActivity(fullScreenIntent)
                removeFallbackOverlayOnMainThread()
            }
        }

        val primaryParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            bottomMargin = dp(14)
        }

        val snoozeBtnBg = GradientDrawable().apply {
            setColor(Color.parseColor("#171B22"))
            setStroke(dp(1), Color.parseColor("#2A303C"))
            cornerRadius = dp(16).toFloat()
        }
        val snoozeBtn = Button(this).apply {
            text = "Snooze ($snoozeMinutes min)"
            setTextColor(Color.parseColor("#F3F1EC"))
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
            background = snoozeBtnBg
            isAllCaps = false
            setPadding(dp(24), dp(14), dp(24), dp(14))
            setOnClickListener {
                val snoozeIntent = Intent(this@AlarmService, AlarmActionReceiver::class.java).apply {
                    action = "com.planrova.app.ACTION_SNOOZE"
                    putExtra("alarm_id", id)
                }
                sendBroadcast(snoozeIntent)
            }
        }
        val snoozeParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
            bottomMargin = dp(14)
        }

        container.addView(badgeView)
        container.addView(timeView)
        container.addView(labelView)
        container.addView(subtitleView)
        container.addView(primaryBtn, primaryParams)
        container.addView(snoozeBtn, snoozeParams)

        if (mission == "none") {
            val dismissBtnBg = GradientDrawable().apply {
                setColor(Color.parseColor("#E11D48"))
                cornerRadius = dp(16).toFloat()
            }
            val dismissBtn = Button(this).apply {
                text = "Dismiss Alarm"
                setTextColor(Color.WHITE)
                textSize = 15f
                typeface = Typeface.DEFAULT_BOLD
                background = dismissBtnBg
                isAllCaps = false
                setPadding(dp(24), dp(14), dp(24), dp(14))
                setOnClickListener {
                    stopSelf()
                }
            }
            val dismissParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            container.addView(dismissBtn, dismissParams)
        }

        try {
            windowManager.addView(container, params)
            fallbackOverlayView = container
            Log.d("AlarmService", "Fallback overlay displayed successfully")
        } catch (e: Exception) {
            Log.e("AlarmService", "Failed to add fallback overlay view", e)
        }
    }

    private fun removeFallbackOverlayOnMainThread() {
        mainHandler.post {
            val view = fallbackOverlayView ?: return@post
            fallbackOverlayView = null
            try {
                val windowManager = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
                if (view.isAttachedToWindow) {
                    windowManager?.removeViewImmediate(view)
                } else {
                    windowManager?.removeView(view)
                }
                Log.d("AlarmService", "Removed fallback overlay view")
            } catch (e: Exception) {
                Log.w("AlarmService", "Error removing fallback overlay view", e)
            }
        }
    }

    private fun acquireServiceWakeLock() {
        try {
            if (serviceWakeLock?.isHeld == true) return
            val powerManager = getSystemService(Context.POWER_SERVICE) as PowerManager
            serviceWakeLock = powerManager.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Planrova:AlarmServiceWakeLock"
            ).apply {
                acquire(5 * 60_000L)
            }
        } catch (e: Exception) {
            Log.e("AlarmService", "Failed to acquire AlarmService wake lock", e)
        }
    }

    private fun releaseServiceWakeLock() {
        try {
            serviceWakeLock?.let {
                if (it.isHeld) it.release()
            }
        } catch (e: Exception) {
            // ignore
        }
        serviceWakeLock = null
    }

    private fun playAlarmSound(ringtoneKey: String) {
        stopAlarmSound()

        val uri = getRingtoneUri(ringtoneKey)
        mediaPlayer = MediaPlayer().apply {
            try {
                setDataSource(this@AlarmService, uri)
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build()
                )
                isLooping = true
                prepare()
                start()
                Log.d("AlarmService", "Playing alarm ringtone: $uri")
            } catch (e: Exception) {
                Log.e("AlarmService", "Failed to play ringtone, falling back to default alarm ringtone", e)
                try {
                    reset()
                    setDataSource(this@AlarmService, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM))
                    setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ALARM)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
                    )
                    isLooping = true
                    prepare()
                    start()
                } catch (e2: Exception) {
                    Log.e("AlarmService", "Default alarm fallback failed as well", e2)
                }
            }
        }
    }

    private fun getRingtoneUri(ringtoneKey: String): Uri {
        val resName = when (ringtoneKey.lowercase()) {
            "lofi" -> "lofi"
            "rain" -> "rain"
            "sitar" -> "sitar"
            "tapri" -> "tapri"
            else -> null
        }

        if (resName != null) {
            val resId = resources.getIdentifier(resName, "raw", packageName)
            if (resId != 0) {
                return Uri.parse("android.resource://$packageName/$resId")
            }
        }
        return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
    }

    private fun stopAlarmSound() {
        mediaPlayer?.let {
            try {
                if (it.isPlaying) {
                    it.stop()
                }
            } catch (e: Exception) {
                // ignore
            }
            it.release()
        }
        mediaPlayer = null
    }

    private fun startVibration() {
        stopVibration()
        val vibratorService = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vibratorManager = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vibratorManager?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
        } catch (e: Exception) {
            null
        }
        vibrator = vibratorService

        if (vibratorService != null && vibratorService.hasVibrator()) {
            val pattern = longArrayOf(0, 500, 500)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibratorService.vibrate(VibrationEffect.createWaveform(pattern, 0))
            } else {
                @Suppress("DEPRECATION")
                vibratorService.vibrate(pattern, 0)
            }
        }
    }

    private fun stopVibration() {
        vibrator?.cancel()
        vibrator = null
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Planrova Alarm Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Full-screen wake-up alarm alerts for Planrova"
                enableLights(true)
                enableVibration(false) // Vibrate handled manually
                setSound(null, null) // Audio played directly via USAGE_ALARM MediaPlayer
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                try {
                    setBypassDnd(true)
                } catch (e: Exception) {
                    // ignore if restricted
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    setAllowBubbles(false)
                }
            }
            manager.createNotificationChannel(channel)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        mainHandler.removeCallbacksAndMessages(null)
        removeFallbackOverlayOnMainThread()
        stopAlarmSound()
        stopVibration()
        releaseServiceWakeLock()
        isRinging = false
        activeAlarmId = null

        getSharedPreferences("com.planrova.app.ALARM_PREFS", Context.MODE_PRIVATE)
            .edit()
            .remove("active_alarm_id")
            .remove("active_alarm_at")
            .apply()

        sendBroadcast(Intent("com.planrova.app.ACTION_DISMISS_UI").setPackage(packageName))
        Log.d("AlarmService", "AlarmService destroyed")
    }
}
