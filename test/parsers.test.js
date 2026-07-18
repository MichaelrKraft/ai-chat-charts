import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { parseChatGPTExport, parseClaudeExport } from '../site/parser-worker.js';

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

describe('parseClaudeExport', () => {
  it('normalizes a two-conversation export into the shared schema', () => {
    const raw = loadFixture('claude-sample.json');
    const { conversations, skipped } = parseClaudeExport(raw);

    expect(skipped).toBe(0);
    expect(conversations).toHaveLength(2);

    const first = conversations[0];
    expect(first.title).toBe('Refactoring a React hook');
    expect(first.createdAt).toBe(Date.parse('2024-02-01T10:00:00Z'));
    expect(first.messages).toHaveLength(2);
    expect(first.messages[0]).toEqual({
      role: 'user',
      text: 'Can you help me refactor this useEffect?',
      ts: Date.parse('2024-02-01T10:00:00Z')
    });
    expect(first.messages[1].role).toBe('assistant');
  });

  it('skips conversations with no chat_messages', () => {
    const raw = [
      { uuid: 'bad', name: 'broken', created_at: '2024-01-01T00:00:00Z', updated_at: '2024-01-01T00:00:00Z' },
      ...loadFixture('claude-sample.json')
    ];
    const { conversations, skipped } = parseClaudeExport(raw);
    expect(skipped).toBe(1);
    expect(conversations).toHaveLength(2);
  });

  it('handles unparseable dates and skips unrecognized senders', () => {
    const raw = [
      {
        uuid: 'test-edge-case',
        name: 'Edge Case Conversation',
        created_at: 'not-a-date',
        updated_at: '2024-02-01T11:00:00Z',
        chat_messages: [
          {
            sender: 'human',
            text: 'Hello with bad date',
            created_at: 'not-a-date'
          },
          {
            sender: 'system',
            text: 'This should be skipped',
            created_at: '2024-02-01T10:30:00Z'
          },
          {
            sender: 'assistant',
            text: 'Response after system message',
            created_at: '2024-02-01T10:45:00Z'
          }
        ]
      }
    ];

    const { conversations, skipped } = parseClaudeExport(raw);

    expect(skipped).toBe(0);
    expect(conversations).toHaveLength(1);

    const conv = conversations[0];
    expect(conv.messages).toHaveLength(2);
    expect(conv.messages[0]).toEqual({
      role: 'user',
      text: 'Hello with bad date',
      ts: 0
    });
    expect(conv.messages[1]).toEqual({
      role: 'assistant',
      text: 'Response after system message',
      ts: Date.parse('2024-02-01T10:45:00Z')
    });
    expect(conv.createdAt).toBe(0);
    expect(conv.updatedAt).toBe(Date.parse('2024-02-01T11:00:00Z'));
  });
});

describe('parseChatGPTExport (stress)', () => {
  it('parses a 10,000-conversation export without throwing', () => {
    const raw = loadFixture('chatgpt-large.json');
    const { conversations, skipped } = parseChatGPTExport(raw);
    expect(skipped).toBe(0);
    expect(conversations).toHaveLength(10000);
  });
});
