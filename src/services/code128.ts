// Code 128 encoder (subset B, plus optimal-ish A/C switching for the payload
// alphabet used here: uppercase letters, digits, ':', '-'). Pure function of
// the input string. Rejects anything outside printable ASCII 32..126.
const CODES_B = 32; // value 0 in subset B
const SWITCH_C = 99;
const SWITCH_B = 100;
const START_B = 104;
const START_C = 105;
const STOP = 106;

const WIDTHS: number[][] = (
  '212222,222122,222221,121223,121322,131222,122213,122312,132212,221213,' +
  '221312,231212,112232,122132,122231,113222,123122,123221,223211,221132,' +
  '221231,213212,223112,312131,311222,321122,321221,312212,322112,322211,' +
  '212123,212321,232121,111323,131123,131321,112313,132113,132311,211313,' +
  '231113,231311,112133,112331,132131,113123,113321,133121,313121,211331,' +
  '231131,213113,213311,213131,311123,311321,331121,312113,312311,332111,' +
  '314111,221411,431111,111224,111422,121124,121421,141122,141221,112214,' +
  '112412,122114,122411,142112,142211,241211,221114,413111,241112,134111,' +
  '111242,121142,121241,114212,124112,124211,411212,421112,421211,212141,' +
  '214121,412121,111143,111341,131141,114113,114311,411113,411311,113141,' +
  '114131,311141,411131,211412,211214,211232,2331112'
).split(',').map(s => s.split('').map(Number));

export type Code128Result = { widths: number[]; checksum: number; start: number };

export function encodeCode128(input: string): Code128Result {
  if (!input) throw new Error('CODE128_EMPTY');
  for (const ch of input) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 32 || c > 126) throw new Error('CODE128_UNSUPPORTED_CHAR');
  }

  const isDigit = (s: string, i: number) => i < s.length && s[i] >= '0' && s[i] <= '9';
  const digitRun = (s: string, i: number) => {
    let n = 0;
    while (isDigit(s, i + n)) n++;
    return n;
  };

  const symbols: number[] = [];
  let subset: 'B' | 'C';
  const leading = digitRun(input, 0);
  if (leading >= 4) subset = 'C';
  else subset = 'B';
  const start = subset === 'B' ? START_B : START_C;
  symbols.push(start);

  let i = 0;
  while (i < input.length) {
    if (subset === 'B') {
      const run = digitRun(input, i);
      if (run >= 4) {
        symbols.push(SWITCH_C);
        subset = 'C';
        continue;
      }
      symbols.push(input.charCodeAt(i) - CODES_B);
      i += 1;
    } else {
      // subset C: pairs of digits
      if (i + 1 < input.length && isDigit(input, i) && isDigit(input, i + 1)) {
        symbols.push(Number(input.slice(i, i + 2)));
        i += 2;
      } else {
        symbols.push(SWITCH_B);
        subset = 'B';
      }
    }
  }

  let checksum = start;
  for (let pos = 1; pos < symbols.length; pos++) checksum += symbols[pos] * pos;
  checksum %= 103;
  return { widths: [...symbols, checksum], checksum, start };
}

export function code128Widths(input: string): number[] {
  const { widths } = encodeCode128(input);
  const out: number[] = [];
  for (const code of widths) out.push(...WIDTHS[code]);
  out.push(...WIDTHS[STOP]);
  return out;
}

export function code128ModuleCount(input: string): number {
  return code128Widths(input).reduce((a, b) => a + b, 0);
}