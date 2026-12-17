/** 宿主注入的文本解码与文件写入能力；模块不直接访问宿主 IO。 */
export type FfxFormatPorts = Readonly<{
  decode_text(content: Uint8Array): Promise<string>;
  write_text(path: string, content: string): Promise<void>;
  write_binary(path: string, content: Uint8Array): Promise<void>;
}>;
