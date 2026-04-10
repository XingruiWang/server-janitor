#!/usr/bin/env node
import 'dotenv/config';
import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { promises as fs } from 'fs';
import { runScanAgent } from './claude-agent.js';
import { isAllowed } from './fs-tools.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// CLI arg parsing for npx / global install usage
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--port=')) process.env.PORT = arg.split('=')[1];
  if (arg.startsWith('--allowed-paths=')) process.env.ALLOWED_PATHS = arg.split('=')[1];
  if (arg === '--help' || arg === '-h') {
    console.log(`
  SERVER JANITOR — Claude AI Cleanup Agent

  Usage:
    server-janitor [options]
    npx server-janitor [options]

  Options:
    --port=<number>           Port to listen on (default: 3000)
    --allowed-paths=<paths>   Comma-separated allowed scan paths
                              (default: /tmp,/var/log,/var/cache)

  Environment:
    ANTHROPIC_API_KEY         Required. Your Anthropic API key.
    ALLOWED_PATHS             Comma-separated allowed scan paths.
    PORT                      Port to listen on.

  Example:
    ANTHROPIC_API_KEY=sk-ant-xxx npx server-janitor --port=8080
`);
    process.exit(0);
  }
}

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);

app.use(express.json({ limit: '1mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    version: '1.0.0',
    allowed_paths: (process.env.ALLOWED_PATHS || '/tmp,/var/log,/var/cache').split(','),
    api_key_set: !!process.env.ANTHROPIC_API_KEY,
  });
});

// Scan endpoint — SSE streaming
app.post('/api/scan', async (req, res) => {
  const { directories, rules } = req.body;

  if (!directories || !directories.trim()) {
    return res.status(400).json({ error: 'directories is required' });
  }

  if (!process.env.ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: 'ANTHROPIC_API_KEY is not set on the server' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // disable nginx buffering
  res.flushHeaders();

  const send = (data) => {
    try {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    } catch {
      // client disconnected
    }
  };

  try {
    for await (const event of runScanAgent({ directories: directories.trim(), rules })) {
      send(event);
      if (event.type === 'done' || event.type === 'error') break;
    }
  } catch (e) {
    send({ type: 'error', message: e.message });
  }

  res.end();
});

// Clean endpoint — execute confirmed deletions
app.post('/api/clean', async (req, res) => {
  const { paths } = req.body;

  if (!Array.isArray(paths) || paths.length === 0) {
    return res.status(400).json({ error: 'paths must be a non-empty array' });
  }

  const results = [];
  for (const filePath of paths) {
    if (typeof filePath !== 'string') {
      results.push({ path: String(filePath), success: false, error: 'Invalid path' });
      continue;
    }
    if (!isAllowed(filePath)) {
      results.push({ path: filePath, success: false, error: 'Path not in ALLOWED_PATHS' });
      continue;
    }
    try {
      await fs.unlink(filePath);
      results.push({ path: filePath, success: true });
    } catch (e) {
      results.push({ path: filePath, success: false, error: e.message });
    }
  }

  const deleted = results.filter(r => r.success).length;
  res.json({ results, deleted, failed: results.length - deleted });
});

// Serve Vite production build
const distPath = join(__dirname, '../dist');
app.use(express.static(distPath));
app.get('*', (_req, res) => {
  res.sendFile(join(distPath, 'index.html'), (err) => {
    if (err) res.status(404).send('Build not found. Run: npm run build');
  });
});

app.listen(PORT, () => {
  const allowed = process.env.ALLOWED_PATHS || '/tmp,/var/log,/var/cache';
  console.log('');
  console.log('  ┌─────────────────────────────────────────┐');
  console.log('  │  SERVER JANITOR  ◈  Claude AI Agent     │');
  console.log('  └─────────────────────────────────────────┘');
  console.log(`  ► http://localhost:${PORT}`);
  console.log(`  ► Allowed paths: ${allowed}`);
  if (!process.env.ANTHROPIC_API_KEY) {
    console.log('  ⚠  ANTHROPIC_API_KEY is not set!');
  }
  console.log('');
});
