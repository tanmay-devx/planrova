/**
 * src/modules/ai/ai-storage.js
 * User-Scoped Persistence Adapter for Planrova AI on Web.
 */

import { getStorageItem, setStorageItem, getCurrentUserId } from '../../utils/storage.js';
import {
  AI_STORAGE_KEYS,
  normalizeAIPermissions,
  normalizeAIUsageRecord
} from '../../../shared/domain/ai/index.js';

function getKey(baseKey) {
  return baseKey;
}

function getLegacyKey(baseKey) {
  const uid = getCurrentUserId() || 'local';
  return `${baseKey}_${uid}`;
}

function getWithLegacyFallback(baseKey) {
  const canonical = getStorageItem(getKey(baseKey));
  if (canonical !== null && canonical !== undefined) return canonical;
  const legacy = getStorageItem(getLegacyKey(baseKey));
  if (legacy !== null && legacy !== undefined) {
    setStorageItem(getKey(baseKey), legacy);
    return legacy;
  }
  return null;
}

export function getAIPermissions() {
  const raw = getWithLegacyFallback(AI_STORAGE_KEYS.PERMISSIONS);
  return normalizeAIPermissions(raw, getCurrentUserId() || 'local');
}

export function saveAIPermissions(permissions) {
  const normalized = normalizeAIPermissions(permissions, getCurrentUserId() || 'local');
  setStorageItem(getKey(AI_STORAGE_KEYS.PERMISSIONS), normalized);
  return normalized;
}

export function getAIConversations() {
  const raw = getWithLegacyFallback(AI_STORAGE_KEYS.CONVERSATIONS);
  return Array.isArray(raw) ? raw : [];
}

export function saveAIConversations(conversations) {
  setStorageItem(getKey(AI_STORAGE_KEYS.CONVERSATIONS), conversations);
}

export function getAIMessages(conversationId = 'default') {
  const canonical = getStorageItem(AI_STORAGE_KEYS.MESSAGES);
  if (Array.isArray(canonical) && canonical.length > 0 && conversationId === 'default') return canonical;
  const scoped = getStorageItem(`${getKey(AI_STORAGE_KEYS.MESSAGES)}_${conversationId}`);
  if (Array.isArray(scoped)) return scoped;
  const legacy = getStorageItem(`${getLegacyKey(AI_STORAGE_KEYS.MESSAGES)}_${conversationId}`);
  if (Array.isArray(legacy)) {
    setStorageItem(conversationId === 'default' ? AI_STORAGE_KEYS.MESSAGES : `${getKey(AI_STORAGE_KEYS.MESSAGES)}_${conversationId}`, legacy);
    return legacy;
  }
  return [];
}

export function saveAIMessages(conversationId = 'default', messages = []) {
  const targetKey = conversationId === 'default'
    ? AI_STORAGE_KEYS.MESSAGES
    : `${getKey(AI_STORAGE_KEYS.MESSAGES)}_${conversationId}`;
  setStorageItem(targetKey, messages);
}

export function getAIProposals() {
  const raw = getWithLegacyFallback(AI_STORAGE_KEYS.PROPOSALS);
  return Array.isArray(raw) ? raw : [];
}

export function saveAIProposals(proposals = []) {
  setStorageItem(getKey(AI_STORAGE_KEYS.PROPOSALS), proposals);
}

export function getAIUsage() {
  const raw = getWithLegacyFallback(AI_STORAGE_KEYS.USAGE);
  return normalizeAIUsageRecord(raw, getCurrentUserId() || 'local');
}

export function saveAIUsage(usageRecord) {
  setStorageItem(getKey(AI_STORAGE_KEYS.USAGE), usageRecord);
}

export function clearAIHistory(conversationId = 'default') {
  saveAIMessages(conversationId, []);
  saveAIProposals([]);
}

