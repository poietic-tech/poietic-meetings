// Copies @poietic-tech/auth's browser entry point into public/, where the
// lobby loads it as a module: the pages have no bundler. Run after bumping
// @poietic-tech/auth (npm run vendor:auth); test/client/vendor.test.js fails
// while the copies differ from the installed package.
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const FILES = ["browser.js", "constants.js"];
export const from = (f) => fileURLToPath(new URL(`../node_modules/@poietic-tech/auth/dist/${f}`, import.meta.url));
export const to = (f) => fileURLToPath(new URL(`../public/vendor/poietic-auth/${f}`, import.meta.url));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(fileURLToPath(new URL("../public/vendor/poietic-auth/", import.meta.url)), { recursive: true });
  for (const f of FILES) copyFileSync(from(f), to(f));
}
