import { icon } from '../../shared/icons';
import { raw, renderHtml } from '../html';

const toastAppearance = {
  emerald: { tone: 'success', symbol: 'circle-check' },
  amber: { tone: 'warning', symbol: 'alert' },
  rose: { tone: 'error', symbol: 'circle-alert' },
} as const;

let toastTimer: ReturnType<typeof setTimeout>;
export function showToast(msg: string, color: keyof typeof toastAppearance = 'emerald') {
  const toast = document.getElementById('toastNotification');
  const toastMsg = document.getElementById('toastMsg');
  const toastIcon = document.getElementById('toastIcon');

  if (!toast || !toastMsg) return;

  toastMsg.textContent = msg;
  const { tone, symbol } = toastAppearance[color];
  toast.dataset.toastTone = tone;
  if (toastIcon) {
    toastIcon.className = `pz-toast-icon is-${tone}`;
    renderHtml(toastIcon, raw(icon(symbol, 'h-4 w-4')));
  }

  toast.classList.remove('translate-y-20', 'opacity-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('translate-y-20', 'opacity-0');
  }, 3000);
}
