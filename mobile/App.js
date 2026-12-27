import React, { useState, useEffect, useRef } from 'react';
import {
  StyleSheet,
  View,
  StatusBar,
  Image,
  Animated,
  Easing,
  AppState
} from 'react-native';
import { useFonts } from 'expo-font';
import { PlusJakartaSans_400Regular } from '@expo-google-fonts/plus-jakarta-sans/400Regular';
import { PlusJakartaSans_500Medium } from '@expo-google-fonts/plus-jakarta-sans/500Medium';
import { PlusJakartaSans_600SemiBold } from '@expo-google-fonts/plus-jakarta-sans/600SemiBold';
import { PlusJakartaSans_700Bold } from '@expo-google-fonts/plus-jakarta-sans/700Bold';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

import { auth, db } from './src/firebase';
import { registerUserInDirectory } from './src/utils/authHelpers';
import { flushPendingSyncQueue } from './src/hooks/useFirestoreData';
import RootNavigator from './src/navigation/RootNavigator';
import { navigationRef } from './src/navigation/navigationRef';
import AuthScreen from './src/screens/AuthScreen';
import OnboardingScreen from './src/screens/OnboardingScreen';
import ToastHost from './src/components/ToastHost';
import ErrorBoundary from './src/components/ErrorBoundary';
import { COLORS } from './src/theme';

const CustomTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: COLORS.bg
  }
};

export const getOnboardedFlagKey = (uid) => `planrova_${uid}_onboarded`;
export const getProfileCacheKey = (uid) => `planrova_${uid}_user_profile`;

