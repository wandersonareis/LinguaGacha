/**
 * Chave genérica de texto "gtk1" dos artefatos v4 do ff-resources.
 *
 * Forma canônica:
 * gtk1|<title>|<version>|<platform>|<part>|<locale>|<path>|<variant>|<order>|<xxh64>|<raw>
 * com o sufixo opcional |src=<locale>|dst=<locale>.
 */

export type Gtk1Key = {
  title: string;
  version: string;
  platform: string;
  part: string;
  locale: string;
  path: string;
  variant: string;
  order: number;
  xxh64: string;
  raw: string;
  src?: string;
  dst?: string;
};

const LOCALE_ALIASES: Readonly<Record<string, string>> = {
  en: "us",
  ja: "jp",
  fra: "fr",
  de: "gr",
  ita: "it",
  es: "sp",
  zh: "ch",
  ko: "kr",
  "pt-br": "br",
};

const ORDER_WIDTH = 12;
const MAX_ORDER = 999_999_999_999;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function canonical_locale(locale: string): string {
  const normalized = locale.trim().toLowerCase().replaceAll("_", "-");
  return LOCALE_ALIASES[normalized] ?? normalized;
}

function parse_hex(value: string): number | undefined {
  if (!/^[0-9a-fA-F]{2}$/u.test(value)) return undefined;
  return Number.parseInt(value, 16);
}

function decode_field(name: string, encoded: string): string {
  // Campo sem escape percentual é sempre a própria string UTF-16: codificar e
  // decodificar de novo só gastaria CPU em cada linha de arquivos grandes.
  if (!encoded.includes("%")) return encoded;
  const bytes: number[] = [];
  for (let at = 0; at < encoded.length;) {
    const char = encoded[at]!;
    if (char === "%") {
      if (at + 2 >= encoded.length) {
        throw new Error(`gtk1: ${name}: escape % incompleto em ${JSON.stringify(encoded)}`);
      }
      const byte = parse_hex(encoded.slice(at + 1, at + 3));
      if (byte === undefined) {
        throw new Error(
          `gtk1: ${name}: escape inválido ${JSON.stringify(encoded.slice(at, at + 3))} em ${JSON.stringify(encoded)}`,
        );
      }
      bytes.push(byte);
      at += 3;
      continue;
    }
    const code_point = encoded.codePointAt(at)!;
    const char_text = String.fromCodePoint(code_point);
    for (const byte of encoder.encode(char_text)) bytes.push(byte);
    at += char_text.length;
  }
  try {
    return decoder.decode(new Uint8Array(bytes));
  } catch {
    throw new Error(`gtk1: ${name}: UTF-8 inválido`);
  }
}

function parse_locale_field(name: string, encoded: string): string {
  return canonical_locale(decode_field(name, encoded));
}

function parse_order(value: string): number {
  if (!/^\d{12}$/u.test(value)) {
    throw new Error(`gtk1: order inválido: esperado 12 dígitos, veio ${JSON.stringify(value)}`);
  }
  const order = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(order) || order > MAX_ORDER) {
    throw new Error(`gtk1: order inválido: ${JSON.stringify(value)}`);
  }
  return order;
}

function parse_hash(value: string): string {
  if (!/^[0-9a-f]{16}$/u.test(value)) {
    throw new Error(
      `gtk1: xxh64 inválido: esperado 16 hex minúsculos, veio ${JSON.stringify(value)}`,
    );
  }
  return value;
}

function validate_key(key: Gtk1Key): void {
  if (key.order < 0 || key.order > MAX_ORDER || !Number.isInteger(key.order)) {
    throw new Error(`gtk1: order inválido: ${key.order}`);
  }
  parse_hash(key.xxh64);
  if (canonical_locale(key.locale) !== key.locale) {
    throw new Error(
      `gtk1: locale ${JSON.stringify(key.locale)} não é canônico (use ${JSON.stringify(canonical_locale(key.locale))})`,
    );
  }
  const has_src = key.src !== undefined;
  const has_dst = key.dst !== undefined;
  if (!has_src && !has_dst) return;
  if (!has_src || !has_dst)
    throw new Error("gtk1: par de idiomas inválido: src e dst devem vir juntos");
  if (key.src === key.dst) {
    throw new Error(`gtk1: par de idiomas inválido: src e dst iguais (${JSON.stringify(key.src)})`);
  }
  if (key.locale !== key.src && key.locale !== key.dst) {
    throw new Error(
      `gtk1: par de idiomas inválido: locale ${JSON.stringify(key.locale)} não é src nem dst`,
    );
  }
}

