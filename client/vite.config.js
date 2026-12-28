import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Stamped once per build (not per request) — every deploy gets a unique,
// naturally-ordered version string so the backend can tell which users are
// still running an older bundle after admin flips Force Update on.
const BUILD_VERSION = new Date().toISOString();

// Writes sw-precache.js: the files public/sw.js caches at install so the app
// opens offline. Only what the offline-readable pages need (plus login and
// dashboard, where the app starts) — the whole build is ~45 MB of AI/wasm
// bundles. Any other page is cached the first time it is opened online.
const OFFLINE_ROOTS = /(pages\/(GrammarWords|GeneralAwarenessPage|IbpsPoPrep|Login|Dashboard)\.jsx|components\/ga\/(GeneralAwareness|PdfReader)\.jsx)$/;

function swPrecacheList() {
  return {
    name: "sw-precache-list",
    apply: "build",
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((c) => c.type === "chunk");
      const keep = new Set();
      const visit = (fileName) => {
        if (keep.has(fileName) || !bundle[fileName]) return;
        keep.add(fileName);
        const c = bundle[fileName];
        if (c.type !== "chunk") return;
        c.imports.forEach(visit);
        c.viteMetadata?.importedCss?.forEach((f) => keep.add(f));
        c.viteMetadata?.importedAssets?.forEach((f) => keep.add(f));
      };
      chunks.filter((c) => c.isEntry || (c.facadeModuleId && OFFLINE_ROOTS.test(c.facadeModuleId))).forEach((c) => visit(c.fileName));
      // pdf.js's worker is loaded by URL, not imported.
      Object.keys(bundle).filter((f) => /pdf\.worker/.test(f)).forEach((f) => keep.add(f));
      const files = [...keep].filter((f) => !f.endsWith(".map")).map((f) => `/${f}`);
      files.push("/manifest.json", "/logo192.png", "/logo512.png", "/favicon.png", "/favicon.ico");
      this.emitFile({
        type: "asset",
        fileName: "sw-precache.js",
        source: `self.__BUILD = ${JSON.stringify(BUILD_VERSION)};\nself.__PRECACHE = ${JSON.stringify(files)};\n`,
      });
    },
  };
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(BUILD_VERSION),
  },
  plugins: [react(), swPrecacheList()],
  server: {
    port: 5173,
    proxy: {
      // Trailing slash matters: Vite's string proxy keys match by plain prefix,
      // so a bare "/api" would ALSO catch page routes like /api-tester and
      // /api-docs (they literally start with the substring "/api") and proxy
      // them to the backend — which has no such route, hence a hard refresh
      // on those pages returned the backend's own {"detail":"Not Found"}
      // instead of Vite serving the SPA's index.html.
      "/api/": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
});
