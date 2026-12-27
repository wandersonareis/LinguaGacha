import { cp, mkdir, rm } from "node:fs/promises";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const plugins_root = path.join(root, "builtin", "plugins");
const plugin_id = "ff-series";
const plugin_root = path.join(plugins_root, plugin_id);
const external = (id) =>
  id.startsWith("node:") || id === "original-fs" || builtinModules.includes(id);

/** 宿主与插件都打成单文件 ESM，运行时不需要应用源码或 node_modules。 */
async function bundle(entry, out_dir, file_name) {
  await build({
    configFile: false,
    publicDir: false,
    logLevel: "warn",
    build: {
      target: "node24",
      outDir: out_dir,
      emptyOutDir: false,
      minify: false,
      sourcemap: false,
      lib: {
        entry,
        formats: ["es"],
        fileName: () => file_name,
      },
      rollupOptions: { external },
    },
  });
}

await rm(path.join(plugins_root, "ffx"), { recursive: true, force: true });
await mkdir(plugin_root, { recursive: true });
await rm(path.join(plugins_root, "plugin-host.mjs"), { force: true });
await rm(path.join(plugin_root, "index.mjs"), { force: true });

await bundle(
  path.join(root, "src", "backend", "plugin", "host-entry.ts"),
  plugins_root,
  "plugin-host.mjs",
);
await bundle(path.join(root, "src", "plugins", plugin_id, "index.ts"), plugin_root, "index.mjs");
await cp(
  path.join(root, "src", "plugins", plugin_id, "manifest.json"),
  path.join(plugin_root, "manifest.json"),
);

console.log(`[plugins] host and ${plugin_id} plugin built.`);
