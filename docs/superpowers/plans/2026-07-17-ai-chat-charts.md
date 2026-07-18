# AI Chat Charts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build AI Chat Charts — a single-file, client-side web app that turns a ChatGPT or Claude export into a private "data selfie" (archetype, heatmap, timeline, force graph, reveal cards, share card), plus a tiny opt-in API for an AI-written archetype blurb.

**Architecture:** A single static `site/app.html` (vanilla JS + D3 v7, no build step, ported structurally from `/Users/michaelkraft/bookmark-explorer/site/app.html`) does all parsing, analysis, and rendering in the browser. A minimal Express API (`api/server.js`) exposes one endpoint, `POST /api/archetype-blurb`, which forwards only aggregate stats to Claude Haiku via the Anthropic SDK and returns a short blurb. Both deploy to Render as a static site + a free-tier web service, mirroring `bookmark-explorer/render.yaml`.

**Tech Stack:** Vanilla JS, D3 v7 (CDN), HTML5 Canvas (share card), Express 4, `@anthropic-ai/sdk`, Node >=20, Render (static + web service), Vitest for unit tests.

## Global Constraints

- 100% client-side for all parsing/analysis/rendering — no user chat data ever leaves the browser except the opt-in aggregate stats sent to `/api/archetype-blurb`.
- The AI endpoint receives ONLY: top ~20 keywords, category percentages, hourly counts, and fun stats (politeness score, question ratio, prompt inflation) — never raw message text or conversation titles.
- No accounts, no server-side storage of any user data, nothing persisted server-side across requests.
- Single HTML file for the app (`site/app.html`), no build step, no bundler.
- Marketing copy must state: "Your chats never leave your browser."
- Two parsers only for v1: ChatGPT (`conversations.json`, optionally inside the export ZIP) and Claude (export JSON) — normalized to one shared `Conversation` schema. Gemini/Copilot explicitly out of scope.
- Malformed/huge exports must degrade gracefully (skip bad conversations, never hard-fail) and parse in a Web Worker with a progress bar.
- AI endpoint failures must degrade gracefully — local archetype always renders regardless of API availability.

---

## File Structure

```
ai-chat-charts/
  site/
    app.html                 # Single-file app: markup + CSS + JS (all views, parsers, analysis)
    parser-worker.js         # Web Worker: unzips (if needed) + parses + normalizes + analyzes
    fflate.min.js             # Vendored inline unzip lib (client-side, no CDN dependency for core parsing)
    fixtures/
      chatgpt-sample.json     # Small ChatGPT conversations.json fixture
      claude-sample.json      # Small Claude export fixture
      chatgpt-empty.json
      chatgpt-single.json
      chatgpt-large.json      # ~10k conversation stress fixture (generated)
  api/
    server.js                # Express app: CORS, /health, POST /api/archetype-blurb
    package.json
  test/
    parsers.test.js           # Unit tests for ChatGPT + Claude parsers
    classifier.test.js        # Unit tests for category classifier + archetype logic
    stats.test.js              # Unit tests for fun-stat calculations (politeness, question ratio, prompt inflation)
  render.yaml                 # Render deploy config (static site + api web service)
  package.json                 # Root: test scripts (vitest), dev dependencies only
  .gitignore                   # (already created)
  docs/
    superpowers/
      specs/2026-07-17-ai-chat-charts-design.md   # (already committed)
      plans/2026-07-17-ai-chat-charts.md           # this file
```

**Rationale for splitting parsing logic into `parser-worker.js` instead of inlining in `app.html`:** the spec requires parsing to run in a Web Worker (for progress + non-blocking UI on large exports), and Workers must be loaded from a separate file (or a Blob URL). Keeping normalization + classification + stats computation inside the worker file also keeps `app.html` focused on rendering/UI, matching the "one clear responsibility per file" principle while staying within the "no build step" constraint (the worker is loaded via `new Worker('parser-worker.js')`, no bundler needed).

**Rationale for the `fixtures/` fold-in:** fixtures live under `site/` (not `test/`) so they can also be used for manual browser testing (drag-and-drop them into the running app), matching the plan's dual use (unit tests + manual visual pass per the spec's Testing section).

---

## Task 1: Project Scaffold + Normalized Schema + ChatGPT Parser

**Files:**
- Create: `package.json` (root)
- Create: `site/parser-worker.js`
- Create: `site/fixtures/chatgpt-sample.json`
- Create: `site/fixtures/chatgpt-empty.json`
- Create: `site/fixtures/chatgpt-single.json`
- Test: `test/parsers.test.js`

**Interfaces:**
- Produces: `parseChatGPTExport(rawJson: Array<ChatGPTThread>) -> { conversations: Conversation[], skipped: number }` exported from `site/parser-worker.js` (also usable via `import` in tests since the worker file is plain ES module JS with no worker-only globals at the top level of these functions).
- Produces schema: `Conversation = { id: string, title: string, createdAt: number /* unix ms */, updatedAt: number, messages: Message[] }`, `Message = { role: 'user'|'assistant', text: string, ts: number }`.

- [ ] **Step 1: Create root `package.json` with Vitest**

```json
{
  "name": "ai-chat-charts",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run"
  },
  "devDependencies": {
    "vitest": "^2.1.8"
  }
}
```

Run: `cd /Users/michaelkraft/ai-chat-charts && npm install`
Expected: `node_modules/` created, `package-lock.json` created.

- [ ] **Step 2: Create the ChatGPT fixture files**

Create `site/fixtures/chatgpt-sample.json` (ChatGPT's real export shape is an array of "mapping"-based threads; we use a simplified-but-realistic subset covering the fields our parser reads):

```json
[
  {
    "title": "Debugging a race condition",
    "create_time": 1706000000,
    "update_time": 1706003600,
    "mapping": {
      "root": { "id": "root", "message": null, "parent": null, "children": ["m1"] },
      "m1": {
        "id": "m1",
        "message": {
          "author": { "role": "user" },
          "content": { "content_type": "text", "parts": ["Why is my async function racing?"] },
          "create_time": 1706000000
        },
        "parent": "root",
        "children": ["m2"]
      },
      "m2": {
        "id": "m2",
        "message": {
          "author": { "role": "assistant" },
          "content": { "content_type": "text", "parts": ["Because two promises resolve out of order..."] },
          "create_time": 1706000050
        },
        "parent": "m1",
        "children": []
      }
    }
  },
  {
    "title": "Recipe for sourdough",
    "create_time": 1706100000,
    "update_time": 1706100900,
    "mapping": {
      "root": { "id": "root", "message": null, "parent": null, "children": ["n1"] },
      "n1": {
        "id": "n1",
        "message": {
          "author": { "role": "user" },
          "content": { "content_type": "text", "parts": ["Please give me a sourdough recipe, thank you!"] },
          "create_time": 1706100000
        },
        "parent": "root",
        "children": ["n2"]
      },
      "n2": {
        "id": "n2",
        "message": {
          "author": { "role": "assistant" },
          "content": { "content_type": "text", "parts": ["Here's a simple sourdough recipe..."] },
          "create_time": 1706100050
        },
        "parent": "n1",
        "children": []
      }
    }
  }
]
```

Create `site/fixtures/chatgpt-empty.json`:

```json
[]
```

Create `site/fixtures/chatgpt-single.json` (copy just the first object from `chatgpt-sample.json` into a one-element array):

```json
[
  {
    "title": "Debugging a race condition",
    "create_time": 1706000000,
    "update_time": 1706003600,
    "mapping": {
      "root": { "id": "root", "message": null, "parent": null, "children": ["m1"] },
      "m1": {
        "id": "m1",
        "message": {
          "author": { "role": "user" },
          "content": { "content_type": "text", "parts": ["Why is my async function racing?"] },
          "create_time": 1706000000
        },
        "parent": "root",
        "children": ["m2"]
      },
      "m2": {
        "id": "m2",
        "message": {
          "author": { "role": "assistant" },
          "content": { "content_type": "text", "parts": ["Because two promises resolve out of order..."] },
          "create_time": 1706000050
        },
        "parent": "m1",
        "children": []
      }
    }
  }
]
```

- [ ] **Step 3: Write the failing test for the ChatGPT parser**

Create `test/parsers.test.js`:

```javascript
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
```

- [ ] **Step 4: Run test to verify it fails**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/parsers.test.js`
Expected: FAIL — `parser-worker.js` does not exist / `parseChatGPTExport` is not exported.

- [ ] **Step 5: Implement `parseChatGPTExport` in `site/parser-worker.js`**

Create `site/parser-worker.js`:

```javascript
// ============================================================================
// SCHEMA
// Conversation = { id, title, createdAt, updatedAt, messages: Message[] }
// Message = { role: 'user'|'assistant', text: string, ts: number }
// ============================================================================

export function parseChatGPTExport(rawThreads) {
  const conversations = [];
  let skipped = 0;

  if (!Array.isArray(rawThreads)) {
    return { conversations, skipped: 0 };
  }

  for (let i = 0; i < rawThreads.length; i++) {
    const thread = rawThreads[i];
    try {
      const conv = parseOneChatGPTThread(thread, i);
      conversations.push(conv);
    } catch (err) {
      skipped++;
    }
  }

  return { conversations, skipped };
}

function parseOneChatGPTThread(thread, index) {
  if (!thread || typeof thread !== 'object' || !thread.mapping || typeof thread.mapping !== 'object') {
    throw new Error('Thread missing mapping');
  }

  const messages = [];
  for (const nodeId of Object.keys(thread.mapping)) {
    const node = thread.mapping[nodeId];
    const msg = node && node.message;
    if (!msg || !msg.author || !msg.content) continue;

    const role = msg.author.role;
    if (role !== 'user' && role !== 'assistant') continue;

    const parts = Array.isArray(msg.content.parts) ? msg.content.parts : [];
    const text = parts.filter(p => typeof p === 'string').join('\n').trim();
    if (!text) continue;

    const ts = typeof msg.create_time === 'number' ? msg.create_time * 1000 : 0;
    messages.push({ role, text, ts });
  }

  messages.sort((a, b) => a.ts - b.ts);

  if (messages.length === 0) {
    throw new Error('No usable messages in thread');
  }

  const createdAt = typeof thread.create_time === 'number' ? thread.create_time * 1000 : messages[0].ts;
  const updatedAt = typeof thread.update_time === 'number' ? thread.update_time * 1000 : messages[messages.length - 1].ts;

  return {
    id: 'chatgpt-' + index,
    title: (thread.title || 'Untitled').trim(),
    createdAt,
    updatedAt,
    messages
  };
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/parsers.test.js`
Expected: PASS (4 tests)

- [ ] **Step 7: Commit**

```bash
cd /Users/michaelkraft/ai-chat-charts
git add package.json package-lock.json site/parser-worker.js site/fixtures/chatgpt-sample.json site/fixtures/chatgpt-empty.json site/fixtures/chatgpt-single.json test/parsers.test.js
git commit -m "feat: add ChatGPT export parser with normalized schema"
```

---

## Task 2: Claude Export Parser + Large Fixture

**Files:**
- Create: `site/fixtures/claude-sample.json`
- Create: `site/fixtures/chatgpt-large.json` (generated by a one-off script, not committed as a script — see Step 3)
- Modify: `site/parser-worker.js`
- Modify: `test/parsers.test.js`

**Interfaces:**
- Consumes: `Conversation`/`Message` schema from Task 1.
- Produces: `parseClaudeExport(rawJson: Array<ClaudeConversation>) -> { conversations: Conversation[], skipped: number }` exported from `site/parser-worker.js`.

- [ ] **Step 1: Create the Claude fixture**

Create `site/fixtures/claude-sample.json` (Claude's export is an array of conversations with a flat `chat_messages` array — simplified-but-realistic subset):

```json
[
  {
    "uuid": "c1",
    "name": "Refactoring a React hook",
    "created_at": "2024-02-01T10:00:00Z",
    "updated_at": "2024-02-01T10:15:00Z",
    "chat_messages": [
      { "sender": "human", "text": "Can you help me refactor this useEffect?", "created_at": "2024-02-01T10:00:00Z" },
      { "sender": "assistant", "text": "Sure, let's extract the logic into a custom hook.", "created_at": "2024-02-01T10:01:00Z" }
    ]
  },
  {
    "uuid": "c2",
    "name": "Trip planning",
    "created_at": "2024-02-05T08:00:00Z",
    "updated_at": "2024-02-05T08:20:00Z",
    "chat_messages": [
      { "sender": "human", "text": "What should I pack for a week in Japan in April?", "created_at": "2024-02-05T08:00:00Z" },
      { "sender": "assistant", "text": "Layered clothing, a light rain jacket...", "created_at": "2024-02-05T08:05:00Z" }
    ]
  }
]
```

- [ ] **Step 2: Add failing tests for the Claude parser**

Append to `test/parsers.test.js`:

```javascript
import { parseClaudeExport } from '../site/parser-worker.js';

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
});
```

Update the top import line in `test/parsers.test.js` to pull both functions in one import:

```javascript
import { parseChatGPTExport, parseClaudeExport } from '../site/parser-worker.js';
```

(Remove the separate `import { parseClaudeExport } ...` line added above — consolidate into the single import at the top of the file.)

- [ ] **Step 3: Run test to verify it fails**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/parsers.test.js`
Expected: FAIL — `parseClaudeExport` is not exported.

