import { xxh64_hex } from "./hash";
import type { FfxItem } from "./types";
import type { StringsBlock, StringsWriteBlock } from "./strings-common";
import {
  STRINGS_DELIMITER,
  add_strings_hash_prefix,
  create_strings_item,
  escape_strings_value,
  first_non_empty,
  strings_checksum,
} from "./strings-common";
import { canonical_locale, format_gtk1, parse_gtk1 } from "./textkey";

/**
 * O v2+ declara o par CAT no header (`source=` / `target=`). Nada de idioma
 * chumbado: sem o mapa o bloco é inválido e precisa ser re-exportado.
 */
function read_pair(metadata: StringsBlock["metadata"], rel_path: string): [string, string] {
  const { source, target, version } = metadata;
  if (source === undefined || source === "" || target === undefined || target === "") {
    throw new Error(`FFX Strings v${version ?? 2} sem source/target no header: ${rel_path}`);
  }
  return [source, target];
}

/** Lê um bloco v2/v3/v4; a linha do idioma fonte é o pristine. */
export function read_strings_v2_block(block: StringsBlock, rel_path: string): FfxItem[] {
  const [sourceLang, targetLang] = read_pair(block.metadata, rel_path);

  return [...block.rows.values()].map((row) => {
    let src = row.translations.get(sourceLang)?.text ?? "";
    if (src === "") {
      // Sem linha fonte, usa uma referência de jogo - nunca a tradução alvo.
      for (const [lang, translation] of row.translations) {
        if (lang !== targetLang && translation.text !== "") {
          src = translation.text;
          break;
        }
      }
    }
    return create_strings_item(row, block.metadata, src, rel_path);
  });
}

/** Serializa um bloco v2 com os idiomas declarados no header. */
export function render_strings_v2(block: StringsWriteBlock): string[] {
  const [sourceLang, targetLang] = read_pair(block.metadata, block.key);
  const lines = [
    `/*key=${block.key} row_count=${block.metadata.rowCount ?? block.rows.length} version=2 source=${sourceLang} target=${targetLang}*/`,
  ];

  for (const row of block.rows) {
    const translations = row.extra.ffx_translations ?? {};
    const source = translations[sourceLang];
    const target = translations[targetLang];
    const sourceText = first_non_empty(source?.source, source?.text, row.src);
    const targetText = row.translation ?? first_non_empty(target?.text, source?.target);

    const suffix = row.name === "" ? "" : `:${row.name}`;
    const prefix = `${row.id}${suffix}:${row.index}`;
    const emitted = new Set<string>();
    const emit = (lang: string, text: string, hash: string): void => {
      if (emitted.has(lang) || text === "") return;
      emitted.add(lang);
      lines.push(
        `${prefix}:${lang}${STRINGS_DELIMITER}${add_strings_hash_prefix(
          hash === "" ? strings_checksum(text) : hash,
        )} = ${escape_strings_value(text)}`,
      );
    };

    // Ordem do ff-resources: fonte, alvo e depois as referências.
    emit(sourceLang, sourceText, source?.hash ?? "");
    emit(targetLang, targetText, target?.hash ?? "");
    for (const [lang, translation] of Object.entries(translations)) {
      if (translation !== undefined) emit(lang, translation.text, translation.hash);
    }
  }

  return lines;
}

/** Serializa um bloco v3 com o campo k=<SourceKey> em cada linha. */
export function render_strings_v3(block: StringsWriteBlock): string[] {
  const [sourceLang, targetLang] = read_pair(block.metadata, block.key);
  const lines = [
    `/*key=${block.key} row_count=${block.metadata.rowCount ?? block.rows.length} version=3 source=${sourceLang} target=${targetLang}*/`,
  ];

  for (const row of block.rows) {
    const translations = row.extra.ffx_translations ?? {};
    const source = translations[sourceLang];
    const target = translations[targetLang];
    const sourceText = first_non_empty(source?.source, source?.text, row.src);
    const targetText = row.translation ?? first_non_empty(target?.text, source?.target);
    const rowKey = row.extra.ffx_row_key ?? "";

    const suffix = row.name === "" ? "" : `:${row.name}`;
    const keyField = rowKey === "" ? "" : `:k=${rowKey}`;
    const prefix = `${row.id}${suffix}${keyField}:${row.index}`;
    const emitted = new Set<string>();
    const emit = (lang: string, text: string, hash: string): void => {
      if (emitted.has(lang) || text === "") return;
      emitted.add(lang);
      lines.push(
        `${prefix}:${lang}${STRINGS_DELIMITER}${add_strings_hash_prefix(
          hash === "" ? xxh64_hex(text) : hash,
        )} = ${escape_strings_value(text)}`,
      );
    };

    emit(sourceLang, sourceText, source?.hash ?? "");
    if (targetText !== "" && !emitted.has(targetLang)) {
      emitted.add(targetLang);
      lines.push(
        `${prefix}:${targetLang}${STRINGS_DELIMITER}${add_strings_hash_prefix(
          xxh64_hex(targetText),
        )} = ${escape_strings_value(targetText)}`,
      );
    }
    for (const [lang, translation] of Object.entries(translations)) {
      if (translation !== undefined) emit(lang, translation.text, translation.hash);
    }
  }

  return lines;
}

