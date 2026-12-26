/**
 * Lightweight imperative Toast bus for non-blocking feedback across the app.
 * Replaces intrusive Alert.alert popups for saves, completions, and status updates.
 */

const listeners = new Set();

export function subscribeToast(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Show a sleek non-blocking toast notification.
 * @param {string} message
 * @param {'success' | 'info' | 'error' | 'warning'} [variant='success']
 * @param {number} [duration=2600]
 */
export function showToast(message, variant = 'success', duration = 2600) {
  if (!message) return;
  const payload = {
    id: `${Date.now()}-${Math.random()}`,
    message: String(message),
    variant,
    duration,
  };
  listeners.forEach((fn) => fn(payload));
}
