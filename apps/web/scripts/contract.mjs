// Usage: node scripts/contract.mjs sync|check
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(root, "../api/src/contract.ts");
const target = resolve(root, "src/contract.ts");
const HEADER = "// GENERATED from apps/api/src/contract.ts by `npm run contract:sync`. Do not edit.\n";
const normalize = (s) => s.replace(/\r\n/g, "\n");
const mode = process.argv[2];

if (!existsSync(source)) {
  console.warn(`contract: ${source} not found; skipping (expected outside the monorepo)`);
  process.exit(0);
}
const expected = HEADER + normalize(readFileSync(source, "utf8"));

if (mode === "sync") {
  writeFileSync(target, expected);
  console.log("contract: synced");
} else if (mode === "check") {
  const actual = existsSync(target) ? normalize(readFileSync(target, "utf8")) : "";
  if (actual !== expected) {
    console.error("contract: src/contract.ts is out of date; run `npm run contract:sync`");
    process.exit(1);
  }
  console.log("contract: up to date");
} else {
  console.error("usage: node scripts/contract.mjs sync|check");
  process.exit(2);
}
