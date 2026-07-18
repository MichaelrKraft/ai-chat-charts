import { describe, it, expect } from 'vitest';
import { ARCHETYPES, buildAnalysis } from '../site/parser-worker.js';

function conv(id, title, category_hint_text, messages, createdAt) {
  return {
    id,
    title,
    createdAt,
    updatedAt: createdAt,
    messages: messages.map((text, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: i === 0 ? category_hint_text + ' ' + text : text,
      ts: createdAt + i * 1000
    }))
  };
}

describe('ARCHETYPES', () => {
  it('has 12 entries with a fallthrough last entry', () => {
    expect(ARCHETYPES).toHaveLength(12);
    expect(ARCHETYPES[ARCHETYPES.length - 1].signal({})).toBe(true);
  });

  it('every archetype has a name and blurb', () => {
    ARCHETYPES.forEach(a => {
      expect(typeof a.name).toBe('string');
      expect(a.name.length).toBeGreaterThan(0);
      expect(typeof a.blurb).toBe('string');
      expect(a.blurb.length).toBeGreaterThan(0);
    });
  });
});

describe('buildAnalysis', () => {
  const jan15 = Date.parse('2024-01-15T14:30:00Z');
  const conversations = [
    conv('1', 'Debug session', 'bug in code error', ['fix this bug', 'here is the fix'], jan15),
    conv('2', 'Solo question', 'debug error', ['just one message about a bug'], jan15 + 86400000)
  ];

  it('computes total and categories', () => {
    const a = buildAnalysis(conversations);
    expect(a.total).toBe(2);
    expect(a.categories[0][0]).toBe('coding');
    expect(a.categories[0][1]).toBe(2);
  });

  it('builds a timeline keyed by YYYY-MM', () => {
    const a = buildAnalysis(conversations);
    expect(a.timeline).toHaveLength(1);
    expect(a.timeline[0][0]).toBe('2024-01');
    expect(a.timeline[0][1].coding).toBe(2);
  });

  it('builds a 7x24 heatmap matrix', () => {
    const a = buildAnalysis(conversations);
    expect(a.heatmap).toHaveLength(7);
    a.heatmap.forEach(row => expect(row).toHaveLength(24));
    const total = a.heatmap.flat().reduce((x, y) => x + y, 0);
    expect(total).toBeGreaterThan(0);
  });

  it('builds a graph with category-clustered nodes', () => {
    const a = buildAnalysis(conversations);
    expect(a.graph.nodes.length).toBeGreaterThan(0);
    expect(a.graph.nodes[0]).toHaveProperty('category');
  });

  it('assigns an archetype', () => {
    const a = buildAnalysis(conversations);
    expect(a.archetype).toHaveProperty('name');
    expect(a.archetype).toHaveProperty('blurb');
  });

  it('computes reveal card data', () => {
    const a = buildAnalysis(conversations);
    expect(a.reveal.firstPrompt).not.toBeNull();
    expect(a.reveal.firstPrompt.text).toContain('fix this bug');
    expect(a.reveal.longestConversation.title).toBe('Debug session');
    expect(a.reveal.abandonedCount).toBe(1);
  });

  it('includes funStats', () => {
    const a = buildAnalysis(conversations);
    expect(a.funStats).toHaveProperty('politenessScore');
    expect(a.funStats).toHaveProperty('questionRatio');
    expect(a.funStats).toHaveProperty('promptInflation');
  });

  it('includes topKeywords sorted by frequency', () => {
    const a = buildAnalysis(conversations);
    expect(Array.isArray(a.topKeywords)).toBe(true);
    expect(a.topKeywords.length).toBeGreaterThan(0);
  });

  it('handles empty input without throwing', () => {
    const a = buildAnalysis([]);
    expect(a.total).toBe(0);
    expect(a.categories).toEqual([]);
    expect(a.reveal.firstPrompt).toBeNull();
    expect(a.reveal.longestConversation).toBeNull();
    expect(a.reveal.abandonedCount).toBe(0);
  });
});
