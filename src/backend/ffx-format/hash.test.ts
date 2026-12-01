import { describe, expect, it } from "vitest";

import { xxh64_hex } from "./hash";

describe("FFX XXH64", () => {
  it("calcula os vetores estáveis do formato", () => {
    expect(xxh64_hex("")).toBe("ef46db3751d8e999");
    expect(xxh64_hex("a")).toBe("d24ec4f1a98c6e5b");
    expect(xxh64_hex("abc")).toBe("44bc2cf5ad770999");
  });
});
