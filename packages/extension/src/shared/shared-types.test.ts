import { describe, expectTypeOf, it } from 'vitest';
import { type SettingValue } from '../context/context.js';
import { type Database, type DatabaseMode, type Shared, type SharedOf } from './shared.types.js';

type Empty = SharedOf<object, object, object, object>;

type Typed = SharedOf<
  { level: number },
  { 'tasks.level': number; 'shared.nick': 'a' | 'b' },
  { 'memory.token': string },
  { state: 'own'; 'memory.notes': 'write' }
>;

// The kit's own program has no generated d.ts: Shared is the empty case.
describe('the accessor types', () => {
  it('without a generated d.ts take any key and give the wide type', () => {
    expectTypeOf<Shared>().toEqualTypeOf<Empty>();
    expectTypeOf<Empty['settings']>().toEqualTypeOf<Readonly<Record<string, SettingValue>>>();
    expectTypeOf<Empty['setting']>().parameter(0).toEqualTypeOf<string>();
    expectTypeOf<ReturnType<Empty['setting']>>().toEqualTypeOf<SettingValue>();
    expectTypeOf<ReturnType<Empty['secret']>>().toEqualTypeOf<string>();
    expectTypeOf<ReturnType<Empty['db']>>().toEqualTypeOf<
      Database & { readonly mode: DatabaseMode }
    >();
  });

  it('with one take only the declared keys and give their types', () => {
    const ctx = { settings: {}, setting: () => 'a' } as unknown as Typed;
    expectTypeOf<Typed['settings']['level']>().toEqualTypeOf<number>();
    expectTypeOf(ctx.setting('shared.nick')).toEqualTypeOf<'a' | 'b'>();
    expectTypeOf(ctx.setting<'tasks.level'>).returns.toEqualTypeOf<number>();
    expectTypeOf(ctx.db<'memory.notes'>)
      .returns.toHaveProperty('mode')
      .toEqualTypeOf<'write'>();
    expectTypeOf(ctx.secret).parameter(0).toEqualTypeOf<'memory.token'>();
    // @ts-expect-error a key no manifest declares
    expectTypeOf(ctx.setting).toBeCallableWith('memory.depth');
  });
});
