# Oxc raw transfer string deserialization benchmark

Benchmarks different implementations of `deserializeStr` using real data
captured from parsing benchmark fixture files.

The buffer layout packs string data tightly (non-source strings followed by source text),
matching the planned allocator revision where strings are stored separately from AST nodes.

Same as in Oxc, source text is at the end of the buffer, after all other strings,
and is followed by 64 bytes of zero padding.

## Setup

```bash
pnpm install
```

## Usage

```bash
# 1. Construct fixture data (downloads source files and runs parser)
pnpm run construct

# 2. Verify fixture data is correct - produces correct strings using original impl.
#    Verify all `deserializeStr` implementations produce the correct strings.
pnpm run verify

# 3. Run benchmark
pnpm run bench
```

## Versions (in order of speed)

- `current` - Current implementation
- `pr20834` - PR #20834 without the `firstNonAsciiPos` optimization
- `pr20834-fnap` - PR #20834
- `simpler-branch` - `pr20834-fnap` with a simpler branch condition for "can we use `sourceText.substr`?"
- `fromCharCode` - `simpler-branch` but using `String.fromCharCode` instead of `String.fromCodePoint`
- `switch` - `simpler-branch` with a single `switch` statement on the slow path
- `switch30` - `switch` with the crossover point to `TextDecoder` at 30 bytes
- `apply` - `simpler-branch` with a single `fromCharCode.apply` call on the slow path
- `apply30` - `apply` with the crossover point to `TextDecoder` at 30 bytes
- `latin` - `simpler-branch` with slice of Latin1-decoded string for ASCII strings
- `latin30` - `latin` with the crossover point to `TextDecoder` at 30 bytes
- `latin-source64` - `latin64` with strings outside source text region using `fromCharCode.apply`
- `latin-slice64` - `latin-source64` but using `Buffer.prototype.latin1Slice` instead of `TextDecoder("latin1")`
- `latin-slice-onebyte64` - `latin-slice64` with fast path slicing from `sourceTextLatin` instead of `sourceText`
- `utf8-slice64` - `latin-slice-onebyte64`, but also using `Buffer.prototype.utf8Slice` instead of `TextDecoder`
  for decoding UTF-8.
- `latin64` - `latin` with the crossover point to `TextDecoder` at 64 bytes
- `latin-4-chunk64` - `latin64` with bytes checked for ASCII in blocks of 4 bytes
- `latin-8-chunk64` - `latin64` with bytes checked for ASCII in blocks of 8 bytes
- `latin-16-chunk64` - `latin64` with bytes checked for ASCII in blocks of 16 bytes
- `pr31301` - Implementation in Oxc main after PR #31301. `utf8-slice64` plus fast path for strings in source text
  after the last non-ASCII character (`pos >= lastNonAsciiCharEndPos`), with `len === 0` check moved after the fast paths.
- `pr31301-chunk4` - `pr31301` with strings in source text checked for ASCII in blocks of 4 bytes (aligned `int32` reads),
  exiting on first block containing a non-ASCII byte
- `pr31301-chunk8` - `pr31301-chunk4` with blocks of 8 bytes
- `pr31301-chunk16` - `pr31301-chunk4` with blocks of 16 bytes
- `pr31301-bits4` - `pr31301-chunk4` but combining all blocks with `bits |= ...` and checking once at the end.
  Strings outside source text also combine bytes with `bits |= ...`. Same as Oxc commit `f6fdefa71f`.
- `pr31301-bits8` - `pr31301-bits4` with blocks of 8 bytes
- `pr31301-bits16` - `pr31301-bits4` with blocks of 16 bytes

Notes:

- `switch30` beats `apply30` in files which hit the slow path often, but `apply30` wins by a mile in pure-ASCII files.
- `latin*` variants have larger set-up cost (likely acceptable given the huge speedups for many files).
- `latin-source64` is a bit slower than `latin64`, but does not rely on all strings being clustered together in memory (which they are in this benchmark, but are not in Oxc at present).
- `latin-4-chunk64`, `latin-8-chunk64`, and `latin-16-chunk64` are a large gain on many files, but unclear which is optimal. No outright winner across all fixtures.
- `latin-*-chunk64` versions require padding bytes after string data to avoid regression on some small fixtures, due to "string is not all ASCII" false positives. We can ensure that in Oxc no problem.
- `latin-slice64` is no faster for decoding than `latin-source64`, but initial decoding of the buffer to latin string
  is likely much faster.
- `latin-slice-onebyte64` is no faster than `latin-source64` or `latin-slice64`, but may have advantages in downstream
  code which consumes the strings, as it will produce `ONE_BYTE` strings consistently for e.g. identifiers,
  where slices of `sourceText` would produce a mix of `ONE_BYTE` and `TWO_BYTE` strings, depending on if source contains
  non-ASCII bytes. The greater consistency may help V8 to optimize code that operates on strings
  e.g. `ident.name === "React"`.

### Benchmark results

Fixtures constructed using `oxc-parser` from main branch after https://github.com/oxc-project/oxc/pull/31301
(source text at end of buffer).

On MacBook Air M3, 24 GB RAM, Node 26.12.1:

1000ms per fixture per version, minimum of best rounds.

- Timings are in nanoseconds per string.
- % changes are vs the baseline (1st column).
- strings column is number of strings in the fixture.
- ASCII column is % of source length which is before first non-ASCII byte.
  "100%" for files which are 100% ASCII.
- non-src column is % of strings which are outside the source region.
  "-" for files where all strings are in the source region.
- unicode column is % of strings containing at least one non-ASCII byte.
  "-" for files where all strings are ASCII.

