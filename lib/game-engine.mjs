/**
 * OrbitLock Daily — Pure Deterministic Orbital Slingshot Physics & Daily Generator
 * Shared across Node.js server, Devvit Web backend, and browser Canvas client.
 * Zero external dependencies.
 */

export const WORLD_WIDTH = 900;
export const WORLD_HEIGHT = 540;
export const DT = 1 / 60;
export const MAX_STEPS = 420;
export const PROBE_RADIUS = 6;
export const MIN_SPEED = 210;
export const MAX_SPEED = 560;
export const MAX_VELOCITY = 960;
export const GRAVITY_G = 1.0;
export const EPOCH_DATE_UTC = '2026-01-01';

const PLANET_PALETTES = [
  { name: 'Aurelia', color: '#38bdf8', core: '#e0f2fe', ring: 'rgba(56, 189, 248, 0.22)' },
  { name: 'Vespera', color: '#a855f7', core: '#f3e8ff', ring: 'rgba(168, 85, 247, 0.22)' },
  { name: 'Helios', color: '#fb923c', core: '#ffedd5', ring: 'rgba(251, 146, 60, 0.24)' },
  { name: 'Nereid', color: '#2dd4bf', core: '#ccfbf1', ring: 'rgba(45, 212, 191, 0.22)' },
  { name: 'Crimson', color: '#f43f5e', core: '#ffe4e6', ring: 'rgba(244, 63, 94, 0.22)' },
];

const STAGE_TITLES = [
  'Sector I · Gravity Bend',
  'Sector II · Wormhole Slingshot',
  'Sector III · Binary Lock',
];

const STAGE_PARS = [1, 2, 2]; // Total Daily Par = 5

/**
 * Validate and normalize a YYYY-MM-DD UTC date string.
 */
