/**
 * OrbitLock Daily — Interactive HTML5 Canvas Client
 * Shares exact deterministic physics from `./lib/game-engine.mjs`.
 */

import {
  DT,
  MAX_STEPS,
  MAX_VELOCITY,
  MAX_SPEED,
  MIN_SPEED,
  PROBE_RADIUS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  findSolutionsForStage,
  formatRedditShareCard,
  generateDailyPuzzle,
  generatePracticeStage,
  getPortalPosition,
  normalizeDateStr,
  simulateShot,
  verifyRunReplay,
} from './lib/game-engine.mjs';
import { CosmicAudio } from './audio.js';

async function safeFetchJson(url, opts) {
  try {
    const resp = await fetch(url, opts);
    const text = await resp.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: resp.ok && json !== null, status: resp.status, data: json, raw: text };
  } catch (err) {
    return { ok: false, status: 0, data: null, raw: String(err?.message || err) };
  }
}

const audio = new CosmicAudio();

// DOM references
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const dayMetaLabel = document.getElementById('dayMetaLabel');
const lbDateTag = document.getElementById('lbDateTag');
const stageStrip = document.getElementById('stageStrip');
const shotsReadout = document.getElementById('shotsReadout');
const starsReadout = document.getElementById('starsReadout');
const streakReadout = document.getElementById('streakReadout');
const sectorBadge = document.getElementById('sectorBadge');
const sectorTitle = document.getElementById('sectorTitle');
const flightStatusPill = document.getElementById('flightStatusPill');
const angleReadout = document.getElementById('angleReadout');
const powerReadout = document.getElementById('powerReadout');
const powerBarFill = document.getElementById('powerBarFill');
const canvasToast = document.getElementById('canvasToast');
const leaderboardList = document.getElementById('leaderboardList');
const usernameInput = document.getElementById('usernameInput');
const sidePanel = document.getElementById('sidePanel');
const btnModeDaily = document.getElementById('btnModeDaily');
const btnModePractice = document.getElementById('btnModePractice');
const btnLaunch = document.getElementById('btnLaunch');
const btnResetStage = document.getElementById('btnResetStage');
const btnSoundToggle = document.getElementById('btnSoundToggle');
const btnLeaderboardToggle = document.getElementById('btnLeaderboardToggle');

// Results modal DOM
const resultsModal = document.getElementById('resultsModal');
const resultsEyebrow = document.getElementById('resultsEyebrow');
const resultsRankLetter = document.getElementById('resultsRankLetter');
const resultsRankStars = document.getElementById('resultsRankStars');
const resShots = document.getElementById('resShots');
const resScore = document.getElementById('resScore');
const resRankPos = document.getElementById('resRankPos');
const resStreak = document.getElementById('resStreak');
const resultsBreakdown = document.getElementById('resultsBreakdown');
const shareCardPreview = document.getElementById('shareCardPreview');
const btnCopyShare = document.getElementById('btnCopyShare');
const btnPlayPracticeFromModal = document.getElementById('btnPlayPracticeFromModal');
const btnCloseModal = document.getElementById('btnCloseModal');

// Deterministic ambient starfield
const bgStars = Array.from({ length: 130 }, (_, i) => {
  const s = (Math.sin(i * 12.9898) * 43758.5453) % 1;
  const s2 = (Math.sin((i + 37) * 78.233) * 19341.123) % 1;
  return {
    x: Math.abs(s) * WORLD_WIDTH,
    y: Math.abs(s2) * WORLD_HEIGHT,
    r: 0.6 + (i % 3) * 0.55,
    alpha: 0.22 + (i % 5) * 0.14,
    phase: i * 0.7,
  };
});

// Game State
const state = {
  mode: 'daily', // 'daily' | 'practice'
  puzzle: null,
  practiceSeed: String(Date.now()),
  practiceLevel: 1,
  practiceStage: null,
  practiceCleared: 0,
  stageIndex: 0,
  stageShots: [[], [], []],
  stageCleared: [false, false, false],
  stageStars: [false, false, false],
  aimAngle: -0.32,
  aimPower: 0.72,
  dragging: false,
  dragPoint: null,
  flying: false,
  simStep: 0,
  probe: null,
  probeTrail: [],
  ghostTrail: null,
  particles: [],
  portalCooldown: 0,
  collectedStarThisFlight: false,
  usedPortalThisFlight: false,
  animClock: 0,
  leaderboard: [],
  streak: 1,
  lastShareText: '',
  demoShowcase: null,
};

