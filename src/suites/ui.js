import { describeEmptyOutput, generateHtml } from './generate.js';

export const UI_SPEC = `Build a single-file product landing page in one HTML document. This is a pure HTML + CSS task: no JavaScript at all.

Product: "Nimbus Desk" — a height-adjustable standing desk for home offices.

Required sections, in order:
1. Sticky header: wordmark "Nimbus Desk", nav links (Overview, Specs, Pricing, FAQ), and a "Buy now" button.
2. Hero: headline, one-sentence value proposition, primary CTA, and a CSS-drawn illustration of the desk (no images or SVG files).
3. Benefits: a three-column grid (stacks on mobile) with icon-free cards titled "Whisper-quiet motors", "Memory presets", "Ten-year warranty".
4. Specs: a semantic table with rows for height range, load capacity, desktop size, and warranty.
5. Pricing: three tiers — Essential, Studio (highlighted as recommended), Team — each with a price and a short feature list.
6. Testimonials: exactly two short quotes with attribution.
7. FAQ: four questions using <details>/<summary>.
8. Footer: copyright line and three links.

Constraints:
- One file, inline <style> only. No <script>, no external fonts, images, CDNs or url() assets.
- Responsive below 720px (cards and pricing stack, nav stays usable).
- Accessible: lang attribute, viewport meta, one <h1>, landmarks (header/main/footer), visible focus styles, aria-label on the nav.
- Use CSS custom properties for the palette and support dark mode via prefers-color-scheme.
- Content must be real marketing copy, not lorem ipsum. Return only the HTML document.`;

const SYSTEM = 'You are a senior front-end engineer. Output only the requested file, no commentary.';

export async function runUi({ model, log = () => {} }) {
  const { html, reply, attempts, exhausted } = await generateHtml({
    model,
    log,
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: UI_SPEC },
    ],
  });
  log(`ui: generated ${html.length} chars after ${attempts} attempt(s) — awaiting human score`);

  if (html.trim().length < 40) {
    const reason = describeEmptyOutput(reply);
    return {
      score: null,
      detail: { summary: reason, output: '' },
      metrics: {
        chars: html.length,
        completedCalls: 1,
        attempts,
        finishReason: reply?.finishReason ?? null,
        reasoningChars: (reply?.reasoning ?? '').length,
      },
      error: reason,
    };
  }
  return {
    score: null,
    detail: {
      summary: `${html.length} chars generated${exhausted ? ' (may be truncated)' : ''} — awaiting your score out of 10`,
      output: html.slice(0, 4000),
    },
    metrics: {
      chars: html.length,
      completedCalls: 1,
      attempts,
      finishReason: reply?.finishReason ?? null,
      reasoningChars: (reply?.reasoning ?? '').length,
    },
    artifact: { kind: 'html', html },
  };
}