| File                     | strings |  ASCII | non-src | unicode | current |       pr20834 |  pr20834-fnap | simpler-branch |  fromCharCode |         switch |       switch30 |         apply |       apply30 |         latin |       latin30 |       latin64 | latin-source64 | latin-slice64 | latin-slice-onebyte64 |  utf8-slice64 | latin-4-chunk64 | latin-8-chunk64 | latin-16-chunk64 |       pr31301 | pr31301-bits16 | fastest          |   by |
| ------------------------ | ------: | -----: | ------: | ------: | ------: | ------------: | ------------: | -------------: | ------------: | -------------: | -------------: | ------------: | ------------: | ------------: | ------------: | ------------: | -------------: | ------------: | --------------------: | ------------: | --------------: | --------------: | ---------------: | ------------: | -------------: | ---------------- | ---: |
| TypeScript-binder        |    8681 | 100.0% |       - |       - |   3.3ns |  3.3ns (- 0%) |  3.3ns (+ 0%) |   3.3ns (+ 0%) |  3.3ns (+ 0%) |  8.4ns (+151%) |  8.5ns (+154%) |  3.3ns (+ 0%) |  3.3ns (+ 0%) |  3.4ns (+ 0%) |  3.3ns (+ 0%) |  3.3ns (+ 0%) |   3.3ns (+ 0%) |  3.4ns (+ 2%) |          3.4ns (+ 0%) |  3.4ns (+ 2%) |    3.3ns (+ 0%) |    3.4ns (+ 0%) |     3.3ns (+ 0%) |  2.7ns (-19%) |   2.7ns (-18%) | pr31301          | -19% |
| next.js-index            |    1618 | 100.0% |       - |       - |   3.3ns |  3.3ns (- 0%) |  3.3ns (- 0%) |   3.3ns (- 0%) |  3.3ns (- 0%) |  7.6ns (+128%) |  7.8ns (+132%) |  3.3ns (+ 0%) |  3.3ns (- 0%) |  3.3ns (+ 0%) |  3.3ns (- 0%) |  3.3ns (- 0%) |   3.3ns (- 0%) |  3.3ns (+ 0%) |          3.3ns (- 0%) |  3.3ns (+ 0%) |    3.3ns (+ 0%) |    3.4ns (+ 1%) |     3.3ns (+ 0%) |  2.7ns (-20%) |   2.7ns (-18%) | pr31301          | -20% |
| next.js-next             |     938 | 100.0% |       - |       - |   3.3ns |  3.3ns (- 0%) |  3.3ns (+ 0%) |   3.3ns (- 0%) |  3.3ns (+ 0%) |  7.7ns (+130%) |  7.8ns (+133%) |  3.3ns (+ 0%) |  3.3ns (- 0%) |  3.3ns (+ 0%) |  3.3ns (- 0%) |  3.3ns (+ 0%) |   3.3ns (+ 0%) |  3.3ns (- 0%) |          3.3ns (+ 0%) |  3.3ns (+ 0%) |    3.3ns (- 0%) |    3.3ns (- 0%) |     3.3ns (- 0%) |  2.7ns (-20%) |   2.7ns (-18%) | pr31301          | -20% |
| prettier-handle-comments |    1297 | 100.0% |       - |       - |   3.3ns |  3.3ns (+ 0%) |  3.3ns (- 0%) |   3.3ns (- 0%) |  3.3ns (- 0%) |  8.5ns (+154%) |  8.6ns (+157%) |  3.3ns (- 0%) |  3.3ns (- 0%) |  3.3ns (- 0%) |  3.3ns (- 0%) |  3.3ns (- 0%) |   3.3ns (- 0%) |  3.4ns (+ 2%) |          3.4ns (+ 0%) |  3.4ns (+ 0%) |    3.3ns (- 0%) |    3.3ns (- 0%) |     3.4ns (+ 1%) |  2.7ns (-20%) |   2.7ns (-18%) | pr31301          | -20% |
| moment                   |    9044 | 100.0% |   0.03% |       - |   3.4ns |  3.4ns (+ 0%) |  3.4ns (+ 0%) |   3.4ns (+ 1%) |  3.4ns (+ 1%) |  8.7ns (+157%) |  8.8ns (+161%) |  3.4ns (+ 1%) |  3.4ns (+ 0%) |  3.4ns (+ 0%) |  3.4ns (- 0%) |  3.4ns (- 0%) |   3.4ns (+ 0%) |  3.4ns (+ 0%) |          3.4ns (+ 0%) |  3.4ns (+ 0%) |    3.4ns (+ 0%) |    3.4ns (+ 0%) |     3.4ns (- 0%) |  2.7ns (-20%) |   2.7ns (-21%) | pr31301          | -20% |
| jquery                   |   14696 | 100.0% |   0.24% |  0.007% |   3.5ns |  3.5ns (+ 0%) |  3.5ns (+ 0%) |   3.5ns (+ 1%) |  3.5ns (+ 1%) | 12.1ns (+244%) | 11.0ns (+212%) |  3.5ns (+ 0%) |  3.5ns (- 1%) |  3.5ns (- 0%) |  3.4ns (- 2%) |  3.4ns (- 4%) |   3.5ns (- 1%) |  3.5ns (- 1%) |          3.5ns (- 1%) |  3.5ns (- 1%) |    3.4ns (- 4%) |    3.4ns (- 4%) |     3.4ns (- 4%) |  2.8ns (-21%) |   2.8ns (-20%) | pr31301          | -21% |
| react-react.development  |    2733 | 100.0% |   0.37% |       - |   3.7ns |  3.6ns (- 2%) |  3.6ns (- 2%) |   3.6ns (- 2%) |  3.6ns (- 2%) |  8.0ns (+119%) |  8.0ns (+118%) |  3.6ns (- 2%) |  3.6ns (- 2%) |  3.6ns (- 2%) |  3.5ns (- 3%) |  3.5ns (- 5%) |   3.6ns (- 2%) |  3.6ns (- 2%) |          3.6ns (- 2%) |  3.6ns (- 3%) |    3.4ns (- 6%) |    3.4ns (- 6%) |     3.4ns (- 6%) |  2.9ns (-22%) |   2.9ns (-22%) | pr31301          | -22% |
| vue                      |   19091 | 100.0% |   0.59% |       - |   3.7ns |  3.7ns (+ 0%) |  3.7ns (- 0%) |   3.7ns (+ 0%) |  3.8ns (+ 1%) | 13.3ns (+257%) | 12.7ns (+240%) |  3.7ns (- 0%) |  3.6ns (- 3%) |  3.7ns (- 1%) |  3.5ns (- 5%) |  3.5ns (- 6%) |   3.7ns (- 2%) |  3.6ns (- 3%) |          3.6ns (- 3%) |  3.6ns (- 3%) |    3.5ns (- 7%) |    3.5ns (- 8%) |     3.5ns (- 7%) |  3.0ns (-21%) |   3.0ns (-19%) | pr31301          | -21% |
| core-errors              |     343 | 100.0% |   0.87% |       - |   4.1ns |  4.1ns (- 0%) |  4.2ns (+ 0%) |   4.2ns (+ 1%) |  4.1ns (- 1%) |   8.0ns (+94%) |   8.0ns (+93%) |  4.1ns (- 0%) |  4.1ns (+ 0%) |  4.1ns (- 1%) |  4.1ns (- 1%) |  4.1ns (- 0%) |   4.1ns (- 0%) |  4.1ns (- 0%) |          4.1ns (- 0%) |  3.8ns (- 8%) |    4.1ns (+ 0%) |    4.1ns (- 1%) |     4.1ns (- 0%) |  3.2ns (-23%) |   3.3ns (-20%) | pr31301          | -23% |
| prettier-core            |     752 | 100.0% |   0.93% |  0.133% |   3.6ns |  3.6ns (+ 0%) |  3.6ns (+ 0%) |   3.6ns (- 0%) |  3.6ns (- 0%) |  8.0ns (+125%) |  7.9ns (+122%) |  3.6ns (+ 1%) |  3.6ns (+ 1%) |  3.6ns (- 0%) |  3.6ns (+ 0%) |  3.6ns (+ 1%) |   3.6ns (+ 2%) |  3.6ns (+ 1%) |          3.6ns (+ 2%) |  3.6ns (+ 0%) |    3.6ns (- 0%) |    3.9ns (+ 9%) |     4.2ns (+18%) |  2.9ns (-18%) |   2.9ns (-19%) | pr31301          | -18% |
| hono-types               |    7901 |  98.6% |       - |       - |  19.6ns | 22.0ns (+12%) |  4.1ns (-79%) |   3.6ns (-82%) |  3.6ns (-82%) |   9.0ns (-54%) |   8.8ns (-55%) |  3.6ns (-82%) |  3.5ns (-82%) |  3.6ns (-82%) |  3.4ns (-83%) |  3.4ns (-83%) |   3.4ns (-83%) |  3.4ns (-83%) |          3.4ns (-83%) |  3.4ns (-82%) |    3.4ns (-83%) |    3.4ns (-83%) |     3.4ns (-83%) |  3.4ns (-83%) |   3.4ns (-83%) | pr31301          | -83% |
| pdfjs-dist-pdf           |   34823 |  97.9% |   0.09% |  0.029% |  41.3ns | 47.9ns (+16%) |  5.0ns (-88%) |   4.5ns (-89%) |  4.5ns (-89%) |  14.8ns (-64%) |  14.1ns (-66%) |  4.4ns (-89%) |  4.1ns (-90%) |  4.3ns (-90%) |  3.8ns (-91%) |  3.6ns (-91%) |   3.6ns (-91%) |  3.7ns (-91%) |          3.6ns (-91%) |  3.6ns (-91%) |    3.5ns (-92%) |    3.5ns (-92%) |     3.5ns (-92%) |  3.4ns (-92%) |   3.4ns (-92%) | pr31301          | -92% |
| lodash                   |   14084 |  83.4% |   1.63% |  1.370% |  36.9ns | 42.6ns (+15%) | 12.0ns (-67%) |  11.6ns (-69%) | 11.6ns (-69%) |  16.5ns (-55%) |  15.4ns (-58%) | 11.1ns (-70%) |  9.0ns (-76%) |  8.9ns (-76%) |  5.6ns (-85%) |  5.6ns (-85%) |   5.8ns (-84%) |  5.7ns (-84%) |          5.7ns (-85%) |  5.2ns (-86%) |    5.2ns (-86%) |    5.1ns (-86%) |     4.8ns (-87%) |  4.0ns (-89%) |   4.1ns (-89%) | pr31301          | -89% |
| TypeScript-checker       |  119352 |  72.9% |   0.01% |       - |  54.0ns | 62.8ns (+16%) | 18.7ns (-65%) |  18.0ns (-67%) | 18.2ns (-66%) |  27.9ns (-48%) |  21.3ns (-61%) | 17.5ns (-68%) | 11.7ns (-78%) | 16.5ns (-70%) |  6.3ns (-88%) |  5.6ns (-90%) |   5.7ns (-90%) |  5.7ns (-89%) |          5.7ns (-90%) |  5.6ns (-90%) |    4.2ns (-92%) |    4.6ns (-91%) |     4.0ns (-93%) |  3.2ns (-94%) |   3.2ns (-94%) | pr31301          | -94% |
| RadixUIAdoptionSection   |     210 |  71.9% |   0.48% |  0.952% |  32.3ns | 34.2ns (+ 6%) |  9.3ns (-71%) |   8.8ns (-73%) |  8.9ns (-73%) |  13.1ns (-60%) |  11.4ns (-65%) |  9.1ns (-72%) |  7.7ns (-76%) |  7.6ns (-76%) |  6.0ns (-81%) |  5.6ns (-83%) |   5.7ns (-82%) |  5.7ns (-82%) |          5.7ns (-82%) |  5.1ns (-84%) |    5.1ns (-84%) |    5.0ns (-85%) |     5.1ns (-84%) |  3.9ns (-88%) |   4.0ns (-88%) | pr31301          | -88% |
| excalidraw-App           |   16984 |  68.5% |   0.01% |       - |  51.9ns | 59.5ns (+15%) | 19.2ns (-63%) |  18.7ns (-64%) | 18.6ns (-64%) |  23.7ns (-54%) |  15.5ns (-70%) | 18.1ns (-65%) | 11.3ns (-78%) | 16.4ns (-68%) |  5.6ns (-89%) |  5.4ns (-90%) |   5.5ns (-89%) |  5.5ns (-89%) |          5.4ns (-90%) |  5.4ns (-90%) |    3.9ns (-92%) |    4.3ns (-92%) |     3.7ns (-93%) |  3.2ns (-94%) |   3.2ns (-94%) | pr31301          | -94% |
| three                    |   74857 |  59.9% |   0.25% |       - |  37.3ns | 43.4ns (+16%) | 20.5ns (-45%) |  19.9ns (-47%) | 20.3ns (-46%) |  26.2ns (-30%) |  20.0ns (-46%) | 19.1ns (-49%) | 14.0ns (-63%) | 15.2ns (-59%) |  6.3ns (-83%) |  6.1ns (-84%) |   6.3ns (-83%) |  6.2ns (-83%) |          6.3ns (-83%) |  6.3ns (-83%) |    5.3ns (-86%) |    5.3ns (-86%) |     4.3ns (-88%) |  4.4ns (-88%) |   3.8ns (-90%) | pr31301-bits16   | -90% |
| outline-Search           |     798 |  56.2% |       - |  0.501% |  48.3ns | 57.0ns (+18%) | 22.5ns (-53%) |  22.2ns (-54%) | 22.2ns (-54%) |  25.2ns (-48%) |  15.3ns (-68%) | 21.5ns (-56%) | 13.0ns (-73%) | 19.1ns (-61%) |  7.4ns (-85%) |  7.0ns (-86%) |   7.1ns (-85%) |  7.1ns (-85%) |          7.0ns (-85%) |  6.7ns (-86%) |    5.3ns (-89%) |    5.2ns (-89%) |     5.0ns (-90%) |  3.8ns (-92%) |   3.7ns (-92%) | pr31301-bits16   | -92% |
| echarts                  |  161227 |   4.3% |   0.05% |  0.079% |  39.2ns | 46.7ns (+19%) | 45.7ns (+16%) |  45.1ns (+15%) | 45.7ns (+16%) |  45.6ns (+16%) |  28.7ns (-27%) | 43.7ns (+11%) | 28.5ns (-27%) | 35.3ns (-10%) | 13.5ns (-66%) | 13.4ns (-66%) |  14.0ns (-64%) | 13.6ns (-65%) |         13.4ns (-66%) | 13.5ns (-66%) |    9.2ns (-76%) |    7.8ns (-80%) |     4.9ns (-88%) | 13.4ns (-66%) |   5.2ns (-87%) | latin-16-chunk64 | -88% |
| victory                  |  103377 |   2.8% |   0.09% |  0.002% |  46.4ns | 47.5ns (+ 2%) | 46.1ns (- 1%) |  46.0ns (- 1%) | 46.1ns (- 1%) |  46.7ns (+ 1%) |  30.8ns (-34%) | 45.4ns (- 2%) | 32.1ns (-31%) | 37.1ns (-20%) | 17.6ns (-62%) | 13.5ns (-71%) |  13.2ns (-72%) | 12.4ns (-73%) |         12.8ns (-72%) | 13.2ns (-72%) |    7.8ns (-83%) |    6.7ns (-86%) |     5.2ns (-89%) |  7.7ns (-83%) |   4.2ns (-91%) | pr31301-bits16   | -91% |
| d3                       |   47207 |   1.9% |   0.04% |  0.004% |  25.2ns | 27.8ns (+10%) | 27.4ns (+ 9%) |  27.1ns (+ 8%) | 26.9ns (+ 7%) |  27.8ns (+10%) |  21.3ns (-16%) | 27.9ns (+11%) | 22.5ns (-11%) | 17.1ns (-32%) |  7.7ns (-70%) |  9.3ns (-63%) |   8.9ns (-65%) |  8.9ns (-65%) |          8.7ns (-66%) |  8.9ns (-65%) |    7.8ns (-69%) |    6.1ns (-76%) |     4.4ns (-82%) |  8.9ns (-65%) |   4.7ns (-81%) | latin-16-chunk64 | -82% |
| antd                     |  230650 |   1.3% |   0.03% |  0.012% |  54.2ns | 56.5ns (+ 4%) | 55.7ns (+ 3%) |  54.9ns (+ 1%) | 55.1ns (+ 2%) |  54.8ns (+ 1%) |  35.9ns (-34%) | 53.8ns (- 1%) | 38.1ns (-30%) | 47.4ns (-13%) | 23.9ns (-56%) | 17.6ns (-67%) |  17.9ns (-67%) | 17.6ns (-68%) |         17.7ns (-67%) | 16.9ns (-69%) |   11.7ns (-78%) |   10.2ns (-81%) |     8.5ns (-84%) | 16.4ns (-70%) |   7.5ns (-86%) | pr31301-bits16   | -86% |
| typescript               |  405969 |   0.6% |   0.04% |  0.001% |  49.2ns | 56.0ns (+14%) | 55.5ns (+13%) |  55.0ns (+12%) | 55.5ns (+13%) |  56.0ns (+14%) |  34.0ns (-31%) | 54.4ns (+11%) | 34.7ns (-29%) | 48.0ns (- 2%) | 18.9ns (-62%) | 16.9ns (-66%) |  17.8ns (-64%) | 17.0ns (-66%) |         17.9ns (-64%) | 16.6ns (-66%) |   12.2ns (-75%) |   10.2ns (-79%) |     7.0ns (-86%) | 14.6ns (-70%) |   6.5ns (-87%) | pr31301-bits16   | -87% |
| terser-bundle.min        |   52283 |   0.2% |   0.13% |  0.033% |  39.9ns | 47.1ns (+18%) | 46.8ns (+17%) |  46.0ns (+15%) | 46.3ns (+16%) |  46.0ns (+15%) |  28.1ns (-30%) | 45.4ns (+14%) | 29.5ns (-26%) | 36.4ns (- 9%) | 11.4ns (-71%) | 11.8ns (-70%) |  10.8ns (-73%) | 11.7ns (-71%) |         11.5ns (-71%) | 12.0ns (-70%) |    7.3ns (-82%) |    7.5ns (-81%) |     4.9ns (-88%) | 11.7ns (-71%) |   5.2ns (-87%) | latin-16-chunk64 | -88% |
| cal.com                  |   72367 |   0.1% |   0.05% |  0.011% |  51.0ns | 57.0ns (+12%) | 56.5ns (+11%) |  56.0ns (+10%) | 56.6ns (+11%) |  54.8ns (+ 8%) |  32.7ns (-36%) | 54.1ns (+ 6%) | 35.0ns (-31%) | 46.0ns (-10%) | 15.7ns (-69%) | 14.0ns (-72%) |  13.8ns (-73%) | 14.7ns (-71%) |         13.7ns (-73%) | 14.4ns (-72%) |    7.8ns (-85%) |    7.9ns (-84%) |     5.5ns (-89%) | 13.6ns (-73%) |   5.8ns (-89%) | latin-16-chunk64 | -89% |
| ------------------------ | ------- | ------ | ------- | ------- | ------- | ------------- | ------------- | -------------- | ------------- | -------------- | -------------- | ------------- | ------------- | ------------- | ------------- | ------------- | -------------- | ------------- | --------------------- | ------------- | --------------- | --------------- | ---------------- | ------------- | -------------- | ---------------- | ---- |
| Average                  |   56051 |  64.8% |   0.24% |  0.125% |  26.5ns | 29.7ns (+12%) | 19.2ns (-27%) |  18.9ns (-29%) | 19.0ns (-28%) |  23.1ns (-13%) |  16.9ns (-36%) | 18.6ns (-30%) | 13.2ns (-50%) | 15.8ns (-40%) |  7.5ns (-72%) |  6.9ns (-74%) |   7.0ns (-74%) |  7.0ns (-74%) |          6.9ns (-74%) |  6.9ns (-74%) |    5.4ns (-80%) |    5.1ns (-81%) |     4.4ns (-83%) |  5.7ns (-78%) |   3.9ns (-85%) | pr31301-bits16   | -85% |

