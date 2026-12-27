import { getStorageItem, setStorageItem } from '../../utils/storage.js';
import {
  computeGreeting,
  computeTodayStats,
  computePriorityActions,
  computeNextBestAction,
  computeWeeklyOutlook
} from './command-center.engine.js';
import { ACADEMIC_STORAGE_KEYS } from '../../../shared/domain/academic/academic.types.js';
import { addXP, logDailyActivity } from '../gamification.js';
import { escapeHtml } from '../../utils/escapeHtml.js';
import { calculateHabitStreaks } from '../../../shared/domain/index.js';
import { formatCurrency } from '../../../shared/domain/finance/currency.js';

function markHabitDoneCanonical(habitId, todayStr) {
  const habitsList = getStorageItem('user_habits', []);
  const logs = getStorageItem('habit_logs', {});

  const hIdx = habitsList.findIndex(h => h.id === habitId);
  if (hIdx !== -1) {
    const h = habitsList[hIdx];
    const dates = [...new Set([...(Array.isArray(h.completionDates) ? h.completionDates : []), ...(Array.isArray(h.logs) ? h.logs : []), ...(Array.isArray(logs[habitId]) ? logs[habitId] : [])])];
    if (!dates.includes(todayStr)) dates.push(todayStr);
    const { currentStreak, longestStreak } = calculateHabitStreaks(dates);
    habitsList[hIdx] = {
      ...h,
      completionDates: dates,
      logs: dates,
      currentStreak,
      longestStreak,
      streak: currentStreak,
      fire: currentStreak,
      updatedAt: Date.now()
    };
    setStorageItem('user_habits', habitsList);
  }

  const byHabit = Array.isArray(logs[habitId]) ? logs[habitId] : [];
  if (!byHabit.includes(todayStr)) {
    byHabit.push(todayStr);
    logs[habitId] = byHabit;
    setStorageItem('habit_logs', logs);
  }
}

let miniTimerInterval = null;
let miniTimerSecondsLeft = 25 * 60;
let miniTimerIsRunning = false;
let miniTimerTotalSeconds = 25 * 60;
let activeFocusTaskId = null;
let activeFocusTaskTitle = '';

/**
 * Initializes the Daily Command Center UI.
 */
export function initCommandCenter() {
  const container = document.getElementById('home-command-center-view');
  if (!container) return;

  renderCommandCenter();
}

/**
 * Formats seconds into MM:SS
 */
function formatTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Renders the Daily Command Center dashboard.
 */
