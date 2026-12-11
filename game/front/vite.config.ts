import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Бекенд по умолчанию слушает 8067 (BACKEND_PORT в game/.env).
const BACKEND_URL = process.env.VITE_BACKEND_URL ?? "http://localhost:8067";

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: {
    __SHOW_DEMO_TOOLS__: "false",
  },
  server: {
    proxy: {
      "/api": {
        target: BACKEND_URL,
        changeOrigin: true,
      },
    },
  },
}));
