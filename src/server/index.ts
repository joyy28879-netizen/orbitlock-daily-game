/**
 * OrbitLock Daily — Reddit Devvit Web Server Entry
 * Connects the shared deterministic orbital physics verifier (`lib/game-engine.mjs`)
 * and Devvit Redis leaderboard/streak adapter (`lib/storage.mjs`) to Reddit Interactive Posts.
 *
 * Deploy with: `npx devvit upload` or test live in a subreddit via `npx devvit playtest`
 */

import {
  formatRedditShareCard,
  generateDailyPuzzle,
  generatePracticeStage,
  normalizeDateStr,
  verifyRunReplay,
} from '../../lib/game-engine.mjs';
import { DevvitRedisStore, MemoryDailyStore, sanitizeUsername } from '../../lib/storage.mjs';

interface DevvitRedisLike {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<string>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hSet(key: string, values: Record<string, string>): Promise<number>;
  zAdd(key: string, ...members: Array<{ member: string; score: number }>): Promise<number>;
  zRange(
    key: string,
    start: number,
    stop: number,
    options?: { by?: 'rank' | 'score'; reverse?: boolean }
  ): Promise<Array<{ member: string; score: number }>>;
}

interface DevvitContextLike {
  redis?: DevvitRedisLike;
  postId?: string;
  subredditName?: string;
  reddit?: {
    getCurrentUsername(): Promise<string | undefined>;
    submitComment(opts: { id: string; text: string }): Promise<{ id: string }>;
    submitCustomPost(opts: {
      subredditName: string;
      title: string;
      splash?: { appDisplayName: string; buttonLabel: string };
    }): Promise<{ id: string }>;
  };
}

const fallbackStore = new MemoryDailyStore();

function resolveStore(ctx?: DevvitContextLike) {
  return ctx?.redis ? new DevvitRedisStore(ctx.redis) : fallbackStore;
}

/**
 * Framework-agnostic request handler wired to Devvit Web (`createServer` / Express / Fetch).
 */
export async function handleDevvitRequest(
  request: Request,
  ctx?: DevvitContextLike
): Promise<Response> {
  const url = new URL(request.url);
  const store = resolveStore(ctx);
  const currentUsername = sanitizeUsername(
    (await ctx?.reddit?.getCurrentUsername?.().catch(() => undefined)) ||
      url.searchParams.get('username') ||
      'u/redditor'
  );

  if (request.method === 'GET' && url.pathname.startsWith('/api/daily')) {
    const rawDate =
      url.pathname === '/api/daily'
        ? url.searchParams.get('date') || undefined
        : url.pathname.slice('/api/daily/'.length);
    const date = normalizeDateStr(rawDate);
    const puzzle = generateDailyPuzzle(date);
    const leaderboard = await store.getLeaderboard(date, 12);
    const profile = await store.getProfile(currentUsername);
    return Response.json({ puzzle, leaderboard, profile, redditUser: currentUsername });
  }

  if (request.method === 'GET' && url.pathname === '/api/practice') {
    const seed = url.searchParams.get('seed') || String(Date.now());
    const level = Math.max(1, Number(url.searchParams.get('level') || 1));
    return Response.json({ mode: 'practice', stage: generatePracticeStage(seed, level) });
  }

  if (request.method === 'GET' && url.pathname.startsWith('/api/leaderboard/')) {
    const date = normalizeDateStr(url.pathname.slice('/api/leaderboard/'.length));
    const entries = await store.getLeaderboard(date, 15);
    return Response.json({ date, entries });
  }

  if (request.method === 'POST' && url.pathname === '/api/score') {
    const body = (await request.json()) as {
      date?: string;
      username?: string;
      shots: Array<Array<{ angle: number; power: number }>>;
      postComment?: boolean;
    };
    const date = normalizeDateStr(body.date);
    const username = sanitizeUsername(body.username || currentUsername);
    const verification = verifyRunReplay(date, body.shots);

    if (!verification.valid) {
      return Response.json({ verified: false, error: verification.reason }, { status: 400 });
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

    // Optional native Reddit comment post when invoked inside an Interactive Post
    let commentId: string | null = null;
    if (body.postComment && ctx?.reddit && ctx.postId) {
      const created = await ctx.reddit.submitComment({
        id: ctx.postId,
        text: shareText,
      });
      commentId = created.id;
    }

    return Response.json({
      verified: true,
      verification,
      entry: recorded.entry,
      profile: recorded.profile,
      position: recorded.position,
      leaderboard: recorded.leaderboard,
      shareText,
      commentId,
    });
  }

  if (request.method === 'POST' && url.pathname === '/internal/menu/post-create') {
    const today = normalizeDateStr(undefined);
    const puzzle = generateDailyPuzzle(today);
    if (ctx?.reddit && ctx.subredditName) {
      const post = await ctx.reddit.submitCustomPost({
        subredditName: ctx.subredditName,
        title: `🪐 OrbitLock Daily #${puzzle.dayNumber} (${puzzle.date}) — Can you beat Par ${puzzle.totalPar}?`,
        splash: {
          appDisplayName: 'OrbitLock Daily',
          buttonLabel: 'Launch Probe',
        },
      });
      return Response.json({ navigateTo: `https://reddit.com/r/${ctx.subredditName}/comments/${post.id}` });
    }
    return Response.json({ ok: true, title: `OrbitLock Daily #${puzzle.dayNumber}` });
  }

  return Response.json({ error: 'Not Found' }, { status: 404 });
}
