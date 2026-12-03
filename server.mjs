/**
 * OrbitLock Daily — Standalone Zero-Dependency Node.js 22 Server
 * Serves the interactive HTML5 Canvas game + shared physics module + REST API.
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatRedditShareCard,
  generateDailyPuzzle,
  generatePracticeStage,
  normalizeDateStr,
  verifyRunReplay,
} from './lib/game-engine.mjs';
import { MemoryDailyStore, sanitizeUsername } from './lib/storage.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const ENGINE_FILE = path.join(__dirname, 'lib', 'game-engine.mjs');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export function createAppServer({ store = new MemoryDailyStore(), defaultDate = null } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = decodeURIComponent(urlObj.pathname);

      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        res.end();
        return;
      }

      // Health endpoint
      if (req.method === 'GET' && pathname === '/api/health') {
        const today = normalizeDateStr(defaultDate || undefined);
        sendJson(res, 200, {
          ok: true,
          service: 'orbitlock-daily',
          runtime: 'standalone-node',
          todayUtc: today,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      // Daily puzzle endpoint: GET /api/daily or GET /api/daily/:date
      if (req.method === 'GET' && (pathname === '/api/daily' || pathname.startsWith('/api/daily/'))) {
        const rawDate =
          pathname === '/api/daily'
            ? urlObj.searchParams.get('date') || defaultDate || undefined
            : pathname.slice('/api/daily/'.length);
        const date = normalizeDateStr(rawDate);
        const puzzle = generateDailyPuzzle(date);
        const leaderboard = await store.getLeaderboard(date, 12);
        const username = urlObj.searchParams.get('username');
        const profile = username ? await store.getProfile(username) : null;
        sendJson(res, 200, {
          puzzle,
          leaderboard,
          profile,
        });
        return;
      }

      // Practice Endless stage generator
      if (req.method === 'GET' && pathname === '/api/practice') {
        const seed = urlObj.searchParams.get('seed') || String(Date.now());
        const level = Math.max(1, Math.min(999, Number(urlObj.searchParams.get('level') || 1)));
        const stage = generatePracticeStage(seed, level);
        sendJson(res, 200, {
          mode: 'practice',
          stage,
        });
        return;
      }

      // Leaderboard endpoint: GET /api/leaderboard/:date
      if (req.method === 'GET' && pathname.startsWith('/api/leaderboard/')) {
        const rawDate = pathname.slice('/api/leaderboard/'.length);
        const date = normalizeDateStr(rawDate);
        const limit = Math.max(1, Math.min(50, Number(urlObj.searchParams.get('limit') || 15)));
        const entries = await store.getLeaderboard(date, limit);
        sendJson(res, 200, {
          date,
          entries,
        });
        return;
      }

      // Player profile / streak endpoint: GET /api/profile/:username
      if (req.method === 'GET' && pathname.startsWith('/api/profile/')) {
        const rawUser = pathname.slice('/api/profile/'.length);
        const profile = await store.getProfile(rawUser);
        sendJson(res, 200, { profile });
        return;
      }

      // Score submission with server-side physics replay verification: POST /api/score
      if (req.method === 'POST' && pathname === '/api/score') {
        const body = await readJsonBody(req);
        const date = normalizeDateStr(body.date || defaultDate || undefined);
        const username = sanitizeUsername(body.username || 'u/orbit_pilot');
        const verification = verifyRunReplay(date, body.shots);

        if (!verification.valid) {
          sendJson(res, 400, {
            verified: false,
            error: verification.reason,
          });
          return;
        }

        const recorded = await store.recordVerifiedRun({
          username,
          date,
          verifiedRun: verification,
        });

        const shareText = formatRedditShareCard({
          dayNumber: verification.dayNumber,
          date: verification.date,
          rank: verification.rank,
          rankStars: verification.rankStars,
          totalShots: verification.totalShots,
          totalPar: verification.totalPar,
          streak: recorded.profile.streak,
          stageBreakdown: verification.stageBreakdown,
          score: verification.score,
        });

        sendJson(res, 200, {
          verified: true,
          verification,
          entry: recorded.entry,
          profile: recorded.profile,
          position: recorded.position,
          leaderboard: recorded.leaderboard,
          shareText,
        });
        return;
      }

      // Serve shared pure physics module for browser Canvas client
      if (req.method === 'GET' && pathname === '/lib/game-engine.mjs') {
        const content = await fs.readFile(ENGINE_FILE);
        res.writeHead(200, { 'Content-Type': MIME_TYPES['.mjs'], 'Cache-Control': 'no-cache' });
        res.end(content);
        return;
      }

      // Serve static files from public/
      if (req.method === 'GET') {
        const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
        const filePath = path.join(PUBLIC_DIR, safePath);
        if (!filePath.startsWith(PUBLIC_DIR)) {
          sendJson(res, 403, { error: 'Forbidden' });
          return;
        }
        try {
          const stat = await fs.stat(filePath);
          if (stat.isFile()) {
            const ext = path.extname(filePath).toLowerCase();
            let content = await fs.readFile(filePath);
            if (safePath === 'index.html') {
              content = Buffer.from(
                content
                  .toString('utf8')
                  .replace(/<script\s+src="https:\/\/webview\.devvit\.net\/[^"]*"[^>]*><\/script>\s*/i, ''),
                'utf8'
              );
            }
            res.writeHead(200, {
              'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
              'Cache-Control': 'no-cache',
            });
            res.end(content);
            return;
          }
        } catch {
          // Fall through to 404
        }
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      sendJson(res, 500, { error: err?.message || 'Internal Server Error' });
    }
  });

  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const port = Number(process.env.PORT || 3196);
  const host = process.env.HOST || '127.0.0.1';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`OrbitLock Daily server listening on http://${host}:${port}`);
  });
}