function currentStage() {
  if (state.mode === 'practice') return state.practiceStage;
  return state.puzzle ? state.puzzle.stages[state.stageIndex] : null;
}

function getTotalShots() {
  return state.stageShots.reduce((acc, arr) => acc + arr.length, 0);
}

function getTotalStars() {
  return state.stageStars.filter(Boolean).length;
}

function showToast(msg, durationMs = 1900) {
  canvasToast.textContent = msg;
  canvasToast.hidden = false;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    canvasToast.hidden = true;
  }, durationMs);
}

function setStatusPill(text, cls = '') {
  flightStatusPill.textContent = text;
  flightStatusPill.className = `status-pill ${cls}`.trim();
}

function updateHud() {
  const stage = currentStage();
  if (!stage) return;

  if (state.mode === 'daily' && state.puzzle) {
    dayMetaLabel.textContent = `Day #${state.puzzle.dayNumber} · ${state.puzzle.date} UTC`;
    lbDateTag.textContent = `Day #${state.puzzle.dayNumber}`;
    shotsReadout.textContent = `${getTotalShots()} / ${state.puzzle.totalPar}`;
    starsReadout.textContent = `★ ${getTotalStars()}/3`;
    sectorBadge.textContent = `SECTOR ${['I', 'II', 'III'][state.stageIndex] || state.stageIndex + 1}`;
    sectorTitle.textContent = stage.title;

    const pills = stageStrip.querySelectorAll('.stage-pill');
    pills.forEach((pill, i) => {
      pill.classList.toggle('active', i === state.stageIndex && !state.stageCleared[i]);
      pill.classList.toggle('cleared', state.stageCleared[i]);
    });
    stageStrip.style.opacity = '1';
  } else {
    dayMetaLabel.textContent = `Practice Endless · Cleared: ${state.practiceCleared}`;
    shotsReadout.textContent = `LVL ${state.practiceLevel}`;
    starsReadout.textContent = `★ ${state.practiceCleared}`;
    sectorBadge.textContent = `ENDLESS #${state.practiceLevel}`;
    sectorTitle.textContent = stage.title;
    stageStrip.style.opacity = '0.35';
  }

  streakReadout.textContent = `🔥 ${state.streak}`;
  const deg = ((state.aimAngle * 180) / Math.PI).toFixed(1);
  angleReadout.textContent = `${deg}°`;
  const pct = Math.round(state.aimPower * 100);
  powerReadout.textContent = `${pct}%`;
  powerBarFill.style.width = `${pct}%`;
}

function renderLeaderboard(entries) {
  state.leaderboard = entries || [];
  const me = usernameInput.value.trim().startsWith('u/')
    ? usernameInput.value.trim()
    : `u/${usernameInput.value.trim()}`;

  leaderboardList.innerHTML = '';
  for (const row of state.leaderboard.slice(0, 10)) {
    const div = document.createElement('div');
    div.className = `lb-row${row.username === me ? ' me' : ''}`;
    div.innerHTML = `
      <span class="lb-pos">#${row.position}</span>
      <div>
        <div class="lb-user">${escapeHtml(row.username)}</div>
        <span class="lb-sub">${row.shots}/${row.par} shots · ★${row.bonusStars} · 🔥${row.streak}</span>
      </div>
      <span class="lb-rank-badge rank-${row.rank}">${row.rank}</span>
      <span class="lb-score">${row.score}</span>
    `;
    leaderboardList.appendChild(div);
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[ch];
  });
}

function spawnParticles(x, y, color, count = 24, speed = 150) {
  for (let i = 0; i < count; i += 1) {
    const a = (Math.PI * 2 * i) / count + Math.random() * 0.4;
    const s = (0.35 + Math.random() * 0.85) * speed;
    state.particles.push({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: 0.45 + Math.random() * 0.45,
      maxLife: 0.9,
      color,
      r: 1.8 + Math.random() * 2.4,
    });
  }
}