`pr31301-bits16` column is from a separate run (the `pr31301` vs `pr31301-chunk*` vs `pr31301-bits*` table below),
so comparisons between it and the other columns are less precise. Between runs, timings for the same version
varied by up to 17% on some files.

### `apply30` vs `switch30`

| File                     | strings |  ASCII | non-src | unicode | apply30 |       switch30 | fastest  |   by |
| ------------------------ | ------: | -----: | ------: | ------: | ------: | -------------: | -------- | ---: |
| TypeScript-binder        |    8681 | 100.0% |       - |       - |   3.3ns |  8.4ns (+152%) | apply30  |      |
| next.js-index            |    1618 | 100.0% |       - |       - |   3.3ns |  7.7ns (+132%) | apply30  |      |
| next.js-next             |     938 | 100.0% |       - |       - |   3.3ns |  7.6ns (+129%) | apply30  |      |
| prettier-handle-comments |    1297 | 100.0% |       - |       - |   3.3ns |  7.9ns (+137%) | apply30  |      |
| moment                   |    9044 | 100.0% |   0.03% |       - |   3.4ns |  8.2ns (+144%) | apply30  |      |
| jquery                   |   14696 | 100.0% |   0.24% |  0.007% |   3.5ns | 11.1ns (+220%) | apply30  |      |
| react-react.development  |    2733 | 100.0% |   0.37% |       - |   3.6ns |  7.9ns (+121%) | apply30  |      |
| vue                      |   19091 | 100.0% |   0.59% |       - |   3.6ns | 12.0ns (+230%) | apply30  |      |
| core-errors              |     343 | 100.0% |   0.87% |       - |   4.1ns |   8.1ns (+95%) | apply30  |      |
| prettier-core            |     752 | 100.0% |   0.93% |  0.133% |   3.6ns |  7.9ns (+120%) | apply30  |      |
| hono-types               |    7901 |  98.6% |       - |       - |   3.5ns |  8.9ns (+155%) | apply30  |      |
| pdfjs-dist-pdf           |   34823 |  97.9% |   0.09% |  0.029% |   4.1ns | 14.6ns (+258%) | apply30  |      |
| lodash                   |   14084 |  83.4% |   1.63% |  1.370% |   8.7ns |  13.8ns (+59%) | apply30  |      |
| TypeScript-checker       |  119352 |  72.9% |   0.01% |       - |  11.7ns |  21.7ns (+85%) | apply30  |      |
| RadixUIAdoptionSection   |     210 |  71.9% |   0.48% |  0.952% |   7.6ns |  11.5ns (+51%) | apply30  |      |
| excalidraw-App           |   16984 |  68.5% |   0.01% |       - |  11.2ns |  15.3ns (+36%) | apply30  |      |
| three                    |   74857 |  59.9% |   0.25% |       - |  13.9ns |  20.1ns (+45%) | apply30  |      |
| outline-Search           |     798 |  56.2% |       - |  0.501% |  13.0ns |  15.3ns (+18%) | apply30  |      |
| echarts                  |  161227 |   4.3% |   0.05% |  0.079% |  28.5ns |  29.0ns (+ 2%) | apply30  |      |
| victory                  |  103377 |   2.8% |   0.09% |  0.002% |  31.9ns |  31.0ns (- 3%) | switch30 | - 3% |
| d3                       |   47207 |   1.9% |   0.04% |  0.004% |  22.4ns |  21.4ns (- 5%) | switch30 | - 5% |
| antd                     |  230650 |   1.3% |   0.03% |  0.012% |  37.0ns |  36.5ns (- 1%) | switch30 | - 1% |
| typescript               |  405969 |   0.6% |   0.04% |  0.001% |  34.6ns |  34.1ns (- 1%) | switch30 | - 1% |
| terser-bundle.min        |   52283 |   0.2% |   0.13% |  0.033% |  29.4ns |  28.3ns (- 4%) | switch30 | - 4% |
| cal.com                  |   72367 |   0.1% |   0.05% |  0.011% |  34.2ns |  32.7ns (- 4%) | switch30 | - 4% |
| ------------------------ | ------- | ------ | ------- | ------- | ------- | -------------- | -------- | ---- |
| Average                  |   56051 |  64.8% |   0.24% |  0.125% |  13.1ns |  16.8ns (+29%) | apply30  |      |

