// 10. UTILITÁRIOS
let toastTimer: ReturnType<typeof setTimeout>;
export function showToast(msg, color = 'emerald') {
  if (typeof window !== 'undefined' && window.showToast && window.showToast !== showToast) {
    return window.showToast(msg, color);
  }
  const toast = document.getElementById('toastNotification');
  const toastMsg = document.getElementById('toastMsg');
  const toastIcon = document.getElementById('toastIcon');

  if (!toast || !toastMsg) return;

  toastMsg.textContent = msg;
  if (color === 'amber') {
    toast.dataset.toastTone = 'warning';
    toastIcon.className = 'fa-solid fa-triangle-exclamation pazo-toast-icon is-warning';
  } else if (color === 'rose') {
    toast.dataset.toastTone = 'error';
    toastIcon.className = 'fa-solid fa-circle-exclamation pazo-toast-icon is-error';
  } else {
    toast.dataset.toastTone = 'success';
    toastIcon.className = 'fa-solid fa-circle-check pazo-toast-icon is-success';
  }

  toast.classList.remove('translate-y-20', 'opacity-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('translate-y-20', 'opacity-0');
  }, 3000);
}
