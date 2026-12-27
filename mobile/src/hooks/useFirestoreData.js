import { useState, useEffect, useRef, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { db, auth } from '../firebase';

/**
 * Storage key prefix for account-isolated offline cache.
 */
export const getLocalCacheKey = (userId, storageKey) => `planrova_${userId}_${storageKey}`;
export const getPendingSyncKey = (userId) => `planrova_pending_sync_${userId}`;

// Per-user in-flight flush lock prevents concurrent reads/removes from dropping offline mutations
const activeQueueFlushes = new Map();

// Reference-counted shared Firestore streams: Map<`${userId}::${storageKey}`, StreamEntry>
// Eliminates duplicate onSnapshot listeners across mounted tabs/screens and keeps writes instant everywhere.
const sharedStreams = new Map();

// Lightweight global sync state observer for header pill & pull-to-refresh feedback
let _mobileSyncState = {
  state: 'synced', // 'synced' | 'syncing' | 'offline' | 'error'
  pendingCount: 0,
  lastSyncTime: null,
  lastError: null
};
const _syncSubscribers = new Set();

function notifyMobileSyncState(patch = {}) {
  _mobileSyncState = { ..._mobileSyncState, ...patch };
  _syncSubscribers.forEach((cb) => {
    try {
      cb({ ..._mobileSyncState });
    } catch {
      // ignore subscriber errors
    }
  });
}

export function getMobileSyncState() {
  return { ..._mobileSyncState };
}

export function subscribeMobileSyncState(listener) {
  _syncSubscribers.add(listener);
  listener(getMobileSyncState());
  return () => _syncSubscribers.delete(listener);
}

async function hasPendingMutationForKey(userId, storageKey, storage = AsyncStorage) {
  try {
    const raw = await storage.getItem(getPendingSyncKey(userId));
    if (!raw) return false;
    const queue = JSON.parse(raw);
    return Array.isArray(queue) && queue.some((item) => item && item.storageKey === storageKey);
  } catch {
    return false;
  }
}

function getStreamId(userId, storageKey) {
  return `${userId}::${storageKey}`;
}

function broadcastStream(stream) {
  stream.subscribers.forEach((cb) => {
    try {
      cb(stream);
    } catch {
      // ignore individual subscriber failure
    }
  });
}

function ensureSharedStream(userId, storageKey, defaultValue) {
  const streamId = getStreamId(userId, storageKey);
  const existing = sharedStreams.get(streamId);
  if (existing) return existing;

  const cacheKey = getLocalCacheKey(userId, storageKey);
  const stream = {
    streamId,
    userId,
    storageKey,
    cacheKey,
    value: defaultValue,
    hasValue: false,
    loading: true,
    syncStatus: 'synced',
    subscribers: new Set(),
    unsubscribeSnapshot: null,
    destroyed: false
  };
  sharedStreams.set(streamId, stream);

  // 1. Immediate offline-first cache read (zero-latency durability)
  AsyncStorage.getItem(cacheKey)
    .then((cachedRaw) => {
      if (stream.destroyed || cachedRaw === null) return;
      try {
        const parsedCache = JSON.parse(cachedRaw);
        if (!stream.hasValue) {
          stream.value = parsedCache;
          stream.hasValue = true;
          stream.loading = false;
          broadcastStream(stream);
        }
      } catch (e) {
        console.warn(`[Sync] Failed to parse cached ${storageKey}:`, e);
      }
    })
    .catch((e) => {
      console.warn(`[Sync] AsyncStorage read error for ${storageKey}:`, e);
    });

  // Flush any pending mutations in the background (deduplicated per user via activeQueueFlushes)
  flushPendingSyncQueue(userId).catch(() => {});

  // 2. Single shared real-time Firestore listener for all subscribers of this key
  const docRef = doc(db, 'users', userId, 'appData', storageKey);
  stream.unsubscribeSnapshot = onSnapshot(
    docRef,
    async (docSnap) => {
      if (stream.destroyed) return;

      // Protect unsynced local mutations from being overwritten by stale cloud snapshots
      const hasPending = await hasPendingMutationForKey(userId, storageKey);
      if (hasPending) {
        stream.loading = false;
        stream.syncStatus = 'offline';
        broadcastStream(stream);
        flushPendingSyncQueue(userId).catch(() => {});
        return;
      }

      if (docSnap.exists()) {
        const cloudData = docSnap.data();
        if (cloudData.value !== undefined && cloudData.value !== null && !cloudData.deleted) {
          try {
            const parsed = typeof cloudData.value === 'string'
              ? JSON.parse(cloudData.value)
              : cloudData.value;
            const resolved = parsed ?? defaultValue;
            stream.value = resolved;
            stream.hasValue = true;
            await AsyncStorage.setItem(cacheKey, JSON.stringify(resolved)).catch(() => {});
          } catch (e) {
            console.error(`[Sync] Failed to parse ${storageKey}:`, e);
          }
        } else {
          stream.value = defaultValue;
          stream.hasValue = true;
          await AsyncStorage.setItem(cacheKey, JSON.stringify(defaultValue)).catch(() => {});
        }
      }

      stream.loading = false;
      stream.syncStatus = 'synced';
      broadcastStream(stream);
      notifyMobileSyncState({ state: 'synced', lastSyncTime: Date.now(), lastError: null });
    },
    (err) => {
      if (stream.destroyed) return;
      const isPermDenied = err?.code === 'permission-denied';
      if (isPermDenied) {
        console.warn(`[Sync] Firestore permissions unavailable for '${storageKey}'. Operating in local cache mode.`);
        notifyMobileSyncState({
          state: 'error',
          lastError: 'Firestore denied access — deploy firestore.rules to Firebase (planory-b8838).'
        });
      } else {
        console.error(`[Sync] Snapshot error for ${storageKey}:`, err);
        notifyMobileSyncState({
          state: 'offline',
          lastError: err?.message || 'Unable to reach Firebase cloud.'
        });
      }
      stream.loading = false;
      stream.syncStatus = isPermDenied ? 'error' : 'offline';
      broadcastStream(stream);
    }
  );

  return stream;
}

function releaseSharedStream(stream, listener) {
  if (!stream) return;
  stream.subscribers.delete(listener);
  if (stream.subscribers.size === 0) {
    stream.destroyed = true;
    if (typeof stream.unsubscribeSnapshot === 'function') {
      try {
        stream.unsubscribeSnapshot();
      } catch {
        // ignore unsubscribe errors
      }
      stream.unsubscribeSnapshot = null;
    }
    sharedStreams.delete(stream.streamId);
  }
}

/**
 * Flushes pending mutations queued while offline for a given user.
 * @param {string} userId
 * @param {object} firestoreDb
 * @param {object} storage
 * @param {object} firestoreFns
 * @returns {Promise<number>} Number of flushed mutations
 */
export async function flushPendingSyncQueue(userId, firestoreDb = db, storage = AsyncStorage, firestoreFns = { doc, setDoc }) {
  if (!userId) return 0;
  if (activeQueueFlushes.has(userId)) {
    return activeQueueFlushes.get(userId);
  }

  const run = (async () => {
    const queueKey = getPendingSyncKey(userId);
    try {
      const rawQueue = await storage.getItem(queueKey);
      if (!rawQueue) {
        notifyMobileSyncState({ state: 'synced', pendingCount: 0, lastSyncTime: Date.now(), lastError: null });
        return 0;
      }
      const queue = JSON.parse(rawQueue);
      if (!Array.isArray(queue) || queue.length === 0) {
        notifyMobileSyncState({ state: 'synced', pendingCount: 0, lastSyncTime: Date.now(), lastError: null });
        return 0;
      }

      notifyMobileSyncState({ state: 'syncing', pendingCount: queue.length });

      let flushedCount = 0;
      let lastErr = null;
      const flushedIds = new Set();

      for (const item of queue) {
        try {
          const docRef = firestoreFns.doc(firestoreDb, 'users', userId, 'appData', item.storageKey);
          const serializedVal = item.value === undefined
            ? 'null'
            : (typeof item.value === 'string' ? item.value : JSON.stringify(item.value));
          await firestoreFns.setDoc(docRef, {
            id: item.storageKey,
            value: serializedVal,
            updated_at: item.timestamp || Date.now(),
            deleted: item.deleted || false
          }, { merge: true });
          flushedIds.add(`${item.storageKey}@${item.timestamp}`);
          flushedCount++;
        } catch (err) {
          lastErr = err;
          // If network or permissions block the write, keep item in queue
        }
      }

      // Re-read latest queue before pruning so newly appended offline edits are never wiped
      const latestRaw = await storage.getItem(queueKey);
      const latestQueue = latestRaw ? JSON.parse(latestRaw) : [];
      const remainingQueue = Array.isArray(latestQueue)
        ? latestQueue.filter(item => !flushedIds.has(`${item.storageKey}@${item.timestamp}`))
        : [];

      if (remainingQueue.length > 0) {
        await storage.setItem(queueKey, JSON.stringify(remainingQueue));
        const isPermDenied = lastErr?.code === 'permission-denied';
        notifyMobileSyncState({
          state: isPermDenied ? 'error' : 'offline',
          pendingCount: remainingQueue.length,
          lastError: isPermDenied
            ? 'Firestore denied access — deploy firestore.rules to Firebase (planory-b8838).'
            : (lastErr?.message || 'Pending changes waiting for connection.')
        });
      } else {
        await storage.removeItem(queueKey);
        notifyMobileSyncState({ state: 'synced', pendingCount: 0, lastSyncTime: Date.now(), lastError: null });
      }

      return flushedCount;
    } catch (err) {
      console.error(`[Sync] Failed to flush offline queue for user ${userId}:`, err);
      notifyMobileSyncState({ state: 'error', lastError: err?.message || 'Sync flush failed.' });
      return 0;
    } finally {
      activeQueueFlushes.delete(userId);
    }
  })();

  activeQueueFlushes.set(userId, run);
  return run;
}

/**
 * Custom hook to sync a specific storage key with Firestore and local AsyncStorage.
 * Shares one multiplexed real-time listener per (userId, storageKey) across all mounted screens.
 *
 * @param {string} storageKey
 * @param {*} defaultValue
 * @returns {[any, (newData: any) => Promise<void>, boolean, 'synced' | 'syncing' | 'offline' | 'error']}
 */
export function useFirestoreData(storageKey, defaultValue = []) {
  const [data, setData] = useState(defaultValue);
  const [loading, setLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState('synced'); // 'synced' | 'syncing' | 'offline' | 'error'
  const isMountedRef = useRef(true);
  const activeUserRef = useRef(null);
  const dataRef = useRef(defaultValue);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let activeStream = null;
    const handleStreamUpdate = (stream) => {
      if (!isMountedRef.current || activeUserRef.current !== stream.userId) return;
      if (stream.hasValue) {
        dataRef.current = stream.value;
        setData(stream.value);
      }
      setLoading(stream.loading);
      setSyncStatus(stream.syncStatus);
    };

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (activeStream) {
        releaseSharedStream(activeStream, handleStreamUpdate);
        activeStream = null;
      }

      activeUserRef.current = user ? user.uid : null;

      if (!user) {
        if (isMountedRef.current) {
          dataRef.current = defaultValue;
          setData(defaultValue);
          setLoading(false);
          setSyncStatus('synced');
        }
        return;
      }

      activeStream = ensureSharedStream(user.uid, storageKey, defaultValue);
      activeStream.subscribers.add(handleStreamUpdate);

      // Push currently hydrated shared state immediately (zero wait on tab switches)
      if (activeStream.hasValue) {
        dataRef.current = activeStream.value;
        setData(activeStream.value);
      }
      setLoading(activeStream.loading);
      setSyncStatus(activeStream.syncStatus);
    });

    return () => {
      if (activeStream) {
        releaseSharedStream(activeStream, handleStreamUpdate);
        activeStream = null;
      }
      if (unsubscribeAuth) unsubscribeAuth();
    };
  }, [storageKey]);

  // Write function that persists to shared memory + AsyncStorage immediately and syncs to Firestore
  const saveData = useCallback(async (newDataOrUpdater) => {
    const user = auth.currentUser;
    if (!user) return;

    const userId = user.uid;
    const stream = sharedStreams.get(getStreamId(userId, storageKey));
    const baseValue = stream && stream.hasValue ? stream.value : dataRef.current;

    const newData = typeof newDataOrUpdater === 'function'
      ? newDataOrUpdater(baseValue)
      : newDataOrUpdater;

    dataRef.current = newData;
    const cacheKey = getLocalCacheKey(userId, storageKey);

    // 1. Optimistic update across ALL mounted screens subscribed to this key
    if (stream) {
      stream.value = newData;
      stream.hasValue = true;
      stream.loading = false;
      stream.syncStatus = 'syncing';
      broadcastStream(stream);
    } else if (isMountedRef.current) {
      setData(newData);
      setSyncStatus('syncing');
    }
    notifyMobileSyncState({ state: 'syncing' });

    // 2. Immediate local cache write (guaranteed offline durability)
    try {
      await AsyncStorage.setItem(cacheKey, JSON.stringify(newData));
    } catch (err) {
      console.error(`[Sync] Failed to persist local cache for ${storageKey}:`, err);
    }

    // 3. Sync to Firestore with offline queue fallback
    try {
      const docRef = doc(db, 'users', userId, 'appData', storageKey);
      const serialized = newData === undefined
        ? 'null'
        : JSON.stringify(newData);
      await setDoc(docRef, {
        id: storageKey,
        value: serialized,
        updated_at: Date.now(),
        deleted: false
      }, { merge: true });

      if (stream && !stream.destroyed) {
        stream.syncStatus = 'synced';
        broadcastStream(stream);
      } else if (isMountedRef.current) {
        setSyncStatus('synced');
      }
      notifyMobileSyncState({ state: 'synced', lastSyncTime: Date.now(), lastError: null });
    } catch (firestoreErr) {
      const isPermDenied = firestoreErr?.code === 'permission-denied';
      if (isPermDenied) {
        console.warn(`[Sync] Remote write rejected (permission-denied) for ${storageKey}, queuing for offline sync.`);
      } else {
        console.warn(`[Sync] Remote write failed for ${storageKey}, queuing for offline sync:`, firestoreErr.message);
      }

      // Queue write to pending sync list in AsyncStorage
      let queueLen = 1;
      try {
        const queueKey = getPendingSyncKey(userId);
        const rawQueue = await AsyncStorage.getItem(queueKey);
        const queue = rawQueue ? JSON.parse(rawQueue) : [];

        // Replace any prior un-synced mutation for this exact storageKey or append
        const filtered = Array.isArray(queue) ? queue.filter(item => item.storageKey !== storageKey) : [];
        filtered.push({
          storageKey,
          value: newData,
          timestamp: Date.now(),
          deleted: false
        });
        queueLen = filtered.length;

        await AsyncStorage.setItem(queueKey, JSON.stringify(filtered));
      } catch (queueErr) {
        console.error(`[Sync] Failed to queue offline write:`, queueErr);
      }

      const nextState = isPermDenied ? 'error' : 'offline';
      if (stream && !stream.destroyed) {
        stream.syncStatus = nextState;
        broadcastStream(stream);
      } else if (isMountedRef.current) {
        setSyncStatus(nextState);
      }
      notifyMobileSyncState({
        state: nextState,
        pendingCount: queueLen,
        lastError: isPermDenied
          ? 'Firestore denied access — deploy firestore.rules to Firebase (planory-b8838).'
          : (firestoreErr?.message || 'Waiting for connection.')
      });
    }
  }, [storageKey]);

  return [data, saveData, loading, syncStatus];
}
