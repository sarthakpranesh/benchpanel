import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './src/config.js';
import * as provider from './src/provider.js';
import * as store from './src/store.js';
import * as runner from './src/runner.js';

const PUBLIC_DIR = path.join(config.root, 'public');
const SSE_CLIENTS = new Set();
const BODY_LIMIT = 1_000_000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
};

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(body);
}

function readBody(req, limit = BODY_LIMIT) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return reject(httpError(413, `body exceeds ${limit} bytes`));
      if (!chunks.length) return resolve({});
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return reject(httpError(400, 'invalid JSON body'));
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return reject(httpError(400, 'body must be a JSON object'));
      }
      resolve(parsed);
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, urlPath) {
  let decoded = urlPath;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain' }).end('bad request');
    return;
  }
  if (decoded.includes('\0')) {
    res.writeHead(400, { 'content-type': 'text/plain' }).end('bad request');
    return;
  }
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, rel);
  const allowed = file === path.join(PUBLIC_DIR, 'index.html') || file.startsWith(PUBLIC_DIR + path.sep);
  if (!allowed) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  });
}

function serveArtifact(res, urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath.replace(/^\/artifacts\//, ''));
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain' }).end('bad request');
    return;
  }
  if (!rel || rel.includes('\0')) {
    res.writeHead(400, { 'content-type': 'text/plain' }).end('bad request');
    return;
  }
  const file = path.resolve(store.ARTIFACTS_DIR, rel);
  if (!file.startsWith(store.ARTIFACTS_DIR + path.sep)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': 'sandbox allow-scripts',
      'x-content-type-options': 'nosniff',
    });
    res.end(data);
  });
}

function broadcast(event) {
  const frame = `data: ${JSON.stringify(event)}\n\n`;
  for (const client of SSE_CLIENTS) client.write(frame);
}

function publicModel(model) {
  return {
    id: model.id,
    status: model.status,
    blacklisted: model.blacklisted,
    blacklistReason: model.blacklistReason,
    presentOnProvider: model.presentOnProvider !== false,
    score: model.score,
    speed: model.speed,
    results: model.results,
    run: model.run,
    firstSeenAt: model.firstSeenAt,
    lastSyncedAt: model.lastSyncedAt,
  };
}

function decodeId(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw httpError(400, 'malformed model id encoding');
  }
}

runner.setEventSink(broadcast);
store.load();

