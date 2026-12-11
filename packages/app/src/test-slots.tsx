import { useSyncExternalStore } from 'react';
import type {
  PanelTabHost,
  PanelTabNode,
  PanelTabSpec,
  PopupHost,
  PopupSpec,
  ShellPort,
} from './app.types.js';

export interface TestTab {
  type: string;
  key: string;
  title: string;
}

// The part of the test record the popups and tabs write.
export interface SlotRecord {
  popup: string | null;
  tabs: TestTab[];
}

type SlotPort = Pick<ShellPort, 'openPopup' | 'closePopup' | 'openTab' | 'closeTab'>;

const tabNode = (t: { type: string; key: string }) => `tab:${t.type}:${t.key}`;

const nodeRefs = (nodes: Map<string, HTMLElement>, emit: () => void) => {
  const refs = new Map<string, (el: HTMLElement | null) => void>();
  return (name: string) => {
    const set =
      refs.get(name) ??
      ((el: HTMLElement | null) => (el ? nodes.set(name, el) : nodes.delete(name), emit()));
    refs.set(name, set);
    return set;
  };
};

// Popups and typed tabs for TestHost: plain nodes, one open popup, tabs in the record.
export const createTestSlots = (id: string, record: SlotRecord) => {
  const popupSpecs = new Map<string, PopupSpec>();
  const tabSpecs = new Map<string, PanelTabSpec>();
  const nodes = new Map<string, HTMLElement>();
  const listeners = new Set<() => void>();
  let cache = new Map<string, readonly PanelTabNode[]>();
  let version = 0;
  const emit = () => ((cache = new Map()), (version += 1), listeners.forEach((fn) => fn()));
  const closeGone = (key: string) => {
    if (key === `${id}:${record.popup}`) record.popup = null;
    emit();
  };
  const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
  const popups: PopupHost = {
    register: (key, spec) => (
      popupSpecs.set(key, spec),
      emit(),
      () => {
        popupSpecs.delete(key);
        queueMicrotask(() => !popupSpecs.has(key) && closeGone(key));
      }
    ),
    node: (key) => (key === `${id}:${record.popup}` ? (nodes.get('popup') ?? null) : null),
    subscribe,
  };
  const tabNodes = (key: string): readonly PanelTabNode[] =>
    record.tabs
      .filter((t) => `${id}:${t.type}` === key)
      .flatMap((t) => {
        const node = nodes.get(tabNode(t));
        return node ? [{ key: t.key, title: t.title, node }] : [];
      });
  const tabs: PanelTabHost = {
    register: (key, spec) => (
      tabSpecs.set(key, spec),
      emit(),
      () => (tabSpecs.delete(key), emit())
    ),
    nodes: (key) => cache.get(key) ?? (cache.set(key, tabNodes(key)), cache.get(key)!),
    subscribe,
  };
  const port: SlotPort = {
    openPopup: (p) => ((record.popup = p), emit()),
    closePopup: () => ((record.popup = null), emit()),
    openTab: (type, o = {}) => {
      const key = o.key ?? '';
      const title = o.title ?? tabSpecs.get(`${id}:${type}`)?.title ?? type;
      if (!record.tabs.some((t) => t.type === type && t.key === key))
        record.tabs.push({ type, key, title });
      emit();
    },
    closeTab: (type, key) => {
      record.tabs = record.tabs.filter(
        (t) => t.type !== type || (key !== undefined && t.key !== key)
      );
      emit();
    },
  };
  const view = {
    popupSpecs,
    tabSpecs,
    ref: nodeRefs(nodes, emit),
    subscribe,
    version: () => version,
  };
  return { popups, tabs, port, view };
};

export type TestSlots = ReturnType<typeof createTestSlots>;

// The open popup as a labelled dialog node and one node per open typed tab.
export const TestSlotNodes = ({
  id,
  slots,
  record,
}: {
  id: string;
  slots: TestSlots;
  record: SlotRecord;
}) => {
  const { view } = slots;
  useSyncExternalStore(view.subscribe, view.version, view.version);
  const spec = record.popup ? view.popupSpecs.get(`${id}:${record.popup}`) : undefined;
  return (
    <>
      {spec && (
        <div
          role="dialog"
          aria-label={spec.title}
          data-popup={record.popup}
          ref={view.ref('popup')}
        />
      )}
      {record.tabs
        .filter((t) => view.tabSpecs.has(`${id}:${t.type}`))
        .map((t) => (
          <div
            key={tabNode(t)}
            data-panel-tab={t.type}
            data-key={t.key}
            ref={view.ref(tabNode(t))}
          />
        ))}
    </>
  );
};