### `apply30` vs `latin*` vs `latin-source64`

| File                     | strings |  ASCII | non-src | unicode | apply30 |       latin30 |       latin64 | latin-source64 | fastest        |   by |
| ------------------------ | ------: | -----: | ------: | ------: | ------: | ------------: | ------------: | -------------: | -------------- | ---: |
| TypeScript-binder        |    8681 | 100.0% |       - |       - |   3.3ns |  3.4ns (+ 1%) |  3.3ns (- 0%) |   3.3ns (- 0%) | latin64        | - 0% |
| next.js-index            |    1618 | 100.0% |       - |       - |   3.3ns |  3.4ns (+ 1%) |  3.3ns (+ 0%) |   3.3ns (+ 0%) | apply30        |      |
| next.js-next             |     938 | 100.0% |       - |       - |   3.3ns |  3.4ns (+ 2%) |  3.3ns (- 0%) |   3.3ns (- 0%) | latin-source64 | - 0% |
| prettier-handle-comments |    1297 | 100.0% |       - |       - |   3.3ns |  3.4ns (+ 2%) |  3.3ns (+ 0%) |   3.3ns (- 0%) | latin-source64 | - 0% |
| moment                   |    9044 | 100.0% |   0.03% |       - |   3.4ns |  3.4ns (+ 1%) |  3.4ns (- 0%) |   3.4ns (- 0%) | latin64        | - 0% |
| jquery                   |   14696 | 100.0% |   0.24% |  0.007% |   3.5ns |  3.6ns (+ 3%) |  3.4ns (- 2%) |   3.5ns (+ 0%) | latin64        | - 2% |
| react-react.development  |    2733 | 100.0% |   0.37% |       - |   3.6ns |  3.7ns (+ 3%) |  3.5ns (- 3%) |   3.6ns (- 0%) | latin64        | - 3% |
| vue                      |   19091 | 100.0% |   0.59% |       - |   3.6ns |  3.7ns (+ 2%) |  3.5ns (- 4%) |   3.6ns (+ 0%) | latin64        | - 4% |
| core-errors              |     343 | 100.0% |   0.87% |       - |   4.1ns |  4.3ns (+ 4%) |  4.1ns (- 0%) |   4.1ns (+ 0%) | latin64        | - 0% |
| prettier-core            |     752 | 100.0% |   0.93% |  0.133% |   3.6ns |  3.7ns (+ 3%) |  3.6ns (- 1%) |   3.6ns (+ 0%) | latin64        | - 1% |
| hono-types               |    7901 |  98.6% |       - |       - |   3.5ns |  3.5ns (+ 1%) |  3.4ns (- 3%) |   4.5ns (+29%) | latin64        | - 3% |
| pdfjs-dist-pdf           |   34823 |  97.9% |   0.09% |  0.029% |   4.1ns |  3.9ns (- 4%) |  3.6ns (-12%) |   3.6ns (-11%) | latin64        | -12% |
| lodash                   |   14084 |  83.4% |   1.63% |  1.370% |   8.6ns |  5.7ns (-34%) |  5.5ns (-36%) |   5.7ns (-34%) | latin64        | -36% |
| TypeScript-checker       |  119352 |  72.9% |   0.01% |       - |  11.8ns |  6.6ns (-44%) |  5.6ns (-52%) |   5.9ns (-50%) | latin64        | -52% |
| RadixUIAdoptionSection   |     210 |  71.9% |   0.48% |  0.952% |   7.6ns |  6.1ns (-20%) |  5.6ns (-26%) |   5.7ns (-25%) | latin64        | -26% |
| excalidraw-App           |   16984 |  68.5% |   0.01% |       - |  11.2ns |  5.7ns (-49%) |  5.4ns (-52%) |   5.4ns (-51%) | latin64        | -52% |
| three                    |   74857 |  59.9% |   0.25% |       - |  13.9ns |  6.6ns (-53%) |  6.1ns (-56%) |   6.6ns (-53%) | latin64        | -56% |
| outline-Search           |     798 |  56.2% |       - |  0.501% |  13.0ns |  7.5ns (-42%) |  7.0ns (-46%) |   7.1ns (-46%) | latin64        | -46% |
| echarts                  |  161227 |   4.3% |   0.05% |  0.079% |  28.5ns | 14.1ns (-50%) | 13.6ns (-52%) |  13.5ns (-53%) | latin-source64 | -53% |
| victory                  |  103377 |   2.8% |   0.09% |  0.002% |  32.0ns | 18.3ns (-43%) | 13.0ns (-59%) |  13.5ns (-58%) | latin64        | -59% |
| d3                       |   47207 |   1.9% |   0.04% |  0.004% |  22.5ns |  8.7ns (-61%) |  8.2ns (-64%) |   9.0ns (-60%) | latin64        | -64% |
| antd                     |  230650 |   1.3% |   0.03% |  0.012% |  37.8ns | 23.9ns (-37%) | 17.0ns (-55%) |  17.4ns (-54%) | latin64        | -55% |
| typescript               |  405969 |   0.6% |   0.04% |  0.001% |  34.5ns | 19.4ns (-44%) | 16.7ns (-52%) |  17.4ns (-50%) | latin64        | -52% |
| terser-bundle.min        |   52283 |   0.2% |   0.13% |  0.033% |  29.5ns | 11.8ns (-60%) | 10.1ns (-66%) |  10.9ns (-63%) | latin64        | -66% |
| cal.com                  |   72367 |   0.1% |   0.05% |  0.011% |  34.2ns | 14.9ns (-57%) | 12.3ns (-64%) |  13.5ns (-60%) | latin64        | -64% |
| ------------------------ | ------- | ------ | ------- | ------- | ------- | ------------- | ------------- | -------------- | -------------- | ---- |
| Average                  |   56051 |  64.8% |   0.24% |  0.125% |  13.1ns |  7.7ns (-41%) |  6.7ns (-49%) |   7.0ns (-47%) | latin64        | -49% |

