import pg from 'pg';

type Parse = (text: string) => unknown;

const SAFE = [BigInt(Number.MIN_SAFE_INTEGER), BigInt(Number.MAX_SAFE_INTEGER)] as const;
const int8: Parse = (text) => {
  const n = BigInt(text);
  return n >= SAFE[0] && n <= SAFE[1] ? Number(n) : n;
};
// NaN and Infinity have no JSON number: they stay text.
const float: Parse = (text) => (Number.isFinite(Number(text)) ? Number(text) : text);
const text: Parse = (value) => value;

// bool, int2, int4, oid, int8, float4, float8, bytea by oid; every other type is its postgres text.
const PARSERS: Record<number, Parse> = {
  16: (value) => value === 't',
  17: pg.types.getTypeParser(17, 'text'),
  20: int8,
  21: Number,
  23: Number,
  26: Number,
  700: float,
  701: float,
};

// Spec 3.3 for postgres (docs/data-service.md): so a row never holds a Date, an interval or a json object.
export const PG_TYPES = {
  getTypeParser: (oid: number) => PARSERS[oid] ?? text,
} as unknown as pg.CustomTypesConfig;
