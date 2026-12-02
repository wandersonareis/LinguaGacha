import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { FormatPluginService } from "./format-plugin-service";

function create_service(root: string, state_path: string): FormatPluginService {
  return new FormatPluginService({
    plugins_roots: [root],
    state_path,
    host_entry: "unused-host.mjs",
    node_executable: "unused-node",
  });
}

function write_plugin(root: string, id: string, extension = `.${id}`): string {
  const directory = path.join(root, id);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, "manifest.json"),
    JSON.stringify({
      api_version: 1,
      id,
      version: "1.0.0",
      name: id,
      entry: "index.mjs",
      extensions: [extension],
      file_types: [id.toUpperCase()],
      detection: "extension",
    }),
  );
  fs.writeFileSync(
    path.join(directory, "index.mjs"),
    `export function read() { return { file_type: "${id.toUpperCase()}", items: [] }; }\n`,
  );
  return directory;
}

describe("FormatPluginService", () => {
  it("redescobre plugin adicionado após o construtor", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-plugin-reload-"));
    const root = path.join(temp.path, "plugins");
    fs.mkdirSync(root);
    const service = create_service(root, path.join(temp.path, "plugins.json"));
    expect(service.list().plugins).toEqual([]);

    write_plugin(root, "alpha");
    await service.reload();
    expect(service.list().plugins.map((plugin) => plugin.id)).toEqual(["alpha"]);
    await service.dispose();
  });

  it("remove plugin e aposenta supervisor depois da fila", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-plugin-remove-"));
    const root = path.join(temp.path, "plugins");
    fs.mkdirSync(root);
    write_plugin(root, "alpha");
    const service = create_service(root, path.join(temp.path, "plugins.json"));
    await service.reload();
    const supervisor = service.supervisor(service.plugin_for_extension(".alpha")!, "PT");
    const drain = vi.spyOn(supervisor, "drain");
    const dispose = vi.spyOn(supervisor, "dispose").mockResolvedValue(undefined);

    fs.rmSync(path.join(root, "alpha"), { recursive: true, force: true });
    await service.reload();
    await service.dispose();
    expect(drain).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    expect(drain.mock.invocationCallOrder[0]).toBeLessThan(dispose.mock.invocationCallOrder[0]!);
  });

  it("入口变化换用新宿主", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-plugin-entry-"));
    const root = path.join(temp.path, "plugins");
    fs.mkdirSync(root);
    write_plugin(root, "alpha");
    const service = create_service(root, path.join(temp.path, "plugins.json"));
    await service.reload();
    const first = service.supervisor(service.plugin_for_extension(".alpha")!, "PT");
    const dispose = vi.spyOn(first, "dispose").mockResolvedValue(undefined);

    const entry = path.join(root, "alpha", "index.mjs");
    fs.writeFileSync(entry, "export function read() { return { file_type: 'ALPHA', items: [] }; }\n");
    fs.utimesSync(entry, new Date(), new Date(Date.now() + 5_000));
    await service.reload();
    const second = service.supervisor(service.plugin_for_extension(".alpha")!, "PT");
    expect(second).not.toBe(first);
    await service.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("reload forçado troca host mesmo sem mudança", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-plugin-force-"));
    const root = path.join(temp.path, "plugins");
    fs.mkdirSync(root);
    write_plugin(root, "alpha");
    const service = create_service(root, path.join(temp.path, "plugins.json"));
    await service.reload();
    const first = service.supervisor(service.plugin_for_extension(".alpha")!, "PT");
    const dispose = vi.spyOn(first, "dispose").mockResolvedValue(undefined);

    await service.reload({ force: true });
    const second = service.supervisor(service.plugin_for_extension(".alpha")!, "PT");
    expect(second).not.toBe(first);
    await service.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it("conflito de extensão vira diagnóstico", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-plugin-conflict-"));
    const root = path.join(temp.path, "plugins");
    fs.mkdirSync(root);
    write_plugin(root, "alpha", ".shared");
    write_plugin(root, "beta", ".shared");
    const service = create_service(root, path.join(temp.path, "plugins.json"));
    const list = service.list();
    expect(list.plugins.map((plugin) => plugin.id)).toEqual(["alpha"]);
    expect(list.diagnostics).toHaveLength(1);
    await service.dispose();
  });

  it("preferência de desativação sobrevive ao reload", async () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-plugin-disabled-"));
    const root = path.join(temp.path, "plugins");
    fs.mkdirSync(root);
    write_plugin(root, "alpha");
    const service = create_service(root, path.join(temp.path, "plugins.json"));
    await service.reload();

    await service.set_enabled("alpha", false);
    await service.reload();
    expect(service.list().plugins[0]?.enabled).toBe(false);
    expect(service.known_extensions()).toEqual([]);
    await service.dispose();
  });
});
