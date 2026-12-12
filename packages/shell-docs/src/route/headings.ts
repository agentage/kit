import { useEffect, useState, type RefObject } from 'react';

export interface Heading {
  id: string;
  label: string;
  level: number;
}

// An h2 or h3 names its target by its own id, or by the id of the section it opens.
const targetId = (h: Element): string =>
  h.id || (h.parentElement?.tagName === 'SECTION' ? h.parentElement.id : '');

export const headingsOf = (root: ParentNode): Heading[] =>
  [...root.querySelectorAll('h2, h3')].flatMap((h) => {
    const id = targetId(h);
    const label = h.textContent?.trim() ?? '';
    return id && label ? [{ id, label, level: Number(h.tagName[1]) }] : [];
  });

const same = (a: Heading[], b: Heading[]) =>
  a.length === b.length && a.every((h, i) => h.id === b[i]?.id && h.label === b[i]?.label);

// The headings of the content, read again when the page (the key) or its markup changes.
export const useHeadings = (main: RefObject<HTMLElement | null>, pageKey: string) => {
  const [items, setItems] = useState<Heading[]>([]);
  useEffect(() => {
    const el = main.current;
    if (!el) return;
    const read = () => setItems((last) => (same(last, headingsOf(el)) ? last : headingsOf(el)));
    read();
    const watch = new MutationObserver(read);
    watch.observe(el, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [main, pageKey]);
  return items;
};

// The index of the last heading that has passed `offset` px from the top of the window.
export const useActiveHeading = (items: Heading[], offset: number) => {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const read = () => {
      const tops = items.map(
        (h) => document.getElementById(h.id)?.getBoundingClientRect().top ?? 0
      );
      const passed = tops.map((t, i) => (t <= offset ? i : -1)).filter((i) => i >= 0);
      setActive(passed.length ? passed[passed.length - 1]! : 0);
    };
    read();
    window.addEventListener('scroll', read, { passive: true });
    return () => window.removeEventListener('scroll', read);
  }, [items, offset]);
  return active;
};
