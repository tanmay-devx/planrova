/**
 * shared/domain/migrations/cross-platform-keys.js
 * Canonical cross-platform storage key map & idempotent migration helpers
 * so Web (Dexie) and Mobile (AsyncStorage) read/write the exact same Firestore
 * documents under users/{uid}/appData/{key}.
 */

export const CANONICAL_SYNC_KEYS = Object.freeze({
  TASKS: 'tasks',
  NOTES: 'notes',
  BRAIN_DUMP: 'brain_dump',
  HABITS: 'user_habits',
  HABIT_LOGS: 'habit_logs',
  HYDRATION: 'hydration',
  HYDRATION_LOGS: 'hydration_logs',
  POMODORO_STATS: 'pomodoro_stats',
  USER_PROFILE: 'user_profile',
  GAMIFICATION: 'gamification',
  TIMETABLE: 'timetable',
  SCHEDULE_BLOCKS: 'schedule_blocks',
  USER_AVAILABILITY: 'user_availability',
  PROJECTS: 'planrova_projects',
  MILESTONES: 'planrova_project_milestones',
  ACADEMIC_COURSES: 'academic_courses',
  ACADEMIC_FLASHCARDS: 'academic_flashcards',
  FINANCE_ACCOUNTS: 'finance_accounts',
  FINANCE_TRANSACTIONS: 'finance_transactions',
  FINANCE_BUDGETS: 'finance_budgets',
  FINANCE_SAVINGS_GOALS: 'finance_savings_goals',
  EXPENSES: 'expenses',
  BUDGET_SETTINGS: 'budget_settings',
  WELLBEING_CHECK_INS: 'wellbeing_check_ins',
  WELLBEING_ROUTINES: 'wellbeing_routines',
  AI_PERMISSIONS: 'ai_permissions',
  AI_MESSAGES: 'ai_messages',
  AI_PROPOSALS: 'ai_proposals',
  AI_USAGE: 'ai_usage',
  AI_CONVERSATIONS: 'ai_conversations'
});

export const LEGACY_KEY_ALIASES = Object.freeze({
  projects: CANONICAL_SYNC_KEYS.PROJECTS,
  milestones: CANONICAL_SYNC_KEYS.MILESTONES,
  flashcards: CANONICAL_SYNC_KEYS.ACADEMIC_FLASHCARDS,
  wellbeing_check_in_today: CANONICAL_SYNC_KEYS.WELLBEING_CHECK_INS
});

/**
 * Normalizes a project record so both Web (`name`, `description`) and Mobile (`title`, `description`)
 * see consistent fields without losing existing data.
 */
export function harmonizeProject(proj) {
  if (!proj || typeof proj !== 'object') return proj;
  const label = (proj.name || proj.title || 'Untitled Project').trim();
  return {
    ...proj,
    name: label,
    title: label,
    targetDate: proj.targetDate || proj.due_date || null,
    due_date: proj.due_date || proj.targetDate || null,
    status: proj.status || 'in_progress'
  };
}

/**
 * Normalizes a milestone record so both Web (`project_id`) and Mobile (`projectId`)
 * stay interoperable.
 */
export function harmonizeMilestone(ms) {
  if (!ms || typeof ms !== 'object') return ms;
  const projectId = ms.projectId || ms.project_id || null;
  return {
    ...ms,
    projectId,
    project_id: projectId,
    title: (ms.title || ms.name || 'Untitled Milestone').trim(),
    status: ms.status || 'pending'
  };
}

/**
 * Merges legacy array items into canonical array items by `id` without duplicates.
 */
export function mergeById(canonicalList = [], legacyList = [], normalizer = (x) => x) {
  const map = new Map();
  if (Array.isArray(legacyList)) {
    for (const item of legacyList) {
      if (item && item.id != null) {
        map.set(String(item.id), normalizer(item));
      }
    }
  }
  if (Array.isArray(canonicalList)) {
    for (const item of canonicalList) {
      if (item && item.id != null) {
        const key = String(item.id);
        const existing = map.get(key);
        const normalized = normalizer(item);
        if (!existing) {
          map.set(key, normalized);
        } else {
          const existingTs = existing.updated_at || existing.updatedAt || 0;
          const nextTs = normalized.updated_at || normalized.updatedAt || 0;
          map.set(key, nextTs >= existingTs ? { ...existing, ...normalized } : { ...normalized, ...existing });
        }
      }
    }
  }
  return Array.from(map.values());
}

