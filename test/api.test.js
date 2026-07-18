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
