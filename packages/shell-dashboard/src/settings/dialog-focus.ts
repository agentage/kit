// A menu item that opened the dialog is gone on close: focus goes back to its menu button.
export const backOf = (el: Element | null): HTMLElement | null => {
  const menu = el?.closest('[role="menu"]');
  const button = menu?.id && document.querySelector(`[aria-controls="${CSS.escape(menu.id)}"]`);
  return (button || el) as HTMLElement | null;
};

const FIELD = 'input:not(:disabled), textarea:not(:disabled), select:not(:disabled)';

// The app's body comes in a later render: its first field takes the focus once it is there.
export const fieldWhenShown = (box: HTMLElement) => {
  const take = () => {
    const field = box.querySelector<HTMLElement>(FIELD);
    if (field && box.ownerDocument.activeElement === box) field.focus();
    return !!field;
  };
  const watch = new MutationObserver(() => take() && watch.disconnect());
  if (!take()) watch.observe(box, { childList: true, subtree: true });
  return () => watch.disconnect();
};