function launchProbe() {
  const stage = currentStage();
  if (!stage || state.flying) return;

  const shot = {
    angle: Math.round(state.aimAngle * 10000) / 10000,
    power: Math.round(state.aimPower * 1000) / 1000,
  };

  if (state.mode === 'daily') {
    state.stageShots[state.stageIndex].push(shot);
  }

  const speed = MIN_SPEED + shot.power * (MAX_SPEED - MIN_SPEED);
  const spawnOffset = stage.launcher.radius + PROBE_RADIUS + 4;
  state.probe = {
    x: stage.launcher.x + Math.cos(shot.angle) * spawnOffset,
    y: stage.launcher.y + Math.sin(shot.angle) * spawnOffset,
    vx: Math.cos(shot.angle) * speed,
    vy: Math.sin(shot.angle) * speed,
  };
  state.probeTrail = [{ x: state.probe.x, y: state.probe.y, portalJump: false }];
  state.simStep = 0;
  state.portalCooldown = 0;
  state.collectedStarThisFlight = false;
  state.usedPortalThisFlight = false;
  state.flying = true;
  setStatusPill('PROBE IN FLIGHT', 'flying');
  audio.playLaunch(shot.power);
  spawnParticles(state.probe.x, state.probe.y, '#ff6a2b', 12, 90);
  updateHud();
}

function stepLiveFlight() {
  const stage = currentStage();
  if (!stage || !state.flying || !state.probe) return;

  state.simStep += 1;
  const t = state.simStep * DT;
  const p = state.probe;

  let ax = 0;
  let ay = 0;
  for (const pl of stage.planets) {
    const dx = pl.x - p.x;
    const dy = pl.y - p.y;
    const dSq = dx * dx + dy * dy;
    const d = Math.sqrt(dSq);
    const minSoft = pl.radius * 0.85;
    const effSq = Math.max(dSq, minSoft * minSoft);
    if (d > 0.0001) {
      const accel = pl.mass / effSq;
      ax += (dx / d) * accel;
      ay += (dy / d) * accel;
    }
  }

  p.vx += ax * DT;
  p.vy += ay * DT;
  const vMag = Math.hypot(p.vx, p.vy);
  if (vMag > MAX_VELOCITY) {
    p.vx = (p.vx / vMag) * MAX_VELOCITY;
    p.vy = (p.vy / vMag) * MAX_VELOCITY;
  }
  p.x += p.vx * DT;
  p.y += p.vy * DT;

  if (state.portalCooldown > 0) state.portalCooldown -= 1;

  let jumped = false;
  if (stage.portal && state.portalCooldown === 0) {
    const entry = getPortalPosition(stage.portal.entry, t);
    const exit = getPortalPosition(stage.portal.exit, t);
    if (Math.hypot(p.x - entry.x, p.y - entry.y) <= entry.radius + PROBE_RADIUS) {
      const curSpeed = Math.hypot(p.vx, p.vy) * 1.04;
      const dir = Math.atan2(p.vy, p.vx);
      spawnParticles(entry.x, entry.y, stage.portal.color, 18, 120);
      p.x = exit.x + Math.cos(dir) * (exit.radius + PROBE_RADIUS + 3);
      p.y = exit.y + Math.sin(dir) * (exit.radius + PROBE_RADIUS + 3);
      p.vx = Math.cos(dir) * Math.min(curSpeed, MAX_VELOCITY);
      p.vy = Math.sin(dir) * Math.min(curSpeed, MAX_VELOCITY);
      spawnParticles(exit.x, exit.y, stage.portal.color, 18, 120);
      state.portalCooldown = 20;
      state.usedPortalThisFlight = true;
      jumped = true;
      audio.playPortal();
    }
  }

  if (stage.star && !state.collectedStarThisFlight) {
    if (Math.hypot(p.x - stage.star.x, p.y - stage.star.y) <= stage.star.radius + PROBE_RADIUS + 4) {
      state.collectedStarThisFlight = true;
      audio.playStar();
      spawnParticles(stage.star.x, stage.star.y, '#fbbf24', 22, 130);
      showToast('★ Cosmic Star Collected! (+120 pts)', 1200);
    }
  }

  state.probeTrail.push({ x: p.x, y: p.y, portalJump: jumped });
  if (state.probeTrail.length > 180) state.probeTrail.shift();

  // Beacon lock!
  if (Math.hypot(p.x - stage.beacon.x, p.y - stage.beacon.y) <= stage.beacon.radius + PROBE_RADIUS + 3) {
    state.flying = false;
    audio.playBeaconLock();
    spawnParticles(stage.beacon.x, stage.beacon.y, '#34d399', 42, 210);
    setStatusPill('ORBIT LOCKED ✓', '');
    handleStageCleared();
    return;
  }

  // Collisions
  for (const pl of stage.planets) {
    if (Math.hypot(p.x - pl.x, p.y - pl.y) <= pl.radius + PROBE_RADIUS) {
      endFailedShot(`Impacted ${pl.name}`, pl.color);
      return;
    }
  }
  for (const ast of stage.asteroids) {
    if (Math.hypot(p.x - ast.x, p.y - ast.y) <= ast.radius + PROBE_RADIUS) {
      endFailedShot('Shattered on Asteroid', '#fb7185');
      return;
    }
  }
  if (
    p.x < -45 ||
    p.x > WORLD_WIDTH + 45 ||
    p.y < -45 ||
    p.y > WORLD_HEIGHT + 45 ||
    state.simStep >= MAX_STEPS
  ) {
    endFailedShot('Probe Lost in Deep Space', '#94a3b8');
  }
}