export function renderCommandCenter() {
  const container = document.getElementById('home-command-center-view');
  if (!container) return;

  const todayStr = new Date().toLocaleDateString('en-CA');
  const hour = new Date().getHours();

  // 1. Fetch user data from local storage
  const profile = getStorageItem('user_profile', { name: 'Builder' });
  const tasks = getStorageItem('tasks', []);
  const habits = getStorageItem('user_habits', []);
  const habitLogs = getStorageItem('habit_logs', {});
  const hydration = getStorageItem('hydration', { water: 0, target: 2000 });
  const pomodoroStats = getStorageItem('pomodoro_stats', { roundsToday: 0 });
  const assessments = getStorageItem(ACADEMIC_STORAGE_KEYS.ASSESSMENTS, []);
  const gamification = getStorageItem('gamification', { level: 1, xp: 0, streak: 0 });
  const expenses = getStorageItem('expenses', []);
  const transactions = getStorageItem('finance_transactions', []);

  // 2. Compute metrics and analytics
  const greeting = computeGreeting(hour, profile.name);
  const stats = computeTodayStats({
    tasks,
    habits,
    habitLogs,
    hydration,
    pomodoroStats,
    todayStr
  });
  const priorityActions = computePriorityActions({
    tasks,
    assessments,
    habits,
    habitLogs,
    todayStr,
    limit: 5
  });
  const nextAction = computeNextBestAction({
    tasks,
    assessments,
    habits,
    habitLogs,
    hour,
    todayStr
  });
  const weeklyDays = computeWeeklyOutlook({ tasks, baseDate: new Date() });

  // Compute today's financial spending (use canonical finance_transactions; fallback to legacy expenses only if empty)
  const spendSource = transactions.length > 0
    ? transactions.filter(t => t && t.type === 'expense' && !t.deleted && !t.deletedAt && !t.isRefund)
    : expenses.filter(e => e && !e.deleted);
  const todayExpenses = spendSource.filter(e => {
    const dk = e.transactionDate || e.date || (e.timestamp ? new Date(e.timestamp).toLocaleDateString('en-CA') : '');
    return dk === todayStr;
  });
  const todaySpend = todayExpenses.reduce((sum, e) => sum + (Number(e.amount ?? (e.amountMinor ? e.amountMinor / 100 : 0)) || 0), 0);

  // Format date display (e.g., Saturday, November 15, 2026)
  const dateFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric'
  });

  // 3. Assemble HTML
  container.innerHTML = `
    <!-- Top Hero Section -->
    <div class="command-center-hero" style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 16px; margin-bottom: 24px;">
      <div>
        <div style="font-size: 12px; font-weight: 700; color: var(--accent); text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 4px;">
          ${dateFormatted} · Today
        </div>
        <h1 style="font-size: 26px; font-weight: 800; margin: 0; color: var(--text-primary); letter-spacing: -0.02em;">
          ${escapeHtml(greeting)}
        </h1>
        <p style="font-size: 13px; color: var(--text-secondary); margin: 6px 0 0 0;">
          Your plan, focus timer, and progress for today — all in one place.
        </p>
      </div>

      <div style="display: flex; gap: 10px; align-items: center;">
        <button id="cc-open-capture-btn" class="btn-secondary" style="padding: 8px 14px; font-size: 13px; font-weight: 600; border-radius: 8px; background: rgba(255,255,255,0.05); border: 1px solid var(--border-color); color: var(--text-primary); cursor: pointer;">
          Quick Note / Expense
        </button>
      </div>
    </div>

    <!-- 4 High-Level Metric Cards -->
    <div class="cc-kpi-grid">
      <!-- Tasks Metric -->
      <div class="card" style="padding: 16px; border-radius: 12px; background: var(--bg-card); border: 1px solid var(--border-color);">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <span style="font-size: 12px; font-weight: 600; color: var(--text-secondary); text-transform: uppercase;">Tasks Today</span>
          <span style="font-size: 11px; padding: 2px 8px; border-radius: 10px; background: ${stats.highPriorityRemaining > 0 ? 'rgba(239, 68, 68, 0.15)' : 'rgba(255,255,255,0.06)'}; color: ${stats.highPriorityRemaining > 0 ? '#ef4444' : 'var(--text-secondary)'}; font-weight: 700;">
            ${stats.highPriorityRemaining > 0 ? `${stats.highPriorityRemaining} high priority` : 'On track'}
          </span>
        </div>
        <div style="font-size: 26px; font-weight: 800; color: var(--text-primary);">
          ${stats.tasksDone} <span style="font-size: 15px; font-weight: 500; color: var(--text-secondary);">/ ${stats.tasksTotal} done</span>
        </div>
        <div style="height: 4px; background: rgba(255,255,255,0.08); border-radius: 2px; margin-top: 10px; overflow: hidden;">
          <div style="height: 100%; width: ${stats.tasksTotal > 0 ? (stats.tasksDone / stats.tasksTotal) * 100 : 0}%; background: var(--accent); transition: width 0.3s ease;"></div>
        </div>
      </div>

      <!-- Habits Metric -->
      <div class="card" style="padding: 16px; border-radius: 12px; background: var(--bg-card); border: 1px solid var(--border-color);">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <span style="font-size: 12px; font-weight: 600; color: var(--text-secondary); text-transform: uppercase;">Habits</span>
          <span style="font-size: 11px; padding: 2px 8px; border-radius: 10px; background: rgba(16, 185, 129, 0.15); color: #10b981; font-weight: 700;">
            ${stats.habitsPct}%
          </span>
        </div>
        <div style="font-size: 26px; font-weight: 800; color: var(--text-primary);">
          ${stats.habitsDone} <span style="font-size: 15px; font-weight: 500; color: var(--text-secondary);">/ ${stats.habitsTotal} completed</span>
        </div>
        <div style="height: 4px; background: rgba(255,255,255,0.08); border-radius: 2px; margin-top: 10px; overflow: hidden;">
          <div style="height: 100%; width: ${stats.habitsPct}%; background: #10b981; transition: width 0.3s ease;"></div>
        </div>
      </div>

      <!-- Hydration Metric -->
      <div class="card" style="padding: 16px; border-radius: 12px; background: var(--bg-card); border: 1px solid var(--border-color);">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <span style="font-size: 12px; font-weight: 600; color: var(--text-secondary); text-transform: uppercase;">Hydration</span>
          <button id="cc-add-water-btn" style="border: none; background: rgba(59, 130, 246, 0.15); color: #60a5fa; font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 8px; cursor: pointer;">
            + 250ml
          </button>
        </div>
        <div style="font-size: 26px; font-weight: 800; color: var(--text-primary);">
          ${stats.water} <span style="font-size: 15px; font-weight: 500; color: var(--text-secondary);">/ ${stats.waterTarget} ml</span>
        </div>
        <div style="height: 4px; background: rgba(255,255,255,0.08); border-radius: 2px; margin-top: 10px; overflow: hidden;">
          <div style="height: 100%; width: ${stats.waterPct}%; background: #3b82f6; transition: width 0.3s ease;"></div>
        </div>
      </div>

      <!-- Focus & Pomodoro Metric -->
      <div class="card" style="padding: 16px; border-radius: 12px; background: var(--bg-card); border: 1px solid var(--border-color);">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
          <span style="font-size: 12px; font-weight: 600; color: var(--text-secondary); text-transform: uppercase;">Focus Time</span>
          <span style="font-size: 11px; padding: 2px 8px; border-radius: 10px; background: rgba(245, 158, 11, 0.15); color: #f59e0b; font-weight: 700;">
            ${stats.focusRounds} sessions
          </span>
        </div>
        <div style="font-size: 26px; font-weight: 800; color: var(--text-primary);">
          ${stats.focusMinutes} <span style="font-size: 15px; font-weight: 500; color: var(--text-secondary);">minutes</span>
        </div>
        <div style="height: 4px; background: rgba(255,255,255,0.08); border-radius: 2px; margin-top: 10px; overflow: hidden;">
          <div style="height: 100%; width: ${Math.min(100, (stats.focusMinutes / 120) * 100)}%; background: #f59e0b; transition: width 0.3s ease;"></div>
        </div>
      </div>
    </div>

    <!-- Main 2-Column Grid -->
    <div class="cc-main-grid">
      <!-- LEFT COLUMN -->
      <div style="display: flex; flex-direction: column; gap: 20px;">
        <!-- Next Best Action Card (Featured Recommendation) -->
        <div class="card" style="padding: 20px; border-radius: 14px; background: linear-gradient(135deg, rgba(212, 175, 55, 0.12) 0%, rgba(26, 26, 26, 0.8) 100%); border: 1px solid rgba(212, 175, 55, 0.35); position: relative; overflow: hidden;">
          <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 10px;">
            <span style="background: var(--accent); color: #000; font-size: 10px; font-weight: 800; padding: 3px 8px; border-radius: 6px; text-transform: uppercase; letter-spacing: 0.05em;">
              Do This Next
            </span>
            <span style="font-size: 11px; font-weight: 600; color: var(--text-secondary);">${nextAction.badge}</span>
          </div>

          <h3 style="font-size: 18px; font-weight: 700; margin: 0 0 8px 0; color: var(--text-primary);">
            ${escapeHtml(nextAction.title)}
          </h3>

          <p style="font-size: 13px; color: var(--text-secondary); margin: 0 0 16px 0; line-height: 1.45;">
            ${escapeHtml(nextAction.reason)}
          </p>

          <button id="cc-next-action-btn" class="btn-primary" data-action-type="${nextAction.actionType}" data-target-id="${nextAction.targetId || ''}" style="padding: 9px 18px; font-size: 13px; font-weight: 700; border-radius: 8px; cursor: pointer;">
            ⚡ ${nextAction.ctaText}
          </button>
        </div>

        <!-- Priority Actions Section -->
        <div class="card" style="padding: 20px; border-radius: 14px; background: var(--bg-card); border: 1px solid var(--border-color);">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
            <div>
              <h3 style="font-size: 16px; font-weight: 700; margin: 0; color: var(--text-primary);">Up Next</h3>
              <span style="font-size: 12px; color: var(--text-secondary);">Most important tasks & deadlines</span>
            </div>
            <button id="cc-view-all-tasks-btn" style="background: none; border: none; color: var(--accent); font-size: 12px; font-weight: 600; cursor: pointer;">
              Open Week View →
            </button>
          </div>

          <div id="cc-priority-list" style="display: flex; flex-direction: column; gap: 10px;">
            ${priorityActions.length === 0 ? `
              <div style="padding: 20px; text-align: center; color: var(--text-secondary); font-size: 13px;">
                <div style="margin-bottom: 10px;">Nothing pending for today — you're all caught up!</div>
                ${tasks.length === 0 ? `
                  <div style="font-size: 12px; color: var(--text-muted); margin-bottom: 10px;">New here? Start with a simple plan:</div>
                  <div style="display: flex; gap: 8px; justify-content: center; flex-wrap: wrap;">
                    <button type="button" id="cc-template-college" style="padding: 6px 12px; border-radius: 8px; background: rgba(194,168,120,0.12); border: 1px solid rgba(194,168,120,0.35); color: var(--accent); font-size: 12px; font-weight: 600; cursor: pointer;">Add College Day</button>
                    <button type="button" id="cc-template-exam" style="padding: 6px 12px; border-radius: 8px; background: rgba(59,130,246,0.12); border: 1px solid rgba(59,130,246,0.35); color: #60a5fa; font-size: 12px; font-weight: 600; cursor: pointer;">Add Exam Prep</button>
                  </div>
                ` : ''}
              </div>
            ` : priorityActions.map(action => `
              <div class="priority-action-row" style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; border-radius: 8px; background: rgba(255,255,255,0.02); border: 1px solid var(--border-color); gap: 12px;">
                <div style="display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0;">
                  <input type="checkbox" class="cc-task-checkbox" data-id="${action.id}" data-type="${action.type}" style="width: 16px; height: 16px; cursor: pointer; accent-color: var(--accent);">
                  <div style="min-width: 0; flex: 1;">
                    <div style="font-size: 13px; font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                      ${escapeHtml(action.title)}
                    </div>
                    <div style="font-size: 11px; color: var(--text-secondary); display: flex; align-items: center; gap: 6px; margin-top: 2px;">
                      <span style="padding: 1px 6px; border-radius: 4px; background: rgba(255,255,255,0.05); font-weight: 600;">${escapeHtml(action.badge)}</span>
                      <span>·</span>
                      <span style="color: ${action.isOverdue ? '#ef4444' : 'inherit'}; font-weight: ${action.isOverdue ? '700' : '400'};">
                        ${action.isOverdue ? '⚠️ Overdue' : action.due}
                      </span>
                    </div>
                  </div>
                </div>

                <div style="display: flex; align-items: center; gap: 6px;">
                  <button class="cc-action-focus-btn" data-id="${action.id}" data-title="${encodeURIComponent(action.title)}" title="Start focus session" style="background: none; border: 1px solid var(--border-color); color: var(--text-secondary); border-radius: 6px; padding: 4px 8px; font-size: 11px; cursor: pointer;">
                    🎯 Focus
                  </button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>

        <!-- 7-Day Weekly Outlook Strip -->
        <div class="card" style="padding: 20px; border-radius: 14px; background: var(--bg-card); border: 1px solid var(--border-color);">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
            <h3 style="font-size: 16px; font-weight: 700; margin: 0; color: var(--text-primary);">This Week</h3>
            <span style="font-size: 12px; color: var(--text-secondary);">Done vs planned</span>
          </div>

          <div style="display: grid; grid-template-columns: repeat(7, 1fr); gap: 8px;">
            ${weeklyDays.map(day => `
              <div class="cc-week-day-pill" data-date="${day.dateStr}" style="display: flex; flex-direction: column; align-items: center; padding: 10px 4px; border-radius: 10px; background: ${day.isToday ? 'rgba(212, 175, 55, 0.15)' : 'rgba(255,255,255,0.02)'}; border: 1px solid ${day.isToday ? 'var(--accent)' : 'var(--border-color)'}; cursor: pointer; transition: all 0.2s ease;">
                <span style="font-size: 11px; font-weight: 600; color: ${day.isToday ? 'var(--accent)' : 'var(--text-secondary)'}; text-transform: uppercase;">
                  ${day.dayName}
                </span>
                <span style="font-size: 15px; font-weight: 800; color: var(--text-primary); margin: 4px 0;">
                  ${day.dayNum}
                </span>
                <span style="font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 6px; background: ${day.totalCount > 0 ? (day.doneCount === day.totalCount ? 'rgba(16, 185, 129, 0.2)' : 'rgba(255,255,255,0.06)') : 'transparent'}; color: ${day.totalCount > 0 ? (day.doneCount === day.totalCount ? '#10b981' : 'var(--text-secondary)') : 'transparent'};">
                  ${day.totalCount > 0 ? `${day.doneCount}/${day.totalCount}` : '-'}
                </span>
              </div>
            `).join('')}
          </div>
        </div>
      </div>

      <!-- RIGHT COLUMN: Focus & Quick Utilities -->
      <div style="display: flex; flex-direction: column; gap: 20px;">
        <!-- Quick Focus / Pomodoro Mini Widget -->
        <div class="card" style="padding: 20px; border-radius: 14px; background: var(--bg-card); border: 1px solid var(--border-color); text-align: center;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
            <span style="font-size: 13px; font-weight: 700; color: var(--text-primary); text-transform: uppercase; letter-spacing: 0.05em;">Quick Focus</span>
            <span id="cc-timer-mode-label" style="font-size: 11px; color: var(--accent); font-weight: 600;">Deep Work</span>
          </div>

          <!-- Timer Display -->
          <div id="cc-timer-display" style="font-size: 44px; font-weight: 900; letter-spacing: -0.02em; color: var(--text-primary); margin: 12px 0;">
            ${formatTime(miniTimerSecondsLeft)}
          </div>

          <!-- Controls -->
          <div style="display: flex; justify-content: center; gap: 10px; margin-bottom: 16px;">
            <button id="cc-timer-toggle-btn" class="btn-primary" style="padding: 8px 24px; font-size: 13px; font-weight: 700; border-radius: 8px; cursor: pointer;">
              ${miniTimerIsRunning ? 'Pause' : 'Start Focus'}
            </button>
            <button id="cc-timer-reset-btn" class="btn-secondary" style="padding: 8px 14px; font-size: 13px; font-weight: 600; border-radius: 8px; background: rgba(255,255,255,0.05); border: 1px solid var(--border-color); color: var(--text-secondary); cursor: pointer;">
              Reset
            </button>
          </div>

          <!-- Presets -->
          <div style="display: flex; justify-content: center; gap: 6px;">
            <button class="cc-timer-preset-btn" data-mins="25" data-mode="Deep Work" style="padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 600; background: rgba(255,255,255,0.04); border: 1px solid var(--border-color); color: var(--text-secondary); cursor: pointer;">
              25m Deep
            </button>
            <button class="cc-timer-preset-btn" data-mins="50" data-mode="Study Block" style="padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 600; background: rgba(255,255,255,0.04); border: 1px solid var(--border-color); color: var(--text-secondary); cursor: pointer;">
              50m Block
            </button>
            <button class="cc-timer-preset-btn" data-mins="5" data-mode="Short Break" style="padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 600; background: rgba(255,255,255,0.04); border: 1px solid var(--border-color); color: var(--text-secondary); cursor: pointer;">
              5m Break
            </button>
          </div>
        </div>

        <!-- Wellbeing & Daily Core Widget -->
        <div class="card" style="padding: 20px; border-radius: 14px; background: var(--bg-card); border: 1px solid var(--border-color);">
          <h4 style="font-size: 14px; font-weight: 700; margin: 0 0 14px 0; color: var(--text-primary);">
            Today's Summary
          </h4>

          <div style="display: flex; flex-direction: column; gap: 12px;">
            <!-- Level & Streak -->
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; border-radius: 8px; background: rgba(255,255,255,0.02); border: 1px solid var(--border-color);">
              <div>
                <div style="font-size: 13px; font-weight: 700; color: var(--text-primary);">Level ${gamification.level || 1} Builder</div>
                <div style="font-size: 11px; color: var(--text-secondary);">${gamification.xp || 0} Total XP</div>
              </div>
              <div style="font-size: 12px; font-weight: 800; color: var(--accent); display: flex; align-items: center; gap: 4px;">
                🔥 ${gamification.streak || 0} Day Streak
              </div>
            </div>

            <!-- Spending Today -->
            <div style="display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; border-radius: 8px; background: rgba(255,255,255,0.02); border: 1px solid var(--border-color);">
              <div>
                <div style="font-size: 13px; font-weight: 700; color: var(--text-primary);">Spent Today</div>
                <div style="font-size: 11px; color: var(--text-secondary);">Logged expenses</div>
              </div>
              <div style="font-size: 14px; font-weight: 800; color: ${todaySpend > 0 ? '#f59e0b' : 'var(--text-secondary)'};">
                ${formatCurrency(todaySpend, { currency: 'INR' })}
              </div>
            </div>

            <!-- Workspace Quick Shortcuts -->
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 4px;">
              <button id="cc-nav-academic" style="padding: 10px; border-radius: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--border-color); color: var(--text-primary); font-size: 12px; font-weight: 600; cursor: pointer; text-align: left;">
                🎓 Study & Classes
              </button>
              <button id="cc-nav-finance" style="padding: 10px; border-radius: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--border-color); color: var(--text-primary); font-size: 12px; font-weight: 600; cursor: pointer; text-align: left;">
                💰 Money
              </button>
              <button id="cc-nav-wellbeing" style="padding: 10px; border-radius: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--border-color); color: var(--text-primary); font-size: 12px; font-weight: 600; cursor: pointer; text-align: left;">
                🌿 Health
              </button>
              <button id="cc-nav-ai" style="padding: 10px; border-radius: 8px; background: rgba(255,255,255,0.03); border: 1px solid var(--border-color); color: var(--text-primary); font-size: 12px; font-weight: 600; cursor: pointer; text-align: left;">
                ✨ Assistant
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  // 4. Attach Event Handlers
  attachCommandCenterEvents(container, tasks, habits, habitLogs, hydration);
}

