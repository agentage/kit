// After a control hides itself, focus goes to the control that takes its place (never to body).
export const focusSoon = (selector: string) =>
  requestAnimationFrame(() =>
    requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus())
  );
