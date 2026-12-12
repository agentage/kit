import { useEffect, useState, type RefObject } from 'react';

export interface Heading {
  id: string;
  label: string;
  level: number;
}

// A heading that is drawn: one in a closed tab panel or details has no box and no jump.
export const drawn = (h: Element) => h.checkVisibility?.() !== false;

// An h2 or h3 names its target by its own id, or by the id of the nearest section above it.
// A section id names the first heading of the section only (with or without an id of its own).
export const headingsOf = (root: ParentNode): Heading[] => {
  const claimed = new Set<Element>();
  const used = new Set<string>();
  return [...root.querySelectorAll('h2, h3')].flatMap((h) => {
    const section = h.closest('section[id]');
    const free = !!section && !claimed.has(section);
    if (section) claimed.add(section);
    const id = h.id || (free ? section.id : '');
    const label = h.textContent?.trim() ?? '';
    if (!id || !label || used.has(id) || !drawn(h)) return [];
    used.add(id);
    return [{ id, label, level: Number(h.tagName[1]) }];
  });
};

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
    watch.observe(el, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['hidden', 'open', 'class', 'style'],
    });
    return () => watch.disconnect();
  }, [main, pageKey]);
  return items;
};

// The index of the last heading that has passed `offset` px from the top of the window.
export const useActiveHeading = (items: Heading[], offset: number) => {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const read = () => {
      const root = document.documentElement;
      if (window.scrollY > 0 && window.innerHeight + window.scrollY >= root.scrollHeight - 2)
        return setActive(items.length - 1);
      const passed = items.flatMap((h, i) => {
        const el = document.getElementById(h.id);
        return el && drawn(el) && el.getBoundingClientRect().top <= offset ? [i] : [];
      });
      setActive(passed.length ? passed[passed.length - 1]! : 0);
    };
    read();
    window.addEventListener('scroll', read, { passive: true });
    return () => window.removeEventListener('scroll', read);
  }, [items, offset]);
  return active;
};
