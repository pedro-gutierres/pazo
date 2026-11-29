// 1. TEMA (DARK / LIGHT)
export function initTheme() {
  const savedTheme = localStorage.getItem('pazo_theme');
  if (savedTheme === 'light') {
    document.documentElement.classList.remove('dark');
    document.getElementById('themeIcon').className = 'fa-solid fa-sun';
  } else {
    document.documentElement.classList.add('dark');
    document.getElementById('themeIcon').className = 'fa-solid fa-moon';
  }
}

export function toggleTheme() {
  const isDark = document.documentElement.classList.toggle('dark');
  localStorage.setItem('pazo_theme', isDark ? 'dark' : 'light');
  document.getElementById('themeIcon').className = isDark ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
}

export function updateAccountThemeLabel() {
  const label = document.getElementById('accountThemeLabel');
  if (label)
    label.textContent = document.documentElement.classList.contains('dark')
      ? 'Modo claro'
      : 'Modo escuro';
}
