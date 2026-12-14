/**
 * `pr31301` with the following changes:
 *
 * - For strings in source region which are not in the ASCII head or tail of source text,
 *   check if string is ASCII 16 bytes at a time (aligned `int32` reads), instead of byte-by-byte.
 *   Exit early on first block containing a non-ASCII byte.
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
    // Check 16 bytes at a time, reading the aligned `int32`s which cover the string.
    // These can include up to 3 bytes before the string and up to 15 bytes after it, so a non-ASCII byte
    // just outside the string produces a false positive. A false positive only causes an unnecessary call
    // to `utf8Slice`, not an incorrect result. Source text is followed by zero padding, so reading past
    // its end can't produce a false positive.
    //
    // `len` is not 0 (checked above), so string covers at least 1 `int32`.
    //
    // Exit as soon as a block containing a non-ASCII byte is found.
    let lastPos32 = (end - 1) >> 2,
      pos32 = pos >> 2;
    do {
      if ((int32[pos32] | int32[pos32 + 1] | int32[pos32 + 2] | int32[pos32 + 3]) & 0x80808080) {
        return utf8Slice.call(uint8, pos, end);
      }
    } while ((pos32 += 4) <= lastPos32);
    // String is all ASCII, so slice from `sourceTextLatin`
    return sourceTextLatin.substr(pos - sourceStartPos, len);
  }

  // String is not in source region - use `fromCharCode.apply` with a temp array of correct length.
  // Copy bytes into temp array.
  // If any byte is non-ASCII, use `utf8Slice`.
  let arr = stringDecodeArrays[len];
  for (let i = 0; i < len; i++) {
    let b = uint8[pos + i];
    if (b >= 128) return utf8Slice.call(uint8, pos, end);
    arr[i] = b;
  }

  // Call `fromCharCode` with temp array
  return fromCharCode.apply(null, arr);
}
