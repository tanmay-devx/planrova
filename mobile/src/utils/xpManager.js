import { doc, getDoc, setDoc } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { db } from '../firebase';
import { calculateXPProgress } from './gamification';
import * as Haptics from 'expo-haptics';

/**
 * Centrally awards XP, logs the activity, and updates Firestore state.
 * Returns the new gamification state { level, xp, leveledUp }.
 */
export const awardXP = async (userId, currentGamification, amount, reason) => {
  const safeLevel = currentGamification?.level || 1;
  const safeXP = currentGamification?.xp || 0;
  const progress = calculateXPProgress(safeLevel, safeXP, amount);

  if (progress.leveledUp) {
    try {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      console.warn('[XP Manager] Haptics not supported:', e);
    }
  }

  if (userId === 'guest') return progress;

  // Preserve web-only fields (tasksCompletedToday, waterLoggedToday, focusMinutesToday, lastUpdated)
  // so mobile XP updates never overwrite them when serialized back to Firestore.
  const mergedGamification = {
    ...(currentGamification && typeof currentGamification === 'object' ? currentGamification : {}),
    level: progress.level,
    xp: progress.xp,
    updated_at: Date.now()
  };

  // Always persist gamification state to local AsyncStorage first for offline durability
  try {
    const localGamificationKey = `planrova_${userId}_gamification`;
    await AsyncStorage.setItem(localGamificationKey, JSON.stringify(mergedGamification));
  } catch {
    // Non-fatal local storage error
  }

  try {
    // 1. Save new gamification state
    const gamificationRef = doc(db, 'users', userId, 'appData', 'gamification');
    await setDoc(gamificationRef, {
      id: 'gamification',
      value: JSON.stringify(mergedGamification),
      updated_at: Date.now(),
      deleted: false
    }, { merge: true });

    // 2. Load and update XP history logs
    const historyRef = doc(db, 'users', userId, 'appData', 'xp_history');
    const historySnap = await getDoc(historyRef);
    let logs = [];
    if (historySnap.exists()) {
      const cloudData = historySnap.data();
      if (cloudData.value) {
        try {
          const parsedLogs = typeof cloudData.value === 'string' ? JSON.parse(cloudData.value) : cloudData.value;
          logs = Array.isArray(parsedLogs) ? parsedLogs : [];
        } catch (e) {
          console.error('[XP Manager] Failed to parse history logs:', e);
          logs = [];
        }
      }
    }

    const newLog = {
      id: Date.now().toString(),
      timestamp: Date.now(),
      amount,
      reason,
      level: progress.level
    };

    logs = [newLog, ...logs].slice(0, 100); // limit to last 100 entries

    await setDoc(historyRef, {
      id: 'xp_history',
      value: JSON.stringify(logs),
      updated_at: Date.now(),
      deleted: false
    }, { merge: true });

  } catch (err) {
    if (err?.code === 'permission-denied') {
      console.warn('[XP Manager] Firestore write permission denied; XP queued locally.');
    } else {
      console.error('[XP Manager] Error awarding XP, queuing offline:', err);
    }

    // Queue gamification mutation in pending sync queue so it pushes when online/permitted
    try {
      const queueKey = `planrova_pending_sync_${userId}`;
      const rawQueue = await AsyncStorage.getItem(queueKey);
      const queue = rawQueue ? JSON.parse(rawQueue) : [];
      const filtered = Array.isArray(queue) ? queue.filter(item => item.storageKey !== 'gamification') : [];
      filtered.push({
        storageKey: 'gamification',
        value: mergedGamification,
        timestamp: Date.now(),
        deleted: false
      });
      await AsyncStorage.setItem(queueKey, JSON.stringify(filtered));
    } catch {
      // Non-fatal queue error
    }
  }

  return progress;
};