export function normalizeDateStr(dateInput) {
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
    const d = new Date(`${dateInput}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dateInput) {
      return dateInput;
    }
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Returns Day #N (1-indexed from 2026-01-01 UTC; 2026-12-03 => #337).
 */
export function getDayNumber(dateStr) {
  const norm = normalizeDateStr(dateStr);
  const epochMs = Date.parse(`${EPOCH_DATE_UTC}T00:00:00.000Z`);
  const targetMs = Date.parse(`${norm}T00:00:00.000Z`);
  return Math.max(1, Math.floor((targetMs - epochMs) / 86400000) + 1);
}

/**
 * Previous calendar day in YYYY-MM-DD UTC.
 */
export function getPreviousDateStr(dateStr) {
  const norm = normalizeDateStr(dateStr);
  const ms = Date.parse(`${norm}T00:00:00.000Z`) - 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Deterministic 32-bit FNV-1a string hash.
 */
export function hashSeed(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Deterministic Mulberry32 PRNG returning floats in [0, 1).
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randRange(rng, min, max) {
  return min + rng() * (max - min);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Compute deterministic portal positions at simulation time t (seconds).
 */
export function getPortalPosition(node, t) {
  return {
    x: node.x,
    y: node.y + Math.sin(t * node.freq + node.phase) * node.ampY,
    radius: node.radius,
  };
}

/**
 * Simulate a single probe launch in a stage.
 * Pure & deterministic across server and client.
 */
export function simulateShot(stage, shot, options = {}) {
  const maxSteps = options.maxSteps ?? MAX_STEPS;
  const recordTrail = options.recordTrail ?? false;
  const trailStride = options.trailStride ?? 2;

  const angle = Number(shot?.angle);
  const power = Number(shot?.power);

  if (!Number.isFinite(angle) || !Number.isFinite(power)) {
    return {
      hit: false,
      status: 'invalid_input',
      steps: 0,
      collectedStar: false,
      usedPortal: false,
      minBeaconDist: Infinity,
      trail: [],
    };
  }

  const clampedPower = clamp(power, 0.05, 1.0);
  const speed = MIN_SPEED + clampedPower * (MAX_SPEED - MIN_SPEED);
  const spawnOffset = stage.launcher.radius + PROBE_RADIUS + 4;

  let x = stage.launcher.x + Math.cos(angle) * spawnOffset;
  let y = stage.launcher.y + Math.sin(angle) * spawnOffset;
  let vx = Math.cos(angle) * speed;
  let vy = Math.sin(angle) * speed;

  let portalCooldown = 0;
  let usedPortal = false;
  let collectedStar = false;
  let minBeaconDist = dist(x, y, stage.beacon.x, stage.beacon.y);
  const trail = recordTrail ? [{ x, y, portalJump: false }] : [];

  for (let step = 1; step <= maxSteps; step += 1) {
    const t = step * DT;

    // Accumulate gravitational forces from all planets
    let ax = 0;
    let ay = 0;
    for (let i = 0; i < stage.planets.length; i += 1) {
      const p = stage.planets[i];
      const dx = p.x - x;
      const dy = p.y - y;
      const dSq = dx * dx + dy * dy;
      const d = Math.sqrt(dSq);
      const minSoft = p.radius * 0.85;
      const effSq = Math.max(dSq, minSoft * minSoft);
      if (d > 0.0001) {
        const accel = (GRAVITY_G * p.mass) / effSq;
        ax += (dx / d) * accel;
        ay += (dy / d) * accel;
      }
    }

    // Symplectic Euler integration
    vx += ax * DT;
    vy += ay * DT;
    const vMag = Math.hypot(vx, vy);
    if (vMag > MAX_VELOCITY) {
      const scale = MAX_VELOCITY / vMag;
      vx *= scale;
      vy *= scale;
    }

    x += vx * DT;
    y += vy * DT;

    if (portalCooldown > 0) portalCooldown -= 1;

    let jumpedThisStep = false;
    if (stage.portal && portalCooldown === 0) {
      const entryPos = getPortalPosition(stage.portal.entry, t);
      const exitPos = getPortalPosition(stage.portal.exit, t);
      if (dist(x, y, entryPos.x, entryPos.y) <= entryPos.radius + PROBE_RADIUS) {
        const curSpeed = Math.hypot(vx, vy) * 1.04;
        const dirAngle = Math.atan2(vy, vx);
        x = exitPos.x + Math.cos(dirAngle) * (exitPos.radius + PROBE_RADIUS + 3);
        y = exitPos.y + Math.sin(dirAngle) * (exitPos.radius + PROBE_RADIUS + 3);
        vx = Math.cos(dirAngle) * Math.min(curSpeed, MAX_VELOCITY);
        vy = Math.sin(dirAngle) * Math.min(curSpeed, MAX_VELOCITY);
        portalCooldown = 20;
        usedPortal = true;
        jumpedThisStep = true;
      }
    }

    // Bonus star pickup
    if (stage.star && !collectedStar) {
      if (dist(x, y, stage.star.x, stage.star.y) <= stage.star.radius + PROBE_RADIUS + 4) {
        collectedStar = true;
      }
    }

    if (recordTrail && (step % trailStride === 0 || jumpedThisStep)) {
      trail.push({ x, y, portalJump: jumpedThisStep });
    }

    // Target beacon lock check
    const bDist = dist(x, y, stage.beacon.x, stage.beacon.y);
    if (bDist < minBeaconDist) minBeaconDist = bDist;
    if (bDist <= stage.beacon.radius + PROBE_RADIUS + 3) {
      if (recordTrail) trail.push({ x, y, portalJump: false });
      return {
        hit: true,
        status: 'locked',
        steps: step,
        collectedStar,
        usedPortal,
        minBeaconDist: 0,
        endPos: { x, y },
        trail,
      };
    }

    // Planet collision check
    for (let i = 0; i < stage.planets.length; i += 1) {
      const p = stage.planets[i];
      if (dist(x, y, p.x, p.y) <= p.radius + PROBE_RADIUS) {
        if (recordTrail) trail.push({ x, y, portalJump: false });
        return {
          hit: false,
          status: 'crashed_planet',
          steps: step,
          collectedStar,
          usedPortal,
          minBeaconDist,
          endPos: { x, y },
          trail,
        };
      }
    }

    // Asteroid collision check
    for (let i = 0; i < stage.asteroids.length; i += 1) {
      const a = stage.asteroids[i];
      if (dist(x, y, a.x, a.y) <= a.radius + PROBE_RADIUS) {
        if (recordTrail) trail.push({ x, y, portalJump: false });
        return {
          hit: false,
          status: 'crashed_asteroid',
          steps: step,
          collectedStar,
          usedPortal,
          minBeaconDist,
          endPos: { x, y },
          trail,
        };
      }
    }

    // Bounds check
    if (x < -45 || x > WORLD_WIDTH + 45 || y < -45 || y > WORLD_HEIGHT + 45) {
      return {
        hit: false,
        status: 'out_of_bounds',
        steps: step,
        collectedStar,
        usedPortal,
        minBeaconDist,
        endPos: { x, y },
        trail,
      };
    }
  }

  return {
    hit: false,
    status: 'timeout',
    steps: maxSteps,
    collectedStar,
    usedPortal,
    minBeaconDist,
    endPos: { x, y },
    trail,
  };
}

function makeAsteroidShape(rng, radius) {
  const pts = [];
  const count = 8;
  for (let i = 0; i < count; i += 1) {
    const a = (i / count) * Math.PI * 2;
    const r = radius * (0.78 + rng() * 0.34);
    pts.push({
      x: Math.round(Math.cos(a) * r * 10) / 10,
      y: Math.round(Math.sin(a) * r * 10) / 10,
    });
  }
  return pts;
}

function hasClearance(x, y, radius, circles, margin = 26) {
  for (const c of circles) {
    if (dist(x, y, c.x, c.y) < radius + c.radius + margin) return false;
  }
  return true;
}

/**
 * Deterministically sweeps candidate angles & powers to verify stage solvability.
 */
export function findSolutionsForStage(stage, maxToFind = 6) {
  const solutions = [];
  const anglesDeg = [];
  for (let d = -68; d <= 68; d += 4) anglesDeg.push(d);
  const powers = [0.42, 0.52, 0.62, 0.72, 0.82, 0.92];

  for (const deg of anglesDeg) {
    const angle = (deg * Math.PI) / 180;
    for (const power of powers) {
      const res = simulateShot(stage, { angle, power });
      if (res.hit) {
        solutions.push({
          angle: Math.round(angle * 10000) / 10000,
          power,
          steps: res.steps,
          usedPortal: res.usedPortal,
          collectedStar: res.collectedStar,
        });
        if (solutions.length >= maxToFind) return solutions;
      }
    }
  }
  return solutions;
}

function buildFallbackStage(stageIndex, rng) {
  const p0 = PLANET_PALETTES[stageIndex % PLANET_PALETTES.length];
  const p1 = PLANET_PALETTES[(stageIndex + 2) % PLANET_PALETTES.length];
  if (stageIndex === 0) {
    const stage = {
      index: 0,
      title: STAGE_TITLES[0],
      par: STAGE_PARS[0],
      launcher: { x: 115, y: 270, radius: 22 },
      beacon: { x: 775, y: 245, radius: 22 },
      planets: [
        { id: 'p1', x: 445, y: 175, radius: 38, mass: 3600000, color: p0.color, core: p0.core, ring: p0.ring, name: p0.name },
      ],
      asteroids: [
        { id: 'a1', x: 455, y: 315, radius: 26, shape: makeAsteroidShape(rng, 26) },
      ],
      portal: null,
      star: { x: 450, y: 95, radius: 12 },
    };
    return stage;
  }
  if (stageIndex === 1) {
    return {
      index: 1,
      title: STAGE_TITLES[1],
      par: STAGE_PARS[1],
      launcher: { x: 112, y: 310, radius: 22 },
      beacon: { x: 785, y: 185, radius: 22 },
      planets: [
        { id: 'p1', x: 420, y: 215, radius: 36, mass: 3400000, color: p0.color, core: p0.core, ring: p0.ring, name: p0.name },
        { id: 'p2', x: 610, y: 365, radius: 34, mass: 3100000, color: p1.color, core: p1.core, ring: p1.ring, name: p1.name },
      ],
      asteroids: [
        { id: 'a1', x: 450, y: 350, radius: 24, shape: makeAsteroidShape(rng, 24) },
      ],
      portal: {
        id: 'wormhole-1',
        color: '#22d3ee',
        entry: { x: 310, y: 155, radius: 22, ampY: 32, freq: 1.4, phase: 0.4 },
        exit: { x: 590, y: 165, radius: 22, ampY: 28, freq: 1.4, phase: 2.2 },
      },
      star: { x: 520, y: 125, radius: 12 },
    };
  }
  return {
    index: 2,
    title: STAGE_TITLES[2],
    par: STAGE_PARS[2],
    launcher: { x: 110, y: 260, radius: 22 },
    beacon: { x: 785, y: 280, radius: 22 },
    planets: [
      { id: 'p1', x: 370, y: 175, radius: 36, mass: 3500000, color: p0.color, core: p0.core, ring: p0.ring, name: p0.name },
      { id: 'p2', x: 575, y: 355, radius: 38, mass: 3800000, color: p1.color, core: p1.core, ring: p1.ring, name: p1.name },
    ],
    asteroids: [
      { id: 'a1', x: 470, y: 265, radius: 24, shape: makeAsteroidShape(rng, 24) },
    ],
    portal: {
      id: 'wormhole-2',
      color: '#c084fc',
      entry: { x: 295, y: 375, radius: 22, ampY: 36, freq: 1.7, phase: 1.1 },
      exit: { x: 625, y: 160, radius: 22, ampY: 36, freq: 1.7, phase: 3.1 },
    },
    star: { x: 475, y: 115, radius: 12 },
  };
}

function generateSingleStage(rng, stageIndex) {
  const planetCount = stageIndex === 0 ? 1 : 2;
  const asteroidCount = stageIndex === 0 ? 1 : stageIndex === 1 ? 1 : 2;
  const hasPortal = stageIndex >= 1;

  for (let attempt = 0; attempt < 45; attempt += 1) {
    const occupied = [];
    const launcher = {
      x: Math.round(randRange(rng, 95, 138)),
      y: Math.round(randRange(rng, 165, 375)),
      radius: 22,
    };
    occupied.push(launcher);

    const beacon = {
      x: Math.round(randRange(rng, 745, 810)),
      y: Math.round(randRange(rng, 130, 410)),
      radius: 22,
    };
    occupied.push(beacon);

    const planets = [];
    let validLayout = true;

    for (let i = 0; i < planetCount; i += 1) {
      const palette = PLANET_PALETTES[Math.floor(rng() * PLANET_PALETTES.length)];
      let placed = false;
      for (let t = 0; t < 20; t += 1) {
        const minX = planetCount === 1 ? 340 : i === 0 ? 290 : 490;
        const maxX = planetCount === 1 ? 560 : i === 0 ? 450 : 655;
        const radius = Math.round(randRange(rng, 30, 42));
        const x = Math.round(randRange(rng, minX, maxX));
        const y = Math.round(randRange(rng, 110, 430));
        if (hasClearance(x, y, radius, occupied, 42)) {
          const mass = Math.round(randRange(rng, 2800000, 4600000));
          const p = {
            id: `p${i + 1}`,
            x,
            y,
            radius,
            mass,
            color: palette.color,
            core: palette.core,
            ring: palette.ring,
            name: palette.name,
          };
          planets.push(p);
          occupied.push(p);
          placed = true;
          break;
        }
      }
      if (!placed) {
        validLayout = false;
        break;
      }
    }
    if (!validLayout) continue;

    // Place hazard asteroids (including one near midpoint to encourage orbital bending)
    const asteroids = [];
    const midX = (launcher.x + beacon.x) / 2;
    const midY = (launcher.y + beacon.y) / 2;
    for (let i = 0; i < asteroidCount; i += 1) {
      let placed = false;
      for (let t = 0; t < 20; t += 1) {
        const radius = Math.round(randRange(rng, 18, 26));
        const x =
          i === 0
            ? Math.round(clamp(midX + randRange(rng, -90, 90), 250, 660))
            : Math.round(randRange(rng, 250, 660));
        const y =
          i === 0
            ? Math.round(clamp(midY + randRange(rng, -65, 65), 95, 445))
            : Math.round(randRange(rng, 95, 445));
        if (hasClearance(x, y, radius, occupied, 32)) {
          const a = { id: `a${i + 1}`, x, y, radius, shape: makeAsteroidShape(rng, radius) };
          asteroids.push(a);
          occupied.push(a);
          placed = true;
          break;
        }
      }
      if (!placed) {
        validLayout = false;
        break;
      }
    }
    if (!validLayout) continue;

    let portal = null;
    if (hasPortal) {
      const entryX = Math.round(randRange(rng, 240, 355));
      const entryY = Math.round(randRange(rng, 130, 410));
      const exitX = Math.round(randRange(rng, 545, 675));
      const exitY = Math.round(randRange(rng, 130, 410));
      if (
        hasClearance(entryX, entryY, 24, occupied, 26) &&
        hasClearance(exitX, exitY, 24, occupied, 26)
      ) {
        portal = {
          id: `wormhole-${stageIndex}`,
          color: stageIndex === 1 ? '#22d3ee' : '#c084fc',
          entry: {
            x: entryX,
            y: entryY,
            radius: 21,
            ampY: Math.round(randRange(rng, 22, 42)),
            freq: Math.round(randRange(rng, 1.1, 1.9) * 10) / 10,
            phase: Math.round(randRange(rng, 0, Math.PI * 2) * 100) / 100,
          },
          exit: {
            x: exitX,
            y: exitY,
            radius: 21,
            ampY: Math.round(randRange(rng, 22, 42)),
            freq: Math.round(randRange(rng, 1.1, 1.9) * 10) / 10,
            phase: Math.round(randRange(rng, 0, Math.PI * 2) * 100) / 100,
          },
        };
      }
    }

    const candidate = {
      index: stageIndex,
      title: STAGE_TITLES[stageIndex],
      par: STAGE_PARS[stageIndex],
      launcher,
      beacon,
      planets,
      asteroids,
      portal,
      star: null,
    };

    const solutions = findSolutionsForStage(candidate, 5);
    if (solutions.length < 2) continue;

    // Place bonus Cosmic Star along the verified winning trajectory (around 55% of flight)
    const bestSol = solutions[0];
    const simWithTrail = simulateShot(candidate, bestSol, { recordTrail: true, trailStride: 1 });
    if (simWithTrail.trail.length > 15) {
      const idx = Math.floor(simWithTrail.trail.length * 0.55);
      const pt = simWithTrail.trail[idx];
      if (
        pt.x > 180 &&
        pt.x < 720 &&
        pt.y > 55 &&
        pt.y < WORLD_HEIGHT - 55 &&
        hasClearance(pt.x, pt.y, 12, occupied, 14)
      ) {
        candidate.star = { x: Math.round(pt.x), y: Math.round(pt.y), radius: 12 };
      }
    }
    if (!candidate.star) {
      candidate.star = {
        x: Math.round(clamp(midX, 240, 660)),
        y: Math.round(clamp(midY < 270 ? midY + 95 : midY - 95, 70, WORLD_HEIGHT - 70)),
        radius: 12,
      };
    }

    return candidate;
  }

  return buildFallbackStage(stageIndex, rng);
}

/**
 * Generate the deterministic 3-stage daily puzzle for a UTC date string (YYYY-MM-DD).
 */
export function generateDailyPuzzle(dateInput) {
  const date = normalizeDateStr(dateInput);
  const dayNumber = getDayNumber(date);
  const seed = hashSeed(`orbitlock-daily:v1:${date}`);
  const rng = mulberry32(seed);

  const stages = [
    generateSingleStage(rng, 0),
    generateSingleStage(rng, 1),
    generateSingleStage(rng, 2),
  ];

  const totalPar = stages.reduce((sum, s) => sum + s.par, 0);

  return {
    mode: 'daily',
    date,
    dayNumber,
    seed,
    totalPar,
    world: { width: WORLD_WIDTH, height: WORLD_HEIGHT },
    stages,
  };
}

/**
 * Generate a Practice Endless stage from an arbitrary seed/index.
 */
export function generatePracticeStage(practiceSeed, levelNumber = 1) {
  const seedStr = `orbitlock-practice:${practiceSeed}:${levelNumber}`;
  const rng = mulberry32(hashSeed(seedStr));
  const stageIdx = (levelNumber - 1) % 3;
  const stage = generateSingleStage(rng, stageIdx);
  return {
    ...stage,
    index: levelNumber - 1,
    title: `Practice Sector #${levelNumber}`,
    practiceSeed: String(practiceSeed),
    levelNumber,
  };
}