function endFailedShot(message, color) {
  state.flying = false;
  if (state.probe) {
    spawnParticles(state.probe.x, state.probe.y, color, 20, 120);
  }
  state.probe = null;
  audio.playCrash();
  setStatusPill('RE-AIM & RETRY', 'crashed');
  showToast(`${message} — Adjust angle/thrust and fire again!`, 1600);
}

async function handleStageCleared() {
  if (state.mode === 'practice') {
    state.practiceCleared += 1;
    showToast(`Practice Sector #${state.practiceLevel} Cleared! Loading next...`, 1400);
    setTimeout(async () => {
      state.practiceLevel += 1;
      await loadPracticeStage();
    }, 1000);
    return;
  }

  state.stageCleared[state.stageIndex] = true;
  if (state.collectedStarThisFlight) {
    state.stageStars[state.stageIndex] = true;
  }
  updateHud();

  if (state.stageIndex < state.puzzle.stages.length - 1) {
    showToast(`Sector ${state.stageIndex + 1} Locked! Advancing...`, 1300);
    setTimeout(() => {
      state.stageIndex += 1;
      state.probe = null;
      state.probeTrail = [];
      state.collectedStarThisFlight = false;
      setStatusPill('READY TO LAUNCH', '');
      updateHud();
    }, 950);
  } else {
    showToast('All 3 Sectors Locked! Verifying replay on server...', 1800);
    await submitVerifiedDailyRun();
  }
}

async function submitVerifiedDailyRun() {
  const payload = {
    date: state.puzzle.date,
    username: usernameInput.value.trim() || 'u/orbit_pilot',
    shots: state.stageShots,
  };
  const res = await safeFetchJson('/api/score', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.ok && res.data?.verified) {
    state.streak = res.data.profile.streak;
    state.lastShareText = res.data.shareText;
    renderLeaderboard(res.data.leaderboard);
    updateHud();
    openResultsModal(res.data);
    return;
  }

  // Deterministic client-side replay verification fallback (e.g. logged-out guest viewer)
  const localVerif = verifyRunReplay(state.puzzle.date, state.stageShots);
  if (!localVerif.valid) {
    showToast(`Verification failed: ${res.data?.error || localVerif.reason || 'unknown'}`, 2600);
    return;
  }
  state.streak = Math.max(1, state.streak + 1);
  const shareText = formatRedditShareCard({
    dayNumber: localVerif.dayNumber,
    date: localVerif.date,
    rank: localVerif.rank,
    rankStars: localVerif.rankStars,
    totalShots: localVerif.totalShots,
    totalPar: localVerif.totalPar,
    streak: state.streak,
    stageBreakdown: localVerif.stageBreakdown,
    score: localVerif.score,
  });
  state.lastShareText = shareText;
  updateHud();
  openResultsModal({
    verified: true,
    verification: localVerif,
    position: 1,
    profile: { streak: state.streak },
    shareText,
  });
}

