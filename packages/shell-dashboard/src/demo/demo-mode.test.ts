// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { isDemo } from './demo-mode.js';

const page = (meta = false) => {
  const doc = document.implementation.createHTMLDocument('shell');
  if (meta) doc.head.innerHTML = '<meta name="agentage-demo" content="1">';
  return doc;
};

afterEach(() => sessionStorage.clear());

describe('demo mode', () => {
  it.each(['http://localhost:4243/', 'http://127.0.0.1:9/x', 'http://[::1]:8080/'])(
    'the URL switch works on the loopback origin %s',
    (origin) => {
      expect(isDemo(`${origin}?demo=1`, page())).toBe(true);
      expect(isDemo(origin, page())).toBe(true);
      expect(isDemo(`${origin}?demo=0`, page())).toBe(false);
    }
  );

  it('the URL switch does nothing on any other origin', () => {
    expect(isDemo('https://agentage.io/?demo=1', page())).toBe(false);
    expect(sessionStorage.getItem('ag.demo')).toBeNull();
    expect(isDemo('http://localhost.example.com/?demo=1', page())).toBe(false);
  });

  it('a kept tab flag is ignored on any other origin', () => {
    sessionStorage.setItem('ag.demo', '1');
    expect(isDemo('https://agentage.io/', page())).toBe(false);
    expect(isDemo('http://localhost/', page())).toBe(true);
  });

  it('the meta tag turns it on on any origin', () => {
    expect(isDemo('https://agentage.io/', page(true))).toBe(true);
    expect(isDemo('https://agentage.io/?demo=0', page(true))).toBe(true);
  });
});
