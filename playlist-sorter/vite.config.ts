import { defineConfig } from "vite";

export default defineConfig({
  root: "native",
  envDir: ".",
  define: {"import.meta.env.VITE_NATIVE_PLATFORM": JSON.stringify(process.env.TAURI_ENV_PLATFORM || "windows")},
  base: "./",
  publicDir: "../public",
  server: {host: process.env.TAURI_DEV_HOST || "127.0.0.1", port:1420, strictPort:true},
  build: {outDir:"../dist-native", emptyOutDir:true, target:"es2022"},
  esbuild: {jsx:"automatic"}
});
