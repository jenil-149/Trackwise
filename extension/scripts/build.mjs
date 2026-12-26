import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { build } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const isWebstore = process.argv.includes("--mode") && process.argv.includes("webstore");
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf-8"));

await import("./generate-icons.mjs");

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

// 1. Build side panel HTML + React UI + icons/public assets
await build({
  root: rootDir,
  plugins: [react()],
  publicDir: path.join(rootDir, "public"),
  build: {
    outDir: distDir,
    emptyOutDir: false,
    rollupOptions: {
      input: {
        sidepanel: path.join(rootDir, "sidepanel.html"),
      },
      output: {
        entryFileNames: "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});

// 2. Build self-contained MV3 background service worker (single ESM file)
await build({
  root: rootDir,
  publicDir: false,
  build: {
    outDir: distDir,
    emptyOutDir: false,
    lib: {
      entry: path.join(rootDir, "src/background/service-worker.ts"),
      formats: ["es"],
      fileName: () => "background.js",
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});

// 3. Build single-file IIFE content scripts (ISOLATED + MAIN world; no external chunk imports)
for (const [entryRel, outName] of [
  ["src/content/content-script.ts", "content-script.js"],
  ["src/content/page-bridge.ts", "page-bridge.js"],
]) {
  await build({
    root: rootDir,
    publicDir: false,
    build: {
      outDir: distDir,
      emptyOutDir: false,
      lib: {
        entry: path.join(rootDir, entryRel),
        name: outName.replace(/[^a-zA-Z0-9]/g, "_"),
        formats: ["iife"],
        fileName: () => outName,
      },
    },
  });
}

// 4. Emit clean manifest.json using extension/package.json as the single version source.
// Strip public RSA "key" and localhost host_permissions when --mode webstore is selected.
const templatePath = path.join(rootDir, "public/manifest.template.json");
const manifest = JSON.parse(fs.readFileSync(templatePath, "utf-8"));
manifest.version = pkg.version;
if (isWebstore) {
  delete manifest.key;
  if (Array.isArray(manifest.host_permissions)) {
    manifest.host_permissions = manifest.host_permissions.filter(
      (origin) => !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(origin),
    );
  }
}
fs.writeFileSync(path.join(distDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
fs.rmSync(path.join(distDir, "manifest.template.json"), { force: true });

console.log(`Built Trackwise MV3 extension v${pkg.version} (${isWebstore ? "webstore" : "unpacked"}) -> dist/`);
