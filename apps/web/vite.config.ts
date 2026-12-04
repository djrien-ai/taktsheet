import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => {
  const isPages = mode === "pages";
  return {
    base: isPages ? "/taktsheet/" : "/",
    plugins: [react(), tailwindcss()],
    define: {
      __TAKTSHEET_DEMO_ONLY__: JSON.stringify(isPages)
    },
    server: {
      port: 5173,
      proxy: {
        "/api": {
          target: "http://localhost:3001",
          changeOrigin: true
        }
      }
    }
  };
});
