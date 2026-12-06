// sessionStorage that never throws: blocked storage keeps nothing.
export const readSession = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

export const writeSession = (key: string, value: string): void => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Blocked storage: the groups stay as they are for this page only.
  }
};