function openResultsModal(data) {
  const v = data.verification;
  resultsEyebrow.textContent = `ORBITLOCK DAILY #${v.dayNumber} · ${v.date} UTC`;
  resultsRankLetter.textContent = v.rank;
  resultsRankStars.textContent = '⭐'.repeat(v.rankStars);
  resShots.textContent = `${v.totalShots} / ${v.totalPar}`;
  resScore.textContent = v.score.toLocaleString();
  resRankPos.textContent = `#${data.position}`;
  resStreak.textContent = `🔥 ${data.profile.streak}`;

  resultsBreakdown.innerHTML = '';
  v.stageBreakdown.forEach((s, idx) => {
    const icon = s.shots <= s.par ? (s.collectedStar ? '🌟' : '🟢') : '🟡';
    const el = document.createElement('div');
    el.className = 'bd-chip';
    el.innerHTML = `<span>${icon} Sector ${idx + 1}</span><strong>${s.shots}/${s.par}</strong>`;
    resultsBreakdown.appendChild(el);
  });

  shareCardPreview.textContent = data.shareText;
  resultsModal.hidden = false;
}

// Rendering helpers
function drawBackground() {
  const grad = ctx.createRadialGradient(
    WORLD_WIDTH * 0.35,
    WORLD_HEIGHT * 0.28,
    30,
    WORLD_WIDTH * 0.5,
    WORLD_HEIGHT * 0.5,
    WORLD_WIDTH * 0.78
  );
  grad.addColorStop(0, '#101d3c');
  grad.addColorStop(0.55, '#081022');
  grad.addColorStop(1, '#040711');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, WORLD_WIDTH, WORLD_HEIGHT);

  // Subtle orbital coordinate grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.045)';
  ctx.lineWidth = 1;
  for (let x = 60; x < WORLD_WIDTH; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, WORLD_HEIGHT);
    ctx.stroke();
  }
  for (let y = 60; y < WORLD_HEIGHT; y += 60) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(WORLD_WIDTH, y);
    ctx.stroke();
  }

  // Twinkling stars
  for (const s of bgStars) {
    const twinkle = 0.65 + 0.35 * Math.sin(state.animClock * 1.6 + s.phase);
    ctx.fillStyle = `rgba(226, 232, 240, ${(s.alpha * twinkle).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawPlanets(stage) {
  for (const pl of stage.planets) {
    // Gravity field rings
    for (let r = 1; r <= 3; r += 1) {
      const ringRadius = pl.radius + r * 30;
      ctx.beginPath();
      ctx.arc(pl.x, pl.y, ringRadius, 0, Math.PI * 2);
      ctx.strokeStyle = pl.ring;
      ctx.lineWidth = r === 1 ? 1.5 : 1;
      ctx.setLineDash([5, 7]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Soft outer glow
    const glow = ctx.createRadialGradient(pl.x, pl.y, pl.radius * 0.5, pl.x, pl.y, pl.radius * 1.9);
    glow.addColorStop(0, pl.ring);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(pl.x, pl.y, pl.radius * 1.9, 0, Math.PI * 2);
    ctx.fill();

    // Planet body
    const bodyGrad = ctx.createRadialGradient(
      pl.x - pl.radius * 0.32,
      pl.y - pl.radius * 0.32,
      pl.radius * 0.15,
      pl.x,
      pl.y,
      pl.radius
    );
    bodyGrad.addColorStop(0, pl.core);
    bodyGrad.addColorStop(0.55, pl.color);
    bodyGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(pl.x, pl.y, pl.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Label
    ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.font = '600 10px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${pl.name} · G`, pl.x, pl.y + pl.radius + 14);
  }
}

