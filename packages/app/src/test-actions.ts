import { act } from 'react';

const found = (node: Element | null | undefined, what: string): HTMLElement => {
  if (!node) throw new Error(`${what}: no such element`);
  return node as HTMLElement;
};

export const click = (node: Element | null | undefined): Promise<void> =>
  act(async () => found(node, 'click').click());

// Sets the value of an input and fires the event React listens to.
export const type = async (input: Element | null | undefined, value: string): Promise<void> => {
  const field = found(input, 'type') as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

// Opens a Select by its trigger (role combobox) and picks the option whose text has `text`.
export const pick = async (trigger: Element | null | undefined, text: string): Promise<void> => {
  await click(trigger);
  const options = [...document.querySelectorAll('[role="option"]')];
  await click(options.find((o) => o.textContent?.includes(text)));
};
