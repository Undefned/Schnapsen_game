import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: {
    __SHOW_DEMO_TOOLS__: mode === "development",
  },
}));
