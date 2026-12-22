import type { Config } from 'tailwindcss';
import colors from 'tailwindcss/colors';

const tone = (token: string, light: string) => {
  const hex = light.slice(1);
  const fullHex = hex.length === 3 ? hex.replace(/./g, digit => digit.repeat(2)) : hex;
  const channels = fullHex.match(/../g)!.map(channel => parseInt(channel, 16)).join(' ');
  return `rgb(var(--${token}, ${channels}) / <alpha-value>)`;
};

const neutral = {
  50: 'surface-muted', 100: 'surface-hover', 200: 'border', 300: 'border-strong',
} as const;
const neutralText = {
  400: 'text-muted', 500: 'text-muted', 600: 'text-secondary', 700: 'text-secondary',
  800: 'text-primary', 900: 'text-primary',
} as const;
const accents = {
  blue: colors.blue, indigo: colors.indigo, amber: colors.amber, orange: colors.orange,
  emerald: colors.emerald, red: colors.red, rose: colors.rose, purple: colors.purple,
  violet: colors.violet,
};

function themedShades<Shade extends number>(
  palette: Record<string, Record<Shade, string>>, shades: readonly Shade[], token: (name: string, shade: Shade) => string,
) {
  return Object.fromEntries(Object.entries(palette).map(([name, values]) => [
    name, Object.fromEntries(shades.map(shade => [shade, tone(token(name, shade), values[shade])])),
  ]));
}

const neutralPalette = { slate: colors.slate, gray: colors.gray };
const surface = tone('surface', colors.white);
const borders = {
  ...themedShades(neutralPalette, [100, 200, 300], (_, shade) => neutral[shade]),
  ...themedShades(accents, [100, 200, 300], name => `border-${name}`),
  'blue-600': tone('primary', colors.blue[600]),
};

const config: Config = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      backgroundColor: {
        white: surface,
        canvas: tone('canvas', '#f3f6fb'),
        ...themedShades(neutralPalette, [50, 100, 200, 300], (_, shade) => neutral[shade]),
        ...themedShades(accents, [50, 100, 200], name => `surface-${name}`),
      },
      textColor: {
        heading: tone('text-primary', '#17243d'),
        ...themedShades({
          slate: { ...colors.slate, 400: '#53647a', 500: '#53647a' },
          gray: { ...colors.gray, 400: '#535d6d', 500: '#535d6d' },
        }, [400, 500, 600, 700, 800, 900], (_, shade) => neutralText[shade]),
        ...themedShades({
          ...accents,
          amber: { ...colors.amber, 600: '#92400e' },
          red: { ...colors.red, 600: '#b91c1c' },
        }, [500, 600, 700, 800, 900], name => `text-${name}`),
      },
      borderColor: borders,
      divideColor: borders,
      ringOffsetColor: { DEFAULT: surface, white: surface },
      colors: {
        primary: {
          50: '#eff6ff',
          100: '#dbeafe',
          200: '#bfdbfe',
          300: '#93c5fd',
          400: '#60a5fa',
          500: '#3b82f6',
          600: '#2563eb',
          700: '#1d4ed8',
          800: '#1e40af',
          900: '#1e3a8a',
          950: '#172554',
        },
        success: { DEFAULT: '#10b981', light: '#d1fae5', dark: '#065f46' },
        warning: { DEFAULT: '#f59e0b', light: '#fef3c7', dark: '#92400e' },
        danger:  { DEFAULT: '#ef4444', light: '#fee2e2', dark: '#991b1b' },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;

