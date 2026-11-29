/** JSON 工具可接受的文本来源，统一覆盖字符串和二进制读取结果 */
export type FfxJsonTextInput = string | Uint8Array;

/** 控制 JSON 写出格式，避免调用方直接散落缩进魔术值 */
interface FfxJsonStringifyOptions {
  indent?: number;
}

const UTF8_BOM = "\uFEFF";

function decode_text(input: FfxJsonTextInput): string {
  const text = typeof input === "string" ? input : new TextDecoder("utf-8").decode(input);
  return text.startsWith(UTF8_BOM) ? text.slice(1) : text;
}

/** 将 Python 标准库兼容的非有限数字令牌转成 JSON 可解析哨兵。 */
function replace_non_finite_tokens(text: string): string {
  let result = "";
  let in_string = false;
  let escaping = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (in_string) {
      result += char;
      if (escaping) {
        escaping = false;
      } else if (char === "\\") {
        escaping = true;
      } else if (char === '"') {
        in_string = false;
      }
      continue;
    }

    if (char === '"') {
      in_string = true;
      result += char;
      continue;
    }

    const rest = text.slice(index);
    const matched = rest.match(/^-?Infinity|^NaN/);
    if (
      matched !== null &&
      is_json_token_boundary(text[index - 1]) &&
      is_json_token_boundary(text[index + matched[0].length])
    ) {
      result += `{"__linguagacha_non_finite_json_number__":${JSON.stringify(matched[0])}}`;
      index += matched[0].length - 1;
      continue;
    }

    result += char;
  }

  return result;
}

function is_json_token_boundary(char: string | undefined): boolean {
  return char === undefined || /[\s,[\]{}:]/.test(char);
}

function revive_non_finite_numbers(_key: string, value: unknown): unknown {
  if (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === 1 &&
    "__linguagacha_non_finite_json_number__" in value
  ) {
    const token = (value as { __linguagacha_non_finite_json_number__: string })[
      "__linguagacha_non_finite_json_number__"
    ];
    if (token === "NaN") return Number.NaN;
    if (token === "Infinity") return Number.POSITIVE_INFINITY;
    if (token === "-Infinity") return Number.NEGATIVE_INFINITY;
  }
  return value;
}

/** 集中 JSON 解析与序列化；FFX 产物与宿主共享同一严格口径。 */
export class FfxJsonTool {
  public static parseStrict<value_type = unknown>(input: FfxJsonTextInput): value_type {
    const text = decode_text(input);
    try {
      return JSON.parse(text) as value_type;
    } catch (error) {
      try {
        return JSON.parse(replace_non_finite_tokens(text), revive_non_finite_numbers) as value_type;
      } catch {
        throw error;
      }
    }
  }

  public static stringifyStrict(value: unknown, options: FfxJsonStringifyOptions = {}): string {
    const indent = options.indent ?? 0;
    const text = indent > 0 ? JSON.stringify(value, null, indent) : JSON.stringify(value);
    if (text === undefined) {
      throw new TypeError("JSON serialization returned undefined.");
    }
    return text;
  }
}
