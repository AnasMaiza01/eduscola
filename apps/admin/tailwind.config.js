import colors from 'tailwindcss/colors';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // The EduScola identity (logo green, teal accent, navy) — the same values as the
        // design tokens in apps/web/src/index.css and tailwind.config.js; keep them in step.
        // brand-500 is the logo green (fills only: 2.26:1 on white); text and buttons use 600+.
        brand: { 50: '#ECFDF5', 100: '#D0FAE6', 200: '#A3F3CE', 300: '#66E6AF', 400: '#27D48F', 500: '#01C57E', 600: '#078359', 700: '#066A4A', 800: '#08543C', 900: '#084533', 950: '#02271D' },
        accent: colors.teal,
        navy: { 50: '#F3F6F8', 100: '#E4EAEF', 200: '#C8D3DC', 300: '#A1B2C0', 400: '#74899B', 500: '#566D80', 600: '#415668', 700: '#304353', 800: '#1D2F3C', 900: '#152430', 950: '#0D1826' },
        surface: colors.slate,
      },
      fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'] },
      boxShadow: {
        card: '0 1px 2px 0 rgb(0 0 0 / 0.04), 0 8px 24px -8px rgb(0 0 0 / 0.12)',
        elevated: '0 1px 2px 0 rgb(0 0 0 / 0.04), 0 8px 24px -8px rgb(0 0 0 / 0.12)',
      },
    },
  },
  plugins: [],
};
