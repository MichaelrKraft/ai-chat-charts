import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { parseChatGPTExport } from '../site/parser-worker.js';

function loadFixture(name) {
  return JSON.parse(readFileSync(new URL(`../site/fixtures/${name}`, import.meta.url), 'utf-8'));
}

describe('parseChatGPTExport', () => {
  it('normalizes a two-conversation export into the shared schema', () => {
    const raw = loadFixture('chatgpt-sample.json');
    const { conversations, skipped } = parseChatGPTExport(raw);

    expect(skipped).toBe(0);
    expect(conversations).toHaveLength(2);

    const first = conversations[0];
    expect(first.title).toBe('Debugging a race condition');
    expect(first.createdAt).toBe(1706000000 * 1000);
    expect(first.updatedAt).toBe(1706003600 * 1000);
    expect(first.messages).toHaveLength(2);
    expect(first.messages[0]).toEqual({
      role: 'user',
      text: 'Why is my async function racing?',
      ts: 1706000000 * 1000
    });
    expect(first.messages[1].role).toBe('assistant');
  });

  it('returns an empty conversations array for an empty export', () => {
    const raw = loadFixture('chatgpt-empty.json');
    const { conversations, skipped } = parseChatGPTExport(raw);
    expect(conversations).toEqual([]);
    expect(skipped).toBe(0);
  });

  it('handles a single-conversation export', () => {
    const raw = loadFixture('chatgpt-single.json');
    const { conversations } = parseChatGPTExport(raw);
    expect(conversations).toHaveLength(1);
  });

  it('skips malformed threads without throwing', () => {
    const raw = [
      { title: 'broken', create_time: 1706000000, update_time: 1706000000, mapping: null },
      ...loadFixture('chatgpt-single.json')
    ];
    const { conversations, skipped } = parseChatGPTExport(raw);
    expect(skipped).toBe(1);
    expect(conversations).toHaveLength(1);
  });
});
