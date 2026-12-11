import type { PopupSpec } from '@agentage/app';

// The shell's own popups (settings, the command list) use keys with this prefix.
export const SHELL_POPUP = 'shell:';

// One popup at a time, shell-wide: the apps' `<Popup>`s and the shell's own dialogs.
export const createPopups = () => {
  const specs = new Map<string, PopupSpec>();
  const listeners = new Set<() => void>();
  let open: string | null = null;
  let node: HTMLElement | null = null;
  const emit = () => listeners.forEach((fn) => fn());
  const set = (key: string | null) => {
    if (key === open) return;
    const before = open ? specs.get(open) : undefined;
    open = key;
    emit();
    before?.onClose();
  };
  // A remount registers again in the same task; only a popup that stays gone closes.
  const gone = (key: string) => {
    if (specs.has(key)) return;
    if (open === key) open = null;
    emit();
  };
  return {
    register: (key: string, spec: PopupSpec) => {
      specs.set(key, spec);
      emit();
      return () => {
        if (specs.get(key) === spec) specs.delete(key);
        queueMicrotask(() => gone(key));
      };
    },
    node: (key: string) => (open === key ? node : null),
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
    open: (key: string) => {
      if (key.startsWith(SHELL_POPUP) || specs.has(key)) return set(key);
      console.warn(`agentage shell: no popup ${key} is mounted`);
    },
    // With a key: closes only that popup, so a late close of a replaced dialog does nothing.
    close: (key?: string) => {
      if (key === undefined || key === open) set(null);
    },
    toggle: (key: string) => set(open === key ? null : key),
    current: () => open,
    spec: (key: string) => specs.get(key),
    count: () => specs.size,
    setNode: (el: HTMLElement | null) => {
      node = el;
      emit();
    },
  };
};

export type Popups = ReturnType<typeof createPopups>;
