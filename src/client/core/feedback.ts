import { signal } from '@preact/signals';

const toastAppearance = {
  emerald: { tone: 'success', symbol: 'circle-check' },
  amber: { tone: 'warning', symbol: 'alert' },
  rose: { tone: 'error', symbol: 'circle-alert' },
} as const;

export const toast = signal({
  appearance: toastAppearance.emerald as (typeof toastAppearance)[keyof typeof toastAppearance],
  message: '',
  revision: 0,
  visible: false,
});

let toastTimer: ReturnType<typeof setTimeout>;
export function showToast(message: string, color: keyof typeof toastAppearance = 'emerald') {
  toast.value = {
    appearance: toastAppearance[color],
    message,
    revision: toast.value.revision + 1,
    visible: true,
  };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.value = { ...toast.value, visible: false };
  }, 3000);
}
