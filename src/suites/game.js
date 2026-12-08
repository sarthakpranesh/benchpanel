import { describeEmptyOutput, generateHtml } from './generate.js';

export const GAME_SPEC = `Build a complete single-file Breakout / Arkanoid clone in one HTML document (inline <style> and <script>).

Requirements:
- One <canvas> that scales to fit the window while keeping a 3:4 portrait playfield.
- A paddle controlled by ArrowLeft/ArrowRight (A/D also work), a ball that bounces off the walls and paddle, and a 5-row by 8-column brick field with per-row colours.
- A game loop driven by requestAnimationFrame with delta-time movement (no frame-rate dependence).
- Score (+10 per brick) and 3 lives displayed on screen; the ball speeds up slightly every 8 bricks.
- Win when every brick is destroyed, lose when lives reach 0; both states show a message.
- Press R to restart at any time, and P to pause/resume.
- No external libraries, images, fonts, audio files or CDNs. No localStorage.
- Return only the HTML document.`;

const SYSTEM = 'You are a senior game developer. Output only the requested file, no commentary.';

export async function runGame({ model, log = () => {} }) {
  const { html, reply, attempts, exhausted } = await generateHtml({
    model,
    log,
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'user', content: GAME_SPEC },
    ],
  });
  log(`game: generated ${html.length} chars after ${attempts} attempt(s) — awaiting human score`);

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
      summary: `${html.length} chars generated${exhausted ? ' (may be truncated)' : ''} — play it and score out of 10`,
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
