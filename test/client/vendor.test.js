import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FILES, from, to } from "../../scripts/vendor-auth.mjs";

// The lobby loads @poietic-tech/auth/browser from public/vendor/, a copy. A
// bump of the package without `npm run vendor:auth` would leave the page on
// the old code while package.json claims the new.
describe("vendored @poietic-tech/auth/browser", () => {
  it.each(FILES)("public/vendor/poietic-auth/%s matches the installed package", (f) => {
    expect(readFileSync(to(f), "utf8")).toBe(readFileSync(from(f), "utf8"));
  });
});
