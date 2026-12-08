import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => {
  const isPages = mode === "pages";
  return {
    base: isPages ? "/taktsheet/" : "/",
    plugins: [react(), tailwindcss()],
    define: {
      __TAKTSHEET_DEMO_ONLY__: JSON.stringify(isPages),
      __TAKTSHEET_VERSION__: JSON.stringify("0.3.0")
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
