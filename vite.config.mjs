import federation from "@originjs/vite-plugin-federation";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vite";

const SCOPE_CLASS = "care-imports-scope"; // keep in sync with src/lib/scope.ts

// Prefix every utility with a zero-specificity scope so the plug's sheet only
// styles the plug (and its portals), never care_fe's own UI.
const scopeUtilities = {
  postcssPlugin: "scope-utilities",
  Once(root) {
    root.walkAtRules("layer", (layer) => {
      if (layer.params !== "utilities") return;
      layer.walkRules((rule) => {
        for (let p = rule.parent; p && p !== layer; p = p.parent) {
          if (p.type === "rule" || /keyframes$/.test(p.name)) return;
        }
        rule.selectors = rule.selectors.map(
          (s) => `:where(.${SCOPE_CLASS}) ${s}`,
        );
      });
    });
  },
};

export default defineConfig({
  plugins: [
    federation({
      name: "care_import",
      filename: "remoteEntry.js",
      exposes: {
        "./manifest": "./src/manifest.ts",
      },
      shared: [
        "react",
        "react-dom",
        "react-i18next",
        "@tanstack/react-query",
        "raviger",
      ],
    }),
    tailwindcss(),
    react(),
  ],
  css: { postcss: { plugins: [scopeUtilities] } },
  build: {
    target: "esnext",
    minify: false,
    cssCodeSplit: false,
    modulePreload: {
      polyfill: false,
    },
    rollupOptions: {
      output: {
        format: "esm",
      },
      input: {
        main: "./src/index.ts",
      },
    },
  },
  preview: {
    port: 5273,
    allowedHosts: true,
    host: "0.0.0.0",
    cors: {
      origin: "*",
      methods: "GET,HEAD,PUT,PATCH,POST,DELETE",
      credentials: true,
    },
  },
  resolve: {
    alias: [
      {
        find: "@careConfig",
        replacement: path.resolve(__dirname, "./care.config.ts"),
      },
      { find: "@", replacement: path.resolve(__dirname, "./src") },
      // base-ui imports these CommonJS shims, whose `require("react")` would
      // bundle a second React. Use ESM versions that import the shared React.
      {
        find: /^use-sync-external-store\/shim\/with-selector(\.js)?$/,
        replacement: path.resolve(
          __dirname,
          "./src/lib/shims/useSyncExternalStoreWithSelector.ts",
        ),
      },
      {
        find: /^use-sync-external-store\/shim(\/index\.js)?$/,
        replacement: path.resolve(
          __dirname,
          "./src/lib/shims/useSyncExternalStore.ts",
        ),
      },
    ],
  },
  envPrefix: "REACT_",
});
