// 10. UTILITÁRIOS
let toastTimer: ReturnType<typeof setTimeout>;
export function showToast(msg: string, color: 'emerald' | 'amber' | 'rose' = 'emerald') {
  const toast = document.getElementById('toastNotification');
  const toastMsg = document.getElementById('toastMsg');
  const toastIcon = document.getElementById('toastIcon');

  if (!toast || !toastMsg) return;

  toastMsg.textContent = msg;
  if (color === 'amber') {
    toast.dataset.toastTone = 'warning';
    if (toastIcon)
      toastIcon.className = 'fa-solid fa-triangle-exclamation pz-toast-icon is-warning';
  } else if (color === 'rose') {
    toast.dataset.toastTone = 'error';
    if (toastIcon) toastIcon.className = 'fa-solid fa-circle-exclamation pz-toast-icon is-error';
  } else {
    toast.dataset.toastTone = 'success';
    if (toastIcon) toastIcon.className = 'fa-solid fa-circle-check pz-toast-icon is-success';
  }

  toast.classList.remove('translate-y-20', 'opacity-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('translate-y-20', 'opacity-0');
  }, 3000);
}