### `latin64` vs `latin-4-chunk64` vs `latin-8-chunk64` vs `latin-16-chunk64`

| File                     | strings |  ASCII | non-src | unicode | latin64 | latin-4-chunk64 | latin-8-chunk64 | latin-16-chunk64 | fastest          |   by |
| ------------------------ | ------: | -----: | ------: | ------: | ------: | --------------: | --------------: | ---------------: | ---------------- | ---: |
| TypeScript-binder        |    8681 | 100.0% |       - |       - |   3.3ns |    3.3ns (- 0%) |    3.3ns (- 0%) |     3.3ns (- 0%) | latin-16-chunk64 | - 0% |
| next.js-index            |    1618 | 100.0% |       - |       - |   3.3ns |    3.3ns (- 0%) |    3.3ns (- 0%) |     3.3ns (- 0%) | latin-16-chunk64 | - 0% |
| next.js-next             |     938 | 100.0% |       - |       - |   3.3ns |    3.3ns (+ 0%) |    3.3ns (+ 0%) |     3.3ns (+ 0%) | latin64          |      |
| prettier-handle-comments |    1297 | 100.0% |       - |       - |   3.3ns |    3.3ns (+ 0%) |    3.3ns (- 0%) |     3.3ns (+ 0%) | latin-8-chunk64  | - 0% |
| moment                   |    9044 | 100.0% |   0.03% |       - |   3.4ns |    3.4ns (- 0%) |    3.4ns (- 0%) |     3.4ns (- 0%) | latin-4-chunk64  | - 0% |
| jquery                   |   14696 | 100.0% |   0.24% |  0.007% |   3.4ns |    3.4ns (- 0%) |    3.4ns (- 0%) |     3.4ns (- 0%) | latin-16-chunk64 | - 0% |
| react-react.development  |    2733 | 100.0% |   0.37% |       - |   3.5ns |    3.4ns (- 1%) |    3.4ns (- 1%) |     3.4ns (- 1%) | latin-16-chunk64 | - 1% |
| vue                      |   19091 | 100.0% |   0.59% |       - |   3.5ns |    3.5ns (- 1%) |    3.5ns (- 2%) |     3.5ns (- 2%) | latin-16-chunk64 | - 2% |
| core-errors              |     343 | 100.0% |   0.87% |       - |   4.1ns |    4.2ns (+ 0%) |    4.1ns (- 0%) |     4.1ns (- 0%) | latin-8-chunk64  | - 0% |
| prettier-core            |     752 | 100.0% |   0.93% |  0.133% |   3.6ns |    3.6ns (+ 0%) |    3.9ns (+10%) |     4.2ns (+19%) | latin64          |      |
| hono-types               |    7901 |  98.6% |       - |       - |   3.4ns |    3.4ns (- 1%) |    3.4ns (- 1%) |     3.4ns (- 1%) | latin-16-chunk64 | - 1% |
| pdfjs-dist-pdf           |   34823 |  97.9% |   0.09% |  0.029% |   3.6ns |    3.5ns (- 4%) |    3.5ns (- 4%) |     3.5ns (- 4%) | latin-16-chunk64 | - 4% |
| lodash                   |   14084 |  83.4% |   1.63% |  1.370% |   5.5ns |    5.0ns (- 9%) |    5.1ns (- 7%) |     4.8ns (-14%) | latin-16-chunk64 | -14% |
| TypeScript-checker       |  119352 |  72.9% |   0.01% |       - |   5.6ns |    4.2ns (-26%) |    4.6ns (-18%) |     4.0ns (-29%) | latin-16-chunk64 | -29% |
| RadixUIAdoptionSection   |     210 |  71.9% |   0.48% |  0.952% |   5.6ns |    5.0ns (- 9%) |    4.9ns (-12%) |     5.0ns (-11%) | latin-8-chunk64  | -12% |
| excalidraw-App           |   16984 |  68.5% |   0.01% |       - |   5.4ns |    3.9ns (-27%) |    4.3ns (-20%) |     3.7ns (-30%) | latin-16-chunk64 | -30% |
| three                    |   74857 |  59.9% |   0.25% |       - |   6.2ns |    5.3ns (-15%) |    5.3ns (-15%) |     4.3ns (-30%) | latin-16-chunk64 | -30% |
| outline-Search           |     798 |  56.2% |       - |  0.501% |   7.0ns |    5.3ns (-24%) |    5.1ns (-27%) |     5.0ns (-28%) | latin-16-chunk64 | -28% |
| echarts                  |  161227 |   4.3% |   0.05% |  0.079% |  13.4ns |    9.3ns (-31%) |    7.7ns (-43%) |     4.9ns (-64%) | latin-16-chunk64 | -64% |
| victory                  |  103377 |   2.8% |   0.09% |  0.002% |  13.0ns |    7.6ns (-42%) |    6.6ns (-49%) |     5.1ns (-61%) | latin-16-chunk64 | -61% |
| d3                       |   47207 |   1.9% |   0.04% |  0.004% |   8.7ns |    7.8ns (-10%) |    5.8ns (-34%) |     4.4ns (-49%) | latin-16-chunk64 | -49% |
| antd                     |  230650 |   1.3% |   0.03% |  0.012% |  17.1ns |   11.4ns (-33%) |    9.8ns (-42%) |     8.2ns (-52%) | latin-16-chunk64 | -52% |
| typescript               |  405969 |   0.6% |   0.04% |  0.001% |  17.0ns |   12.5ns (-27%) |   10.0ns (-41%) |     7.0ns (-59%) | latin-16-chunk64 | -59% |
| terser-bundle.min        |   52283 |   0.2% |   0.13% |  0.033% |  11.4ns |    7.6ns (-33%) |    7.4ns (-35%) |     4.9ns (-57%) | latin-16-chunk64 | -57% |
| cal.com                  |   72367 |   0.1% |   0.05% |  0.011% |  13.5ns |    7.7ns (-43%) |    7.8ns (-42%) |     5.6ns (-59%) | latin-16-chunk64 | -59% |
| ------------------------ | ------- | ------ | ------- | ------- | ------- | --------------- | --------------- | ---------------- | ---------------- | ---- |
| Average                  |   56051 |  64.8% |   0.24% |  0.125% |   6.8ns |    5.4ns (-22%) |    5.1ns (-26%) |     4.4ns (-36%) | latin-16-chunk64 | -36% |