let startupProvider;
try {
  startupProvider = provider.health();
} catch (err) {
  console.error(`BenchPanel: ${err.message}`);
  process.exit(1);
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    ({ pathname } = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`));
  } catch {
    return sendJson(res, 400, { error: 'malformed request target' });
  }

  if (pathname.startsWith('/artifacts/')) return serveArtifact(res, pathname);
  if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);

  try {
    // Block cross-site and non-JSON mutations. Our client always sends JSON.
    if (req.method === 'POST') {
      const origin = req.headers.origin;
      if (origin) {
        let originHost;
        try {
          originHost = new URL(origin).host;
        } catch {
          throw httpError(403, 'cross-origin request blocked');
        }
        if (originHost !== req.headers.host) throw httpError(403, 'cross-origin request blocked');
      }
      const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (contentType !== 'application/json') {
        throw httpError(415, 'content-type must be application/json');
      }
    }

    // ---- state -------------------------------------------------------------
    if (pathname === '/api/state' && req.method === 'GET') {
      const state = store.publicState();
      return sendJson(res, 200, {
        provider: provider.health(),
        runner: runner.runnerStatus(),
        suites: runner.SUITES.map(({ id, label, weight, metricsOnly, humanReview }) => ({
          id,
          label,
          weight,
          metricsOnly: Boolean(metricsOnly),
          humanReview: Boolean(humanReview),
        })),
        updatedAt: state.updatedAt,
        models: state.models.map(publicModel),
      });
    }

    if (pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify({ type: 'hello' })}\n\n`);
      SSE_CLIENTS.add(res);
      const keepAlive = setInterval(() => res.write(': ping\n\n'), 15_000);
      req.on('close', () => {
        clearInterval(keepAlive);
        SSE_CLIENTS.delete(res);
      });
      return;
    }

    // ---- sync --------------------------------------------------------------
    if (pathname === '/api/sync' && req.method === 'POST') {
      let remote;
      try {
        remote = await provider.listModels();
      } catch (err) {
        throw httpError(502, `provider sync failed: ${err.message}`);
      }
      const result = store.syncModels(
        remote.map((model) => model.id),
        provider.health().provider,
      );
      broadcast({ type: 'sync', added: result.added, total: result.total });
      return sendJson(res, 200, {
        ok: true,
        provider: startupProvider.provider,
        added: result.added,
        skipped: result.skipped,
        total: result.total,
        models: store.allModels().map(publicModel),
      });
    }

    // ---- single model ------------------------------------------------------
    const modelMatch = pathname.match(/^\/api\/models\/(.+?)(?:\/(run|blacklist|reset|review|cancel))?$/);
    if (modelMatch) {
      const id = decodeId(modelMatch[1]);
      const action = modelMatch[2] ?? null;
      const model = store.getModel(id);

      if (req.method === 'GET' && !action) {
        if (!model) return sendJson(res, 404, { error: 'unknown model' });
        return sendJson(res, 200, publicModel(model));
      }

      if (req.method === 'POST' && action === 'run') {
        if (!model) return sendJson(res, 404, { error: 'unknown model' });
        const body = await readBody(req);
        if (body.suites !== undefined && !Array.isArray(body.suites)) {
          throw httpError(400, 'suites must be an array');
        }
        const queued = runner.enqueue(id, { suites: body.suites });
        return sendJson(res, 202, { ok: true, ...queued });
      }

      if (req.method === 'POST' && action === 'blacklist') {
        if (!model) return sendJson(res, 404, { error: 'unknown model' });
        const body = await readBody(req);
        if (typeof body.blacklisted !== 'boolean') {
          throw httpError(400, 'blacklisted must be a boolean');
        }
        const updated = store.setBlacklist(id, body.blacklisted, body.reason ?? 'manual');
        if (body.blacklisted) runner.cancel(id);
        broadcast({ type: 'blacklist', id, blacklisted: updated.blacklisted });
        return sendJson(res, 200, { ok: true, model: publicModel(updated) });
      }

      if (req.method === 'POST' && action === 'cancel') {
        if (!model) return sendJson(res, 404, { error: 'unknown model' });
        const runnerState = runner.runnerStatus();
        if (runnerState.active?.model !== id && !runnerState.queued.includes(id)) {
          throw httpError(409, 'model is not running or queued');
        }
        runner.cancel(id);
        broadcast({ type: 'cancel', id });
        return sendJson(res, 202, { ok: true });
      }

      if (req.method === 'POST' && action === 'review') {
        if (!model) return sendJson(res, 404, { error: 'unknown model' });
        const body = await readBody(req);
        const humanSuites = runner.SUITES.filter((s) => s.humanReview).map((s) => s.id);
        if (!humanSuites.includes(body.suite)) {
          throw httpError(400, `suite must be one of: ${humanSuites.join(', ')}`);
        }
        const value = body.score;
        if (
          value !== null &&
          (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 10)
        ) {
          throw httpError(400, 'score must be a number between 0 and 10');
        }
        if (!model.results?.[body.suite]?.artifactUrl) {
          throw httpError(409, `suite "${body.suite}" has no generated output to score`);
        }
        store.setHumanScore(id, body.suite, value);
        const updated = runner.recompute(id);
        broadcast({ type: 'review', id, suite: body.suite, score: value });
        return sendJson(res, 200, { ok: true, model: publicModel(updated) });
      }

      if (req.method === 'POST' && action === 'reset') {
        if (!model) return sendJson(res, 404, { error: 'unknown model' });
        if (runner.runnerStatus().active?.model === id) {
          throw httpError(409, 'cannot reset while the model is running');
        }
        const updated = store.resetResults(id);
        broadcast({ type: 'reset', id });
        return sendJson(res, 200, { ok: true, model: publicModel(updated) });
      }
    }

    return sendJson(res, 404, { error: 'not found' });
  } catch (err) {
    const status = err.statusCode ?? (err.name === 'ProviderError' ? 502 : 500);
    return sendJson(res, status, { error: String(err.message ?? err) });
  }
});

server.listen(config.port, config.host, () => {
  const where = `http://${config.host}:${config.port}`;
  console.log(`BenchPanel listening on ${where}`);
  console.log(`provider: ${startupProvider.provider} (${startupProvider.baseUrl})`);
  console.log(`api key: ${startupProvider.hasKey ? 'loaded' : 'MISSING'}`);
});

export { server };
