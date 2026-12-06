import { type ExtensionPackage, fail, localOnlyRefusal } from '@agentage/extension/internal';

export const LOCAL_ONLY = 'LOCAL_ONLY';

// D125.3: a cloud or estate app host refuses databases (unless its env has the data service) and a non-empty uses, by name.
export const assertEstateServes = (
  pkg: ExtensionPackage,
  env: Record<string, string | undefined> = {}
): void => {
  const refusal = localOnlyRefusal(pkg, env);
  if (refusal)
    throw fail('VALIDATION_ERROR', refusal.message, {
      code: LOCAL_ONLY,
      details: { id: refusal.id, fields: refusal.fields },
    });
};

// The same check over many packages, one line each, as the cloud checks say a refusal.
export const estateRefusals = (
  pkgs: ExtensionPackage[],
  env: Record<string, string | undefined> = {}
): string[] =>
  pkgs.flatMap((pkg) => {
    const refusal = localOnlyRefusal(pkg, env);
    return refusal ? [`installation.json extensions ${refusal.id}: ${refusal.message}`] : [];
  });
