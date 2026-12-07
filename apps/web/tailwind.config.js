/** @type {import('tailwindcss').Config} */
const v = (name) => `var(--${name})`;
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    fontFamily: {
      sans: ['Inter', 'system-ui', 'sans-serif'],
      mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
    },
    fontSize: {
      xs: ['12px', '16px'],
      sm: ['13px', '18px'],
      base: ['14px', '20px'],
      md: ['16px', '22px'],
      lg: ['20px', '26px'],
      xl: ['24px', '30px'],
      '2xl': ['32px', '38px'],
    },
    extend: {
      colors: {
        bg: v('bg'),
        s1: v('surface-1'),
        s2: v('surface-2'),
        s3: v('surface-3'),
        line: v('border'),
        'line-strong': v('border-strong'),
        ink1: v('ink-1'),
        ink2: v('ink-2'),
        ink3: v('ink-3'),
        accent: v('accent'),
        'accent-dim': v('accent-dim'),
        token: v('token'),
        wallet: v('wallet'),
        pool: v('pool'),
        entity: v('entity'),
        program: v('program'),
        cluster: v('cluster'),
        'risk-low': v('risk-low'),
        'risk-medium': v('risk-medium'),
        'risk-high': v('risk-high'),
        'risk-critical': v('risk-critical'),
        'risk-unknown': v('risk-unknown'),
      },
      borderRadius: { ctl: '6px', card: '10px' },
    },
  },
  plugins: [],
};
