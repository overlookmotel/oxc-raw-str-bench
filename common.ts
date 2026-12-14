// Shared fixture loading and version compilation for verify and bench scripts.

import fs from "node:fs";
import { join as pathJoin } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert";

export interface Fixture {
  name: string;
  dirPath: string;
  // Combined buffer: [strBin | strDataBytes | sourceBytes | padding]
  uint8: Uint8Array;
  sourceText: string;
  // Start and end of source text region in `uint8`, and length of source text in bytes
  sourceStartPos: number;
  sourceEndPos: number;
  sourceByteLen: number;
  // Byte offsets into `uint8` for each string's descriptor (pos, 0, len, 0)
  strBinOffsets: number[];
}

export interface Version {
  name: string;
  id: number;
  injectState(
    buffer: Uint8Array,
    sourceText: string,
    sourceStartPos: number,
    sourceByteLen: number,
  ): void;
  deserializeStr(this: void, pos: number): string;
}

interface DeserializerModule {
  deserializeStrOriginal(this: void, pos: number): string;
  injectState(
    this: void,
    buffer: Uint8Array,
    sourceText: string,
    sourceStartPos: number,
    sourceByteLen: number,
  ): void;
  getInstrData(this: void): {
    calls: { pos: number; len: number; str: string }[];
    sourceStartPos: number;
  };
}

// `true` to use local copy of `oxc-parser`, `false` to use `oxc-parser` from `node_modules`
const USE_LOCAL_OXC_PARSER = true;
// Relative path to local copy of `oxc-parser`
const LOCAL_OXC_PARSER_PATH = "../../crates/oxc/napi/parser";

// Number of bytes of zero padding after source text in buffer.
// Same as `SOURCE_PADDING` in Oxc.
const SOURCE_PADDING = 64;

export const ROOT_DIR_PATH = import.meta.dirname;
export const FIXTURES_DIR_PATH = pathJoin(ROOT_DIR_PATH, "fixtures");
const VERSIONS_DIR = pathJoin(ROOT_DIR_PATH, "versions");
const COMPILED_DIR = pathJoin(ROOT_DIR_PATH, "versions-compiled");

const textDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
export const decodeStr = textDecoder.decode.bind(textDecoder);

const PARSER_PKG_DIR_PATH = USE_LOCAL_OXC_PARSER
  ? pathJoin(ROOT_DIR_PATH, LOCAL_OXC_PARSER_PATH)
  : pathJoin(ROOT_DIR_PATH, "node_modules/oxc-parser");

const PARSER_PATH = pathJoin(PARSER_PKG_DIR_PATH, "src-js/index.js");
export const DESERIALIZER_PATH = pathJoin(
  PARSER_PKG_DIR_PATH,
  "src-js/generated/deserialize/ts.js",
);

/**
 * Import `oxc-parser` (or local copy if `USE_LOCAL_OXC_PARSER === true`).
 * @returns `oxc-parser` module.
 */
export function importParser(): Promise<typeof import("oxc-parser")> {
  return import(pathToFileURL(PARSER_PATH).href);
}

/**
 * Import deserializer module from `oxc-parser` (or local copy if `USE_LOCAL_OXC_PARSER === true`).
 * @returns `deserialize/ts.js` module.
 */
export function importDeserializer(): Promise<DeserializerModule> {
  return import(pathToFileURL(DESERIALIZER_PATH).href);
}

/**
 * Load all fixtures from the fixtures directory.
 */
export function loadAllFixtures(): Fixture[] {
  const files = fs.readdirSync(FIXTURES_DIR_PATH, { withFileTypes: true });

  const fixtures: Fixture[] = [];
  for (const file of files) {
    if (file.isDirectory()) fixtures.push(loadFixture(file.name));
  }

  fixtures.sort((fixture1, fixture2) => (fixture1.name < fixture2.name ? -1 : 1));

  return fixtures;
}

/**
 * Load a single fixture by name.
 *
 * Builds a combined buffer, with source text at the end, followed by zero padding
 * (same as Oxc, where source text is at end of the buffer, after all other strings):
 *   [strBin entries] [strData bytes] [source bytes] [`SOURCE_PADDING` zero bytes]
 *
 * Each strBin entry is 4 x uint32: [pos, 0, len, 0]
 * which matches the layout `deserializeStr` reads from the real buffer.
 *
 * In fixture files, string positions in `strBin.bin` are relative to a layout of `[source | strData]`
 * (source strings at `0..sourceLen`, non-source strings at `sourceLen..sourceLen + strDataLen`).
 * They're remapped here to their positions in the combined buffer.
 */
