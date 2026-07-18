# AI Chat Charts — Design Spec

**Date:** 2026-07-17
**Status:** Approved by Mike
**Sibling of:** Bookmark Charts (`/Users/michaelkraft/bookmark-explorer`, bookmarkcharts.com)

## Concept

Drop your ChatGPT or Claude export → instant, private "data selfie" of your AI life: archetype, charts, reveal cards, and a shareable PNG. Same formula, brand family, and visual identity as Bookmark Charts ("…Charts" series), cross-linked from bookmarkcharts.com.

**Marketing spine:** "Your chats never leave your browser."

## Architecture

- Single static `site/app.html` — vanilla JS + D3, no build step, deployable to any static host (same as Bookmark Charts).
- One small API endpoint (Render, colocated with the existing Bookmark Charts share-card API) used ONLY for the opt-in AI archetype blurb.
- All parsing, analysis, and rendering happens client-side. Heavy parsing runs in a Web Worker with a progress bar.

## Data Ingestion

Two parser modules → one normalized schema:

```
Conversation: { id, title, createdAt, updatedAt, messages: [{ role, text, ts }] }
```

- **ChatGPT:** `conversations.json` from the official export ZIP. Users may drop the ZIP itself; unzip client-side (fflate or similar, vendored inline).
- **Claude:** official export JSON.
- Parsers are isolated modules with a shared interface so Gemini/Copilot can be added later without touching analysis or views.

## Analysis (local, instant)

Heuristic classifier assigns each conversation one topic category (coding, writing, learning, life advice, business, creative, research, other) via keyword rules on titles + user messages.

Computed metrics:
- Volume by month, split by category (timeline).
- Hour-of-day × day-of-week matrix (heatmap).
- Category mix and top topic keywords.
- Fun stats: politeness score (please/thank-you counts), question-vs-command ratio, average prompt length over time ("prompt inflation").
- Records for reveal cards: first-ever prompt + date, longest conversation, most-revisited topic, abandoned one-message chat count, vs-average comparisons.

**Archetype:** one of 12 identity types assigned from pattern thresholds (same mechanic as Bookmark Charts). Examples: The 2AM Debugger, The AI Therapist Client, The Prompt Perfectionist.

## Views (v1, in page order)

1. **Archetype hero** — type name, blurb, icon.
2. **Hour-of-day heatmap** — when you talk to AI; the signature screenshotable visual.
3. **Timeline** — chats/month stacked by category across years.
4. **Force-directed graph** — topic clusters, nodes sized by chat count (D3, ported from Bookmark Charts).
5. **Reveal cards** — first prompt with date, longest conversation, abandoned chats, vs-average stats.
6. **Fun stats strip** — politeness, question ratio, prompt inflation.
7. **Share card** — canvas-generated 1200×630 PNG: archetype + 2–3 stats + heatmap thumbnail.

## Opt-in AI Deep-Dive

- Button: "Get your AI-written archetype."
- Sends ONLY derived aggregates (top ~20 keywords, category percentages, hourly counts, fun stats) — never message text or titles.
- Endpoint calls Claude Haiku → returns a personalized 2–3 sentence roast/archetype blurb.
- Rendered into the page and share card. Rate-limited by IP. No accounts; nothing stored server-side.
- Button copy explicitly states what is sent ("anonymous stats only").

## Error Handling

- Wrong file type → friendly detector; if it looks like a bookmarks export, suggest bookmarkcharts.com.
- Malformed or huge exports → Web Worker parsing with progress; skip unparseable conversations, never hard-fail; show a "N conversations skipped" note.
- AI endpoint down/rate-limited → button degrades gracefully; local archetype always shows.

## Testing

- Fixture exports: small ChatGPT + Claude samples; edge cases: empty export, single chat, 10k-chat stress file.
- Unit tests for both parsers and the classifier.
- Manual visual pass on all seven views in light of real exports.

## Out of Scope (v1)

- Gemini/Copilot parsers.
- Accounts, history, or server-side storage of any user data.
- Full-LLM analysis of raw conversation text.
