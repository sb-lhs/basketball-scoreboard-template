'use strict';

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

// Build the merged `bb` default: fresh installs and pre-merge installs both
// funnel through the boot-time normalisation below (which also imports the
// old standalone replicants on first boot after this change).
function defaultState() {
  return {
    roster: seedRoster(),
    splashConfig: { background: SPLASH_BG, accent: '#1a3fd0', holdSeconds: 9 },
    gameLog: { games: [] },
    flyout: {
      visible: false, mode: 'card', kicker: '', title: '', sub: '',
      side: 'center', accent: '', autoHideAfter: 0, token: ''
    },
    lowerThird: { visible: false, name: '', role: '', stat: '', accent: '', holdSeconds: 9 },
    branding: { image: '', line1: 'THE', line2: 'DEN' },
    playerSplash: {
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
    },
    legacyImported: false
  };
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

function normaliseBoard(v, roster) {
  const board = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : null;
  if (!board || !board.home || !board.away) return board;

  // Minutes: keep every earned second, discard junk keys/values.
  const rawPt = board.playTime && typeof board.playTime === 'object' ? board.playTime : {};
  const playTime = { home: {}, away: {} };
  for (const side of ['home', 'away']) {
    const src = rawPt[side] && typeof rawPt[side] === 'object' ? rawPt[side] : {};
    for (const id of Object.keys(src)) {
      const secs = src[id];
      if (typeof id === 'string' && id && Number.isFinite(secs)) {
        playTime[side][id] = Math.max(0, Math.floor(secs));
      }
    }
  }
  board.playTime = playTime;

  // Lineup: dedupe and cap at five. If the field is missing entirely, only
  // fill it on a fresh game; otherwise leave it empty for the operator to set.
  const rawLineup = board.lineup && typeof board.lineup === 'object' ? board.lineup : null;
  const lineup = { home: [], away: [] };
  for (const side of ['home', 'away']) {
    const arr = rawLineup && Array.isArray(rawLineup[side]) ? rawLineup[side] : [];
    const seen = new Set();
    for (const id of arr) {
      if (typeof id === 'string' && id && !seen.has(id) && lineup[side].length < 5) {
        seen.add(id);
        lineup[side].push(id);
      }
    }
  }
  if (rawLineup) {
    board.lineup = lineup;
  } else if (isFreshGame(board)) {
    board.lineup = { home: sideStarters(roster, 'home'), away: sideStarters(roster, 'away') };
  } else {
    board.lineup = { home: [], away: [] };
  }
  return board;
}

module.exports = function (nodecg) {
  const rep = nodecg.Replicant('scoreboard', { defaultValue: {
    home: { name: 'HOME', abbr: 'HOME', color: '#ffffff', logo: '', score: 0, timeouts: 5, fouls: 0, bonus: false },
    away: { name: 'AWAY', abbr: 'AWAY', color: '#000000', logo: '', score: 0, timeouts: 5, fouls: 0, bonus: false },
    gameClock: { seconds: 600, running: false },
    shotClock: { seconds: 24, running: false },
    period: '1st Quarter',
    possession: null,
    possessionArrow: null,
    textMode: 'abbr',
    showShotClock: true,
    timeoutSlots: 5,
    view: 'bar'
  } });

  const bb = nodecg.Replicant('bb', { defaultValue: defaultState() });

  // ---- one-time import of the pre-merge standalone replicants -------------
  // Rollback-friendly: the old SQLite rows are never modified or deleted.
  const copy = function (v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
  const legacy = function (name) {
    try { const r = nodecg.Replicant(name); return copy(r.value); } catch (e) { return undefined; }
  };

  const cur = copy(bb.value) || {};
  let rosterInit = cur.roster;
  let splashInit = cur.splashConfig;
  let logInit = cur.gameLog;
  let flInit = cur.flyout;
  let ltInit = cur.lowerThird;
  let psInit = cur.playerSplash;
  let brandInit = cur.branding;

  if (cur.legacyImported !== true) {
    const lr = legacy('roster');       if (lr) rosterInit = lr;
    const ls = legacy('splashConfig'); if (ls) splashInit = ls;
    const lg = legacy('gameLog');      if (lg) logInit = lg;
    const lf = legacy('flyout');       if (lf) flInit = lf;
    const lp = legacy('playerSplash'); if (lp) psInit = lp;
  }

  const FLYOUT_DEFAULT = {
    visible: false, mode: 'card', kicker: '', title: '', sub: '',
    side: 'center', accent: '', autoHideAfter: 0, token: ''
  };
  const FLYOUT_MODES = ['card', 'oneLine', 'center'];
  const FLYOUT_SIDES = ['home', 'away', 'center'];
  const LOWERTHIRD_DEFAULT = { visible: false, name: '', role: '', stat: '', accent: '', holdSeconds: 9 };
  const BRANDING_DEFAULT = { image: '', line1: 'THE', line2: 'DEN' };
  const PLAYERSPLASH_DEFAULT = defaultState().playerSplash;

  rosterInit = normaliseRoster(rosterInit || seedRoster());
  splashInit = Object.assign({}, { background: SPLASH_BG, accent: '#1a3fd0', holdSeconds: 9 }, splashInit || {});
  if (!splashInit.background) splashInit.background = SPLASH_BG;
  splashInit.holdSeconds = Math.min(60, Math.max(1, (splashInit.holdSeconds | 0) || 9));
  logInit = { games: Array.isArray(logInit && logInit.games) ? logInit.games : [] };
  flInit = Object.assign({}, FLYOUT_DEFAULT, flInit || {});
  flInit.visible = !!flInit.visible;
  flInit.mode = FLYOUT_MODES.indexOf(flInit.mode) >= 0 ? flInit.mode : 'card';
  flInit.side = FLYOUT_SIDES.indexOf(flInit.side) >= 0 ? flInit.side : 'center';
  flInit.kicker = String(flInit.kicker || '');
  flInit.title = String(flInit.title || '');
  flInit.sub = String(flInit.sub || '');
  flInit.accent = String(flInit.accent || '').slice(0, 32);
  flInit.autoHideAfter = Math.min(60000, Math.max(0, flInit.autoHideAfter | 0));
  flInit.token = String(flInit.token || '');
  ltInit = Object.assign({}, LOWERTHIRD_DEFAULT, ltInit || {});
  ltInit.visible = !!ltInit.visible;
  ltInit.holdSeconds = Math.min(60, Math.max(1, (ltInit.holdSeconds | 0) || 9));
  psInit = Object.assign({}, PLAYERSPLASH_DEFAULT, psInit || {});
  psInit.visible = !!psInit.visible;
  psInit.holdSeconds = Math.min(60, Math.max(1, (psInit.holdSeconds | 0) || 9));
  brandInit = Object.assign({}, BRANDING_DEFAULT, brandInit || {});
  brandInit.image = String(brandInit.image || '');
  brandInit.line1 = String(brandInit.line1 || '').slice(0, 40);
  brandInit.line2 = String(brandInit.line2 || '').slice(0, 40);

  const initial = {
    roster: rosterInit,
    splashConfig: splashInit,
    gameLog: logInit,
    flyout: flInit,
    lowerThird: ltInit,
    branding: brandInit,
    playerSplash: psInit,
    legacyImported: true
  };
  if (JSON.stringify(bb.value) !== JSON.stringify(initial)) bb.value = initial;

  // ---- scorebug display settings (added after v2.2, so normalise on boot) --
  // These fields are optional in the schema, which keeps the live persisted
  // replicant valid across the upgrade; defaults are filled in here instead.
  const boardInit = normaliseBoard(copy(rep.value), rosterInit);
  if (boardInit && boardInit.home && boardInit.away) {
    boardInit.textMode = boardInit.textMode === 'name' ? 'name' : 'abbr';
    boardInit.showShotClock = boardInit.showShotClock !== false;
    const slots = boardInit.timeoutSlots | 0;
    boardInit.timeoutSlots = Math.min(7, Math.max(1, slots || 5));
    if (JSON.stringify(rep.value) !== JSON.stringify(boardInit)) rep.value = boardInit;
  }

  // ---- clocks --------------------------------------------------------------
  // The timer only exists while a clock is actually running, so an idle
  // NodeCG does no per-second work. Each game-clock tick also credits one
  // second to every player currently on the floor.
  let clockTimer = null;

  function clocksActive() {
    const v = rep.value;
    if (!v) return false;
    const g = v.gameClock || {};
    const s = v.shotClock || {};
    return (!!g.running && (g.seconds | 0) > 0) || (!!s.running && (s.seconds | 0) > 0);
  }

  function accruePlayTime(v) {
    if (!v.playTime || typeof v.playTime !== 'object') v.playTime = { home: {}, away: {} };
    if (!v.lineup || typeof v.lineup !== 'object') return;
    for (const side of ['home', 'away']) {
      const ids = Array.isArray(v.lineup[side]) ? v.lineup[side] : [];
      const bucket = v.playTime[side] || (v.playTime[side] = {});
      for (const id of ids) {
        if (typeof id !== 'string' || !id) continue;
        bucket[id] = Math.max(0, (bucket[id] | 0) + 1);
      }
    }
  }

  function ensureClockTimer() {
    const active = clocksActive();
    if (active && !clockTimer) {
      clockTimer = setInterval(tickClocks, 1000);
    } else if (!active && clockTimer) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  }

  function tickClocks() {
    const v = rep.value;
    if (!v) { ensureClockTimer(); return; }
    if (v.gameClock && v.gameClock.running) {
      if ((v.gameClock.seconds | 0) > 0) {
        v.gameClock.seconds = Math.max(0, (v.gameClock.seconds | 0) - 1);
        if (v.gameClock.seconds === 0) v.gameClock.running = false;
        accruePlayTime(v);
      } else {
        v.gameClock.running = false;
      }
    }
    if (v.shotClock && v.shotClock.running) {
      if ((v.shotClock.seconds | 0) > 0) {
        v.shotClock.seconds = Math.max(0, (v.shotClock.seconds | 0) - 1);
        if (v.shotClock.seconds === 0) v.shotClock.running = false;
      } else {
        v.shotClock.running = false;
      }
    }
    ensureClockTimer();
  }

  rep.on('change', ensureClockTimer);
  ensureClockTimer();

  // ---- keep scoreboard identity in step with the team registry -----------
  // Edits made in the Library should reach the on-air scorebug even when no
  // dashboard page is open. Scores, fouls and clocks are never touched here.
  // (Any bb change re-checks idempotently; cheap and safe.)
  bb.on('change', (nv) => {
    const roster = nv && nv.roster;
    if (!roster || !roster.teams || !rep.value) return;
    const next = { ...rep.value };
    let changed = false;
    for (const side of ['home', 'away']) {
      const teamId = side === 'home' ? roster.activeHome : roster.activeAway;
      const team = teamId ? roster.teams[teamId] : null;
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

    // Drop lineup entries for players removed from the active roster (or for
    // a side that no longer has a team). Earned minutes are kept.
    const curLineup = next.lineup && typeof next.lineup === 'object' ? next.lineup : {};
    const cleanLineup = { home: [], away: [] };
    let lineupChanged = false;
    for (const side of ['home', 'away']) {
      const teamId = side === 'home' ? roster.activeHome : roster.activeAway;
      const team = teamId ? roster.teams[teamId] : null;
      const valid = new Set(((team && team.players) || []).map((p) => p.id));
      const ids = Array.isArray(curLineup[side]) ? curLineup[side] : [];
      const filtered = ids.filter((id) => valid.has(id)).slice(0, 5);
      cleanLineup[side] = filtered;
      if (filtered.length !== ids.length) lineupChanged = true;
    }
    if (lineupChanged) {
      next.lineup = cleanLineup;
      changed = true;
    }
    if (changed) rep.value = next;
  });

  // ---- team fouls reset between regulation quarters ------------------------
  let lastPeriod = rep.value ? rep.value.period : '1st Quarter';
  rep.on('change', (nv) => {
    if (!nv) return;
    const next = nv.period;
    if (next === lastPeriod) return;
    const prev = lastPeriod;
    lastPeriod = next;
    if (!FOUL_RESET_PERIODS.has(next)) return;
    // Never fire off the back of a New Game reset to Q1.
    if (next === '1st Quarter') return;
    if (prev === next) return;
    rep.value = {
      ...rep.value,
      home: { ...rep.value.home, fouls: 0, bonus: false },
      away: { ...rep.value.away, fouls: 0, bonus: false }
    };
  });

  // ---- player splash auto-hide, generation-guarded, one at a time ---------
  let psGen = 0;
  bb.on('change', (nv) => {
    const ps = nv && nv.playerSplash;
    if (!ps || !ps.visible) return;
    const g = ++psGen;
    const hold = Math.min(60, Math.max(1, (ps.holdSeconds | 0) || 9));
    setTimeout(() => {
      if (psGen === g && bb.value && bb.value.playerSplash && bb.value.playerSplash.visible) {
        bb.value = { ...bb.value, playerSplash: { ...bb.value.playerSplash, visible: false } };
      }
    }, hold * 1000);
  });

  nodecg.listenFor('showPlayerSplash', (data) => {
    if (!data || !bb.value) return;
    const cfg = bb.value.splashConfig || {};
    const base = bb.value.playerSplash || {};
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
    bb.value = { ...bb.value, playerSplash: next };
  });
  nodecg.listenFor('hidePlayerSplash', () => {
    if (!bb.value) return;
    bb.value = { ...bb.value, playerSplash: { ...bb.value.playerSplash, visible: false } };
  });

  // ---- misc ----------------------------------------------------------------
  nodecg.listenFor('resetClocks', () => {
    if (!rep.value) return;
    rep.value.gameClock = { seconds: 600, running: false };
    rep.value.shotClock = { seconds: 24, running: false };
  });

  nodecg.listenFor('periods', (cb) => {
    if (typeof cb === 'function') cb(PERIODS);
  });

  nodecg.log.info('basketball-scoreboard extension mounted');
};
