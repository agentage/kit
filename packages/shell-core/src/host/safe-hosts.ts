// The name rule of an app host : one DNS label, so it is safe in a link.
const HOST_NAME = /^[a-z][a-z0-9-]{0,62}$/;

const isHostName = (value: unknown): value is string =>
  typeof value === 'string' && HOST_NAME.test(value);

// The session `hosts`: two or more distinct host names, else none. One bad entry drops the list.
export const safeHosts = (value: unknown): string[] | undefined =>
  Array.isArray(value) &&
  value.length > 1 &&
  value.every(isHostName) &&
  new Set(value).size === value.length
    ? value
    : undefined;
