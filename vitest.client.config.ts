import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The browser modules in client/, tested in Node against fakes
// (test/client/fakes.js). The page scripts (app.js, lobby.js) run in
// happy-dom instead; see test/client/page.js. The Worker tests use
// vitest.config.ts.
export default defineConfig({
  // The vendored auth helpers live in public/, which Vite would otherwise treat
  // as static assets.
  publicDir: false,
  resolve: {
    // The lobby imports the vendored auth helpers by their served paths
    // (/vendor/poietic-auth/browser.js). Only those are mapped, so absolute
    // file paths are left alone.
    alias: [{ find: /^\/(vendor\/[\w-]+\/[\w-]+\.js)$/, replacement: fileURLToPath(new URL("./public/$1", import.meta.url)) }],
  },
  test: {
    include: ["test/client/**/*.test.js"],
    environment: "node",
    coverage: { provider: "istanbul", include: ["client/*.ts"], reportsDirectory: "coverage/client" },
  },
});
