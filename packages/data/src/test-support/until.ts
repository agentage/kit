// Waits for an event the test counts, with no clock: the test timeout is the only bound.
export const until = async (done: () => boolean | Promise<boolean>): Promise<void> => {
  while (!(await done())) await new Promise((r) => setTimeout(r, 1));
};
