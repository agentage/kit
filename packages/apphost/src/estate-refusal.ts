import { type ExtensionPackage, fail, localOnlyRefusal } from '@agentage/extension/internal';

export const LOCAL_ONLY = 'LOCAL_ONLY';

// D125.3: a cloud or estate app host refuses databases and a non-empty uses, by name.
export const assertEstateServes = (pkg: ExtensionPackage): void => {
  const refusal = localOnlyRefusal(pkg);
  if (refusal)
    throw fail('VALIDATION_ERROR', refusal.message, {
      code: LOCAL_ONLY,
      details: { id: refusal.id, fields: refusal.fields },
    });
};

// The same check over many packages, one line each, as the cloud checks say a refusal.
export const estateRefusals = (pkgs: ExtensionPackage[]): string[] =>
  pkgs.flatMap((pkg) => {
    const refusal = localOnlyRefusal(pkg);
    return refusal ? [`installation.json extensions ${refusal.id}: ${refusal.message}`] : [];
  });
