// Temporary review control: reloads the page with the regions outlines on or off.
const toggle = (on: boolean) => {
  const url = new URL(location.href);
  url.searchParams.set('regions', on ? '0' : '1');
  location.assign(url.href);
};

export const RegionsSwitch = ({ on }: { on: boolean }) => (
  <button
    type="button"
    className="regions-switch"
    role="switch"
    aria-checked={on}
    onClick={() => toggle(on)}
  >
    Borders: {on ? 'on' : 'off'}
  </button>
);
