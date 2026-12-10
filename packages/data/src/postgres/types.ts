import pg from 'pg';
import { PARSERS, TEXT } from '@agentage/extension/internal';

type Parse = (text: string) => unknown;

// bool, int2, int4, oid, int8, float4, float8 by oid are the kit's parsers, so a local postgres database
// answers the same; bytea is pg's own; every other type is its postgres text.
const ofOid = (oid: number): Parse =>
  oid === 17 ? (pg.types.getTypeParser(17, 'text') as Parse) : (PARSERS[oid] ?? TEXT);

// Spec 3.3 for postgres (docs/data-service.md): so a row never holds a Date, an interval or a json object.
export const PG_TYPES = {
  getTypeParser: ofOid,
} as unknown as pg.CustomTypesConfig;
