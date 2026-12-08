/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          '"SF Pro Display"',
          '"SF Pro Text"',
          "system-ui",
          "sans-serif",
        ],
      },
      colors: {
        apple: {
          redLight: "#FA243C",
          redDark: "#FA2D48",
          surfaceLight: "#F5F5F7",
          surfaceDark: "#1C1C1E",
        },
      },
    },
  },
  plugins: [],
};
