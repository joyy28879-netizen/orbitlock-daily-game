import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseAppConfig } from '@devvit/shared-types/schemas/config-file.v1.js';
import {
  calculateRunRating,
  findSolutionsForStage,
  formatRedditShareCard,
  generateDailyPuzzle,
  generatePracticeStage,
  getDayNumber,
  mulberry32,
  simulateShot,
  verifyRunReplay,
} from '../lib/game-engine.mjs';
import { DevvitRedisStore, MemoryDailyStore } from '../lib/storage.mjs';
import { createAppServer } from '../server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

test('1. Mulberry32 PRNG and daily UTC seed produce identical puzzles deterministically', () => {
  const rngA = mulberry32(123456789);
  const rngB = mulberry32(123456789);
  for (let i = 0; i < 20; i += 1) {
    assert.equal(rngA(), rngB());
  }

  const p1 = generateDailyPuzzle('2026-12-03');
  const p2 = generateDailyPuzzle('2026-12-03');
  assert.deepEqual(p1, p2);
  assert.equal(p1.dayNumber, 337);
  assert.equal(p1.stages.length, 3);
  assert.equal(p1.totalPar, 5);
});

test('2. Different UTC dates generate distinct daily puzzles and monotonically increasing day numbers', () => {
  const d1 = generateDailyPuzzle('2026-12-03');
  const d2 = generateDailyPuzzle('2026-12-04');
  assert.equal(getDayNumber('2026-12-03'), 337);
  assert.equal(getDayNumber('2026-12-04'), 338);
  assert.notEqual(d1.seed, d2.seed);
  assert.notDeepEqual(d1.stages[0].planets, d2.stages[0].planets);
});

test('3. All 3 stages across 5 consecutive UTC dates are mathematically verified solvable', () => {
  const dates = ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'];
  for (const date of dates) {
    const puzzle = generateDailyPuzzle(date);
    assert.equal(puzzle.stages.length, 3);
    for (const stage of puzzle.stages) {
      const sols = findSolutionsForStage(stage, 3);
      assert.ok(
        sols.length >= 2,
        `Expected >= 2 solutions for ${date} stage ${stage.index}, got ${sols.length}`
      );
      const replay = simulateShot(stage, sols[0]);
      assert.equal(replay.hit, true);
      assert.equal(replay.status, 'locked');
    }
  }
});

test('4. Gravitational well bends probe trajectory accurately toward planet mass', () => {
  const stageWithGravity = {
    launcher: { x: 100, y: 270, radius: 22 },
    beacon: { x: 850, y: 480, radius: 18 },
    planets: [{ id: 'p1', x: 450, y: 120, radius: 32, mass: 4200000 }],
    asteroids: [],
    portal: null,
    star: null,
  };
  const stageZeroGravity = {
    ...stageWithGravity,
    planets: [],
  };

  const shot = { angle: 0, power: 0.65 };
  const simG = simulateShot(stageWithGravity, shot, { recordTrail: true, trailStride: 1 });
  const sim0 = simulateShot(stageZeroGravity, shot, { recordTrail: true, trailStride: 1 });

  // Planet is above y=270 (at y=120), so probe must curve upward (smaller y) vs flat flight
  const midG = simG.trail[Math.min(50, simG.trail.length - 1)];
  const mid0 = sim0.trail[Math.min(50, sim0.trail.length - 1)];
  assert.ok(midG.y < mid0.y - 12, `Expected gravity bend upward: ${midG.y} vs ${mid0.y}`);
});

test('5. Wormhole portal teleports probe from entry to exit with boost', () => {
  const stage = {
    launcher: { x: 100, y: 270, radius: 22 },
    beacon: { x: 760, y: 150, radius: 24 },
    planets: [],
    asteroids: [],
    portal: {
      id: 'w1',
      color: '#22d3ee',
      entry: { x: 260, y: 270, radius: 24, ampY: 0, freq: 0, phase: 0 },
      exit: { x: 600, y: 150, radius: 24, ampY: 0, freq: 0, phase: 0 },
    },
    star: null,
  };

  const sim = simulateShot(stage, { angle: 0, power: 0.6 });
  assert.equal(sim.usedPortal, true);
  assert.equal(sim.hit, true);
  assert.equal(sim.status, 'locked');
});

