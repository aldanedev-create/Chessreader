// Bundles the browser libraries into static/vendor so the app has no CDN dependency.
import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";

const out = "static/vendor";
mkdirSync(out, { recursive: true });

const common = { bundle: true, format: "esm", platform: "browser", minify: true, logLevel: "info" };

// three.js is bundled once; addons import the bare "three" specifier, resolved by the importmap.
await build({ ...common, entryPoints: { three: "three" }, outdir: out });
await build({
  ...common,
  entryPoints: { "three-orbit-controls": "three/examples/jsm/controls/OrbitControls.js" },
  external: ["three"],
  outdir: out,
});
await build({ ...common, entryPoints: { "chess-js": "chess.js" }, outdir: out });
// js-chess-engine ships CommonJS; bundling gives us a real ESM `Game` export.
await build({ ...common, entryPoints: { "js-chess-engine": "scripts/js-chess-engine-entry.mjs" }, outdir: out });

copyFileSync("node_modules/pdfjs-dist/build/pdf.min.mjs", `${out}/pdf.min.mjs`);
copyFileSync("node_modules/pdfjs-dist/build/pdf.worker.min.mjs", `${out}/pdf.worker.min.mjs`);
console.log("vendor build done");
