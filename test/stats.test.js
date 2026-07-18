import { describe, it, expect } from 'vitest';
import { computeFunStats } from '../site/parser-worker.js';

function userMsg(text, ts) {
  return { role: 'user', text, ts };
}

describe('computeFunStats', () => {
  it('computes politeness score as ratio of polite conversations', () => {
    const conversations = [
      { id: '1', title: 'a', createdAt: 0, updatedAt: 0, messages: [userMsg('please help me, thank you', 0)] },
      { id: '2', title: 'b', createdAt: 0, updatedAt: 0, messages: [userMsg('fix this now', 1)] }
    ];
    const stats = computeFunStats(conversations);
    expect(stats.politenessScore).toBeCloseTo(0.5, 5);
  });

  it('computes question-vs-command ratio', () => {
    const conversations = [
      { id: '1', title: 'a', createdAt: 0, updatedAt: 0, messages: [userMsg('why does this fail?', 0)] },
      { id: '2', title: 'b', createdAt: 0, updatedAt: 0, messages: [userMsg('fix this now', 1)] }
    ];
    const stats = computeFunStats(conversations);
    expect(stats.questionRatio).toBeCloseTo(0.5, 5);
  });

  it('computes average prompt length per month for prompt inflation', () => {
    const jan = Date.parse('2024-01-15T00:00:00Z');
    const feb = Date.parse('2024-02-15T00:00:00Z');
    const conversations = [
      { id: '1', title: 'a', createdAt: jan, updatedAt: jan, messages: [userMsg('short', jan)] },
      { id: '2', title: 'b', createdAt: feb, updatedAt: feb, messages: [userMsg('a much longer prompt than before', feb)] }
    ];
    const stats = computeFunStats(conversations);
    expect(stats.promptInflation).toEqual([
      { month: '2024-01', avgLength: 'short'.length },
      { month: '2024-02', avgLength: 'a much longer prompt than before'.length }
    ]);
  });

  it('returns zeroed stats for empty input', () => {
    const stats = computeFunStats([]);
    expect(stats.politenessScore).toBe(0);
    expect(stats.questionRatio).toBe(0);
    expect(stats.promptInflation).toEqual([]);
  });
});
