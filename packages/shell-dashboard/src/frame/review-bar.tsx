import type { ShellPort } from '@agentage/app';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
} from '@agentage/components/dropdown-menu';
import { ChevronUp } from 'lucide-react';
import { createPortal } from 'react-dom';
import { SCENARIOS, currentScenario, setScenario, type Scenario } from '../demo/demo-scenario.js';

// Temporary review control: reloads the page with the regions outlines on or off.
const toggle = (on: boolean) => {
  const url = new URL(location.href);
  url.searchParams.set('regions', on ? '0' : '1');
  location.assign(url.href);
};

// A scenario starts from the home page: the open page may not exist in it.
const pick = (id: Scenario) => {
  setScenario(id);
  const url = new URL(location.href);
  url.pathname = '/';
  location.assign(url.href);
};

type Try = [string, (port: ShellPort) => void];
const TRIES: Try[] = [
  ['Open popup "Rename note"', (s) => s.openPopup('rename')],
  ['Open popup "Note info"', (s) => s.openPopup('info')],
  ['Open tab "Details"', (s) => s.openTab('details')],
  ['Open tab "History"', (s) => s.openTab('history')],
  ['Open tab "Backlinks"', (s) => s.openTab('backlinks')],
  ['Close popup', (s) => s.closePopup()],
];

// The demo Memory listens: it hides its `nav` region, so the box shows empty.
export const NAV_OVERRIDE_EVENT = 'agentage-demo-nav';

// Demo only: the borders switch and the public port calls of the open app, above every popup.
export const ReviewBar = ({ port, onSide }: { port: ShellPort | null; onSide: () => void }) => {
  const on = document.documentElement.classList.contains('regions');
  return createPortal(
    <div className="review-bar" data-review="">
      <button type="button" role="switch" aria-checked={on} onClick={() => toggle(on)}>
        Borders: {on ? 'on' : 'off'}
      </button>
      <DropdownMenu
        side="top"
        align="start"
        trigger={
          <button type="button">
            Scenario <ChevronUp className="i sm" aria-hidden="true" />
          </button>
        }
      >
        {SCENARIOS.map((s) => (
          <DropdownMenuCheckboxItem
            key={s.id}
            checked={s.id === currentScenario()}
            onCheckedChange={() => pick(s.id)}
          >
            {s.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenu>
      <DropdownMenu
        side="top"
        align="start"
        trigger={
          <button type="button">
            Try API <ChevronUp className="i sm" aria-hidden="true" />
          </button>
        }
      >
        {TRIES.map(([label, run]) => (
          <DropdownMenuItem key={label} disabled={!port} onClick={() => port && run(port)}>
            {label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onClick={onSide}>Toggle side pane</DropdownMenuItem>
        <DropdownMenuItem
          disabled={!port}
          onClick={() => window.dispatchEvent(new Event(NAV_OVERRIDE_EVENT))}
        >
          Toggle nav region
        </DropdownMenuItem>
      </DropdownMenu>
    </div>,
    document.body
  );
};