- [ ] **Step 4: Implement `parseClaudeExport` in `site/parser-worker.js`**

Append to `site/parser-worker.js`:

```javascript
export function parseClaudeExport(rawConversations) {
  const conversations = [];
  let skipped = 0;

  if (!Array.isArray(rawConversations)) {
    return { conversations, skipped: 0 };
  }

  for (let i = 0; i < rawConversations.length; i++) {
    const conv = rawConversations[i];
    try {
      conversations.push(parseOneClaudeConversation(conv, i));
    } catch (err) {
      skipped++;
    }
  }

  return { conversations, skipped };
}

function parseOneClaudeConversation(conv, index) {
  if (!conv || !Array.isArray(conv.chat_messages) || conv.chat_messages.length === 0) {
    throw new Error('No chat_messages');
  }

  const messages = [];
  for (const m of conv.chat_messages) {
    const role = m.sender === 'human' ? 'user' : m.sender === 'assistant' ? 'assistant' : null;
    if (!role) continue;
    const text = (m.text || '').trim();
    if (!text) continue;
    const ts = Date.parse(m.created_at) || 0;
    messages.push({ role, text, ts });
  }

  if (messages.length === 0) {
    throw new Error('No usable messages');
  }

  messages.sort((a, b) => a.ts - b.ts);

  return {
    id: conv.uuid || ('claude-' + index),
    title: (conv.name || 'Untitled').trim(),
    createdAt: Date.parse(conv.created_at) || messages[0].ts,
    updatedAt: Date.parse(conv.updated_at) || messages[messages.length - 1].ts,
    messages
  };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/parsers.test.js`
Expected: PASS (6 tests total)

- [ ] **Step 6: Generate the 10k-conversation stress fixture**

This fixture is a one-time generated artifact (not hand-written). Run this inline Node command to produce it directly — it is not a checked-in script, only its output is committed:

```bash
cd /Users/michaelkraft/ai-chat-charts && node -e "
const threads = [];
for (let i = 0; i < 10000; i++) {
  const t0 = 1700000000 + i * 300;
  threads.push({
    title: 'Conversation ' + i,
    create_time: t0,
    update_time: t0 + 120,
    mapping: {
      root: { id: 'root', message: null, parent: null, children: ['u'] },
      u: {
        id: 'u',
        message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['Question number ' + i + ' about topic ' + (i % 7)] }, create_time: t0 },
        parent: 'root', children: ['a']
      },
      a: {
        id: 'a',
        message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: ['Answer to question ' + i] }, create_time: t0 + 60 },
        parent: 'u', children: []
      }
    }
  });
}
require('fs').writeFileSync('site/fixtures/chatgpt-large.json', JSON.stringify(threads));
console.log('wrote', threads.length, 'threads');
"
```

Expected output: `wrote 10000 threads`

- [ ] **Step 7: Add a stress test using the large fixture**

Append to `test/parsers.test.js`:

```javascript
describe('parseChatGPTExport (stress)', () => {
  it('parses a 10,000-conversation export without throwing', () => {
    const raw = loadFixture('chatgpt-large.json');
    const { conversations, skipped } = parseChatGPTExport(raw);
    expect(skipped).toBe(0);
    expect(conversations).toHaveLength(10000);
  });
});
```

- [ ] **Step 8: Run full test suite**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/parsers.test.js`
Expected: PASS (7 tests total)

- [ ] **Step 9: Commit**

```bash
cd /Users/michaelkraft/ai-chat-charts
git add site/parser-worker.js site/fixtures/claude-sample.json site/fixtures/chatgpt-large.json test/parsers.test.js
git commit -m "feat: add Claude export parser and 10k-conversation stress fixture"
```

---

## Task 3: Category Classifier + Fun Stats

**Files:**
- Modify: `site/parser-worker.js`
- Test: `test/classifier.test.js`
- Test: `test/stats.test.js`

**Interfaces:**
- Consumes: `Conversation`/`Message` schema from Task 1.
- Produces: `CATEGORY_RULES` (array of `[category, keywords]` tuples), `classifyConversation(conv: Conversation) -> string` (category name), `computeFunStats(conversations: Conversation[]) -> { politenessScore: number, questionRatio: number, promptInflation: Array<{month: string, avgLength: number}> }`, all exported from `site/parser-worker.js`.

- [ ] **Step 1: Write failing tests for the classifier**

Create `test/classifier.test.js`:

```javascript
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
```

- [ ] **Step 2: Write failing tests for fun stats**

Create `test/stats.test.js`:

```javascript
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
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/classifier.test.js test/stats.test.js`
Expected: FAIL — `classifyConversation`, `CATEGORY_RULES`, `computeFunStats` not exported.

- [ ] **Step 4: Implement classifier and fun stats in `site/parser-worker.js`**

Append to `site/parser-worker.js`:

```javascript
// ============================================================================
// CLASSIFIER
// ============================================================================
export const CATEGORY_RULES = [
  ['coding', ['bug', 'debug', 'function', 'code', 'error', 'stack trace', 'refactor', 'compile', 'api', 'javascript', 'python', 'react', 'typescript']],
  ['writing', ['essay', 'edit this', 'improve my writing', 'proofread', 'grammar', 'draft', 'blog post', 'article']],
  ['learning', ['explain', 'how does', 'what is', 'teach me', 'learn', 'understand', 'concept']],
  ['business', ['business plan', 'pitch deck', 'revenue', 'startup', 'marketing strategy', 'invoice', 'customer']],
  ['creative', ['story', 'poem', 'character', 'plot', 'lyrics', 'screenplay', 'fiction']],
  ['research', ['research', 'summarize this paper', 'literature review', 'citation', 'study shows']],
  ['life', ['recipe', 'travel', 'trip', 'workout', 'diet', 'relationship advice', 'gift idea']],
];

export function classifyConversation(conv) {
  const haystack = ((conv.title || '') + ' ' + conv.messages.filter(m => m.role === 'user').map(m => m.text).join(' ')).toLowerCase();
  for (const [category, keywords] of CATEGORY_RULES) {
    for (const kw of keywords) {
      if (haystack.includes(kw)) return category;
    }
  }
  return 'other';
}

