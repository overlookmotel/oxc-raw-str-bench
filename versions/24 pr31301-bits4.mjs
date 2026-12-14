/**
 * `pr31301-chunk4` with the following changes, as in Oxc commit f6fdefa71f5d0ba41546bcbc796d9430ef1d6e30:
 *
 * - Combine the blocks with `bits |= ...`, and check for non-ASCII bytes once at the end,
 *   instead of checking each block.
 * - For strings outside source region, also combine the bytes with `bits |= ...`,
 *   and check for non-ASCII bytes once at the end.
 *
 * This version is the same as Oxc commit f6fdefa71f5d0ba41546bcbc796d9430ef1d6e30.
 */

// oxlint-disable prefer-const

const { fromCharCode } = String,
  { utf8Slice, latin1Slice } = Buffer.prototype,
  stringDecodeArrays = Array(65).fill(null);
for (let i = 0; i <= 64; i++) stringDecodeArrays[i] = Array(i).fill(0);

let sourceTextLatin, firstNonAsciiPos, lastNonAsciiCharEndPos;

export function setup() {
  // Find first non-ASCII byte in source region.
  // If source is all ASCII, `firstNonAsciiPos` is end of source.
  firstNonAsciiPos = sourceEndPos;
  for (let i = sourceStartPos; i < sourceEndPos; i++) {
    if (uint8[i] >= 128) {
      firstNonAsciiPos = i;
      break;
    }
  }

  // Find end of last non-ASCII character in source region.
  // Last byte of a multi-byte UTF-8 character is always a continuation byte (>= 128).
  // If source is all ASCII, `lastNonAsciiCharEndPos` is start of source.
  lastNonAsciiCharEndPos = sourceStartPos;
  for (let i = sourceEndPos - 1; i >= sourceStartPos; i--) {
    if (uint8[i] >= 128) {
      lastNonAsciiCharEndPos = i + 1;
      break;
    }
  }

  sourceTextLatin = sourceIsAscii
    ? sourceText
    : latin1Slice.call(uint8, sourceStartPos, sourceEndPos);
}

export function deserializeStr(pos) {
  let pos32 = pos >> 2,
    len = int32[pos32 + 2];
  pos = int32[pos32];

  // String which starts at or after end of last non-ASCII character in source text
  // is within source text, and all ASCII. So slice it from `sourceTextLatin`.
  if (pos >= lastNonAsciiCharEndPos) return sourceTextLatin.substr(pos - sourceStartPos, len);

  // String which is within source text and ends at or before first non-ASCII character in source text
  // is all ASCII. So slice it from `sourceTextLatin`.
  let end = pos + len,
    isInSourceRegion = pos >= sourceStartPos;
  if (isInSourceRegion && end <= firstNonAsciiPos) {
    return sourceTextLatin.substr(pos - sourceStartPos, len);
  }

  if (len === 0) return "";

  // Use `utf8Slice` for strings longer than 64 bytes
  if (len > 64) return utf8Slice.call(uint8, pos, end);

  // If string is in source region, use slice of `sourceTextLatin` if all ASCII
  if (isInSourceRegion) {
    // Check if all bytes are ASCII, use `utf8Slice` if not.
    //
    // Check 4 bytes at a time, reading the aligned `int32`s which cover the string.
    // These can include up to 3 bytes before the string and up to 3 bytes after it, so a non-ASCII byte
    // just outside the string produces a false positive. A false positive only causes an unnecessary call
    // to `utf8Slice`, not an incorrect result. Source text is followed by zero padding, so reading past
    // its end can't produce a false positive.
    //
    // `len` is not 0 (checked above), so string covers at least 1 `int32`.
    //
    // Combine the `int32`s with `|`, and check for non-ASCII bytes once at the end.
    let lastPos32 = (end - 1) >> 2,
      pos32 = pos >> 2,
      bits = 0;
    do bits |= int32[pos32];
    while (++pos32 <= lastPos32);
    if (bits & 0x80808080) return utf8Slice.call(uint8, pos, end);
    // String is all ASCII, so slice from `sourceTextLatin`
    return sourceTextLatin.substr(pos - sourceStartPos, len);
  }

  // String is not in source region - use `fromCharCode.apply` with a temp array of correct length.
  // Copy bytes into temp array, and combine them with `|` to check for non-ASCII bytes once at the end.
  // If any byte is non-ASCII, use `utf8Slice`.
  // `len` is not 0 (checked above), so string has at least 1 byte.
  let arr = stringDecodeArrays[len],
    i = 0,
    bits = 0;
  do bits |= arr[i] = uint8[pos + i];
  while (++i < len);
  if (bits >= 128) return utf8Slice.call(uint8, pos, end);

  // Call `fromCharCode` with temp array
  return fromCharCode.apply(null, arr);
}
