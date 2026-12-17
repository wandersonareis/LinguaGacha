import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { is_available_directory, resolve_available_directory } from "./directory-availability";

describe("directory-availability", () => {
  it("只接纳非空绝对目录", () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-directory-availability-"));
    const file_path = path.join(temp.path, "file.txt");
    fs.writeFileSync(file_path, "");

    expect(is_available_directory(temp.path)).toBe(true);
    expect(is_available_directory(` ${temp.path} `)).toBe(true);
    expect(is_available_directory(path.join(temp.path, "missing"))).toBe(false);
    expect(is_available_directory(file_path)).toBe(false);
    expect(is_available_directory("relative/directory")).toBe(false);
    expect(is_available_directory("")).toBe(false);
    expect(is_available_directory(undefined)).toBe(false);
  });

  it("按顺序取第一个可用候选", () => {
    using temp = fs.mkdtempDisposableSync(path.join(os.tmpdir(), "lg-directory-candidates-"));
    const first = path.join(temp.path, "first");
    const second = path.join(temp.path, "second");
    fs.mkdirSync(second);

    expect(resolve_available_directory([first, second])).toBe(second);
    expect(resolve_available_directory(["", "  "])).toBeUndefined();
  });
});
