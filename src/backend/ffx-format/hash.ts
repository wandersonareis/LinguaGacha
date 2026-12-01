/** FFX Resources 产物使用 XXH64（seed 0）的 16 位小写十六进制哈希。 */
const MASK64 = (1n << 64n) - 1n;
const PRIME64_1 = 11400714785074694791n;
const PRIME64_2 = 14029467366897019727n;
const PRIME64_3 = 1609587929392839161n;
const PRIME64_4 = 9650029242287828579n;
const PRIME64_5 = 2870177450012600261n;

function rotl64(value: bigint, bits: bigint): bigint {
  return ((value << bits) | (value >> (64n - bits))) & MASK64;
}

function read_u32_le(bytes: Uint8Array, offset: number): bigint {
  return (
    (BigInt(bytes[offset] ?? 0) |
      (BigInt(bytes[offset + 1] ?? 0) << 8n) |
      (BigInt(bytes[offset + 2] ?? 0) << 16n) |
      (BigInt(bytes[offset + 3] ?? 0) << 24n)) &
    MASK64
  );
}

function read_u64_le(bytes: Uint8Array, offset: number): bigint {
  return (read_u32_le(bytes, offset) | (read_u32_le(bytes, offset + 4) << 32n)) & MASK64;
}

function round64(accumulator: bigint, input: bigint): bigint {
  accumulator = (accumulator + input * PRIME64_2) & MASK64;
  return (rotl64(accumulator, 31n) * PRIME64_1) & MASK64;
}

function merge_round(accumulator: bigint, value: bigint): bigint {
  accumulator ^= round64(0n, value);
  return (accumulator * PRIME64_1 + PRIME64_4) & MASK64;
}

/** 计算 UTF-8 文本的 XXH64；空字符串也遵循同一规则。 */
export function xxh64_hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  let hash: bigint;

  if (bytes.length >= 32) {
    let v1 = (PRIME64_1 + PRIME64_2) & MASK64;
    let v2 = PRIME64_2;
    let v3 = 0n;
    let v4 = -PRIME64_1 & MASK64;
    while (offset + 32 <= bytes.length) {
      v1 = round64(v1, read_u64_le(bytes, offset));
      v2 = round64(v2, read_u64_le(bytes, offset + 8));
      v3 = round64(v3, read_u64_le(bytes, offset + 16));
      v4 = round64(v4, read_u64_le(bytes, offset + 24));
      offset += 32;
    }
    hash = (rotl64(v1, 1n) + rotl64(v2, 7n) + rotl64(v3, 12n) + rotl64(v4, 18n)) & MASK64;
    hash = merge_round(hash, v1);
    hash = merge_round(hash, v2);
    hash = merge_round(hash, v3);
    hash = merge_round(hash, v4);
  } else {
    hash = PRIME64_5;
  }

  hash = (hash + BigInt(bytes.length)) & MASK64;
  while (offset + 8 <= bytes.length) {
    hash ^= round64(0n, read_u64_le(bytes, offset));
    hash = (rotl64(hash, 27n) * PRIME64_1 + PRIME64_4) & MASK64;
    offset += 8;
  }
  if (offset + 4 <= bytes.length) {
    hash ^= (read_u32_le(bytes, offset) * PRIME64_1) & MASK64;
    hash = (rotl64(hash, 23n) * PRIME64_2 + PRIME64_3) & MASK64;
    offset += 4;
  }
  while (offset < bytes.length) {
    hash ^= (BigInt(bytes[offset]!) * PRIME64_5) & MASK64;
    hash = (rotl64(hash, 11n) * PRIME64_1) & MASK64;
    offset += 1;
  }

  hash ^= hash >> 33n;
  hash = (hash * PRIME64_2) & MASK64;
  hash ^= hash >> 29n;
  hash = (hash * PRIME64_3) & MASK64;
  hash ^= hash >> 32n;
  return hash.toString(16).padStart(16, "0");
}
