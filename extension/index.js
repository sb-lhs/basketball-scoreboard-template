'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PERIODS = [
  '1st Quarter',
  '2nd Quarter',
  '3rd Quarter',
  '4th Quarter',
  'Overtime',
  'Overtime 2',
  'Overtime 3',
  'Final'
];

// Team fouls reset when entering these periods. Overtime carries the 4th
// quarter total (and OT2 carries OT, and so on).
const FOUL_RESET_PERIODS = new Set(['2nd Quarter', '3rd Quarter', '4th Quarter']);

const SPLASH_BG = '/media/file/Basketball/Backgrounds/clean-plate.png';

// Bumped when the replicant layout changes. 2 = scoreboard/game, roster,
// gameLog and overlays are separate replicants (the old merged `bb` was split
// so a flyout press no longer rebroadcasts the whole roster).
const SPLIT_VERSION = 2;

// The media-library bundle serves /media/file/... from this directory.
const MEDIA_UPLOADS = path.join(__dirname, '..', '..', 'media-library', 'assets', 'uploads');
const LOGO_FOLDER = 'Basketball/Logos';

const CLOCK_KEYS = ['gameClock', 'shotClock'];

function newId(prefix) {
  return prefix + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
}

function blankSeason() {
  return { games: 0, points: 0, rebounds: 0, assists: 0, seconds: 0 };
}

function blankPlayer(data) {
  return {
    id: (data && data.id) || newId('p'),
    name: (data && data.name) || '',
    number: (data && data.number) || '',
    position: (data && data.position) || '',
    photo: (data && data.photo) || '',
    points: (data && data.points) | 0,
    rebounds: (data && data.rebounds) | 0,
    assists: (data && data.assists) | 0,
    fouls: Math.min(5, Math.max(0, (data && data.fouls) | 0)),
    season: Object.assign(blankSeason(), (data && data.season) || {})
  };
}

function blankTeam(id, name, abbr, gender, home) {
  return {
    id,
    name,
    abbr,
    color: '#1a3fd0',
    logo: '',
    home: !!home,
    gender: gender || '',
    players: [],
    startingFive: []
  };
}

function seedRoster() {
  const teams = {};
  const home = blankTeam('home', 'Home', 'HOM', '', true);
  const away = blankTeam('away', 'Away', 'AWY', '', false);
  teams[home.id] = home;
  teams[away.id] = away;
  return { version: 2, teams, activeHome: home.id, activeAway: away.id, finalized: false, seeded: true };
}

// Best-effort normalisation. Handles both the v2 teams registry and the old
// flat { home, opponents, activeOpponent } shape without throwing data away.
function normaliseRoster(v) {
  if (!v || typeof v !== 'object') return seedRoster();

  if (v.teams && typeof v.teams === 'object') {
    if (Object.keys(v.teams).length === 0 && v.seeded !== true) return seedRoster();
    const teams = {};
    for (const key of Object.keys(v.teams)) {
      const raw = v.teams[key] || {};
      const id = raw.id || key;
      const team = {
        id,
        name: raw.name || '',
        abbr: raw.abbr || '',
        color: raw.color || '#1a3fd0',
        logo: raw.logo || '',
        home: !!raw.home,
        gender: raw.gender || '',
        startingFive: Array.isArray(raw.startingFive)
          ? raw.startingFive.filter((x) => typeof x === 'string' && x).slice(0, 5)
          : [],
        players: Array.isArray(raw.players) ? raw.players.map(blankPlayer) : []
      };
      teams[id] = team;
    }
    const activeHome = teams[v.activeHome] ? v.activeHome : (Object.keys(teams).find((k) => teams[k].home) || '');
    const activeAway = teams[v.activeAway] ? v.activeAway : '';
    return { version: 2, teams, activeHome, activeAway, finalized: !!v.finalized, seeded: true };
  }

  // Old shape migration.
  if (Array.isArray(v.home) || (v.opponents && typeof v.opponents === 'object')) {
    const oldHome = Array.isArray(v.home) ? v.home : [];
    const oldOpp = v.opponents && typeof v.opponents === 'object' ? v.opponents : {};
    const oldOppNames = Object.keys(oldOpp).filter((k) => Array.isArray(oldOpp[k]) && oldOpp[k].length);
    // A blank legacy roster (the stock pre-upgrade value) is not worth
    // migrating — seed the default Home/Away teams instead.
    if (!oldHome.length && !oldOppNames.length) return seedRoster();

    const base = seedRoster();
    const teams = base.teams;
    const homeId = 'home-legacy';
    if (oldHome.length) {
      teams[homeId] = blankTeam(homeId, 'Home', 'HOM', '', true);
      teams[homeId].players = oldHome.map(blankPlayer);
    }
    let firstOpp = '';
    for (const name of Object.keys(oldOpp)) {
      const id = newId('team-');
      if (!firstOpp) firstOpp = id;
      teams[id] = blankTeam(id, name, name.slice(0, 3).toUpperCase(), '', false);
      teams[id].players = (oldOpp[name] || []).map(blankPlayer);
    }
    let activeAway = '';
    if (v.activeOpponent) {
      for (const id of Object.keys(teams)) {
        if (!teams[id].home && teams[id].name === v.activeOpponent) { activeAway = id; break; }
      }
    }
    if (!activeAway) activeAway = firstOpp;
    return { version: 2, teams, activeHome: (oldHome.length ? homeId : base.activeHome), activeAway, finalized: false, seeded: true };
  }

  return seedRoster();
}