export default function App() {
  const [fontsLoaded] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
  });

  const [user, setUser] = useState(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [onboardingRequired, setOnboardingRequired] = useState(false);

  const mainAppEntranceAnim = useRef(new Animated.Value(0)).current;
  const hasAnimatedEntranceRef = useRef(false);
  const pendingNotificationNavRef = useRef(null);

  // Listen to Auth State — instant AsyncStorage-first check so returning users go straight to Home
  useEffect(() => {
    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!active) return;

      if (!currentUser) {
        hasAnimatedEntranceRef.current = false;
        setUser(null);
        setOnboardingRequired(false);
        setIsAuthLoading(false);
        return;
      }

      setUser(currentUser);
      registerUserInDirectory(currentUser).catch(() => {});
      const uid = currentUser.uid;
      let resolvedLocally = false;

      // 1. Zero-latency local check first (never block launch on network)
      try {
        const [onboardedFlag, cachedProfile] = await Promise.all([
          AsyncStorage.getItem(getOnboardedFlagKey(uid)),
          AsyncStorage.getItem(getProfileCacheKey(uid))
        ]);

        if (onboardedFlag === 'true') {
          setOnboardingRequired(false);
          resolvedLocally = true;
        } else if (cachedProfile) {
          const parsed = JSON.parse(cachedProfile);
          if (parsed && (parsed.onboarded === true || (parsed.onboarded === undefined && Boolean(parsed.name)))) {
            setOnboardingRequired(false);
            AsyncStorage.setItem(getOnboardedFlagKey(uid), 'true').catch(() => {});
            resolvedLocally = true;
          }
        }
      } catch {
        // continue to remote check
      }

      // If returning user is already verified locally, open Home IMMEDIATELY
      if (resolvedLocally) {
        setIsAuthLoading(false);
      }

      // 2. Refresh profile silently from Firestore in background (or resolve first-time user)
      try {
        const profileDoc = await getDoc(doc(db, 'users', uid, 'appData', 'user_profile'));
        if (!active) return;

        if (profileDoc.exists()) {
          const raw = profileDoc.data()?.value;
          const parsed = raw ? JSON.parse(raw) : null;
          if (parsed) {
            AsyncStorage.setItem(getProfileCacheKey(uid), JSON.stringify(parsed)).catch(() => {});
          }
          const isDone = Boolean(parsed && (parsed.onboarded === true || (parsed.onboarded === undefined && Boolean(parsed.name))));
          if (isDone) {
            AsyncStorage.setItem(getOnboardedFlagKey(uid), 'true').catch(() => {});
          }
          // Never yank a locally-confirmed returning user backwards into onboarding
          if (!resolvedLocally) {
            setOnboardingRequired(!isDone);
          }
        } else if (!resolvedLocally) {
          setOnboardingRequired(true);
        }
      } catch (e) {
        if (!resolvedLocally) {
          // Offline or permission error on first check: fail open to Home so users aren't trapped
          setOnboardingRequired(false);
        }
        if (e?.code !== 'permission-denied') {
          console.warn('Background profile check fallback:', e);
        }
      } finally {
        if (active) setIsAuthLoading(false);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Automatically flush queued offline edits whenever the app returns to foreground
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && auth.currentUser?.uid) {
        flushPendingSyncQueue(auth.currentUser.uid).catch(() => {});
      }
    });
    return () => sub.remove();
  }, []);

  // Notifications listener (handles both warm taps and cold-start notification launch)
  useEffect(() => {
    const navigateFromNotification = (response) => {
      const data = response?.notification?.request?.content?.data;
      if (data && data.screen) {
        if (navigationRef.isReady()) {
          navigationRef.navigate(data.screen, data.params || {});
        } else {
          pendingNotificationNavRef.current = { screen: data.screen, params: data.params || {} };
        }
      }
    };

    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) navigateFromNotification(response);
      })
      .catch(() => {});

    const sub = Notifications.addNotificationResponseReceivedListener(navigateFromNotification);

    return () => sub.remove();
  }, []);

  // Crisp single fade-in once when entering the main app
  useEffect(() => {
    if (user && !onboardingRequired && !isAuthLoading && fontsLoaded && !hasAnimatedEntranceRef.current) {
      hasAnimatedEntranceRef.current = true;
      mainAppEntranceAnim.setValue(0);
      Animated.timing(mainAppEntranceAnim, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true
      }).start();
    }
  }, [user, onboardingRequired, isAuthLoading, fontsLoaded]);

  // Branded minimal splash transition (matches native splash-icon background — zero jarring flash)
  if (!fontsLoaded || isAuthLoading) {
    return (
      <View style={styles.splashContainer}>
        <StatusBar barStyle="light-content" backgroundColor={COLORS.bg} />
        <Image source={require('./assets/icon.png')} style={styles.splashLogo} />
      </View>
    );
  }

  // Auth Screen
  if (!user) {
    return (
      <SafeAreaProvider>
        <AuthScreen onAuthSuccess={(authedUser) => setUser(authedUser)} />
        <ToastHost />
      </SafeAreaProvider>
    );
  }

  // One-time Onboarding Screen (only for brand-new users)
  if (onboardingRequired) {
    return (
      <SafeAreaProvider>
        <OnboardingScreen
          user={user}
          onComplete={async () => {
            try {
              await AsyncStorage.setItem(getOnboardedFlagKey(user.uid), 'true');
            } catch {
              // ignore
            }
            setOnboardingRequired(false);
          }}
        />
        <ToastHost />
      </SafeAreaProvider>
    );
  }

  // Main App Navigation — straight to Home
  return (
    <SafeAreaProvider>
      <View style={styles.appContainer}>
        <Animated.View style={[styles.appWrapper, { opacity: mainAppEntranceAnim }]}>
          <NavigationContainer
            ref={navigationRef}
            theme={CustomTheme}
            onReady={() => {
              const pending = pendingNotificationNavRef.current;
              if (pending && navigationRef.isReady()) {
                pendingNotificationNavRef.current = null;
                navigationRef.navigate(pending.screen, pending.params || {});
              }
            }}
          >
            <StatusBar barStyle="light-content" backgroundColor={COLORS.bg} />
            <ErrorBoundary>
              <RootNavigator />
            </ErrorBoundary>
          </NavigationContainer>
        </Animated.View>
        <ToastHost />
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splashContainer: {
    flex: 1,
    backgroundColor: COLORS.bg,
    justifyContent: 'center',
    alignItems: 'center'
  },
  splashLogo: {
    width: 76,
    height: 76,
    borderRadius: 20
  },
  appContainer: {
    flex: 1,
    backgroundColor: COLORS.bg
  },
  appWrapper: {
    flex: 1
  }
});
