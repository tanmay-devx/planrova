package com.planrova.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import expo.modules.ReactActivityDelegateWrapper

class AlarmActivity : ReactActivity() {
    companion object {
        @Volatile
        var isActive: Boolean = false
    }

    private val dismissUiReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == "com.planrova.app.ACTION_DISMISS_UI") {
                finish()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        setTheme(R.style.Theme_App_Alarm)

        // Configure lock-screen display BEFORE super.onCreate so Activity shows immediately over keyguard
        applyLockScreenFlags()

        super.onCreate(null)

        // Register broadcast receiver to finish activity when service stops ringing
        val filter = IntentFilter("com.planrova.app.ACTION_DISMISS_UI")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(dismissUiReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(dismissUiReceiver, filter)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        applyLockScreenFlags()
    }

    override fun onResume() {
        super.onResume()
        isActive = true
        applyLockScreenFlags()
        AlarmService.hideFallbackOverlay()
    }

    override fun onPause() {
        super.onPause()
        isActive = false
    }

    override fun onDestroy() {
        isActive = false
        super.onDestroy()
        try {
            unregisterReceiver(dismissUiReceiver)
        } catch (e: Exception) {
            // ignore
        }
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
    }

    override fun invokeDefaultOnBackPressed() {
        // Prevent dismissing active ringing alarm mission using the Back button
        if (!AlarmService.isRinging) {
            super.invokeDefaultOnBackPressed()
        }
    }

    override fun getMainComponentName(): String = "AlarmRinging"

    override fun createReactActivityDelegate(): ReactActivityDelegate {
        return ReactActivityDelegateWrapper(
            this,
            BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,
            object : DefaultReactActivityDelegate(
                this,
                mainComponentName,
                fabricEnabled
            ) {}
        )
    }
}
