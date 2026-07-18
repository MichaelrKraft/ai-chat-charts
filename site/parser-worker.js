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
