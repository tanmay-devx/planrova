package com.planrova.app

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.sqrt
import kotlin.random.Random

/**
 * 100% pure native Android AlarmActivity (no React Native, no Hermes, no Firebase boot).
 * Renders instantaneously (<50ms) over the lock screen even after Planrova is cleared from Recents.
 */
class AlarmActivity : AppCompatActivity(), SensorEventListener {
    companion object {
        @Volatile
        var isActive: Boolean = false

        private val MOTIVATIONAL_SENTENCES = listOf(
            "Consistency is the path to academic mastery.",
            "Wake up with determination, sleep with satisfaction.",
            "Every small study session builds a massive future.",
            "Focus now, enjoy the rest of the day.",
            "Beat the snooze, win the morning."
        )
    }

    private data class MathProblem(val question: String, val answer: Int)

    private var alarmId: String = "unknown"
    private var alarmLabel: String = "Alarm"
    private var activeMission: String = "none"
    private var snoozeMinutes: Int = 5

    // Mission state
    private val mathProblems = mutableListOf<MathProblem>()
    private var currentMathIdx = 0
    private var shakeCount = 0
    private val targetShakes = 15
    private var lastShakeAt = 0L
    private var typingQuote = MOTIVATIONAL_SENTENCES.first()
    private var walkSteps = 0
    private val targetSteps = 12
    private var initialStepCounter = -1f

    // Sensors
    private var sensorManager: SensorManager? = null
    private var activeSensor: Sensor? = null

    // UI references
    private val uiHandler = Handler(Looper.getMainLooper())
    private var clockTextView: TextView? = null
    private var pulseAnimator: ObjectAnimator? = null

    private val clockTicker = object : Runnable {
        override fun run() {
            clockTextView?.text = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
            uiHandler.postDelayed(this, 1000L)
        }
    }

