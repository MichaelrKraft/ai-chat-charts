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
