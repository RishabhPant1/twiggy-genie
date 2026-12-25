/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#fff4ef",
          100: "#ffe5da",
          500: "#f95a2c",
          600: "#e3461a",
          700: "#bd3511",
        },
        canvas: "#f7f6f3",
      },
    },
  },
  plugins: [],
};
