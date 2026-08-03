import { describe, it, expect } from 'vitest';
import { DeepMerger } from '../../../src/utils/DeepMerger.js';

describe('DeepMerger', () => {
  describe('merge', () => {
    it('returns empty object when no args', () => {
      const result = DeepMerger.merge();
      expect(result).toEqual({});
    });

    it('returns single object as-is', () => {
      const obj = { a: 1, b: 2 };
      const result = DeepMerger.merge(obj);
      expect(result).toEqual(obj);
    });

    it('merges flat objects', () => {
      const a = { x: 1, y: 2 };
      const b = { y: 3, z: 4 };
      const result = DeepMerger.merge(a, b as any);
      expect(result).toEqual({ x: 1, y: 2, z: 4 });
    });

    it('merges nested objects recursively', () => {
      const a = { config: { host: 'localhost', port: 3000 } };
      const b = { config: { port: 8080, ssl: true } };
      const result = DeepMerger.merge(a, b as any);
      expect(result).toEqual({
        config: { host: 'localhost', port: 3000, ssl: true },
      });
    });

    it('concatenates arrays', () => {
      const a = { tags: ['a', 'b'] };
      const b = { tags: ['c', 'd'] };
      const result = DeepMerger.merge(a, b as any);
      expect(result).toEqual({ tags: ['a', 'b', 'c', 'd'] });
    });

    it('skips null/undefined objects', () => {
      const a = { x: 1 };
      const result = DeepMerger.merge(a, null as any, undefined as any, { y: 2 } as any);
      expect(result).toEqual({ x: 1, y: 2 });
    });

    it('keeps existing value when new is nullish', () => {
      const a = { x: 'value' };
      const b = { x: null };
      const result = DeepMerger.merge(a, b as any);
      expect(result).toEqual({ x: 'value' });
    });

    it('overrides nullish existing with valid new value', () => {
      const a = { x: null as any, y: undefined as any };
      const b = { x: 'new', y: 'also' };
      const result = DeepMerger.merge(a as any, b as any);
      expect(result).toEqual({ x: 'new', y: 'also' });
    });

    it('merges 3+ objects', () => {
      const a = { x: 1 };
      const b = { y: 2 };
      const c = { z: 3 };
      const result = DeepMerger.merge(a, b as any, c as any);
      expect(result).toEqual({ x: 1, y: 2, z: 3 });
    });

    it('handles deeply nested merge', () => {
      const a = { a: { b: { c: 1, d: 2 } } };
      const b = { a: { b: { d: 3, e: 4 } } };
      const result = DeepMerger.merge(a, b as any);
      expect(result).toEqual({ a: { b: { c: 1, d: 2, e: 4 } } });
    });
  });

  describe('mergeByConfidence', () => {
    it('returns null for empty array', () => {
      const result = DeepMerger.mergeByConfidence([]);
      expect(result).toBeNull();
    });

    it('returns single candidate value', () => {
      const result = DeepMerger.mergeByConfidence([{ value: 'test', confidence: 0.5 }]);
      expect(result).toBe('test');
    });

    it('picks highest confidence', () => {
      const candidates = [
        { value: 'low', confidence: 0.3 },
        { value: 'high', confidence: 0.9 },
        { value: 'mid', confidence: 0.5 },
      ];
      const result = DeepMerger.mergeByConfidence(candidates);
      expect(result).toBe('high');
    });

    it('does not mutate original array', () => {
      const candidates = [
        { value: 'a', confidence: 0.1 },
        { value: 'b', confidence: 0.2 },
      ];
      DeepMerger.mergeByConfidence(candidates);
      expect(candidates[0].confidence).toBe(0.1);
      expect(candidates[1].confidence).toBe(0.2);
    });

    it('handles objects as values', () => {
      const candidates = [
        { value: { x: 1 }, confidence: 0.5 },
        { value: { x: 2 }, confidence: 0.8 },
      ];
      const result = DeepMerger.mergeByConfidence(candidates);
      expect(result).toEqual({ x: 2 });
    });
  });
});