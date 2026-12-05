module.exports = {
  content: ['./src/views/**/*.ts', './src/client/**/*.{ts,tsx}', './src/shared/{pz,public}-classes.ts'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Identidade do Pazo: preto e branco, ultramar só em detalhes (src/styles/tailwind.css).
        pz: {
          bg: 'var(--pz-bg)',
          panel: 'var(--pz-panel)',
          soft: 'var(--pz-soft)',
          line: 'var(--pz-line)',
          control: 'var(--pz-control)',
          ink: 'var(--pz-ink)',
          muted: 'var(--pz-muted)',
          primary: 'var(--pz-primary)',
          'primary-hover': 'var(--pz-primary-hover)',
          'on-primary': 'var(--pz-on-primary)',
          accent: 'var(--pz-accent)',
          'accent-soft': 'var(--pz-accent-soft)',
          whatsapp: 'var(--pz-whatsapp)',
          'whatsapp-soft': 'var(--pz-whatsapp-soft)',
          instagram: 'var(--pz-instagram)',
          'instagram-soft': 'var(--pz-instagram-soft)',
          attention: 'var(--pz-attention)',
          'attention-mark': 'var(--pz-attention-mark)',
          'attention-soft': 'var(--pz-attention-soft)',
          success: 'var(--pz-success)',
          'success-soft': 'var(--pz-success-soft)',
          danger: 'var(--pz-danger)',
          'danger-soft': 'var(--pz-danger-soft)',
        },
      },
      fontFamily: {
        sans: ["'Onest'", 'ui-sans-serif', 'system-ui', 'sans-serif'],
        pz: ["'Onest'", 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
