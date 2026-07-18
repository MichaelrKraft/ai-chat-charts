import { describe, it, expect } from 'vitest';
import { classifyConversation, CATEGORY_RULES } from '../site/parser-worker.js';

function conv(title, userTexts) {
  return {
    id: 'x',
    title,
    createdAt: 0,
    updatedAt: 0,
    messages: userTexts.map(t => ({ role: 'user', text: t, ts: 0 }))
  };
}

describe('classifyConversation', () => {
  it('classifies a debugging conversation as coding', () => {
    const c = conv('Debugging a race condition', ['Why is my async function racing? Fix this bug in my code.']);
    expect(classifyConversation(c)).toBe('coding');
  });

  it('classifies a recipe conversation as life', () => {
    const c = conv('Sourdough recipe', ['Please give me a recipe for sourdough bread, thank you!']);
    expect(classifyConversation(c)).toBe('life');
  });

  it('classifies an essay-editing conversation as writing', () => {
    const c = conv('Essay feedback', ['Can you edit this essay and improve my writing style?']);
    expect(classifyConversation(c)).toBe('writing');
  });

  it('falls back to other when nothing matches', () => {
    const c = conv('xyzzy', ['plugh']);
    expect(classifyConversation(c)).toBe('other');
  });

  it('exposes CATEGORY_RULES with 8 categories including other', () => {
    const names = CATEGORY_RULES.map(([name]) => name);
    expect(names).toContain('coding');
    expect(names).toContain('writing');
    expect(names).toContain('learning');
    expect(names).toContain('life');
    expect(names).toContain('business');
    expect(names).toContain('creative');
    expect(names).toContain('research');
    expect(names).toContain('other');
  });
});
