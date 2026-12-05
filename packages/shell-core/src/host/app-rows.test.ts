import { describe, expect, it } from 'vitest';
import { appRows } from './app-rows.js';
import type { Discovery } from './host.types.js';

const row = (id: string, title: string, order?: number) => ({
  id,
  version: '1.0.0',
  app: { title, order, entry: `/app/${id}.js`, css: `/app/${id}.css` },
});

describe('appRows', () => {
  it('keeps only rows with an app, by order, then title', () => {
    const doc: Discovery = {
      host: 'local',
      extensions: [
        row('b', 'Beta', 5),
        row('a', 'Alpha', 5),
        row('c', 'Gamma'),
        { id: 'p', version: '1' },
      ],
    };
    expect(appRows(doc).map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(appRows(null)).toEqual([]);
  });
});
