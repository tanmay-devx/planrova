/**
 * src/utils/uiFeedback.js
 * Non-blocking toast notifications and styled confirmation modal
 * replacing native window.alert() / window.confirm() across Planrova Web.
 */

let toastContainer = null;

function ensureToastContainer() {
  if (typeof document === 'undefined') return null;
  if (toastContainer && document.body.contains(toastContainer)) return toastContainer;
  toastContainer = document.createElement('div');
  toastContainer.id = 'planrova-toast-stack';
  toastContainer.style.cssText = [
    'position:fixed',
    'bottom:84px',
    'left:50%',
    'transform:translateX(-50%)',
    'z-index:99999',
    'display:flex',
    'flex-direction:column',
    'gap:8px',
    'pointer-events:none',
    'max-width:min(420px, calc(100vw - 32px))'
  ].join(';');
  document.body.appendChild(toastContainer);
  return toastContainer;
}

export function showWebToast(message, type = 'info', durationMs = 3200) {
  const host = ensureToastContainer();
  if (!host || !message) return;

  const colors = {
    info: { bg: '#1B212C', border: 'rgba(194,168,120,0.45)', text: '#F3F1EC' },
    success: { bg: '#13241D', border: 'rgba(52,211,153,0.45)', text: '#D1FAE5' },
    error: { bg: '#2A1619', border: 'rgba(248,113,113,0.55)', text: '#FEE2E2' }
  };
  const palette = colors[type] || colors.info;

  const el = document.createElement('div');
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.textContent = String(message);
  el.style.cssText = [
    `background:${palette.bg}`,
    `border:1px solid ${palette.border}`,
    `color:${palette.text}`,
    'padding:10px 16px',
    'border-radius:10px',
    'font-size:13px',
    'font-weight:500',
    'box-shadow:0 12px 32px rgba(0,0,0,0.45)',
    'pointer-events:auto',
    'opacity:0',
    'transform:translateY(8px)',
    'transition:opacity 0.18s ease, transform 0.18s ease',
    'text-align:center'
  ].join(';');
  host.appendChild(el);

  requestAnimationFrame(() => {
    el.style.opacity = '1';
    el.style.transform = 'translateY(0)';
  });

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(() => el.remove(), 220);
  }, durationMs);
}

/**
 * Displays a styled accessible confirmation dialog and resolves to true/false.
 */
export function showConfirmDialog({
  title = 'Confirm action',
  message = 'Are you sure you want to continue?',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  danger = false
} = {}) {
  if (typeof document === 'undefined') return Promise.resolve(false);

  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:100000',
      'background:rgba(5,7,11,0.72)',
      'backdrop-filter:blur(4px)',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'padding:16px'
    ].join(';');

    const card = document.createElement('div');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.style.cssText = [
      'width:100%',
      'max-width:380px',
      'background:#171B22',
      'border:1px solid rgba(255,255,255,0.1)',
      'border-radius:16px',
      'padding:24px',
      'box-shadow:0 24px 60px rgba(0,0,0,0.55)',
      'color:#F3F1EC'
    ].join(';');

    const titleEl = document.createElement('h3');
    titleEl.textContent = title;
    titleEl.style.cssText = 'margin:0 0 8px 0;font-size:17px;font-weight:700;';

    const msgEl = document.createElement('p');
    msgEl.textContent = message;
    msgEl.style.cssText = 'margin:0 0 20px 0;font-size:13.5px;line-height:1.5;color:#9CA3AF;';

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = cancelText;
    cancelBtn.style.cssText = 'padding:9px 16px;border-radius:10px;border:1px solid rgba(255,255,255,0.12);background:transparent;color:#D1D5DB;font-size:13px;font-weight:600;cursor:pointer;';

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.textContent = confirmText;
    confirmBtn.style.cssText = `padding:9px 16px;border-radius:10px;border:none;background:${danger ? '#EF4444' : '#C2A878'};color:${danger ? '#FFFFFF' : '#0F1115'};font-size:13px;font-weight:700;cursor:pointer;`;

    btnRow.appendChild(cancelBtn);
    btnRow.appendChild(confirmBtn);
    card.appendChild(titleEl);
    card.appendChild(msgEl);
    card.appendChild(btnRow);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    const cleanup = (result) => {
      document.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      resolve(result);
    };

    const onKeyDown = (e) => {
      if (e.key === 'Escape') cleanup(false);
    };

    cancelBtn.addEventListener('click', () => cleanup(false));
    confirmBtn.addEventListener('click', () => cleanup(true));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) cleanup(false);
    });
    document.addEventListener('keydown', onKeyDown);
    confirmBtn.focus();
  });
}
