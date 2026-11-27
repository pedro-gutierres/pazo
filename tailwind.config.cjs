module.exports = {
  content: ['./src/views/**/*.ts', './src/client/**/*.ts', './public/js/**/*.js'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        pazo: {
          bg: 'var(--pazo-bg)',
          panel: 'var(--pazo-panel)',
          soft: 'var(--pazo-soft)',
          text: 'var(--pazo-text)',
          muted: 'var(--pazo-muted)',
          line: 'var(--pazo-line)',
          'control-line': 'var(--pazo-control-line)',
          accent: 'var(--pazo-accent)',
          'accent-soft': 'var(--pazo-accent-soft)',
          'accent-line': 'var(--pazo-accent-line)',
          'on-accent': 'var(--pazo-on-accent)',
          danger: 'var(--pazo-danger)',
          'danger-line': 'var(--pazo-danger-line)',
          'success-line': 'var(--pazo-success-line)',
          warning: 'var(--pazo-warning)',
          'warning-line': 'var(--pazo-warning-line)',
          'warning-soft': 'var(--pazo-warning-soft)',
        },
      },
      fontFamily: {
        sans: ["'Plus Jakarta Sans'", 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