function drawAsteroids(stage) {
  for (const a of stage.asteroids) {
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.rotate(state.animClock * 0.18);
    ctx.beginPath();
    a.shape.forEach((pt, i) => {
      if (i === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.closePath();
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
  }
}

function drawPortal(stage) {
  if (!stage.portal) return;
  const simT = state.flying ? state.simStep * DT : 0;
  const entry = getPortalPosition(stage.portal.entry, simT);
  const exit = getPortalPosition(stage.portal.exit, simT);

  // Dashed wormhole tether
  ctx.save();
  ctx.strokeStyle = stage.portal.color;
  ctx.globalAlpha = 0.25;
  ctx.setLineDash([6, 8]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(entry.x, entry.y);
  ctx.quadraticCurveTo(
    (entry.x + exit.x) / 2,
    Math.min(entry.y, exit.y) - 55,
    exit.x,
    exit.y
  );
  ctx.stroke();
  ctx.restore();

  [
    { pos: entry, label: 'IN' },
    { pos: exit, label: 'OUT' },
  ].forEach(({ pos, label }) => {
    const pulse = 1 + Math.sin(state.animClock * 4) * 0.08;
    const g = ctx.createRadialGradient(pos.x, pos.y, 4, pos.x, pos.y, pos.radius * 1.55);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.35, stage.portal.color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, pos.radius * 1.55 * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(pos.x, pos.y, pos.radius, 0, Math.PI * 2);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 9px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(label, pos.x, pos.y + pos.radius + 13);
  });
}

function drawStar(stage) {
  if (!stage.star || state.collectedStarThisFlight || state.stageStars[state.stageIndex]) return;
  const { x, y, radius } = stage.star;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(state.animClock * 1.1);
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? radius : radius * 0.45;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fillStyle = '#fbbf24';
  ctx.shadowColor = '#fbbf24';
  ctx.shadowBlur = 14;
  ctx.fill();
  ctx.restore();
}

function drawLauncherAndBeacon(stage) {
  // Home launcher planet
  const l = stage.launcher;
  const lGrad = ctx.createRadialGradient(l.x - 6, l.y - 6, 3, l.x, l.y, l.radius);
  lGrad.addColorStop(0, '#ffedd5');
  lGrad.addColorStop(0.5, '#ff4500');
  lGrad.addColorStop(1, '#7c2d12');
  ctx.fillStyle = lGrad;
  ctx.beginPath();
  ctx.arc(l.x, l.y, l.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Aiming vector indicator around launcher
  const tipX = l.x + Math.cos(state.aimAngle) * (l.radius + 14 + state.aimPower * 24);
  const tipY = l.y + Math.sin(state.aimAngle) * (l.radius + 14 + state.aimPower * 24);
  ctx.strokeStyle = '#ff6a2b';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(l.x + Math.cos(state.aimAngle) * l.radius, l.y + Math.sin(state.aimAngle) * l.radius);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();

  ctx.fillStyle = '#fed7aa';
  ctx.font = '700 10px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('LAUNCH', l.x, l.y + l.radius + 16);

  // Target beacon
  const b = stage.beacon;
  const pulse = 1 + Math.sin(state.animClock * 3.5) * 0.14;
  ctx.beginPath();
  ctx.arc(b.x, b.y, b.radius * 1.45 * pulse, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const bGrad = ctx.createRadialGradient(b.x, b.y, 2, b.x, b.y, b.radius);
  bGrad.addColorStop(0, '#ecfdf5');
  bGrad.addColorStop(0.55, '#34d399');
  bGrad.addColorStop(1, '#065f46');
  ctx.fillStyle = bGrad;
  ctx.beginPath();
  ctx.arc(b.x, b.y, b.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#a7f3d0';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.fillStyle = '#a7f3d0';
  ctx.font = '700 10px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('BEACON', b.x, b.y + b.radius + 16);
}

function drawPredictiveTrajectory(stage) {
  if (state.flying) return;
  const preview = simulateShot(
    stage,
    { angle: state.aimAngle, power: state.aimPower },
    { maxSteps: 190, recordTrail: true, trailStride: 3 }
  );

  for (let i = 0; i < preview.trail.length; i += 1) {
    const pt = preview.trail[i];
    const alpha = Math.max(0.12, 0.92 - (i / preview.trail.length) * 0.78);
    ctx.fillStyle = preview.hit
      ? `rgba(52, 211, 153, ${alpha.toFixed(2)})`
      : `rgba(56, 189, 248, ${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, i % 3 === 0 ? 3.1 : 2.1, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawTrailAndProbe(trail, probePos) {
  if (trail && trail.length > 1) {
    ctx.save();
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (let i = 1; i < trail.length; i += 1) {
      if (trail[i].portalJump) continue;
      const frac = i / trail.length;
      ctx.strokeStyle = `rgba(255, 138, 91, ${(0.18 + frac * 0.78).toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
      ctx.lineTo(trail[i].x, trail[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (probePos) {
    ctx.save();
    ctx.shadowColor = '#ff6a2b';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#fff7ed';
    ctx.beginPath();
    ctx.arc(probePos.x, probePos.y, PROBE_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ff4500';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}

function updateAndDrawParticles() {
  for (let i = state.particles.length - 1; i >= 0; i -= 1) {
    const pt = state.particles[i];
    pt.x += pt.vx * DT;
    pt.y += pt.vy * DT;
    pt.life -= DT;
    if (pt.life <= 0) {
      state.particles.splice(i, 1);
      continue;
    }
    ctx.fillStyle = pt.color;
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function renderFrame() {
  state.animClock += DT;
  if (state.flying) stepLiveFlight();

  drawBackground();
  const stage = currentStage();
  if (stage) {
    drawPlanets(stage);
    drawAsteroids(stage);
    drawPortal(stage);
    drawStar(stage);
    drawPredictiveTrajectory(stage);
    if (state.ghostTrail) {
      drawTrailAndProbe(state.ghostTrail.trail, state.ghostTrail.probe);
    }
    drawTrailAndProbe(state.probeTrail, state.probe);
    drawLauncherAndBeacon(stage);
  }
  updateAndDrawParticles();

  requestAnimationFrame(renderFrame);
}

// Pointer aiming on canvas (slingshot pull OR direct aim)
function canvasCoords(ev) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((ev.clientX - rect.left) / rect.width) * WORLD_WIDTH,
    y: ((ev.clientY - rect.top) / rect.height) * WORLD_HEIGHT,
  };
}

function applyPointerAim(pt) {
  const stage = currentStage();
  if (!stage || state.flying) return;
  const dx = pt.x - stage.launcher.x;
  const dy = pt.y - stage.launcher.y;
  state.aimAngle = Math.atan2(dy, dx);
  const d = Math.hypot(dx, dy);
  state.aimPower = Math.max(0.12, Math.min(1.0, (d - 20) / 210));
  updateHud();
}

canvas.addEventListener('pointerdown', (ev) => {
  if (state.flying) return;
  state.dragging = true;
  canvas.setPointerCapture(ev.pointerId);
  applyPointerAim(canvasCoords(ev));
});

canvas.addEventListener('pointermove', (ev) => {
  if (!state.dragging) return;
  applyPointerAim(canvasCoords(ev));
});

canvas.addEventListener('pointerup', (ev) => {
  if (!state.dragging) return;
  state.dragging = false;
  applyPointerAim(canvasCoords(ev));
  launchProbe();
});

// Keyboard accessibility & desktop precision controls
window.addEventListener('keydown', (ev) => {
  if (ev.target === usernameInput) return;
  if (ev.code === 'ArrowUp') {
    ev.preventDefault();
    state.aimAngle -= 0.03;
    updateHud();
  } else if (ev.code === 'ArrowDown') {
    ev.preventDefault();
    state.aimAngle += 0.03;
    updateHud();
  } else if (ev.code === 'ArrowRight') {
    ev.preventDefault();
    state.aimPower = Math.min(1.0, state.aimPower + 0.03);
    updateHud();
  } else if (ev.code === 'ArrowLeft') {
    ev.preventDefault();
    state.aimPower = Math.max(0.1, state.aimPower - 0.03);
    updateHud();
  } else if (ev.code === 'Space') {
    ev.preventDefault();
    launchProbe();
  } else if (ev.code === 'KeyR') {
    ev.preventDefault();
    resetCurrentStageFlight();
  }
});

function resetCurrentStageFlight() {
  state.flying = false;
  state.probe = null;
  state.probeTrail = [];
  state.ghostTrail = null;
  setStatusPill('READY TO LAUNCH', '');
  updateHud();
}

btnLaunch.addEventListener('click', launchProbe);
btnResetStage.addEventListener('click', resetCurrentStageFlight);
btnSoundToggle.addEventListener('click', () => {
  const muted = audio.toggleMute();
  btnSoundToggle.textContent = muted ? '🔇' : '🔊';
});
btnLeaderboardToggle.addEventListener('click', () => {
  sidePanel.classList.toggle('open');
});

btnModeDaily.addEventListener('click', () => {
  state.mode = 'daily';
  btnModeDaily.classList.add('active');
  btnModePractice.classList.remove('active');
  resetCurrentStageFlight();
  updateHud();
});

btnModePractice.addEventListener('click', async () => {
  state.mode = 'practice';
  btnModePractice.classList.add('active');
  btnModeDaily.classList.remove('active');
  await loadPracticeStage();
});

btnCopyShare.addEventListener('click', async () => {
  if (!state.lastShareText) return;
  try {
    await navigator.clipboard.writeText(state.lastShareText);
    btnCopyShare.textContent = '✓ Copied to Clipboard!';
  } catch {
    btnCopyShare.textContent = '✓ Ready to Paste!';
  }
  setTimeout(() => {
    btnCopyShare.textContent = '📋 Copy Reddit Share Card';
  }, 1800);
});

btnPlayPracticeFromModal.addEventListener('click', async () => {
  resultsModal.hidden = true;
  btnModePractice.click();
});

btnCloseModal.addEventListener('click', () => {
  resultsModal.hidden = true;
});

async function loadPracticeStage() {
  const res = await safeFetchJson(
    `/api/practice?seed=${encodeURIComponent(state.practiceSeed)}&level=${state.practiceLevel}`
  );
  state.practiceStage =
    res.ok && res.data?.stage
      ? res.data.stage
      : generatePracticeStage(state.practiceSeed, state.practiceLevel);
  resetCurrentStageFlight();
  updateHud();
}

async function init() {
  const params = new URLSearchParams(window.location.search);
  const dateParam = params.get('date');
  const demoMode = params.get('demo');

  const query = dateParam ? `?date=${encodeURIComponent(dateParam)}` : '';
  const res = await safeFetchJson(`/api/daily${query}`);
  if (res.ok && res.data?.puzzle) {
    state.puzzle = res.data.puzzle;
    if (res.data.redditUser && res.data.redditUser !== 'u/orbit_pilot') {
      usernameInput.value = res.data.redditUser;
    }
    if (res.data.profile && Number(res.data.profile.streak) > 0) {
      state.streak = Number(res.data.profile.streak);
    }
    renderLeaderboard(res.data.leaderboard || []);
  } else {
    const fallbackDate = normalizeDateStr(dateParam || undefined);
    state.puzzle = generateDailyPuzzle(fallbackDate);
    renderLeaderboard([]);
  }

  // Set a pleasing initial aim vector toward first stage slingshot arc
  const firstSols = findSolutionsForStage(state.puzzle.stages[0], 2);
  if (firstSols.length > 0) {
    state.aimAngle = firstSols[0].angle - 0.14;
    state.aimPower = Math.max(0.45, Math.min(0.9, firstSols[0].power));
  }

  if (demoMode === 'aim') {
    // Showcase Sector II with active portal + dual gravity wells + curved winning trajectory preview + active probe trail
    state.stageIndex = 1;
    state.stageCleared = [true, false, false];
    state.stageStars = [true, false, false];
    state.stageShots = [[{ angle: -0.2, power: 0.72 }], [], []];
    const stage2 = state.puzzle.stages[1];
    const sols = findSolutionsForStage(stage2, 3);
    if (sols.length > 0) {
      const sol = sols[0];
      state.aimAngle = sol.angle;
      state.aimPower = sol.power;
      const sim = simulateShot(stage2, sol, { recordTrail: true, trailStride: 1 });
      const cut = Math.max(10, Math.floor(sim.trail.length * 0.62));
      state.ghostTrail = {
        trail: sim.trail.slice(0, cut),
        probe: sim.trail[cut - 1],
      };
      setStatusPill('SLINGSHOT LOCK READY', 'flying');
    }
  } else if (demoMode === 'results') {
    // Execute a genuine 3-stage server-verified daily run so the results modal shows real verified data!
    const verifiedShots = [];
    for (let i = 0; i < state.puzzle.stages.length; i += 1) {
      const sols = findSolutionsForStage(state.puzzle.stages[i], 2);
      const sol = sols[0];
      if (i === 1) {
        // 4/5 total shots (1 + 2 + 1) => S-Rank!
        verifiedShots.push([
          { angle: sol.angle + 0.12, power: Math.max(0.3, sol.power - 0.1) },
          { angle: sol.angle, power: sol.power },
        ]);
      } else {
        verifiedShots.push([{ angle: sol.angle, power: sol.power }]);
      }
      state.stageCleared[i] = true;
      state.stageStars[i] = true;
    }
    state.stageIndex = 2;
    state.stageShots = verifiedShots;
    usernameInput.value = 'u/joyy28879';
    updateHud();
    await submitVerifiedDailyRun();
  }

  updateHud();
  requestAnimationFrame(renderFrame);
}

init();