/**
 * Migrates mobile's legacy single-object `wellbeing_check_in_today` into
 * the canonical `wellbeing_check_ins` array keyed by `dateKey`.
 */
export function mergeWellbeingCheckIn(checkInsArray = [], legacyTodayObj = null, todayStr) {
  const list = Array.isArray(checkInsArray) ? [...checkInsArray] : [];
  if (!legacyTodayObj || typeof legacyTodayObj !== 'object') return list;
  const dateKey = legacyTodayObj.dateKey || todayStr || new Date().toLocaleDateString('en-CA');
  const note = legacyTodayObj.personalNote ?? legacyTodayObj.note ?? '';
  const hasContent = Boolean(note || legacyTodayObj.energyLevel);
  if (!hasContent) return list;

  const existingIdx = list.findIndex((c) => c && c.dateKey === dateKey);
  if (existingIdx === -1) {
    list.unshift({
      id: legacyTodayObj.id || `ci_${dateKey}`,
      dateKey,
      energyLevel: Number(legacyTodayObj.energyLevel) || 3,
      moodLabel: legacyTodayObj.moodLabel || 'neutral',
      personalNote: note,
      note
    });
  }
  return list;
}

/**
 * Mirrors canonical `finance_transactions` expenses into the legacy `expenses` format
 * used by Budget widgets on both web and mobile.
 */
export function deriveLegacyExpenses(transactions = []) {
  if (!Array.isArray(transactions)) return [];
  return transactions
    .filter((t) => t && !t.deletedAt && !t.deleted && t.type === 'expense')
    .map((t) => {
      const amount = Number(t.amount ?? (typeof t.amountMinor === 'number' ? t.amountMinor / 100 : 0)) || 0;
      const amountMinor = typeof t.amountMinor === 'number' ? t.amountMinor : Math.round(amount * 100);
      return {
        id: t.id,
        amount,
        amountMinor,
        amount_minor: amountMinor,
        category: t.category || t.categoryId || 'Misc',
        desc: t.title || t.description || t.desc || 'Expense',
        description: t.title || t.description || t.desc || 'Expense',
        date: t.transactionDate || t.date || new Date().toLocaleDateString('en-CA'),
        currency: t.currency || 'INR'
      };
    });
}

/**
 * Normalizes a flashcard so Mobile SM-2 fields (`interval`, `easeFactor`, `repetition`, `nextDueDate`)
 * and Web Academic Leitner fields (`box`, `nextReviewDate`, `deckId`) stay interoperable.
 */
export function harmonizeFlashcard(card) {
  if (!card || typeof card !== 'object') return card;
  const todayStr = new Date().toLocaleDateString('en-CA');
  const dueDate = card.nextDueDate || card.nextReviewDate || todayStr;
  const repetition = typeof card.repetition === 'number' ? card.repetition : (typeof card.box === 'number' ? Math.max(0, card.box - 1) : 0);
  const box = typeof card.box === 'number' ? card.box : Math.min(5, Math.max(1, repetition + 1));
  return {
    ...card,
    id: String(card.id || `crd_${Date.now()}_${Math.floor(Math.random() * 1000)}`),
    front: String(card.front || '').trim(),
    back: String(card.back || '').trim(),
    deckId: card.deckId || 'mobile_notes',
    interval: typeof card.interval === 'number' ? card.interval : 1,
    easeFactor: typeof card.easeFactor === 'number' ? card.easeFactor : 2.5,
    repetition,
    box,
    nextDueDate: dueDate,
    nextReviewDate: dueDate,
    updatedAt: card.updatedAt || card.updated_at || Date.now()
  };
}
