/* CHUD Leveling: Siege, an isometric tower defense mode built on Phaser 3. Content lives in js/siege-data.js.

   SIEGE.start(opts) opens a full-screen match. opts:
     map      map id in SIEGE_MAPS
     T        computed stats (computeStats()) — only the hero uses them; towers never do
     unlocks  {ability:[...], passive:[...], spell:[...]} milestone grants
     outfit   hero outfit suffix ('' | '-forest' | ...), weapon: equipped weapon id
     onEnd    (result) => {gold, xp, note} — called once when the match ends
     onClose  () => void — after the player leaves the result screen

   Depth (draw order): ground -10000, ground shadows -5000, everything standing on the ground uses its
   foot y (so lower on screen = in front), pads y-2, projectiles/effects 50000+, hp bars 90000, text 95000.
   Simulation runs in fixed steps of real time x speed (1x/2x); pause stops it. Positions are world pixels. */

const SIEGE = (() => {
  const RES = 2;                                  // generated art is drawn at 2x and shown at half size (crisp on phones)
  const Z = {ground:-10000, shadow:-5000, fx:50000, bars:90000, text:95000};
  const TW = SIEGE_TILE.w, TH = SIEGE_TILE.h;
  let game = null, sc = null, opts = null, MAP = null, R = null, el = {};
  const iso = (u, v) => ({x:(u - v)*TW/2, y:(u + v)*TH/2});
  const rnd = (a, b) => a + Math.random()*(b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  /* ground distance: the screen is squashed vertically, so a vertical pixel counts for more */
  const gdist = (ax, ay, bx, by) => Math.hypot(ax - bx, (ay - by)/SIEGE_RULES.isoY);
  const inRange = (cx, cy, r, x, y) => gdist(cx, cy, x, y) <= r;

  /* ---------- seeded random (map decoration is the same every time) ---------- */
  function rng(seed){ let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000)/100000; }; }

  /* ---------- path ---------- */
  function buildPath(map){
    const pts = map.path.map(([u, v]) => iso(u, v)), cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i-1] + Math.hypot(pts[i].x - pts[i-1].x, pts[i].y - pts[i-1].y));
    const tiles = new Set();
    for (let i = 1; i < map.path.length; i++) {
      const [u0, v0] = map.path[i-1], [u1, v1] = map.path[i], n = Math.max(Math.abs(u1-u0), Math.abs(v1-v0));
      for (let k = 0; k <= n; k++) tiles.add(`${Math.round(u0 + (u1-u0)*k/n)},${Math.round(v0 + (v1-v0)*k/n)}`);
    }
    return {pts, cum, len:cum[cum.length-1], tiles};
  }
  function pathAt(d){
    const P = MAP.path; d = clamp(d, 0, P.len);
    let i = 1; while (i < P.cum.length - 1 && P.cum[i] < d) i++;
    const a = P.pts[i-1], b = P.pts[i], L = P.cum[i] - P.cum[i-1] || 1, t = (d - P.cum[i-1])/L;
    const dx = (b.x - a.x)/L, dy = (b.y - a.y)/L;
    return {x:a.x + (b.x - a.x)*t, y:a.y + (b.y - a.y)*t, dx, dy};
  }
  function nearestOnPath(x, y){
    const P = MAP.path; let best = {dist:1e9};
    for (let i = 1; i < P.pts.length; i++) {
      const a = P.pts[i-1], b = P.pts[i], L = P.cum[i] - P.cum[i-1];
      const t = clamp(((x - a.x)*(b.x - a.x) + (y - a.y)*(b.y - a.y))/(L*L), 0, 1);
      const px = a.x + (b.x - a.x)*t, py = a.y + (b.y - a.y)*t, dist = gdist(x, y, px, py);
      if (dist < best.dist) best = {dist, x:px, y:py, d:P.cum[i-1] + L*t};
    }
    return best;
  }

  /* ---------- generated art (canvas 2D at RES x) ---------- */
  const OUT = '#1a1024';
  function canvasTex(key, w, h, draw){
    if (sc.textures.exists(key)) return;
    const cv = document.createElement('canvas'); cv.width = Math.ceil(w*RES); cv.height = Math.ceil(h*RES);
    const x = cv.getContext('2d'); x.scale(RES, RES); x.lineJoin = 'round'; x.lineCap = 'round';
    draw(x, w, h); sc.textures.addCanvas(key, cv);
  }
  const ell = (x, cx, cy, rx, ry, fill, stroke, lw) => { x.beginPath(); x.ellipse(cx, cy, rx, ry, 0, 0, Math.PI*2); if (fill) { x.fillStyle = fill; x.fill(); } if (stroke) { x.strokeStyle = stroke; x.lineWidth = lw || 1.5; x.stroke(); } };
  const poly = (x, pts, fill, stroke, lw) => { x.beginPath(); pts.forEach(([a, b], i) => i ? x.lineTo(a, b) : x.moveTo(a, b)); x.closePath(); if (fill) { x.fillStyle = fill; x.fill(); } if (stroke) { x.strokeStyle = stroke; x.lineWidth = lw || 1.5; x.stroke(); } };
  const diamond = (x, cx, cy, w, h, fill) => poly(x, [[cx, cy - h/2], [cx + w/2, cy], [cx, cy + h/2], [cx - w/2, cy]], fill);
  const shade = (hex, k) => { const n = parseInt(hex.slice(1), 16), f = c => clamp(Math.round(k < 0 ? c*(1 + k) : c + (255 - c)*k), 0, 255);
    return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(f).map(c => c.toString(16).padStart(2, '0')).join(''); };
  const eyes = (x, pts, r, white, pupil) => pts.forEach(([a, b]) => { ell(x, a, b, r, r*1.1, white, OUT, 1); ell(x, a + r*.3, b + r*.15, r*.45, r*.55, pupil); });

  /* enemies face right; feet at the bottom centre */
  const ENEMY_ART = {
    grunt:    {w:30, h:32, draw(x){ ell(x,15,28,9,3,'rgba(0,0,0,0)'); poly(x,[[7,10],[4,2],[11,7]],'#d9cbb0',OUT,1.3); poly(x,[[23,10],[26,2],[19,7]],'#d9cbb0',OUT,1.3);
      ell(x,15,18,11,11,'#7d5aa6',OUT,2); ell(x,12,14,5,4,shade('#7d5aa6',.25)); ell(x,15,25,8,4,shade('#7d5aa6',-.25));
      eyes(x,[[11.5,16],[19,16]],2.6,'#fff7d6','#2a0f2f'); x.strokeStyle=OUT; x.lineWidth=1.3; x.beginPath(); x.moveTo(12,22); x.lineTo(19,22); x.stroke();
      ell(x,9,29.5,4,2.5,'#4a3366',OUT,1.3); ell(x,21,29.5,4,2.5,'#4a3366',OUT,1.3); }},
    skitter:  {w:32, h:24, draw(x){ x.strokeStyle=OUT; x.lineWidth=2; for (const lx of [8,13,19,24]) { x.beginPath(); x.moveTo(lx,15); x.lineTo(lx-3,22); x.stroke(); }
      poly(x,[[4,15],[8,8],[14,5],[22,5],[29,10],[30,15],[22,18],[8,18]],'#d9483b',OUT,2); poly(x,[[10,7],[12,1],[15,6],[17,0],[20,5],[23,1],[24,7]],'#8a1f1a',OUT,1.3);
      ell(x,13,11,5,2.5,shade('#d9483b',.3)); eyes(x,[[25,11]],2.4,'#ffe14d','#1a0a00'); }},
    brute:    {w:44, h:46, draw(x){ ell(x,9,30,6,8,'#6b8f3a',OUT,2); ell(x,35,30,6,8,'#6b8f3a',OUT,2);
      ell(x,22,28,16,15,'#7aa043',OUT,2.2); ell(x,17,22,7,6,shade('#7aa043',.22)); poly(x,[[10,30],[34,30],[32,40],[12,40]],'#6b4a2b',OUT,1.6);
      ell(x,22,11,9,8,'#7aa043',OUT,2); eyes(x,[[18.5,10],[25.5,10]],2,'#fff2c2','#3a0000'); poly(x,[[17,15],[18,19],[20,15]],'#f3ead2',OUT,1); poly(x,[[24,15],[26,19],[27,15]],'#f3ead2',OUT,1);
      ell(x,14,43,6,3,'#4d6b29',OUT,1.6); ell(x,30,43,6,3,'#4d6b29',OUT,1.6); }},
    ironback: {w:34, h:34, draw(x){ ell(x,10,31,4.5,2.5,'#3b4256',OUT,1.4); ell(x,24,31,4.5,2.5,'#3b4256',OUT,1.4);
      ell(x,17,21,13,10,'#8e99b3',OUT,2); poly(x,[[5,20],[29,20],[27,26],[7,26]],'#6c7894',OUT,1.3); for (const px of [9,15,21,27]) ell(x,px-1,23,1.2,1.2,'#d8deec');
      ell(x,17,11,10,9,'#a9b4cc',OUT,2); poly(x,[[9,11],[27,11],[27,14],[9,14]],'#1a1024'); ell(x,21,12.5,1.8,1.2,'#ff5c5c'); ell(x,13,12.5,1.8,1.2,'#ff5c5c');
      poly(x,[[17,1],[19,6],[15,6]],'#d94a3a',OUT,1.2); ell(x,13,7,4,2.2,shade('#a9b4cc',.35)); }},
    mite:     {w:16, h:14, draw(x){ x.strokeStyle=OUT; x.lineWidth=1.4; for (const lx of [5,8,11]) { x.beginPath(); x.moveTo(lx,9); x.lineTo(lx-2,13); x.stroke(); }
      ell(x,8,8,6,4.5,'#c9e04d',OUT,1.6); ell(x,6,6.5,2.5,1.5,'#f2ff9e'); eyes(x,[[11.5,7]],1.5,'#ffffff','#1a1024'); }},
    tyrant:   {w:76, h:84, draw(x){ poly(x,[[14,30],[2,6],[22,22]],'#e8d9b5',OUT,2); poly(x,[[62,30],[74,6],[54,22]],'#e8d9b5',OUT,2);
      ell(x,15,52,9,13,'#5c1a2b',OUT,2.4); ell(x,61,52,9,13,'#5c1a2b',OUT,2.4);
      ell(x,38,50,25,27,'#8a2338',OUT,2.6); ell(x,30,42,10,9,shade('#8a2338',.2)); poly(x,[[22,52],[54,52],[50,70],[26,70]],'#3a0f1c',OUT,2);
      ell(x,38,26,17,15,'#8a2338',OUT,2.4); poly(x,[[25,14],[29,4],[33,12],[38,2],[43,12],[47,4],[51,14]],'#ffc94d',OUT,1.8);
      ell(x,31,26,4,3,'#ffef7a',OUT,1.2); ell(x,45,26,4,3,'#ffef7a',OUT,1.2); poly(x,[[30,33],[46,33],[43,37],[33,37]],'#1a0710',OUT,1.2);
      poly(x,[[32,33],[33,36],[34,33]],'#fff'); poly(x,[[42,33],[43,36],[44,33]],'#fff');
      ell(x,27,80,9,4,'#3a0f1c',OUT,2); ell(x,49,80,9,4,'#3a0f1c',OUT,2); }},
  };

  function makeArt(){
    const th = MAP.def.theme;
    // ground tiles: one texture with frames, drawn by a Blitter (thousands of tiles in one draw call)
    const cell = {w:TW + 8, h:TH + 8}, names = ['g0','g1','g2','g3','gd0','gd1','pe','p0','p1','f0','f1','f2','f3'];
    const tex = document.createElement('canvas'); tex.width = cell.w*RES*names.length; tex.height = cell.h*RES;
    const x = tex.getContext('2d'); x.scale(RES, RES);
    const R0 = rng(99);
    names.forEach((n, i) => {
      const cx = i*cell.w + cell.w/2, cy = cell.h/2;
      x.save(); x.beginPath(); x.rect(i*cell.w, 0, cell.w, cell.h); x.clip();
      if (n[0] === 'g') {
        const dark = n[1] === 'd', base = dark ? shade(th.grass, -.28) : shade(th.grass, (i % 4 - 1.5)*.007);
        diamond(x, cx, cy, TW + 2.5, TH + 1.5, base);
        x.save(); diamond(x, cx, cy, TW, TH, null); x.clip();
        for (let k = 0; k < 26; k++) { const px = cx + (R0() - .5)*TW, py = cy + (R0() - .5)*TH; x.fillStyle = R0() < .5 ? shade(base, .12) : shade(base, -.12); x.fillRect(px, py, 1.4, 2.2); }
        x.restore();
      } else if (n === 'pe') diamond(x, cx, cy, TW*1.26, TH*1.26, shade(th.dirt2, -.1));
      else if (n[0] === 'p') {
        diamond(x, cx, cy, TW*1.12, TH*1.12, n === 'p0' ? th.dirt : shade(th.dirt, -.05));
        for (let k = 0; k < 10; k++) { const px = cx + (R0() - .5)*TW*.7, py = cy + (R0() - .5)*TH*.6; ell(x, px, py, 1.6 + R0()*1.4, 1 + R0(), R0() < .5 ? th.dirt2 : shade(th.dirt, .25)); }
      } else {   // flat decals: flowers and tufts
        const kind = +n[1];
        if (kind < 2) { for (let k = 0; k < 4; k++) { const px = cx + (R0() - .5)*20, py = cy + (R0() - .5)*8; ell(x, px, py, 2, 1.5, kind ? '#ffd166' : '#ff8fb3'); ell(x, px, py, .8, .7, '#fff8'); } }
        else if (kind === 2) { x.strokeStyle = shade(th.grass, -.35); x.lineWidth = 1.2; for (let k = -3; k <= 3; k++) { x.beginPath(); x.moveTo(cx + k*1.6, cy + 3); x.lineTo(cx + k*2.4, cy - 3 - Math.abs(k % 2)*2); x.stroke(); } }
        else { ell(x, cx, cy, 4, 2.4, '#9aa0a8', OUT, 1); ell(x, cx - 1, cy - 1, 2, 1, '#c7ccd4'); }
      }
      x.restore();
    });
    // kept as a plain canvas: buildMap paints the whole ground from it once (see there)
    R.tileSheet = {canvas:tex, cell, index:Object.fromEntries(names.map((n, i) => [n, i]))};

    // standing decoration
    canvasTex('s_tree', 44, 66, x => { x.fillStyle = '#5a3a22'; x.fillRect(19, 40, 6, 22); x.strokeStyle = OUT; x.lineWidth = 1.5; x.strokeRect(19, 40, 6, 22);
      ell(x, 22, 30, 18, 16, '#2f6b2a', OUT, 2); ell(x, 14, 34, 9, 8, '#2f6b2a'); ell(x, 30, 34, 9, 8, '#2f6b2a'); ell(x, 22, 18, 12, 11, '#3d8a35', OUT, 1.6); ell(x, 17, 15, 5, 4, '#5fb04f'); });
    canvasTex('s_pine', 36, 70, x => { x.fillStyle = '#4a2f1c'; x.fillRect(15, 54, 6, 12);
      for (let k = 0; k < 3; k++) poly(x, [[18, 4 + k*14], [33 - k*1, 34 + k*12], [3 + k*1, 34 + k*12]], k ? shade('#2a5c34', k*.06) : '#2a5c34', OUT, 1.8);
      poly(x, [[18, 8], [22, 22], [14, 22]], '#4d8f55'); });
    canvasTex('s_rock', 30, 20, x => { poly(x, [[3, 16], [6, 7], [14, 3], [24, 5], [28, 14], [20, 18], [8, 18]], '#8b93a3', OUT, 1.8); poly(x, [[8, 8], [14, 5], [19, 7], [13, 10]], '#b9c0cc'); });
    canvasTex('s_bush', 30, 20, x => { ell(x, 10, 12, 8, 7, '#3f7d32', OUT, 1.6); ell(x, 20, 12, 8, 7, '#3f7d32', OUT, 1.6); ell(x, 15, 9, 8, 7, '#4f9a3e', OUT, 1.6); ell(x, 12, 7, 3, 2, '#7cc466'); });
    canvasTex('s_portal', 70, 70, x => { ell(x, 35, 62, 30, 8, 'rgba(0,0,0,.35)'); poly(x, [[6, 64], [6, 26], [14, 10], [35, 2], [56, 10], [64, 26], [64, 64]], '#4b4f5e', OUT, 2.4);
      poly(x, [[14, 64], [14, 30], [20, 18], [35, 12], [50, 18], [56, 30], [56, 64]], '#160a26');
      const g = x.createRadialGradient(35, 42, 2, 35, 42, 22); g.addColorStop(0, '#d9b3ff'); g.addColorStop(.5, '#7b2cff'); g.addColorStop(1, 'rgba(60,10,120,0)'); x.fillStyle = g; x.fillRect(12, 14, 46, 50);
      for (const [a, b] of [[10, 40], [60, 40], [35, 6]]) ell(x, a, b, 3, 3, '#8f97aa', OUT, 1); });
    canvasTex('s_keep', 96, 84, x => { ell(x, 48, 76, 44, 9, 'rgba(0,0,0,.35)');
      poly(x, [[8, 78], [8, 30], [26, 30], [26, 78]], '#b8a98c', OUT, 2); poly(x, [[70, 78], [70, 30], [88, 30], [88, 78]], '#b8a98c', OUT, 2);
      poly(x, [[22, 78], [22, 40], [74, 40], [74, 78]], '#cfc1a3', OUT, 2); poly(x, [[38, 78], [38, 56], [48, 48], [58, 56], [58, 78]], '#4a2f1c', OUT, 2);
      for (const bx of [8, 14, 20, 70, 76, 82]) poly(x, [[bx, 30], [bx, 24], [bx + 5, 24], [bx + 5, 30]], '#b8a98c', OUT, 1.6);
      poly(x, [[17, 24], [17, 6]], null, OUT, 1.6); poly(x, [[17, 6], [30, 10], [17, 14]], '#4fb3ff', OUT, 1.4); poly(x, [[79, 24], [79, 6]], null, OUT, 1.6); poly(x, [[79, 6], [92, 10], [79, 14]], '#4fb3ff', OUT, 1.4); });
    // build spot (empty) and the stone dais a tower stands on
    canvasTex('s_spot', 64, 44, x => { ell(x, 32, 26, 28, 15, 'rgba(40,28,14,.35)'); ell(x, 32, 25, 25, 13, '#a08a64', OUT, 1.6);
      for (let k = 0; k < 9; k++) { const a = k/9*Math.PI*2; ell(x, 32 + Math.cos(a)*18, 25 + Math.sin(a)*9, 4, 2.4, '#c4b18a', OUT, 1); }
      x.fillStyle = '#6b4a2b'; x.fillRect(31, 4, 3, 20); x.strokeStyle = OUT; x.lineWidth = 1.2; x.strokeRect(31, 4, 3, 20);
      poly(x, [[23, 4], [42, 4], [42, 13], [23, 13]], '#e8d7a8', OUT, 1.4); poly(x, [[30, 8.5], [35, 8.5]], null, '#6b4a2b', 1.6); poly(x, [[32.5, 6], [32.5, 11]], null, '#6b4a2b', 1.6); });
    canvasTex('s_dais', 64, 40, x => { ell(x, 32, 28, 29, 12, 'rgba(0,0,0,.3)'); poly(x, [[5, 18], [5, 24], [59, 24], [59, 18]], '#6f7484');
      ell(x, 32, 24, 27, 11, '#6f7484', OUT, 1.8); ell(x, 32, 18, 27, 11, '#9ba1b2', OUT, 1.8); ell(x, 32, 17, 20, 7.5, '#b3b9c8'); ell(x, 26, 15, 7, 2.5, '#d0d5e0'); });
    // effects
    canvasTex('s_slash', 40, 40, x => { x.strokeStyle = '#fff'; x.lineWidth = 4; x.beginPath(); x.arc(20, 20, 15, -2.4, .3); x.stroke(); x.lineWidth = 1.5; x.beginPath(); x.arc(20, 20, 11, -2.2, .1); x.stroke(); });
    canvasTex('s_spark', 8, 8, x => ell(x, 4, 4, 3, 3, '#fff'));
    canvasTex('s_ring', 128, 64, x => { ell(x, 64, 32, 60, 28, null, '#fff', 4); ell(x, 64, 32, 54, 24, null, 'rgba(255,255,255,.3)', 8); });
    // guardian barrier: a translucent rune wall; sword wave: a bright crescent
    canvasTex('s_barrier', 60, 46, x => { ell(x, 30, 38, 26, 7, 'rgba(79,179,255,.25)', 'rgba(160,215,255,.9)', 1.6);
      const g = x.createLinearGradient(0, 4, 0, 40); g.addColorStop(0, 'rgba(160,215,255,.05)'); g.addColorStop(1, 'rgba(79,179,255,.55)');
      poly(x, [[6, 38], [6, 14], [18, 6], [42, 6], [54, 14], [54, 38]], g, 'rgba(190,230,255,.95)', 1.8);
      x.strokeStyle = 'rgba(255,255,255,.75)'; x.lineWidth = 1.2; for (const px of [16, 30, 44]) { x.beginPath(); x.moveTo(px, 14); x.lineTo(px, 32); x.moveTo(px - 4, 22); x.lineTo(px + 4, 22); x.stroke(); } });
    canvasTex('s_wave', 70, 60, x => { const g = x.createLinearGradient(0, 0, 70, 0); g.addColorStop(0, 'rgba(255,240,180,0)'); g.addColorStop(.6, 'rgba(255,240,180,.7)'); g.addColorStop(1, '#ffffff');
      x.fillStyle = g; x.beginPath(); x.moveTo(10, 4); x.quadraticCurveTo(80, 30, 10, 56); x.quadraticCurveTo(46, 30, 10, 4); x.fill(); });
    canvasTex('s_glow', 80, 40, x => { const g = x.createRadialGradient(40, 20, 0, 40, 20, 20); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.5, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.setTransform(RES*2, 0, 0, RES, 0, 0); x.translate(-20, 0); x.fillStyle = g; x.fillRect(0, 0, 80, 40); });
    canvasTex('s_aura', 50, 80, x => { const g = x.createRadialGradient(25, 25, 0, 25, 25, 25); g.addColorStop(0, 'rgba(255,255,255,.55)'); g.addColorStop(.6, 'rgba(255,255,255,.18)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.setTransform(RES, 0, 0, RES*1.6, 0, 0); x.fillStyle = g; x.fillRect(0, 0, 50, 50); });
    canvasTex('s_orb', 14, 14, x => { const g = x.createRadialGradient(7, 7, 0, 7, 7, 7); g.addColorStop(0, '#fff'); g.addColorStop(.4, '#c9a9ff'); g.addColorStop(1, 'rgba(120,60,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 14, 14); });
    for (const k in ENEMY_ART) { const a = ENEMY_ART[k]; canvasTex('s_e_' + k, a.w, a.h, x => a.draw(x)); }
  }

  /* ---------- map: ground, decoration, spots ---------- */
  function buildMap(){
    const def = MAP.def, P = MAP.path, view = def.view, R0 = rng(def.seed || 1);
    /* The ground is painted once into one canvas and shown as a single image (a Blitter can't be scaled, and
       thousands of tile sprites would be wasteful). K = canvas pixels per world pixel: sharper on hi-dpi
       screens, but the canvas must stay well under GPU texture limits (4096). */
    const GX = 1150, GY = 680;                       // how far the ground extends (wide desktop screens)
    const K = (window.devicePixelRatio || 1) >= 2 ? 1.25 : 1;
    const gc = document.createElement('canvas'); gc.width = Math.ceil(2*GX*K); gc.height = Math.ceil(2*GY*K);
    const gx = gc.getContext('2d'); gx.fillStyle = shade(def.theme.grass, -.28); gx.fillRect(0, 0, gc.width, gc.height);
    const TS = R.tileSheet, cw = TS.cell.w, ch = TS.cell.h;
    const put = (frame, wx, wy) => { const i = TS.index[frame];
      gx.drawImage(TS.canvas, i*cw*RES, 0, cw*RES, ch*RES, (wx - cw/2 + GX)*K, (wy - ch/2 + GY)*K, cw*K, ch*K); };
    const spotSet = new Set(def.spots.map(([u, v]) => `${u},${v}`));
    const inView = (wx, wy, m = 0) => Math.abs(wx) <= view.w/2 + m && Math.abs(wy) <= view.h/2 + m;
    const span = Math.ceil((GX/(TW/2) + GY/(TH/2))/2) + 2;
    const tiles = [];
    for (let u = -span; u <= span; u++) for (let v = -span; v <= span; v++) { const p = iso(u, v); if (Math.abs(p.x) > GX || Math.abs(p.y) > GY) continue; tiles.push({u, v, x:p.x, y:p.y}); }
    tiles.sort((a, b) => a.y - b.y);
    for (const t of tiles) put('g' + (((t.u*7 + t.v*13) % 4 + 4) % 4), t.x, t.y);
    const pathTiles = [...P.tiles].map(k => { const [u, v] = k.split(',').map(Number); return {u, v, ...iso(u, v)}; });
    for (const t of pathTiles) put('pe', t.x, t.y);
    for (const t of pathTiles) put(((t.u + t.v) % 2 + 2) % 2 ? 'p0' : 'p1', t.x, t.y);
    // flat decals + standing decoration, kept off the path and the build spots
    const near = (x, y) => nearestOnPath(x, y).dist;
    const nearSpot = (x, y) => def.spots.some(([u, v]) => { const s = iso(u, v); return gdist(x, y, s.x, s.y) < 64; });
    for (const t of tiles) {
      const k = `${t.u},${t.v}`; if (P.tiles.has(k) || spotSet.has(k)) continue;
      const dp = near(t.x, t.y), view0 = inView(t.x, t.y);
      if (R0() < .18 && dp > 30) put('f' + Math.floor(R0()*4), t.x + (R0() - .5)*20, t.y + (R0() - .5)*8);
      const roll = R0();
      if (dp < 46 || nearSpot(t.x, t.y)) continue;
      const p = view0 ? .07 : (inView(t.x, t.y, 70) ? .22 : .32);
      if (roll < p) {
        const kind = R0(), tx = t.x + (R0() - .5)*14, ty = t.y + (R0() - .5)*6;
        const key = kind < .38 ? 's_tree' : kind < .7 ? 's_pine' : kind < .85 ? 's_bush' : 's_rock';
        const im = sc.add.image(tx, ty, key).setOrigin(.5, key === 's_tree' || key === 's_pine' ? .93 : .8).setScale((.85 + R0()*.3)/RES).setDepth(ty);
        if (R0() < .5) im.setFlipX(true);
      }
    }
    if (sc.textures.exists('s_ground')) sc.textures.remove('s_ground');
    sc.textures.addCanvas('s_ground', gc);
    sc.add.image(-GX, -GY, 's_ground').setOrigin(0).setScale(1/K).setDepth(Z.ground);
    // the way in and the castle at the end
    const pin = pathAt(26); sc.add.image(pin.x, pin.y + 6, 's_portal').setOrigin(.5, .92).setScale(1/RES).setDepth(pin.y + 6);
    const pout = pathAt(P.len - 20); sc.add.image(pout.x, pout.y + 10, 's_keep').setOrigin(.5, .92).setScale(.9/RES).setDepth(pout.y + 10);
    R.portalFx = sc.add.particles(pin.x, pin.y - 18, 's_spark', {speed:{min:6, max:24}, lifespan:900, scale:{start:.5, end:0}, alpha:{start:.8, end:0}, frequency:120, tint:[0xb48cff, 0x7b2cff], blendMode:'ADD'}).setDepth(pin.y + 7);
    // build spots
    R.spots = def.spots.map(([u, v], i) => {
      const p = iso(u, v), img = sc.add.image(p.x, p.y, 's_spot').setOrigin(.5, 25/44).setScale(1/RES).setDepth(p.y - 2);
      return {i, u, v, x:p.x, y:p.y, img, tower:null};
    });
    R.shadowG = sc.add.graphics().setDepth(Z.shadow);
    R.barG = sc.add.graphics().setDepth(Z.bars);
    R.rangeG = sc.add.graphics().setDepth(Z.shadow + 1);
  }

  /* ---------- camera: fit the playfield between the HUD and the bottom bar ---------- */
  function layout(){
    if (!sc || !el.root) return;
    const cam = sc.cameras.main, W = sc.scale.width, H = sc.scale.height, v = MAP.def.view;
    const top = el.hud ? el.hud.getBoundingClientRect().bottom + 4 : 60, bottom = el.bar ? H - el.bar.getBoundingClientRect().top + 4 : 80;
    const z = Math.min(W/v.w, (H - top - bottom)/v.h, 2.2);
    cam.setZoom(z);
    cam.centerOn(0, (H/2 - (top + (H - top - bottom)/2))/z);
  }
  const toScreen = (x, y) => { const c = sc.cameras.main, wv = c.worldView; return {x:(x - wv.x)*c.zoom, y:(y - wv.y)*c.zoom}; };

  /* ---------- enemies ---------- */
  function spawnEnemy(type, hpMul, wave){
    const def = SIEGE_ENEMIES[type]; if (!def) return;
    const e = {type, def, wave, d:0, off:(Math.random()*2 - 1)*(def.spread || 6), hp:def.hp*hpMul, maxHp:def.hp*hpMul, armor:def.armor || 0, shred:0,
      speed:def.speed*rnd(.94, 1.06), slowPct:0, slowUntil:0, frozenUntil:0, stunUntil:0, bleed:null, haunt:1, blockedBy:null, dead:false, boss:!!def.boss,
      seed:Math.random()*10, nextStomp:R.t + (def.stomp ? def.stomp.every : 0), flash:0};
    const p = pathAt(0); e.x = p.x; e.y = p.y;
    e.img = sc.add.image(e.x, e.y, 's_e_' + def.art).setOrigin(.5, 1).setScale(1/RES);
    R.enemies.push(e); R.waveLeft[wave] = (R.waveLeft[wave] || 0) + 1;
    if (e.boss) { R.boss = e; el.boss.classList.add('on'); banner(def.name.toUpperCase(), 'The boss has arrived!'); sc.cameras.main.shake(400, .006); fx('bossIn'); }
    return e;
  }
  function slowFactor(e){ if (R.t < e.frozenUntil || R.t < e.stunUntil) return 0; return R.t < e.slowUntil ? 1 - e.slowPct : 1; }
  function updateEnemies(dt){
    for (const e of R.enemies) {
      if (e.dead) continue;
      if (e.bleed && R.t < e.bleed.until) hurt(e, e.bleed.dps*dt, 'physical', {pierce:true, quiet:true, src:e.bleed.src});
      if (e.dead) continue;
      if (e.def.stomp && R.t >= e.nextStomp) { e.nextStomp = R.t + e.def.stomp.every; stomp(e); }
      const b = e.blockedBy;
      if (b && (!b.alive() || (e.boss && !b.holdsBoss()) || gdist(e.x, e.y, b.x, b.y) > b.r + e.def.size + 26)) release(e);
      if (e.blockedBy) {
        if (slowFactor(e) > 0) e.blockedBy.hit(e.def.dps*dt, e);
      } else {
        e.d += e.speed*slowFactor(e)*dt;
        if (e.d >= MAP.path.len) { leak(e); continue; }
      }
      const p = pathAt(e.d); e.x = p.x - p.dy*e.off; e.y = p.y + p.dx*e.off*.5;
      if (!e.blockedBy && Math.abs(p.dx) > .05) e.img.setFlipX(p.dx < 0);
    }
    R.enemies = R.enemies.filter(e => !e.dead);
  }
  function release(e){ if (e.blockedBy) e.blockedBy.engaged.delete(e); e.blockedBy = null; }
  function hurt(e, amt, type, o = {}){
    if (e.dead || amt <= 0) return 0;
    let m = 1;
    if (type === 'physical' && !o.pierce) m *= 1 - clamp(e.armor - e.shred, 0, .9);
    if (R.t < e.slowUntil && e.haunt > 1) m *= e.haunt;
    if (e.boss && o.bossMul) m *= o.bossMul;
    const dmg = amt*m; e.hp -= dmg; R.stats.dmg += dmg;
    if (o.src && o.src.dealt != null) o.src.dealt += dmg;
    if (!o.quiet) { e.flash = .08; floatText(e.x + rnd(-6, 6), e.y - e.def.size*2 - 6, Math.round(dmg), o.crit ? '#ffd166' : (SIEGE_DAMAGE[type] || {}).color || '#fff', o.crit || o.big || dmg >= 100); }
    if (e.hp <= 0) kill(e, o.src);
    return dmg;
  }
  function kill(e, src){
    if (e.dead) return; e.dead = true; release(e);
    R.gold += e.def.bounty; R.stats.kills++; if (src && src.kills != null) src.kills++;
    burst(e.x, e.y - e.def.size, e.boss ? 0xffc94d : 0xd9c7ff, e.boss ? 40 : 6);
    if (e.boss) { fx('bossDie'); sc.cameras.main.shake(500, .01); el.boss.classList.remove('on'); R.boss = null; } else fx('die');
    floatText(e.x + 8, e.y - e.def.size*2, '+' + e.def.bounty, '#ffc94d');
    e.img.destroy(); waveDone(e.wave);
  }
  function leak(e){
    e.dead = true; release(e); e.img.destroy();
    R.lives = Math.max(0, R.lives - e.def.leak); R.stats.leaked += e.def.leak;
    fx('leak'); el.lives.parentElement.classList.remove('hurt'); void el.lives.offsetWidth; el.lives.parentElement.classList.add('hurt');
    if (e.boss) { el.boss.classList.remove('on'); R.boss = null; }
    waveDone(e.wave);
    if (R.lives <= 0) finish(false);
  }
  function waveDone(w){ R.waveLeft[w]--; payWave(w); }
  /* the wave-clear bonus: once every enemy of that wave has spawned and is gone */
  function payWave(w){
    if (R.wavePaid[w] || !R.waveSpawned[w] || R.waveLeft[w] > 0 || R.over) return;
    R.wavePaid[w] = true;
    const bonus = MAP.def.waves[w].bonus || 0;
    if (bonus) { R.gold += bonus; toastIn(`Wave ${w+1} cleared  +${bonus} 🪙`); }
  }
  function checkWin(){ if (!R.over && R.wave === MAP.def.waves.length - 1 && !R.queue.length && R.enemies.every(e => e.dead) && R.lives > 0) finish(true); }
  function stomp(e){
    const s = e.def.stomp;
    ring(e.x, e.y - 6, s.radius, 0xff6680);
    sc.cameras.main.shake(160, .004); fx('stomp');
    for (const b of R.blockers) if (b.alive() && gdist(e.x, e.y, b.x, b.y) < s.radius) b.stun(s.stun);
  }

  /* ---------- waves ---------- */
  function startWave(early){
    const waves = MAP.def.waves, i = R.wave + 1; if (i >= waves.length || R.over) return;
    if (early && R.countdown > 0) { const bonus = Math.round(R.countdown*SIEGE_RULES.earlyGoldPerSec); if (bonus > 0) { R.gold += bonus; toastIn(`Called early  +${bonus} 🪙`); } }
    R.wave = i; R.countdown = 0; R.waveSpawned[i] = false; R.waveLeft[i] = R.waveLeft[i] || 0;
    const w = waves[i];
    for (const [type, count, gap, at] of w.groups) for (let k = 0; k < count; k++) R.queue.push({t:R.t + (at || 0) + k*gap, type, hp:w.hp, wave:i});
    R.queue.sort((a, b) => a.t - b.t);
    banner(w.boss ? 'FINAL WAVE' : `WAVE ${i+1}`, w.boss ? 'The Gate Tyrant approaches' : waveHint(w));
    fx(w.boss ? 'bossWave' : 'wave');
    R.started = true;
  }
  function waveHint(w){ const names = [...new Set(w.groups.map(g => SIEGE_ENEMIES[g[0]].name))]; return names.join(' · '); }
  function updateWaves(dt){
    while (R.queue.length && R.queue[0].t <= R.t) { const q = R.queue.shift(); spawnEnemy(q.type, q.hp, q.wave); }
    const waves = MAP.def.waves;
    if (R.wave >= 0 && !R.waveSpawned[R.wave] && !R.queue.some(q => q.wave === R.wave)) {
      R.waveSpawned[R.wave] = true; payWave(R.wave);
      if (R.wave < waves.length - 1) R.countdown = waves[R.wave].wait || 12;
    }
    if (R.countdown > 0) { R.countdown -= dt; if (R.countdown <= 0) { R.countdown = 0; startWave(false); } }
    if (R.wave === waves.length - 1) checkWin();
  }

  /* ---------- towers ---------- */
  function merge(into, mods){
    for (const k in mods) {
      const v = mods[k];
      if (v && typeof v === 'object' && !Array.isArray(v)) into[k] = Object.assign({}, into[k] || {}, v);
      else if (typeof v === 'number' && /Mul$/.test(k)) into[k] = (into[k] == null ? 1 : into[k])*v;
      else if (typeof v === 'number' && typeof into[k] === 'number') into[k] += v;
      else into[k] = v;
    }
    return into;
  }
  function statsOf(def, tiers){
    const s = merge({}, def.base);
    def.paths.forEach((p, pi) => { for (let t = 0; t < tiers[pi]; t++) merge(s, p.tiers[t].mods); });
    s.dmg = s.damage*(s.damageMul || 1); s.interval = s.rate*(s.rateMul || 1); s.rng = s.range*(s.rangeMul || 1);
    s.critX = s.critMul || 2;     // base critMul (2x) times any upgrade multipliers
    return s;
  }
  /* Bloons rule: one path to 5, a second path to 2, the third locked */
  function pathState(t, pi){
    const tiers = t.tiers, cur = tiers[pi], def = t.def.paths[pi];
    if (cur >= def.tiers.length) return {state:'max'};
    const others = tiers.filter((v, i) => i !== pi), usedOthers = others.filter(v => v > 0).length;
    if (cur === 0 && usedOthers >= 2) return {state:'locked', why:'Two other paths are in use'};
    if (cur >= 2 && others.some(v => v > 2)) return {state:'capped', why:'Another path is past tier 2'};
    const up = def.tiers[cur];
    return {state:'open', up, cost:up.cost};
  }
  function build(spot, typeId){
    const def = SIEGE_TOWERS[typeId]; if (!def || spot.tower || R.gold < def.cost || R.over) return false;
    R.gold -= def.cost;
    const t = {id:R.nextId++, typeId, def, spot, x:spot.x, y:spot.y, tiers:[0, 0, 0], spent:def.cost, mode:'first', cd:.4, kills:0, dealt:0, atkFlip:0,
      soldiers:[], barrier:null, abilityAt:0};
    spot.tower = t; spot.img.setTexture('s_dais').setOrigin(.5, 18/40);
    t.sprite = sc.add.sprite(t.x, t.y - 8, def.atlas, def.anims.idle[0]).setScale(def.scale).setDepth(t.y);
    t.sprite.play(def.atlas + ':idle');
    t.stats = statsOf(def, t.tiers);
    R.towers.push(t);
    burst(t.x, t.y - 20, 0xffffff, 12); fx('build');
    refreshTowerVisual(t);
    return t;
  }
  function sell(t){
    const refund = Math.round(t.spent*SIEGE_RULES.sellRefund);
    R.gold += refund; floatText(t.x, t.y - 50, '+' + refund, '#ffc94d', true);
    t.soldiers.forEach(s => removeBlocker(s)); if (t.barrier) removeBlocker(t.barrier);
    t.sprite.destroy(); for (const k of ['glow', 'aura', 'sparks', 'halo']) if (t[k]) { sc.tweens.killTweensOf(t[k]); t[k].destroy(); }
    t.spot.tower = null; t.spot.img.setTexture('s_spot').setOrigin(.5, 25/44);
    R.towers = R.towers.filter(x => x !== t);
    burst(t.x, t.y - 10, 0xc9b38a, 10); fx('sell');
  }
  function upgrade(t, pi){
    const st = pathState(t, pi); if (st.state !== 'open' || R.gold < st.cost) return false;
    R.gold -= st.cost; t.spent += st.cost; t.tiers[pi]++;
    t.stats = statsOf(t.def, t.tiers);
    syncSummons(t); refreshTowerVisual(t);
    burst(t.x, t.y - 30, parseInt(t.def.paths[pi].color.slice(1), 16), 18); fx('upgrade');
    return true;
  }
  /* upgrade visuals: a ground glow and a body aura in the colour of the leading path, both growing with tier;
     sparks from tier 3, a pulsing halo at tier 5 */
  function refreshTowerVisual(t){
    const total = t.tiers.reduce((a, b) => a + b, 0), top = Math.max(...t.tiers);
    if (!total) return;
    const col = parseInt(t.def.paths[t.tiers.indexOf(top)].color.slice(1), 16);
    if (!t.glow) {
      t.glow = sc.add.image(t.x, t.y - 6, 's_glow').setBlendMode('ADD').setDepth(t.y - 1.5);
      t.aura = sc.add.image(t.x, t.y - 34, 's_aura').setBlendMode('ADD').setDepth(t.y - .5);
      sc.tweens.add({targets:[t.glow, t.aura], alpha:{from:.65, to:1}, yoyo:true, repeat:-1, duration:900, ease:'Sine.easeInOut'});
    }
    t.glow.setTint(col).setScale((.55 + total*.075)/RES);
    t.aura.setTint(col).setScale((.5 + top*.1)/RES, (.55 + top*.11)/RES).setVisible(top >= 2);
    t.sprite.setScale(t.def.scale*(1 + total*.012));
    if (top >= 3) {
      if (t.sparks) t.sparks.destroy();
      t.sparks = sc.add.particles(t.x, t.y - 30, 's_spark', {x:{min:-14, max:14}, speedY:{min:-40, max:-14}, speedX:{min:-8, max:8}, lifespan:900, scale:{start:.45, end:0},
        alpha:{start:.9, end:0}, frequency:top >= 5 ? 70 : top >= 4 ? 130 : 220, tint:col, blendMode:'ADD'}).setDepth(t.y + 1);
    }
    if (top >= 5 && !t.halo) {
      t.halo = sc.add.image(t.x, t.y - 4, 's_ring').setBlendMode('ADD').setTint(col).setDepth(t.y - 1.4).setScale(.45, .45);
      sc.tweens.add({targets:t.halo, scaleX:.62, scaleY:.62, alpha:{from:.8, to:0}, repeat:-1, duration:1400});
    }
  }

  function pickTarget(t, range){
    let best = null, bv = -Infinity;
    const mode = t.stats.lockStrong ? 'strong' : t.mode;
    for (const e of R.enemies) {
      if (e.dead || !inRange(t.x, t.y, range, e.x, e.y)) continue;
      const v = mode === 'first' ? e.d : mode === 'last' ? -e.d : mode === 'strong' ? e.hp + (e.boss ? 1e6 : 0) : -gdist(t.x, t.y, e.x, e.y);
      if (v > bv) { bv = v; best = e; }
    }
    return best;
  }
  function rateBuff(t){
    let m = 1;
    for (const o of R.towers) if (o !== t && o.stats.aura && inRange(o.x, o.y, o.stats.aura.radius, t.x, t.y)) m = Math.min(m, o.stats.aura.rateMul);
    if (R.rallyUntil > R.t && R.hero && !R.hero.dead && inRange(R.hero.x, R.hero.y, 140, t.x, t.y)) m *= .6;
    return m;
  }
  function updateTowers(dt){
    for (const t of R.towers) {
      t.cd -= dt;
      if (t.cd > 0) continue;
      const s = t.stats, tgt = pickTarget(t, s.rng);
      if (!tgt) { t.cd = .1; continue; }
      t.cd = s.interval*rateBuff(t);
      attackAnim(t, tgt);
      R.later.push({t:R.t + .12, fn:() => towerHit(t, tgt)});
    }
  }
  function attackAnim(t, tgt){
    t.sprite.setFlipX(tgt.x < t.x);
    t.atkFlip ^= 1;
    t.sprite.play(t.def.atlas + ':attack' + t.atkFlip, true);
    t.sprite.once('animationcomplete', () => { if (t.sprite.active) t.sprite.play(t.def.atlas + ':idle', true); });
  }
  function towerHit(t, e){
    if (!R.towers.includes(t)) return;
    const s = t.stats;
    if (e.dead) { e = pickTarget(t, s.rng*1.15); if (!e) return; }
    slash(e.x, e.y - e.def.size, t.def.fx.slash, t.x > e.x);
    if (s.execute && !e.boss && e.hp/e.maxHp < s.execute) { floatText(e.x, e.y - 30, 'EXECUTE', '#ff5c7a', true); fx('crit'); kill(e, t); return; }
    const crit = s.crit && Math.random() < s.crit, o = {src:t, crit, pierce:s.pierce, bossMul:s.bossMul};
    const dmg = s.dmg*(crit ? s.critX : 1);
    if (crit) fx('crit'); else fx(t.def.base.type === 'physical' ? 'hitHeavy' : 'hitBlade');
    onHitEffects(t, e, dmg);
    hurt(e, dmg, s.type, o);
  }
  /* side effects of a tower hit, from its merged upgrade mods */
  function onHitEffects(t, e, dmg){
    const s = t.stats;
    if (s.slow) { e.slowPct = R.t < e.slowUntil ? Math.max(e.slowPct, s.slow.pct) : s.slow.pct; e.slowUntil = Math.max(e.slowUntil, R.t + s.slow.dur); }
    if (s.haunt) e.haunt = Math.max(e.haunt, s.haunt);
    if (s.shred) e.shred = Math.min(e.armor, e.shred + s.shred);
    if (s.bleed) e.bleed = {dps:dmg*s.bleed.pct/s.bleed.dur, until:R.t + s.bleed.dur, src:t};
    if (s.cleave) {
      const near = R.enemies.filter(o => o !== e && !o.dead && gdist(o.x, o.y, e.x, e.y) < 46).sort((a, b) => gdist(a.x, a.y, e.x, e.y) - gdist(b.x, b.y, e.x, e.y)).slice(0, s.cleave.count);
      for (const o of near) { slash(o.x, o.y - o.def.size, t.def.fx.slash, t.x > o.x); hurt(o, dmg*s.cleave.pct, s.type, {src:t, pierce:s.pierce, bossMul:s.bossMul}); }
    }
    if (s.splash) {
      ring(e.x, e.y - 4, s.splash.radius, 0xffe08a);
      for (const o of R.enemies) if (o !== e && !o.dead && gdist(o.x, o.y, e.x, e.y) < s.splash.radius) hurt(o, dmg*s.splash.pct, 'holy', {src:t, bossMul:s.bossMul, quiet:true});
    }
  }

  /* ---------- summons: shadow soldiers and guardian barriers ---------- */
  function rallyOf(t){
    const n = nearestOnPath(t.x, t.y);
    return {d:n.d, x:n.x, y:n.y};
  }
  function syncSummons(t){
    const s = t.stats;
    // soldiers: match the count and refresh stats (keeps the ones already standing)
    if (s.soldiers) {
      const sd = s.soldiers, rally = rallyOf(t);
      while (t.soldiers.length > sd.count) removeBlocker(t.soldiers.pop());
      while (t.soldiers.length < sd.count) t.soldiers.push(makeSoldier(t, sd, rally, t.soldiers.length));
      t.soldiers.forEach((so, i) => { const k = so.hp/so.maxHp; so.maxHp = sd.hp; so.hp = Math.max(1, k*sd.hp); so.dmg = sd.dmg; so.rate = sd.rate || .9; so.respawn = sd.respawn; so.explode = sd.explode || 0;
        const h = soldierHome(rally, i, sd.count); so.hx = h.x; so.hy = h.y; });
    }
    if (s.barrier) {
      const b = s.barrier;
      if (!t.barrier) t.barrier = makeBarrier(t, rallyOf(t));
      const k = t.barrier.hp/t.barrier.maxHp; Object.assign(t.barrier, {maxHp:b.hp, cap:b.cap, regen:b.regen || 0, dr:b.dr || 0, reflect:b.reflect || 0, r:b.radius || 16});
      t.barrier.hp = Math.max(1, k*b.hp);
    }
  }
  function soldierHome(rally, i, n){
    const p = pathAt(rally.d + (i - (n - 1)/2)*18), side = i % 2 ? 1 : -1;
    return {x:p.x - p.dy*5*side, y:p.y + p.dx*3*side};
  }
  function makeSoldier(t, sd, rally, i, temp){
    const h = temp ? rally : soldierHome(rally, i, sd.count);
    const img = sc.add.sprite(h.x, h.y, 'tower1', 't1_r1c1').setScale(.24).setTint(0x3a1d7a).setAlpha(.92);
    img.play('tower1:idle');
    const so = {kind:'soldier', tower:t, x:h.x, y:h.y, hx:h.x, hy:h.y, r:9, cap:1, engaged:new Set(), hp:sd.hp, maxHp:sd.hp, dmg:sd.dmg, rate:sd.rate || .9, cd:.3,
      respawn:sd.respawn || 10, explode:sd.explode || 0, dead:false, respawnAt:0, stunUntil:0, temp:temp || 0, img,
      alive(){ return !this.dead; }, holdsBoss(){ return false; },
      hit(dmg){ if (this.dead) return; this.hp -= dmg; if (this.hp <= 0) soldierDown(this); },
      stun(s){ this.stunUntil = R.t + s; },
      destroy(){ this.img.destroy(); }};
    R.blockers.push(so);
    if (temp) burst(h.x, h.y - 10, 0x7b4bff, 8);
    return so;
  }
  function soldierDown(so){
    so.dead = true; for (const e of so.engaged) e.blockedBy = null; so.engaged.clear();
    burst(so.x, so.y - 10, 0x5b2bbf, 10); fx('soldierDie');
    if (so.explode) { ring(so.x, so.y, 54, 0x9d6bff); for (const e of R.enemies) if (!e.dead && gdist(e.x, e.y, so.x, so.y) < 54) hurt(e, so.explode, 'shadow', {src:so.tower, big:true}); }
    if (so.temp) { removeBlocker(so); return; }
    so.img.setVisible(false); so.respawnAt = R.t + so.respawn;
  }
  function updateSoldiers(dt){
    for (const so of R.blockers) {
      if (so.kind !== 'soldier') continue;
      if (so.temp && R.t >= so.temp) { burst(so.x, so.y - 10, 0x5b2bbf, 6); removeBlocker(so); continue; }
      if (so.dead) { if (R.t >= so.respawnAt) { so.dead = false; so.hp = so.maxHp; so.x = so.hx; so.y = so.hy; so.img.setVisible(true).setPosition(so.x, so.y); burst(so.x, so.y - 10, 0x7b4bff, 6); } continue; }
      if (R.t < so.stunUntil) continue;
      let tgt = [...so.engaged].find(e => !e.dead);
      if (!tgt) {   // step out to meet an enemy close to the post, otherwise walk back
        let best = null, bd = 46;
        for (const e of R.enemies) { if (e.dead || e.boss || (e.blockedBy && e.blockedBy !== so)) continue; const d = gdist(e.x, e.y, so.hx, so.hy); if (d < bd) { bd = d; best = e; } }
        const gx = best ? best.x : so.hx, gy = best ? best.y : so.hy, d = gdist(so.x, so.y, gx, gy);
        if (d > 3) { const sp = 70*dt/d; so.x += (gx - so.x)*Math.min(1, sp); so.y += (gy - so.y)*Math.min(1, sp); so.img.setFlipX(gx < so.x); }
        if (so.hp < so.maxHp) so.hp = Math.min(so.maxHp, so.hp + so.maxHp*.06*dt);
        if (best && gdist(so.x, so.y, best.x, best.y) < 22) tgt = best;
      }
      so.cd -= dt;
      if (tgt && so.cd <= 0) {
        so.cd = so.rate; so.img.setFlipX(tgt.x < so.x); so.img.play('tower1:attack' + (Math.random() < .5 ? 0 : 1), true);
        so.img.once('animationcomplete', () => { if (so.img.active) so.img.play('tower1:idle', true); });
        R.later.push({t:R.t + .1, fn:() => { if (!tgt.dead && !so.dead) { hurt(tgt, so.dmg, 'shadow', {src:so.tower, quiet:true}); fx('soldierHit'); } }});
      }
    }
  }
  function makeBarrier(t, rally){
    const img = sc.add.image(rally.x, rally.y, 's_barrier').setOrigin(.5, .82).setScale(1/RES).setAlpha(.9);
    const b = {kind:'barrier', tower:t, x:rally.x, y:rally.y, r:16, cap:2, engaged:new Set(), hp:200, maxHp:200, regen:6, dr:0, reflect:0, dead:false, respawnAt:0, invulnUntil:0, img,
      alive(){ return !this.dead; }, holdsBoss(){ return R.t < this.invulnUntil; },
      hit(dmg, e){ if (this.dead) return; if (this.reflect && e) hurt(e, dmg*this.reflect, 'physical', {pierce:true, quiet:true, src:t});
        if (R.t < this.invulnUntil) return; this.hp -= dmg*(1 - this.dr); if (this.hp <= 0) { this.dead = true; for (const x of this.engaged) x.blockedBy = null; this.engaged.clear(); this.respawnAt = R.t + 8; this.img.setVisible(false); burst(this.x, this.y - 12, 0x4fb3ff, 14); fx('barrierBreak'); } },
      stun(){}, destroy(){ this.img.destroy(); }};
    R.blockers.push(b);
    return b;
  }
  function updateBarriers(dt){
    for (const b of R.blockers) {
      if (b.kind !== 'barrier') continue;
      if (b.dead) { if (R.t >= b.respawnAt) { b.dead = false; b.hp = b.maxHp; b.img.setVisible(true); burst(b.x, b.y - 12, 0x4fb3ff, 8); } continue; }
      b.hp = Math.min(b.maxHp, b.hp + b.regen*dt);
      const wall = R.t < b.invulnUntil;
      b.img.setTint(wall ? 0xffd166 : 0xffffff).setAlpha(.55 + .4*(b.hp/b.maxHp)).setScale((wall ? 1.25 : 1)*(.8 + b.r/80)/RES);
    }
  }

  /* ---------- tier-5 abilities (cast automatically when ready and useful) ---------- */
  const ABILITY = {
    deathMark(t){
      let best = null; for (const e of R.enemies) if (!e.dead && !e.boss && inRange(t.x, t.y, t.stats.rng*1.5, e.x, e.y) && (!best || e.hp > best.hp)) best = e;
      if (!best) return false;
      attackAnim(t, best); ring(best.x, best.y - 10, 40, 0xff3d6e); slash(best.x, best.y - best.def.size, 0xff3d6e, t.x > best.x);
      floatText(best.x, best.y - 40, 'DEATH MARK', '#ff5c7a', true); fx('ability'); kill(best, t); return true;
    },
    shadowArmy(t, a){
      const live = R.enemies.filter(e => !e.dead); if (live.length < 3) return false;
      const front = Math.max(...live.map(e => e.d)), back = Math.min(...live.map(e => e.d)), n = a.count || 8;
      for (let i = 0; i < n; i++) { const d = clamp(front + 30 - (front + 30 - back)*i/Math.max(1, n - 1), 10, MAP.path.len - 10), p = pathAt(d), side = i % 2 ? 1 : -1;
        const sd = t.stats.soldiers || {hp:150, dmg:12, rate:.9};
        makeSoldier(t, {hp:sd.hp, dmg:sd.dmg, rate:sd.rate, explode:sd.explode}, {x:p.x - p.dy*5*side, y:p.y + p.dx*3*side}, i, R.t + (a.dur || 10)); }
      banner('SHADOW ARMY', ''); fx('ability'); return true;
    },
    frostVeil(t, a){
      const live = R.enemies.filter(e => !e.dead); if (live.length < 4 && !R.boss) return false;
      for (const e of live) e.frozenUntil = Math.max(e.frozenUntil, R.t + (e.boss ? a.dur/2 : a.dur));
      sc.cameras.main.flash(250, 140, 220, 255); fx('freeze'); toastIn('Frozen Veil'); return true;
    },
    swordWave(t, a){
      if (R.enemies.filter(e => !e.dead).length < 3 && !R.boss) return false;
      const img = sc.add.image(0, 0, 's_wave').setScale(1/RES).setBlendMode('ADD').setDepth(Z.fx);
      R.effects.push({kind:'wave', d:MAP.path.len, speed:720, dmg:a.dmg, hit:new Set(), img, src:t});
      attackAnim(t, {x:t.x + 1}); fx('swordWave'); return true;
    },
    wall(t, a){
      const b = t.barrier; if (!b || b.dead) return false;
      if (!R.enemies.some(e => !e.dead && gdist(e.x, e.y, b.x, b.y) < 120)) return false;
      b.invulnUntil = R.t + a.dur; b.cap += 4; R.later.push({t:R.t + a.dur, fn:() => { b.cap = Math.max(1, b.cap - 4); }});
      floatText(b.x, b.y - 40, 'UNBREAKABLE', '#ffd166', true); fx('ability'); return true;
    },
    radiantBurst(t, a){
      const live = R.enemies.filter(e => !e.dead); if (live.length < 4 && !R.boss) return false;
      sc.cameras.main.flash(300, 255, 240, 190);
      for (const e of live) { hurt(e, a.dmg, 'holy', {src:t, bossMul:t.stats.bossMul, quiet:!e.boss}); burst(e.x, e.y - 10, 0xffe08a, 3); }
      fx('burst'); toastIn('Radiant Burst'); return true;
    },
  };
  function updateAbilities(){
    for (const t of R.towers) {
      const a = t.stats.ability; if (!a || R.t < t.abilityAt) continue;
      const fn = ABILITY[a.id]; if (!fn) continue;
      if (fn(t, a)) t.abilityAt = R.t + a.every; else t.abilityAt = R.t + .5;
    }
  }
  function updateEffects(dt){
    for (let i = R.effects.length - 1; i >= 0; i--) {
      const f = R.effects[i];
      if (f.kind === 'missile') {
        if (!f.tgt || f.tgt.dead) { let b = null, bd = 1e9; for (const e of R.enemies) { if (e.dead) continue; const d = Math.hypot(e.x - f.x, e.y - f.y); if (d < bd) { bd = d; b = e; } } f.tgt = b; }
        f.life -= dt;
        if (f.tgt) { const tx = f.tgt.x, ty = f.tgt.y - f.tgt.def.size, a = Math.atan2(ty - f.y, tx - f.x); f.vx += Math.cos(a)*900*dt; f.vy += Math.sin(a)*900*dt;
          const v = Math.hypot(f.vx, f.vy); if (v > 340) { f.vx *= 340/v; f.vy *= 340/v; }
          if (Math.hypot(tx - f.x, ty - f.y) < 12) { hurt(f.tgt, f.dmg, 'holy', {src:R.heroStats}); burst(f.x, f.y, 0xc9a9ff, 5); f.life = 0; } }
        f.x += f.vx*dt; f.y += f.vy*dt; f.img.setPosition(f.x, f.y);
        if (f.life <= 0) { f.img.destroy(); R.effects.splice(i, 1); }
        continue;
      }
      if (f.kind === 'wave') {
        f.d -= f.speed*dt; const p = pathAt(f.d);
        f.img.setPosition(p.x, p.y - 14).setFlipX(p.dx > 0).setDepth(p.y + 4);
        for (const e of R.enemies) if (!e.dead && !f.hit.has(e) && Math.abs(e.d - f.d) < 30) { f.hit.add(e); hurt(e, f.dmg, 'physical', {pierce:true, src:f.src, big:true}); }
        if (f.d <= 0) { f.img.destroy(); R.effects.splice(i, 1); }
      }
    }
  }

  /* ---------- blockers (soldiers, barriers, hero) ---------- */
  function removeBlocker(b){ for (const e of b.engaged) e.blockedBy = null; b.engaged.clear(); b.dead = true; if (b.destroy) b.destroy(); R.blockers = R.blockers.filter(x => x !== b); }
  function updateBlocking(){
    for (const e of R.enemies) {
      if (e.dead || e.blockedBy) continue;
      for (const b of R.blockers) {
        if (!b.alive() || b.engaged.size >= b.cap || (e.boss && !b.holdsBoss())) continue;
        if (gdist(e.x, e.y, b.x, b.y) <= b.r + e.def.size) { e.blockedBy = b; b.engaged.add(e); break; }
      }
    }
  }

  /* ---------- effects ---------- */
  function burst(x, y, color, n){
    const p = sc.add.particles(x, y, 's_spark', {speed:{min:30, max:120}, lifespan:420, scale:{start:.7, end:0}, tint:color, emitting:false, blendMode:'ADD'});
    p.setDepth(Z.fx); p.explode(n); sc.time.delayedCall(600, () => p.destroy());
  }
  function slash(x, y, color, flip){
    const s = sc.add.image(x, y, 's_slash').setScale(.9/RES).setTint(color).setBlendMode('ADD').setDepth(Z.fx).setFlipX(flip).setRotation(rnd(-.4, .4));
    sc.tweens.add({targets:s, scale:1.3/RES, alpha:0, duration:220, onComplete:() => s.destroy()});
  }
  function ring(x, y, r, color){
    const g = sc.add.image(x, y, 's_ring').setTint(color).setBlendMode('ADD').setDepth(Z.fx).setScale(.1);
    sc.tweens.add({targets:g, scaleX:r/60, scaleY:r/60, alpha:{from:1, to:0}, duration:420, onComplete:() => g.destroy()});
  }
  function floatText(x, y, txt, color, big){
    let t = R.texts.find(t => !t.visible);
    if (!t) { if (R.texts.length >= 70) t = R.texts.shift(); else t = sc.add.text(0, 0, '', {fontFamily:'Rajdhani, system-ui, sans-serif', fontStyle:'bold', stroke:'#000', strokeThickness:3, resolution:2}).setOrigin(.5); R.texts.push(t); }
    sc.tweens.killTweensOf(t);
    t.setText(String(txt)).setPosition(x, y).setColor(color).setFontSize(big ? 17 : 12).setDepth(Z.text).setAlpha(1).setVisible(true);
    sc.tweens.add({targets:t, y:y - 22, alpha:0, duration:700, onComplete:() => t.setVisible(false)});
  }
  /* game event -> sound (defs live in js/audio.js; the t* ones are Siege's own) */
  const SOUND = {build:'tBuild', sell:'tSell', upgrade:'tUpgrade', die:'edie', leak:'tLeak', wave:'tWave', bossWave:'bossIn', bossIn:'bossIn', bossDie:'bossDie',
    crit:'crit', hitBlade:'tBlade', hitHeavy:'tSword', stomp:'spell', win:'win', lose:'lose',
    soldierDie:'tSoldier', barrierBreak:'hurt', ability:'arcane', freeze:'tFreeze', swordWave:'tWaveSw', burst:'tBurst',
    heroDown:'phurt', heroUp:'heart', heroHit:'ehit', shock:'spell', rally:'glevel', dash:'dash', arcane:'arcane'};
  function fx(id){ const s = SOUND[id]; if (s && sfx[s]) sfx[s](); }

  /* ---------- per-frame drawing ---------- */
  function draw(){
    const g = R.shadowG; g.clear(); g.fillStyle(0x000000, .28);
    const bars = R.barG; bars.clear();
    for (const e of R.enemies) {
      const s = e.def.size, moving = !e.blockedBy && slowFactor(e) > 0;
      const bob = moving ? Math.abs(Math.sin(R.t*9 + e.seed))*2.2 : 0;
      e.img.setPosition(e.x, e.y - bob).setDepth(e.y);
      e.img.setScale((1 + (moving ? Math.sin(R.t*18 + e.seed)*.04 : 0))/RES, (1 - (moving ? Math.sin(R.t*18 + e.seed)*.04 : 0))/RES);
      if (e.flash > 0) { e.img.setTintFill(0xffffff); e.flash -= sc.game.loop.delta/1000; }
      else if (R.t < e.frozenUntil) e.img.setTint(0x9fe8ff); else if (R.t < e.slowUntil) e.img.setTint(0xb7c9ff); else e.img.clearTint();
      g.fillEllipse(e.x, e.y, s*2.1, s*.9);
      if (e.hp < e.maxHp && !e.boss) { const w = Math.max(16, s*2), y = e.y - e.img.displayHeight - 6; bars.fillStyle(0x000000, .7).fillRect(e.x - w/2 - 1, y - 1, w + 2, 5); bars.fillStyle(e.armor - e.shred > .05 ? 0x9fb2d9 : 0x5cff8f).fillRect(e.x - w/2, y, w*clamp(e.hp/e.maxHp, 0, 1), 3); }
    }
    for (const t of R.towers) g.fillEllipse(t.x, t.y - 2, 30, 11);
    drawHero(g, bars);
    for (const b of R.blockers) {
      if (b.dead || b.kind === 'hero') continue;
      if (b.kind === 'soldier') { b.img.setPosition(b.x, b.y).setDepth(b.y); g.fillEllipse(b.x, b.y, 16, 6); }
      else b.img.setDepth(b.y);
      if (b.hp < b.maxHp) { const w = b.kind === 'barrier' ? 30 : 16, y = b.y - (b.kind === 'barrier' ? 44 : 34); bars.fillStyle(0x000000, .7).fillRect(b.x - w/2 - 1, y - 1, w + 2, 4); bars.fillStyle(b.kind === 'barrier' ? 0x6fc3ff : 0xb48cff).fillRect(b.x - w/2, y, w*clamp(b.hp/b.maxHp, 0, 1), 2); }
    }
    if (R.sel && R.sel.tower) { const t = R.sel.tower, r = t.stats.rng; R.rangeG.clear().lineStyle(2, 0xffffff, .5).fillStyle(0xffffff, .08).fillEllipse(t.x, t.y, r*2, r*2*SIEGE_RULES.isoY).strokeEllipse(t.x, t.y, r*2, r*2*SIEGE_RULES.isoY); }
    else R.rangeG.clear();
  }

  /* ---------- DOM: HUD, build menu, tower panel, end screen ---------- */
  function buildDom(){
    const g = document.createElement('div'); g.id = 'siege'; g.className = 'gate siege';
    g.innerHTML = `
      <div class="g-canvas" id="sCanvas"></div>
      <div class="s-hud" id="sHud">
        <div class="s-chips"><span class="s-chip life"><b>❤</b><i id="sLives">20</i></span><span class="s-chip gold"><b>🪙</b><i id="sGold">0</i></span><span class="s-chip wave"><b>🌊</b><i id="sWave">0/15</i></span></div>
        <div class="s-ctrl"><button class="s-btn" id="sSpeed" title="Game speed">1x</button><button class="s-btn" id="sPause" title="Pause">⏸</button></div>
      </div>
      <div class="g-boss s-boss" id="sBoss"><span id="sBossName">BOSS</span><div class="g-bar boss"><i id="sBossHp"></i></div></div>
      <div class="s-bar" id="sBar"><button class="s-next" id="sNext"><i id="sNextFill"></i><span id="sNextT">▶ Start</span></button><div class="s-abil" id="sAbil"></div></div>
      <div class="s-pop" id="sPop"></div>
      <div class="s-panel" id="sPanel"></div>
      <div class="s-toast" id="sToast"></div>
      <div class="g-banner" id="sBanner"></div>
      <div class="g-modal" id="sModal"></div>`;
    document.body.appendChild(g); document.body.classList.add('in-gate');
    const $$ = id => document.getElementById(id);
    el = {root:g, hud:$$('sHud'), bar:$$('sBar'), lives:$$('sLives'), gold:$$('sGold'), wave:$$('sWave'), speed:$$('sSpeed'), next:$$('sNext'), nextT:$$('sNextT'), nextFill:$$('sNextFill'),
      pop:$$('sPop'), panel:$$('sPanel'), toast:$$('sToast'), banner:$$('sBanner'), modal:$$('sModal'), boss:$$('sBoss'), bossHp:$$('sBossHp'), bossName:$$('sBossName'), abil:$$('sAbil')};
    $$('sPause').onclick = () => pause(true);
    el.speed.onclick = () => { R.speed = R.speed === 1 ? 2 : 1; el.speed.textContent = R.speed + 'x'; el.speed.classList.toggle('on', R.speed === 2); };
    el.next.onclick = () => { if (R.wave < MAP.def.waves.length - 1 && (R.wave < 0 || R.countdown > 0)) startWave(R.wave >= 0); };
    g.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.stopPropagation(); }, true);
    window.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVis);
  }
  function onKey(e){
    if (!R || R.over) return; const k = e.key.toLowerCase();
    if (k === 'escape') { if (R.sel) closeMenus(); else pause(!R.paused); }
    if (k === 'p') pause(!R.paused);
    if (R.paused) return;
    if (k === 'f') el.speed.click();
    if (k === 'n' || k === 'enter') el.next.click();
    const ab = Object.keys(R.abil || {})[+k - 1]; if (ab) cast(ab);
  }
  function onVis(){ if (document.hidden && R && !R.over && !R.paused) pause(true); }
  function teardown(){
    window.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', onVis);
    if (game) { game.destroy(true); game = null; }
    sc = null; R = null; MAP = null;
    if (el.root) el.root.remove(); el = {};
    document.body.classList.remove('in-gate');
  }
  function hud(){
    el.lives.textContent = R.lives; el.gold.textContent = R.gold;
    el.wave.textContent = `${Math.max(0, R.wave + 1)}/${MAP.def.waves.length}`;
    const last = R.wave >= MAP.def.waves.length - 1;
    if (R.wave < 0) { el.nextT.textContent = '▶ Start wave 1'; el.next.classList.add('ready'); el.next.disabled = false; el.nextFill.style.width = '0'; }
    else if (R.countdown > 0 && !last) { const b = Math.round(R.countdown*SIEGE_RULES.earlyGoldPerSec), w = MAP.def.waves[R.wave].wait || 12;
      el.nextT.textContent = `⏩ Wave ${R.wave + 2}  +${b}🪙`; el.next.classList.add('ready'); el.next.disabled = false; el.nextFill.style.width = (100 - R.countdown/w*100) + '%'; }
    else { el.nextT.textContent = last ? 'Final wave' : `Wave ${R.wave + 1} incoming`; el.next.classList.remove('ready'); el.next.disabled = true; el.nextFill.style.width = '0'; }
    if (R.boss) el.bossHp.style.width = Math.max(0, R.boss.hp/R.boss.maxHp*100) + '%';
    if (R.sel) refreshMenus();
    abilityHud();
  }
  function banner(title, sub){
    el.banner.innerHTML = `<b>${title}</b>${sub ? `<span>${sub}</span>` : ''}`;
    el.banner.classList.remove('on'); void el.banner.offsetWidth; el.banner.classList.add('on');
  }
  let toastTimer = 0;
  function toastIn(msg){ el.toast.textContent = msg; el.toast.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.toast && el.toast.classList.remove('on'), 1800); }

  /* tap on the field: a spot opens the build menu, a tower opens its panel, anywhere else moves the hero */
  function onTap(p){
    if (!R || R.over || R.paused) return;
    const x = p.worldX, y = p.worldY;
    const spot = R.spots.find(s => Math.abs(s.x - x) < 30 && y > s.y - (s.tower ? 62 : 26) && y < s.y + 16);
    if (spot) { openSpot(spot); return; }
    if (R.sel) { closeMenus(); return; }
    heroMoveTo(x, y);
  }
  function openSpot(spot){
    R.sel = {spot, tower:spot.tower};
    sfx.tap && sfx.tap();
    if (spot.tower) { el.pop.classList.remove('on'); openPanel(spot.tower); }
    else { el.panel.classList.remove('on'); openBuild(spot); }
  }
  function closeMenus(){ R.sel = null; el.pop.classList.remove('on'); el.panel.classList.remove('on'); }
  function openBuild(spot){
    el.pop.innerHTML = `<div class="s-pop-h">Build</div>` + Object.entries(SIEGE_TOWERS).map(([id, d]) =>
      `<button class="s-buy" data-build="${id}" style="--tc:${d.color}"><span class="s-ic">${d.icon}</span><b>${d.name}</b><em>🪙 ${d.cost}</em><small>${d.blurb}</small></button>`).join('');
    el.pop.querySelectorAll('[data-build]').forEach(b => b.onclick = () => { const t = build(spot, b.dataset.build); if (t) { closeMenus(); } });
    el.pop.classList.add('on'); placePop(spot); refreshMenus();
  }
  function placePop(spot){
    const s = toScreen(spot.x, spot.y), W = window.innerWidth, H = window.innerHeight, r = el.pop.getBoundingClientRect();
    let left = clamp(s.x - r.width/2, 8, W - r.width - 8), top = s.y - r.height - 30;
    if (top < 70) top = Math.min(H - r.height - 90, s.y + 24);
    el.pop.style.left = left + 'px'; el.pop.style.top = top + 'px';
  }
  function openPanel(t){
    R.sel = {spot:t.spot, tower:t};
    renderPanel(t); el.panel.classList.add('on');
  }
  const MODES = {first:'First', last:'Last', strong:'Strongest', close:'Closest'};
  /* the upgrade panel: three paths with tier pips, the next upgrade (name, effect, cost) or why it's locked */
  function renderPanel(t){
    const refund = Math.round(t.spent*SIEGE_RULES.sellRefund), s = t.stats;
    const rows = t.def.paths.map((p, pi) => {
      const st = pathState(t, pi), tier = t.tiers[pi];
      const pips = p.tiers.map((x, i) => `<i class="${i < tier ? 'on' : ''}" title="${x.name}"></i>`).join('');
      let body;
      if (st.state === 'open') body = `<div class="s-up-n"><b>${st.up.name}</b><small>${st.up.desc}</small></div><button class="s-up-b" data-up="${pi}" data-cost="${st.cost}">🪙 ${st.cost}</button>`;
      else if (st.state === 'max') body = `<div class="s-up-n"><b>Maxed</b><small>${p.tiers[p.tiers.length - 1].name}</small></div>`;
      else body = `<div class="s-up-n"><b>🔒 ${st.state === 'locked' ? 'Locked' : 'Capped at tier 2'}</b><small>${st.why}</small></div>`;
      return `<div class="s-path ${st.state}" style="--pc:${p.color}"><div class="s-path-h"><b>${p.name}</b><span class="s-pips">${pips}</span></div><div class="s-up">${body}</div></div>`;
    }).join('');
    const ab = s.ability ? `<div class="s-note">⚡ ${t.def.paths.map((p, i) => t.tiers[i] === 5 ? p.tiers[4].name : '').join('')}: ${R.t >= t.abilityAt ? 'ready' : 'in ' + Math.ceil(t.abilityAt - R.t) + 's'}</div>` : '';
    el.panel.innerHTML = `<div class="s-ph"><span class="s-ic" style="--tc:${t.def.color}">${t.def.icon}</span><div><b>${t.def.name}</b>
        <small>${Math.round(s.dmg)} ${SIEGE_DAMAGE[s.type].name.toLowerCase()} dmg · ${(1/s.interval).toFixed(1)}/s · range ${Math.round(s.rng)} · ${t.kills} kills</small></div>
        <button class="s-x" data-x title="Close">✕</button></div>
      ${rows}${ab}
      <div class="s-acts"><button data-mode ${s.lockStrong ? 'disabled' : ''}>🎯 ${s.lockStrong ? 'Strongest (locked)' : MODES[t.mode]}</button><button class="s-sell" data-sell>Sell  +${refund} 🪙</button></div>`;
    el.panel.querySelector('[data-x]').onclick = closeMenus;
    el.panel.querySelector('[data-sell]').onclick = () => { sell(t); closeMenus(); };
    el.panel.querySelector('[data-mode]').onclick = () => { const k = Object.keys(MODES); t.mode = k[(k.indexOf(t.mode) + 1) % k.length]; renderPanel(t); };
    el.panel.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { if (upgrade(t, +b.dataset.up)) renderPanel(t); });
    t.panelAbility = R.t >= t.abilityAt;
    refreshMenus();
  }
  function refreshMenus(){
    if (el.pop.classList.contains('on')) el.pop.querySelectorAll('[data-build]').forEach(b => { b.disabled = R.gold < SIEGE_TOWERS[b.dataset.build].cost; });
    if (el.panel.classList.contains('on')) {
      el.panel.querySelectorAll('[data-cost]').forEach(b => { b.disabled = R.gold < +b.dataset.cost; });
      const t = R.sel && R.sel.tower;
      if (t && t.stats.ability && Math.floor(R.t*2) !== t.panelTick) { t.panelTick = Math.floor(R.t*2); const n = el.panel.querySelector('.s-note'); if (n) n.textContent = n.textContent.replace(/: .*$/, ': ' + (R.t >= t.abilityAt ? 'ready' : 'in ' + Math.ceil(t.abilityAt - R.t) + 's')); }
    }
  }

  /* ---------- hero: your character, driven by real-life stats (SIEGE_HERO.stats) ---------- */
  function heroStats(){
    const u = opts.unlocks || {ability:[], passive:[], spell:[]}, has = id => (u.passive || []).includes(id);
    const h = SIEGE_HERO.stats(opts.T);
    if (has('irongrip')) h.damage *= 1.15;
    if (has('ironlungs')) h.speed *= 1.08;
    if (has('zen')) h.crit = Math.min(.85, h.crit + .05);
    if (has('socialite')) h.respawn *= .8;
    h.knock = has('irongrip'); h.passives = (u.passive || []).slice();
    return h;
  }
  function makeHero(){
    if (!opts.T) return null;
    const st = heroStats(), key = HEROART.prepare(sc, opts.outfit), style = HEROART.styleOf(opts.weapon);
    const post = pathAt(MAP.path.len*.52), sx = post.x + 34, sy = post.y + 10;
    const img = sc.add.sprite(sx, sy, key, HEROART.FIRST).setScale(SIEGE_HERO.scale);
    img.play(HEROART.anim(key, 'idle'));
    const h = {kind:'hero', st, key, style, fx:HEROART.FX[style], img, x:sx, y:sy, px:sx, py:sy, tx:null, ty:null, r:12, cap:SIEGE_HERO.block, engaged:new Set(),
      hp:st.maxHp, maxHp:st.maxHp, cd:0, dead:false, respawnAt:0, stunUntil:0, invulnUntil:0, atkUntil:0, sprintUntil:0, lastHit:-9,
      alive(){ return !this.dead; }, holdsBoss(){ return false; },
      hit(dmg){ if (this.dead || R.t < this.invulnUntil) return; this.hp -= dmg; this.lastHit = R.t; if (this.hp <= 0) heroDown(); },
      stun(s){ if (R.t >= this.invulnUntil) this.stunUntil = R.t + s; }, destroy(){ this.img.destroy(); }};
    R.blockers.push(h);
    R.moveMark = sc.add.image(0, 0, 's_ring').setScale(.16).setTint(0x7df0ff).setAlpha(0).setDepth(Z.shadow + 2);
    R.heroTimer = sc.add.text(0, 0, '', {fontFamily:'Rajdhani, system-ui, sans-serif', fontStyle:'bold', fontSize:'14px', color:'#ffd166', stroke:'#000', strokeThickness:3, resolution:2}).setOrigin(.5).setDepth(Z.text).setVisible(false);
    return h;
  }
  function heroMoveTo(x, y){
    const h = R.hero; if (!h) return;
    const v = MAP.def.view; x = clamp(x, -v.w/2 + 12, v.w/2 - 12); y = clamp(y, -v.h/2 + 30, v.h/2 - 12);
    h.px = x; h.py = y;                                   // new post: the hero holds here
    if (h.dead) return;
    h.tx = x; h.ty = y;
    for (const e of h.engaged) e.blockedBy = null; h.engaged.clear();   // walking away lets go of what it was holding
    R.moveMark.setPosition(x, y).setAlpha(.9).setScale(.1); sc.tweens.add({targets:R.moveMark, scale:.22, alpha:0, duration:600});
  }
  function heroDown(){
    const h = R.hero; h.dead = true; h.hp = 0; for (const e of h.engaged) e.blockedBy = null; h.engaged.clear();
    h.respawnAt = R.t + h.st.respawn; h.img.setVisible(false); burst(h.x, h.y - 20, 0xff4d6d, 16); fx('heroDown');
    toastIn(`Hero down · back in ${Math.ceil(h.st.respawn)}s`);
  }
  function heroSay(txt, color){ const h = R.hero; floatText(h.x, h.y - 70, txt, color || '#7df0ff', true); }
  function updateHero(dt){
    const h = R.hero; if (!h) return;
    if (h.dead) {
      if (R.t >= h.respawnAt) { h.dead = false; h.hp = h.maxHp; h.x = h.px; h.y = h.py; h.tx = null; h.img.setVisible(true); h.invulnUntil = R.t + 1.5; burst(h.x, h.y - 20, 0x7df0ff, 14); fx('heroUp'); }
      return;
    }
    // regen: full rate out of combat, a trickle while fighting; Radiant towers heal in range
    h.hp = Math.min(h.maxHp, h.hp + h.st.regen*(R.t - h.lastHit > 3 ? 1 : .3)*dt);
    for (const t of R.towers) if (t.stats.healHero && inRange(t.x, t.y, t.stats.healHero.radius, h.x, h.y)) h.hp = Math.min(h.maxHp, h.hp + h.maxHp*t.stats.healHero.pct*dt);
    if (R.t < h.stunUntil) return;
    const sp = h.st.speed*(R.t < h.sprintUntil ? 2.6 : 1);
    // moving to a tapped spot
    if (h.tx != null) {
      const d = Math.hypot(h.tx - h.x, h.ty - h.y);
      if (d < 3) { h.tx = null; }
      else { const k = Math.min(1, sp*dt/d); h.x += (h.tx - h.x)*k; h.y += (h.ty - h.y)*k; if (R.t >= h.atkUntil) h.img.setFlipX(h.tx < h.x); return; }
    }
    // at the post: fight what it holds, step out to meet enemies near the post, then walk back
    let tgt = [...h.engaged].find(e => !e.dead);
    if (!tgt) {
      let best = null, bd = 64;
      for (const e of R.enemies) { if (e.dead || (e.blockedBy && e.blockedBy !== h)) continue; const dd = gdist(e.x, e.y, h.px, h.py); if (dd < bd) { bd = dd; best = e; } }
      if (best && gdist(h.x, h.y, best.x, best.y) <= SIEGE_HERO.range + best.def.size) tgt = best;
      else { const gx = best ? best.x : h.px, gy = best ? best.y : h.py, d = Math.hypot(gx - h.x, gy - h.y);
        if (d > 3) { const k = Math.min(1, sp*dt/d); h.x += (gx - h.x)*k; h.y += (gy - h.y)*k; if (R.t >= h.atkUntil) h.img.setFlipX(gx < h.x); } }
    }
    h.cd -= dt;
    if (tgt && h.cd <= 0) {
      h.cd = h.st.rate; h.img.setFlipX(tgt.x < h.x);
      h.img.play(HEROART.anim(h.key, 'attack_' + h.style), true); h.atkUntil = R.t + Math.min(h.st.rate*.9, HEROART.attackMs(h.style)/1000);
      R.later.push({t:R.t + .14, fn:() => {
        if (tgt.dead || h.dead) return;
        const crit = Math.random() < h.st.crit;
        slash(tgt.x, tgt.y - tgt.def.size, h.fx.slash, h.x > tgt.x);
        hurt(tgt, h.st.damage*(crit ? 2 : 1), 'physical', {crit, src:R.heroStats});
        if (h.st.knock && !tgt.boss && !tgt.dead && !tgt.blockedBy) tgt.d = Math.max(0, tgt.d - 8);
        fx(crit ? 'crit' : 'heroHit');
      }});
    }
  }
  function drawHero(g, bars){
    const h = R.hero; if (!h) return;
    if (h.dead) { R.heroTimer.setVisible(true).setPosition(h.px, h.py - 20).setText('⟳ ' + Math.ceil(h.respawnAt - R.t)); return; }
    R.heroTimer.setVisible(false);
    const moving = h.tx != null || (R.t >= h.atkUntil && Math.hypot(h.px - h.x, h.py - h.y) > 4 && !h.engaged.size);
    if (R.t >= h.atkUntil) { const want = HEROART.anim(h.key, moving ? 'run' : 'idle'); if (!h.img.anims.currentAnim || h.img.anims.currentAnim.key !== want) h.img.play(want); }
    h.img.setPosition(h.x, h.y).setDepth(h.y).setAlpha(R.t < h.invulnUntil && Math.floor(R.t*10) % 2 ? .55 : 1);
    if (R.t < h.stunUntil) h.img.setTint(0xaaaaaa); else h.img.clearTint();
    g.fillEllipse(h.x, h.y, 26, 9);
    const w = 28, y = h.y - h.img.displayHeight*.95;
    bars.fillStyle(0x000000, .75).fillRect(h.x - w/2 - 1, y - 1, w + 2, 6); bars.fillStyle(0x3ddc97).fillRect(h.x - w/2, y, w*clamp(h.hp/h.maxHp, 0, 1), 4);
  }

  /* hero abilities: buttons in the bottom bar (and keys 1-4) */
  function buildAbilityButtons(){
    R.abil = {};
    if (!R.hero) return;
    const u = opts.unlocks || {ability:[], passive:[], spell:[]};
    const list = Object.entries(SIEGE_HERO.abilities).filter(([, a]) => a.has(u));
    el.abil.innerHTML = list.map(([id, a], i) => `<button class="g-ab s-ab" data-ab="${id}" title="${a.name} (${i + 1}): ${a.desc}"><span>${a.icon}</span><i></i><em>${a.name}</em></button>`).join('');
    el.abil.querySelectorAll('[data-ab]').forEach(b => { R.abil[b.dataset.ab] = {ready:0, total:1, btn:b}; b.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); cast(b.dataset.ab); }); });
  }
  function cast(id){
    const a = R.abil && R.abil[id], h = R.hero; if (!a || !h || R.paused || R.over || R.t < a.ready || h.dead) return;
    const ok = HERO_ABIL[id](h); if (ok === false) return;
    const cd = SIEGE_HERO.abilities[id].cd*(1 - h.st.cdr); a.ready = R.t + cd; a.total = cd;
  }
  const HERO_ABIL = {
    shock(h){
      const r = 70 + Math.min(40, opts.T.int.total*.6), dmg = (30 + opts.T.int.total*2.2)*h.st.power;
      ring(h.x, h.y - 6, r, 0x9fd4ff); sc.cameras.main.shake(120, .004); fx('shock');
      for (const e of R.enemies) if (!e.dead && gdist(e.x, e.y, h.x, h.y) < r) { hurt(e, dmg, 'holy', {big:true, src:R.heroStats}); if (!e.boss) e.stunUntil = Math.max(e.stunUntil, R.t + 1.5); }
    },
    rally(h){ R.rallyUntil = R.t + 6; ring(h.x, h.y - 6, 140, 0xffd166); heroSay('RALLY!', '#ffd166'); fx('rally'); },
    sprint(h){ h.sprintUntil = R.t + 2; h.invulnUntil = R.t + 1; heroSay('SPRINT', '#7df0ff'); fx('dash');
      for (let i = 0; i < 5; i++) R.later.push({t:R.t + i*.06, fn:() => { if (!R.hero || h.dead) return; const gh = sc.add.image(h.x, h.y, h.key, h.img.frame.name).setScale(h.img.scale).setFlipX(h.img.flipX).setAlpha(.45).setTint(0x9fd4ff).setDepth(h.y - 1); sc.tweens.add({targets:gh, alpha:0, duration:260, onComplete:() => gh.destroy()}); }}); },
    arcane(h){
      const live = R.enemies.filter(e => !e.dead); if (!live.length) return false;
      const n = 8, dmg = (14 + opts.T.int.total*1.2)*h.st.power; fx('arcane');
      for (let i = 0; i < n; i++) { const img = sc.add.image(h.x, h.y - 30, 's_orb').setBlendMode('ADD').setDepth(Z.fx).setScale(1.2/RES);
        const a = i/n*Math.PI*2; R.effects.push({kind:'missile', x:h.x, y:h.y - 30, vx:Math.cos(a)*160, vy:Math.sin(a)*160, life:3, dmg, img, tgt:live[i % live.length]}); }
    },
  };
  function abilityHud(){
    for (const id in R.abil) { const a = R.abil[id], left = Math.max(0, a.ready - R.t), pct = a.total ? left/a.total : 0;
      a.btn.style.setProperty('--cd', pct); a.btn.classList.toggle('cool', left > 0 || !R.hero || R.hero.dead); }
  }

  /* ---------- pause / end ---------- */
  function pause(on){
    if (!R || R.over) return;
    R.paused = on;
    if (on) {
      el.modal.innerHTML = `<div class="g-card"><h3>PAUSED</h3><p>${MAP.def.name} · wave ${Math.max(0, R.wave + 1)}/${MAP.def.waves.length} · ❤ ${R.lives}</p>
        <div class="g-keys">Tap a stone to build · tap a tower to upgrade or sell · F speed · N next wave</div>
        <div class="g-btns"><button class="btn" id="sResume">Resume</button><button class="btn danger" id="sQuit">Retreat</button></div>
        <div class="g-btns"><button class="btn ghost" id="sSnd">${AUDIO.muted ? '🔇 Sound off' : '🔊 Sound on'}</button></div></div>`;
      el.modal.classList.add('on');
      document.getElementById('sSnd').onclick = e => { AUDIO.toggleMute(); e.currentTarget.textContent = AUDIO.muted ? '🔇 Sound off' : '🔊 Sound on'; };
      document.getElementById('sResume').onclick = () => pause(false);
      document.getElementById('sQuit').onclick = () => { R.paused = false; el.modal.classList.remove('on'); finish(false, true); };
    } else { el.modal.classList.remove('on'); el.modal.innerHTML = ''; }
  }
  function starsFor(lives){ const s = SIEGE_RULES.stars; return lives >= s[0] ? 3 : lives >= s[1] ? 2 : 1; }
  function finish(win, retreat){
    if (R.over) return; R.over = true; closeMenus();
    fx(win ? 'win' : 'lose');
    const stars = win ? starsFor(R.lives) : 0;
    const result = {map:opts.map, win, retreat:!!retreat, stars, lives:R.lives, wave:Math.max(0, R.wave + 1), waves:MAP.def.waves.length, kills:R.stats.kills, time:Math.round(R.t)};
    let rewards = {gold:0, xp:0, note:''};
    try { rewards = (opts.onEnd && opts.onEnd(result)) || rewards; } catch (e) { console.error(e); }
    setTimeout(() => {
      if (!el.modal) return;
      const st = [1, 2, 3].map(i => `<span class="${i <= stars ? 'on' : ''}">★</span>`).join('');
      el.modal.innerHTML = `<div class="g-card result ${win ? 'win' : 'lose'}">
        <h3>${win ? 'VICTORY' : retreat ? 'RETREATED' : 'DEFEAT'}</h3>
        ${win ? `<div class="s-stars">${st}</div>` : ''}
        <p>${win ? `${MAP.def.name} held with ${R.lives} lives left.` : retreat ? 'You left the battle.' : `The enemy broke through on wave ${result.wave}.`}</p>
        <div class="g-stats"><div><b>${result.wave}/${result.waves}</b><span>Wave</span></div><div><b>${R.lives}</b><span>Lives</span></div><div><b>${result.kills}</b><span>Kills</span></div><div><b>${Math.floor(result.time/60)}:${String(result.time%60).padStart(2, '0')}</b><span>Time</span></div></div>
        <div class="g-loot">${rewards.gold || rewards.xp ? `<div class="g-gold">🪙 +${rewards.gold} gold · ✨ +${rewards.xp} EXP</div>` : ''}${rewards.note ? `<div class="g-note">${rewards.note}</div>` : ''}</div>
        <div class="g-btns"><button class="btn" id="sDone">Return</button><button class="btn ghost" id="sAgain">Play again</button></div></div>`;
      el.modal.classList.add('on');
      document.getElementById('sDone').onclick = () => { const cb = opts.onClose; teardown(); if (cb) cb(); };
      document.getElementById('sAgain').onclick = () => { const o = opts, cb = o.onClose; teardown(); if (cb) cb(); setTimeout(() => start(o), 50); };
    }, win ? 1200 : 700);
  }

  /* ---------- scene ---------- */
  function preload(){
    sc = this;
    for (const id in SIEGE_TOWERS) { const d = SIEGE_TOWERS[id]; if (!this.textures.exists(d.atlas)) this.load.atlas(d.atlas, `assets/atlas/${d.atlas}.png`, `assets/atlas/${d.atlas}.json`); }
    HEROART.preload(this);
  }
  function create(){
    sc = this;
    makeArt(); buildMap();
    R.heroStats = {kills:0, dealt:0}; R.hero = makeHero(); buildAbilityButtons();
    for (const id in SIEGE_TOWERS) {
      const d = SIEGE_TOWERS[id], mk = (k, frames, rate, rep) => { if (!this.anims.exists(k)) this.anims.create({key:k, frames:frames.map(f => ({key:d.atlas, frame:f})), frameRate:rate, repeat:rep}); };
      mk(d.atlas + ':idle', d.anims.idle, 4, -1);
      d.anims.attack.forEach((fr, i) => mk(d.atlas + ':attack' + i, fr, 14, 0));
    }
    this.input.on('pointerdown', onTap);
    this.scale.on('resize', () => { layout(); if (R && R.sel && !R.sel.tower) placePop(R.sel.spot); });
    layout();
    banner(MAP.def.name.toUpperCase(), 'Build on the stones, then start the first wave');
  }
  function step(dt){
    R.t += dt;
    for (let i = R.later.length - 1; i >= 0; i--) if (R.later[i].t <= R.t) { const f = R.later[i].fn; R.later.splice(i, 1); f(); }
    updateWaves(dt);
    updateBlocking();
    updateEnemies(dt);
    updateSoldiers(dt);
    updateHero(dt);
    updateBarriers(dt);
    updateTowers(dt);
    updateAbilities();
    updateEffects(dt);
  }
  function update(time, delta){
    if (!R) return;
    if (!R.over && !R.paused) { const dt = Math.min(delta, 50)/1000; for (let i = 0; i < R.speed; i++) { step(dt); if (R.over) break; } }
    draw(); hud();
  }

  /* ---------- start ---------- */
  function loadPhaser(){
    if (window.Phaser) return Promise.resolve();
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'lib/phaser.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  }
  async function start(o){
    if (game) return false;
    opts = o;
    const def = SIEGE_MAPS[o.map] || SIEGE_MAPS[Object.keys(SIEGE_MAPS)[0]];
    MAP = {def, path:buildPath(def)};
    R = {t:0, speed:1, paused:false, over:false, lives:SIEGE_RULES.lives, gold:def.startGold, wave:-1, countdown:0, queue:[], waveLeft:{}, waveSpawned:{}, wavePaid:{},
      enemies:[], towers:[], blockers:[], effects:[], later:[], texts:[], nextId:1, sel:null, boss:null, hero:null, rallyUntil:0, stats:{kills:0, dmg:0, leaked:0}};
    buildDom();
    try { await loadPhaser(); } catch (e) { el.modal.innerHTML = `<div class="g-card"><h3>Couldn't load the game engine</h3><p>Check your connection once so it can be saved for offline play.</p><div class="g-btns"><button class="btn" id="sDone">Back</button></div></div>`; el.modal.classList.add('on'); document.getElementById('sDone').onclick = teardown; return false; }
    game = new Phaser.Game({
      type: Phaser.AUTO, parent: 'sCanvas', backgroundColor: def.theme.grass,
      scale: {mode: Phaser.Scale.RESIZE, width: '100%', height: '100%'},
      fps: {target: 60}, input: {keyboard: false}, render: {antialias: true},
      scene: {preload, create, update},
    });
    return true;
  }
  return {start, _debug:() => ({R, MAP, sc, game, api:{build, sell, upgrade, startWave, pathState, statsOf, spawnEnemy, finish}})};
})();
