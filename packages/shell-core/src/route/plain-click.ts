type Click = Pick<
  MouseEvent,
  'defaultPrevented' | 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'
>;

// A plain left click: a modified one keeps the browser's own link handling (new tab, window).
export const plainClick = (e: Click) =>
  !e.defaultPrevented && e.button === 0 && !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey);
