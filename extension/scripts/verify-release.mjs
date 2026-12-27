import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.resolve(__dirname, "..");
const repoDir = path.resolve(extDir, "..");
const distDir = path.join(extDir, "dist");
const isWebstore = process.argv.includes("--mode") && process.argv.includes("webstore");

const pkg = JSON.parse(fs.readFileSync(path.join(extDir, "package.json"), "utf-8"));
const version = pkg.version;
if (!/^\d+\.\d+\.\d+(-[a-z0-9.]+)?$/i.test(version)) {
  throw new Error(`Invalid SemVer in extension/package.json: ${version}`);
}

// 1. Cross-repo version consistency check
const template = JSON.parse(fs.readFileSync(path.join(extDir, "public/manifest.template.json"), "utf-8"));
if (template.version !== version) {
  throw new Error(`Version drift: manifest.template.json (${template.version}) != package.json (${version})`);
}
for (const rel of [
  "frontend/src/app/api/extension/download/route.ts",
  "frontend/src/components/extension-connect-panel.tsx",
]) {
  const full = path.join(repoDir, rel);
  if (!fs.existsSync(full)) continue;
  const text = fs.readFileSync(full, "utf-8");
  const match = text.match(/const\s+EXTENSION_VERSION\s*=\s*["']([^"']+)["']/);
  if (!match || match[1] !== version) {
    throw new Error(`Version drift in ${rel}: found ${match?.[1] ?? "none"}, expected ${version}`);
  }
}

// 2. Built MV3 manifest & required asset verification
const manifestPath = path.join(distDir, "manifest.json");
if (!fs.existsSync(manifestPath)) {
  throw new Error("Missing dist/manifest.json — run build before verify-release.");
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
if (manifest.manifest_version !== 3) {
  throw new Error(`Expected manifest_version 3, got ${manifest.manifest_version}`);
}
if (manifest.version !== version) {
  throw new Error(`Built manifest version (${manifest.version}) != package.json (${version})`);
}
for (const iconPath of Object.values(manifest.icons ?? {})) {
  if (!fs.existsSync(path.join(distDir, iconPath))) {
    throw new Error(`Missing icon asset in dist/: ${iconPath}`);
  }
}
if (!fs.existsSync(path.join(distDir, manifest.background?.service_worker ?? ""))) {
  throw new Error("Missing MV3 background service worker in dist/");
}
if (!fs.existsSync(path.join(distDir, manifest.side_panel?.default_path ?? ""))) {
  throw new Error("Missing MV3 side_panel HTML in dist/");
}

// 3. Policy & web-app archive checks
if (isWebstore) {
  if ("key" in manifest) {
    throw new Error("Web Store manifest must not include public RSA 'key'.");
  }
  const localhostPerms = (manifest.host_permissions ?? []).filter((origin) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(origin),
  );
  if (localhostPerms.length > 0) {
    throw new Error(`Web Store manifest must not include localhost host_permissions: ${localhostPerms.join(", ")}`);
  }
} else {
  const webDownloadZip = path.join(repoDir, "frontend/public/downloads", `trackwise-extension-v${version}.zip`);
  if (!fs.existsSync(webDownloadZip)) {
    throw new Error(`Missing web download archive: ${path.relative(repoDir, webDownloadZip)}`);
  }
}

console.log(
  `Verified Trackwise MV3 release v${version} (${isWebstore ? "webstore" : "unpacked"}): versions aligned, assets present, permissions valid.`,
);