test('6. Planet and asteroid collision checks terminate flight with exact crash status', () => {
  const planetStage = {
    launcher: { x: 100, y: 270, radius: 22 },
    beacon: { x: 780, y: 270, radius: 20 },
    planets: [{ id: 'p1', x: 300, y: 270, radius: 36, mass: 2000000 }],
    asteroids: [],
    portal: null,
    star: null,
  };
  const resP = simulateShot(planetStage, { angle: 0, power: 0.8 });
  assert.equal(resP.hit, false);
  assert.equal(resP.status, 'crashed_planet');

  const astStage = {
    launcher: { x: 100, y: 270, radius: 22 },
    beacon: { x: 780, y: 270, radius: 20 },
    planets: [],
    asteroids: [{ id: 'a1', x: 280, y: 270, radius: 25 }],
    portal: null,
    star: null,
  };
  const resA = simulateShot(astStage, { angle: 0, power: 0.8 });
  assert.equal(resA.hit, false);
  assert.equal(resA.status, 'crashed_asteroid');
});

test('7. Par rating system computes S, A, B, and C tiers and bonus star scores correctly', () => {
  const sRank = calculateRunRating(4, 5, 2, 300);
  const aRank = calculateRunRating(5, 5, 1, 300);
  const bRank = calculateRunRating(6, 5, 0, 300);
  const cRank = calculateRunRating(9, 5, 0, 300);

  assert.equal(sRank.rank, 'S');
  assert.equal(sRank.rankStars, 3);
  assert.equal(aRank.rank, 'A');
  assert.equal(aRank.rankStars, 2);
  assert.equal(bRank.rank, 'B');
  assert.equal(cRank.rank, 'C');
  assert.ok(sRank.score > aRank.score && aRank.score > bRank.score && bRank.score > cRank.score);
});

test('8. Anti-cheat verifyRunReplay accepts legitimate 3-stage verified solutions', () => {
  const date = '2026-12-03';
  const puzzle = generateDailyPuzzle(date);
  const shots = puzzle.stages.map((s) => {
    const sol = findSolutionsForStage(s, 1)[0];
    return [{ angle: sol.angle, power: sol.power }];
  });

  const result = verifyRunReplay(date, shots);
  assert.equal(result.valid, true);
  assert.equal(result.totalShots, 3);
  assert.equal(result.rank, 'S');
  assert.equal(result.dayNumber, 337);
  assert.equal(result.stageBreakdown.length, 3);
});

test('9. Anti-cheat verifyRunReplay rejects spoofed or non-locking shots', () => {
  const date = '2026-12-03';
  // Deliberately launch straight backward (-PI) so it misses beacon
  const spoofed = [
    [{ angle: Math.PI, power: 0.9 }],
    [{ angle: Math.PI, power: 0.9 }],
    [{ angle: Math.PI, power: 0.9 }],
  ];
  const result = verifyRunReplay(date, spoofed);
  assert.equal(result.valid, false);
  assert.match(result.reason, /did not lock onto beacon/i);
});

test('10. Anti-cheat verifyRunReplay rejects malformed payloads and invalid power bounds', () => {
  assert.equal(verifyRunReplay('2026-12-03', []).valid, false);
  assert.equal(
    verifyRunReplay('2026-12-03', [
      [{ angle: 0, power: 5.0 }],
      [{ angle: 0, power: 0.5 }],
      [{ angle: 0, power: 0.5 }],
    ]).valid,
    false
  );
  assert.equal(
    verifyRunReplay('2026-12-03', [
      [{ angle: Number.NaN, power: 0.5 }],
      [{ angle: 0, power: 0.5 }],
      [{ angle: 0, power: 0.5 }],
    ]).valid,
    false
  );
});