// ============================================================================
// FUN STATS
// ============================================================================
const POLITE_WORDS = ['please', 'thank you', 'thanks', 'appreciate'];
const QUESTION_STARTERS = ['why', 'what', 'how', 'when', 'where', 'who', 'can you', 'could you', 'is it', 'does'];

export function computeFunStats(conversations) {
  const userMessages = [];
  conversations.forEach(c => c.messages.forEach(m => { if (m.role === 'user') userMessages.push(m); }));

  if (userMessages.length === 0) {
    return { politenessScore: 0, questionRatio: 0, promptInflation: [] };
  }

  let politeCount = 0;
  let questionCount = 0;
  userMessages.forEach(m => {
    const lower = m.text.toLowerCase();
    if (POLITE_WORDS.some(w => lower.includes(w))) politeCount++;
    const trimmed = lower.trim();
    if (trimmed.endsWith('?') || QUESTION_STARTERS.some(q => trimmed.startsWith(q))) questionCount++;
  });

  const monthMap = new Map();
  userMessages.forEach(m => {
    if (!m.ts) return;
    const d = new Date(m.ts);
    const month = d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
    if (!monthMap.has(month)) monthMap.set(month, []);
    monthMap.get(month).push(m.text.length);
  });
  const promptInflation = [...monthMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, lengths]) => ({
      month,
      avgLength: Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length)
    }));

  return {
    politenessScore: politeCount / userMessages.length,
    questionRatio: questionCount / userMessages.length,
    promptInflation
  };
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/classifier.test.js test/stats.test.js`
Expected: PASS (9 tests total)

Note: the "computes average prompt length per month" test uses single-message months so `avgLength` equals the raw string length exactly (`Math.round` of a single value is a no-op) — no floating point flakiness.

- [ ] **Step 6: Commit**

```bash
cd /Users/michaelkraft/ai-chat-charts
git add site/parser-worker.js test/classifier.test.js test/stats.test.js
git commit -m "feat: add category classifier and fun-stats calculations"
```

---

## Task 4: Archetypes, Heatmap Data, Timeline Data, Graph Data, Reveal Cards

**Files:**
- Modify: `site/parser-worker.js`
- Test: `test/analysis.test.js`

**Interfaces:**
- Consumes: `Conversation` schema, `classifyConversation`, `CATEGORY_RULES` from Task 3.
- Produces (all exported from `site/parser-worker.js`):
  - `ARCHETYPES: Array<{ name: string, blurb: string, signal: (catPct: Record<string, number>) => boolean }>` — 12 entries, last one is the fallthrough (`signal: () => true`).
  - `buildAnalysis(conversations: Conversation[]) -> Analysis` where:
    ```
    Analysis = {
      total: number,
      categories: Array<[string, number]>,          // sorted desc by count
      timeline: Array<[string /* YYYY-MM */, Record<string, number> /* category -> count */]>,
      heatmap: number[7][24],                          // [dayOfWeek][hourOfDay] = message count
      graph: { nodes: Array<{id, count, category}>, links: Array<{source, target, category}> },
      archetype: { name: string, blurb: string },
      reveal: {
        firstPrompt: { text: string, date: string } | null,
        longestConversation: { title: string, messageCount: number } | null,
        abandonedCount: number,                        // conversations with exactly 1 message
        mostRevisitedTopic: string | null
      },
      funStats: ReturnType<typeof computeFunStats>
    }
    ```

- [ ] **Step 1: Write failing tests for archetypes and full analysis**

Create `test/analysis.test.js`:

```javascript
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

  it('handles empty input without throwing', () => {
    const a = buildAnalysis([]);
    expect(a.total).toBe(0);
    expect(a.categories).toEqual([]);
    expect(a.reveal.firstPrompt).toBeNull();
    expect(a.reveal.longestConversation).toBeNull();
    expect(a.reveal.abandonedCount).toBe(0);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/analysis.test.js`
Expected: FAIL — `ARCHETYPES`, `buildAnalysis` not exported.

- [ ] **Step 3: Implement archetypes and `buildAnalysis` in `site/parser-worker.js`**

Append to `site/parser-worker.js`:

```javascript
// ============================================================================
// ARCHETYPES (fallthrough last)
// ============================================================================
export const ARCHETYPES = [
  { name: 'The 2AM Debugger', blurb: 'Most of your chats happen when the rest of the world is asleep, and most of them start with "why is this broken".', signal: catPct => (catPct.coding || 0) > 0.5 },
  { name: 'The AI Therapist Client', blurb: 'You come here to think out loud about life, not just code.', signal: catPct => (catPct.life || 0) > 0.4 },
  { name: 'The Prompt Perfectionist', blurb: 'You rewrite, refine, and rarely settle for the first answer.', signal: catPct => (catPct.writing || 0) > 0.4 },
  { name: 'The Eternal Student', blurb: 'Every conversation starts with "explain" or "how does" — you treat this like a tutor, not a tool.', signal: catPct => (catPct.learning || 0) > 0.4 },
  { name: 'The Founder in the Machine', blurb: 'Pitch decks, revenue models, customer emails — you run a business through this chat window.', signal: catPct => (catPct.business || 0) > 0.35 },
  { name: 'The World-Builder', blurb: 'Stories, characters, plots — you use this as a co-writer, not a search engine.', signal: catPct => (catPct.creative || 0) > 0.35 },
  { name: 'The Citation Hunter', blurb: 'You come here to dig through papers and summarize what everyone else missed.', signal: catPct => (catPct.research || 0) > 0.35 },
  { name: 'The Balanced Generalist', blurb: 'No single obsession — you spread your curiosity evenly across everything.', signal: catPct => Object.values(catPct).every(p => p < 0.3) && Object.keys(catPct).length >= 4 },
  { name: 'The Late-Night Coder', blurb: 'Code is your main use case, and it shows.', signal: catPct => (catPct.coding || 0) > 0.3 },
  { name: 'The Curious Generalist', blurb: 'You ask about a bit of everything — nothing dominates.', signal: catPct => (catPct.learning || 0) > 0.2 },
  { name: 'The Practical Assistant User', blurb: 'You mostly come here to get things done, not to explore.', signal: catPct => (catPct.life || 0) > 0.2 || (catPct.business || 0) > 0.2 },
  { name: 'The Explorer', blurb: 'Your chat history defies easy categorization — that is its own kind of pattern.', signal: () => true }
];

// ============================================================================
// FULL ANALYSIS
// ============================================================================
export function buildAnalysis(conversations) {
  const total = conversations.length;

  conversations.forEach(c => { c._category = classifyConversation(c); });

  const catCounts = new Map();
  conversations.forEach(c => catCounts.set(c._category, (catCounts.get(c._category) || 0) + 1));
  const categories = [...catCounts.entries()].sort((a, b) => b[1] - a[1]);

  const catPct = {};
  categories.forEach(([c, n]) => { catPct[c] = total > 0 ? n / total : 0; });

  const timelineMap = new Map();
  conversations.forEach(c => {
    if (!c.createdAt) return;
    const d = new Date(c.createdAt);
    const month = d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
    if (!timelineMap.has(month)) timelineMap.set(month, {});
    const bucket = timelineMap.get(month);
    bucket[c._category] = (bucket[c._category] || 0) + 1;
  });
  const timeline = [...timelineMap.entries()].sort(([a], [b]) => a.localeCompare(b));

  const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0));
  conversations.forEach(c => c.messages.forEach(m => {
    if (m.role !== 'user' || !m.ts) return;
    const d = new Date(m.ts);
    heatmap[d.getUTCDay()][d.getUTCHours()]++;
  }));

  const catConvLists = new Map();
  conversations.forEach(c => {
    if (!catConvLists.has(c._category)) catConvLists.set(c._category, []);
    catConvLists.get(c._category).push(c);
  });
  const nodes = [];
  const links = [];
  catConvLists.forEach((convs, category) => {
    convs.slice(0, 100).forEach(c => nodes.push({ id: c.id, count: c.messages.length, category, title: c.title }));
  });
  catConvLists.forEach((convs, category) => {
    const ids = convs.slice(0, 60).map(c => c.id);
    for (let i = 0; i < ids.length - 1; i++) {
      links.push({ source: ids[i], target: ids[i + 1], category });
    }
  });

  const archetype = ARCHETYPES.find(a => a.signal(catPct)) || ARCHETYPES[ARCHETYPES.length - 1];

  const sortedByCreated = [...conversations].filter(c => c.createdAt).sort((a, b) => a.createdAt - b.createdAt);
  const first = sortedByCreated[0];
  const firstUserMsg = first ? first.messages.find(m => m.role === 'user') : null;
  const firstPrompt = firstUserMsg ? { text: firstUserMsg.text, date: new Date(first.createdAt).toISOString().slice(0, 10) } : null;

  const longest = conversations.reduce((best, c) => (!best || c.messages.length > best.messages.length ? c : best), null);
  const longestConversation = longest ? { title: longest.title, messageCount: longest.messages.length } : null;

  const abandonedCount = conversations.filter(c => c.messages.length === 1).length;
  const mostRevisitedTopic = categories.length > 0 ? categories[0][0] : null;

  const funStats = computeFunStats(conversations);

  return {
    total,
    categories,
    timeline,
    heatmap,
    graph: { nodes, links },
    archetype: { name: archetype.name, blurb: archetype.blurb },
    reveal: { firstPrompt, longestConversation, abandonedCount, mostRevisitedTopic },
    funStats
  };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/analysis.test.js`
Expected: PASS (9 tests)

- [ ] **Step 5: Run the full test suite**

Run: `cd /Users/michaelkraft/ai-chat-charts && npm test`
Expected: PASS (25 tests total across all 4 test files)

- [ ] **Step 6: Commit**

```bash
cd /Users/michaelkraft/ai-chat-charts
git add site/parser-worker.js test/analysis.test.js
git commit -m "feat: add archetypes, heatmap/timeline/graph builders, reveal cards"
```

---

## Task 5: App Shell — Upload Screen, Worker Wiring, Error Handling

**Files:**
- Create: `site/app.html`
- Modify: `site/parser-worker.js` (add worker message-handler wrapper; unrelated to prior exports, additive only)

**Interfaces:**
- Consumes: `parseChatGPTExport`, `parseClaudeExport`, `buildAnalysis` from `site/parser-worker.js`.
- Produces: a working drop-zone UI that, on file drop, posts to a Web Worker and receives back `{ type: 'success', analysis: Analysis, skipped: number }` or `{ type: 'error', message: string }`.

This task has no automated test (browser UI wiring) — verification is manual per the "Testing" section of the spec ("manual visual pass on all seven views"). Steps below are still atomic and ordered.

- [ ] **Step 1: Add a worker entrypoint to `site/parser-worker.js`**

Append to the end of `site/parser-worker.js` (guarded so it's a no-op under Node/Vitest, active only inside a real Worker context):

```javascript
// ============================================================================
// WORKER ENTRYPOINT (no-op outside a real Worker context, e.g. under Vitest)
// ============================================================================
if (typeof self !== 'undefined' && typeof importScripts === 'function') {
  self.onmessage = async (e) => {
    const { source, raw } = e.data;
    try {
      let result;
      if (source === 'chatgpt') {
        result = parseChatGPTExport(raw);
      } else if (source === 'claude') {
        result = parseClaudeExport(raw);
      } else {
        throw new Error('Unknown source: ' + source);
      }

      if (result.conversations.length === 0) {
        self.postMessage({ type: 'error', message: 'No conversations found in this file. Is it the right export?' });
        return;
      }

      const analysis = buildAnalysis(result.conversations);
      self.postMessage({ type: 'success', analysis, skipped: result.skipped });
    } catch (err) {
      self.postMessage({ type: 'error', message: 'Could not parse this file: ' + (err && err.message ? err.message : 'unknown error') });
    }
  };
}
```

- [ ] **Step 2: Verify Node/Vitest tests still pass (worker entrypoint must be a no-op under Node)**

Run: `cd /Users/michaelkraft/ai-chat-charts && npm test`
Expected: PASS (25 tests, unchanged — confirms the `typeof self !== 'undefined'` guard keeps this inert under Node/Vitest)

- [ ] **Step 3: Create `site/app.html` with upload screen, source detection, and worker wiring**

Create `site/app.html`:

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>AI Chat Charts — Your AI conversations, decoded</title>
<meta name="description" content="Drop your ChatGPT or Claude export and get a data-story of how you actually use AI. Free, private, runs entirely in your browser.">
<meta property="og:title" content="AI Chat Charts — Your AI conversations, decoded">
<meta property="og:description" content="Your chats never leave your browser. See your archetype, your 2am debugging habit, and the topics you can't stop asking about.">
<meta property="og:type" content="website">
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%230a0a0a'/%3E%3Cpath d='M10 8h12v18l-6-4-6 4z' fill='%2322d3ee'/%3E%3C/svg%3E">
<script src="https://cdn.jsdelivr.net/npm/d3@7"></script>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
<style>
*{margin:0;padding:0;box-sizing:border-box}
:root{--bg:#0a0a0a;--bg2:#111;--bg3:#1a1a1a;--bg4:#222;--border:#2a2a2a;--text:#e2e8f0;--muted:#64748b;--accent:#22d3ee;--accent2:#8b5cf6;--danger:#f87171;--warn:#fbbf24}
body{background:var(--bg);color:var(--text);font-family:'Inter',sans-serif;min-height:100vh}
a{color:inherit}

#upload-screen{position:fixed;inset:0;z-index:1000;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;background:radial-gradient(circle at 50% 30%,rgba(34,211,238,.08),transparent 60%),var(--bg);padding:40px 20px;overflow-y:auto}
.up-hero{max-width:720px;text-align:center;margin-top:40px}
.up-hero h1{font-size:clamp(22px,2.8vw,36px);font-weight:800;line-height:1.15;margin-bottom:16px;background:linear-gradient(135deg,#fff 0%,#22d3ee 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
.up-hero p{font-size:15px;color:var(--muted);line-height:1.6;margin-bottom:20px;max-width:580px;margin-left:auto;margin-right:auto}
#drop-zone{border:2px dashed var(--border);border-radius:20px;padding:24px 40px;background:rgba(255,255,255,.02);cursor:pointer;transition:.2s;max-width:580px;margin:0 auto;position:relative}
#drop-zone:hover,#drop-zone.drag{border-color:var(--accent);background:rgba(34,211,238,.05);transform:scale(1.01)}
.dz-icon{font-size:48px;margin-bottom:16px;color:var(--accent)}
.dz-title{font-size:18px;font-weight:600;margin-bottom:8px}
.dz-sub{font-size:13px;color:var(--muted);margin-bottom:18px}
.dz-btn{display:inline-block;background:var(--accent);color:#0a0a0a;font-weight:700;padding:12px 28px;border-radius:10px;font-size:14px;cursor:pointer;border:none}
.dz-btn:hover{opacity:.9}
.up-help{margin-top:32px;font-size:13px;color:var(--muted);max-width:580px;text-align:center}
.up-help summary{cursor:pointer;color:var(--accent);display:inline-block}
.up-help details[open] summary{margin-bottom:12px}
.up-help details ol{text-align:left;background:var(--bg2);border:1px solid var(--border);border-radius:12px;padding:18px 18px 18px 40px;line-height:1.8}
.up-privacy{margin-top:24px;font-size:12px;color:var(--muted)}
.up-privacy strong{color:var(--text)}
.up-error{margin-top:20px;padding:14px 20px;background:rgba(248,113,113,.1);border:1px solid rgba(248,113,113,.3);border-radius:10px;color:var(--danger);font-size:13px;max-width:580px;display:none}
.up-error.show{display:block}
.up-error a{color:var(--accent);text-decoration:underline}

#loading-screen{position:fixed;inset:0;z-index:999;display:none;flex-direction:column;align-items:center;justify-content:center;background:var(--bg)}
#loading-screen.show{display:flex}
.spinner{width:48px;height:48px;border:3px solid var(--bg3);border-top-color:var(--accent);border-radius:50%;animation:spin 1s linear infinite;margin-bottom:24px}
@keyframes spin{to{transform:rotate(360deg)}}
.loading-text{font-size:14px;color:var(--muted);font-weight:500;letter-spacing:.05em;text-transform:uppercase}
.loading-skipped{font-size:12px;color:var(--warn);margin-top:8px}

#app-root{display:none}
</style>
</head>
<body>

<div id="upload-screen">
  <div class="up-hero">
    <h1>Your AI conversations, decoded</h1>
    <p>Drop your ChatGPT or Claude export and see your archetype, when you actually talk to AI, and the topics you can't stop asking about.</p>
  </div>
  <div id="drop-zone">
    <div class="dz-icon">&#8593;</div>
    <div class="dz-title">Drop your export here</div>
    <div class="dz-sub">ChatGPT: <code>conversations.json</code> or the full export ZIP &middot; Claude: export JSON</div>
    <label class="dz-btn">Choose file<input id="file-input" type="file" accept=".json,.zip" style="display:none"></label>
  </div>
  <div id="up-error" class="up-error"></div>
  <div class="up-help">
    <details>
      <summary>How do I export my chats?</summary>
      <ol>
        <li><strong>ChatGPT:</strong> Settings &rarr; Data controls &rarr; Export data. You'll get an email with a ZIP — drop the ZIP or the <code>conversations.json</code> inside it here.</li>
        <li><strong>Claude:</strong> Settings &rarr; Account &rarr; Export data. Drop the downloaded JSON file here.</li>
      </ol>
    </details>
    <div class="up-privacy"><strong>Your chats never leave your browser.</strong> Parsing and analysis happen entirely on your device. Nothing is uploaded unless you explicitly click "Get your AI-written archetype," which sends only anonymous aggregate stats — never your messages.</div>
  </div>
</div>

<div id="loading-screen">
  <div class="spinner"></div>
  <div class="loading-text">Analyzing your conversations&hellip;</div>
  <div id="loading-skipped" class="loading-skipped"></div>
</div>

<div id="app-root">
  <!-- Populated in Task 6 -->
</div>

<script>
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const upError = document.getElementById('up-error');
const uploadScreen = document.getElementById('upload-screen');
const loadingScreen = document.getElementById('loading-screen');
const loadingSkipped = document.getElementById('loading-skipped');
const appRoot = document.getElementById('app-root');

let worker = null;
function getWorker() {
  if (!worker) worker = new Worker('parser-worker.js', { type: 'module' });
  return worker;
}

function showError(msg) {
  upError.textContent = msg;
  upError.classList.add('show');
}
function clearError() {
  upError.classList.remove('show');
}

function detectSource(parsed) {
  if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && typeof parsed[0].mapping === 'object') return 'chatgpt';
  if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && Array.isArray(parsed[0].chat_messages)) return 'claude';
  return null;
}

function looksLikeBookmarksFile(text) {
  return /<!DOCTYPE NETSCAPE-Bookmark-file-1>/i.test(text) || /<DL><p>/i.test(text);
}

async function handleFile(file) {
  clearError();
  const name = file.name.toLowerCase();

  if (name.endsWith('.html') || name.endsWith('.htm')) {
    const text = await file.text();
    if (looksLikeBookmarksFile(text)) {
      showError('This looks like a bookmarks file, not a chat export. Try bookmarkcharts.com instead.');
      return;
    }
    showError('Unsupported file type. Please drop a ChatGPT or Claude JSON export.');
    return;
  }

  let jsonText;
  if (name.endsWith('.zip')) {
    showError('ZIP support is coming soon — please unzip the export and drop conversations.json directly.');
    return;
  } else if (name.endsWith('.json')) {
    jsonText = await file.text();
  } else {
    showError('Unsupported file type. Please drop a .json export from ChatGPT or Claude.');
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    showError('This file is not valid JSON. Please re-export and try again.');
    return;
  }

  const source = detectSource(parsed);
  if (!source) {
    showError('This does not look like a ChatGPT or Claude export. Please check the file and try again.');
    return;
  }

  uploadScreen.style.display = 'none';
  loadingScreen.classList.add('show');

  const w = getWorker();
  w.onmessage = (e) => {
    const msg = e.data;
    if (msg.type === 'error') {
      loadingScreen.classList.remove('show');
      uploadScreen.style.display = 'flex';
      showError(msg.message);
      return;
    }
    if (msg.skipped > 0) {
      loadingSkipped.textContent = msg.skipped + ' conversation(s) skipped (could not be parsed)';
    }
    window.__ANALYSIS__ = msg.analysis;
    loadingScreen.classList.remove('show');
    appRoot.style.display = 'block';
    if (typeof window.renderApp === 'function') window.renderApp(msg.analysis);
  };
  w.postMessage({ source, raw: parsed });
}

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag'));
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.classList.remove('drag');
  if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
});
fileInput.addEventListener('change', () => {
  if (fileInput.files[0]) handleFile(fileInput.files[0]);
});
</script>

</body>
</html>
```

- [ ] **Step 4: Manual verification — happy path**

Run: `cd /Users/michaelkraft/ai-chat-charts/site && python3 -m http.server 8000`

Open `http://localhost:8000/app.html` in a browser. Drag `fixtures/chatgpt-sample.json` onto the drop zone.
Expected: loading spinner appears briefly, then the (currently empty) `#app-root` becomes visible with no console errors. Open DevTools console and confirm `window.__ANALYSIS__` is populated (type `window.__ANALYSIS__` in the console) with `total: 2`, an `archetype`, and populated `heatmap`/`timeline`/`graph`.

- [ ] **Step 5: Manual verification — error paths**

With the same server running:
- Drop `fixtures/chatgpt-empty.json` → expect the friendly "No conversations found" error, upload screen stays visible.
- Create a throwaway `bad.json` containing `{not valid json` and drop it → expect "not valid JSON" error.
- Drop any bookmarks-style HTML file (or type `<!DOCTYPE NETSCAPE-Bookmark-file-1>` into a `.html` file and drop it) → expect the "Try bookmarkcharts.com instead" message.

Expected: all three show the error banner and never leave the user stuck on the loading screen.

- [ ] **Step 6: Commit**

```bash
cd /Users/michaelkraft/ai-chat-charts
git add site/app.html site/parser-worker.js
git commit -m "feat: add upload screen, worker wiring, and error handling"
```

---

## Task 6: Render Views — Archetype, Heatmap, Timeline, Graph, Reveal Cards, Fun Stats

**Files:**
- Modify: `site/app.html`

**Interfaces:**
- Consumes: `Analysis` object shape from Task 4 (available as `window.__ANALYSIS__` and passed into `window.renderApp(analysis)` per Task 5).
- Produces: `window.renderApp(analysis: Analysis)` fully populates `#app-root` with all views; no new exports needed by later tasks except the DOM being present for Task 7 to draw from (`#archetype-name`, `#stat-total`, etc. — exact IDs below).

This task has no automated test — verification is manual per the spec's testing section. Steps are still atomic and ordered.

- [ ] **Step 1: Add app-shell CSS and markup for tabs + views**

In `site/app.html`, replace the placeholder comment inside `<div id="app-root">...</div>` and add supporting CSS. Add this CSS block just before `</style>`:

```css
header{background:var(--bg2);border-bottom:1px solid var(--border);padding:20px 32px;display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:100}
.logo{font-weight:800;font-size:18px;background:linear-gradient(135deg,#fff 0%,#22d3ee 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
.stats-bar{display:flex;gap:32px}
.stat{text-align:center}.stat-num{font-size:22px;font-weight:700;color:var(--accent)}.stat-label{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.08em;margin-top:2px}
.tabs{background:var(--bg2);border-bottom:1px solid var(--border);display:flex;padding:0 32px;gap:4px;overflow-x:auto}
.tab{padding:14px 20px;font-size:13px;font-weight:500;color:var(--muted);cursor:pointer;border-bottom:2px solid transparent;transition:.2s;white-space:nowrap;background:none;border-top:none;border-left:none;border-right:none;font-family:inherit}
.tab:hover{color:var(--text)}
.tab.active{color:var(--accent);border-bottom-color:var(--accent)}
.view{display:none;padding:32px;max-width:1100px;margin:0 auto}
.view.active{display:block}
.card{background:var(--bg2);border:1px solid var(--border);border-radius:14px;padding:24px;margin-bottom:20px}
.archetype-hero{text-align:center;padding:48px 24px}
.archetype-name{font-size:clamp(28px,4vw,44px);font-weight:800;background:linear-gradient(135deg,#fff 0%,#22d3ee 100%);-webkit-background-clip:text;background-clip:text;color:transparent;margin-bottom:12px}
.archetype-blurb{color:var(--muted);font-size:15px;max-width:520px;margin:0 auto}
#heatmap-svg,#timeline-svg{width:100%;height:auto}
.reveal-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}
.reveal-card h3{font-size:13px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;margin-bottom:8px}
.reveal-card p{font-size:15px;line-height:1.5}
.funstats-row{display:flex;gap:24px;flex-wrap:wrap}
.funstat{flex:1;min-width:180px}
.funstat-num{font-size:32px;font-weight:800;color:var(--accent)}
.funstat-label{font-size:12px;color:var(--muted);margin-top:4px}
#graph-svg{width:100%;height:600px;background:var(--bg);border-radius:12px}
.graph-legend{display:flex;flex-wrap:wrap;gap:12px;margin-top:12px;font-size:12px;color:var(--muted)}
.graph-legend-item{display:flex;align-items:center;gap:6px}
.graph-legend-dot{width:10px;height:10px;border-radius:50%;display:inline-block}
.ai-blurb-btn{background:var(--accent2);color:#fff;border:none;padding:10px 20px;border-radius:8px;font-weight:600;font-size:13px;cursor:pointer;margin-top:16px}
.ai-blurb-btn:hover{opacity:.9}
.ai-blurb-btn:disabled{opacity:.5;cursor:not-allowed}
.ai-blurb-text{margin-top:16px;font-size:14px;color:var(--text);font-style:italic;line-height:1.6;display:none}
.ai-blurb-note{font-size:11px;color:var(--muted);margin-top:8px}
```

Replace the `<div id="app-root">...</div>` placeholder body with:

```html
<div id="app-root">
  <header>
    <div class="logo">AI Chat Charts</div>
    <div class="stats-bar">
      <div class="stat"><div class="stat-num" id="stat-total">0</div><div class="stat-label">conversations</div></div>
      <div class="stat"><div class="stat-num" id="stat-categories">0</div><div class="stat-label">categories</div></div>
    </div>
  </header>
  <nav class="tabs">
    <button class="tab active" data-view="view-archetype">Archetype</button>
    <button class="tab" data-view="view-heatmap">When You Chat</button>
    <button class="tab" data-view="view-timeline">Timeline</button>
    <button class="tab" data-view="view-graph">Topic Graph</button>
    <button class="tab" data-view="view-reveal">Reveal</button>
    <button class="tab" data-view="view-funstats">Fun Stats</button>
    <button class="tab" data-view="view-share">Share</button>
  </nav>

  <div id="view-archetype" class="view active">
    <div class="card archetype-hero">
      <div class="archetype-name" id="archetype-name"></div>
      <div class="archetype-blurb" id="archetype-blurb"></div>
      <button class="ai-blurb-btn" id="ai-blurb-btn">Get your AI-written archetype</button>
      <div class="ai-blurb-text" id="ai-blurb-text"></div>
      <div class="ai-blurb-note">Sends only anonymous aggregate stats (topic %, keywords, timing) — never your messages.</div>
    </div>
  </div>

  <div id="view-heatmap" class="view">
    <div class="card">
      <h2>When you talk to AI</h2>
      <svg id="heatmap-svg" viewBox="0 0 900 320"></svg>
    </div>
  </div>

  <div id="view-timeline" class="view">
    <div class="card">
      <h2>Chats over time</h2>
      <svg id="timeline-svg" viewBox="0 0 900 400"></svg>
    </div>
  </div>

  <div id="view-graph" class="view">
    <div class="card">
      <h2>Your topics, clustered</h2>
      <svg id="graph-svg" viewBox="0 0 900 600"></svg>
      <div class="graph-legend" id="graph-legend"></div>
    </div>
  </div>

  <div id="view-reveal" class="view">
    <div class="reveal-grid">
      <div class="card reveal-card"><h3>First ever prompt</h3><p id="reveal-first"></p></div>
      <div class="card reveal-card"><h3>Longest conversation</h3><p id="reveal-longest"></p></div>
      <div class="card reveal-card"><h3>Abandoned chats</h3><p id="reveal-abandoned"></p></div>
      <div class="card reveal-card"><h3>Most-visited topic</h3><p id="reveal-topic"></p></div>
    </div>
  </div>

  <div id="view-funstats" class="view">
    <div class="card">
      <h2>Fun stats</h2>
      <div class="funstats-row">
        <div class="funstat"><div class="funstat-num" id="fs-politeness">0%</div><div class="funstat-label">of your prompts say please/thanks</div></div>
        <div class="funstat"><div class="funstat-num" id="fs-question">0%</div><div class="funstat-label">of your prompts are questions, not commands</div></div>
        <div class="funstat"><div class="funstat-num" id="fs-inflation">—</div><div class="funstat-label">avg. prompt length, first vs. latest month</div></div>
      </div>
    </div>
  </div>

  <div id="view-share" class="view">
    <div class="card" style="text-align:center">
      <h2>Share your card</h2>
      <canvas id="share-card-canvas" width="1200" height="630" style="width:100%;max-width:600px;border-radius:12px;margin-top:16px"></canvas>
      <br>
      <button class="ai-blurb-btn" id="download-share-btn" style="margin-top:16px">Download PNG</button>
    </div>
  </div>
</div>
```

- [ ] **Step 2: Implement `window.renderApp` and tab switching**

Add this `<script>` block just before `</body>`:

```html
<script>
const COLORS = { coding:'#22d3ee', writing:'#8b5cf6', learning:'#fbbf24', business:'#34d399', creative:'#f472b6', research:'#60a5fa', life:'#f87171', other:'#64748b' };

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(tab.dataset.view).classList.add('active');
    if (tab.dataset.view === 'view-graph') buildGraph(window.__ANALYSIS__);
    if (tab.dataset.view === 'view-share') drawShareCard(window.__ANALYSIS__);
  });
});

window.renderApp = function(analysis) {
  document.getElementById('stat-total').textContent = analysis.total.toLocaleString();
  document.getElementById('stat-categories').textContent = analysis.categories.length;

  document.getElementById('archetype-name').textContent = analysis.archetype.name;
  document.getElementById('archetype-blurb').textContent = analysis.archetype.blurb;

  buildHeatmap(analysis);
  buildTimeline(analysis);
  buildReveal(analysis);
  buildFunStats(analysis);
};

function buildHeatmap(analysis) {
  const svg = d3.select('#heatmap-svg');
  svg.selectAll('*').remove();
  const W = 900, H = 320, marginLeft = 50, marginTop = 20, cellW = (W - marginLeft - 20) / 24, cellH = (H - marginTop - 40) / 7;
  const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
  const max = d3.max(analysis.heatmap.flat()) || 1;
  const color = d3.scaleSequential(d3.interpolateCool).domain([0, max]);

  const g = svg.append('g').attr('transform', `translate(${marginLeft},${marginTop})`);
  analysis.heatmap.forEach((row, day) => {
    row.forEach((count, hour) => {
      g.append('rect')
        .attr('x', hour * cellW).attr('y', day * cellH)
        .attr('width', cellW - 2).attr('height', cellH - 2)
        .attr('rx', 3)
        .attr('fill', count === 0 ? '#1a1a1a' : color(count));
    });
    g.append('text').attr('x', -8).attr('y', day * cellH + cellH / 2 + 4).attr('text-anchor', 'end').attr('fill', '#64748b').attr('font-size', 11).text(days[day]);
  });
  [0, 6, 12, 18, 23].forEach(hour => {
    g.append('text').attr('x', hour * cellW + cellW / 2).attr('y', 7 * cellH + 16).attr('text-anchor', 'middle').attr('fill', '#64748b').attr('font-size', 10).text(hour + ':00');
  });
}

function buildTimeline(analysis) {
  const svg = d3.select('#timeline-svg');
  svg.selectAll('*').remove();
  if (analysis.timeline.length === 0) return;
  const W = 900, H = 400, margin = { top: 20, right: 20, bottom: 40, left: 50 };
  const parseM = d3.timeParse('%Y-%m');
  const cats = analysis.categories.map(([c]) => c);
  const data = analysis.timeline.map(([m, byCategory]) => {
    const row = { date: parseM(m) };
    cats.forEach(c => { row[c] = byCategory[c] || 0; });
    return row;
  });
  const stack = d3.stack().keys(cats);
  const series = stack(data);
  const x = d3.scaleTime().domain(d3.extent(data, d => d.date)).range([margin.left, W - margin.right]);
  const y = d3.scaleLinear().domain([0, d3.max(series, s => d3.max(s, d => d[1]))]).nice().range([H - margin.bottom, margin.top]);
  const area = d3.area().x(d => x(d.data.date)).y0(d => y(d[0])).y1(d => y(d[1])).curve(d3.curveMonotoneX);

  const g = svg.append('g');
  g.selectAll('path').data(series).enter().append('path')
    .attr('d', area)
    .attr('fill', d => COLORS[d.key] || '#64748b')
    .attr('opacity', 0.85);
  g.append('g').attr('transform', `translate(0,${H - margin.bottom})`).call(d3.axisBottom(x).ticks(6)).attr('color', '#64748b');
  g.append('g').attr('transform', `translate(${margin.left},0)`).call(d3.axisLeft(y).ticks(5)).attr('color', '#64748b');
}

let graphBuilt = false;
function buildGraph(analysis) {
  if (graphBuilt) return;
  graphBuilt = true;
  const svgEl = document.getElementById('graph-svg');
  const W = svgEl.clientWidth || 900, H = 600;
  const svg = d3.select('#graph-svg').attr('viewBox', `0 0 ${W} ${H}`);
  const g = svg.append('g');
  svg.call(d3.zoom().scaleExtent([.1, 4]).on('zoom', e => g.attr('transform', e.transform)));

  const nodes = analysis.graph.nodes.map(n => ({ ...n }));
  const links = analysis.graph.links.map(l => ({ ...l }));
  const r = d3.scaleSqrt().domain([1, d3.max(nodes, n => n.count) || 1]).range([5, 26]);

  const sim = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links).id(d => d.id).distance(50))
    .force('charge', d3.forceManyBody().strength(-140))
    .force('center', d3.forceCenter(W / 2, H / 2))
    .force('collide', d3.forceCollide().radius(d => r(d.count) + 3));

  const link = g.append('g').selectAll('line').data(links).enter().append('line')
    .attr('stroke', d => COLORS[d.category] || '#2a2a2a').attr('stroke-opacity', .25).attr('stroke-width', 1.5);
  const node = g.append('g').selectAll('g').data(nodes).enter().append('g');
  node.append('circle').attr('r', d => r(d.count)).attr('fill', d => COLORS[d.category] || '#475569').attr('stroke', '#0a0a0a').attr('stroke-width', 1.5).attr('opacity', .85);
  node.append('title').text(d => `${d.title || d.id} (${d.count} messages, ${d.category})`);

  sim.on('tick', () => {
    link.attr('x1', d => d.source.x).attr('y1', d => d.source.y).attr('x2', d => d.target.x).attr('y2', d => d.target.y);
    node.attr('transform', d => `translate(${d.x},${d.y})`);
  });

  const legEl = document.getElementById('graph-legend');
  legEl.innerHTML = '';
  const seen = new Set();
  nodes.forEach(n => {
    if (seen.has(n.category)) return;
    seen.add(n.category);
    const item = document.createElement('div');
    item.className = 'graph-legend-item';
    item.innerHTML = `<span class="graph-legend-dot" style="background:${COLORS[n.category] || '#475569'}"></span>${n.category}`;
    legEl.appendChild(item);
  });
}

function buildReveal(analysis) {
  const r = analysis.reveal;
  document.getElementById('reveal-first').textContent = r.firstPrompt ? `"${r.firstPrompt.text.slice(0, 140)}" — ${r.firstPrompt.date}` : 'No dated conversations found.';
  document.getElementById('reveal-longest').textContent = r.longestConversation ? `${r.longestConversation.title} (${r.longestConversation.messageCount} messages)` : '—';
  document.getElementById('reveal-abandoned').textContent = `${r.abandonedCount} conversation(s) with just one message.`;
  document.getElementById('reveal-topic').textContent = r.mostRevisitedTopic || '—';
}

function buildFunStats(analysis) {
  const fs = analysis.funStats;
  document.getElementById('fs-politeness').textContent = Math.round(fs.politenessScore * 100) + '%';
  document.getElementById('fs-question').textContent = Math.round(fs.questionRatio * 100) + '%';
  if (fs.promptInflation.length >= 2) {
    const first = fs.promptInflation[0].avgLength;
    const last = fs.promptInflation[fs.promptInflation.length - 1].avgLength;
    const pct = first > 0 ? Math.round(((last - first) / first) * 100) : 0;
    document.getElementById('fs-inflation').textContent = (pct >= 0 ? '+' : '') + pct + '%';
  } else {
    document.getElementById('fs-inflation').textContent = 'n/a';
  }
}
</script>
```

- [ ] **Step 3: Manual verification**

With `python3 -m http.server 8000` running in `site/`, open `http://localhost:8000/app.html`, drop `fixtures/chatgpt-large.json` (the 10k stress fixture), and check:
- Archetype view shows a name + blurb immediately.
- "When You Chat" tab shows a populated 7x24 heatmap grid (no fully-black grid).
- Timeline tab shows a stacked area chart.
- Topic Graph tab shows clustered, colored circles with a legend, and doesn't freeze the tab (10k conversations capped at 100 nodes per category per the `buildAnalysis` graph logic from Task 4).
- Reveal tab shows a first prompt, a longest-conversation title, and an abandoned count.
- Fun Stats tab shows percentages and an inflation figure.

Expected: no console errors, all tabs render, switching tabs is instant.

- [ ] **Step 4: Commit**

```bash
cd /Users/michaelkraft/ai-chat-charts
git add site/app.html
git commit -m "feat: render archetype, heatmap, timeline, graph, reveal, and fun-stats views"
```

---

## Task 7: Share Card (Canvas) + Download

**Files:**
- Modify: `site/app.html`

**Interfaces:**
- Consumes: `Analysis` object (via `window.__ANALYSIS__`), `COLORS` map from Task 6.
- Produces: `drawShareCard(analysis)` (called from the tab-switch handler already wired in Task 6 Step 2) and a working "Download PNG" button.

- [ ] **Step 1: Implement `drawShareCard` and download handler**

Add this to the `<script>` block in `site/app.html`, before the closing `</script>` tag (same script block as Task 6 Step 2):

```javascript
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(' ');
  let line = '', cursorY = y;
  for (let n = 0; n < words.length; n++) {
    const test = line + words[n] + ' ';
    if (ctx.measureText(test).width > maxWidth && n > 0) {
      ctx.fillText(line, x, cursorY);
      line = words[n] + ' ';
      cursorY += lineHeight;
    } else {
      line = test;
    }
  }
  ctx.fillText(line, x, cursorY);
}

function drawShareCard(analysis) {
  if (!analysis) return;
  const canvas = document.getElementById('share-card-canvas');
  const ctx = canvas.getContext('2d');
  const W = 1200, H = 630;

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#0a0a0a'); grad.addColorStop(1, '#111');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * .8, H * .2, 0, W * .8, H * .2, 500);
  glow.addColorStop(0, 'rgba(34,211,238,.25)'); glow.addColorStop(1, 'rgba(34,211,238,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#64748b';
  ctx.font = '700 16px Inter, sans-serif';
  ctx.fillText('AI CHAT CHARTS', 64, 80);

  ctx.fillStyle = 'rgba(34,211,238,.15)';
  roundRect(ctx, 64, 110, 180, 36, 18); ctx.fill();
  ctx.fillStyle = '#22d3ee';
  ctx.font = '700 12px Inter, sans-serif';
  ctx.fillText('MY ARCHETYPE', 84, 133);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 56px Inter, sans-serif';
  wrapText(ctx, analysis.archetype.name, 64, 230, W - 128, 66);

  const inflation = analysis.funStats.promptInflation;
  const inflationLabel = inflation.length >= 2
    ? (Math.round(((inflation[inflation.length - 1].avgLength - inflation[0].avgLength) / (inflation[0].avgLength || 1)) * 100)) + '% prompt growth'
    : 'n/a';

  const stats = [
    { num: analysis.total.toLocaleString(), label: 'conversations' },
    { num: analysis.categories.length.toString(), label: 'topics' },
    { num: Math.round(analysis.funStats.politenessScore * 100) + '%', label: 'say please/thanks' }
  ];
  stats.forEach((s, idx) => {
    const x = 64 + idx * 370;
    ctx.fillStyle = '#22d3ee';
    ctx.font = '800 54px Inter, sans-serif';
    ctx.fillText(s.num, x, 420);
    ctx.fillStyle = '#64748b';
    ctx.font = '500 15px Inter, sans-serif';
    ctx.fillText(s.label, x, 450);
  });

  ctx.fillStyle = '#e2e8f0';
  ctx.font = '500 20px Inter, sans-serif';
  ctx.fillText('Get your own at', 64, H - 80);
  ctx.fillStyle = '#22d3ee';
  ctx.font = '700 22px Inter, sans-serif';
  ctx.fillText('aichatcharts.com', 64, H - 50);

  ctx.fillStyle = 'rgba(255,255,255,.03)';
  ctx.strokeStyle = 'rgba(34,211,238,.3)';
  ctx.lineWidth = 1;
  roundRect(ctx, W - 330, H - 120, 266, 76, 12); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#64748b';
  ctx.font = '500 12px Inter, sans-serif';
  ctx.fillText('Your chats never', W - 310, H - 86);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 18px Inter, sans-serif';
  ctx.fillText('leave your browser', W - 310, H - 60);
}

document.getElementById('download-share-btn').addEventListener('click', () => {
  const canvas = document.getElementById('share-card-canvas');
  const link = document.createElement('a');
  link.download = 'ai-chat-charts.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
});
```

- [ ] **Step 2: Manual verification**

With the local server running, drop `fixtures/chatgpt-sample.json`, click the "Share" tab.
Expected: canvas renders the archetype name, three stats, and the "leave your browser" privacy badge with no visual overlap or clipped text. Click "Download PNG" and confirm a `ai-chat-charts.png` file downloads and opens correctly showing the rendered card.

- [ ] **Step 3: Commit**

```bash
cd /Users/michaelkraft/ai-chat-charts
git add site/app.html
git commit -m "feat: add canvas share card with PNG download"
```

---

## Task 8: AI Deep-Dive API Endpoint

**Files:**
- Create: `api/package.json`
- Create: `api/server.js`
- Test: `test/api.test.js`

**Interfaces:**
- Produces: `POST /api/archetype-blurb` accepting `{ archetype: string, topKeywords: string[], categoryPct: Record<string, number>, hourlyDistribution: number[], funStats: { politenessScore: number, questionRatio: number } }`, returning `{ blurb: string }` on success or `4xx`/`5xx` with `{ error: string }` on failure.
- Consumes: `@anthropic-ai/sdk`, environment variable `ANTHROPIC_API_KEY`.

- [ ] **Step 1: Create `api/package.json`**

```json
{
  "name": "ai-chat-charts-api",
  "version": "1.0.0",
  "description": "Tiny API for AI Chat Charts — opt-in AI-written archetype blurb",
  "main": "server.js",
  "type": "module",
  "engines": {
    "node": ">=20"
  },
  "scripts": {
    "start": "node server.js",
    "dev": "node --watch server.js"
  },
  "dependencies": {
    "express": "^4.21.2",
    "cors": "^2.8.5",
    "@anthropic-ai/sdk": "^0.32.1"
  }
}
```

Run: `cd /Users/michaelkraft/ai-chat-charts/api && npm install`
Expected: `node_modules/` and `package-lock.json` created inside `api/`.

- [ ] **Step 2: Write a failing test for the endpoint's validation and shape (mocking the Anthropic client)**

Create `test/api.test.js`:

```javascript
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@anthropic-ai/sdk', () => {
  return {
    default: class MockAnthropic {
      constructor() {}
      messages = {
        create: vi.fn().mockResolvedValue({
          content: [{ type: 'text', text: 'You are The 2AM Debugger — always mid-crisis, always in the terminal.' }]
        })
      };
    }
  };
});

const { createApp } = await import('../api/server.js');
const request = (await import('supertest')).default;

describe('POST /api/archetype-blurb', () => {
  let app;
  beforeEach(() => {
    app = createApp();
  });

  it('returns a blurb for a valid request', async () => {
    const res = await request(app)
      .post('/api/archetype-blurb')
      .send({
        archetype: 'The 2AM Debugger',
        topKeywords: ['bug', 'async', 'error'],
        categoryPct: { coding: 0.7, life: 0.1 },
        hourlyDistribution: Array(24).fill(1),
        funStats: { politenessScore: 0.2, questionRatio: 0.6 }
      })
      .set('Content-Type', 'application/json');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('blurb');
    expect(typeof res.body.blurb).toBe('string');
    expect(res.body.blurb.length).toBeGreaterThan(0);
  });

  it('rejects a request missing required fields', async () => {
    const res = await request(app)
      .post('/api/archetype-blurb')
      .send({ archetype: 'The 2AM Debugger' })
      .set('Content-Type', 'application/json');

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
  });

  it('rejects a request containing raw message-like fields', async () => {
    const res = await request(app)
      .post('/api/archetype-blurb')
      .send({
        archetype: 'The 2AM Debugger',
        topKeywords: ['bug'],
        categoryPct: { coding: 0.7 },
        hourlyDistribution: Array(24).fill(1),
        funStats: { politenessScore: 0.2, questionRatio: 0.6 },
        messages: ['this should never be here']
      })
      .set('Content-Type', 'application/json');

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unexpected field/i);
  });

  it('exposes a health check', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });
});
```

- [ ] **Step 3: Install test dependencies and run to verify failure**

Run: `cd /Users/michaelkraft/ai-chat-charts && npm install --save-dev supertest`

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/api.test.js`
Expected: FAIL — `api/server.js` does not exist / does not export `createApp`.

- [ ] **Step 4: Implement `api/server.js`**

Create `api/server.js`:

```javascript
import express from 'express';
import cors from 'cors';
import Anthropic from '@anthropic-ai/sdk';

const ALLOWED_FIELDS = ['archetype', 'topKeywords', 'categoryPct', 'hourlyDistribution', 'funStats'];
const REQUIRED_FIELDS = ALLOWED_FIELDS;

export function createApp() {
  const app = express();
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').filter(Boolean);

  app.use(cors({ origin: allowedOrigins.length > 0 ? allowedOrigins : true }));
  app.use(express.json({ limit: '20kb' }));

  app.get('/health', (req, res) => res.status(200).json({ ok: true }));

  app.post('/api/archetype-blurb', async (req, res) => {
    const body = req.body || {};

    const unexpectedFields = Object.keys(body).filter(k => !ALLOWED_FIELDS.includes(k));
    if (unexpectedFields.length > 0) {
      return res.status(400).json({ error: `Unexpected field(s): ${unexpectedFields.join(', ')}` });
    }

    const missing = REQUIRED_FIELDS.filter(f => body[f] === undefined);
    if (missing.length > 0) {
      return res.status(400).json({ error: `Missing required field(s): ${missing.join(', ')}` });
    }

    try {
      const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
      const prompt = buildPrompt(body);
      const response = await client.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 150,
        messages: [{ role: 'user', content: prompt }]
      });
      const blurb = response.content.find(c => c.type === 'text')?.text || '';
      return res.status(200).json({ blurb });
    } catch (err) {
      return res.status(502).json({ error: 'AI archetype generation is temporarily unavailable.' });
    }
  });

  return app;
}

