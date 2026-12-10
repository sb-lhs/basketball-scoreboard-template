/* Shared helpers for the basketball dashboard panels.
   No replicants here — each panel owns its own connections. */
(function () {
  'use strict';

  // Dashboard panel pages served without a `standalone` query are only valid
  // inside the dashboard iframe: NodeCG injects `window.NodeCG = window.top.NodeCG`,
  // which is undefined when the page is opened directly at the top level, so the
  // panel script dies before wiring any controls. Reload those pages in
  // standalone mode (where NodeCG injects /api.js and /socket.js instead).
  if (window.top === window) {
    const standaloneParams = new URLSearchParams(location.search);
    if (!standaloneParams.has('standalone')) {
      standaloneParams.set('standalone', '1');
      location.replace(location.pathname + '?' + standaloneParams.toString() + location.hash);
      return;
    }
  }

  const BB = {};

  BB.PERIODS = [
    '1st Quarter', '2nd Quarter', '3rd Quarter', '4th Quarter',
    'Overtime', 'Overtime 2', 'Overtime 3', 'Final'
  ];

  BB.SPLASH_BG = '/media/file/Basketball/Backgrounds/clean-plate.png';
  BB.MAX_IMAGE_UPLOAD = 750 * 1024;
  // Media-library upload ceiling; logos are stored as URLs, never base64.
  BB.MAX_LOGO_UPLOAD = 25 * 1024 * 1024;
  BB.LOGO_FOLDER = 'Basketball/Logos';

  BB.$ = function (id) { return document.getElementById(id); };

  BB.uid = function (prefix) {
    return (prefix || 'id') + Date.now().toString(36) + Math.floor(Math.random() * 46656).toString(36);
  };

  BB.clone = function (v) { return v == null ? v : JSON.parse(JSON.stringify(v)); };

  BB.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  BB.fmt = function (s) {
    s = Math.max(0, s | 0);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };

  // Authoritative clock value. While running, every client derives the same
  // display from `seconds` + `startedAt`; no per-second replicant write.
  // `startedAt` is stamped by the extension in server time when a clock
  // starts. `clockOffset` (client wall clock minus server wall clock) is
  // measured with a round-trip so a skewed machine still shows the right
  // time; NodeCG acks are error-first: server `ack(null, serverTime)`,
  // client callback `(err, serverTime)`.
  BB.clockOffset = 0;
  BB.serverNow = function () { return Date.now() - BB.clockOffset; };
  BB.syncClock = function () {
    if (!window.nodecg || !nodecg.sendMessage) return;
    const t0 = Date.now();
    nodecg.sendMessage('bb:time', function (err, serverTime) {
      if (err || typeof serverTime !== 'number' || !Number.isFinite(serverTime)) return;
      // Midpoint of the round-trip is the instant the server saw as
      // `serverTime`; offsetting from there halves the network error.
      BB.clockOffset = Math.round((t0 + Date.now()) / 2) - serverTime;
    });
  };
  // Re-measure occasionally: one tiny message, no replicant traffic.
  setInterval(function () { BB.syncClock(); }, 30000);
  BB.clockSeconds = function (c) {
    if (!c) return 0;
    const base = Math.max(0, c.seconds | 0);
    if (!c.running) return base;
    const startedAt = Number(c.startedAt) || 0;
    if (!startedAt) return base;
    const elapsed = Math.max(0, Math.floor((BB.serverNow() - startedAt) / 1000));
    return Math.max(0, base - elapsed);
  };

  BB.parseMMSS = function (str) {
    const raw = String(str || '').trim();
    if (!raw) return null;
    // Numeric keypads: accept 930 or 1000 as 9:30 / 10:00.
    if (/^\d{3,4}$/.test(raw)) {
      const sec = parseInt(raw.slice(-2), 10);
      if (sec < 60) return parseInt(raw.slice(0, -2), 10) * 60 + sec;
    }
    const m = raw.match(/^(?:(\d+):)?([0-5]?\d)$/);
    if (!m) return null;
    return (parseInt(m[1] || '0', 10) * 60) + parseInt(m[2], 10);
  };

  BB.isVideoUrl = function (u) { return /\.(mp4|webm)(\?|$)/i.test(u || ''); };

  // Render an image or video into a container element.
  BB.setMedia = function (box, url, opts) {
    if (!box) return;
    opts = opts || {};
    box.innerHTML = '';
    if (!url) {
      if (opts.emptyText) box.textContent = opts.emptyText;
      return;
    }
    if (BB.isVideoUrl(url)) {
      const v = document.createElement('video');
      v.src = url;
      v.autoplay = true;
      v.muted = true;
      v.loop = true;
      v.playsInline = true;
      if (opts.className) v.className = opts.className;
      v.onerror = function () { if (opts.emptyText) box.textContent = opts.emptyText; };
      box.appendChild(v);
      try { const pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {}
    } else {
      const img = document.createElement('img');
      img.src = url;
      img.alt = opts.alt || '';
      if (opts.className) img.className = opts.className;
      img.onerror = function () { if (opts.emptyText) box.textContent = opts.emptyText; };
      box.appendChild(img);
    }
  };

  // ---- roster model --------------------------------------------------------
  BB.blankSeason = function () {
    return { games: 0, points: 0, rebounds: 0, assists: 0, seconds: 0 };
  };

  BB.blankPlayer = function (data) {
    data = data || {};
    return {
      id: data.id || BB.uid('p'),
      name: data.name || '',
      number: data.number || '',
      position: data.position || '',
      photo: data.photo || '',
      points: data.points | 0,
      rebounds: data.rebounds | 0,
      assists: data.assists | 0,
      fouls: Math.min(5, Math.max(0, data.fouls | 0)),
      season: Object.assign(BB.blankSeason(), data.season || {})
    };
  };

  BB.blankTeam = function (name, home) {
    return {
      id: BB.uid('team-'),
      name: name || 'New Team',
      abbr: String(name || 'NEW').replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase() || 'NEW',
      color: home ? '#1a3fd0' : '#c62828',
      logo: '',
      home: !!home,
      gender: '',
      players: [],
      startingFive: []
    };
  };

  BB.seedRoster = function () {
    const home = BB.blankTeam('Home', true);
    home.id = 'home';
    home.abbr = 'HOM';
    const away = BB.blankTeam('Away', false);
    away.id = 'away';
    away.abbr = 'AWY';
    const teams = {};
    teams[home.id] = home;
    teams[away.id] = away;
    return { version: 2, teams: teams, activeHome: home.id, activeAway: away.id, finalized: false, seeded: true };
  };

  BB.teamsArray = function (roster) {
    if (!roster || !roster.teams) return [];
    return Object.keys(roster.teams).map(function (k) { return roster.teams[k]; })
      .filter(Boolean)
      .sort(function (a, b) {
        if (!!a.home !== !!b.home) return a.home ? -1 : 1;
        return String(a.name).localeCompare(String(b.name));
      });
  };

  BB.team = function (roster, id) {
    return roster && roster.teams && id ? roster.teams[id] : null;
  };

  BB.player = function (team, id) {
    if (!team || !team.players) return null;
    return team.players.find(function (p) { return p.id === id; }) || null;
  };

  BB.activeHomeTeam = function (roster) { return BB.team(roster, roster && roster.activeHome); };
  BB.activeAwayTeam = function (roster) { return BB.team(roster, roster && roster.activeAway); };

  BB.sideTeam = function (roster, side) {
    return BB.team(roster, roster && (side === 'home' ? roster.activeHome : roster.activeAway));
  };

  // ---- lineup / playing time ----------------------------------------------
  // Jersey numbers are strings ("00", "3", "12"); sort numerically so the
  // roster reads 0, 1, 2 … 10, 11 rather than 1, 10, 11, 2.
  BB.playerNumber = function (p) {
    const n = parseInt(String((p && p.number) || '').replace(/[^0-9]/g, ''), 10);
    return Number.isFinite(n) ? n : 9999;
  };

  BB.sortedPlayers = function (team) {
    return (team && team.players ? team.players.slice() : []).sort(function (a, b) {
      const d = BB.playerNumber(a) - BB.playerNumber(b);
      return d || String(a.name || '').localeCompare(String(b.name || ''));
    });
  };

  // Saved starting five, topped up from the roster by number when short.
  BB.startersFor = function (team) {
    const players = BB.sortedPlayers(team);
    const out = [];
    const saved = team && Array.isArray(team.startingFive) ? team.startingFive : [];
    saved.forEach(function (id) {
      if (out.length >= 5) return;
      if (out.indexOf(id) === -1 && players.some(function (p) { return p.id === id; })) out.push(id);
    });
    players.forEach(function (p) {
      if (out.length < 5 && out.indexOf(p.id) === -1) out.push(p.id);
    });
    return out;
  };

  // First five eligible by number; players who have fouled out are skipped
  // unless there are not enough eligible bodies to fill the floor.
  BB.autoLineup = function (team) {
    const players = BB.sortedPlayers(team);
    const out = [];
    players.forEach(function (p) {
      if (out.length < 5 && (p.fouls | 0) < 5) out.push(p.id);
    });
    players.forEach(function (p) {
      if (out.length < 5 && out.indexOf(p.id) === -1) out.push(p.id);
    });
    return out;
  };

  BB.lineupIds = function (game, side) {
    return game && game.lineup && Array.isArray(game.lineup[side])
      ? game.lineup[side].slice(0, 5)
      : [];
  };

  BB.playSeconds = function (game, side, id) {
    const pt = game && game.playTime && game.playTime[side];
    return pt && id ? Math.max(0, pt[id] | 0) : 0;
  };

  // Accumulated minutes plus the current on-floor stint (derived client-side,
  // so dashboards tick without the server broadcasting every second).
  BB.livePlaySeconds = function (game, clock, side, id) {
    let secs = BB.playSeconds(game, side, id);
    if (!clock || !clock.running) return secs;
    if (BB.lineupIds(game, side).indexOf(id) === -1) return secs;
    const start = game && Number(game.accrualStartedAt) || 0;
    if (!start) return secs;
    // accrualStartedAt is in server time (stamped by the extension).
    secs += Math.max(0, Math.floor((BB.serverNow() - start) / 1000));
    return secs;
  };

  // Reset the hot game lineup to the saved starting five and zero minutes.
  BB.applyFreshLineup = function (game, roster) {
    game.lineup = {
      home: BB.startersFor(BB.sideTeam(roster, 'home')),
      away: BB.startersFor(BB.sideTeam(roster, 'away'))
    };
    game.playTime = { home: {}, away: {} };
    game.accrualStartedAt = 0;
    return game;
  };

  BB.patchTeam = function (roster, teamId, mut) {
    const next = BB.clone(roster);
    if (!next.teams || !next.teams[teamId]) return next;
    mut(next.teams[teamId], next);
    return next;
  };

  BB.patchPlayer = function (roster, teamId, playerId, mut) {
    return BB.patchTeam(roster, teamId, function (team) {
      const p = (team.players || []).find(function (x) { return x.id === playerId; });
      if (p) mut(p, team);
    });
  };

  BB.zeroGameStats = function (team) {
    if (!team || !team.players) return;
    team.players.forEach(function (p) {
      p.points = 0; p.rebounds = 0; p.assists = 0; p.fouls = 0;
    });
  };

  BB.zeroAllGameStats = function (roster) {
    if (!roster || !roster.teams) return;
    Object.keys(roster.teams).forEach(function (k) { BB.zeroGameStats(roster.teams[k]); });
  };

  BB.identity = function (team, fallback) {
    fallback = fallback || { name: 'TEAM', abbr: 'TM', color: '#333333', logo: '' };
    if (!team) return Object.assign({}, fallback);
    return {
      name: team.name || fallback.name,
      abbr: team.abbr || fallback.abbr,
      color: team.color || fallback.color,
      logo: team.logo || ''
    };
  };

  BB.shortPeriod = function (p) {
    const map = {
      '1st Quarter': '1ST QTR', '2nd Quarter': '2ND QTR', '3rd Quarter': '3RD QTR',
      '4th Quarter': '4TH QTR', 'Overtime': 'OT', 'Overtime 2': 'OT2',
      'Overtime 3': 'OT3', 'Final': 'FINAL'
    };
    return map[p] || p;
  };

  // ---- CSV ----------------------------------------------------------------
  function normHeader(h) {
    return String(h || '').trim().toLowerCase().replace(/[\s_]+/g, '');
  }

  BB.parseCSV = function (text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    const src = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (quoted) {
        if (c === '"') {
          if (src[i + 1] === '"') { field += '"'; i++; }
          else quoted = false;
        } else field += c;
      } else if (c === '"') {
        quoted = true;
      } else if (c === ',') {
        row.push(field); field = '';
      } else if (c === '\n') {
        row.push(field); field = '';
        if (row.some(function (v) { return String(v).trim() !== ''; })) rows.push(row);
        row = [];
      } else {
        field += c;
      }
    }
    row.push(field);
    if (row.some(function (v) { return String(v).trim() !== ''; })) rows.push(row);
    return rows;
  };

  BB.csvEscape = function (v) {
    const s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };

  function num(v) {
    if (v == null || String(v).trim() === '') return null;
    const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  function avg(total, games) {
    if (!games) return '';
    return (total / games).toFixed(1);
  }

  BB.exportSeasonCSV = function (roster) {
    const lines = ['team,gender,player,number,position,games,points,rebounds,assists,ppg,rpg,apg,minutes,mpg'];
    BB.teamsArray(roster).forEach(function (team) {
      (team.players || []).forEach(function (p) {
        const s = p.season || BB.blankSeason();
        const minutes = (s.seconds | 0) / 60;
        lines.push([
          BB.csvEscape(team.name),
          BB.csvEscape(team.gender || (team.home ? 'home' : 'away')),
          BB.csvEscape(p.name),
          BB.csvEscape(p.number),
          BB.csvEscape(p.position),
          s.games | 0,
          s.points | 0,
          s.rebounds | 0,
          s.assists | 0,
          avg(s.points | 0, s.games | 0),
          avg(s.rebounds | 0, s.games | 0),
          avg(s.assists | 0, s.games | 0),
          minutes.toFixed(1),
          avg(minutes, s.games | 0)
        ].join(','));
      });
    });
    return lines.join('\n') + '\n';
  };

  BB.importSeasonCSV = function (text, roster) {
    const rows = BB.parseCSV(text);
    const result = { roster: BB.clone(roster), matched: 0, skipped: 0, unmatched: [], errors: [] };
    if (rows.length < 2) {
      result.errors.push('CSV needs a header row and at least one data row.');
      return result;
    }
    const header = rows[0].map(normHeader);
    const col = function () {
      const names = Array.prototype.slice.call(arguments);
      for (let i = 0; i < names.length; i++) {
        const idx = header.indexOf(names[i]);
        if (idx >= 0) return idx;
      }
      return -1;
    };
    const cTeam = col('team', 'teamname');
    const cPlayer = col('player', 'name', 'playername');
    const cNumber = col('number', 'num', 'jersey', 'jerseynumber');
    const cGames = col('games', 'gp', 'g');
    const cPts = col('points', 'pts', 'seasonpoints', 'totalpoints');
    const cReb = col('rebounds', 'reb', 'seasonrebounds', 'totalrebounds');
    const cAst = col('assists', 'ast', 'seasonassists', 'totalassists');
    const cPpg = col('ppg', 'pointspergame');
    const cRpg = col('rpg', 'reboundspergame');
    const cApg = col('apg', 'assistspergame');
    const cMin = col('minutes', 'min', 'seasonminutes', 'totalminutes');
    const cMpg = col('mpg', 'minutespergame');

    if (cTeam < 0 || (cPlayer < 0 && cNumber < 0)) {
      result.errors.push('Header must include "team" plus "player" and/or "number".');
      return result;
    }

    const teams = BB.teamsArray(result.roster);
    const findTeam = function (raw) {
      const needle = String(raw || '').trim().toLowerCase();
      if (!needle) return null;
      return teams.find(function (t) {
        return String(t.name || '').trim().toLowerCase() === needle ||
          String(t.abbr || '').trim().toLowerCase() === needle;
      }) || null;
    };

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      const cell = function (idx) { return idx >= 0 && idx < row.length ? String(row[idx]).trim() : ''; };
      const team = findTeam(cell(cTeam));
      const number = cell(cNumber);
      const playerName = cell(cPlayer);
      if (!team) {
        result.skipped++;
        result.unmatched.push('Row ' + (r + 1) + ': unknown team "' + cell(cTeam) + '"');
        continue;
      }
      let player = null;
      if (number) {
        player = (team.players || []).find(function (p) { return String(p.number || '').trim().toLowerCase() === number.toLowerCase(); }) || null;
      }
      if (!player && playerName) {
        player = (team.players || []).find(function (p) { return String(p.name || '').trim().toLowerCase() === playerName.toLowerCase(); }) || null;
      }
      if (!player) {
        result.skipped++;
        result.unmatched.push('Row ' + (r + 1) + ': no player match for "' + (playerName || ('#' + number)) + '" on ' + team.name);
        continue;
      }
      const games = num(cell(cGames));
      const p = player;
      p.season = p.season || BB.blankSeason();
      if (games != null) p.season.games = Math.max(0, Math.round(games));

      const readStat = function (totalCol, avgCol) {
        const total = num(cell(totalCol));
        if (total != null) return Math.max(0, Math.round(total));
        const per = num(cell(avgCol));
        if (per != null && p.season.games > 0) return Math.max(0, Math.round(per * p.season.games));
        return null;
      };

      const pts = readStat(cPts, cPpg);
      const reb = readStat(cReb, cRpg);
      const ast = readStat(cAst, cApg);
      if (pts != null) p.season.points = pts;
      if (reb != null) p.season.rebounds = reb;
      if (ast != null) p.season.assists = ast;

      // Minutes are decimal in the CSV but stored as whole seconds. A CSV
      // without minutes columns leaves any existing season minutes alone.
      let mins = num(cell(cMin));
      if (mins == null) {
        const per = num(cell(cMpg));
        if (per != null && p.season.games > 0) mins = per * p.season.games;
      }
      if (mins != null) p.season.seconds = Math.max(0, Math.round(mins * 60));
      result.matched++;
    }
    return result;
  };

  BB.download = function (filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  };

  // Section accessor for the merged `bb` replicant. Presents one section of
  // it (roster, gameLog, ...) as an object with the same shape the old
  // standalone replicants had: `.value` read/write and `.on('change', cb)`.
  // Writes replace the whole `bb` value so they stay atomic and schema-valid.
  BB.bbSection = function (rep, name) {
    return {
      get value() { return rep.value ? rep.value[name] : undefined; },
      set value(v) { rep.value = Object.assign({}, rep.value, { [name]: v }); },
      on: function (event, cb) {
        if (event !== 'change' || !rep.on) return;
        // Only fire when this section changed. Writes to one overlay section
        // must not re-render consumers of the other sections.
        var lastKey;
        var seen = false;
        rep.on('change', function () {
          var v = rep.value ? rep.value[name] : undefined;
          var key = JSON.stringify(v);
          if (seen && key === lastKey) return;
          seen = true;
          lastKey = key;
          if (cb) cb(v);
        });
      }
    };
  };

  // Mount a live graphics page inside a responsive preview frame. The iframe
  // keeps its native viewport (so the absolute 1920x1080 layouts match OBS)
  // and is scaled down to fit the frame. Re-fits when the frame resizes.
  BB.mountMonitor = function (frame, src, nativeW, nativeH, lazy) {
    if (!frame) return null;
    if (frame.__bbMonitor) {
      frame.__bbMonitor.fit();
      return frame.__bbMonitor;
    }
    nativeW = nativeW || 1920;
    nativeH = nativeH || 1080;
    const iframe = document.createElement('iframe');
    iframe.src = src;
    iframe.title = 'Program preview';
    iframe.setAttribute('scrolling', 'no');
    iframe.setAttribute('tabindex', '-1');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.loading = lazy ? 'lazy' : 'eager';
    iframe.style.position = 'absolute';
    iframe.style.left = '0';
    iframe.style.top = '0';
    iframe.style.width = nativeW + 'px';
    iframe.style.height = nativeH + 'px';
    iframe.style.border = '0';
    iframe.style.transformOrigin = 'top left';
    iframe.style.pointerEvents = 'none';
    frame.appendChild(iframe);

    function fit() {
      const w = frame.clientWidth;
      const h = frame.clientHeight;
      if (!w || !h) return;
      const scale = Math.min(w / nativeW, h / nativeH);
      iframe.style.transform = 'scale(' + scale + ')';
      iframe.style.left = Math.max(0, (w - nativeW * scale) / 2) + 'px';
      iframe.style.top = Math.max(0, (h - nativeH * scale) / 2) + 'px';
    }

    let observer = null;
    if (window.ResizeObserver) {
      observer = new ResizeObserver(fit);
      observer.observe(frame);
    } else {
      window.addEventListener('resize', fit);
    }
    fit();
    frame.__bbMonitor = { iframe: iframe, fit: fit, observer: observer };
    return frame.__bbMonitor;
  };

  BB.today = function () {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  };

  BB.readFileAsDataURL = function (file, cb) {
    const reader = new FileReader();
    reader.onload = function () { cb(String(reader.result || '')); };
    reader.onerror = function () { cb(''); };
    reader.readAsDataURL(file);
  };

  // Upload a file to the shared media-library and hand back its /media URL.
  // Logos must live on disk, not inside the replicant: a 200 KB base64 image
  // used to be rebroadcast to every dashboard and OBS source on every change.
  BB.uploadMedia = function (file, folder, cb) {
    const name = String((file && file.name) || 'upload');
    fetch('/media/upload', {
      method: 'POST',
      headers: { 'X-Filename': name, 'X-Folder': folder || BB.LOGO_FOLDER },
      body: file
    }).then(function (r) {
      if (!r.ok) throw new Error('upload failed: ' + r.status);
      return r.json();
    }).then(function (d) {
      cb(d && d.url ? d.url : '');
    }).catch(function () {
      cb('');
    });
  };

  BB.isInlineData = function (u) {
    return typeof u === 'string' && u.indexOf('data:') === 0;
  };

  BB.readFileAsText = function (file, cb) {
    const reader = new FileReader();
    reader.onload = function () { cb(String(reader.result || '')); };
    reader.onerror = function () { cb(''); };
    reader.readAsText(file);
  };

  window.BB = BB;
  // Best-effort server-time sync; starts the moment the dashboard loads.
  BB.syncClock();
})();