### `latin-source64` vs `latin-slice64` vs `latin-slice-onebyte64` vs `utf8-slice64`

| File                     | strings |  ASCII | non-src | unicode | latin-source64 | latin-slice64 | latin-slice-onebyte64 |  utf8-slice64 | fastest               |   by |
| ------------------------ | ------: | -----: | ------: | ------: | -------------: | ------------: | --------------------: | ------------: | --------------------- | ---: |
| TypeScript-binder        |    8681 | 100.0% |       - |       - |          3.3ns |  3.3ns (+ 0%) |          3.3ns (+ 0%) |  3.3ns (+ 0%) | latin-source64        |      |
| next.js-index            |    1618 | 100.0% |       - |       - |          3.3ns |  3.3ns (+ 0%) |          3.3ns (+ 0%) |  3.3ns (+ 0%) | latin-source64        |      |
| next.js-next             |     938 | 100.0% |       - |       - |          3.3ns |  3.3ns (- 0%) |          3.3ns (+ 0%) |  3.3ns (+ 0%) | latin-slice64         | - 0% |
| prettier-handle-comments |    1297 | 100.0% |       - |       - |          3.3ns |  3.3ns (+ 0%) |          3.3ns (- 0%) |  3.3ns (- 0%) | utf8-slice64          | - 0% |
| moment                   |    9044 | 100.0% |   0.03% |       - |          3.4ns |  3.4ns (+ 0%) |          3.4ns (+ 0%) |  3.4ns (+ 0%) | latin-source64        |      |
| jquery                   |   14696 | 100.0% |   0.24% |  0.007% |          3.5ns |  3.5ns (+ 0%) |          3.5ns (+ 0%) |  3.5ns (+ 0%) | latin-source64        |      |
| react-react.development  |    2733 | 100.0% |   0.37% |       - |          3.6ns |  3.6ns (- 0%) |          3.6ns (+ 0%) |  3.6ns (- 0%) | utf8-slice64          | - 0% |
| vue                      |   19091 | 100.0% |   0.59% |       - |          3.7ns |  3.7ns (+ 0%) |          3.7ns (- 0%) |  3.6ns (- 1%) | utf8-slice64          | - 1% |
| core-errors              |     343 | 100.0% |   0.87% |       - |          4.1ns |  4.1ns (+ 0%) |          4.1ns (+ 0%) |  3.8ns (- 6%) | utf8-slice64          | - 6% |
| prettier-core            |     752 | 100.0% |   0.93% |  0.133% |          3.6ns |  3.6ns (+ 1%) |          3.6ns (+ 0%) |  3.6ns (- 1%) | utf8-slice64          | - 1% |
| hono-types               |    7901 |  98.6% |       - |       - |          3.4ns |  3.4ns (+ 1%) |          3.4ns (+ 0%) |  3.4ns (- 0%) | utf8-slice64          | - 0% |
| pdfjs-dist-pdf           |   34823 |  97.9% |   0.09% |  0.029% |          3.6ns |  3.6ns (- 0%) |          3.6ns (- 0%) |  3.6ns (+ 0%) | latin-slice64         | - 0% |
| lodash                   |   14084 |  83.4% |   1.63% |  1.370% |          5.6ns |  5.6ns (+ 0%) |          5.7ns (+ 1%) |  5.2ns (- 7%) | utf8-slice64          | - 7% |
| TypeScript-checker       |  119352 |  72.9% |   0.01% |       - |          5.6ns |  5.7ns (+ 1%) |          5.6ns (+ 0%) |  5.6ns (- 1%) | utf8-slice64          | - 1% |
| RadixUIAdoptionSection   |     210 |  71.9% |   0.48% |  0.952% |          5.7ns |  5.6ns (- 1%) |          5.6ns (- 1%) |  5.2ns (- 8%) | utf8-slice64          | - 8% |
| excalidraw-App           |   16984 |  68.5% |   0.01% |       - |          5.4ns |  5.4ns (- 0%) |          5.4ns (- 0%) |  5.5ns (+ 1%) | latin-slice-onebyte64 | - 0% |
| three                    |   74857 |  59.9% |   0.25% |       - |          6.3ns |  6.2ns (- 1%) |          6.2ns (- 1%) |  6.2ns (- 2%) | utf8-slice64          | - 2% |
| outline-Search           |     798 |  56.2% |       - |  0.501% |          7.0ns |  7.0ns (+ 0%) |          7.0ns (+ 1%) |  6.6ns (- 5%) | utf8-slice64          | - 5% |
| echarts                  |  161227 |   4.3% |   0.05% |  0.079% |         13.5ns | 13.3ns (- 1%) |         13.1ns (- 3%) | 13.5ns (+ 0%) | latin-slice-onebyte64 | - 3% |
| victory                  |  103377 |   2.8% |   0.09% |  0.002% |         12.9ns | 12.8ns (- 1%) |         12.4ns (- 4%) | 12.7ns (- 2%) | latin-slice-onebyte64 | - 4% |
| d3                       |   47207 |   1.9% |   0.04% |  0.004% |          8.2ns |  8.3ns (+ 2%) |          7.9ns (- 3%) |  8.0ns (- 1%) | latin-slice-onebyte64 | - 3% |
| antd                     |  230650 |   1.3% |   0.03% |  0.012% |         17.0ns | 17.0ns (- 0%) |         16.9ns (- 1%) | 16.3ns (- 4%) | utf8-slice64          | - 4% |
| typescript               |  405969 |   0.6% |   0.04% |  0.001% |         16.7ns | 16.8ns (+ 0%) |         16.7ns (+ 0%) | 16.9ns (+ 1%) | latin-source64        |      |
| terser-bundle.min        |   52283 |   0.2% |   0.13% |  0.033% |         11.3ns | 11.5ns (+ 1%) |         10.6ns (- 6%) | 10.6ns (- 6%) | latin-slice-onebyte64 | - 6% |
| cal.com                  |   72367 |   0.1% |   0.05% |  0.011% |         13.7ns | 13.7ns (+ 1%) |         13.0ns (- 5%) | 13.2ns (- 3%) | latin-slice-onebyte64 | - 5% |
| ------------------------ | ------- | ------ | ------- | ------- | -------------- | ------------- | --------------------- | ------------- | --------------------- | ---- |
| Average                  |   56051 |  64.8% |   0.24% |  0.125% |          6.8ns |  6.8ns (+ 0%) |          6.7ns (- 1%) |  6.7ns (- 2%) | utf8-slice64          | - 2% |

