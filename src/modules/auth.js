import { auth, db } from '../db/firebase.js';
import { doc, setDoc } from 'firebase/firestore';
import { 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  onAuthStateChanged,
  signOut,
  sendPasswordResetEmail,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult
} from 'firebase/auth';
import { startRealtimeSync, stopRealtimeSync, syncPendingChanges } from '../db/syncEngine.js';
import { getStorageItem, setStorageItem, clearMemoryCache, setCurrentUserId, preloadCache, migrateLocalRecordsToUser } from '../utils/storage.js';
import { localDB } from '../db/database.js';
import { showConfirmDialog, showWebToast } from '../utils/uiFeedback.js';

export async function performLogout() {
  if (!auth.currentUser) return;
  const confirmed = await showConfirmDialog({
    title: 'Log out of Planrova?',
    message: 'Your synced tasks, notes, and progress stay safely in the cloud.',
    confirmText: 'Log Out',
    cancelText: 'Stay Signed In',
    danger: true
  });
  if (!confirmed) return;
  try {
    await signOut(auth);
    showWebToast('Signed out successfully.', 'info');
  } catch (err) {
    console.error('[Auth] Logout failed:', err);
    showWebToast(err?.message || 'Could not sign out right now.', 'error');
  }
}

function triggerWelcomeAnimation() {
  if (sessionStorage.getItem('welcome_shown')) return;
  sessionStorage.setItem('welcome_shown', 'true');
  
  const welcomeOverlay = document.getElementById('welcome-loader-overlay');
  const welcomeUserText = document.getElementById('welcome-user-name');
  
  if (!welcomeOverlay) return;

  const profile = getStorageItem('user_profile', { name: 'User' });
  if (welcomeUserText) {
    welcomeUserText.textContent = `Welcome back, ${profile.name}`;
  }

  // Phase 1: Show
  welcomeOverlay.classList.remove('hidden');
  welcomeOverlay.style.opacity = '0';
  // Force reflow so the transition fires
  void welcomeOverlay.getBoundingClientRect();
  welcomeOverlay.style.transition = 'opacity 0.6s ease';
  welcomeOverlay.style.opacity = '1';

  // Phase 2: After 2.2s, fade out then hide
  setTimeout(() => {
    welcomeOverlay.style.opacity = '0';
    setTimeout(() => {
      welcomeOverlay.classList.add('hidden');
      welcomeOverlay.style.opacity = '';
      welcomeOverlay.style.transition = '';
    }, 650);
  }, 2200);
}

