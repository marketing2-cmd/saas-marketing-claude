/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        // PAGANÓS+: laranja da marca, preto e branco
        brand: {
          50: "#FFF6F1", 100: "#FFEDE3", 200: "#FFD3BD", 300: "#FFB27A", 400: "#FF8A3D",
          500: "#FF5A1F", 600: "#F0480C", 700: "#C2410C", 800: "#9A3412", 900: "#7C2D12",
        },
        ink: "#0A0A0A",
      },
      fontFamily: { sans: ["var(--font-sans)", "system-ui", "sans-serif"] },
    },
  },
  plugins: [],
};
