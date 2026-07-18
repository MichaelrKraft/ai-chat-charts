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
    const parsedTs = Date.parse(m.created_at);
    const ts = Number.isNaN(parsedTs) ? 0 : parsedTs;
    messages.push({ role, text, ts });
  }

  if (messages.length === 0) {
    throw new Error('No usable messages');
  }

  messages.sort((a, b) => a.ts - b.ts);

  const parsedCreatedAt = Date.parse(conv.created_at);
  const createdAt = Number.isNaN(parsedCreatedAt) ? messages[0].ts : parsedCreatedAt;
  const parsedUpdatedAt = Date.parse(conv.updated_at);
  const updatedAt = Number.isNaN(parsedUpdatedAt) ? messages[messages.length - 1].ts : parsedUpdatedAt;

  return {
    id: conv.uuid || ('claude-' + index),
    title: (conv.name || 'Untitled').trim(),
    createdAt,
    updatedAt,
    messages
  };
}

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
  ['other', []],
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

  const keywordCounts = new Map();
  conversations.forEach(c => c.messages.forEach(m => {
    if (m.role !== 'user') return;
    m.text.toLowerCase().split(/\W+/).forEach(word => {
      if (word.length < 4) return;
      keywordCounts.set(word, (keywordCounts.get(word) || 0) + 1);
    });
  }));
  const topKeywords = [...keywordCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([w]) => w);

  return {
    total,
    categories,
    timeline,
    heatmap,
    graph: { nodes, links },
    archetype: { name: archetype.name, blurb: archetype.blurb },
    reveal: { firstPrompt, longestConversation, abandonedCount, mostRevisitedTopic },
    funStats,
    topKeywords
  };
}

// ============================================================================
// WORKER ENTRYPOINT (no-op outside a real Worker context, e.g. under Vitest)
// ============================================================================
if (typeof self !== 'undefined' && typeof window === 'undefined' && typeof document === 'undefined') {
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
