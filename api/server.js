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