/**
 * Attaches interactive listeners to Command Center elements.
 */
function attachCommandCenterEvents(container, tasks, habits, habitLogs, hydration) {
  // Starter templates for brand-new empty accounts
  const applyStarterTemplate = (kind) => {
    const todayStr = new Date().toLocaleDateString('en-CA');
    const existing = getStorageItem('tasks', []);
    const now = Date.now();
    const presets = kind === 'exam'
      ? [
          { title: 'Review key notes & formulas', category: 'study', priority: 'high' },
          { title: 'Solve 1 past paper (timed)', category: 'study', priority: 'high' },
          { title: 'Revise weak topics with flashcards', category: 'study', priority: 'medium' }
        ]
      : [
          { title: 'Plan top 3 priorities for today', category: 'personal', priority: 'high' },
          { title: 'Review today’s lecture notes', category: 'study', priority: 'medium' },
          { title: 'Complete one 25-min focus session', category: 'study', priority: 'medium' }
        ];
    const created = presets.map((p, idx) => ({
      id: `t_tpl_${now}_${idx}`,
      title: p.title,
      desc: '',
      date: todayStr,
      category: p.category,
      priority: p.priority,
      status: 'todo',
      completed: false,
      updated_at: now
    }));
    setStorageItem('tasks', [...existing, ...created]);
    renderCommandCenter();
  };

  const tplCollegeBtn = container.querySelector('#cc-template-college');
  const tplExamBtn = container.querySelector('#cc-template-exam');
  if (tplCollegeBtn) tplCollegeBtn.addEventListener('click', () => applyStarterTemplate('college'));
  if (tplExamBtn) tplExamBtn.addEventListener('click', () => applyStarterTemplate('exam'));

  // Quick Task button
  const quickTaskBtn = container.querySelector('#cc-quick-task-btn');
  if (quickTaskBtn) {
    quickTaskBtn.addEventListener('click', () => {
      const addBtn = document.getElementById('add-task-btn');
      if (addBtn) addBtn.click();
    });
  }

  // Quick Capture button
  const quickCaptureBtn = container.querySelector('#cc-open-capture-btn');
  if (quickCaptureBtn) {
    quickCaptureBtn.addEventListener('click', () => {
      const overlay = document.getElementById('quick-capture-modal-overlay');
      if (overlay) {
        overlay.classList.remove('hidden');
        const input = document.getElementById('quick-capture-input');
        if (input) input.focus();
      }
    });
  }

  // Add water button
  const addWaterBtn = container.querySelector('#cc-add-water-btn');
  if (addWaterBtn) {
    addWaterBtn.addEventListener('click', () => {
      const current = getStorageItem('hydration', { water: 0, target: 2000 });
      current.water = (Number(current.water) || 0) + 250;
      setStorageItem('hydration', current);
      addXP(5);
      logDailyActivity('water', 1);
      renderCommandCenter();
    });
  }

  // Next Best Action CTA
  const nextActionBtn = container.querySelector('#cc-next-action-btn');
  if (nextActionBtn) {
    nextActionBtn.addEventListener('click', () => {
      const actionType = nextActionBtn.dataset.actionType;
      const targetId = nextActionBtn.dataset.targetId;

      if (actionType === 'academic') {
        if (typeof window.switchMainView === 'function') {
          window.switchMainView('academic');
        }
      } else if (actionType === 'habit') {
        const todayStr = new Date().toLocaleDateString('en-CA');
        markHabitDoneCanonical(targetId, todayStr);
        addXP(15);
        logDailyActivity('habit', 1);
        renderCommandCenter();
      } else if (actionType === 'task') {
        // Toggle mini timer with that task
        miniTimerSecondsLeft = 25 * 60;
        miniTimerTotalSeconds = 25 * 60;
        startMiniTimer();
      } else if (actionType === 'done') {
        if (typeof window.switchMainView === 'function') {
          window.switchMainView('calendar');
        }
      }
    });
  }

  // Priority checkboxes
  const checkboxes = container.querySelectorAll('.cc-task-checkbox');
  checkboxes.forEach(cb => {
    cb.addEventListener('change', (e) => {
      const id = cb.dataset.id;
      const type = cb.dataset.type;

      if (type === 'task') {
        const allTasks = getStorageItem('tasks', []);
        const task = allTasks.find(t => t.id === id);
        if (task) {
          task.completed = true;
          task.completedAt = new Date().toISOString();
          setStorageItem('tasks', allTasks);
          addXP(10);
          logDailyActivity('task', 1);
        }
      } else if (type === 'habit') {
        const todayStr = new Date().toLocaleDateString('en-CA');
        markHabitDoneCanonical(id, todayStr);
        addXP(15);
        logDailyActivity('habit', 1);
      }

      renderCommandCenter();
    });
  });

  // Priority focus buttons
  const focusBtns = container.querySelectorAll('.cc-action-focus-btn');
  focusBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const title = decodeURIComponent(btn.dataset.title || 'Task');
      activeFocusTaskId = btn.dataset.id || null;
      activeFocusTaskTitle = title;
      const modeLabel = container.querySelector('#cc-timer-mode-label');
      if (modeLabel) modeLabel.textContent = title.slice(0, 18);
      startMiniTimer();
    });
  });

  // View All Tasks
  const viewAllTasksBtn = container.querySelector('#cc-view-all-tasks-btn');
  if (viewAllTasksBtn) {
    viewAllTasksBtn.addEventListener('click', () => {
      if (typeof window.switchMainView === 'function') {
        window.switchMainView('weekly');
      }
    });
  }

  // Mini Timer Controls
  const timerToggleBtn = container.querySelector('#cc-timer-toggle-btn');
  const timerResetBtn = container.querySelector('#cc-timer-reset-btn');
  const presetBtns = container.querySelectorAll('.cc-timer-preset-btn');

  if (timerToggleBtn) {
    timerToggleBtn.addEventListener('click', () => {
      if (miniTimerIsRunning) {
        pauseMiniTimer();
      } else {
        startMiniTimer();
      }
    });
  }

  if (timerResetBtn) {
    timerResetBtn.addEventListener('click', () => {
      resetMiniTimer();
    });
  }

  presetBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const mins = Number(btn.dataset.mins) || 25;
      const mode = btn.dataset.mode || 'Focus';
      pauseMiniTimer();
      miniTimerTotalSeconds = mins * 60;
      miniTimerSecondsLeft = mins * 60;
      const modeLabel = container.querySelector('#cc-timer-mode-label');
      if (modeLabel) modeLabel.textContent = mode;
      updateMiniTimerDisplay();
    });
  });

  // Weekly Outlook day pills
  const dayPills = container.querySelectorAll('.cc-week-day-pill');
  dayPills.forEach(pill => {
    pill.addEventListener('click', () => {
      if (typeof window.switchMainView === 'function') {
        window.switchMainView('weekly');
      }
    });
  });

  // Workspace shortcuts
  const wsAcademic = container.querySelector('#cc-nav-academic');
  const wsFinance = container.querySelector('#cc-nav-finance');
  const wsWellbeing = container.querySelector('#cc-nav-wellbeing');
  const wsAI = container.querySelector('#cc-nav-ai');

  if (wsAcademic) wsAcademic.addEventListener('click', () => window.switchMainView && window.switchMainView('academic'));
  if (wsFinance) wsFinance.addEventListener('click', () => window.switchMainView && window.switchMainView('finance'));
  if (wsWellbeing) wsWellbeing.addEventListener('click', () => window.switchMainView && window.switchMainView('wellbeing'));
  if (wsAI) wsAI.addEventListener('click', () => window.switchMainView && window.switchMainView('ai'));
}