export function parse_gtk1(text: string): Gtk1Key {
  const parts = text.split("|");
  if (parts[0] !== "gtk1") {
    throw new Error(
      `gtk1: prefixo inválido: esperado "gtk1", veio ${JSON.stringify(parts[0] ?? "")}`,
    );
  }
  if (parts.length !== 11 && parts.length !== 13) {
    throw new Error(
      `gtk1: contagem de campos inválida: esperado 11 ou 13 campos, veio ${parts.length}`,
    );
  }
  const key: Gtk1Key = {
    title: decode_field("title", parts[1]!),
    version: decode_field("version", parts[2]!),
    platform: decode_field("platform", parts[3]!),
    part: decode_field("part", parts[4]!),
    locale: parse_locale_field("locale", parts[5]!),
    path: decode_field("path", parts[6]!),
    variant: decode_field("variant", parts[7]!),
    order: parse_order(parts[8]!),
    xxh64: parse_hash(parts[9]!),
    raw: decode_field("raw", parts[10]!),
  };
  if (parts.length === 13) {
    const src_part = parts[11]!;
    const dst_part = parts[12]!;
    if (!src_part.startsWith("src=")) {
      throw new Error(`gtk1: sufixo 1 deve ser src=<locale>, veio ${JSON.stringify(src_part)}`);
    }
    if (!dst_part.startsWith("dst=")) {
      throw new Error(`gtk1: sufixo 2 deve ser dst=<locale>, veio ${JSON.stringify(dst_part)}`);
    }
    key.src = parse_locale_field("src", src_part.slice(4));
    key.dst = parse_locale_field("dst", dst_part.slice(4));
  }
  validate_key(key);
  return key;
}

function needs_escape(value: string): boolean {
  for (const char of value) {
    const code_point = char.codePointAt(0)!;
    if (
      char === "%" ||
      char === "|" ||
      code_point < 0x20 ||
      code_point === 0x7f ||
      (code_point >= 0x80 && code_point <= 0x9f)
    ) {
      return true;
    }
  }
  return false;
}

function escape_field(value: string): string {
  if (!needs_escape(value)) return value;
  let output = "";
  for (const char of value) {
    const code_point = char.codePointAt(0)!;
    if (char === "%") {
      output += "%25";
    } else if (char === "|") {
      output += "%7C";
    } else if (
      code_point < 0x20 ||
      code_point === 0x7f ||
      (code_point >= 0x80 && code_point <= 0x9f)
    ) {
      for (const byte of encoder.encode(char)) {
        output += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
      }
    } else {
      output += char;
    }
  }
  return output;
}

export function format_gtk1(key: Gtk1Key): string {
  validate_key(key);
  const parts = [
    "gtk1",
    escape_field(key.title),
    escape_field(key.version),
    escape_field(key.platform),
    escape_field(key.part),
    escape_field(key.locale),
    escape_field(key.path),
    escape_field(key.variant),
    String(key.order).padStart(ORDER_WIDTH, "0"),
    key.xxh64,
    escape_field(key.raw),
  ];
  if (key.src !== undefined) parts.push(`src=${escape_field(key.src)}`);
  if (key.dst !== undefined) parts.push(`dst=${escape_field(key.dst)}`);
  return parts.join("|");
}

export function is_gtk1(text: string): boolean {
  try {
    parse_gtk1(text);
    return true;
  } catch {
    return false;
  }
}

/** Identidade de agrupamento da v4: tudo da chave menos locale/xxh64/par. */
export function gtk1_coord_key(key: Gtk1Key): string {
  return JSON.stringify([
    key.title,
    key.version,
    key.platform,
    key.part,
    key.path,
    key.variant,
    key.raw,
    key.order,
  ]);
}