function loadFixture(name: string): Fixture {
  const dirPath = pathJoin(FIXTURES_DIR_PATH, name);

  const sourceBytes = fs.readFileSync(pathJoin(dirPath, "source.txt"));
  const strDataBytes = fs.readFileSync(pathJoin(dirPath, "strData.txt"));
  const strBinBytes = fs.readFileSync(pathJoin(dirPath, "strBin.bin"));

  // `strBin` at start of buffer (8-byte aligned - these are pointer-aligned on Rust side).
  // Then `strData`, directly followed by source text, then zero padding.
  // Round up total length to multiple of 8, so `Uint32Array` and `Float64Array` views cover whole buffer.
  const strDataStartPos = strBinBytes.length;
  const sourceStartPos = strDataStartPos + strDataBytes.length;
  const sourceEndPos = sourceStartPos + sourceBytes.length;
  const totalLen = (sourceEndPos + SOURCE_PADDING + 7) & ~7;

  // `Uint8Array` is zeroed on creation, so padding after source is already zeros
  const uint8 = new Uint8Array(totalLen);
  uint8.set(strBinBytes, 0);
  uint8.set(strDataBytes, strDataStartPos);
  uint8.set(sourceBytes, sourceStartPos);

  const sourceText = decodeStr(sourceBytes);

  // Remap string positions from fixture file layout to layout of combined buffer.
  // Each strBin entry is 16 bytes (4 x uint32): [pos, 0, len, 0].
  const sourceLen = sourceBytes.length;
  const uint32 = new Uint32Array(uint8.buffer, 0, strBinBytes.length >> 2);
  const numStrings = strBinBytes.length / 16;
  const strBinOffsets: number[] = [];
  for (let i = 0; i < numStrings; i++) {
    const offset = i * 16;
    strBinOffsets.push(offset);

    const pos32 = offset >> 2;
    const pos = uint32[pos32];
    uint32[pos32] = pos < sourceLen ? sourceStartPos + pos : strDataStartPos + (pos - sourceLen);
  }

  return {
    name,
    dirPath,
    uint8,
    sourceText,
    sourceStartPos,
    sourceEndPos,
    sourceByteLen: sourceLen,
    strBinOffsets,
  };
}

const BOILERPLATE_HEAD = `
// oxlint-disable

let uint8, uint32, int32, float64, sourceText, sourceIsAscii, sourceStartPos, sourceEndPos;

export function injectState(buffer, sourceTextInput, sourceStartPosInput, sourceByteLen) {
  uint8 = buffer;
  uint32 = new Uint32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength >> 2);
  int32 = new Int32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength >> 2);
  float64 = new Float64Array(buffer.buffer, buffer.byteOffset, buffer.byteLength >> 3);

  sourceText = sourceTextInput;
  sourceIsAscii = sourceText.length === sourceByteLen;
  sourceStartPos = sourceStartPosInput;
  sourceEndPos = sourceStartPos + sourceByteLen;

  setup();
}

`;

/**
 * Compile versions and dynamically import them.
 *
 * Wraps each `.mjs` file in `versions` directory with boilerplate,
 * writes compiled versions to `versions-compiled` directory,
 * then imports and returns them.
 *
 * @param baseline - Name of the version to put first. Remaining versions are sorted alphabetically.
 * @param filter - Names of versions to use (optional).
 *   If provided, returned array of versions is sorted in this order. `baseline` is ignored.
 * @returns - Array of versions, sorted by ID with baseline first, or in order of `filter` if provided.
 */
export async function loadAllVersions(
  baseline: string,
  filter?: string[] | null,
): Promise<Version[]> {
  fs.mkdirSync(COMPILED_DIR, { recursive: true });

  let filterSet: Set<string> | null = null;
  if (filter != null) filterSet = new Set(filter);

  const filenames = fs.readdirSync(VERSIONS_DIR);

  const versions: Version[] = [];
  for (const filename of filenames) {
    const match = filename.match(/^(\d+)\s+(.+)\.mjs$/);
    if (!match) continue;

    const id = parseInt(match[1], 10);
    const name = match[2];

    if (filterSet !== null && !filterSet.has(name)) continue;

    const source = fs.readFileSync(pathJoin(VERSIONS_DIR, filename), "utf8");
    const compiledPath = pathJoin(COMPILED_DIR, filename);
    fs.writeFileSync(compiledPath, BOILERPLATE_HEAD + source);

    const url = pathToFileURL(compiledPath).href;
    // oxlint-disable-next-line no-await-in-loop
    const mod = await import(url);
    versions.push({ name, id, injectState: mod.injectState, deserializeStr: mod.deserializeStr });
  }

  if (filter != null) {
    assert(versions.length === filter.length, "Some versions specified in `filter` not found");

    versions.sort(
      (version1, version2) => filter.indexOf(version1.name) - filter.indexOf(version2.name),
    );
  } else {
    versions.sort((version1, version2) => {
      if (version1.name === baseline) return -1;
      if (version2.name === baseline) return 1;
      return version1.id - version2.id;
    });
  }

  return versions;
}