/** Serializa um bloco v4 com k=<gtk1> por linha de idioma. */
export function render_strings_v4(block: StringsWriteBlock): string[] {
  const [sourceLang, targetLang] = read_pair(block.metadata, block.key);
  const lines = [
    `/*key=${block.key} row_count=${block.metadata.rowCount ?? block.rows.length} version=4 source=${sourceLang} target=${targetLang}*/`,
  ];

  for (const row of block.rows) {
    const translations = row.extra.ffx_translations ?? {};
    const source = translations[sourceLang];
    const target = translations[targetLang];
    const sourceText = first_non_empty(source?.source, source?.text, row.src);
    const targetText = row.translation ?? first_non_empty(target?.text, source?.target);
    const lineKeys = row.extra.ffx_line_keys ?? {};
    const rowKey = row.extra.ffx_row_key ?? "";

    const sourceKeyText = lineKeys[sourceLang] ?? rowKey;
    let parsedSource: ReturnType<typeof parse_gtk1> | undefined;
    if (sourceKeyText !== "") {
      try {
        parsedSource = parse_gtk1(sourceKeyText);
      } catch {
        parsedSource = undefined;
      }
    }

    const keyFor = (lang: string, text: string): string => {
      const stored = lineKeys[lang];
      if (stored !== undefined && stored !== "") {
        try {
          const parsed = parse_gtk1(stored);
          if (parsed.locale === canonical_locale(lang)) return format_gtk1(parsed);
        } catch {
          // cai na derivação abaixo
        }
      }
      if (parsedSource !== undefined) {
        const locale = canonical_locale(lang);
        if (locale === parsedSource.locale) return format_gtk1(parsedSource);
        if (parsedSource.src !== undefined && parsedSource.dst !== undefined) {
          if (locale === parsedSource.src || locale === parsedSource.dst) {
            return format_gtk1({ ...parsedSource, locale });
          }
          const { src: _src, dst: _dst, ...unpaired } = parsedSource;
          return format_gtk1({
            ...unpaired,
            locale,
            xxh64: xxh64_hex(text),
          });
        }
        const sourceLocale = canonical_locale(sourceLang);
        const targetLocale = canonical_locale(targetLang);
        if (sourceLocale !== targetLocale && (locale === sourceLocale || locale === targetLocale)) {
          const derived = { ...parsedSource, locale, src: sourceLocale, dst: targetLocale };
          if (locale === targetLocale && sourceText === "") {
            derived.xxh64 = xxh64_hex(text);
          }
          return format_gtk1(derived);
        }
        return format_gtk1({ ...parsedSource, locale, xxh64: xxh64_hex(text) });
      }
      if (lang === targetLang) {
        const baseText = lineKeys[sourceLang] ?? rowKey;
        if (baseText !== "") {
          try {
            const base = parse_gtk1(baseText);
            const targetLocale = canonical_locale(targetLang);
            const sourceLocale = canonical_locale(sourceLang);
            const derived = { ...base, locale: targetLocale };
            if (base.src === undefined && sourceLocale !== targetLocale) {
              derived.src = sourceLocale;
              derived.dst = targetLocale;
              if (sourceText === "") derived.xxh64 = xxh64_hex(text);
            }
            return format_gtk1(derived);
          } catch {
            // sem chave derivável
          }
        }
      }
      throw new Error(
        `FFX Strings v4: sem k=<gtk1> para a linha ${row.id}[${row.index}] lang ${lang}`,
      );
    };

    const suffix = row.name === "" ? "" : `:${row.name}`;
    const emitted = new Set<string>();
    const emit = (lang: string, text: string, hash: string): void => {
      if (emitted.has(lang) || text === "") return;
      emitted.add(lang);
      const keyText = keyFor(lang, text);
      lines.push(
        `${row.id}${suffix}:k=${keyText}:${row.index}:${lang}${STRINGS_DELIMITER}${add_strings_hash_prefix(
          hash === "" ? xxh64_hex(text) : hash,
        )} = ${escape_strings_value(text)}`,
      );
    };

    emit(sourceLang, sourceText, source?.hash ?? "");
    if (targetText !== "" && !emitted.has(targetLang)) {
      emitted.add(targetLang);
      lines.push(
        `${row.id}${suffix}:k=${keyFor(targetLang, targetText)}:${row.index}:${targetLang}${STRINGS_DELIMITER}${add_strings_hash_prefix(
          xxh64_hex(targetText),
        )} = ${escape_strings_value(targetText)}`,
      );
    }
    for (const [lang, translation] of Object.entries(translations)) {
      if (translation !== undefined) emit(lang, translation.text, translation.hash);
    }
  }

  return lines;
}