    private val dismissUiReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == "com.planrova.app.ACTION_DISMISS_UI") {
                finishAndRemove()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(R.style.Theme_App_Alarm)
        applyLockScreenFlags()
        super.onCreate(savedInstanceState)

        // Block back button while ringing
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!AlarmService.isRinging) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        val filter = IntentFilter("com.planrova.app.ACTION_DISMISS_UI")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(dismissUiReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(dismissUiReceiver, filter)
        }

        loadAlarmData(intent)
        AlarmScheduler.cancelBackupAlarm(this, alarmId)
        ensureServiceStartedIfNeeded(intent)
        buildAlarmUi()
        registerMissionSensor()

        val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        val isLocked = km?.isKeyguardLocked ?: false
        AlarmPrefs.logEvent(this, "ACTIVITY_OPENED", "id=$alarmId mission=$activeMission locked=$isLocked proc=:alarm")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        applyLockScreenFlags()
        unregisterMissionSensor()
        loadAlarmData(intent)
        AlarmScheduler.cancelBackupAlarm(this, alarmId)
        ensureServiceStartedIfNeeded(intent)
        buildAlarmUi()
        registerMissionSensor()
        AlarmPrefs.logEvent(this, "ACTIVITY_NEW_INTENT", "id=$alarmId mission=$activeMission")
    }

    private fun ensureServiceStartedIfNeeded(intent: Intent?) {
        val fromBackup = intent?.getBooleanExtra("from_backup", false) == true
        if (fromBackup && !AlarmService.isRinging) {
            AlarmPrefs.logEvent(this, "ACTIVITY_BACKUP_FIRED", "id=$alarmId (primary receiver was skipped/delayed)")
            AlarmPrefs.setActiveAlarm(this, alarmId)
        }
        if ((fromBackup || !AlarmService.isRinging) && alarmId != "unknown") {
            try {
                val svcIntent = Intent(this, AlarmService::class.java).apply {
                    putExtra("alarm_id", alarmId)
                }
                androidx.core.content.ContextCompat.startForegroundService(this, svcIntent)
            } catch (e: Exception) {
                AlarmPrefs.logEvent(this, "ACT_FGS_FAILED", e.message ?: "unknown")
            }
        }
    }

    override fun onResume() {
        super.onResume()
        isActive = true
        applyLockScreenFlags()
        AlarmService.hideFallbackOverlay()
        uiHandler.removeCallbacks(clockTicker)
        uiHandler.post(clockTicker)
    }

    override fun onPause() {
        super.onPause()
        isActive = false
        uiHandler.removeCallbacks(clockTicker)
    }

    override fun onDestroy() {
        isActive = false
        uiHandler.removeCallbacks(clockTicker)
        pulseAnimator?.cancel()
        unregisterMissionSensor()
        try {
            unregisterReceiver(dismissUiReceiver)
        } catch (e: Exception) {
            // ignore
        }
        super.onDestroy()
    }

    private fun applyLockScreenFlags() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        @Suppress("DEPRECATION")
        window.addFlags(
            WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_ALLOW_LOCK_WHILE_SCREEN_ON or
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
        )
        window.statusBarColor = Color.parseColor("#0F1115")
        window.navigationBarColor = Color.parseColor("#0F1115")
    }

    private fun loadAlarmData(intent: Intent?) {
        alarmId = intent?.getStringExtra("alarm_id")
            ?: intent?.data?.lastPathSegment
            ?: AlarmService.activeAlarmId
            ?: AlarmPrefs.getActiveAlarmId(this)
            ?: "unknown"

        val details = AlarmScheduler.getAlarmDetails(this, alarmId)
        alarmLabel = details?.optString("label")?.takeIf { it.isNotEmpty() } ?: "Alarm"
        activeMission = details?.optString("mission")?.takeIf { it.isNotEmpty() }?.lowercase() ?: "none"
        snoozeMinutes = details?.optInt("snoozeTime")?.takeIf { it > 0 } ?: 5

        // Reset mission states
        mathProblems.clear()
        currentMathIdx = 0
        shakeCount = 0
        walkSteps = 0
        initialStepCounter = -1f

        when (activeMission) {
            "math" -> {
                mathProblems.add(generateMathProblem(1))
                mathProblems.add(generateMathProblem(2))
                mathProblems.add(generateMathProblem(2))
            }
            "typing" -> {
                typingQuote = MOTIVATIONAL_SENTENCES[Random.nextInt(MOTIVATIONAL_SENTENCES.size)]
            }
        }
    }

    private fun generateMathProblem(level: Int): MathProblem {
        val num1 = Random.nextInt(5, 5 + level * 10)
        val num2 = Random.nextInt(3, 3 + level * 10)
        return if (Random.nextBoolean() && level > 1) {
            val factor = (num2 / 2) + 2
            MathProblem("$num1 × $factor", num1 * factor)
        } else {
            MathProblem("$num1 + $num2", num1 + num2)
        }
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            resources.displayMetrics
        ).toInt()
    }

    private fun roundedBg(colorHex: String, radiusDp: Int, strokeHex: String? = null, strokeDp: Int = 1): GradientDrawable {
        return GradientDrawable().apply {
            setColor(Color.parseColor(colorHex))
            cornerRadius = dp(radiusDp).toFloat()
            if (strokeHex != null) {
                setStroke(dp(strokeDp), Color.parseColor(strokeHex))
            }
        }
    }

    private fun buildAlarmUi() {
        pulseAnimator?.cancel()

        val rootScroll = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#0F1115"))
            isFillViewport = true
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL or Gravity.CENTER_VERTICAL
            setPadding(dp(24), dp(48), dp(24), dp(36))
        }

        // Pulsing alarm badge
        val badge = TextView(this).apply {
            text = "⏰"
            textSize = 52f
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#2A131A"))
                setStroke(dp(2), Color.parseColor("#E11D48"))
            }
            layoutParams = LinearLayout.LayoutParams(dp(104), dp(104)).apply {
                bottomMargin = dp(20)
            }
        }
        pulseAnimator = ObjectAnimator.ofFloat(badge, View.SCALE_X, 1f, 1.12f).apply {
            duration = 650L
            repeatMode = ValueAnimator.REVERSE
            repeatCount = ValueAnimator.INFINITE
            addUpdateListener { anim ->
                val v = anim.animatedValue as Float
                badge.scaleY = v
            }
            start()
        }

        // Live clock
        val clock = TextView(this).apply {
            text = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
            setTextColor(Color.parseColor("#F3F1EC"))
            textSize = 58f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        }
        clockTextView = clock

        val title = TextView(this).apply {
            text = alarmLabel.uppercase(Locale.getDefault())
            setTextColor(Color.parseColor("#E11D48"))
            textSize = 22f
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.10f
            gravity = Gravity.CENTER
            setPadding(0, dp(6), 0, dp(6))
        }

        val subtitle = TextView(this).apply {
            text = if (activeMission == "none") {
                "Time to wake up and start your day."
            } else {
                "Complete the wake-up mission to turn off the alarm."
            }
            setTextColor(Color.parseColor("#8B92A0"))
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(24))
        }

        // Mission card
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = roundedBg("#171B22", 24, "#2A303C", 1)
            setPadding(dp(22), dp(22), dp(22), dp(22))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(20)
            }
        }

        val missionHeader = TextView(this).apply {
            text = "ACTIVE WAKE-UP MISSION"
            setTextColor(Color.parseColor("#C2A878"))
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
            letterSpacing = 0.14f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(14))
        }
        card.addView(missionHeader)

        when (activeMission) {
            "math" -> buildMathMission(card)
            "shake" -> buildShakeMission(card)
            "typing" -> buildTypingMission(card)
            "walking" -> buildWalkMission(card)
            else -> buildNoneMission(card)
        }

        // Snooze button
        val snoozeBtn = Button(this).apply {
            text = "Snooze $snoozeMinutes min  (-5 XP)"
            setTextColor(Color.parseColor("#8B92A0"))
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            background = roundedBg("#13171E", 14, "#2A303C", 1)
            isAllCaps = false
            setPadding(dp(24), dp(14), dp(24), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener { handleSnooze() }
        }

        root.addView(badge)
        root.addView(clock)
        root.addView(title)
        root.addView(subtitle)
        root.addView(card)
        root.addView(snoozeBtn)

        rootScroll.addView(root)
        setContentView(rootScroll)
    }

    private fun buildNoneMission(card: LinearLayout) {
        val desc = TextView(this).apply {
            text = "Ready to get up? Tap below to silence."
            setTextColor(Color.parseColor("#8B92A0"))
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(18))
        }
        val stopBtn = Button(this).apply {
            text = "Stop Alarm"
            setTextColor(Color.parseColor("#0F1115"))
            textSize = 16f
            typeface = Typeface.DEFAULT_BOLD
            background = roundedBg("#C2A878", 14)
            isAllCaps = false
            setPadding(dp(24), dp(14), dp(24), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener { completeAlarm() }
        }
        card.addView(desc)
        card.addView(stopBtn)
    }

    private fun buildMathMission(card: LinearLayout) {
        val progress = TextView(this).apply {
            text = "Solve puzzle (${currentMathIdx + 1}/${mathProblems.size}):"
            setTextColor(Color.parseColor("#8B92A0"))
            textSize = 13f
            gravity = Gravity.CENTER
        }
        val question = TextView(this).apply {
            text = mathProblems.getOrNull(currentMathIdx)?.question ?: "5 + 5"
            setTextColor(Color.parseColor("#F3F1EC"))
            textSize = 38f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, dp(12), 0, dp(14))
        }
        val input = EditText(this).apply {
            hint = "Answer?"
            setHintTextColor(Color.parseColor("#5A6070"))
            setTextColor(Color.parseColor("#F3F1EC"))
            textSize = 22f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_SIGNED
            imeOptions = EditorInfo.IME_ACTION_DONE
            background = roundedBg("#0F1115", 14, "#C2A878", 1)
            setPadding(dp(16), dp(12), dp(16), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(14)
            }
        }

        val submitAction = {
            val expected = mathProblems.getOrNull(currentMathIdx)?.answer
            val actual = input.text?.toString()?.trim()?.toIntOrNull()
            if (expected != null && actual == expected) {
                vibrateShort(50L)
                if (currentMathIdx >= mathProblems.size - 1) {
                    completeAlarm()
                } else {
                    currentMathIdx += 1
                    progress.text = "Solve puzzle (${currentMathIdx + 1}/${mathProblems.size}):"
                    question.text = mathProblems[currentMathIdx].question
                    input.setText("")
                }
            } else {
                vibratePattern(longArrayOf(0, 100, 50, 100))
                Toast.makeText(this, "Wrong answer — try again!", Toast.LENGTH_SHORT).show()
                input.setText("")
            }
        }

        input.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                submitAction()
                true
            } else {
                false
            }
        }

        val verifyBtn = Button(this).apply {
            text = "Verify Answer"
            setTextColor(Color.parseColor("#0F1115"))
            textSize = 15f
            typeface = Typeface.DEFAULT_BOLD
            background = roundedBg("#C2A878", 14)
            isAllCaps = false
            setPadding(dp(20), dp(14), dp(20), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener { submitAction() }
        }

        card.addView(progress)
        card.addView(question)
        card.addView(input)
        card.addView(verifyBtn)
    }

    private var shakeCounterView: TextView? = null
    private var walkCounterView: TextView? = null

    private fun buildShakeMission(card: LinearLayout) {
        val desc = TextView(this).apply {
            text = "Shake your phone vigorously to stop the alarm:"
            setTextColor(Color.parseColor("#8B92A0"))
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(14))
        }
        val counter = TextView(this).apply {
            text = "$shakeCount / $targetShakes Shakes"
            setTextColor(Color.parseColor("#F3F1EC"))
            textSize = 26f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(14))
        }
        shakeCounterView = counter

        val fallbackBtn = Button(this).apply {
            text = "Tap Fallback: Shake Phone"
            setTextColor(Color.parseColor("#C2A878"))
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            background = roundedBg("#1D2430", 14, "#3A3628", 1)
            isAllCaps = false
            setPadding(dp(20), dp(12), dp(20), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener { onShakeDetected() }
        }
        card.addView(desc)
        card.addView(counter)
        card.addView(fallbackBtn)
    }

    private fun buildWalkMission(card: LinearLayout) {
        val desc = TextView(this).apply {
            text = "Take steps to wake up your body:"
            setTextColor(Color.parseColor("#8B92A0"))
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(14))
        }
        val counter = TextView(this).apply {
            text = "$walkSteps / $targetSteps Steps"
            setTextColor(Color.parseColor("#7C9B7A"))
            textSize = 26f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(14))
        }
        walkCounterView = counter

        val fallbackBtn = Button(this).apply {
            text = "Tap Fallback: Simulate Step"
            setTextColor(Color.parseColor("#C2A878"))
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            background = roundedBg("#1D2430", 14, "#3A3628", 1)
            isAllCaps = false
            setPadding(dp(20), dp(12), dp(20), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            setOnClickListener { onStepDetected() }
        }
        card.addView(desc)
        card.addView(counter)
        card.addView(fallbackBtn)
    }

    private fun buildTypingMission(card: LinearLayout) {
        val desc = TextView(this).apply {
            text = "Type this sentence exactly to stop the alarm:"
            setTextColor(Color.parseColor("#8B92A0"))
            textSize = 13f
            gravity = Gravity.CENTER
            setPadding(0, 0, 0, dp(12))
        }
        val quote = TextView(this).apply {
            text = "\"$typingQuote\""
            setTextColor(Color.parseColor("#F3F1EC"))
            textSize = 15f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.ITALIC)
            gravity = Gravity.CENTER
            background = roundedBg("#0F1115", 14, "#2A303C", 1)
            setPadding(dp(16), dp(14), dp(16), dp(14))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(12)
            }
        }
        val input = EditText(this).apply {
            hint = "Type sentence here..."
            setHintTextColor(Color.parseColor("#5A6070"))
            setTextColor(Color.parseColor("#F3F1EC"))
            textSize = 14f
            gravity = Gravity.START or Gravity.TOP
            minLines = 2
            background = roundedBg("#0F1115", 14, "#2A303C", 1)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                bottomMargin = dp(10)
            }
        }
        val status = TextView(this).apply {
            text = "Typing..."
            setTextColor(Color.parseColor("#7C9B7A"))
            textSize = 12f
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
        }
        input.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) {
                val txt = s?.toString()?.trim() ?: ""
                if (txt.equals(typingQuote.trim(), ignoreCase = false)) {
                    status.text = "MATCHED!"
                    completeAlarm()
                } else {
                    status.text = "${txt.length} / ${typingQuote.length} characters"
                }
            }
        })
        card.addView(desc)
        card.addView(quote)
        card.addView(input)
        card.addView(status)
    }

    private fun registerMissionSensor() {
        val sm = getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
        sensorManager = sm
        activeSensor = when (activeMission) {
            "shake" -> sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
            "walking" -> sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR)
                ?: sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)
            else -> null
        }
        activeSensor?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_UI)
        }
    }

    private fun unregisterMissionSensor() {
        try {
            sensorManager?.unregisterListener(this)
        } catch (e: Exception) {
            // ignore
        }
        activeSensor = null
    }

    override fun onSensorChanged(event: SensorEvent?) {
        event ?: return
        if (activeMission == "shake" && event.sensor.type == Sensor.TYPE_ACCELEROMETER) {
            val x = event.values[0]
            val y = event.values[1]
            val z = event.values[2]
            val gForce = sqrt(x * x + y * y + z * z) / SensorManager.GRAVITY_EARTH
            val now = System.currentTimeMillis()
            if (gForce > 2.2f && now - lastShakeAt > 450L) {
                lastShakeAt = now
                onShakeDetected()
            }
        } else if (activeMission == "walking") {
            if (event.sensor.type == Sensor.TYPE_STEP_DETECTOR) {
                onStepDetected()
            } else if (event.sensor.type == Sensor.TYPE_STEP_COUNTER) {
                val total = event.values[0]
                if (initialStepCounter < 0f) {
                    initialStepCounter = total
                } else {
                    val diff = (total - initialStepCounter).toInt()
                    if (diff > walkSteps) {
                        walkSteps = diff
                        walkCounterView?.text = "$walkSteps / $targetSteps Steps"
                        vibrateShort(35L)
                        if (walkSteps >= targetSteps) {
                            completeAlarm()
                        }
                    }
                }
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    private fun onShakeDetected() {
        shakeCount += 1
        shakeCounterView?.text = "$shakeCount / $targetShakes Shakes"
        vibrateShort(30L)
        if (shakeCount >= targetShakes) {
            completeAlarm()
        }
    }

    private fun onStepDetected() {
        walkSteps += 1
        walkCounterView?.text = "$walkSteps / $targetSteps Steps"
        vibrateShort(35L)
        if (walkSteps >= targetSteps) {
            completeAlarm()
        }
    }

    @Volatile
    private var isCompleting = false

    private fun completeAlarm() {
        if (isCompleting) return
        isCompleting = true
        AlarmPrefs.logEvent(this, "DISMISSED", "id=$alarmId mission=$activeMission (+20 XP)")
        AlarmPrefs.addPendingXpDelta(this, 20)
        AlarmPrefs.clearActiveAlarm(this)
        AlarmPrefs.clearTestAlarm(this, alarmId)
        stopService(Intent(this, AlarmService::class.java))
        AlarmKeepAliveService.sync(this)
        vibratePattern(longArrayOf(0, 80, 40, 120))
        Toast.makeText(this, "Alarm silenced! +20 XP", Toast.LENGTH_SHORT).show()
        finishAndRemove()
    }

    private fun handleSnooze() {
        AlarmPrefs.logEvent(this, "SNOOZED", "id=$alarmId mins=$snoozeMinutes (-5 XP)")
        AlarmPrefs.addPendingXpDelta(this, -5)
        val trigger = System.currentTimeMillis() + (snoozeMinutes * 60_000L)
        AlarmScheduler.scheduleAlarm(this, alarmId, trigger)
        AlarmPrefs.setNextScheduledAlarm(this, alarmId, trigger)
        AlarmPrefs.clearActiveAlarm(this)
        stopService(Intent(this, AlarmService::class.java))
        AlarmKeepAliveService.sync(this)
        vibrateShort(80L)
        Toast.makeText(this, "Snoozed for $snoozeMinutes min (-5 XP)", Toast.LENGTH_SHORT).show()
        finishAndRemove()
    }

    private fun finishAndRemove() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            finishAndRemoveTask()
        } else {
            finish()
        }
    }

    private fun vibrateShort(ms: Long) {
        val vib = getVibrator() ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vib.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
        } else {
            @Suppress("DEPRECATION")
            vib.vibrate(ms)
        }
    }

    private fun vibratePattern(pattern: LongArray) {
        val vib = getVibrator() ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vib.vibrate(VibrationEffect.createWaveform(pattern, -1))
        } else {
            @Suppress("DEPRECATION")
            vib.vibrate(pattern, -1)
        }
    }

    private fun getVibrator(): Vibrator? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
        } catch (e: Exception) {
            null
        }
    }
}
