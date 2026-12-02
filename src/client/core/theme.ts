import { icon } from '../../shared/icons';
import { raw, renderHtml } from '../html';

function setThemeIcon(dark: boolean) {
  const element = document.getElementById('themeIcon');
  if (element) renderHtml(element, raw(icon(dark ? 'moon' : 'sun')));
}

// 1. TEMA (DARK / LIGHT)
export function initTheme() {
  const savedTheme = localStorage.getItem('pazo_theme');
  if (savedTheme === 'light') {
    document.documentElement.classList.remove('dark');
    setThemeIcon(false);
  } else {
    document.documentElement.classList.add('dark');
    setThemeIcon(true);
  }
}

export function toggleTheme() {
  const isDark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('pazo_theme', isDark ? 'dark' : 'light');
  setThemeIcon(isDark);
}

export function updateAccountThemeLabel() {
  const label = document.getElementById('accountThemeLabel');
  if (label)
    label.textContent = document.documentElement.classList.contains('dark')
      ? 'Modo claro'
      : 'Modo escuro';
}
