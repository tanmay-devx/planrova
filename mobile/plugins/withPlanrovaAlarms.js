/**
 * Expo Config Plugin for Planrova Native Android Alarms.
 * Ensures `expo prebuild` preserves alarm permissions, AlarmActivity,
 * services, and receivers in AndroidManifest.xml.
 */
const { withAndroidManifest, withMainApplication } = require('@expo/config-plugins');

const ALARM_PERMISSIONS = [
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.ACTIVITY_RECOGNITION',
  'android.permission.WAKE_LOCK',
  'android.permission.VIBRATE'
];

function ensurePermission(manifest, permissionName) {
  if (!manifest['uses-permission']) {
    manifest['uses-permission'] = [];
  }
  const exists = manifest['uses-permission'].some(
    (entry) => entry.$ && entry.$['android:name'] === permissionName
  );
  if (!exists) {
    manifest['uses-permission'].push({ $: { 'android:name': permissionName } });
  }
}

function ensureNamedComponent(parent, tag, name, attrs, extraChildren = {}) {
  if (!parent[tag]) parent[tag] = [];
  const exists = parent[tag].some((item) => item.$ && item.$['android:name'] === name);
  if (!exists) {
    parent[tag].push({
      $: { 'android:name': name, ...attrs },
      ...extraChildren
    });
  }
}

function withPlanrovaAlarms(config) {
  config = withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    ALARM_PERMISSIONS.forEach((p) => ensurePermission(manifest, p));

    const application = manifest.application?.[0];
    if (application) {
      ensureNamedComponent(application, 'activity', '.AlarmActivity', {
        'android:exported': 'false',
        'android:launchMode': 'singleInstance',
        'android:showWhenLocked': 'true',
        'android:turnScreenOn': 'true',
        'android:showForAllUsers': 'true',
        'android:process': ':alarm'
      });
      ensureNamedComponent(application, 'service', '.AlarmService', {
        'android:exported': 'false',
        'android:directBootAware': 'true',
        'android:foregroundServiceType': 'mediaPlayback',
        'android:process': ':alarm'
      });
      ensureNamedComponent(application, 'service', '.AlarmKeepAliveService', {
        'android:exported': 'false',
        'android:directBootAware': 'true',
        'android:foregroundServiceType': 'specialUse',
        'android:stopWithTask': 'false',
        'android:process': ':alarm'
      });
      ensureNamedComponent(application, 'receiver', '.AlarmReceiver', {
        'android:enabled': 'true',
        'android:exported': 'false',
        'android:directBootAware': 'true',
        'android:process': ':alarm'
      });
      ensureNamedComponent(application, 'receiver', '.AlarmActionReceiver', {
        'android:enabled': 'true',
        'android:exported': 'false',
        'android:directBootAware': 'true',
        'android:process': ':alarm'
      });
      ensureNamedComponent(
        application,
        'receiver',
        '.BootReceiver',
        {
          'android:enabled': 'true',
          'android:exported': 'true',
          'android:directBootAware': 'true',
          'android:process': ':alarm'
        },
        {
          'intent-filter': [
            {
              action: [
                { $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } },
                { $: { 'android:name': 'android.intent.action.LOCKED_BOOT_COMPLETED' } },
                { $: { 'android:name': 'android.intent.action.MY_PACKAGE_REPLACED' } }
              ]
            }
          ]
        }
      );
    }
    return cfg;
  });

  config = withMainApplication(config, (cfg) => {
    const src = cfg.modResults.contents;
    if (!src.includes('AlarmPackage()')) {
      cfg.modResults.contents = src.replace(
        /PackageList\(this\)\.packages\.apply\s*\{/,
        'PackageList(this).packages.apply {\n              add(AlarmPackage())'
      );
    }
    return cfg;
  });

  return config;
}

module.exports = withPlanrovaAlarms;
