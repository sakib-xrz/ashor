import { build } from "esbuild";

await build({
  entryPoints: {
    server: "src/server.ts",
    worker: "src/worker.ts",
    seed: "src/scripts/seed.ts",
    "load-venue": "src/scripts/load-venue.ts",
    "bulk-bookings": "src/scripts/bulk-bookings.ts",
  },
  outdir: "dist",
  bundle: true,
  packages: "external",
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  logLevel: "info",
});
