import { HostTitle, type HostName } from './host-title.js';

const SHAPE =
  'M143.8 33.7a13.2 13.2 0 00-23.6 0l-92.4 184.8a13.2 13.2 0 0015.4 18.6l66-18.9a13.2 13.2 0 009.5-12.7v-60.3a13.2 13.2 0 1126.4 0v60.3a13.2 13.2 0 009.6 12.7l66 18.9a13.2 13.2 0 0015.4-18.6l-92.3-184.8z';

// The shape of the mark alone; its colour is the CSS `fill`.
export const LogoShape = () => (
  <svg viewBox="26 26 212 214">
    <path d={SHAPE} />
  </svg>
);

// The amber A-arrow brand mark of shell-samples/index.html.
export const Logo = () => (
  <svg className="logo" viewBox="48 48 416 416" aria-hidden="true">
    <rect x="48" y="48" width="416" height="416" rx="83" fill="#f3a52b" />
    <g transform="translate(73.7,73.7) scale(1.3812)">
      <path d={SHAPE} fill="#000000" />
    </g>
  </svg>
);

export const Brand = ({ host }: { host?: HostName | null }) => (
  <span className="brand">
    <Logo />
    agentage
    <HostTitle name={host} />
  </span>
);