test('11. Reddit share-card formatter outputs compact copy-pasteable comment block', () => {
  const text = formatRedditShareCard({
    dayNumber: 337,
    date: '2026-12-03',
    rank: 'S',
    rankStars: 3,
    totalShots: 4,
    totalPar: 5,
    streak: 5,
    score: 1215,
    stageBreakdown: [
      { shots: 1, par: 1, collectedStar: true },
      { shots: 2, par: 2, collectedStar: false },
      { shots: 1, par: 2, collectedStar: true },
    ],
  });

  assert.match(text, /🪐 OrbitLock Daily #337 \(2026-12-03\)/);
  assert.match(text, /⭐⭐⭐ S-Rank \| 4\/5 Shots \| 🔥 Streak: 5/);
  assert.match(text, /🌟🟢🌟/);
  assert.match(text, /Can you beat my orbit\?/);
});

test('12. MemoryDailyStore sorts leaderboard descending by score and increments consecutive daily streak', async () => {
  const store = new MemoryDailyStore();

  const day1Puzzle = generateDailyPuzzle('2026-12-02');
  const day1Shots = day1Puzzle.stages.map((s) => [findSolutionsForStage(s, 1)[0]]);
  const v1 = verifyRunReplay('2026-12-02', day1Shots);
  const r1 = await store.recordVerifiedRun({ username: 'joyy28879', date: '2026-12-02', verifiedRun: v1 });
  assert.equal(r1.profile.streak, 1);

  const day2Puzzle = generateDailyPuzzle('2026-12-03');
  const day2Shots = day2Puzzle.stages.map((s) => [findSolutionsForStage(s, 1)[0]]);
  const v2 = verifyRunReplay('2026-12-03', day2Shots);
  const r2 = await store.recordVerifiedRun({ username: 'joyy28879', date: '2026-12-03', verifiedRun: v2 });
  assert.equal(r2.profile.streak, 2);
  assert.equal(r2.profile.bestStreak, 2);

  const lb = await store.getLeaderboard('2026-12-03', 15);
  for (let i = 1; i < lb.length; i += 1) {
    assert.ok(lb[i - 1].score >= lb[i].score, 'Leaderboard must be sorted descending by score');
  }
});

test('13. DevvitRedisStore integrates cleanly with Devvit Redis zAdd/zRange/hSet/hGetAll primitives', async () => {
  const kv = new Map();
  const hashes = new Map();
  const zsets = new Map();

  const mockRedis = {
    async get(k) { return kv.get(k); },
    async set(k, v) { kv.set(k, v); return 'OK'; },
    async hGetAll(k) { return hashes.get(k) || {}; },
    async hSet(k, obj) { hashes.set(k, { ...(hashes.get(k) || {}), ...obj }); return Object.keys(obj).length; },
    async zAdd(k, item) {
      if (!zsets.has(k)) zsets.set(k, new Map());
      zsets.get(k).set(item.member, item.score);
      return 1;
    },
    async zRange(k, start, stop, opts = {}) {
      const m = zsets.get(k) || new Map();
      const arr = Array.from(m.entries()).map(([member, score]) => ({ member, score }));
      arr.sort((a, b) => (opts.reverse ? b.score - a.score : a.score - b.score));
      return arr.slice(start, stop + 1);
    },
  };

  const redisStore = new DevvitRedisStore(mockRedis);
  const puzzle = generateDailyPuzzle('2026-12-03');
  const shots = puzzle.stages.map((s) => [findSolutionsForStage(s, 1)[0]]);
  const verified = verifyRunReplay('2026-12-03', shots);

  const res = await redisStore.recordVerifiedRun({
    username: 'u/devvit_tester',
    date: '2026-12-03',
    verifiedRun: verified,
  });
  assert.equal(res.position, 1);
  assert.equal(res.profile.streak, 1);
  assert.equal(res.leaderboard.length, 1);
  assert.equal(res.leaderboard[0].username, 'u/devvit_tester');
});

test('14. Practice Endless generator produces valid solvable practice sectors', () => {
  const st = generatePracticeStage('reddit-practice-42', 3);
  assert.equal(st.levelNumber, 3);
  assert.match(st.title, /Practice Sector #3/);
  const sols = findSolutionsForStage(st, 2);
  assert.ok(sols.length >= 2);
});

test('15. HTTP API endpoints serve daily puzzle, verify real scores, reject spoofed runs, and serve UI', async (t) => {
  const server = createAppServer({ defaultDate: '2026-12-03' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  // Health check
  const healthRes = await fetch(`${base}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);

  // Daily puzzle fetch
  const dailyRes = await fetch(`${base}/api/daily/2026-12-03`);
  assert.equal(dailyRes.status, 200);
  const daily = await dailyRes.json();
  assert.equal(daily.puzzle.dayNumber, 337);
  assert.equal(daily.puzzle.stages.length, 3);

  // Reject spoofed score
  const badRes = await fetch(`${base}/api/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      date: '2026-12-03',
      username: 'u/cheater',
      shots: [[{ angle: Math.PI, power: 0.9 }], [{ angle: 0, power: 0.1 }], [{ angle: 0, power: 0.1 }]],
    }),
  });
  assert.equal(badRes.status, 400);
  const badJson = await badRes.json();
  assert.equal(badJson.verified, false);

  // Accept verified physics replay score
  const realShots = daily.puzzle.stages.map((s) => [findSolutionsForStage(s, 1)[0]]);
  const okRes = await fetch(`${base}/api/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      date: '2026-12-03',
      username: 'u/joyy28879',
      shots: realShots,
    }),
  });
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.verified, true);
  assert.equal(okJson.verification.rank, 'S');
  assert.match(okJson.shareText, /OrbitLock Daily #337/);

  // Leaderboard reflects verified submission
  const lbRes = await fetch(`${base}/api/leaderboard/2026-12-03`);
  assert.equal(lbRes.status, 200);
  const lb = await lbRes.json();
  assert.ok(lb.entries.some((e) => e.username === 'u/joyy28879'));

  // Static HTML + shared engine module
  const htmlRes = await fetch(`${base}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.match(html, /ORBITLOCK/);

  const engineRes = await fetch(`${base}/lib/game-engine.mjs`);
  assert.equal(engineRes.status, 200);
});

test('16. devvit.json passes official @devvit/shared-types v1 schema and public/ is self-contained', () => {
  const rawConfig = fs.readFileSync(path.join(ROOT_DIR, 'devvit.json'), 'utf8');
  const parsed = parseAppConfig(rawConfig, false);
  assert.equal(parsed.name, 'orbitlock-daily');
  assert.equal(parsed.post?.dir, 'public');
  assert.equal(parsed.post?.entrypoints?.default?.entry, 'index.html');
  assert.equal(parsed.server?.dir, 'dist/server');
  assert.equal(parsed.server?.entry, 'index.cjs');
  assert.equal(parsed.triggers?.onAppInstall, '/internal/on-app-install');
  assert.equal(parsed.menu?.items?.[0]?.endpoint, '/internal/menu/post-create');

  const srcEngine = fs.readFileSync(path.join(ROOT_DIR, 'lib', 'game-engine.mjs'), 'utf8');
  const pubEngine = fs.readFileSync(path.join(ROOT_DIR, 'public', 'lib', 'game-engine.mjs'), 'utf8');
  assert.equal(pubEngine, srcEngine, 'public/lib/game-engine.mjs must match lib/game-engine.mjs');

  const bundlePath = path.join(ROOT_DIR, 'dist', 'server', 'index.cjs');
  assert.ok(fs.existsSync(bundlePath), 'dist/server/index.cjs must be built before testing');
  assert.ok(fs.statSync(bundlePath).size > 1000, 'dist/server/index.cjs must be non-empty');
});

test('17. Compiled Devvit Web CJS bundle (dist/server/index.cjs) serves all /api/* and /internal/* routes', async (t) => {
  const prevNoListen = process.env.ORBITLOCK_DEVVIT_NO_LISTEN;
  process.env.ORBITLOCK_DEVVIT_NO_LISTEN = '1';
  t.after(() => {
    if (prevNoListen === undefined) delete process.env.ORBITLOCK_DEVVIT_NO_LISTEN;
    else process.env.ORBITLOCK_DEVVIT_NO_LISTEN = prevNoListen;
  });

  const require = createRequire(import.meta.url);
  const bundlePath = path.join(ROOT_DIR, 'dist', 'server', 'index.cjs');
  delete require.cache[require.resolve(bundlePath)];
  const devvitMod = require(bundlePath);
  assert.equal(typeof devvitMod.createDevvitHandler, 'function');

  const kv = new Map();
  const hashes = new Map();
  const zsets = new Map();
  const mockRedis = {
    async get(k) { return kv.get(k); },
    async set(k, v) { kv.set(k, v); return 'OK'; },
    async hGetAll(k) { return hashes.get(k) || {}; },
    async hSet(k, obj) { hashes.set(k, { ...(hashes.get(k) || {}), ...obj }); return Object.keys(obj).length; },
    async zAdd(k, item) {
      if (!zsets.has(k)) zsets.set(k, new Map());
      zsets.get(k).set(item.member, item.score);
      return 1;
    },
    async zRange(k, start, stop, opts = {}) {
      const m = zsets.get(k) || new Map();
      const arr = Array.from(m.entries()).map(([member, score]) => ({ member, score }));
      arr.sort((a, b) => (opts.reverse ? b.score - a.score : a.score - b.score));
      return arr.slice(start, stop + 1);
    },
  };

  const submittedComments = [];
  const createdPosts = [];
  const mockReddit = {
    async getCurrentUsername() { return 'joyy28879'; },
    async submitComment(opts) {
      submittedComments.push(opts);
      return { id: 't1_comment_99' };
    },
    async submitCustomPost(opts) {
      createdPosts.push(opts);
      return {
        id: 't3_post_42',
        url: `https://www.reddit.com/r/${opts.subredditName}/comments/post_42/`,
      };
    },
  };

  const mockContext = {
    subredditName: 'orbitlock_dev',
    postId: 't3_active_post',
    username: 'joyy28879',
    postData: { date: '2026-12-03' },
  };

  const handler = devvitMod.createDevvitHandler({
    getContext: () => mockContext,
    redisClient: mockRedis,
    redditClient: mockReddit,
    defaultDate: '2026-12-03',
  });

  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  const base = `http://127.0.0.1:${server.address().port}`;

  // GET /api/health
  const health = await (await fetch(`${base}/api/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.runtime, 'devvit-web');
  assert.equal(health.subredditName, 'orbitlock_dev');

  // GET /api/daily
  const daily = await (await fetch(`${base}/api/daily`)).json();
  assert.equal(daily.puzzle.date, '2026-12-03');
  assert.equal(daily.redditUser, 'u/joyy28879');

  // GET /api/practice
  const prac = await (await fetch(`${base}/api/practice?seed=test&level=2`)).json();
  assert.equal(prac.mode, 'practice');
  assert.equal(prac.stage.levelNumber, 2);

  // POST /api/score (verified + submitComment)
  const realShots = daily.puzzle.stages.map((s) => [findSolutionsForStage(s, 1)[0]]);
  const scoreRes = await fetch(`${base}/api/score`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: '2026-12-03', shots: realShots, postComment: true }),
  });
  assert.equal(scoreRes.status, 200);
  const scoreJson = await scoreRes.json();
  assert.equal(scoreJson.verified, true);
  assert.equal(scoreJson.commentId, 't1_comment_99');
  assert.equal(submittedComments.length, 1);
  assert.equal(submittedComments[0].id, 't3_active_post');

  // GET /api/leaderboard/2026-12-03 & GET /api/profile/joyy28879
  const lb = await (await fetch(`${base}/api/leaderboard/2026-12-03`)).json();
  assert.equal(lb.entries.length, 1);
  assert.equal(lb.entries[0].username, 'u/joyy28879');

  const prof = await (await fetch(`${base}/api/profile/joyy28879`)).json();
  assert.equal(prof.profile.streak, 1);
  assert.equal(prof.profile.totalSolved, 1);

  // POST /internal/on-app-install
  const installRes = await fetch(`${base}/internal/on-app-install`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'AppInstall' }),
  });
  assert.equal(installRes.status, 200);
  const installJson = await installRes.json();
  assert.equal(installJson.status, 'success');
  assert.equal(installJson.postId, 't3_post_42');

  // POST /internal/menu/post-create
  const menuRes = await fetch(`${base}/internal/menu/post-create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(menuRes.status, 200);
  const menuJson = await menuRes.json();
  assert.equal(menuJson.navigateTo, 'https://www.reddit.com/r/orbitlock_dev/comments/post_42/');
  assert.equal(menuJson.showToast?.appearance, 'success');
  assert.equal(createdPosts.length, 2);
});