// ---- lineup / playing-time normalisation ---------------------------------
function playerNumber(p) {
  const n = parseInt(String((p && p.number) || '').replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) ? n : 9999;
}

function sortedPlayers(team) {
  return ((team && team.players) || []).slice().sort((a, b) => {
    const d = playerNumber(a) - playerNumber(b);
    return d || String(a.name || '').localeCompare(String(b.name || ''));
  });
}

function startersFor(team) {
  const players = sortedPlayers(team);
  const out = [];
  const saved = team && Array.isArray(team.startingFive) ? team.startingFive : [];
  for (const id of saved) {
    if (out.length >= 5) break;
    if (out.indexOf(id) === -1 && players.some((p) => p.id === id)) out.push(id);
  }
  for (const p of players) {
    if (out.length >= 5) break;
    if (out.indexOf(p.id) === -1) out.push(p.id);
  }
  return out;
}

function sideStarters(roster, side) {
  const teamId = side === 'home' ? roster.activeHome : roster.activeAway;
  return teamId && roster.teams ? startersFor(roster.teams[teamId]) : [];
}

// An untouched game is the only time it is safe to guess a lineup after an
// upgrade: Q1, 10:00 on the clock, 0–0 and not running.
function isFreshGame(b) {
  return !!b && b.period === '1st Quarter' &&
    !!b.home && !!b.away &&
    (b.home.score | 0) === 0 && (b.away.score | 0) === 0 &&
    !!b.gameClock && (b.gameClock.seconds | 0) === 600 && !b.gameClock.running;
}

function normaliseLineup(v) {
  const out = { home: [], away: [] };
  for (const side of ['home', 'away']) {
    const arr = v && Array.isArray(v[side]) ? v[side] : [];
    const seen = new Set();
    for (const id of arr) {
      if (typeof id === 'string' && id && !seen.has(id) && out[side].length < 5) {
        seen.add(id);
        out[side].push(id);
      }
    }
  }
  return out;
}

function normalisePlayTime(v) {
  const out = { home: {}, away: {} };
  for (const side of ['home', 'away']) {
    const src = v && v[side] && typeof v[side] === 'object' ? v[side] : {};
    for (const id of Object.keys(src)) {
      const secs = src[id];
      if (typeof id === 'string' && id && Number.isFinite(secs)) {
        out[side][id] = Math.max(0, Math.floor(secs));
      }
    }
  }
  return out;
}

// ---- clocks --------------------------------------------------------------
// `seconds` is the authoritative value. While `running`, clients (and the
// extension) derive the display from `startedAt`, so no per-second replicant
// write is needed. When stopped, `seconds` is exactly what every dashboard
// shows and what gets written next.
function clockSeconds(c) {
  if (!c) return 0;
  const base = Math.max(0, c.seconds | 0);
  if (!c.running) return base;
  const startedAt = Number(c.startedAt) || 0;
  if (!startedAt) return base;
  const elapsed = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  return Math.max(0, base - elapsed);
}

function normaliseClock(c) {
  const seconds = Math.max(0, (c && c.seconds) | 0);
  const running = !!(c && c.running) && seconds > 0;
  let startedAt = running ? (Number(c && c.startedAt) || 0) : 0;
  if (running && !startedAt) startedAt = Date.now();
  return { seconds, running, startedAt };
}

function defaultFlyout() {
  return {
    visible: false, mode: 'card', kicker: '', title: '', sub: '',
    side: 'center', accent: '', autoHideAfter: 0, token: ''
  };
}

