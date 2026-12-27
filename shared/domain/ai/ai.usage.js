/**
 * shared/domain/ai/ai.usage.js
 * User-Scoped Usage Tracking & Rate-Limiting for Planrova AI.
 */

import { normalizeAIUsageRecord } from './ai.schemas.js';

function getTodayKey() {
  return new Date().toLocaleDateString('en-CA');
}

function normalizeForToday(currentUsageRecord, userId = 'local') {
  const todayKey = getTodayKey();
  const usage = normalizeAIUsageRecord(currentUsageRecord, userId);
  if (usage.dateKey !== todayKey) {
    return {
      ...usage,
      dateKey: todayKey,
      requestCount: 0,
      totalTokensEstimated: 0
    };
  }
  return usage;
}

export function checkUsageLimit(currentUsageRecord, permissions, userId = 'local') {
  const usage = normalizeForToday(currentUsageRecord, userId);
  const dailyLimit = permissions?.dailyRequestLimit || 30;

  const isAllowed = usage.requestCount < dailyLimit;

  return {
    isAllowed,
    currentCount: usage.requestCount,
    limit: dailyLimit,
    remaining: Math.max(0, dailyLimit - usage.requestCount)
  };
}

export function recordUsageAttempt(currentUsageRecord, estimatedTokens = 150, userId = 'local') {
  const usage = normalizeForToday(currentUsageRecord, userId);
  return {
    ...usage,
    requestCount: usage.requestCount + 1,
    totalTokensEstimated: usage.totalTokensEstimated + estimatedTokens,
    lastRequestAt: new Date().toISOString()
  };
}

