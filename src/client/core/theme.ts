import { signal } from '@preact/signals';

export const themeDark = signal(document.documentElement.classList.contains('dark'));

export function initTheme() {
  const dark = localStorage.getItem('pazo_theme') !== 'light';
  document.documentElement.classList.toggle('dark', dark);
  themeDark.value = dark;
}

export function setTheme(dark: boolean) {
  document.documentElement.classList.toggle('dark', dark);
  localStorage.setItem('pazo_theme', dark ? 'dark' : 'light');
  themeDark.value = dark;
}
