import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { writeFileSync, mkdirSync } from "node:fs";

const BUILD = new Date().toISOString();

export default defineConfig({
  plugins: [
    react(),
    {
      name: "version-file",
      closeBundle() {
        mkdirSync("dist", { recursive: true });
        writeFileSync("dist/version.json", JSON.stringify({ build: BUILD }));
      },
    },
  ],
  define: { __BUILD__: JSON.stringify(BUILD) },
  base: "/",
  build: { target: "es2022", chunkSizeWarningLimit: 6000 },
  optimizeDeps: { exclude: ["movi-player"] },
});