### `pr31301` vs `pr31301-chunk*` vs `pr31301-bits*`

| File                     | strings |  ASCII | non-src | unicode | pr31301 | pr31301-chunk4 | pr31301-chunk8 | pr31301-chunk16 | pr31301-bits4 | pr31301-bits8 | pr31301-bits16 | fastest         |   by |
| ------------------------ | ------: | -----: | ------: | ------: | ------: | -------------: | -------------: | --------------: | ------------: | ------------: | -------------: | --------------- | ---: |
| TypeScript-binder        |    8681 | 100.0% |       - |       - |   2.5ns |   2.7ns (+ 7%) |   2.7ns (+ 7%) |    2.7ns (+ 7%) |  2.7ns (+ 7%) |  2.7ns (+ 7%) |   2.7ns (+ 7%) | pr31301         |      |
| next.js-index            |    1618 | 100.0% |       - |       - |   2.7ns |   2.7ns (+ 2%) |   2.7ns (+ 2%) |    2.7ns (+ 1%) |  2.7ns (+ 2%) |  2.7ns (+ 2%) |   2.7ns (+ 2%) | pr31301         |      |
| next.js-next             |     938 | 100.0% |       - |       - |   2.7ns |   2.7ns (+ 0%) |   2.7ns (+ 0%) |    2.7ns (+ 0%) |  2.7ns (+ 0%) |  2.7ns (- 0%) |   2.7ns (- 0%) | pr31301-bits8   | - 0% |
| prettier-handle-comments |    1297 | 100.0% |       - |       - |   2.7ns |   2.7ns (+ 0%) |   2.7ns (+ 0%) |    2.7ns (+ 0%) |  2.7ns (+ 0%) |  2.7ns (+ 0%) |   2.7ns (+ 0%) | pr31301         |      |
| moment                   |    9044 | 100.0% |   0.03% |       - |   2.7ns |   2.7ns (+ 1%) |   2.7ns (+ 1%) |    2.7ns (+ 1%) |  2.7ns (- 0%) |  2.7ns (+ 1%) |   2.7ns (+ 1%) | pr31301-bits4   | - 0% |
| jquery                   |   14696 | 100.0% |   0.24% |  0.007% |   2.8ns |   2.8ns (+ 0%) |   2.9ns (+ 1%) |    2.9ns (+ 2%) |  2.8ns (- 0%) |  2.8ns (- 1%) |   2.8ns (- 0%) | pr31301-bits8   | - 1% |
| react-react.development  |    2733 | 100.0% |   0.37% |       - |   2.9ns |   2.9ns (- 0%) |   2.9ns (+ 0%) |    2.9ns (- 0%) |  2.9ns (- 1%) |  2.9ns (- 0%) |   2.9ns (- 1%) | pr31301-bits4   | - 1% |
| vue                      |   19091 | 100.0% |   0.59% |       - |   3.0ns |   3.0ns (+ 0%) |   3.0ns (+ 0%) |    3.0ns (- 0%) |  3.0ns (- 1%) |  3.0ns (- 1%) |   3.0ns (- 1%) | pr31301-bits16  | - 1% |
| core-errors              |     343 | 100.0% |   0.87% |       - |   3.3ns |   3.3ns (+ 0%) |   3.3ns (- 1%) |    3.3ns (- 1%) |  3.3ns (- 0%) |  3.3ns (- 1%) |   3.3ns (- 1%) | pr31301-chunk8  | - 1% |
| prettier-core            |     752 | 100.0% |   0.93% |  0.133% |   2.9ns |   3.0ns (+ 1%) |   2.9ns (+ 0%) |    3.0ns (+ 1%) |  2.9ns (- 1%) |  2.9ns (- 0%) |   2.9ns (- 1%) | pr31301-bits16  | - 1% |
| hono-types               |    7901 |  98.6% |       - |       - |   3.4ns |   3.4ns (+ 0%) |   3.4ns (- 0%) |    3.4ns (+ 1%) |  3.4ns (- 0%) |  3.4ns (- 0%) |   3.4ns (- 0%) | pr31301-bits4   | - 0% |
| pdfjs-dist-pdf           |   34823 |  97.9% |   0.09% |  0.029% |   3.4ns |   3.4ns (+ 0%) |   3.4ns (- 0%) |    3.4ns (- 1%) |  3.4ns (- 1%) |  3.4ns (- 0%) |   3.4ns (- 0%) | pr31301-bits4   | - 1% |
| lodash                   |   14084 |  83.4% |   1.63% |  1.370% |   4.1ns |   4.1ns (- 0%) |   4.1ns (- 0%) |    4.1ns (- 0%) |  4.1ns (+ 0%) |  4.1ns (+ 0%) |   4.1ns (+ 0%) | pr31301-chunk16 | - 0% |
| TypeScript-checker       |  119352 |  72.9% |   0.01% |       - |   3.3ns |   3.3ns (+ 0%) |   3.3ns (- 0%) |    3.3ns (- 0%) |  3.2ns (- 1%) |  3.3ns (- 0%) |   3.2ns (- 0%) | pr31301-bits4   | - 1% |
| RadixUIAdoptionSection   |     210 |  71.9% |   0.48% |  0.952% |   4.1ns |   4.0ns (- 0%) |   4.0ns (- 2%) |    3.9ns (- 3%) |  3.9ns (- 3%) |  4.0ns (- 2%) |   4.0ns (- 2%) | pr31301-bits4   | - 3% |
| excalidraw-App           |   16984 |  68.5% |   0.01% |       - |   3.2ns |   3.2ns (- 0%) |   3.3ns (+ 1%) |    3.2ns (- 1%) |  3.2ns (- 0%) |  3.2ns (- 0%) |   3.2ns (- 0%) | pr31301-chunk16 | - 1% |
| three                    |   74857 |  59.9% |   0.25% |       - |   4.5ns |   4.3ns (- 5%) |   4.2ns (- 6%) |    3.8ns (-16%) |  4.3ns (- 6%) |  4.0ns (-11%) |   3.8ns (-16%) | pr31301-bits16  | -16% |
| outline-Search           |     798 |  56.2% |       - |  0.501% |   3.9ns |   3.7ns (- 6%) |   3.7ns (- 6%) |    3.7ns (- 6%) |  3.7ns (- 6%) |  3.7ns (- 6%) |   3.7ns (- 6%) | pr31301-bits4   | - 6% |
| echarts                  |  161227 |   4.3% |   0.05% |  0.079% |  13.5ns |   9.6ns (-29%) |   8.1ns (-40%) |    5.3ns (-61%) |  9.1ns (-32%) |  7.7ns (-43%) |   5.2ns (-61%) | pr31301-bits16  | -61% |
| victory                  |  103377 |   2.8% |   0.09% |  0.002% |   7.0ns |   5.3ns (-25%) |   5.1ns (-28%) |    4.2ns (-40%) |  5.0ns (-28%) |  4.6ns (-35%) |   4.2ns (-41%) | pr31301-bits16  | -41% |
| d3                       |   47207 |   1.9% |   0.04% |  0.004% |   7.4ns |   8.0ns (+ 8%) |   6.1ns (-18%) |    4.7ns (-36%) |  7.8ns (+ 6%) |  5.8ns (-21%) |   4.7ns (-36%) | pr31301-bits16  | -36% |
| antd                     |  230650 |   1.3% |   0.03% |  0.012% |  16.0ns |  10.7ns (-33%) |   9.4ns (-42%) |    7.6ns (-52%) | 10.2ns (-36%) |  8.9ns (-45%) |   7.5ns (-53%) | pr31301-bits16  | -53% |
| typescript               |  405969 |   0.6% |   0.04% |  0.001% |  14.9ns |  10.7ns (-28%) |   9.1ns (-39%) |    6.6ns (-56%) | 10.3ns (-31%) |  8.8ns (-41%) |   6.5ns (-56%) | pr31301-bits16  | -56% |
| terser-bundle.min        |   52283 |   0.2% |   0.13% |  0.033% |  10.2ns |   8.4ns (-18%) |   7.9ns (-22%) |    5.3ns (-48%) |  7.9ns (-22%) |  7.3ns (-29%) |   5.2ns (-49%) | pr31301-bits16  | -49% |
| cal.com                  |   72367 |   0.1% |   0.05% |  0.011% |  12.4ns |   8.2ns (-34%) |   8.6ns (-30%) |    5.9ns (-52%) |  7.5ns (-40%) |  7.3ns (-41%) |   5.8ns (-54%) | pr31301-bits16  | -54% |
| ------------------------ | ------- | ------ | ------- | ------- | ------- | -------------- | -------------- | --------------- | ------------- | ------------- | -------------- | --------------- | ---- |
| Average                  |   56051 |  64.8% |   0.24% |  0.125% |   5.6ns |   4.8ns (-15%) |   4.5ns (-20%) |    3.9ns (-31%) |  4.6ns (-17%) |  4.3ns (-23%) |   3.9ns (-31%) | pr31301-bits16  | -31% |

