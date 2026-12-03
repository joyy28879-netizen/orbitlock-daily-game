/**
 * OrbitLock Daily — Dual-Mode Storage Adapter
 * Supports Devvit Web Redis (zAdd / zRange / hSet / hGetAll) in Reddit runtime
 * AND standalone in-memory storage with deterministic community seed scores locally.
 */

import {
  getDayNumber,
  getPreviousDateStr,
  hashSeed,
  mulberry32,
  normalizeDateStr,
} from './game-engine.mjs';

const SEED_REDDITORS = [
  { username: 'u/orbital_kepler', shots: 3, bonusStars: 3, score: 1412, rank: 'S', streak: 9 },
  { username: 'u/slingshot_nova', shots: 4, bonusStars: 2, score: 1218, rank: 'S', streak: 6 },
  { username: 'u/apogee_drift', shots: 4, bonusStars: 1, score: 1094, rank: 'S', streak: 4 },
  { username: 'u/lagrange_pt4', shots: 5, bonusStars: 2, score: 1086, rank: 'A', streak: 11 },
  { username: 'u/cosmo_redditor', shots: 5, bonusStars: 1, score: 965, rank: 'A', streak: 3 },
  { username: 'u/periapsis_pro', shots: 6, bonusStars: 1, score: 862, rank: 'B', streak: 2 },
];

export function sanitizeUsername(raw) {
  const cleaned = String(raw || 'u/pilot')
    .trim()
    .replace(/[^a-zA-Z0-9_\-/]/g, '')
    .slice(0, 28);
  if (!cleaned) return 'u/pilot';
  return cleaned.startsWith('u/') ? cleaned : `u/${cleaned}`;
}

export class MemoryDailyStore {
  constructor() {
    this.leaderboards = new Map(); // date -> Map(username -> entry)
    this.profiles = new Map(); // username -> { username, streak, bestStreak, lastPlayedDate, totalSolved, history }
  }

  _ensureDaySeeded(dateStr) {
    const date = normalizeDateStr(dateStr);
    if (this.leaderboards.has(date)) return this.leaderboards.get(date);

    const dayMap = new Map();
    const rng = mulberry32(hashSeed(`orbitlock-lb-seed:${date}`));
    const dayNum = getDayNumber(date);

    for (const r of SEED_REDDITORS) {
      const jitter = Math.floor(rng() * 28) - 10;
      const entry = {
        username: r.username,
        date,
        dayNumber: dayNum,
        shots: r.shots,
        par: 5,
        bonusStars: r.bonusStars,
        rank: r.rank,
        score: r.score + jitter,
        streak: r.streak,
        verified: true,
        submittedAt: `${date}T00:${String(10 + Math.floor(rng() * 45)).padStart(2, '0')}:00.000Z`,
      };
      dayMap.set(entry.username, entry);
    }

    this.leaderboards.set(date, dayMap);
    return dayMap;
  }

  async getProfile(rawUsername) {
    const username = sanitizeUsername(rawUsername);
    const existing = this.profiles.get(username);
    if (existing) return { ...existing };
    return {
      username,
      streak: 0,
      bestStreak: 0,
      lastPlayedDate: null,
      totalSolved: 0,
      practiceBest: 0,
    };
  }

  async recordVerifiedRun({ username: rawUsername, date: rawDate, verifiedRun }) {
    const username = sanitizeUsername(rawUsername);
    const date = normalizeDateStr(rawDate);
    const dayMap = this._ensureDaySeeded(date);

    const profile = await this.getProfile(username);
    const prevDate = getPreviousDateStr(date);

    if (profile.lastPlayedDate === date) {
      // Already solved today; keep current streak
    } else if (profile.lastPlayedDate === prevDate) {
      profile.streak += 1;
      profile.totalSolved += 1;
      profile.lastPlayedDate = date;
    } else {
      profile.streak = Math.max(1, profile.streak === 0 ? 1 : 1);
      profile.totalSolved += 1;
      profile.lastPlayedDate = date;
    }
    if (profile.streak > profile.bestStreak) {
      profile.bestStreak = profile.streak;
    }
    this.profiles.set(username, profile);

    const existingEntry = dayMap.get(username);
    const candidateEntry = {
      username,
      date,
      dayNumber: verifiedRun.dayNumber,
      shots: verifiedRun.totalShots,
      par: verifiedRun.totalPar,
      bonusStars: verifiedRun.bonusStars,
      rank: verifiedRun.rank,
      score: verifiedRun.score,
      streak: profile.streak,
      verified: true,
      submittedAt: new Date().toISOString(),
    };

    // Keep player's best score for the day
    if (
      !existingEntry ||
      candidateEntry.score > existingEntry.score ||
      (candidateEntry.score === existingEntry.score && candidateEntry.shots < existingEntry.shots)
    ) {
      dayMap.set(username, candidateEntry);
    }

    const leaderboard = await this.getLeaderboard(date, 25);
    const position = leaderboard.findIndex((e) => e.username === username) + 1;

    return {
      entry: dayMap.get(username),
      profile,
      position,
      leaderboard,
    };
  }

