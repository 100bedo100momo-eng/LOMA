#!/usr/bin/env node
/**
 * LOMA local raw print bridge — runs on the printer laptop only.
 *
 *   node scripts/print-bridge.mjs --printer "Xprinter XP-365B"
 *
 * No admin rights, no cloud service. The app POSTs a raw TSPL/ZPL command
 * (base64) and the bridge writes it to the Windows spooler through winspool.
 * On dev machines without Windows it writes .bin files (--dry-run) so the
 * command stream can still be inspected.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
function arg(name, fallback = undefined) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
function many(name) {
  const out = [];
  args.forEach((a, i) => {
    if (a === `--${name}` && args[i + 1]) out.push(args[i + 1]);
  });
  return out;
}

const PORT = Math.max(1024, Number(arg('port', '17801')) || 17801);
const DEFAULT_PRINTER = String(arg('printer', process.env.LOMA_PRINTER || '')).trim();
const DRY_RUN = args.includes('--dry-run') || process.platform !== 'win32';
const TOKEN = String(arg('token', process.env.LOMA_BRIDGE_TOKEN || crypto.randomBytes(16).toString('hex')));
const ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'https://loma-flax.vercel.app',
  'https://loma-body-75a1.vercel.app',
  ...many('origin'),
]);
const VERSION = '1.0.0';
const MAX_BODY = 12 * 1024 * 1024;
const jobs = [];
const outDir = path.join(process.cwd(), 'print-jobs');

function log(...parts) {
  console.log(`[${new Date().toISOString()}]`, ...parts);
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && !ORIGINS.has(origin)) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: `origin not allowed: ${origin}` }));
    return false;
  }
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Loma-Bridge-Token');
  res.setHeader('Access-Control-Max-Age', '600');
  return true;
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function appendLogFile(line) {
  try {
    const dir = path.join(os.homedir(), '.loma-print-bridge');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'jobs.log'), `${line}\n`, 'utf8');
  } catch {
    // logging must never break printing
  }
}

function printRaw(printerName, bytes) {
  const id = crypto.randomUUID();
  const tmp = path.join(os.tmpdir(), `loma-${id}.bin`);
  fs.writeFileSync(tmp, bytes);
  try {
    if (DRY_RUN) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.copyFileSync(tmp, path.join(outDir, `loma-${id}.bin`));
      return { result: 'dry-run', detail: `saved print-jobs/loma-${id}.bin` };
    }
    const ps1 = path.join(process.cwd(), 'scripts', 'raw-print.ps1');
    const result = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-PrinterName', printerName, '-FilePath', tmp],
      { timeout: 20000, windowsHide: true, encoding: 'utf8' }
    );
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error((result.stderr || result.stdout || `exit ${result.status}`).trim());
    }
    return { result: 'ok', detail: (result.stdout || '').trim() };
  } finally {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
  }
}

const server = http.createServer(async (req, res) => {
  if (!cors(req, res)) return;
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (req.method === 'GET' && url.pathname === '/health') {
    json(res, 200, {
      ok: true,
      printer: DEFAULT_PRINTER || '(not configured)',
      platform: `${process.platform} ${DRY_RUN ? 'dry-run' : 'winspool'}`,
      version: VERSION,
    });
    return;
  }

  const supplied = req.headers['x-loma-bridge-token'];
  if (!supplied || !safeEqual(supplied, TOKEN)) {
    json(res, 401, { error: 'invalid bridge token' });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/jobs') {
    json(res, 200, { jobs });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/jobs') {
    let body;
    try {
      body = await readBody(req);
    } catch (e) {
      json(res, 400, { error: e.message });
      return;
    }
    const printerName = String(body.printerName || DEFAULT_PRINTER || '').trim();
    const language = body.language === 'zpl' ? 'zpl' : body.language === 'tspl' ? 'tspl' : '';
    if (!printerName) {
      json(res, 400, { error: 'printerName is required' });
      return;
    }
    if (!language) {
      json(res, 400, { error: 'language must be tspl or zpl' });
      return;
    }
    if (typeof body.dataBase64 !== 'string' || !body.dataBase64) {
      json(res, 400, { error: 'dataBase64 is required' });
      return;
    }
    const bytes = Buffer.from(body.dataBase64, 'base64');
    if (!bytes.length || bytes.length > MAX_BODY) {
      json(res, 400, { error: 'invalid command size' });
      return;
    }
    const job = {
      id: crypto.randomUUID(),
      at: Date.now(),
      printer: printerName,
      language,
      bytes: bytes.length,
    };
    try {
      const outcome = printRaw(printerName, bytes);
      Object.assign(job, outcome);
      jobs.unshift(job);
      if (jobs.length > 100) jobs.length = 100;
      log(`job ${job.id} ${language} ${bytes.length}B -> ${printerName}: ${outcome.result}`);
      appendLogFile(JSON.stringify(job));
      json(res, 200, { job });
    } catch (e) {
      Object.assign(job, { result: 'error', detail: e.message });
      jobs.unshift(job);
      log(`job ${job.id} ERROR: ${e.message}`);
      appendLogFile(JSON.stringify(job));
      json(res, 500, { error: e.message, job });
    }
    return;
  }

  json(res, 404, { error: 'not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  log(`LOMA print bridge ${VERSION} listening on http://127.0.0.1:${PORT}`);
  log(`printer: ${DEFAULT_PRINTER || '(app sends printer name)'} · mode: ${DRY_RUN ? 'DRY RUN' : 'winspool'}`);
  log(`bridge token: ${TOKEN}`);
  log(`allowed origins: ${[...ORIGINS].join(', ')}`);
});

process.on('SIGINT', () => {
  log('stopping');
  server.close(() => process.exit(0));
});
