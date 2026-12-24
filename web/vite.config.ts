import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * The page needs nothing from the network after it has loaded, so it is not allowed to use it. The browser then
 * guarantees that settings and key presses do not leave the computer. Only in the build: the dev server needs more.
 */
const POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src data:", "connect-src 'none'",
  "base-uri 'none'", "form-action 'none'",
].join("; ");

const contentSecurityPolicy: Plugin = {
  name: "content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: POLICY }, injectTo: "head-prepend" },
  ],
};

export default defineConfig({
  base: "./", // works under any repository name and on a custom domain
  plugins: [contentSecurityPolicy],
  server: { fs: { allow: [".."] } }, // models.json and the udev rule are shared with the Python app
  test: { include: ["tests/**/*.test.ts"] },
});
