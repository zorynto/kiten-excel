// Builds dist/: the pane (taskpane.html / .js / .css, icons) and manifest.xml for the address it will be hosted at.
//   ADDIN_ORIGIN=https://addins.example.jp npm run build -w excel      (default: https://localhost:3000, for development)
// Host dist/ as static files over HTTPS (Cloudflare Pages is enough), then give Excel manifest.xml.
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const at = (...p) => resolve(here, ...p);

// The add-in's own ID. Not secret. Keep it: changing it makes Excel treat the add-in as a different one.
const ID = "7c412ac0-d46a-40fc-ace0-de2fa30b72e7";
const VERSION = JSON.parse(readFileSync(at("package.json"), "utf8")).version + ".0";

const origin = (process.env.ADDIN_ORIGIN ?? "https://localhost:3000").replace(/\/+$/, "");
const u = new URL(origin);
if (u.protocol !== "https:") throw new Error("ADDIN_ORIGIN must be https: Office loads add-ins over HTTPS only");

mkdirSync(at("dist"), { recursive: true });
cpSync(at("public"), at("dist"), { recursive: true });
await build({
  entryPoints: { taskpane: at("src/main.ts") },
  outdir: at("dist"),
  bundle: true,
  format: "iife",
  target: "es2020",
  legalComments: "none",
  logLevel: "info",
});
const xml = readFileSync(at("manifest.template.xml"), "utf8").replaceAll("{{ORIGIN}}", origin).replaceAll("{{ID}}", ID).replaceAll("{{VERSION}}", VERSION);
writeFileSync(at("dist/manifest.xml"), xml);
console.log(`manifest.xml → ${origin}`);
