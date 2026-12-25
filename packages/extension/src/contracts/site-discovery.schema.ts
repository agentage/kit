import { z } from 'zod';

export const SITE_DISCOVERY_PATH = '/.well-known/agentage.json';

// The discovery document of a site. A site can leave out a key or send an empty string for an
// unset one, so a reader checks the origin that it uses.
export const SiteDiscoverySchema = z.object({
  issuer: z.string().optional().describe('The origin of the sign-in service.'),
  platform: z.string().optional().describe('The origin of the account api.'),
  markets: z.array(z.string()).optional().describe('The origins of the markets, the first wins.'),
  cloud: z.string().optional().describe('The origin of the cloud api.'),
});

export type SiteDiscovery = z.infer<typeof SiteDiscoverySchema>;
