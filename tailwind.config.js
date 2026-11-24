/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#17233c',
        muted: '#788196',
        canvas: '#f5f6f8',
        accent: '#5167f6',
        mint: '#24b47e',
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', '"Microsoft YaHei"', 'sans-serif'],
      },
      boxShadow: {
        soft: '0 12px 40px rgba(23, 35, 60, 0.07)',
        card: '0 2px 8px rgba(23, 35, 60, 0.04)',
      },
      keyframes: {
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '25%': { transform: 'translateX(-3px)' },
          '75%': { transform: 'translateX(3px)' },
        },
        rise: {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        shake: 'shake .18s ease-in-out',
        rise: 'rise .3s ease-out both',
      },
    },
  },
  plugins: [],
}