  async getLeaderboard(rawDate, limit = 15) {
    const date = normalizeDateStr(rawDate);
    const dayMap = this._ensureDaySeeded(date);
    const entries = Array.from(dayMap.values());
    entries.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.shots !== b.shots) return a.shots - b.shots;
      return a.submittedAt.localeCompare(b.submittedAt);
    });
    return entries.slice(0, limit).map((e, i) => ({
      position: i + 1,
      ...e,
    }));
  }
}

/**
 * Devvit Redis-backed adapter with identical async interface.
 */
export class DevvitRedisStore {
  constructor(redis) {
    this.redis = redis;
  }

  _lbKey(date) {
    return `orbitlock:lb:${date}`;
  }

  _entryKey(date, username) {
    return `orbitlock:entry:${date}:${username}`;
  }

  _profileKey(username) {
    return `orbitlock:profile:${username}`;
  }

  async getProfile(rawUsername) {
    const username = sanitizeUsername(rawUsername);
    const data = await this.redis.hGetAll(this._profileKey(username));
    if (!data || !data.username) {
      return {
        username,
        streak: 0,
        bestStreak: 0,
        lastPlayedDate: null,
        totalSolved: 0,
        practiceBest: 0,
      };
    }
    return {
      username: data.username,
      streak: Number(data.streak || 0),
      bestStreak: Number(data.bestStreak || 0),
      lastPlayedDate: data.lastPlayedDate || null,
      totalSolved: Number(data.totalSolved || 0),
      practiceBest: Number(data.practiceBest || 0),
    };
  }

  async recordVerifiedRun({ username: rawUsername, date: rawDate, verifiedRun }) {
    const username = sanitizeUsername(rawUsername);
    const date = normalizeDateStr(rawDate);
    const profile = await this.getProfile(username);
    const prevDate = getPreviousDateStr(date);

    if (profile.lastPlayedDate !== date) {
      profile.streak = profile.lastPlayedDate === prevDate ? profile.streak + 1 : 1;
      profile.totalSolved += 1;
      profile.lastPlayedDate = date;
      profile.bestStreak = Math.max(profile.bestStreak, profile.streak);
      await this.redis.hSet(this._profileKey(username), {
        username: profile.username,
        streak: String(profile.streak),
        bestStreak: String(profile.bestStreak),
        lastPlayedDate: profile.lastPlayedDate,
        totalSolved: String(profile.totalSolved),
        practiceBest: String(profile.practiceBest),
      });
    }

    const entry = {
      username,
      date,
      dayNumber: verifiedRun.dayNumber,
      shots: verifiedRun.totalShots,
      par: verifiedRun.totalPar,
      bonusStars: verifiedRun.bonusStars,
      rank: verifiedRun.rank,
      score: verifiedRun.score,
      streak: profile.streak,
      verified: true,
      submittedAt: new Date().toISOString(),
    };

    const existingRaw = await this.redis.get(this._entryKey(date, username));
    const existing = existingRaw ? JSON.parse(existingRaw) : null;
    const best = !existing || entry.score > existing.score ? entry : existing;

    await this.redis.set(this._entryKey(date, username), JSON.stringify(best));
    await this.redis.zAdd(this._lbKey(date), { member: username, score: best.score });

    const leaderboard = await this.getLeaderboard(date, 25);
    const position = leaderboard.findIndex((e) => e.username === username) + 1;
    return { entry: best, profile, position, leaderboard };
  }

  async getLeaderboard(rawDate, limit = 15) {
    const date = normalizeDateStr(rawDate);
    const members =
      (await this.redis.zRange(this._lbKey(date), 0, limit - 1, {
        by: 'rank',
        reverse: true,
      })) || [];
    const out = [];
    for (let i = 0; i < members.length; i += 1) {
      const m = members[i].member;
      const raw = await this.redis.get(this._entryKey(date, m));
      if (raw) {
        out.push({ position: i + 1, ...JSON.parse(raw) });
      }
    }
    return out;
  }
}
