import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/**
 * Run candidate JavaScript in a throwaway child process.
 *
 * NOTE: this is NOT a sandbox. It gives a fresh temp cwd, a stripped environment and a
 * timeout, but model-generated code still has user-level filesystem and network access.
 * Only benchmark models you already trust with your user account.
 */
export async function runNode(source, { timeoutMs = 8000 } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'benchpanel-'));
  const file = path.join(dir, 'candidate.mjs');
  await fs.writeFile(file, source, 'utf8');
  try {
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, [file], {
        cwd: dir,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          PATH: process.env.PATH,
          NODE_OPTIONS: '--no-warnings',
          HOME: dir,
          TMPDIR: dir,
        },
      });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);
      child.stdout.on('data', (d) => {
        if (stdout.length < 20_000) stdout += d.toString();
      });
      child.stderr.on('data', (d) => {
        if (stderr.length < 4_000) stderr += d.toString();
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr, timedOut });
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ code: -1, stdout, stderr: String(err), timedOut });
      });
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const LANGUAGES = {
  js: ['js', 'javascript', 'jsx', 'mjs', 'cjs', 'node'],
  python: ['python', 'python3', 'py'],
  html: ['html', 'htm', 'xhtml'],
};

/** Parse every ``` fenced block, keeping its language tag. */
export function fencedBlocks(text) {
  const blocks = [];
  const re = /```[ \t]*([A-Za-z0-9_+#.-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  for (const match of text.matchAll(re)) {
    blocks.push({ lang: match[1].toLowerCase(), code: match[2].trim() });
  }
  if (!blocks.length) {
    // ```js code``` on a single line
    const inline = /```[ \t]*([A-Za-z0-9_+#.-]*)[ \t]+([^\n`]+?)```/g;
    for (const match of text.matchAll(inline)) {
      blocks.push({ lang: match[1].toLowerCase(), code: match[2].trim() });
    }
  }
  return blocks;
}

function pickBlock(blocks, language) {
  if (!blocks.length) return null;
  if (!language) return blocks[0];
  const wanted = LANGUAGES[language.toLowerCase()] ?? [language.toLowerCase()];
  return blocks.find((block) => wanted.includes(block.lang)) ?? (blocks.length === 1 ? blocks[0] : null);
}

/**
 * Pull code out of a model answer. Accepts ```js, ```javascript, ```JS, ```mjs, ...
 * Falls back to the first fenced block, then to a prose-stripped heuristic.
 */
export function extractCode(text, language = '') {
  if (!text) return '';
  const chosen = pickBlock(fencedBlocks(text), language);
  if (chosen) return chosen.code;

  const lines = text.split('\n').filter((line) => !/^\s*```/.test(line));
  const start = lines.findIndex((line) =>
    /^\s*(import|export|const|let|var|function|class|async|#|\/\/|\/\*)/.test(line),
  );
  return (start >= 0 ? lines.slice(start) : lines).join('\n').trim();
}

/** Run a Python script in a throwaway child process (same hygiene boundary as runNode). */
export async function runPython(source, { timeoutMs = 10_000 } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'benchpanel-py-'));
  const file = path.join(dir, 'candidate.py');
  await fs.writeFile(file, source, 'utf8');
  try {
    return await new Promise((resolve) => {
      const child = spawn('python3', ['-I', file], {
        cwd: dir,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, PYTHONIOENCODING: 'utf-8' },
      });
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);
      child.stdout.on('data', (d) => {
        if (stdout.length < 20_000) stdout += d.toString();
      });
      child.stderr.on('data', (d) => {
        if (stderr.length < 4_000) stderr += d.toString();
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr, timedOut });
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ code: -1, stdout, stderr: String(err), timedOut });
      });
    });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/**
 * Pull a full HTML document out of a model answer: honoured fenced block first,
 * otherwise trim prose before <!doctype/<html and anything after </html>.
 */
export function extractDocument(text) {
  if (!text) return '';
  const chosen = fencedBlocks(text).find((block) =>
    ['html', 'htm', 'xhtml', ''].includes(block.lang) && /<(?:!doctype|html)/i.test(block.code),
  );
  let body = chosen?.code ?? text;
  const start = body.search(/<!doctype html|<html[\s>]/i);
  if (start > 0) body = body.slice(start);
  const end = body.toLowerCase().lastIndexOf('</html>');
  if (end !== -1) body = body.slice(0, end + '</html>'.length);
  return body.trim();
}