/**
 * Compute Par Rating (S / A / B / C), stars, and canonical points score.
 */
export function calculateRunRating(totalShots, totalPar, bonusStars = 0, totalFlightSteps = 0) {
  let rank = 'C';
  let rankStars = 1;
  if (totalShots <= totalPar - 1) {
    rank = 'S';
    rankStars = 3;
  } else if (totalShots <= totalPar) {
    rank = 'A';
    rankStars = 2;
  } else if (totalShots <= totalPar + 2) {
    rank = 'B';
    rankStars = 1;
  } else {
    rank = 'C';
    rankStars = 1;
  }

  // Higher score is better: base 1000, -90 per extra shot beyond 3, +120 per cosmic star, small speed tiebreaker
  const efficiencyScore = Math.max(150, 1000 - Math.max(0, totalShots - 3) * 95);
  const starBonus = bonusStars * 120;
  const speedBonus = Math.max(0, Math.round((1200 - Math.min(1200, totalFlightSteps)) * 0.1));
  const score = efficiencyScore + starBonus + speedBonus;

  return {
    rank,
    rankStars,
    score,
    totalShots,
    totalPar,
    bonusStars,
  };
}

/**
 * Server-side anti-cheat replay verifier.
 * Re-simulates the final winning shot of every stage against the authoritative daily puzzle.
 */
