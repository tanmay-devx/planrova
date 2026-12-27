/**
 * mobile/src/utils/authHelpers.js
 * Shared authentication & cross-platform user directory helpers for Planrova mobile.
 */
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { auth, db } from '../firebase';

let _googleConfiguredForClientId = null;

/**
 * Returns the configured OAuth 2.0 Web Client ID required by Firebase Auth + Google Sign-In.
 * Set EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID in mobile/.env (or EAS environment variables).
 */
export function getGoogleWebClientId() {
  return (process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || '').trim();
}

/**
 * Maps native Google Sign-In and Firebase Auth error codes into clear user-facing copy.
 * Returns null when the user intentionally cancelled the dialog.
 */
export function mapGoogleSignInError(err) {
  const code = String(err?.code ?? '');
  const message = String(err?.message ?? '');

  if (
    code === 'SIGN_IN_CANCELLED' ||
    code === '12501' ||
    message.toLowerCase().includes('cancelled') ||
    message.toLowerCase().includes('canceled')
  ) {
    return null;
  }
  if (code === 'IN_PROGRESS') {
    return 'Google Sign-In is already in progress.';
  }
  if (code === 'PLAY_SERVICES_NOT_AVAILABLE') {
    return 'Google Play Services is unavailable or outdated on this device.';
  }
  if (code === '10' || code === 'DEVELOPER_ERROR') {
    return 'Google Sign-In configuration error (SHA-1 or Web Client ID mismatch in Firebase Console).';
  }
  if (code === '12500') {
    return 'Google Sign-In failed. Check your Firebase OAuth consent screen and SHA-1 fingerprint.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google Sign-In is disabled in Firebase Console. Enable Google under Authentication → Sign-in method.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error. Please check your internet connection.';
  }
  return message || 'Google Sign-In failed. Please try again.';
}

function loadGoogleSigninModule() {
  try {
    return require('@react-native-google-signin/google-signin');
  } catch {
    return null;
  }
}

/**
 * Triggers native Google Sign-In and exchanges the ID token with Firebase Auth.
 * Requires a development build or standalone APK (not supported inside Expo Go).
 */
export async function signInWithGoogle() {
  const webClientId = getGoogleWebClientId();
  if (!webClientId) {
    throw new Error(
      'Missing EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID. Add your Firebase Web Client ID to mobile/.env (or EAS secrets) and rebuild the APK.'
    );
  }

  const googleModule = loadGoogleSigninModule();
  if (!googleModule?.GoogleSignin) {
    throw new Error(
      'Native Google Sign-In is unavailable in Expo Go. Run a development build or install a fresh EAS APK.'
    );
  }

  const { GoogleSignin, isCancelledResponse, isSuccessResponse } = googleModule;

  if (_googleConfiguredForClientId !== webClientId) {
    GoogleSignin.configure({
      webClientId,
      offlineAccess: false
    });
    _googleConfiguredForClientId = webClientId;
  }

  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  const response = await GoogleSignin.signIn();

  if (typeof isCancelledResponse === 'function' && isCancelledResponse(response)) {
    return { cancelled: true, user: null };
  }
  if (response?.type === 'cancelled') {
    return { cancelled: true, user: null };
  }

  const idToken = (typeof isSuccessResponse === 'function' && isSuccessResponse(response))
    ? response.data?.idToken
    : (response?.data?.idToken || response?.idToken);

  if (!idToken) {
    throw new Error('Google did not return an ID token. Verify your Web Client ID configuration.');
  }

  const credential = GoogleAuthProvider.credential(idToken);
  const userCred = await signInWithCredential(auth, credential);
  await seedUserProfileIfMissing(userCred.user);
  await registerUserInDirectory(userCred.user);

  return { cancelled: false, user: userCred.user };
}

/**
 * Clears the cached Google account selection on logout so users can switch accounts easily.
 */
export async function signOutFromGoogle() {
  const googleModule = loadGoogleSigninModule();
  if (!googleModule?.GoogleSignin || !_googleConfiguredForClientId) return;
  try {
    await googleModule.GoogleSignin.signOut();
  } catch {
    // Safe to ignore when signed in with email/password or Google module isn't linked
  }
}

/**
 * Registers the authenticated user in /users_directory/{uid} (lowercased email)
 * so Studypool friend search on Web can find mobile-registered accounts.
 */
export async function registerUserInDirectory(user) {
  if (!user?.uid || !user?.email) return;
  try {
    await setDoc(doc(db, 'users_directory', user.uid), {
      email: user.email.toLowerCase(),
      uid: user.uid,
      lastSeen: Date.now()
    }, { merge: true });
  } catch (err) {
    if (err?.code !== 'permission-denied') {
      console.warn('[Auth] Failed to register in users_directory:', err?.message || err);
    }
  }
}

/**
 * Seeds a minimal profile doc for first-time Google sign-in users without overwriting
 * existing profiles or prematurely skipping onboarding.
 */
export async function seedUserProfileIfMissing(user) {
  if (!user?.uid) return;
  const uid = user.uid;
  const profileRef = doc(db, 'users', uid, 'appData', 'user_profile');
  try {
    const snap = await getDoc(profileRef);
    if (snap.exists()) return;

    const initialProfile = {
      name: user.displayName || (user.email ? user.email.split('@')[0] : 'Student'),
      avatar: user.photoURL || null,
      bio: 'Student',
      onboarded: false
    };

    await setDoc(profileRef, {
      id: 'user_profile',
      value: JSON.stringify(initialProfile),
      updated_at: Date.now(),
      deleted: false
    }, { merge: true });

    await AsyncStorage.setItem(`planrova_${uid}_user_profile`, JSON.stringify(initialProfile)).catch(() => {});
  } catch (err) {
    if (err?.code !== 'permission-denied') {
      console.warn('[Auth] Could not seed initial Google profile:', err?.message || err);
    }
  }
}
