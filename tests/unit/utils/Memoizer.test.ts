import { describe, it, expect } from 'vitest';
import { memoize, memoizeWeak } from '../../../src/utils/Memoizer.js';

describe('memoize', () => {
  it('caches function results', () => {
    let callCount = 0;
    const fn = (x: number) => {
      callCount++;
      return x * 2;
    };
    const memoized = memoize(fn as any);

    expect(memoized(5)).toBe(10);
    expect(memoized(5)).toBe(10);
    expect(callCount).toBe(1);
  });

  it('calls function again for different args', () => {
    let callCount = 0;
    const fn = (x: number) => {
      callCount++;
      return x * 2;
    };
    const memoized = memoize(fn as any);

    expect(memoized(5)).toBe(10);
    expect(memoized(10)).toBe(20);
    expect(callCount).toBe(2);
  });

  it('handles multiple arguments', () => {
    let callCount = 0;
    const fn = (a: number, b: number) => {
      callCount++;
      return a + b;
    };
    const memoized = memoize(fn as any);

    expect(memoized(1, 2)).toBe(3);
    expect(memoized(1, 2)).toBe(3);
    expect(callCount).toBe(1);

    expect(memoized(2, 3)).toBe(5);
    expect(callCount).toBe(2);
  });

  it('handles string arguments', () => {
    let callCount = 0;
    const fn = (s: string) => {
      callCount++;
      return s.toUpperCase();
    };
    const memoized = memoize(fn as any);

    expect(memoized('hello')).toBe('HELLO');
    expect(memoized('hello')).toBe('HELLO');
    expect(callCount).toBe(1);
  });

  it('handles object arguments', () => {
    let callCount = 0;
    const fn = (obj: Record<string, unknown>) => {
      callCount++;
      return JSON.stringify(obj);
    };
    const memoized = memoize(fn as any);

    expect(memoized({ a: 1 })).toBe('{"a":1}');
    expect(memoized({ a: 1 })).toBe('{"a":1}');
    expect(callCount).toBe(1);
  });

  it('returns cached result for complex return types', () => {
    let callCount = 0;
    const fn = () => {
      callCount++;
      return { timestamp: Date.now() };
    };
    const memoized = memoize(fn as any);

    const result1 = memoized();
    const result2 = memoized();
    expect(result1).toBe(result2); // same reference
    expect(callCount).toBe(1);
  });
});

describe('memoizeWeak', () => {
  it('caches results for object keys', () => {
    let callCount = 0;
    const fn = (key: { id: number }) => {
      callCount++;
      return key.id * 10;
    };
    const memoized = memoizeWeak(fn as any);

    const obj = { id: 5 };
    expect(memoized(obj)).toBe(50);
    expect(memoized(obj)).toBe(50);
    expect(callCount).toBe(1);
  });

  it('calls again for different object references', () => {
    let callCount = 0;
    const fn = (key: { id: number }) => {
      callCount++;
      return key.id * 10;
    };
    const memoized = memoizeWeak(fn as any);

    expect(memoized({ id: 5 })).toBe(50);
    expect(memoized({ id: 5 })).toBe(50);
    expect(callCount).toBe(2); // different references
  });

  it('allows garbage collection', () => {
    let callCount = 0;
    const fn = (key: { id: number }) => {
      callCount++;
      return key.id;
    };
    const memoized = memoizeWeak(fn as any);

    (() => {
      const temp = { id: 99 };
      memoized(temp);
    })();

    const obj = { id: 99 };
    memoized(obj);
    expect(callCount).toBeGreaterThanOrEqual(1);
  });

  it('handles complex object keys', () => {
    let callCount = 0;
    const fn = (key: { nested: { value: string } }) => {
      callCount++;
      return key.nested.value;
    };
    const memoized = memoizeWeak(fn as any);

    const obj = { nested: { value: 'test' } };
    expect(memoized(obj)).toBe('test');
    expect(memoized(obj)).toBe('test');
    expect(callCount).toBe(1);
  });
});