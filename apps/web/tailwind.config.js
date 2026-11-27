import colors from 'tailwindcss/colors';

/**
 * Build a palette that reads its values from CSS variables, so a tenant can
 * re-theme the app at RUNTIME (see src/theme.ts). The `<alpha-value>` slot is
 * what keeps opacity utilities like `bg-brand-600/40` working, and is why the
 * variables hold space-separated RGB triplets rather than hex.
 *
 * The defaults live in src/index.css (the design tokens: EduScola blue + cyan),
 * so nothing changes until a tenant picks a colour.
 */
const varPalette = (name) =>
  Object.fromEntries(
    [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((shade) => [
      shade,
      `rgb(var(--${name}-${shade}) / <alpha-value>)`,
    ]),
  );

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class', // toggled by adding/removing `dark` on <html>
  theme: {
    extend: {
      colors: {
        // EduScola blue primary, cyan accent — per-tenant overridable via CSS
        // variables. Tokens and the contrast rule: src/index.css.
        brand: varPalette('brand'),
        accent: varPalette('accent'),
        // The logo's navy, as a fixed ramp (900 is the design's navy, #0B1F44).
        // Dark surfaces, headings, and the "informational" tone that used to be
        // blue. Not themable: it is EduScola's, not the school's.
        navy: {
          50: '#F5F8FD',
          100: '#E3E8F3',
          200: '#C7D1E6',
          300: '#9FAECB',
          400: '#7283A6',
          500: '#56658A',
          600: '#3C4A6E',
          700: '#263659',
          800: '#0F2A5C',
          900: '#0B1F44',
          950: '#071530',
        },
        surface: colors.slate,
        // The shell chrome (sidebar + header): the tenant's own hue at a fixed
        // lightness, written by theme.ts. Not a `brand` shade — see chromeTint.
        chrome: {
          DEFAULT: 'rgb(var(--chrome) / <alpha-value>)',
          dark: 'rgb(var(--chrome-dark) / <alpha-value>)',
        },
      },
      fontFamily: {
        // First so flag emoji draw as flags on Windows, which has no flag glyphs
        // and shows "TN" instead of 🇹🇳 (feedback #487). The face is limited to the
        // regional-indicator codepoints (index.css), so every other character
        // falls through to Inter as before.
        sans: ['Twemoji Country Flags', 'Inter', 'Inter Fallback', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        // Headings of the public site and of the sign-in screens (the design's pairing).
        display: ['Twemoji Country Flags', 'Poppins', 'Poppins Fallback', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px 0 rgb(0 0 0 / 0.04), 0 8px 24px -8px rgb(0 0 0 / 0.12)',
        // Ported from the original eduscola design system (landing/auth surfaces).
        elevated: '0 1px 2px 0 rgb(0 0 0 / 0.04), 0 8px 24px -8px rgb(0 0 0 / 0.12)',
        glow: '0 0 0 1px rgb(var(--brand-500) / 0.2), 0 8px 40px -12px rgb(var(--brand-500) / 0.45)',
      },
      keyframes: {
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.5s ease-out both',
      },
    },
  },
  plugins: [],
};
