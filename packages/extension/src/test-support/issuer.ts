import { type AddressInfo } from 'node:net';
import { SignJWT } from 'jose';
import { createIssuer, newKeys, type IssuerSettings } from '../tool/up/dev-issuer-app.js';

export const AUDIENCE = '*.agentage.io';
// http, as the test issuer is: an https origin needs an https issuer (part-auth.ts).
export const ORIGIN = 'http://probe.next.agentage.io';

export interface TestIssuer {
  url: string;
  keys: ReturnType<typeof newKeys>;
  settings: IssuerSettings;
  bearer(body: Record<string, unknown>): Promise<string>;
  // Any claims, also ones the dev issuer never signs.
  signed(claims: Record<string, unknown>): Promise<string>;
  revoke(jti: string): Promise<Response>;
  close(): Promise<void>;
}

const post = (url: string, body: object) =>
  fetch(url, { method: 'POST', body: JSON.stringify(body) });

// The dev issuer of `up` on 127.0.0.1, naming itself by the URL it listens on.
export const startIssuer = async (audience = AUDIENCE): Promise<TestIssuer> => {
  const settings: IssuerSettings = { issuer: '', audience };
  const keys = newKeys();
  const server = createIssuer(settings, keys);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  settings.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: settings.issuer,
    keys,
    settings,
    bearer: async (body) => {
      const { token } = (await (await post(`${settings.issuer}/token`, body)).json()) as {
        token: string;
      };
      return `Bearer ${token}`;
    },
    signed: async (claims) => {
      const iat = Math.floor(Date.now() / 1000);
      const base = { iss: settings.issuer, aud: audience, sub: 'usr_1', scope: 'probe:read', iat };
      const jwt = await new SignJWT({ ...base, exp: iat + 300, ...claims })
        .setProtectedHeader({ alg: 'EdDSA', typ: 'at+jwt', kid: keys.kid })
        .sign(keys.privateKey);
      return `Bearer aga_${jwt}`;
    },
    revoke: (jti) => post(`${settings.issuer}/revoke`, { jti }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
};

export const claimsOf = (bearer: string): Record<string, unknown> =>
  JSON.parse(Buffer.from(bearer.split('.')[1] ?? '', 'base64url').toString()) as Record<
    string,
    unknown
  >;
