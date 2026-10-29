import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        zinc: {
          50: 'var(--bg)',
          100: 'rgb(var(--text-rgb) / 0.035)',
          200: 'var(--border)',
          300: 'var(--border-strong)',
          400: 'var(--text-faint)',
          500: 'var(--text-dim)',
          600: 'var(--text-dim)',
          700: 'var(--surface-elev)',
          800: 'var(--border)',
          900: 'var(--surface)',
          950: 'var(--bg)',
        },
        indigo: {
          50: 'rgb(var(--accent-indigo-rgb) / 0.08)',
          100: 'rgb(var(--accent-indigo-rgb) / 0.12)',
          200: 'rgb(var(--accent-indigo-rgb) / 0.2)',
          300: 'rgb(var(--accent-indigo-rgb) / 0.36)',
          400: 'rgb(var(--accent-indigo-rgb) / 0.62)',
          500: 'var(--accent-indigo)',
          600: 'var(--accent-indigo)',
          700: 'rgb(var(--accent-indigo-rgb) / 0.86)',
          800: 'rgb(var(--accent-indigo-rgb) / 0.68)',
          900: 'rgb(var(--accent-indigo-rgb) / 0.46)',
          950: 'rgb(var(--accent-indigo-rgb) / 0.24)',
        },
        emerald: {
          300: 'rgb(var(--ok-rgb) / 0.7)',
          400: 'var(--ok)',
          500: 'var(--ok)',
          600: 'rgb(var(--ok-rgb) / 0.8)',
          700: 'rgb(var(--ok-rgb) / 0.64)',
        },
        amber: {
          300: 'rgb(var(--warn-rgb) / 0.7)',
          400: 'var(--warn)',
          500: 'var(--warn)',
          600: 'rgb(var(--warn-rgb) / 0.8)',
          700: 'rgb(var(--warn-rgb) / 0.64)',
        },
        rose: {
          300: 'rgb(var(--err-rgb) / 0.7)',
          400: 'var(--err)',
          500: 'var(--err)',
          600: 'var(--err)',
          700: 'rgb(var(--err-rgb) / 0.8)',
        },
      },
      fontFamily: {
        sans: ['Space Grotesk Variable', 'Space Grotesk', 'sans-serif'],
        mono: ['JetBrains Mono Variable', 'Cascadia Code', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  plugins: [],
} satisfies Config;