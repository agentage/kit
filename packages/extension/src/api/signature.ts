import { createHmac, timingSafeEqual } from 'node:crypto';

export interface VerifySignatureInput {
  secret: string;
  rawBody: Buffer | string;
  // The header value, such as x-hub-signature-256.
  signature: string | undefined;
  prefix?: string;
}

const HEX = /^[0-9a-f]{64}$/i;

// HMAC SHA-256 over the exact bytes, hex, constant-time; false (never a throw) on a bad signature.
export const verifySignature = ({
  secret,
  rawBody,
  signature,
  prefix = 'sha256=',
}: VerifySignatureInput): boolean => {
  if (typeof signature !== 'string' || !secret || !signature.startsWith(prefix)) return false;
  const given = signature.slice(prefix.length);
  if (!HEX.test(given)) return false;
  const want = createHmac('sha256', secret).update(rawBody).digest();
  return timingSafeEqual(want, Buffer.from(given, 'hex'));
};
