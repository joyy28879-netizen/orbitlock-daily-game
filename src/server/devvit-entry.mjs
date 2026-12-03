/**
 * OrbitLock Daily — Reddit Devvit Web Server Entrypoint (@devvit/web@0.15.6)
 *
 * Bundled via esbuild into `dist/server/index.cjs` (CommonJS, platform=node).
 * Uses real `@devvit/web/server` primitives (`createServer`, `getServerPort`,
 * `context`, `redis`, `reddit`) together with the deterministic physics verifier
 * (`lib/game-engine.mjs`) and Devvit Redis adapter (`lib/storage.mjs`).
 */

import { context, createServer, getServerPort, reddit, redis } from '@devvit/web/server';
import {
  formatRedditShareCard,
  generateDailyPuzzle,
  generatePracticeStage,
  normalizeDateStr,
  verifyRunReplay,
} from '../../lib/game-engine.mjs';
import { DevvitRedisStore, sanitizeUsername } from '../../lib/storage.mjs';

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.byteLength),
    'Cache-Control': 'no-store',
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

async function resolveCurrentUsername(redditClient, ctx, fallbackName) {
  if (ctx?.username) {
    return sanitizeUsername(ctx.username);
  }
  try {
    const fetched = await redditClient?.getCurrentUsername?.();
    if (fetched) return sanitizeUsername(fetched);
  } catch {
    // Logged-out viewer or local smoke environment
  }
  return sanitizeUsername(fallbackName || 'u/orbit_pilot');
}

function buildDailyPostOptions(subredditName, puzzle) {
  return {
    subredditName,
    title: `🪐 OrbitLock Daily #${puzzle.dayNumber} (${puzzle.date}) — Can you beat Par ${puzzle.totalPar}?`,
    postData: {
      date: puzzle.date,
      dayNumber: puzzle.dayNumber,
    },
    textFallback: {
      text: `Play OrbitLock Daily #${puzzle.dayNumber} (${puzzle.date}) in new Reddit or the Reddit app — beat Par ${puzzle.totalPar} across 3 orbital slingshot sectors.`,
    },
  };
}

/**
 * Creates the Devvit Web HTTP request handler with injectable runtime bindings
 * so unit tests can verify every endpoint against mock Redis/Reddit clients
 * while production runs directly against `@devvit/web/server`.
 */
export function createDevvitHandler({
  getContext = () => context,
  redisClient = redis,
  redditClient = reddit,
  defaultDate = undefined,
} = {}) {
  const store = new DevvitRedisStore(redisClient);

  return async function handleRequest(req, res) {
    try {
      const ctx = getContext();
      const urlObj = new URL(req.url || '/', `http://${req.headers?.host || 'webbit.local'}`);
      const pathname = decodeURIComponent(urlObj.pathname);

      // GET /api/health
      if (req.method === 'GET' && pathname === '/api/health') {
        const todayUtc = normalizeDateStr(defaultDate);
        sendJson(res, 200, {
          ok: true,
          service: 'orbitlock-daily',
          runtime: 'devvit-web',
          todayUtc,
          subredditName: ctx?.subredditName || null,
          postId: ctx?.postId || null,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      // GET /api/daily or GET /api/daily/:date
      if (req.method === 'GET' && (pathname === '/api/daily' || pathname.startsWith('/api/daily/'))) {
        const postDate =
          typeof ctx?.postData?.date === 'string' && ctx.postData.date ? ctx.postData.date : undefined;
        const rawDate =
          pathname === '/api/daily'
            ? urlObj.searchParams.get('date') || postDate || defaultDate
            : pathname.slice('/api/daily/'.length);
        const date = normalizeDateStr(rawDate);
        const puzzle = generateDailyPuzzle(date);
        const leaderboard = await store.getLeaderboard(date, 12);
        const redditUser = await resolveCurrentUsername(
          redditClient,
          ctx,
          urlObj.searchParams.get('username')
        );
        const profile = await store.getProfile(redditUser);
        sendJson(res, 200, {
          puzzle,
          leaderboard,
          profile,
          redditUser,
        });
        return;
      }

      // GET /api/practice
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

      // GET /api/leaderboard/:date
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

      // GET /api/profile/:username
      if (req.method === 'GET' && pathname.startsWith('/api/profile/')) {
        const rawUser = pathname.slice('/api/profile/'.length);
        const profile = await store.getProfile(rawUser);
        sendJson(res, 200, { profile });
        return;
      }

      // POST /api/score — deterministic physics replay verification + Redis persistence + optional Reddit comment
      if (req.method === 'POST' && pathname === '/api/score') {
        const body = await readJsonBody(req);
        const date = normalizeDateStr(body.date || defaultDate);
        const username = await resolveCurrentUsername(redditClient, ctx, body.username);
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

        let commentId = null;
        if (body.postComment && ctx?.postId && redditClient?.submitComment) {
          try {
            const comment = await redditClient.submitComment({
              id: ctx.postId,
              text: shareText,
            });
            commentId = comment?.id || null;
          } catch (commentErr) {
            console.error('Optional reddit.submitComment failed:', commentErr);
          }
        }

        sendJson(res, 200, {
          verified: true,
          verification,
          entry: recorded.entry,
          profile: recorded.profile,
          position: recorded.position,
          leaderboard: recorded.leaderboard,
          shareText,
          commentId,
        });
        return;
      }

      // POST /internal/on-app-install — auto-create initial OrbitLock Daily Interactive Post
      if (req.method === 'POST' && pathname === '/internal/on-app-install') {
        await readJsonBody(req).catch(() => ({}));
        const subredditName = ctx?.subredditName;
        if (!subredditName) {
          sendJson(res, 400, {
            status: 'error',
            message: 'subredditName is required in Devvit context',
          });
          return;
        }
        const today = normalizeDateStr(defaultDate);
        const puzzle = generateDailyPuzzle(today);
        const post = await redditClient.submitCustomPost(buildDailyPostOptions(subredditName, puzzle));
        sendJson(res, 200, {
          status: 'success',
          message: `Created OrbitLock Daily #${puzzle.dayNumber} post in r/${subredditName}`,
          postId: post.id,
        });
        return;
      }

      // POST /internal/menu/post-create — moderator menu action to publish today's daily post
      if (req.method === 'POST' && pathname === '/internal/menu/post-create') {
        await readJsonBody(req).catch(() => ({}));
        const subredditName = ctx?.subredditName;
        if (!subredditName) {
          sendJson(res, 400, {
            status: 'error',
            message: 'subredditName is required in Devvit context',
          });
          return;
        }
        const today = normalizeDateStr(defaultDate);
        const puzzle = generateDailyPuzzle(today);
        const post = await redditClient.submitCustomPost(buildDailyPostOptions(subredditName, puzzle));
        const shortId = String(post.id || '').replace(/^t3_/, '');
        const navigateTo =
          post.url || `https://www.reddit.com/r/${subredditName}/comments/${shortId}`;
        sendJson(res, 200, {
          navigateTo,
          showToast: {
            text: `Published OrbitLock Daily #${puzzle.dayNumber}!`,
            appearance: 'success',
          },
        });
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      console.error('OrbitLock Devvit server error:', err);
      sendJson(res, 500, { error: err?.message || 'Internal Server Error' });
    }
  };
}

export const handler = createDevvitHandler();
export const server = createServer(handler);

if (process.env.ORBITLOCK_DEVVIT_NO_LISTEN !== '1') {
  const port = getServerPort();
  server.on('error', (err) => {
    console.error(`OrbitLock Devvit server error on port ${port}:`, err);
  });
  server.listen(port);
}