function buildPrompt(stats) {
  const catLines = Object.entries(stats.categoryPct)
    .map(([cat, pct]) => `${cat}: ${Math.round(pct * 100)}%`)
    .join(', ');
  return `Someone's AI chat archetype is "${stats.archetype}". Their topic breakdown: ${catLines}. ` +
    `Top keywords: ${stats.topKeywords.join(', ')}. Politeness score: ${Math.round(stats.funStats.politenessScore * 100)}%. ` +
    `Question ratio: ${Math.round(stats.funStats.questionRatio * 100)}%. ` +
    `Write a punchy, funny, 2-3 sentence personalized roast/description of this person's AI usage habits. ` +
    `Second person ("you"). No preamble, just the blurb.`;
}

if (process.env.NODE_ENV !== 'test' && import.meta.url === `file://${process.argv[1]}`) {
  const app = createApp();
  const port = process.env.PORT || 3010;
  app.listen(port, () => console.log(`AI Chat Charts API listening on ${port}`));
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/api.test.js`
Expected: PASS (4 tests)

- [ ] **Step 6: Run full test suite**

Run: `cd /Users/michaelkraft/ai-chat-charts && npm test`
Expected: PASS (29 tests total)

- [ ] **Step 7: Commit**

```bash
cd /Users/michaelkraft/ai-chat-charts
git add api/package.json api/package-lock.json package.json package-lock.json test/api.test.js
git commit -m "feat: add opt-in AI archetype-blurb API endpoint"
```

---

## Task 9: Wire the AI Deep-Dive Button in the App

**Files:**
- Modify: `site/app.html`

**Interfaces:**
- Consumes: `POST /api/archetype-blurb` from Task 8. Reads `Analysis` fields already present on `window.__ANALYSIS__`.

- [ ] **Step 1: Extract top keywords in `buildAnalysis`**

`buildAnalysis` (Task 4) does not currently compute top keywords. Add this before the `return` statement in `buildAnalysis` in `site/parser-worker.js`:

```javascript
  const keywordCounts = new Map();
  conversations.forEach(c => c.messages.forEach(m => {
    if (m.role !== 'user') return;
    m.text.toLowerCase().split(/\W+/).forEach(word => {
      if (word.length < 4) return;
      keywordCounts.set(word, (keywordCounts.get(word) || 0) + 1);
    });
  }));
  const topKeywords = [...keywordCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([w]) => w);
```

Then add `topKeywords,` to the returned object (immediately after `funStats,`).

- [ ] **Step 2: Add a test asserting `topKeywords` is present**

Append to `test/analysis.test.js`, inside the existing `describe('buildAnalysis', ...)` block:

```javascript
  it('includes topKeywords sorted by frequency', () => {
    const a = buildAnalysis(conversations);
    expect(Array.isArray(a.topKeywords)).toBe(true);
    expect(a.topKeywords.length).toBeGreaterThan(0);
  });
```

- [ ] **Step 3: Run test to verify it passes**

Run: `cd /Users/michaelkraft/ai-chat-charts && npx vitest run test/analysis.test.js`
Expected: PASS (11 tests in this file)

- [ ] **Step 4: Wire the button in `site/app.html`**

Add this to the `<script>` block in `site/app.html`, after the `buildFunStats` function:

```javascript
const API_BASE = window.location.hostname === 'localhost' ? 'http://localhost:3010' : 'https://ai-chat-charts-api.onrender.com';

document.getElementById('ai-blurb-btn').addEventListener('click', async () => {
  const analysis = window.__ANALYSIS__;
  if (!analysis) return;
  const btn = document.getElementById('ai-blurb-btn');
  const textEl = document.getElementById('ai-blurb-text');
  btn.disabled = true;
  btn.textContent = 'Thinking...';

  const categoryPct = {};
  const total = analysis.total || 1;
  analysis.categories.forEach(([cat, count]) => { categoryPct[cat] = count / total; });

  const hourlyDistribution = Array(24).fill(0);
  analysis.heatmap.forEach(row => row.forEach((count, hour) => { hourlyDistribution[hour] += count; }));

  try {
    const res = await fetch(`${API_BASE}/api/archetype-blurb`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        archetype: analysis.archetype.name,
        topKeywords: analysis.topKeywords,
        categoryPct,
        hourlyDistribution,
        funStats: { politenessScore: analysis.funStats.politenessScore, questionRatio: analysis.funStats.questionRatio }
      })
    });
    if (!res.ok) throw new Error('request failed');
    const data = await res.json();
    textEl.textContent = data.blurb;
    textEl.style.display = 'block';
    btn.style.display = 'none';
  } catch (err) {
    textEl.textContent = 'Could not reach the AI archetype service right now — your local archetype above is still fully accurate.';
    textEl.style.display = 'block';
    btn.disabled = false;
    btn.textContent = 'Get your AI-written archetype';
  }
});
```

- [ ] **Step 5: Manual verification — endpoint unreachable (graceful degrade)**

With no local API running, open `app.html` via the static server, drop `fixtures/chatgpt-sample.json`, click "Get your AI-written archetype."
Expected: after a moment, the graceful-failure message appears ("Could not reach the AI archetype service...") and the button re-enables. The archetype hero name/blurb rendered from Task 6 remains visible and correct throughout — confirms local archetype never depends on the API.

- [ ] **Step 6: Manual verification — endpoint reachable**

In a second terminal: `cd /Users/michaelkraft/ai-chat-charts/api && ANTHROPIC_API_KEY=<a-real-key> PORT=3010 node server.js`

Reload `app.html`, drop the sample file, click the button again.
Expected: after a short delay, an italic AI-written blurb replaces the button. Confirm via browser DevTools Network tab that the request payload contains only `archetype`, `topKeywords`, `categoryPct`, `hourlyDistribution`, `funStats` — no `messages` or raw text.

- [ ] **Step 7: Commit**

```bash
cd /Users/michaelkraft/ai-chat-charts
git add site/app.html site/parser-worker.js test/analysis.test.js
git commit -m "feat: wire opt-in AI archetype-blurb button to the API"
```

---

## Task 10: Deployment Config

**Files:**
- Create: `render.yaml`

**Interfaces:**
- None (deploy-time configuration only).

- [ ] **Step 1: Create `render.yaml`**

```yaml
services:
  - type: web
    name: ai-chat-charts-api
    runtime: node
    rootDir: api
    plan: free
    buildCommand: npm install
    startCommand: node server.js
    healthCheckPath: /health
    envVars:
      - key: NODE_VERSION
        value: 20
      - key: ANTHROPIC_API_KEY
        sync: false
      - key: ALLOWED_ORIGINS
        value: https://ai-chat-charts.onrender.com,https://aichatcharts.com,https://www.aichatcharts.com

  - type: web
    name: ai-chat-charts
    runtime: static
    rootDir: site
    buildCommand: ""
    staticPublishPath: .
    headers:
      - path: /*
        name: X-Frame-Options
        value: SAMEORIGIN
      - path: /*
        name: Referrer-Policy
        value: strict-origin-when-cross-origin
    routes:
      - type: rewrite
        source: /*
        destination: /app.html
```

- [ ] **Step 2: Validate YAML syntax**

Run: `cd /Users/michaelkraft/ai-chat-charts && node -e "console.log('valid yaml check requires render CLI or manual review — confirming file is well-formed via basic parse')" && python3 -c "import yaml,sys; yaml.safe_load(open('render.yaml')); print('OK: render.yaml is valid YAML')"

Expected: `OK: render.yaml is valid YAML` (if `python3-yaml` isn't installed, visually re-check indentation against the `bookmark-explorer/render.yaml` reference instead — do not guess at fixes blindly).

- [ ] **Step 3: Commit**

```bash
cd /Users/michaelkraft/ai-chat-charts
git add render.yaml
git commit -m "chore: add Render deployment config for static site and API"
```

---

## Self-Review Notes

**Spec coverage check:**
- Two parsers (ChatGPT + Claude) → Tasks 1–2. ✓
- Local classifier + archetype (12 types) → Tasks 3–4. ✓
- Seven v1 views (archetype, heatmap, timeline, graph, reveal, fun stats, share) → Tasks 6–7. ✓
- Opt-in AI deep-dive sending only aggregates → Tasks 8–9. ✓
- Error handling (wrong file type, malformed/huge exports, Web Worker + progress, API down) → Task 5 (upload/errors), Task 2 Step 6 (stress fixture), Task 9 Step 5 (graceful degrade). ✓
- Privacy line "Your chats never leave your browser" → present in Task 5's upload screen copy and Task 7's share card badge. ✓
- Testing: fixtures (empty, single, 10k stress, both providers) + parser/classifier unit tests + manual visual pass → Tasks 1, 2, 3, 4, 6, 7. ✓
- Out of scope items (Gemini/Copilot, accounts, full-LLM raw-text analysis) — not built, correctly excluded. ✓

**Type consistency check:** `Conversation`/`Message` schema defined in Task 1 is used identically in Tasks 2–4, 9. `Analysis` shape defined in Task 4 is consumed as-is by Tasks 5 (worker wrapper), 6 (rendering), 7 (share card), 9 (API payload construction) — no renamed fields across tasks.

**Placeholder scan:** no TBD/TODO markers; every step has complete, runnable code or an exact command with expected output.
