import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./", // works under any repository name and on a custom domain
  server: { fs: { allow: [".."] } }, // models.json and the udev rule are shared with the Python app
  test: { include: ["tests/**/*.test.ts"] },
});
