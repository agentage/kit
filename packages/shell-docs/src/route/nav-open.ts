import { readStore, writeStore } from '@agentage/shell-core';
import { useEffect, useState } from 'react';
import { hasItem, type NavSection } from './nav.js';

type Choices = Record<string, boolean>;

const read = (key: string): Choices => {
  try {
    const raw = JSON.parse(readStore(key) ?? '{}') as unknown;
    return raw && typeof raw === 'object' ? (raw as Choices) : {};
  } catch {
    return {};
  }
};

interface Input {
  // One storage key per site and app, so the choices of one site never open a group of another.
  storeKey: string;
  groups: NavSection[];
  active: string | null;
  page: string | null;
  searching: boolean;
}

// The hand choices, kept under the key; the group of a visited page is added while rendering.
const useChoices = (storeKey: string, here: string | null) => {
  const [choices, setChoices] = useState(() => read(storeKey));
  const [seen, setSeen] = useState<string | null>(null);
  if (seen !== here) {
    setSeen(here);
    if (here && choices[here] !== true) setChoices({ ...choices, [here]: true });
  }
  useEffect(() => writeStore(storeKey, JSON.stringify(choices)), [storeKey, choices]);
  return [choices, setChoices] as const;
};

// Which groups show their pages: the hand choice, the group of the open page, or all while searching.
export const useNavOpen = ({ storeKey, groups, active, page, searching }: Input) => {
  const here = groups.find((g) => hasItem(g, active))?.id ?? null;
  const [choices, setChoices] = useChoices(storeKey, here);
  // A group the user shut while its own page is open stays shut until the page changes.
  const [shut, setShut] = useState<{ page: string | null; id: string } | null>(null);
  if (shut && shut.page !== page) setShut(null);
  const isOpen = (id: string) =>
    searching || (id === here && shut?.id !== id) || (id !== here && choices[id] === true);
  const setOpen = (id: string, next: boolean) => {
    if (searching) return;
    if (id === here) setShut(next ? null : { page, id });
    setChoices({ ...choices, [id]: next });
  };
  return { isOpen, setOpen };
};
