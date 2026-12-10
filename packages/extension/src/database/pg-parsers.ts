type Parse = (text: string) => unknown;

const SAFE = [BigInt(Number.MIN_SAFE_INTEGER), BigInt(Number.MAX_SAFE_INTEGER)] as const;
const int8: Parse = (text) => {
  const n = BigInt(text);
  return n >= SAFE[0] && n <= SAFE[1] ? Number(n) : n;
};
// NaN and Infinity have no JSON number: they stay text.
const float: Parse = (text) => (Number.isFinite(Number(text)) ? Number(text) : text);
// Every other type is its postgres text: a row never holds a Date, an interval or a json object.
export const TEXT: Parse = (value) => value;

// bool, int2, int4, oid, int8, float4, float8 by oid. Each driver keeps its own bytea (17).
export const PARSERS: Record<number, Parse> = {
  16: (value) => value === 't',
  20: int8,
  21: Number,
  23: Number,
  26: Number,
  700: float,
  701: float,
};
