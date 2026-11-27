import colors from 'tailwindcss/colors';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // The EduScola identity (logo blue, cyan accent, navy) — the same values as the
        // design tokens in apps/web/src/index.css and tailwind.config.js; keep them in step.
        // Text and buttons use brand-600 (#0A66E0, 5.3:1 on white) or darker.
        brand: { 50: '#EAF2FF', 100: '#D6E6FD', 200: '#A9CDF7', 300: '#7DB1FA', 400: '#3D8BFF', 500: '#1F7AF0', 600: '#0A66E0', 700: '#0752B8', 800: '#0A4391', 900: '#0C3973', 950: '#08224A' },
        accent: colors.cyan,
        navy: { 50: '#F5F8FD', 100: '#E3E8F3', 200: '#C7D1E6', 300: '#9FAECB', 400: '#7283A6', 500: '#56658A', 600: '#3C4A6E', 700: '#263659', 800: '#0F2A5C', 900: '#0B1F44', 950: '#071530' },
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
