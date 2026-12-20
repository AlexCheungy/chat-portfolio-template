import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  // The taste skill's checks write into .taste-skill/ and shots/; watching them reloads the page mid-check.
  server: { watch: { ignored: ["**/.taste-skill/**", "**/shots/**"] } },
  // Three pages: the site, the owner's inbox at /admin/ (behind Cloudflare Access) and /privacy/.
  // Client environment only: a top-level input would also become the Worker build's entry.
  environments: {
    client: {
      build: {
        rollupOptions: {
          input: {
            main: resolve(import.meta.dirname, "index.html"),
            admin: resolve(import.meta.dirname, "admin/index.html"),
            privacy: resolve(import.meta.dirname, "privacy/index.html"),
          },
        },
      },
    },
  },
  plugins: [
    react(),
    cloudflare(
      // Dev only: run chat-portfolio-api inside the same local runtime so the `API` service binding
      // resolves. The production build and deploy don't need the back-end repo checked out.
      command === "serve"
        ? { auxiliaryWorkers: [{ configPath: "../api/wrangler.jsonc" }] }
        : {},
    ),
  ],
}));