## Adding a new version

To add a new `deserializeStr` implementation to the benchmark, create a `.mjs` file in the `versions` directory.

The file should export two functions:

- `deserializeStr(pos)` - the implementation to benchmark.
- `setup()` - called once after state is injected for each fixture. Use this for
  any per-fixture initialization (e.g. computing `firstNonAsciiPos`). Can be a no-op.

The bench script wraps each version file with boilerplate that provides the following variables,
available as globals within the version file:

| Variable / function | Type           | Description                                                    |
| ------------------- | -------------- | -------------------------------------------------------------- |
| `uint8`             | `Uint8Array`   | The combined buffer (strBin + strData + source + zero padding) |
| `uint32`            | `Uint32Array`  | `Uint32Array` view over `uint8`'s backing buffer               |
| `int32`             | `Int32Array`   | `Int32Array` view over `uint8`'s backing buffer                |
| `float64`           | `Float64Array` | `Float64Array` view over `uint8`'s backing buffer              |
| `sourceText`        | `string`       | The source text as a JS string                                 |
| `sourceIsAscii`     | `boolean`      | `true` if source is pure ASCII                                 |
| `sourceStartPos`    | `number`       | Start of source region in buffer                               |
| `sourceEndPos`      | `number`       | End of source region in buffer                                 |

`deserializeStr(pos)` receives a byte offset into the buffer.
The string descriptor at that offset contains two `uint32` values the function needs to read:

- `uint32[pos >> 2]` - byte offset of the string's UTF-8 data in the buffer
- `uint32[(pos >> 2) + 2]` - byte length of the string (UTF-8 bytes)

See `versions/current.mjs` for the baseline implementation.

## Filtering

While working on different versions, you can alter which versions are benchmarked by:

- Benchmark only some versions: Add them to `FILTER` in `bench.ts`.
- Change the baseline version: Alter `BASELINE` in `bench.ts`.

## Inspecting assembly for versions

To get the assembly that TurboFan produces for a version:

```bash
pnpm asm <version-name> > dump.txt
```

The output is verbose, but Claude Code seems to be good at analyzing it. Presumably other AIs will be too.

## Files

- `construct.ts` - Downloads source files, patches `oxc-parser`'s deserializer for instrumentation,
  captures `deserializeStr` calls, produces fixture data.
- `verify.ts` - Validates that the fixture data produces the correct strings,
  and all `deserializeStr` implementations produce the correct strings.
- `bench.ts` - Benchmarks multiple `deserializeStr` implementations.
- `urls.json` - URLs of benchmark source files.
- `versions` directory - `deserializeStr` implementations to benchmark.
- `fixtures` directory - Captured data per benchmark file.
