/// <reference types="vitest" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";

// Data build served by the app. When a new build is generated, change it here AND in tsconfig.app.json "paths".
const DATA_BUILD = "1.60.1.71139";

export default defineConfig({
  base: "/talentcalc/",
  plugins: [react()],
  resolve: {
    alias: {
      "@data": fileURLToPath(new URL(`./data/generated/${DATA_BUILD}`, import.meta.url)),
      "@manual": fileURLToPath(new URL("./data/manual", import.meta.url)),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: { target: "es2022", sourcemap: false, chunkSizeWarningLimit: 1100 },
  test: {
    // Phase 9: the talent audit (src/**/*.audit.ts) runs only through `npm run audit:talents`.
    include: process.env.TALENT_AUDIT ? ["src/**/*.audit.ts"] : ["src/**/*.test.ts"],
    environment: "node",
  },
});