export function initAuth() {
  const authBtn = document.getElementById('auth-login-btn');
  const sidebarLogoutBtn = document.getElementById('sidebar-logout-btn');
  const settingsLogoutBtn = document.getElementById('settings-logout-btn');
  const googleBtn = document.getElementById('auth-google-btn');
  const authModal = document.getElementById('auth-modal-overlay');
  const closeBtn = document.getElementById('auth-close-btn');
  
  const emailInput = document.getElementById('auth-email');
  const passInput = document.getElementById('auth-password');
  const passGroup = document.getElementById('auth-password-group');
  const forgotLink = document.getElementById('auth-forgot-link');
  const forgotInfo = document.getElementById('auth-forgot-info');
  const errorMsg = document.getElementById('auth-error-msg');
  
  const tabLogin = document.getElementById('auth-tab-login');
  const tabSignup = document.getElementById('auth-tab-signup');
  const modeSelector = document.getElementById('auth-mode-selector');
  const primarySubmit = document.getElementById('auth-primary-submit');
  const backToLoginBtn = document.getElementById('auth-back-to-login');
  
  let currentMode = 'login'; // 'login', 'signup', 'forgot'

  const setAuthMode = (mode) => {
    currentMode = mode;
    errorMsg.style.display = 'none';
    
    // Reset message custom success styles if any
    errorMsg.style.color = '';
    errorMsg.style.borderColor = '';
    errorMsg.style.background = '';
    
    if (mode === 'login') {
      if (tabLogin) {
        tabLogin.classList.add('active');
        tabLogin.style.background = 'var(--accent)';
        tabLogin.style.color = '#000';
      }
      if (tabSignup) {
        tabSignup.classList.remove('active');
        tabSignup.style.background = 'none';
        tabSignup.style.color = 'var(--text-secondary)';
      }
      if (modeSelector) modeSelector.style.display = 'flex';
      if (passGroup) passGroup.style.display = 'flex';
      if (forgotInfo) forgotInfo.style.display = 'none';
      if (backToLoginBtn) backToLoginBtn.style.display = 'none';
      if (primarySubmit) primarySubmit.textContent = 'Log In';
    } else if (mode === 'signup') {
      if (tabSignup) {
        tabSignup.classList.add('active');
        tabSignup.style.background = 'var(--accent)';
        tabSignup.style.color = '#000';
      }
      if (tabLogin) {
        tabLogin.classList.remove('active');
        tabLogin.style.background = 'none';
        tabLogin.style.color = 'var(--text-secondary)';
      }
      if (modeSelector) modeSelector.style.display = 'flex';
      if (passGroup) passGroup.style.display = 'flex';
      if (forgotInfo) forgotInfo.style.display = 'none';
      if (backToLoginBtn) backToLoginBtn.style.display = 'none';
      if (primarySubmit) primarySubmit.textContent = 'Create Account';
    } else if (mode === 'forgot') {
      if (modeSelector) modeSelector.style.display = 'none';
      if (passGroup) passGroup.style.display = 'none';
      if (forgotInfo) forgotInfo.style.display = 'flex';
      if (backToLoginBtn) backToLoginBtn.style.display = 'block';
      if (primarySubmit) primarySubmit.textContent = 'Send Reset Link';
    }
  };

  // Bind Swapping Listeners
  if (tabLogin) tabLogin.addEventListener('click', () => setAuthMode('login'));
  if (tabSignup) tabSignup.addEventListener('click', () => setAuthMode('signup'));
  if (forgotLink) forgotLink.addEventListener('click', () => setAuthMode('forgot'));
  if (backToLoginBtn) backToLoginBtn.addEventListener('click', () => setAuthMode('login'));

  // Observable Sync Status Listener for UI transparency
  if (typeof window !== 'undefined') {
    window.addEventListener('planrova:sync_status', (e) => {
      if (!auth.currentUser || !authBtn) return;
      const { state, pendingCount } = e.detail || {};
      if (state === 'syncing') {
        authBtn.innerHTML = `<span class="auth-dot" style="width: 6px; height: 6px; background: var(--accent); border-radius: 50%; display: inline-block; margin-right: 4px;"></span>Syncing${pendingCount ? ` (${pendingCount})` : ''}`;
        authBtn.style.color = 'var(--accent)';
      } else if (state === 'synced') {
        authBtn.innerHTML = `<span class="auth-dot" style="width: 6px; height: 6px; background: var(--color-success); border-radius: 50%; display: inline-block; margin-right: 4px;"></span>Synced`;
        authBtn.style.color = 'var(--color-success)';
      } else if (state === 'offline') {
        authBtn.innerHTML = `<span class="auth-dot" style="width: 6px; height: 6px; background: var(--text-muted); border-radius: 50%; display: inline-block; margin-right: 4px;"></span>Offline`;
        authBtn.style.color = 'var(--text-muted)';
      } else if (state === 'error') {
        authBtn.innerHTML = `<span class="auth-dot" style="width: 6px; height: 6px; background: var(--color-high); border-radius: 50%; display: inline-block; margin-right: 4px;"></span>Sync Error`;
        authBtn.style.color = 'var(--color-high)';
      }
    });
  }

  // Handle Auth State Changes
  onAuthStateChanged(auth, async (user) => {
    if (user) {
      // Register user in public directory (lowercased email matches Firestore rules & friend search)
      if (user.email) {
        try {
          await setDoc(doc(db, 'users_directory', user.uid), {
            email: user.email.toLowerCase(),
            uid: user.uid,
            lastSeen: Date.now()
          }, { merge: true });
        } catch (e) {
          console.warn("Failed to register in users_directory:", e?.code || e?.message);
        }
      }

      // Logged in — show logout buttons, hide auth modal
      if (sidebarLogoutBtn) sidebarLogoutBtn.classList.remove('hidden');
      if (settingsLogoutBtn) settingsLogoutBtn.classList.remove('hidden');
      if (authBtn) {
        const statusDot = '<span class="auth-dot" style="width: 6px; height: 6px; background: var(--color-success); border-radius: 50%; display: inline-block; margin-right: 4px;"></span>';
        authBtn.innerHTML = statusDot + 'Synced';
        authBtn.style.color = 'var(--color-success)';
        authBtn.title = `Logged in as ${user.email || 'Account'} (Click to logout)`;
      }
      
      if (authModal) authModal.classList.add('hidden');
      if (closeBtn) closeBtn.style.display = '';
      
      // Set active user scope in storage and migrate any pending local records
      setCurrentUserId(user.uid);
      await migrateLocalRecordsToUser(user.uid);
      await preloadCache(user.uid);

      // Seed display name / avatar on first Google login if user_profile isn't configured yet
      const existingProfile = getStorageItem('user_profile', null);
      if ((!existingProfile || !existingProfile.name) && (user.displayName || user.email)) {
        setStorageItem('user_profile', {
          name: user.displayName || (user.email ? user.email.split('@')[0] : 'Student'),
          bio: existingProfile?.bio || 'Student',
          timezone: existingProfile?.timezone || 'Asia/Kolkata',
          avatar: user.photoURL || existingProfile?.avatar || '🦁',
          onboarded: existingProfile?.onboarded ?? true
        });
      }

      // Start Background Sync Engine!
      startRealtimeSync();
      syncPendingChanges(); // initial push if any
      
      // Welcome Loader Animation
      triggerWelcomeAnimation();
    } else {
      // Logged out — stop sync and clear scoped caches to prevent account cross-contamination
      stopRealtimeSync();
      clearMemoryCache();
      setCurrentUserId('local');
      await preloadCache('local');

      if (sidebarLogoutBtn) sidebarLogoutBtn.classList.add('hidden');
      if (settingsLogoutBtn) settingsLogoutBtn.classList.add('hidden');
      if (authBtn) {
        const statusDot = '<span class="auth-dot" style="width: 6px; height: 6px; background: var(--text-muted); border-radius: 50%; display: inline-block; margin-right: 4px;"></span>';
        authBtn.innerHTML = statusDot + 'Off';
        authBtn.style.color = 'var(--text-muted)';
        authBtn.title = 'Enable Cloud Sync';
      }
      
      if (authModal) authModal.classList.remove('hidden');
      if (closeBtn) closeBtn.style.display = 'none';
    }
  });

  // Logout Triggers (Sidebar, Settings, and optional legacy status button)
  if (sidebarLogoutBtn) {
    sidebarLogoutBtn.addEventListener('click', performLogout);
  }
  if (settingsLogoutBtn) {
    settingsLogoutBtn.addEventListener('click', performLogout);
  }
  if (authBtn) {
    authBtn.addEventListener('click', () => {
      if (auth.currentUser) {
        performLogout();
      } else {
        if (authModal) authModal.classList.remove('hidden');
        setAuthMode('login');
      }
    });
  }

  // Google Sign-In
  const formatGoogleAuthError = (err) => {
    const code = err?.code || '';
    if (code === 'auth/popup-closed-by-user') return 'Google sign-in popup was closed before completing.';
    if (code === 'auth/unauthorized-domain') return 'This domain is not authorized for Google Sign-In. Add it in Firebase Console → Authentication → Settings → Authorized domains.';
    if (code === 'auth/operation-not-allowed') return 'Google Sign-In is disabled in Firebase Console. Enable Google under Authentication → Sign-in method.';
    return err?.message || 'Google sign-in failed. Please try again.';
  };

  // Complete any pending Google redirect login silently
  getRedirectResult(auth).catch((err) => {
    if (errorMsg && err?.message) {
      errorMsg.textContent = formatGoogleAuthError(err);
      errorMsg.style.display = 'block';
    }
  });

  if (googleBtn) {
    googleBtn.addEventListener('click', async () => {
      if (errorMsg) errorMsg.style.display = 'none';
      const originalText = googleBtn.innerHTML;
      googleBtn.disabled = true;
      googleBtn.style.opacity = '0.7';
      try {
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        await signInWithPopup(auth, provider);
      } catch (err) {
        if (err?.code === 'auth/popup-blocked' || err?.code === 'auth/operation-not-supported-in-this-browser') {
          try {
            const provider = new GoogleAuthProvider();
            provider.setCustomParameters({ prompt: 'select_account' });
            await signInWithRedirect(auth, provider);
            return;
          } catch (redirectErr) {
            if (errorMsg) {
              errorMsg.textContent = formatGoogleAuthError(redirectErr);
              errorMsg.style.display = 'block';
            }
          }
        } else if (errorMsg) {
          errorMsg.textContent = formatGoogleAuthError(err);
          errorMsg.style.display = 'block';
        }
      } finally {
        googleBtn.disabled = false;
        googleBtn.style.opacity = '1';
        googleBtn.innerHTML = originalText;
      }
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      if (!auth.currentUser) return; // Prevent close if not logged in
      authModal.classList.add('hidden');
    });
  }

  // Handle Submit
  if (primarySubmit) {
    primarySubmit.addEventListener('click', async () => {
      errorMsg.style.display = 'none';
      const email = emailInput.value.trim();
      const password = passInput.value;
      
      if (!email) {
        errorMsg.textContent = "Please enter an email address.";
        errorMsg.style.display = 'block';
        return;
      }
      
      if (currentMode !== 'forgot' && !password) {
        errorMsg.textContent = "Please enter a password.";
        errorMsg.style.display = 'block';
        return;
      }

      try {
        if (currentMode === 'login') {
          await signInWithEmailAndPassword(auth, email, password);
        } else if (currentMode === 'signup') {
          await createUserWithEmailAndPassword(auth, email, password);
        } else if (currentMode === 'forgot') {
          await sendPasswordResetEmail(auth, email);
          
          errorMsg.textContent = "Password reset email sent! Please check your inbox.";
          errorMsg.style.color = 'var(--color-success)';
          errorMsg.style.borderColor = 'rgba(52, 211, 153, 0.15)';
          errorMsg.style.background = 'rgba(52, 211, 153, 0.05)';
          errorMsg.style.display = 'block';
          
          setTimeout(() => {
            setAuthMode('login');
          }, 3500);
        }
      } catch (err) {
        errorMsg.textContent = err.message;
        errorMsg.style.display = 'block';
      }
    });
  }
}