function defaultLowerThird() {
  return { visible: false, name: '', role: '', stat: '', accent: '', holdSeconds: 9 };
}

function defaultPlayerSplash() {
  return {
    visible: false,
    team: 'home',
    playerId: '',
    name: '',
    number: '',
    position: '',
    points: 0,
    rebounds: 0,
    assists: 0,
    photo: '',
    logo: '',
    background: SPLASH_BG,
    accent: '#1a3fd0',
    holdSeconds: 9
  };
}

function defaultOverlays() {
  return {
    splashConfig: { background: SPLASH_BG, accent: '#1a3fd0', holdSeconds: 9 },
    flyout: defaultFlyout(),
    lowerThird: defaultLowerThird(),
    branding: { image: '', line1: 'THE', line2: 'DEN' },
    playerSplash: defaultPlayerSplash()
  };
}

function defaultGame() {
  return { lineup: { home: [], away: [] }, playTime: { home: {}, away: {} }, accrualStartedAt: 0 };
}

module.exports = function (nodecg) {
  // ---- replicants ----------------------------------------------------------
  const rep = nodecg.Replicant('scoreboard', { defaultValue: {
    home: { name: 'HOME', abbr: 'HOME', color: '#ffffff', logo: '', score: 0, timeouts: 5, fouls: 0, bonus: false },
    away: { name: 'AWAY', abbr: 'AWAY', color: '#000000', logo: '', score: 0, timeouts: 5, fouls: 0, bonus: false },
    gameClock: { seconds: 600, running: false, startedAt: 0 },
    shotClock: { seconds: 24, running: false, startedAt: 0 },
    period: '1st Quarter',
    possession: null,
    possessionArrow: null,
    textMode: 'abbr',
    showShotClock: true,
    timeoutSlots: 5,
    view: 'bar'
  } });

  const gameRep = nodecg.Replicant('game', { defaultValue: defaultGame() });
  const rosterRep = nodecg.Replicant('roster', { defaultValue: seedRoster() });
  const logRep = nodecg.Replicant('gameLog', { defaultValue: { games: [] } });
  const overlaysRep = nodecg.Replicant('overlays', { defaultValue: defaultOverlays() });
  const metaRep = nodecg.Replicant('meta', { defaultValue: { splitVersion: 0 } });

  // Legacy merged replicant. Read once for the split migration; no client
  // subscribes to it any more, so it never travels over the wire.
  const legacyBbRep = nodecg.Replicant('bb');

  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // ---- turn inline base64 images into media-library URLs -------------------
  // Older roster edits stored uploads as `data:` URIs, which made the roster
  // (and every replicant broadcast) hundreds of kilobytes. This writes each
  // distinct image once and replaces the value with /media/file/...
  function dataUriToFile(value, folder, stem) {
    if (typeof value !== 'string' || value.indexOf('data:') !== 0) return '';
    const m = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(value);
    if (!m) return '';
    const mime = m[1].toLowerCase();
    const ext = mime === 'image/jpeg' ? 'jpg'
      : mime === 'image/svg+xml' ? 'svg'
        : mime === 'image/webp' ? 'webp'
          : mime === 'image/gif' ? 'gif'
            : 'png';
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return '';
    const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
    const parts = String(folder || LOGO_FOLDER).split('/').filter(Boolean);
    const name = `${stem || 'image'}-${hash}.${ext}`;
    const dir = path.join(MEDIA_UPLOADS, ...parts);
    try {
      fs.mkdirSync(dir, { recursive: true });
      const full = path.join(dir, name);
      if (!fs.existsSync(full)) fs.writeFileSync(full, buf);
    } catch (e) {
      nodecg.log.warn('basketball-scoreboard: could not store inline image:', e.message);
      return '';
    }
    const rel = parts.map(encodeURIComponent).join('/');
    return '/media/file/' + rel + '/' + encodeURIComponent(name);
  }

  function mediaUrl(value, folder, stem) {
    if (typeof value !== 'string' || value.indexOf('data:') !== 0) return value;
    return dataUriToFile(value, folder, stem) || value;
  }

  function cleanRosterMedia(roster) {
    let changed = false;
    if (!roster || !roster.teams) return { roster, changed };
    const next = copy(roster);
    for (const id of Object.keys(next.teams)) {
      const team = next.teams[id];
      if (!team) continue;
      const logo = mediaUrl(team.logo, LOGO_FOLDER, 'team-' + id);
      if (logo !== team.logo) { team.logo = logo; changed = true; }
      for (const p of (team.players || [])) {
        const photo = mediaUrl(p.photo, LOGO_FOLDER, 'player-' + p.id);
        if (photo !== p.photo) { p.photo = photo; changed = true; }
      }
    }
    return { roster: next, changed };
  }

  function cleanBoardMedia(board) {
    let changed = false;
    if (!board || !board.home || !board.away) return { board, changed };
    const next = copy(board);
    for (const side of ['home', 'away']) {
      const logo = mediaUrl(next[side].logo, LOGO_FOLDER, side + '-logo');
      if (logo !== next[side].logo) { next[side].logo = logo; changed = true; }
    }
    return { board: next, changed };
  }

  function cleanOverlayMedia(overlays) {
    let changed = false;
    const next = copy(overlays) || defaultOverlays();
    if (next.playerSplash) {
      const logo = mediaUrl(next.playerSplash.logo, LOGO_FOLDER, 'playersplash-logo');
      if (logo !== next.playerSplash.logo) { next.playerSplash.logo = logo; changed = true; }
      const photo = mediaUrl(next.playerSplash.photo, LOGO_FOLDER, 'playersplash-photo');
      if (photo !== next.playerSplash.photo) { next.playerSplash.photo = photo; changed = true; }
    }
    if (next.branding) {
      const image = mediaUrl(next.branding.image, LOGO_FOLDER, 'branding');
      if (image !== next.branding.image) { next.branding.image = image; changed = true; }
    }
    if (next.splashConfig) {
      const bg = mediaUrl(next.splashConfig.background, 'Basketball/Backgrounds', 'splash');
      if (bg !== next.splashConfig.background) { next.splashConfig.background = bg; changed = true; }
    }
    return { overlays: next, changed };
  }

  // ---- boot: migrate the merged `bb` into the split replicants ------------
  const oldBoard = copy(rep.value) || {};
  const oldBb = copy(legacyBbRep.value) || {};
  const splitNow = (Number(metaRep.value && metaRep.value.splitVersion) || 0) < SPLIT_VERSION;

  let rosterInit;
  let logInit;
  let overlaysInit;
  let gameInit;

  if (splitNow) {
    rosterInit = oldBb.roster || copy(rosterRep.value) || seedRoster();
    logInit = oldBb.gameLog || copy(logRep.value) || { games: [] };
    overlaysInit = {
      splashConfig: oldBb.splashConfig,
      flyout: oldBb.flyout,
      lowerThird: oldBb.lowerThird,
      branding: oldBb.branding,
      playerSplash: oldBb.playerSplash
    };
    gameInit = {
      lineup: oldBoard.lineup || (oldBb.roster && oldBb.roster.lineup) || { home: [], away: [] },
      playTime: oldBoard.playTime || (oldBb.roster && oldBb.roster.playTime) || { home: {}, away: {} },
      accrualStartedAt: 0
    };
  } else {
    rosterInit = copy(rosterRep.value) || seedRoster();
    logInit = copy(logRep.value) || { games: [] };
    overlaysInit = copy(overlaysRep.value) || defaultOverlays();
    gameInit = copy(gameRep.value) || defaultGame();
  }

  rosterInit = normaliseRoster(rosterInit);
  logInit = { games: Array.isArray(logInit && logInit.games) ? logInit.games : [] };

  const defaults = defaultOverlays();
  const splashInit = Object.assign({}, defaults.splashConfig, overlaysInit.splashConfig || {});
  if (!splashInit.background) splashInit.background = SPLASH_BG;
  splashInit.holdSeconds = Math.min(60, Math.max(1, (splashInit.holdSeconds | 0) || 9));

  const flInit = Object.assign({}, defaults.flyout, overlaysInit.flyout || {});
  flInit.visible = !!flInit.visible;
  flInit.mode = ['card', 'oneLine', 'center'].indexOf(flInit.mode) >= 0 ? flInit.mode : 'card';
  flInit.side = ['home', 'away', 'center'].indexOf(flInit.side) >= 0 ? flInit.side : 'center';
  flInit.kicker = String(flInit.kicker || '');
  flInit.title = String(flInit.title || '');
  flInit.sub = String(flInit.sub || '');
  flInit.accent = String(flInit.accent || '').slice(0, 32);
  flInit.autoHideAfter = Math.min(60000, Math.max(0, flInit.autoHideAfter | 0));
  flInit.token = String(flInit.token || '');

  const ltInit = Object.assign({}, defaults.lowerThird, overlaysInit.lowerThird || {});
  ltInit.visible = !!ltInit.visible;
  ltInit.holdSeconds = Math.min(60, Math.max(1, (ltInit.holdSeconds | 0) || 9));

  const brandInit = Object.assign({}, defaults.branding, overlaysInit.branding || {});
  brandInit.image = String(brandInit.image || '');
  brandInit.line1 = String(brandInit.line1 || '').slice(0, 40);
  brandInit.line2 = String(brandInit.line2 || '').slice(0, 40);

  const psInit = Object.assign({}, defaults.playerSplash, overlaysInit.playerSplash || {});
  psInit.visible = !!psInit.visible;
  psInit.holdSeconds = Math.min(60, Math.max(1, (psInit.holdSeconds | 0) || 9));

  const overlaysFinal = {
    splashConfig: splashInit,
    flyout: flInit,
    lowerThird: ltInit,
    branding: brandInit,
    playerSplash: psInit
  };

  // ---- scoreboard normalisation -------------------------------------------
  const boardInit = copy(oldBoard);
  if (boardInit && boardInit.home && boardInit.away) {
    boardInit.textMode = boardInit.textMode === 'name' ? 'name' : 'abbr';
    boardInit.showShotClock = boardInit.showShotClock !== false;
    const slots = boardInit.timeoutSlots | 0;
    boardInit.timeoutSlots = Math.min(7, Math.max(1, slots || 5));
    for (const key of CLOCK_KEYS) {
      let c = normaliseClock(boardInit[key]);
      if (c.running) {
        // The server may have been down mid-clock; keep the remaining time
        // and rebase so connected clients agree on the new start instant.
        const remaining = clockSeconds(c);
        c = remaining > 0
          ? { seconds: remaining, running: true, startedAt: Date.now() }
          : { seconds: 0, running: false, startedAt: 0 };
      }
      boardInit[key] = c;
    }
    delete boardInit.lineup;
    delete boardInit.playTime;
  }

  // ---- game normalisation --------------------------------------------------
  const gameFinal = {
    lineup: normaliseLineup((splitNow ? gameInit.lineup : gameInit.lineup)),
    playTime: normalisePlayTime(gameInit.playTime),
    accrualStartedAt: Math.max(0, Number(gameInit.accrualStartedAt) || 0)
  };
  if (splitNow && !oldBoard.lineup && isFreshGame(boardInit)) {
    gameFinal.lineup = {
      home: sideStarters(rosterInit, 'home'),
      away: sideStarters(rosterInit, 'away')
    };
  }

  // ---- write the normalised values ----------------------------------------
  if (!same(rosterRep.value, rosterInit)) rosterRep.value = rosterInit;
  if (!same(logRep.value, logInit)) logRep.value = logInit;
  if (!same(overlaysRep.value, overlaysFinal)) overlaysRep.value = overlaysFinal;
  if (!same(gameRep.value, gameFinal)) gameRep.value = gameFinal;
  if (boardInit && boardInit.home && boardInit.away) rep.value = boardInit;
  if (splitNow && (!metaRep.value || metaRep.value.splitVersion !== SPLIT_VERSION)) {
    metaRep.value = { splitVersion: SPLIT_VERSION };
  }

  // ---- one-time inline-image cleanup (runs after the split) ---------------
  {
    const rb = cleanRosterMedia(rosterRep.value);
    if (rb.changed) rosterRep.value = rb.roster;
    const bd = cleanBoardMedia(rep.value);
    if (bd.changed) rep.value = bd.board;
    const ov = cleanOverlayMedia(overlaysRep.value);
    if (ov.changed) overlaysRep.value = ov.overlays;
  }

  // The merged `bb` replicant is dead weight after the split. Nothing
  // subscribes to it any more, but clearing it also flushes the old payload
  // from the database instead of keeping hundreds of kilobytes around.
  if (splitNow && legacyBbRep.value) {
    try { legacyBbRep.value = {}; } catch (e) {
      nodecg.log.warn('basketball-scoreboard: could not clear legacy bb:', e.message);
    }
  }

  // ---- clocks: no per-second writes ---------------------------------------
  // A single timeout per clock stops it at 00:00. Clients interpolate from
  // `seconds` + `startedAt` between state changes.
  let clockTimer = null;

  function scheduleClockTimer() {
    if (clockTimer) { clearTimeout(clockTimer); clockTimer = null; }
    const v = rep.value;
    if (!v) return;
    let wait = Infinity;
    for (const key of CLOCK_KEYS) {
      const c = v[key];
      if (c && c.running) wait = Math.min(wait, clockSeconds(c) * 1000 + 25);
    }
    if (!Number.isFinite(wait)) return;
    clockTimer = setTimeout(onClockExpired, Math.max(0, wait));
  }

  function onClockExpired() {
    clockTimer = null;
    const v = rep.value;
    if (!v) return;
    const next = { ...v };
    let changed = false;
    for (const key of CLOCK_KEYS) {
      const c = next[key];
      if (c && c.running && clockSeconds(c) <= 0) {
        next[key] = { seconds: 0, running: false, startedAt: 0 };
        changed = true;
      }
    }
    if (changed) {
      if (next.gameClock && !next.gameClock.running) flushPlayTime(Date.now(), false);
      rep.value = next;
    }
    scheduleClockTimer();
  }

  // ---- playing time --------------------------------------------------------
  // `game.playTime` is accumulated whole seconds. `accrualStartedAt` marks the
  // last time the on-floor lineup was credited and lets dashboards show live
  // minutes without a per-second broadcast.
  function flushPlayTime(untilMs, keepRunning) {
    const g = copy(gameRep.value) || defaultGame();
    const start = Math.max(0, Number(g.accrualStartedAt) || 0);
    if (!start) {
      if (!keepRunning && g.accrualStartedAt) { g.accrualStartedAt = 0; gameRep.value = g; }
      return;
    }
    const elapsed = Math.max(0, Math.floor((untilMs - start) / 1000));
    if (elapsed > 0) {
      const lineup = normaliseLineup(g.lineup);
      const pt = normalisePlayTime(g.playTime);
      for (const side of ['home', 'away']) {
        for (const id of lineup[side]) {
          pt[side][id] = Math.max(0, (pt[side][id] | 0) + elapsed);
        }
      }
      g.lineup = lineup;
      g.playTime = pt;
    }
    g.accrualStartedAt = keepRunning ? untilMs : 0;
    gameRep.value = g;
  }

  let lastGameRunning = !!(rep.value && rep.value.gameClock && rep.value.gameClock.running);
  let lastShotRunning = !!(rep.value && rep.value.shotClock && rep.value.shotClock.running);
  // Last game-clock value the extension saw. While a run is in flight its
  // `seconds` stays the value the run started from, which the stop handler
  // below uses to derive how much time the *stopping dashboard* says elapsed.
  let prevGameClock = (rep.value && rep.value.gameClock)
    ? { seconds: Math.max(0, rep.value.gameClock.seconds | 0), running: !!rep.value.gameClock.running, startedAt: Number(rep.value.gameClock.startedAt) || 0 }
    : { seconds: 0, running: false, startedAt: 0 };
  // The on-court five, as last seen by the extension. A dashboard substitution
  // changes `game.lineup`; the handler below credits the old five up to now.
  let lastLineup = normaliseLineup(gameRep.value && gameRep.value.lineup);
  if (lastGameRunning) {
    const g = copy(gameRep.value) || defaultGame();
    g.accrualStartedAt = Number(rep.value.gameClock.startedAt) || Date.now();
    gameRep.value = g;
  }

  gameRep.on('change', (nv) => {
    if (!nv) return;
    const lineup = normaliseLineup(nv.lineup);
    if (JSON.stringify(lineup) === JSON.stringify(lastLineup)) return;
    const prev = lastLineup;
    lastLineup = lineup;
    if (!lastGameRunning) return;
    const start = Math.max(0, Number(nv.accrualStartedAt) || 0);
    if (!start) return;
    const elapsed = Math.max(0, Math.floor((Date.now() - start) / 1000));
    if (elapsed <= 0) return;
    const g = copy(nv);
    const pt = normalisePlayTime(g.playTime);
    for (const side of ['home', 'away']) {
      for (const id of prev[side]) pt[side][id] = Math.max(0, (pt[side][id] | 0) + elapsed);
    }
    g.playTime = pt;
    g.accrualStartedAt = Date.now();
    gameRep.value = g;
  });

  // ---- scoreboard change: clocks + period foul reset ----------------------
  let lastPeriod = rep.value ? rep.value.period : '1st Quarter';
  let lastClockKey = '';

  rep.on('change', (nv) => {
    if (!nv) return;

    // The extension owns `startedAt`. A dashboard writes its estimate of
    // server time when it presses START, but a skewed dashboard clock would
    // put `startedAt` in the wrong frame: every other clock (and this
    // extension's expiry timer) would then see elapsed clamped at 0 —
    // static at the start value — and a later STOP would freeze that wrong
    // frame, jumping the clock back. Restamp with server time on the
    // stopped->running transition (and whenever a running clock arrives
    // with no startedAt); the stamped write re-enters this handler with the
    // trackers already updated, so it cannot loop.
    const gameRunningNow = !!(nv.gameClock && nv.gameClock.running);
    const shotRunningNow = !!(nv.shotClock && nv.shotClock.running);
    let stamped = null;
    for (const [key, wasRunning, isRunning] of [
      ['gameClock', lastGameRunning, gameRunningNow],
      ['shotClock', lastShotRunning, shotRunningNow]
    ]) {
      const c = nv[key];
      if (!c || !isRunning) continue;
      if (!wasRunning || !Number(c.startedAt)) {
        stamped = stamped || { ...nv };
        stamped[key] = { seconds: Math.max(0, c.seconds | 0), running: true, startedAt: Date.now() };
      }
    }
    if (stamped) {
      if (gameRunningNow && !lastGameRunning) {
        const g = copy(gameRep.value) || defaultGame();
        g.accrualStartedAt = stamped.gameClock.startedAt;
        gameRep.value = g;
      }
      lastGameRunning = gameRunningNow;
      lastShotRunning = shotRunningNow;
      if (stamped.gameClock) prevGameClock = { ...stamped.gameClock };
      rep.value = stamped;
      return;
    }

    const running = gameRunningNow;
    if (running && !lastGameRunning) {
      const g = copy(gameRep.value) || defaultGame();
      g.accrualStartedAt = Number(nv.gameClock.startedAt) || Date.now();
      gameRep.value = g;
    } else if (!running && lastGameRunning) {
      // STOP is client-authoritative: the stopping dashboard froze its
      // displayed value into `seconds`, and the server adopts that value
      // verbatim (nothing above rewrites it) instead of re-deriving the
      // stopped time from the server clock. Play time is credited by the
      // same client-side delta — the run's start value minus the frozen
      // value — so player minutes always agree with the clock the operator
      // stopped on, even if the operator's frame differs from the server's.
      // The server-elapsed fallback covers writes where the frozen value
      // cannot be a delta (e.g. the clock was also set upward in the same
      // write, so frozen > start value). Natural expiry (checkExpiry) is
      // server-initiated and keeps the server elapsed path.
      const frozen = Math.max(0, (nv.gameClock && nv.gameClock.seconds) | 0);
      const base = Math.max(0, prevGameClock.seconds | 0);
      const accrualStart = Math.max(0, Number(gameRep.value && gameRep.value.accrualStartedAt) || 0);
      if (accrualStart && frozen <= base) {
        flushPlayTime(accrualStart + (base - frozen) * 1000, false);
      } else {
        flushPlayTime(Date.now(), false);
      }
    }
    lastGameRunning = running;
    if (nv.gameClock) {
      prevGameClock = { seconds: Math.max(0, nv.gameClock.seconds | 0), running: !!nv.gameClock.running, startedAt: Number(nv.gameClock.startedAt) || 0 };
    }

    const key = JSON.stringify(nv.gameClock) + '|' + JSON.stringify(nv.shotClock);
    if (key !== lastClockKey) {
      lastClockKey = key;
      scheduleClockTimer();
    }

    const nextPeriod = nv.period;
    if (nextPeriod !== lastPeriod) {
      const prev = lastPeriod;
      lastPeriod = nextPeriod;
      if (FOUL_RESET_PERIODS.has(nextPeriod) && prev !== nextPeriod) {
        rep.value = {
          ...rep.value,
          home: { ...rep.value.home, fouls: 0, bonus: false },
          away: { ...rep.value.away, fouls: 0, bonus: false }
        };
      }
    }
  });

  scheduleClockTimer();

  // ---- roster change: identity sync + lineup cleanup ----------------------
  // Roster edits should reach the on-air scorebug even when no dashboard page
  // is open. Scores, fouls and clocks are never touched here.
  rosterRep.on('change', (nv) => {
    if (!nv || !nv.teams || !rep.value) return;

    const next = { ...rep.value };
    let changed = false;
    for (const side of ['home', 'away']) {
      const teamId = side === 'home' ? nv.activeHome : nv.activeAway;
      const team = teamId ? nv.teams[teamId] : null;
      if (!team) continue;
      const cur = next[side];
      const id = {
        name: team.name || cur.name,
        abbr: team.abbr || cur.abbr,
        color: team.color || cur.color,
        logo: team.logo || ''
      };
      if (cur.name !== id.name || cur.abbr !== id.abbr || cur.color !== id.color || cur.logo !== id.logo) {
        next[side] = { ...cur, ...id };
        changed = true;
      }
    }
    if (changed) rep.value = next;

    const g = copy(gameRep.value);
    if (!g) return;
    let gameChanged = false;
    const lineup = normaliseLineup(g.lineup);
    for (const side of ['home', 'away']) {
      const teamId = side === 'home' ? nv.activeHome : nv.activeAway;
      const team = teamId ? nv.teams[teamId] : null;
      const valid = new Set(((team && team.players) || []).map((p) => p.id));
      const filtered = lineup[side].filter((id) => valid.has(id)).slice(0, 5);
      if (filtered.length !== lineup[side].length) { lineup[side] = filtered; gameChanged = true; }
    }
    if (gameChanged) {
      // Credit the old five before dropping players who no longer exist.
      if (lastGameRunning) flushPlayTime(Date.now(), true);
      const after = copy(gameRep.value) || defaultGame();
      after.lineup = lineup;
      if (!lastGameRunning) after.accrualStartedAt = 0;
      gameRep.value = after;
    }
  });

  // ---- overlays: player splash auto-hide, one at a time -------------------
  let psGen = 0;
  let psKey = '';

  overlaysRep.on('change', (nv) => {
    const ps = nv && nv.playerSplash;
    if (!ps || !ps.visible) { psKey = ''; psGen++; return; }
    const key = [ps.visible, ps.playerId, ps.name, ps.holdSeconds].join('|');
    if (key === psKey) return;
    psKey = key;
    const g = ++psGen;
    const hold = Math.min(60, Math.max(1, (ps.holdSeconds | 0) || 9));
    setTimeout(() => {
      if (psGen !== g) return;
      const live = overlaysRep.value && overlaysRep.value.playerSplash;
      if (live && live.visible) {
        overlaysRep.value = { ...overlaysRep.value, playerSplash: { ...live, visible: false } };
      }
    }, hold * 1000);
  });

  nodecg.listenFor('showPlayerSplash', (data) => {
    if (!data || !overlaysRep.value) return;
    const cfg = overlaysRep.value.splashConfig || {};
    const base = overlaysRep.value.playerSplash || defaultPlayerSplash();
    const next = {
      ...base,
      background: cfg.background || SPLASH_BG,
      accent: cfg.accent || '#1a3fd0',
      holdSeconds: cfg.holdSeconds || 9
    };
    for (const k of ['team', 'playerId', 'name', 'number', 'position', 'points', 'rebounds', 'assists', 'photo', 'logo', 'background', 'accent', 'holdSeconds']) {
      if (data[k] !== undefined) next[k] = data[k];
    }
    next.visible = true;
    overlaysRep.value = { ...overlaysRep.value, playerSplash: next };
  });

  nodecg.listenFor('hidePlayerSplash', () => {
    if (!overlaysRep.value) return;
    overlaysRep.value = {
      ...overlaysRep.value,
      playerSplash: { ...overlaysRep.value.playerSplash, visible: false }
    };
  });

  // ---- misc ----------------------------------------------------------------
  nodecg.listenFor('resetClocks', () => {
    if (!rep.value) return;
    rep.value.gameClock = { seconds: 600, running: false, startedAt: 0 };
    rep.value.shotClock = { seconds: 24, running: false, startedAt: 0 };
  });

  // NodeCG acknowledgements are error-first and the handler receives
  // `(data, ack)`: reply with `ack(null, value)`. (Taking the callback as
  // the first argument never fires — the first argument is the payload,
  // null when the client sends none — so the reply is silently dropped.)
  nodecg.listenFor('periods', (data, ack) => {
    if (ack && !ack.handled) ack(null, PERIODS);
  });

  // One round-trip lets every client turn its own wall clock into the server's
  // wall clock. The running-clock display is interpolated locally from
  // `startedAt`, so a client whose clock is off would otherwise show the wrong
  // time until the next state change.
  nodecg.listenFor('bb:time', (data, ack) => {
    if (ack && !ack.handled) ack(null, Date.now());
  });

  nodecg.log.info('basketball-scoreboard extension mounted');
};