/**
 * Starts the mini Pomodoro countdown.
 */
function startMiniTimer() {
  if (miniTimerIsRunning) return;
  miniTimerIsRunning = true;

  const toggleBtn = document.getElementById('cc-timer-toggle-btn');
  if (toggleBtn) toggleBtn.textContent = 'Pause';

  miniTimerInterval = setInterval(() => {
    if (miniTimerSecondsLeft > 0) {
      miniTimerSecondsLeft--;
      updateMiniTimerDisplay();
    } else {
      pauseMiniTimer();
      const minsCompleted = Math.max(1, Math.round(miniTimerTotalSeconds / 60));
      addXP(25);
      logDailyActivity('focus', minsCompleted);

      // Increment pomodoro stats
      const stats = getStorageItem('pomodoro_stats', { roundsToday: 0 });
      stats.roundsToday = (Number(stats.roundsToday) || 0) + 1;
      stats.date = new Date().toLocaleDateString('en-CA');
      setStorageItem('pomodoro_stats', stats);

      // Persist real focus session record (used by Weekly Review & connected task insights)
      const sessions = getStorageItem('pomodoro_sessions', []);
      sessions.unshift({
        id: `ps_${Date.now()}`,
        taskId: activeFocusTaskId,
        taskTitle: activeFocusTaskTitle || 'Focus Session',
        durationMinutes: minsCompleted,
        date: new Date().toLocaleDateString('en-CA'),
        timestamp: Date.now()
      });
      setStorageItem('pomodoro_sessions', sessions.slice(0, 200));

      if (activeFocusTaskId) {
        const allTasks = getStorageItem('tasks', []);
        const target = allTasks.find(t => t.id === activeFocusTaskId);
        if (target) {
          target.focusMinutes = (Number(target.focusMinutes) || 0) + minsCompleted;
          setStorageItem('tasks', allTasks);
        }
      }

      renderCommandCenter();
    }
  }, 1000);
}

/**
 * Pauses the mini Pomodoro countdown.
 */
function pauseMiniTimer() {
  if (miniTimerInterval) {
    clearInterval(miniTimerInterval);
    miniTimerInterval = null;
  }
  miniTimerIsRunning = false;
  const toggleBtn = document.getElementById('cc-timer-toggle-btn');
  if (toggleBtn) toggleBtn.textContent = 'Start Focus';
}

/**
 * Resets the mini Pomodoro timer.
 */
function resetMiniTimer() {
  pauseMiniTimer();
  miniTimerSecondsLeft = miniTimerTotalSeconds;
  updateMiniTimerDisplay();
}

/**
 * Updates timer text in DOM without full re-render.
 */
function updateMiniTimerDisplay() {
  const display = document.getElementById('cc-timer-display');
  if (display) {
    display.textContent = formatTime(miniTimerSecondsLeft);
  }
}
