import { DESCRIPTION_MAX } from './discovery.schema.js';

// A text that is cut ends with an ellipsis and never with half a character.
export const shortText = (text: string): string => {
  const whole = text.trim();
  if (whole.length <= DESCRIPTION_MAX) return whole;
  const cut = whole.slice(0, DESCRIPTION_MAX - 1).replace(/[\uD800-\uDBFF]$/, '');
  return `${cut.trimEnd()}…`;
};