export function verifyRunReplay(dateInput, stageShots) {
  const puzzle = generateDailyPuzzle(dateInput);

  if (!Array.isArray(stageShots) || stageShots.length !== puzzle.stages.length) {
    return {
      valid: false,
      reason: `Expected shots array for ${puzzle.stages.length} stages`,
    };
  }

  let totalShots = 0;
  let bonusStars = 0;
  let totalFlightSteps = 0;
  const stageBreakdown = [];

  for (let i = 0; i < puzzle.stages.length; i += 1) {
    const attempts = stageShots[i];
    if (!Array.isArray(attempts) || attempts.length < 1 || attempts.length > 25) {
      return {
        valid: false,
        reason: `Stage ${i + 1} must contain between 1 and 25 shots`,
      };
    }

    for (const s of attempts) {
      if (
        !s ||
        typeof s.angle !== 'number' ||
        typeof s.power !== 'number' ||
        !Number.isFinite(s.angle) ||
        !Number.isFinite(s.power) ||
        s.power < 0.05 ||
        s.power > 1.0
      ) {
        return {
          valid: false,
          reason: `Stage ${i + 1} contains invalid shot parameters`,
        };
      }
    }

    const winningShot = attempts[attempts.length - 1];
    const sim = simulateShot(puzzle.stages[i], winningShot);
    if (!sim.hit) {
      return {
        valid: false,
        reason: `Stage ${i + 1} final shot did not lock onto beacon (status: ${sim.status})`,
      };
    }

    totalShots += attempts.length;
    if (sim.collectedStar) bonusStars += 1;
    totalFlightSteps += sim.steps;

    stageBreakdown.push({
      stageIndex: i,
      shots: attempts.length,
      par: puzzle.stages[i].par,
      collectedStar: sim.collectedStar,
      usedPortal: sim.usedPortal,
      steps: sim.steps,
    });
  }

  const rating = calculateRunRating(totalShots, puzzle.totalPar, bonusStars, totalFlightSteps);
  return {
    valid: true,
    date: puzzle.date,
    dayNumber: puzzle.dayNumber,
    ...rating,
    stageBreakdown,
  };
}

/**
 * Format 1-Click Reddit Comment Share Card.
 */
export function formatRedditShareCard({
  dayNumber,
  date,
  rank,
  rankStars,
  totalShots,
  totalPar,
  streak = 1,
  stageBreakdown = [],
  score,
}) {
  const starGlyphs = '⭐'.repeat(Math.max(1, Math.min(3, rankStars)));
  const sectorSquares = stageBreakdown
    .map((s) => {
      if (s.shots <= s.par) return s.collectedStar ? '🌟' : '🟢';
      if (s.shots === s.par + 1) return '🟡';
      return '🟠';
    })
    .join('');

  const lines = [
    `🪐 OrbitLock Daily #${dayNumber} (${date})`,
    `${starGlyphs} ${rank}-Rank | ${totalShots}/${totalPar} Shots | 🔥 Streak: ${streak}`,
    `${sectorSquares || '🟢🟢🟢'} | Score: ${score} pts`,
    `Can you beat my orbit?`,
  ];
  return lines.join('\n');
}
