/* CHUD Leveling: Siege, a tower defense mode built on Phaser 3. Content lives in js/siege-data.js.

   SIEGE.start(opts) opens a full-screen match. opts:
     map      map id in SIEGE_MAPS
     T        computed stats (computeStats()) — only the hero uses them; towers never do
     unlocks  {ability:[...], passive:[...], spell:[...]} milestone grants
     outfit   hero outfit suffix ('' | '-forest' | ...), weapon: equipped weapon id
     onEnd    (result) => {gold, xp, note} — called once when the match ends
     onClose  () => void — after the player leaves the result screen

   The map is an illustrated image; the world is that image in its own pixels ((0,0) = top-left corner), so the
   map's normalized positions become world positions by multiplying with its size. layout() fits the whole image
   on screen (letterboxed) and keeps the HUD off the map's `safe` box.
   Depth (draw order): ground -10000, ground shadows -5000, pad glows -4000, everything standing on the ground
   uses its foot y (so lower on screen = in front), projectiles/effects 50000+, hp bars 90000, text 95000.
   Simulation runs in fixed steps of real time x speed (1x/2x); pause stops it. */

const SIEGE = (() => {
  const RES = 2;                                  // generated art is drawn at 2x and shown at half size (crisp on phones)
  const Z = {ground:-10000, shadow:-5000, pads:-4000, fx:50000, bars:90000, debug:94000, text:95000};
  const DEBUG_KEY = 'chud.siegeDebug';            // per-device dev setting (Settings > Siege debug overlay)
  let game = null, sc = null, opts = null, MAP = null, R = null, el = {};
  const rnd = (a, b) => a + Math.random()*(b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  /* ground distance: the screen is squashed vertically, so a vertical pixel counts for more */
  const gdist = (ax, ay, bx, by) => Math.hypot(ax - bx, (ay - by)/SIEGE_RULES.isoY);
  const inRange = (cx, cy, r, x, y) => gdist(cx, cy, x, y) <= r;
  const debugOn = () => { try { return localStorage.getItem(DEBUG_KEY) === '1' || /[?&]siegedebug/.test(location.search); } catch (e) { return false; } };
  const portraitPhone = () => window.matchMedia && matchMedia('(orientation: portrait) and (pointer: coarse) and (max-width: 900px)').matches;

  /* ---------- map geometry: normalized positions -> world (image) pixels ---------- */
  function mapGeo(def){
    const W = def.size.w, H = def.size.h, px = ([x, y]) => ({x:x*W, y:y*H});
    const ctrl = def.path.map(px), pts = [];
    // Catmull-Rom through every waypoint, so curves follow the drawn road instead of cutting corners
    for (let i = 0; i < ctrl.length - 1; i++) {
      const p0 = ctrl[i-1] || ctrl[i], p1 = ctrl[i], p2 = ctrl[i+1], p3 = ctrl[i+2] || ctrl[i+1];
      const n = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y)/8));
      for (let s = 0; s < n; s++) { const t = s/n, t2 = t*t, t3 = t2*t, f = k => .5*(2*p1[k] + (p2[k] - p0[k])*t + (2*p0[k] - 5*p1[k] + 4*p2[k] - p3[k])*t2 + (3*p1[k] - p0[k] - 3*p2[k] + p3[k])*t3);
        pts.push({x:f('x'), y:f('y')}); }
    }
    pts.push(ctrl[ctrl.length - 1]);
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i-1] + Math.hypot(pts[i].x - pts[i-1].x, pts[i].y - pts[i-1].y));
    const [sx0, sy0, sx1, sy1] = def.safe || [0, 0, 1, 1];
    return {W, H, ctrl, path:{pts, cum, len:cum[cum.length-1]}, spots:def.spots.map(px), portal:px(def.portal), base:px(def.base),
      safe:{x0:sx0*W, y0:sy0*H, x1:sx1*W, y1:sy1*H}};
  }
  function pathAt(d){
    const P = MAP.path; d = clamp(d, 0, P.len);
    let lo = 1, hi = P.cum.length - 1;                       // first point at or past d (binary search)
    while (lo < hi) { const m = (lo + hi) >> 1; if (P.cum[m] < d) lo = m + 1; else hi = m; }
    const i = lo, a = P.pts[i-1], b = P.pts[i], L = P.cum[i] - P.cum[i-1] || 1, t = (d - P.cum[i-1])/L;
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

  /* soft radial glow, stretched to an ellipse (the ground is tilted) */
  function glowTex(key, w, h, stops){
    canvasTex(key, w, h, x => { const r = Math.max(w, h)/2, g = x.createRadialGradient(r, r, 0, r, r, r); stops.forEach(([o, c]) => g.addColorStop(o, c));
      x.scale(w/(2*r), h/(2*r)); x.fillStyle = g; x.fillRect(0, 0, 2*r, 2*r); });
  }
  function makeArt(){
    glowTex('s_padglow', 70, 34, [[0, 'rgba(200,255,255,.95)'], [.45, 'rgba(90,240,255,.55)'], [1, 'rgba(40,200,255,0)']]);
    glowTex('s_portalglow', 160, 160, [[0, 'rgba(240,200,255,.9)'], [.35, 'rgba(170,80,255,.55)'], [1, 'rgba(110,30,220,0)']]);
    glowTex('s_shieldglow', 150, 170, [[0, 'rgba(255,90,90,.95)'], [.5, 'rgba(255,30,50,.5)'], [1, 'rgba(255,0,30,0)']]);
    // effects
    canvasTex('s_slash', 40, 40, x => { x.strokeStyle = '#fff'; x.lineWidth = 4; x.beginPath(); x.arc(20, 20, 15, -2.4, .3); x.stroke(); x.lineWidth = 1.5; x.beginPath(); x.arc(20, 20, 11, -2.2, .1); x.stroke(); });
    canvasTex('s_spark', 8, 8, x => ell(x, 4, 4, 3, 3, '#fff'));
    canvasTex('s_ring', 128, 64, x => { ell(x, 64, 32, 60, 28, null, '#fff', 4); ell(x, 64, 32, 54, 24, null, 'rgba(255,255,255,.3)', 8); });
    // golden barrier (Golden Aegis): a translucent rune wall; sword wave: a bright crescent
    canvasTex('s_barrier', 60, 46, x => { ell(x, 30, 38, 26, 7, 'rgba(255,201,77,.28)', 'rgba(255,230,150,.95)', 1.6);
      const g = x.createLinearGradient(0, 4, 0, 40); g.addColorStop(0, 'rgba(255,230,150,.05)'); g.addColorStop(1, 'rgba(255,190,60,.55)');
      poly(x, [[6, 38], [6, 14], [18, 6], [42, 6], [54, 14], [54, 38]], g, 'rgba(255,236,170,.95)', 1.8);
      x.strokeStyle = 'rgba(255,255,255,.75)'; x.lineWidth = 1.2; for (const px of [16, 30, 44]) { x.beginPath(); x.moveTo(px, 14); x.lineTo(px, 32); x.moveTo(px - 4, 22); x.lineTo(px + 4, 22); x.stroke(); } });
    canvasTex('s_wave', 70, 60, x => { const g = x.createLinearGradient(0, 0, 70, 0); g.addColorStop(0, 'rgba(255,240,180,0)'); g.addColorStop(.6, 'rgba(255,240,180,.7)'); g.addColorStop(1, '#ffffff');
      x.fillStyle = g; x.beginPath(); x.moveTo(10, 4); x.quadraticCurveTo(80, 30, 10, 56); x.quadraticCurveTo(46, 30, 10, 4); x.fill(); });
    canvasTex('s_glow', 80, 40, x => { const g = x.createRadialGradient(40, 20, 0, 40, 20, 20); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.5, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.setTransform(RES*2, 0, 0, RES, 0, 0); x.translate(-20, 0); x.fillStyle = g; x.fillRect(0, 0, 80, 40); });
    canvasTex('s_aura', 50, 80, x => { const g = x.createRadialGradient(25, 25, 0, 25, 25, 25); g.addColorStop(0, 'rgba(255,255,255,.55)'); g.addColorStop(.6, 'rgba(255,255,255,.18)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.setTransform(RES, 0, 0, RES*1.6, 0, 0); x.fillStyle = g; x.fillRect(0, 0, 50, 50); });
    canvasTex('s_pillar', 18, 110, x => { const g = x.createLinearGradient(0, 0, 18, 0); g.addColorStop(0, 'rgba(255,220,120,0)'); g.addColorStop(.5, 'rgba(255,248,215,.95)'); g.addColorStop(1, 'rgba(255,220,120,0)');
      x.fillStyle = g; x.fillRect(0, 0, 18, 110); const v = x.createLinearGradient(0, 0, 0, 110); v.addColorStop(0, 'rgba(4,6,12,1)'); v.addColorStop(.35, 'rgba(4,6,12,0)');
      x.globalCompositeOperation = 'destination-out'; x.fillStyle = v; x.fillRect(0, 0, 18, 110); });
    canvasTex('s_orb', 14, 14, x => { const g = x.createRadialGradient(7, 7, 0, 7, 7, 7); g.addColorStop(0, '#fff'); g.addColorStop(.4, '#c9a9ff'); g.addColorStop(1, 'rgba(120,60,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 14, 14); });
    for (const k in ENEMY_ART) { const a = ENEMY_ART[k]; canvasTex('s_e_' + k, a.w, a.h, x => a.draw(x)); }
  }

  /* ---------- map: the illustrated background, pads, portal and base ---------- */
  function buildMap(){
    const G = MAP;
    // illustrated art, not pixel art: smooth (bilinear) filtering. Displayed at the map's logical size (def.size), so a
    // higher-resolution image of the same aspect ratio can replace the file without touching any coordinate.
    sc.textures.get('siegeMap').setFilter(Phaser.Textures.FilterMode.LINEAR);
    sc.add.image(0, 0, 'siegeMap').setOrigin(0).setDisplaySize(G.W, G.H).setDepth(Z.ground);
    // build pads are part of the art; each gets a glow that brightens on hover / selection
    R.spots = G.spots.map((p, i) => ({i, x:p.x, y:p.y, tower:null, glowA:0,
      glow:sc.add.image(p.x, p.y, 's_padglow').setScale(1.05/RES).setBlendMode('ADD').setAlpha(0).setDepth(Z.pads)}));
    // the portal pulses while a wave is spawning; the shield flashes red on a leak and shows the lives left
    R.portalGlow = sc.add.image(G.portal.x, G.portal.y + 6, 's_portalglow').setScale(1/RES).setBlendMode('ADD').setAlpha(0).setDepth(Z.shadow + 10);
    R.portalFx = sc.add.particles(G.portal.x, G.portal.y + 10, 's_spark', {x:{min:-26, max:26}, y:{min:-40, max:40}, speed:{min:6, max:30}, lifespan:900, scale:{start:.6, end:0},
      alpha:{start:.8, end:0}, frequency:70, emitting:false, tint:[0xd9b3ff, 0x9b4bff], blendMode:'ADD'}).setDepth(Z.shadow + 11);
    R.shieldGlow = sc.add.image(G.base.x, G.base.y, 's_shieldglow').setScale(1/RES).setBlendMode('ADD').setAlpha(0).setDepth(Z.shadow + 10);
    R.livesTxt = sc.add.text(G.base.x, G.base.y + 66, '', {fontFamily:'Rajdhani, system-ui, sans-serif', fontStyle:'bold', fontSize:'22px', color:'#ffe3e8',
      stroke:'#3a000c', strokeThickness:5, resolution:2, backgroundColor:'rgba(40,0,10,.55)', padding:{x:8, y:2}}).setOrigin(.5).setDepth(Z.text - 1);
    R.shadowG = sc.add.graphics().setDepth(Z.shadow);
    R.barG = sc.add.graphics().setDepth(Z.bars);
    R.rangeG = sc.add.graphics().setDepth(Z.shadow + 1);
    R.rallyG = sc.add.graphics().setDepth(Z.shadow + 3);
    R.groundFxG = sc.add.graphics().setDepth(Z.shadow + 2);       // Dominion zones, tier-5 cooldown rings
    R.fxG = sc.add.graphics().setDepth(Z.fx + 1);                 // pull tethers, blink trails
    R.debugG = sc.add.graphics().setDepth(Z.debug);
    R.debugTx = [];
    setDebug(debugOn());
  }
  /* debug overlay: the smoothed path (and its waypoints), lane edges, pads and the safe box, to check alignment */
  function setDebug(on){
    if (!R || !R.debugG) return;
    R.debug = on; const g = R.debugG.clear(); R.debugTx.forEach(t => t.destroy()); R.debugTx = [];
    if (!on) return;
    const P = MAP.path.pts, s = MAP.def.spread || 6;
    for (const off of [-s, s]) { g.lineStyle(1.5, 0xff9f43, .8).beginPath();
      P.forEach((p, i) => { const q = pathAt(MAP.path.cum[i]), x = p.x - q.dy*off, y = p.y + q.dx*off*.5; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.strokePath(); }
    g.lineStyle(3, 0xffff00, .95).beginPath(); P.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)); g.strokePath();
    g.fillStyle(0xff00ff, 1); MAP.ctrl.forEach(p => g.fillCircle(p.x, p.y, 4));
    const S = MAP.safe; g.lineStyle(2, 0x3ddc97, .8).strokeRect(S.x0, S.y0, S.x1 - S.x0, S.y1 - S.y0);
    const tx = (x, y, t, c) => R.debugTx.push(sc.add.text(x, y, t, {fontFamily:'monospace', fontSize:'13px', color:c, stroke:'#000', strokeThickness:3}).setOrigin(.5).setDepth(Z.debug + 1));
    MAP.spots.forEach((p, i) => { g.lineStyle(2, 0xff3344, 1).strokeCircle(p.x, p.y, 7).lineBetween(p.x - 11, p.y, p.x + 11, p.y).lineBetween(p.x, p.y - 11, p.x, p.y + 11); tx(p.x + 16, p.y + 12, 'P' + i, '#ff8090'); });
    g.lineStyle(2, 0xd9b3ff, 1).strokeCircle(MAP.portal.x, MAP.portal.y, 12); tx(MAP.portal.x, MAP.portal.y - 22, 'portal', '#d9b3ff');
    g.lineStyle(2, 0xff5c5c, 1).strokeCircle(MAP.base.x, MAP.base.y, 12); tx(MAP.base.x, MAP.base.y - 22, 'base', '#ff8f8f');
  }

  /* ---------- layout: fit the whole image (letterboxed) with the HUD off the safe box ----------
     Two HUD arrangements are tried: bars (top and bottom strips) and rails (left and right columns, which suit
     wide phone screens in landscape). The one that lets the map be drawn larger wins. */
  function fitFor(W, H, ins){
    const G = MAP, S = G.safe, l = ins.l, r = ins.r, t = ins.t, b = ins.b;
    const z = Math.min(W/G.W, H/G.H, (W - l - r)/(S.x1 - S.x0), (H - t - b)/(S.y1 - S.y0),
      (W - l)/(G.W - S.x0), (W - r)/S.x1, (H - t)/(G.H - S.y0), (H - b)/S.y1);
    const ox = clamp((W - G.W*z)/2, Math.max(0, l - S.x0*z), Math.min(W - G.W*z, W - r - S.x1*z));
    const oy = clamp((H - G.H*z)/2, Math.max(0, t - S.y0*z), Math.min(H - G.H*z, H - b - S.y1*z));
    return {z, ox, oy};
  }
  function hudInsets(mode){
    el.root.classList.toggle('rails', mode === 'rails');
    const W = window.innerWidth, H = window.innerHeight, a = el.hud.getBoundingClientRect(), b = el.bar.getBoundingClientRect();
    return mode === 'rails' ? {l:a.right + 4, r:W - b.left + 4, t:0, b:0} : {l:0, r:0, t:a.bottom + 2, b:H - b.top + 2};
  }
  /* Hi-DPI: the canvas has dpr x as many pixels as its CSS box (Phaser's RESIZE mode is always 1 canvas px per CSS px,
     which the browser then stretched on any screen with a pixel ratio above 1: that was the blur). So the game size is
     in canvas pixels, `zoom: 1/dpr` shrinks the canvas back to its CSS box, and all layout maths below is done in CSS
     pixels, with the camera zoom multiplied by dpr. */
  let dpr = 1;
  function pickDpr(cw, ch){ return Math.max(1, Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(8.5e6/Math.max(1, cw*ch)))); }   // capped at ~4K worth of pixels
  function boxSize(){ const b = el.canvas; return {w:Math.max(1, b.clientWidth), h:Math.max(1, b.clientHeight)}; }
  function onWinResize(){
    if (!game || !sc || !el.canvas) return;
    const {w, h} = boxSize(); dpr = pickDpr(w, h);
    game.scale.resize(Math.round(w*dpr), Math.round(h*dpr)); game.scale.setZoom(1/dpr); layout();
  }
  function layout(){
    if (!sc || !el.root) return;
    const cam = sc.cameras.main, W = sc.scale.width/dpr, H = sc.scale.height/dpr;
    const bars = fitFor(W, H, hudInsets('bars')), rails = fitFor(W, H, hudInsets('rails'));
    const f = rails.z > bars.z*1.04 ? rails : bars;
    el.root.classList.toggle('rails', f === rails);
    cam.setZoom(f.z*dpr);
    cam.centerOn((W/2 - f.ox)/f.z, (H/2 - f.oy)/f.z);
    R.fit = f;
  }
  const toScreen = (x, y) => { const c = sc.cameras.main, wv = c.worldView; return {x:(x - wv.x)*c.zoom/dpr, y:(y - wv.y)*c.zoom/dpr}; };

  /* ---------- enemies ---------- */
  function spawnEnemy(type, hpMul, wave){
    const def = SIEGE_ENEMIES[type]; if (!def) return;
    const e = {type, def, wave, d:0, off:(Math.random()*2 - 1)*Math.max(def.spread || 0, MAP.def.spread || 6), hp:def.hp*hpMul, maxHp:def.hp*hpMul, armor:def.armor || 0, shred:0, shreds:null,
      speed:def.speed*rnd(.94, 1.06), slowPct:0, slowUntil:0, zslow:0, zslowUntil:0, terror:0, terrorAtk:0, terrorUntil:0, terrBy:null, amp:1, ampUntil:0,
      frozenUntil:0, stunUntil:0, dots:null, pull:null, pulledUntil:0, blockedBy:null, dead:false, boss:!!def.boss, elite:!!def.elite, fast:def.speed >= SIEGE_RULES.fastSpeed,
      seed:Math.random()*10, nextStomp:R.t + (def.stomp ? def.stomp.every : 0), flash:0};
    const p = pathAt(0); e.x = p.x; e.y = p.y;
    e.img = sc.add.image(e.x, e.y, 's_e_' + def.art).setOrigin(.5, 1).setScale(1/RES).setAlpha(0);
    sc.tweens.add({targets:e.img, alpha:1, duration:350});        // steps out of the portal
    R.enemies.push(e); R.waveLeft[wave] = (R.waveLeft[wave] || 0) + 1;
    if (e.boss) { R.boss = e; el.boss.classList.add('on'); banner(def.name.toUpperCase(), 'The boss has arrived!'); sc.cameras.main.shake(400, .006); fx('bossIn'); }
    return e;
  }
  /* movement: stuns stop it; the three kinds of slow (on-hit, Dominion's zone, Bloodlust's terror) multiply */
  function slowFactor(e){
    if (R.t < e.frozenUntil || R.t < e.stunUntil || e.pull) return 0;
    let f = 1;
    if (R.t < e.slowUntil) f *= 1 - e.slowPct;
    if (R.t < e.zslowUntil) f *= 1 - e.zslow;
    if (R.t < e.terrorUntil) f *= 1 - e.terror;
    return Math.max(.2, f);
  }
  const isSlowed = e => R.t < e.stunUntil || R.t < e.frozenUntil || R.t < e.slowUntil || R.t < e.zslowUntil || R.t < e.terrorUntil;
  function applySlow(e, pct, dur){ e.slowPct = R.t < e.slowUntil ? Math.max(e.slowPct, pct) : pct; e.slowUntil = Math.max(e.slowUntil, R.t + dur); }
  /* armor shred: stacks per source id, each worth pct of armor, up to max stacks */
  function addShred(e, sp){
    const id = sp.id || 'x'; e.shreds = e.shreds || {};
    const s = e.shreds[id] || (e.shreds[id] = {n:0, pct:sp.pct}); s.n = Math.min(sp.max || 99, s.n + 1);
    let tot = 0; for (const k in e.shreds) tot += e.shreds[k].n*e.shreds[k].pct;
    e.shred = Math.min(e.armor, tot);
  }
  /* damage over time: one entry per id; a new hit adds a stack (up to max) and refreshes the timer */
  function addDot(e, sp, hitDmg, t){
    const per = sp.dps != null ? sp.dps : hitDmg*sp.pct/sp.dur;
    e.dots = e.dots || {};
    const d = e.dots[sp.id];
    if (d && R.t < d.until) { d.stacks = Math.min(sp.max || 1, d.stacks + 1); d.per = Math.max(d.per, per); d.until = R.t + sp.dur; }
    else e.dots[sp.id] = {per, stacks:1, until:R.t + sp.dur, type:sp.type || 'physical', src:t, pen:t.stats.armorPen || 0, pierce:!!t.stats.pierce};
  }
  function tickDots(e, dt){
    for (const id in e.dots) {
      const d = e.dots[id];
      if (R.t >= d.until) { delete e.dots[id]; continue; }
      hurt(e, d.per*d.stacks*dt, d.type, {quiet:true, noSplash:true, src:d.src, pen:d.pen, pierce:d.pierce});
      if (e.dead) return;
    }
  }
  /* pull an enemy back along the road (a quick slide, then it walks on). Bosses can't be pulled. */
  function pullEnemy(e, frac, t){
    if (e.boss || e.dead) return false;
    release(e);
    e.pull = {from:e.d, to:Math.max(0, e.d - MAP.path.len*frac), k:0, time:.3}; e.pulledUntil = R.t + 1.6;
    if (t) R.tethers.push({x:t.x, y:t.y - 34, e, until:R.t + .35, color:0x9d6bff});
    return true;
  }
  function updateEnemies(dt){
    for (const e of R.enemies) {
      if (e.dead) continue;
      if (e.dots) { tickDots(e, dt); if (e.dead) continue; }
      if (e.def.stomp) { if (R.t < e.terrorUntil) e.nextStomp += dt*e.terrorAtk;      // terrified: abilities come slower
        if (R.t >= e.nextStomp) { e.nextStomp = R.t + e.def.stomp.every; stomp(e); } }
      if (e.pull) {
        const p = e.pull; p.k = Math.min(1, p.k + dt/p.time); e.d = p.from + (p.to - p.from)*(1 - (1 - p.k)*(1 - p.k));
        if (p.k >= 1) e.pull = null;
      } else {
        const b = e.blockedBy;
        if (b && (!b.alive() || (e.boss && !b.holdsBoss()) || gdist(e.x, e.y, b.x, b.y) > b.r + e.def.size + 26)) release(e);
        if (e.blockedBy) {
          if (slowFactor(e) > 0) e.blockedBy.hit(e.def.dps*dt*(R.t < e.terrorUntil ? 1 - e.terrorAtk : 1), e);
        } else {
          e.d += e.speed*slowFactor(e)*dt;
          if (e.d >= MAP.path.len) { leak(e); continue; }
        }
      }
      const p = pathAt(e.d); e.x = p.x - p.dy*e.off; e.y = p.y + p.dx*e.off*.5;
      if (!e.blockedBy && Math.abs(p.dx) > .05) e.img.setFlipX(p.dx < 0);
    }
    R.enemies = R.enemies.filter(e => !e.dead);
  }
  function release(e){ if (e.blockedBy) e.blockedBy.engaged.delete(e); e.blockedBy = null; }
  /* all damage goes through here. o: {src, crit, big, quiet, pierce, pen (share of armor ignored), eliteMul, noSplash}.
     Armor applies to types marked armor (physical, light) unless the hit pierces; Dominion's amp applies to everything;
     light splashes (SIEGE_DAMAGE.light.splash). The number takes the type's colour. */
  function hurt(e, amt, type, o = {}){
    if (e.dead || amt <= 0) return 0;
    const DT = SIEGE_DAMAGE[type] || SIEGE_DAMAGE.physical;
    let m = 1;
    if (DT.armor && !o.pierce) m *= 1 - clamp(Math.max(0, e.armor - e.shred)*(1 - (o.pen || 0)), 0, .9);
    if (R.t < e.ampUntil) m *= e.amp;
    if (o.eliteMul && (e.boss || e.elite)) m *= o.eliteMul;
    const dmg = amt*m; e.hp -= dmg; R.stats.dmg += dmg;
    if (o.src && o.src.dealt != null) o.src.dealt += dmg;
    if (!o.quiet) { e.flash = .08; floatText(e.x + rnd(-6, 6), e.y - e.def.size*2 - 6, Math.round(dmg) + (o.crit ? '!' : ''), DT.color, o.crit || o.big || dmg >= 100); }
    if (DT.splash && !o.noSplash) {
      const sp = DT.splash, so = Object.assign({}, o, {noSplash:true, quiet:true, crit:false});
      for (const x of R.enemies) if (x !== e && !x.dead && gdist(x.x, x.y, e.x, e.y) < sp.radius) hurt(x, amt*sp.pct, type, so);
      if (!o.quiet) ring(e.x, e.y - 4, sp.radius, 0xffe08a);
    }
    if (e.hp <= 0) kill(e, o.src);
    return dmg;
  }
  function kill(e, src){
    if (e.dead) return; e.dead = true; release(e);
    const bonus = onKillArise(e);
    R.gold += e.def.bounty + bonus; R.stats.kills++; if (src && src.kills != null) src.kills++;
    burst(e.x, e.y - e.def.size, e.boss ? 0xffc94d : 0xd9c7ff, e.boss ? 40 : 6);
    if (e.boss) { fx('bossDie'); sc.cameras.main.shake(500, .01); el.boss.classList.remove('on'); R.boss = null; } else fx('die');
    floatText(e.x + 8, e.y - e.def.size*2, '+' + (e.def.bounty + bonus), '#ffc94d');
    R.graves.push({x:e.x, y:e.y, d:e.d, t:R.t}); if (R.graves.length > 40) R.graves.shift();     // Marshal's Command raises from these
    e.img.destroy(); waveDone(e.wave);
  }
  function leak(e){
    e.dead = true; release(e); e.img.destroy();
    R.lives = Math.max(0, R.lives - e.def.leak); R.stats.leaked += e.def.leak;
    fx('leak'); el.lives.parentElement.classList.remove('hurt'); void el.lives.offsetWidth; el.lives.parentElement.classList.add('hurt');
    // the shield flashes red
    sc.tweens.killTweensOf([R.shieldGlow, R.livesTxt]);
    R.shieldGlow.setAlpha(1); sc.tweens.add({targets:R.shieldGlow, alpha:0, duration:700, ease:'Quad.easeIn'});
    R.livesTxt.setScale(1.35); sc.tweens.add({targets:R.livesTxt, scale:1, duration:350, ease:'Back.easeOut'});
    sc.cameras.main.shake(140, .003);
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
    banner(w.boss ? 'FINAL WAVE' : `WAVE ${i+1}`, w.boss ? 'Stop the Gate Tyrant before it reaches the base' : waveHint(w));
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
    const t = {id:R.nextId++, typeId, def, spot, x:spot.x, y:spot.y, tiers:[0, 0, 0], spent:def.cost, mode:'first', cd:.4, kills:0, dealt:0, atkFlip:0, hits:0,
      shades:[], barrier:null, abilityAt:0, cdEnd:0, view:[null, null, null]};
    spot.tower = t;
    t.sprite = sc.add.sprite(t.x, t.y + 1, def.atlas, def.anims.idle[0]).setScale(def.scale).setDepth(t.y);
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
    t.shades.slice().forEach(s => shadeDown(s)); if (t.barrier) removeBlocker(t.barrier);
    if (R.drag && R.drag.t === t) R.drag = null;
    t.sprite.destroy(); for (const k of ['glow', 'aura', 'sparks', 'halo']) if (t[k]) { sc.tweens.killTweensOf(t[k]); t[k].destroy(); }
    t.spot.tower = null;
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
    const mode = t.mode;
    for (const e of R.enemies) {
      if (e.dead || !inRange(t.x, t.y, range, e.x, e.y)) continue;
      const v = mode === 'first' ? e.d : mode === 'last' ? -e.d : mode === 'strong' ? e.hp + (e.boss ? 1e6 : 0) : -gdist(t.x, t.y, e.x, e.y);
      if (v > bv) { bv = v; best = e; }
    }
    return best;
  }
  /* Hunter's Sense: the strongest aura covering t (its own included). rate = attack interval x, crit = bonus vs fast */
  function auraOn(t){
    let rate = 1, crit = 0;
    for (const o of R.towers) { const a = o.stats.aura; if (a && inRange(o.x, o.y, a.radius, t.x, t.y)) { rate = Math.min(rate, a.rateMul || 1); crit = Math.max(crit, a.fastCrit || 0); } }
    return {rate, crit};
  }
  function rateBuff(t){
    let m = auraOn(t).rate;
    if (R.rallyUntil > R.t && R.hero && !R.hero.dead && inRange(R.hero.x, R.hero.y, 140, t.x, t.y)) m *= .6;
    return m;
  }
  /* range effects that don't need an attack: Dominion (damage amp + slow while inside) and Bloodlust (terror once on entering) */
  function zoneEffects(t){
    const s = t.stats, D = s.dominion, T = s.terror;
    if (!D && !T) return;
    for (const e of R.enemies) {
      if (e.dead || !inRange(t.x, t.y, s.rng, e.x, e.y)) continue;
      if (D) { e.amp = R.t < e.ampUntil ? Math.max(e.amp, D.amp) : D.amp; e.ampUntil = R.t + .15;
        e.zslow = R.t < e.zslowUntil ? Math.max(e.zslow, D.slow) : D.slow; e.zslowUntil = R.t + .15; }
      if (T) { if (!e.terrBy) e.terrBy = new Set();
        if (!e.terrBy.has(t.id)) { e.terrBy.add(t.id); e.terror = R.t < e.terrorUntil ? Math.max(e.terror, T.pct) : T.pct; e.terrorAtk = Math.max(e.terrorAtk, T.atk); e.terrorUntil = R.t + T.dur;
          floatText(e.x, e.y - e.def.size*2 - 12, '!', '#ff5c7a', true); } }
    }
  }
  function updateTowers(dt){
    for (const t of R.towers) {
      zoneEffects(t);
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
    t.hits++;
    slash(e.x, e.y - e.def.size, t.def.fx.slash, t.x > e.x);
    if (s.execute && !e.boss && e.hp/e.maxHp < s.execute) { floatText(e.x, e.y - 30, 'EXECUTE', '#ff5c7a', true); fx('crit'); kill(e, t); return; }
    const crit = Math.random() < (s.crit || 0) + (e.fast ? auraOn(t).crit : 0);
    let dmg = s.dmg*(crit ? s.critX : 1);
    if (s.pressureMul && (isSlowed(e) || R.t < e.pulledUntil)) dmg *= s.pressureMul;
    if (crit) fx('crit'); else fx(t.def.base.type === 'physical' ? 'hitHeavy' : 'hitBlade');
    onHitEffects(t, e, dmg);
    hurt(e, dmg, s.type, {src:t, crit, pierce:s.pierce, pen:s.armorPen, eliteMul:s.eliteMul});
  }
  /* side effects of a tower hit, from its merged upgrade mods (see UPGRADE MODS in siege-data.js) */
  function onHitEffects(t, e, dmg){
    const s = t.stats, o = {src:t, pierce:s.pierce, pen:s.armorPen, eliteMul:s.eliteMul};
    if (s.slow) applySlow(e, s.slow.pct, s.slow.dur);
    if (s.shred) addShred(e, s.shred);
    if (s.dot) addDot(e, s.dot, dmg, t);
    if (s.cleave) {
      const rr = s.cleave.radius || 46;
      const near = R.enemies.filter(x => x !== e && !x.dead && gdist(x.x, x.y, e.x, e.y) < rr).sort((a, b) => gdist(a.x, a.y, e.x, e.y) - gdist(b.x, b.y, e.x, e.y)).slice(0, s.cleave.count);
      for (const x of near) { slash(x.x, x.y - x.def.size, t.def.fx.slash, t.x > x.x); hurt(x, dmg*s.cleave.pct, s.type, o); if (s.dot) addDot(x, s.dot, dmg*s.cleave.pct, t); }
    }
    if (s.lightEdge) {     // bonus light damage to the target and everything close to it (no extra light splash on top)
      const L = s.lightEdge; ring(e.x, e.y - 4, L.radius, 0xffe08a);
      for (const x of R.enemies) if (!x.dead && gdist(x.x, x.y, e.x, e.y) < L.radius) hurt(x, dmg*L.pct, 'light', Object.assign({}, o, {noSplash:true, quiet:x !== e}));
    }
    if (s.grip && t.hits % s.grip.every === 0 && !e.dead) {
      if (pullEnemy(e, s.grip.track, t)) { ring(e.x, e.y - 6, 26, 0x9d6bff); fx('pull'); }
      applySlow(e, s.grip.slow, s.grip.dur + (e.boss ? 0 : .3));
    }
    if (s.slam && t.hits % s.slam.every === 0) {
      const S = s.slam; ring(e.x, e.y - 2, S.radius, 0x7b5bff); ring(e.x, e.y - 2, S.radius*.55, 0xc9a9ff); burst(e.x, e.y - 4, 0x6a4bff, 8); fx('slam');
      for (const x of R.enemies) if (!x.dead && gdist(x.x, x.y, e.x, e.y) < S.radius) { hurt(x, S.dmg, 'shadow', {src:t, big:x === e}); if (S.shred) addShred(x, Object.assign({id:'slam'}, S.shred)); }
    }
  }

  /* ---------- summons: shadows (Shadow Extraction) and the golden barrier ---------- */
  function rallyOf(t){
    const n = nearestOnPath(t.x, t.y);
    return {d:n.d, x:n.x, y:n.y};
  }
  function syncSummons(t){
    const s = t.stats;
    if (s.barrier) {
      const b = s.barrier;
      if (!t.barrier) t.barrier = makeBarrier(t, rallyOf(t));
      const k = t.barrier.hp/t.barrier.maxHp; Object.assign(t.barrier, {maxHp:b.hp, cap:b.cap + (R.t < t.barrier.invulnUntil ? t.barrier.bonusCap : 0), baseCap:b.cap, regen:b.regen || 0, dr:b.dr || 0, reflect:b.reflect || 0, r:b.radius || 16, reform:b.reform || 8});
      t.barrier.hp = Math.max(1, k*b.hp);
    }
  }
  /* Arise: a kill inside a Shadow Extraction tower's range may rise as a shadow (soldier or knight) on the road.
     Returns the Soul Harvest bonus gold (the best one covering the kill). */
  function onKillArise(e){
    let gold = 0, raised = false;
    for (const t of R.towers) {
      const a = t.stats.arise; if (!a || !inRange(t.x, t.y, t.stats.rng, e.x, e.y)) continue;
      gold = Math.max(gold, a.gold || 0);
      if (!raised && !e.boss && t.shades.length < a.max && Math.random() < a.chance) { raised = true; raiseShade(t, e, a); }
    }
    if (gold) R.stats.harvest += gold;
    return gold;
  }
  /* a shadow: a blocker standing where the enemy fell. Spawn frame + purple rising light, then idle; fights
     what it holds or steps out to meet enemies near its post; fades out (death frame) when its time is up or it dies */
  function raiseShade(t, pos, a, dur){
    const unit = Math.random() < (a.knight || 0) ? 'knight' : 'soldier', K = SIEGE_SHADES[unit];
    const p = pathAt(pos.d != null ? pos.d : nearestOnPath(pos.x, pos.y).d), off = rnd(-7, 7), x = p.x - p.dy*off, y = p.y + p.dx*off*.5;
    const img = sc.add.image(x, y, SIEGE_SHADES.atlas, K.frames.rise).setScale(K.scale, K.scale*.25).setAlpha(0).setDepth(y).setFlipX(Math.random() < .5);
    sc.tweens.add({targets:img, alpha:.96, scaleY:K.scale, duration:SIEGE_SHADES.rise*1000, ease:'Back.easeOut'});
    const glow = sc.add.image(x, y - 4, 's_glow').setTint(0x8a4dff).setBlendMode('ADD').setScale(.9/RES).setAlpha(1).setDepth(y - 1);
    sc.tweens.add({targets:glow, alpha:0, scaleX:1.4/RES, duration:SIEGE_SHADES.rise*1000 + 500, onComplete:() => glow.destroy()});
    rise(x, y);
    const halo = sc.add.image(x, y, 's_glow').setTint(0x7b3bff).setBlendMode('ADD').setScale((unit === 'knight' ? .62 : .52)/RES).setAlpha(0).setDepth(Z.shadow + 5);  // keeps a dark figure readable on the dark road
    sc.tweens.add({targets:halo, alpha:.6, duration:SIEGE_SHADES.rise*1000});
    const sh = {kind:'shade', unit, K, tower:t, x, y, hx:x, hy:y, r:K.r, cap:K.cap, engaged:new Set(), seed:Math.random()*10, halo,
      hp:unit === 'knight' ? a.knightHp : a.hp, maxHp:unit === 'knight' ? a.knightHp : a.hp, dmg:unit === 'knight' ? a.knightDmg : a.dmg,
      cd:.2, until:R.t + (dur || a.dur), readyAt:R.t + SIEGE_SHADES.rise, dead:false, stunUntil:0, atkUntil:0, img,
      alive(){ return !this.dead && R.t >= this.readyAt; }, holdsBoss(){ return false; },
      hit(dmg){ if (this.dead || R.t < this.readyAt) return; this.hp -= dmg; if (this.hp <= 0) shadeDown(this); },
      stun(s){ this.stunUntil = R.t + s; }};
    R.later.push({t:sh.readyAt, fn:() => { if (!sh.dead && img.active) img.setFrame(K.frames.idle); }});
    R.blockers.push(sh); t.shades.push(sh); fx('arise');
    return sh;
  }
  function shadeDown(sh){
    if (sh.dead) return; sh.dead = true;
    for (const e of sh.engaged) e.blockedBy = null; sh.engaged.clear();
    R.blockers = R.blockers.filter(b => b !== sh); sh.tower.shades = sh.tower.shades.filter(b => b !== sh);
    const img = sh.img, halo = sh.halo; sc.tweens.killTweensOf([img, halo]);
    sc.tweens.add({targets:halo, alpha:0, duration:SIEGE_SHADES.fade*1000, onComplete:() => halo.destroy()});
    img.setFrame(sh.K.frames.die).setScale(sh.K.scale).setFlipX(img.flipX);
    sc.tweens.add({targets:img, alpha:0, y:img.y - 10, duration:SIEGE_SHADES.fade*1000, ease:'Quad.easeIn', onComplete:() => img.destroy()});
    burst(sh.x, sh.y - 14, 0x6a3bdf, 6); fx('shadeDie');
  }
  function updateShades(dt){
    for (const sh of R.blockers.filter(b => b.kind === 'shade')) {
      if (sh.dead) continue;
      if (R.t >= sh.until) { shadeDown(sh); continue; }
      if (R.t < sh.readyAt || R.t < sh.stunUntil) continue;
      let tgt = [...sh.engaged].find(e => !e.dead);
      if (!tgt) {   // step out to meet an enemy close to the post, otherwise walk back
        let best = null, bd = 50;
        for (const e of R.enemies) { if (e.dead || e.boss || e.pull || (e.blockedBy && e.blockedBy !== sh)) continue; const d = gdist(e.x, e.y, sh.hx, sh.hy); if (d < bd) { bd = d; best = e; } }
        const gx = best ? best.x : sh.hx, gy = best ? best.y : sh.hy, d = gdist(sh.x, sh.y, gx, gy);
        if (d > 3) { const k = Math.min(1, 75*dt/d); sh.x += (gx - sh.x)*k; sh.y += (gy - sh.y)*k; if (R.t >= sh.atkUntil) sh.img.setFlipX((gx - sh.x)*sh.K.face < 0); }
        if (best && gdist(sh.x, sh.y, best.x, best.y) < 24) tgt = best;
      }
      sh.cd -= dt;
      if (tgt && sh.cd <= 0) {
        const t = sh.tower, fast = (t.stats.arise && t.stats.arise.rateMul) || 1;
        sh.cd = sh.K.rate*fast;
        const [frame, face] = sh.K.frames.attack[Math.floor(Math.random()*sh.K.frames.attack.length)];
        sh.img.setFrame(frame).setFlipX((tgt.x - sh.x)*face < 0); sh.atkUntil = R.t + .3;
        R.later.push({t:R.t + .1, fn:() => {
          if (tgt.dead || sh.dead) return;
          hurt(tgt, sh.dmg, 'shadow', {src:t, quiet:true}); fx('soldierHit');
          const C = sh.K.cleave;
          if (C) for (const x of R.enemies.filter(x => x !== tgt && !x.dead && gdist(x.x, x.y, tgt.x, tgt.y) < C.radius).slice(0, C.count)) hurt(x, sh.dmg*C.pct, 'shadow', {src:t, quiet:true});
          slash(tgt.x, tgt.y - tgt.def.size, 0x8a5bff, sh.x > tgt.x);
        }});
      }
    }
  }
  function makeBarrier(t, rally){
    const img = sc.add.image(rally.x, rally.y, 's_barrier').setOrigin(.5, .82).setScale(1/RES).setAlpha(.9);
    const b = {kind:'barrier', tower:t, x:rally.x, y:rally.y, d:rally.d, r:16, cap:2, baseCap:2, bonusCap:0, engaged:new Set(), hp:200, maxHp:200, regen:6, dr:0, reflect:0, reform:8, dead:false, respawnAt:0, invulnUntil:0, img,
      alive(){ return !this.dead; }, holdsBoss(){ return R.t < this.invulnUntil; },
      hit(dmg, e){ if (this.dead) return; if (this.reflect && e) hurt(e, dmg*this.reflect, 'physical', {pierce:true, quiet:true, src:t});
        if (R.t < this.invulnUntil) return; this.hp -= dmg*(1 - this.dr); if (this.hp <= 0) { this.dead = true; for (const x of this.engaged) x.blockedBy = null; this.engaged.clear(); this.respawnAt = R.t + this.reform; this.img.setVisible(false); burst(this.x, this.y - 12, 0xffc94d, 14); fx('barrierBreak'); } },
      stun(){}, destroy(){ this.img.destroy(); }};
    R.blockers.push(b);
    return b;
  }
  function updateBarriers(dt){
    for (const b of R.blockers) {
      if (b.kind !== 'barrier') continue;
      if (b.dead) { if (R.t >= b.respawnAt) { b.dead = false; b.hp = b.maxHp; b.img.setVisible(true); burst(b.x, b.y - 12, 0xffc94d, 8); fx('aegisUp'); } continue; }
      b.hp = Math.min(b.maxHp, b.hp + b.regen*dt);
      if (b.bonusCap && R.t >= b.invulnUntil) { b.cap = b.baseCap; b.bonusCap = 0; }
      const wall = R.t < b.invulnUntil, pulse = wall ? 1 + .06*Math.sin(R.t*10) : 1;
      b.img.setPosition(b.x, b.y).setTint(wall ? 0xfffbe0 : 0xffffff).setAlpha(wall ? 1 : .55 + .4*(b.hp/b.maxHp)).setScale(pulse*(wall ? 1.25 : 1)*(.8 + b.r/80)/RES);
    }
  }
  /* barrier drag: the road points inside the tower's range; the barrier snaps to the nearest one under the finger */
  function barrierAt(x, y, k){
    for (const t of R.towers) { const b = t.barrier; if (b && Math.abs(b.x - x) < 24*k && y > b.y - 42*k && y < b.y + 12*k) return b; }
    return null;
  }
  function startDrag(b){
    const t = b.tower, r = t.stats.rng, spots = [];
    for (let d = 0; d <= MAP.path.len; d += 6) { const p = pathAt(d); if (inRange(t.x, t.y, r, p.x, p.y)) spots.push({x:p.x, y:p.y, d}); }
    R.drag = {b, t, spots}; sfx.tap && sfx.tap();
  }
  function dragTo(x, y){
    const D = R.drag; if (!D || !D.spots.length) return;
    let best = null, bd = Infinity; for (const s of D.spots) { const d = Math.hypot(s.x - x, s.y - y); if (d < bd) { bd = d; best = s; } }
    const b = D.b; if (Math.hypot(best.x - b.x, best.y - b.y) < 1) return;
    for (const e of b.engaged) e.blockedBy = null; b.engaged.clear();
    b.x = best.x; b.y = best.y; b.d = best.d; b.img.setPosition(b.x, b.y);
  }

  /* ---------- tier-5 abilities (cast automatically when ready and useful) ---------- */
  /* each returns false when casting now would be wasted (it retries every half second, the ring stays full) */
  const ABILITY = {
    /* Marshal's Command: raise shadows where enemies fell recently near the tower; all its shadows attack faster */
    marshal(t, a){
      const r = t.stats.rng*(a.radiusMul || 1.3), ar = t.stats.arise;
      const gs = R.graves.filter(g => R.t - g.t < (a.memory || 12) && inRange(t.x, t.y, r, g.x, g.y)).slice(-a.count);
      if (!gs.length || !ar) return false;
      gs.forEach((g, i) => { R.graves.splice(R.graves.indexOf(g), 1); R.later.push({t:R.t + i*.08, fn:() => { if (R.towers.includes(t)) raiseShade(t, g, ar, a.dur); }}); });
      ring(t.x, t.y, r, 0x8a4dff); ring(t.x, t.y, r*.6, 0xc9a9ff);
      floatText(t.x, t.y - 72, 'ARISE', '#c9a9ff', true); fx('marshal'); return true;
    },
    /* Monarch's Crush: shadow damage around the tower, yank non-bosses back and stun them; bosses are slowed */
    crush(t, a){
      const hit = R.enemies.filter(e => !e.dead && inRange(t.x, t.y, a.radius, e.x, e.y));
      if (hit.length < 2 && !hit.some(e => e.boss)) return false;
      ring(t.x, t.y, a.radius, 0x6f4dff); R.later.push({t:R.t + .1, fn:() => ring(t.x, t.y, a.radius*.65, 0xb48cff)});
      darkPulse(t.x, t.y, a.radius); sc.cameras.main.shake(220, .005);
      for (const e of hit) {
        hurt(e, a.dmg, 'shadow', {src:t, big:true}); if (e.dead) continue;
        if (e.boss) applySlow(e, a.bossSlow, a.bossDur);
        else if (pullEnemy(e, a.track, t)) e.stunUntil = Math.max(e.stunUntil, R.t + e.pull.time + a.stun);
      }
      floatText(t.x, t.y - 72, "MONARCH'S CRUSH", '#b48cff', true); fx('crush'); return true;
    },
    /* Sovereign's Blitz: the tower blinks from enemy to enemy (strongest first), a guaranteed crit on each */
    blitz(t, a){
      const tg = R.enemies.filter(e => !e.dead && inRange(t.x, t.y, t.stats.rng, e.x, e.y)).sort((p, q) => q.hp - p.hp).slice(0, a.count);
      if (!tg.length) return false;
      t.sprite.setAlpha(.2); let px = t.x, py = t.y;
      tg.forEach((e, i) => R.later.push({t:R.t + .08 + i*.12, fn:() => {
        if (!R.towers.includes(t)) return;
        const ex = e.x, ey = e.y, dir = ex >= px ? 1 : -1;
        R.trails.push({x1:px, y1:py - 26, x2:ex, y2:ey - 22, until:R.t + .3, color:0xb48cff});
        const fr = t.def.anims.attack[i % 2], gh = sc.add.sprite(ex - 16*dir, ey, t.def.atlas, fr[fr.length - 1]).setScale(t.sprite.scaleX).setFlipX(dir < 0).setTint(0xc9a9ff).setAlpha(.95).setDepth(ey + 1);
        sc.tweens.add({targets:gh, alpha:0, duration:320, onComplete:() => gh.destroy()});
        slash(ex, ey - e.def.size, 0xff6fae, dir < 0);
        if (!e.dead) hurt(e, a.dmg*t.stats.critX, 'shadow', {src:t, crit:true, big:true});
        fx('blitz'); px = ex; py = ey;
      }}));
      R.later.push({t:R.t + .15 + tg.length*.12, fn:() => { if (t.sprite.active) { t.sprite.setAlpha(1); R.trails.push({x1:px, y1:py - 22, x2:t.x, y2:t.y - 26, until:R.t + .25, color:0xb48cff}); burst(t.x, t.y - 24, 0x9d6bff, 8); } }});
      return true;
    },
    /* Tempest of Blades: a wave rolls down the whole road from the base to the portal */
    swordWave(t, a){
      if (R.enemies.filter(e => !e.dead).length < 3 && !R.boss) return false;
      const img = sc.add.image(0, 0, 's_wave').setScale(1/RES).setBlendMode('ADD').setDepth(Z.fx);
      R.effects.push({kind:'wave', d:MAP.path.len, speed:720, dmg:a.dmg, pen:t.stats.armorPen || 0, hit:new Set(), img, src:t, trail:0});
      attackAnim(t, {x:t.x + 1}); fx('swordWave'); return true;
    },
    /* Unbroken Will: the barrier can't break for a while, holds more and holds bosses */
    aegis(t, a){
      const b = t.barrier; if (!b || b.dead) return false;
      if (!R.enemies.some(e => !e.dead && gdist(e.x, e.y, b.x, b.y) < 130)) return false;
      b.invulnUntil = R.t + a.dur; b.bonusCap = a.cap; b.cap = b.baseCap + a.cap;
      ring(b.x, b.y - 4, 70, 0xffd166); R.later.push({t:R.t + .15, fn:() => ring(b.x, b.y - 4, 44, 0xfff3c0)}); burst(b.x, b.y - 20, 0xffd166, 14);
      floatText(b.x, b.y - 48, 'UNBROKEN', '#ffd166', true); fx('aegis'); return true;
    },
    /* Sovereign's Radiance: a flash over the whole map, light damage and a slow on every enemy */
    radiance(t, a){
      const live = R.enemies.filter(e => !e.dead); if (live.length < 4 && !R.boss) return false;
      sc.cameras.main.flash(320, 255, 236, 170);
      live.forEach((e, i) => {
        hurt(e, a.dmg, 'light', {src:t, pierce:t.stats.pierce, eliteMul:t.stats.eliteMul, noSplash:true, quiet:!e.boss, big:true});
        if (!e.dead) applySlow(e, a.slow, a.dur);
        if (i < 24) pillar(e.x, e.y);                 // capped so a full screen doesn't spawn hundreds of sprites on a phone
      });
      fx('radiance'); toastIn("Sovereign's Radiance"); return true;
    },
  };
  function updateAbilities(){
    for (const t of R.towers) {
      const a = t.stats.ability; if (!a || R.t < t.abilityAt) continue;
      const fn = ABILITY[a.id]; if (!fn) continue;
      if (fn(t, a)) { t.abilityAt = t.cdEnd = R.t + a.every; t.abilityFired = R.t; } else t.abilityAt = R.t + .5;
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
          if (Math.hypot(tx - f.x, ty - f.y) < 12) { hurt(f.tgt, f.dmg, 'light', {src:R.heroStats, pierce:true, noSplash:true}); burst(f.x, f.y, 0xc9a9ff, 5); f.life = 0; } }
        f.x += f.vx*dt; f.y += f.vy*dt; f.img.setPosition(f.x, f.y);
        if (f.life <= 0) { f.img.destroy(); R.effects.splice(i, 1); }
        continue;
      }
      if (f.kind === 'wave') {
        f.d -= f.speed*dt; const p = pathAt(f.d);
        f.img.setPosition(p.x, p.y - 14).setFlipX(p.dx > 0).setDepth(p.y + 4);
        f.trail -= dt; if (f.trail <= 0) { f.trail = .05; afterglow(p.x, p.y - 14, f.img.flipX); }
        for (const e of R.enemies) if (!e.dead && !f.hit.has(e) && Math.abs(e.d - f.d) < 30) { f.hit.add(e); hurt(e, f.dmg, 'physical', {pen:f.pen, src:f.src, big:true}); slash(e.x, e.y - e.def.size, 0xfff0b0, p.dx > 0); }
        if (f.d <= 0) { f.img.destroy(); R.effects.splice(i, 1); }
      }
    }
  }

  /* ---------- blockers (shadows, barriers, hero) ---------- */
  function removeBlocker(b){ for (const e of b.engaged) e.blockedBy = null; b.engaged.clear(); b.dead = true; if (b.destroy) b.destroy(); R.blockers = R.blockers.filter(x => x !== b); }
  function updateBlocking(){
    for (const e of R.enemies) {
      if (e.dead || e.blockedBy || e.pull) continue;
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
  /* purple light rising from the ground (a shadow spawning) */
  function rise(x, y){
    const p = sc.add.particles(x, y - 6, 's_spark', {x:{min:-12, max:12}, speedY:{min:-95, max:-35}, speedX:{min:-10, max:10}, lifespan:{min:350, max:650}, scale:{start:.65, end:0},
      alpha:{start:1, end:0}, tint:[0xc9a9ff, 0x7b3bff, 0x5a1fd0], emitting:false, blendMode:'ADD'});
    p.setDepth(y + 2); p.explode(12); sc.time.delayedCall(800, () => p.destroy());
  }
  /* a dark shock dome (Monarch's Crush) */
  function darkPulse(x, y, r){
    const g = sc.add.image(x, y - 4, 's_glow').setTint(0x5a2bd0).setBlendMode('ADD').setScale(.3/RES).setAlpha(.95).setDepth(Z.fx - 1);
    sc.tweens.add({targets:g, scaleX:r/20/RES, scaleY:r/20/RES, alpha:0, duration:520, ease:'Cubic.easeOut', onComplete:() => g.destroy()});
  }
  /* a light beam falling on an enemy (Sovereign's Radiance) */
  function pillar(x, y){
    const p = sc.add.image(x, y, 's_pillar').setOrigin(.5, 1).setBlendMode('ADD').setScale(1/RES, .2/RES).setDepth(Z.fx);
    sc.tweens.add({targets:p, scaleY:1/RES, duration:120, yoyo:false, onComplete:() => sc.tweens.add({targets:p, alpha:0, scaleX:.3/RES, duration:380, onComplete:() => p.destroy()})});
  }
  /* the sword wave's fading afterimage */
  function afterglow(x, y, flip){
    const g = sc.add.image(x, y, 's_wave').setScale(1/RES).setBlendMode('ADD').setFlipX(flip).setAlpha(.45).setDepth(Z.fx - 1);
    sc.tweens.add({targets:g, alpha:0, scale:.8/RES, duration:260, onComplete:() => g.destroy()});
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
    soldierHit:'', barrierBreak:'hurt', swordWave:'tWaveSw',
    arise:'tArise', shadeDie:'tShadeDie', pull:'tPull', slam:'tSlam', crush:'tCrush', blitz:'tBlitz', marshal:'tMarshal', aegis:'tAegis', aegisUp:'tBuild', radiance:'tRadiance',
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
      else if (R.t < e.stunUntil || e.pull) e.img.setTint(0xb39dff); else if (R.t < e.terrorUntil) e.img.setTint(0xff9aaa);
      else if (R.t < e.slowUntil || R.t < e.zslowUntil) e.img.setTint(0xb7c9ff); else e.img.clearTint();
      g.fillEllipse(e.x, e.y, s*2.1, s*.9);
      if (e.hp < e.maxHp && !e.boss) { const w = Math.max(16, s*2), y = e.y - e.img.displayHeight - 6; bars.fillStyle(0x000000, .7).fillRect(e.x - w/2 - 1, y - 1, w + 2, 5); bars.fillStyle(e.armor - e.shred > .3 ? 0x9fb2d9 : 0x5cff8f).fillRect(e.x - w/2, y, w*clamp(e.hp/e.maxHp, 0, 1), 3); }
    }
    for (const t of R.towers) g.fillEllipse(t.x, t.y + 1, 30, 11);
    drawTowerFx();
    drawHero(g, bars);
    // pads: an empty pad glows when hovered, brighter (pulsing) while its build menu is open
    const dt = Math.min(.1, sc.game.loop.delta/1000), selSpot = R.sel && R.sel.spot;
    for (const s of R.spots) {
      const want = s === selSpot ? .75 + .25*Math.sin(sc.game.loop.time/130) : (s === R.hover && !s.tower ? .7 : 0);
      s.glowA += (want - s.glowA)*Math.min(1, dt*14); s.glow.setAlpha(s.glowA).setVisible(s.glowA > .01);
    }
    // portal: pulses while the current wave is still spawning
    const spawning = R.wave >= 0 && !R.waveSpawned[R.wave] && !R.over;
    R.portalA = (R.portalA || 0) + ((spawning ? .55 + .3*Math.sin(R.t*6) : 0) - (R.portalA || 0))*Math.min(1, dt*6);
    R.portalGlow.setAlpha(R.portalA).setScale((.9 + .12*Math.sin(R.t*6))/RES);
    if (R.portalFx.emitting !== spawning) R.portalFx.emitting = spawning;
    const lt = '❤ ' + R.lives; if (R.livesTxt.text !== lt) R.livesTxt.setText(lt);
    for (const b of R.blockers) {
      if (b.dead || b.kind === 'hero') continue;
      if (b.kind === 'shade') {
        const breathe = R.t >= b.atkUntil ? 1 + Math.sin(R.t*3 + b.seed)*.018 : 1.04;
        if (R.t >= b.readyAt) { b.img.setScale(b.K.scale, b.K.scale*breathe); if (R.t >= b.atkUntil && b.img.frame.name !== b.K.frames.idle) b.img.setFrame(b.K.frames.idle); }
        b.img.setPosition(b.x, b.y).setDepth(b.y); b.halo.setPosition(b.x, b.y - 2); g.fillEllipse(b.x, b.y, b.unit === 'knight' ? 22 : 18, 7);
      } else b.img.setDepth(b.y);
      if (b.hp < b.maxHp) { const w = b.kind === 'barrier' ? 30 : 16, y = b.y - (b.kind === 'barrier' ? 44 : b.unit === 'knight' ? 58 : 52); bars.fillStyle(0x000000, .7).fillRect(b.x - w/2 - 1, y - 1, w + 2, 4); bars.fillStyle(b.kind === 'barrier' ? 0xffc94d : 0xb48cff).fillRect(b.x - w/2, y, w*clamp(b.hp/b.maxHp, 0, 1), 2); }
    }
    const rt = (R.sel && R.sel.tower) || (R.drag && R.drag.t);
    if (rt) { const r = rt.stats.rng; R.rangeG.clear().lineStyle(2, 0xffffff, .5).fillStyle(0xffffff, .08).fillEllipse(rt.x, rt.y, r*2, r*2*SIEGE_RULES.isoY).strokeEllipse(rt.x, rt.y, r*2, r*2*SIEGE_RULES.isoY); }
    else R.rangeG.clear();
  }
  /* tower overlays: Dominion's zone, pull tethers, blink trails, and the tier-5 cooldown ring on the ground around
     the tower (fills clockwise in the path colour, pulses when ready). One Graphics object, redrawn each frame. */
  function drawTowerFx(){
    const g = R.groundFxG.clear(), f = R.fxG.clear(), iso = SIEGE_RULES.isoY;
    for (const t of R.towers) {
      if (t.stats.dominion) { const r = t.stats.rng, k = .5 + .5*Math.sin(R.t*2 + t.id); g.fillStyle(0x6f4dff, .05 + .03*k).fillEllipse(t.x, t.y, r*2, r*2*iso).lineStyle(1.5, 0x8a6bff, .25 + .15*k).strokeEllipse(t.x, t.y, r*2, r*2*iso); }
      const a = t.stats.ability; if (!a) continue;
      const pi = t.tiers.indexOf(5), col = parseInt(t.def.paths[Math.max(0, pi)].color.slice(1), 16);
      const frac = clamp(1 - (t.cdEnd - R.t)/a.every, 0, 1), rx = 25, ry = 25*iso*.75, cx = t.x, cy = t.y + 2;
      g.lineStyle(4, 0x05070f, .6).strokeEllipse(cx, cy, rx*2, ry*2);
      if (frac >= 1) { const k = .6 + .4*Math.sin(R.t*6 + t.id); g.lineStyle(3, col, k).strokeEllipse(cx, cy, rx*2, ry*2); }
      else { g.lineStyle(3, col, .9).beginPath(); const n = Math.max(2, Math.ceil(36*frac));
        for (let i = 0; i <= n; i++) { const ang = -Math.PI/2 + frac*Math.PI*2*i/n, x = cx + Math.cos(ang)*rx, y = cy + Math.sin(ang)*ry; i ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.strokePath(); }
    }
    R.tethers = R.tethers.filter(l => R.t < l.until && !l.e.dead);
    for (const l of R.tethers) { const k = (l.until - R.t)/.35; f.lineStyle(3, l.color, .85*k).lineBetween(l.x, l.y, l.e.x, l.e.y - l.e.def.size).lineStyle(7, l.color, .2*k).lineBetween(l.x, l.y, l.e.x, l.e.y - l.e.def.size); }
    R.trails = R.trails.filter(l => R.t < l.until);
    for (const l of R.trails) { const k = (l.until - R.t)/.3; f.lineStyle(6, l.color, .25*k).lineBetween(l.x1, l.y1, l.x2, l.y2).lineStyle(2, 0xffffff, .8*k).lineBetween(l.x1, l.y1, l.x2, l.y2); }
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
      <div class="g-modal" id="sModal"></div>
      <div class="s-rotate"><svg viewBox="0 0 64 64" aria-hidden="true"><rect x="20" y="8" width="24" height="44" rx="4" fill="none" stroke="currentColor" stroke-width="3"/><circle cx="32" cy="46" r="2" fill="currentColor"/>
        <path d="M50 22a20 20 0 0 1 4 18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M50 42l4-2 2 4" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <b>Rotate your phone</b><span>Siege plays in landscape</span></div>`;
    document.body.appendChild(g); document.body.classList.add('in-gate');
    const $$ = id => document.getElementById(id);
    el = {root:g, hud:$$('sHud'), bar:$$('sBar'), lives:$$('sLives'), gold:$$('sGold'), wave:$$('sWave'), speed:$$('sSpeed'), next:$$('sNext'), nextT:$$('sNextT'), nextFill:$$('sNextFill'),
      canvas:$$('sCanvas'), pop:$$('sPop'), panel:$$('sPanel'), toast:$$('sToast'), banner:$$('sBanner'), modal:$$('sModal'), boss:$$('sBoss'), bossHp:$$('sBossHp'), bossName:$$('sBossName'), abil:$$('sAbil')};
    $$('sPause').onclick = () => pause(true);
    el.speed.onclick = () => { R.speed = R.speed === 1 ? 2 : 1; el.speed.textContent = R.speed + 'x'; el.speed.classList.toggle('on', R.speed === 2); };
    el.next.onclick = () => { if (R.wave < MAP.def.waves.length - 1 && (R.wave < 0 || R.countdown > 0)) startWave(R.wave >= 0); };
    /* A tap on a HUD button must not also reach Phaser's window-level listeners (it would count as a tap on the map).
       This has to be the BUBBLE phase: a capture-phase stopPropagation here swallowed the event before it reached the
       button itself, so the ability buttons (which listen for pointerdown) never fired. */
    g.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.stopPropagation(); });
    window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKey); window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
  }
  const MOVE_KEYS = {w:'u', arrowup:'u', s:'d', arrowdown:'d', a:'l', arrowleft:'l', d:'r', arrowright:'r'};
  function typing(e){ const t = e.target; return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)); }
  function onBlur(){ if (R) R.keys = {}; }
  function onKey(e){
    if (!R || R.over || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase(), down = e.type === 'keydown';
    if (MOVE_KEYS[k]) { R.keys[MOVE_KEYS[k]] = down; e.preventDefault(); return; }       // held keys: read every frame in updateHero
    if (!down || e.repeat) return;
    if (k === 'escape') { if (R.sel) closeMenus(); else pause(!R.paused); }
    if (k === 'p') pause(!R.paused);
    if (R.paused) return;
    if (k === 'f') el.speed.click();
    if (k === 'n' || k === 'enter') el.next.click();
    if (k === 'g' && debugOn()) setDebug(!R.debug);      // only once the debug overlay is enabled in Settings
    const ab = R.keymap && R.keymap[k]; if (ab) { cast(ab); e.preventDefault(); }
  }
  function onVis(){ if (document.hidden && R && !R.over && !R.paused) pause(true); }
  function teardown(){
    window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); window.removeEventListener('blur', onBlur); window.removeEventListener('resize', onWinResize); document.removeEventListener('visibilitychange', onVis);
    if (game) { game.destroy(true); game = null; }
    sc = null; R = null; MAP = null;
    if (el.root) el.root.remove(); el = {};
    document.body.classList.remove('in-gate'); lockLandscape(false);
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
    const k = p.wasTouch || p.pointerType === 'touch' || (p.event && p.event.pointerType === 'touch') ? 1.35 : 1;
    const bar = barrierAt(x, y, k);                     // grab a golden barrier to drag it along the road
    if (bar) { startDrag(bar); return; }
    const spot = spotAt(x, y, k);
    if (spot) { openSpot(spot); return; }
    if (R.sel) { closeMenus(); return; }
    heroMoveTo(x, y);
  }
  /* the pad under a point: the pad itself, or the tower standing on it. k widens the target for fingers. */
  function spotAt(x, y, k = 1){
    let best = null, bd = Infinity;
    for (const s of R.spots) {
      const dx = Math.abs(s.x - x), dy = y - s.y;
      if (dx > 26*k || dy > 16*k || dy < -(s.tower ? 64 : 18)*k) continue;
      const d = dx + Math.abs(dy - (s.tower ? -24 : 0))*.5; if (d < bd) { bd = d; best = s; }
    }
    return best;
  }
  function onHover(p){
    if (!R) return;
    if (R.drag) { if (p.isDown) dragTo(p.worldX, p.worldY); else R.drag = null; return; }
    R.hover = (!R.over && !R.paused && spotAt(p.worldX, p.worldY)) || null;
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
    if (top < 8) top = s.y + 24;                                       // no room above: below the pad
    if (top + r.height > H - 8) {                                      // short screen (phone landscape): beside it
      top = clamp(s.y - r.height/2, 8, H - r.height - 8);
      left = s.x + 40 + r.width < W - 8 ? s.x + 40 : Math.max(8, s.x - 40 - r.width);
    }
    el.pop.style.left = left + 'px'; el.pop.style.top = top + 'px';
  }
  function openPanel(t){
    R.sel = {spot:t.spot, tower:t};
    renderPanel(t); el.panel.classList.add('on');
  }
  const MODES = {first:'First', last:'Last', strong:'Strongest', close:'Closest'};
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  /* the upgrade panel. Each path: its name and five tier icons (owned lit, next pulsing); below, one tier in detail:
     icon, tier number + name, the one-line effect and its cost (a buy button when it's the next one you can buy).
     Tapping a tier icon shows that tier instead (t.view), so every tier can be read before buying. */
  function renderPanel(t){
    const refund = Math.round(t.spent*SIEGE_RULES.sellRefund), s = t.stats, DT = SIEGE_DAMAGE[s.type];
    const rows = t.def.paths.map((p, pi) => {
      const st = pathState(t, pi), tier = t.tiers[pi], last = p.tiers.length - 1;
      const view = t.view[pi] != null ? t.view[pi] : Math.min(tier, last);
      const chips = p.tiers.map((x, i) => `<button class="s-tier${i < tier ? ' on' : ''}${i === tier && st.state === 'open' ? ' next' : ''}${i === view ? ' sel' : ''}" data-tv="${pi}:${i}" title="T${i+1} ${esc(x.name)} · ${x.cost} gold · ${esc(x.desc)}">${x.icon}</button>`).join('');
      const T = p.tiers[view], owned = view < tier, buyable = view === tier && st.state === 'open';
      const act = owned ? `<span class="s-own" title="Owned">✓</span>` : buyable ? `<button class="s-up-b" data-up="${pi}" data-cost="${T.cost}">🪙 ${T.cost}</button>` : `<span class="s-cost">🪙 ${T.cost}</span>`;
      const tag = st.state === 'locked' || st.state === 'capped' ? `<em class="s-lock">🔒 ${st.why}</em>` : st.state === 'max' ? `<em class="s-lock max">Maxed</em>` : '';
      return `<div class="s-path ${st.state}" style="--pc:${p.color}">
        <div class="s-path-h"><b>${p.name}</b><span class="s-tiers">${chips}</span></div>
        <div class="s-up${owned ? ' owned' : ''}"><span class="s-up-ic">${T.icon}</span><div class="s-up-n"><b><i>T${view + 1}</i> ${T.name}${tag}</b><small>${T.desc}</small></div>${act}</div></div>`;
    }).join('');
    const ab = s.ability ? `<div class="s-note ab">⚡ ${t.def.paths.map((p, i) => t.tiers[i] === 5 ? p.tiers[4].name : '').join('')}: <span>${abilityText(t)}</span></div>` : '';
    const drag = t.barrier ? `<div class="s-note">✋ Drag the golden barrier along the road (inside this tower's range) to move it.</div>` : '';
    el.panel.innerHTML = `<div class="s-ph"><span class="s-ic" style="--tc:${t.def.color}">${t.def.icon}</span><div><b>${t.def.name}</b>
        <small>${Math.round(s.dmg)} <span style="color:${DT.color}">${DT.name.toLowerCase()}</span> dmg · ${(1/s.interval).toFixed(1)}/s · range ${Math.round(s.rng)} · ${t.kills} kills</small></div>
        <button class="s-x" data-x title="Close">✕</button></div>
      ${rows}${ab}${drag}
      <div class="s-acts"><button data-mode>🎯 ${MODES[t.mode]}</button><button class="s-sell" data-sell>Sell  +${refund} 🪙</button></div>`;
    el.panel.querySelector('[data-x]').onclick = closeMenus;
    el.panel.querySelector('[data-sell]').onclick = () => { sell(t); closeMenus(); };
    el.panel.querySelector('[data-mode]').onclick = () => { const k = Object.keys(MODES); t.mode = k[(k.indexOf(t.mode) + 1) % k.length]; renderPanel(t); };
    el.panel.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const pi = +b.dataset.up; if (upgrade(t, pi)) { t.view[pi] = null; renderPanel(t); } });
    el.panel.querySelectorAll('[data-tv]').forEach(b => b.onclick = () => { const [pi, i] = b.dataset.tv.split(':').map(Number); t.view[pi] = i; sfx.tap && sfx.tap(); renderPanel(t); });
    refreshMenus();
  }
  const abilityText = t => R.t >= t.cdEnd ? 'ready' : 'in ' + Math.ceil(t.cdEnd - R.t) + 's';
  function refreshMenus(){
    if (el.pop.classList.contains('on')) el.pop.querySelectorAll('[data-build]').forEach(b => { b.disabled = R.gold < SIEGE_TOWERS[b.dataset.build].cost; });
    if (el.panel.classList.contains('on')) {
      el.panel.querySelectorAll('[data-cost]').forEach(b => { b.disabled = R.gold < +b.dataset.cost; });
      const t = R.sel && R.sel.tower;
      if (t && t.stats.ability && Math.floor(R.t*2) !== t.panelTick) { t.panelTick = Math.floor(R.t*2); const n = el.panel.querySelector('.s-note.ab span'); if (n) n.textContent = abilityText(t); }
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
    const post = pathAt(MAP.path.len*.5), sx = post.x, sy = post.y;                 // starts on the road, mid-map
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
    const S = MAP.safe; x = clamp(x, S.x0, S.x1); y = clamp(y, S.y0 + 20, S.y1);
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
    if (R.t < h.stunUntil) { h.kbMoving = false; return; }
    const sp = h.st.speed*(R.t < h.sprintUntil ? 2.6 : 1);
    // WASD / arrow keys: 8-direction, diagonals normalised. Keys take over from a tapped destination, and wherever the
    // hero stops becomes its new post (like a tap), kept inside the playable box.
    const kx = (R.keys.r ? 1 : 0) - (R.keys.l ? 1 : 0), ky = (R.keys.d ? 1 : 0) - (R.keys.u ? 1 : 0);
    h.kbMoving = !!(kx || ky);
    if (h.kbMoving) {
      const m = Math.hypot(kx, ky), S = MAP.safe;
      if (h.engaged.size) { for (const e of h.engaged) e.blockedBy = null; h.engaged.clear(); }   // walking away lets go
      h.tx = null; h.ty = null;
      h.x = clamp(h.x + kx/m*sp*dt, S.x0, S.x1); h.y = clamp(h.y + ky/m*sp*dt, S.y0 + 20, S.y1);
      h.px = h.x; h.py = h.y;
      if (kx && R.t >= h.atkUntil) h.img.setFlipX(kx < 0);
      return;
    }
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
        // Iron Grip: each hit shoves the enemy back along the road (it was never applied before: the enemy being hit is always held by the hero, so the old !blockedBy test was always false)
        if (h.st.knock && !tgt.boss && !tgt.dead && (!tgt.blockedBy || tgt.blockedBy === h)) tgt.d = Math.max(0, tgt.d - 8);
        fx(crit ? 'crit' : 'heroHit');
      }});
    }
  }
  function drawHero(g, bars){
    const h = R.hero; if (!h) return;
    if (h.dead) { R.heroTimer.setVisible(true).setPosition(h.px, h.py - 20).setText('⟳ ' + Math.ceil(h.respawnAt - R.t)); return; }
    R.heroTimer.setVisible(false);
    const moving = h.kbMoving || h.tx != null || (R.t >= h.atkUntil && Math.hypot(h.px - h.x, h.py - h.y) > 4 && !h.engaged.size);
    if (R.t >= h.atkUntil) { const want = HEROART.anim(h.key, moving ? 'run' : 'idle'); if (!h.img.anims.currentAnim || h.img.anims.currentAnim.key !== want) h.img.play(want); }
    h.img.setPosition(h.x, h.y).setDepth(h.y).setAlpha(R.t < h.invulnUntil && Math.floor(R.t*10) % 2 ? .55 : 1);
    if (R.t < h.stunUntil) h.img.setTint(0xaaaaaa); else h.img.clearTint();
    g.fillEllipse(h.x, h.y, 26, 9);
    if (R.rallyUntil > R.t) { const k = Math.min(1, (R.rallyUntil - R.t)/.6), pr = 1 + Math.sin(R.t*6)*.03;      // Rally: a gold aura showing the tower reach while it lasts
      R.rallyG.clear().lineStyle(3, 0xffd166, .7*k).strokeEllipse(h.x, h.y, 280*pr, 280*pr*SIEGE_RULES.isoY).fillStyle(0xffd166, .07*k).fillEllipse(h.x, h.y, 280*pr, 280*pr*SIEGE_RULES.isoY); }
    else R.rallyG.clear();
    const w = 28, y = h.y - h.img.displayHeight*.95;
    bars.fillStyle(0x000000, .75).fillRect(h.x - w/2 - 1, y - 1, w + 2, 6); bars.fillStyle(0x3ddc97).fillRect(h.x - w/2, y, w*clamp(h.hp/h.maxHp, 0, 1), 4);
  }

  /* hero abilities: buttons in the bottom bar (and keys 1-4) */
  function buildAbilityButtons(){
    R.abil = {}; R.keymap = {};
    if (!R.hero) return;
    const u = opts.unlocks || {ability:[], passive:[], spell:[]};
    const list = Object.entries(SIEGE_HERO.abilities).filter(([, a]) => a.has(u)), n = {active:0, milestone:0};
    const key = list.map(([, a]) => SIEGE_HERO.keys[a.kind][n[a.kind]++]);          // Q, E for the actives; 1, 2, 3 for the milestone ones
    list.forEach(([id], i) => { if (key[i]) R.keymap[key[i]] = id; });
    el.abil.innerHTML = list.map(([id, a], i) => `<button class="g-ab s-ab" data-ab="${id}" title="${a.name}${key[i] ? ' (' + key[i].toUpperCase() + ')' : ''}: ${a.desc}"><span>${a.icon}</span><i></i><b class="cdn"></b><em>${a.name}</em>${key[i] ? `<kbd>${key[i].toUpperCase()}</kbd>` : ''}</button>`).join('');
    el.abil.querySelectorAll('[data-ab]').forEach(b => { R.abil[b.dataset.ab] = {ready:0, total:1, btn:b, num:b.querySelector('.cdn'), shown:-1}; b.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); cast(b.dataset.ab); }); });
  }
  function cast(id){
    const a = R.abil && R.abil[id], h = R.hero; if (!a || !h || R.paused || R.over || R.t < a.ready || h.dead) return;
    const ok = HERO_ABIL[id](h); if (ok === false) { heroSay('No targets', '#9fb0c8'); return; }
    const cd = SIEGE_HERO.abilities[id].cd*(1 - h.st.cdr); a.ready = R.t + cd; a.total = cd;
    a.btn.classList.remove('fired'); void a.btn.offsetWidth; a.btn.classList.add('fired');      // press flash
  }
  const HERO_ABIL = {
    shock(h){
      const r = 70 + Math.min(40, opts.T.int.total*.6), dmg = (30 + opts.T.int.total*2.2)*h.st.power;
      ring(h.x, h.y - 6, r, 0x9fd4ff); sc.cameras.main.shake(120, .004); fx('shock');
      for (const e of R.enemies) if (!e.dead && gdist(e.x, e.y, h.x, h.y) < r) { hurt(e, dmg, 'light', {big:true, src:R.heroStats, pierce:true, noSplash:true}); if (!e.boss) e.stunUntil = Math.max(e.stunUntil, R.t + 1.5); }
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
    for (const id in R.abil) { const a = R.abil[id], left = Math.max(0, a.ready - R.t), pct = a.total ? left/a.total : 0, n = left > 0 ? Math.ceil(left) : 0;
      a.btn.style.setProperty('--cd', pct); a.btn.classList.toggle('cool', left > 0 || !R.hero || R.hero.dead);
      if (n !== a.shown) { a.shown = n; a.num.textContent = n || ''; if (!n && a.total > 1) { a.btn.classList.remove('rdy'); void a.btn.offsetWidth; a.btn.classList.add('rdy'); } } }
  }

  /* ---------- pause / end ---------- */
  function pause(on){
    if (!R || R.over) return;
    R.paused = on;
    if (on) {
      el.modal.innerHTML = `<div class="g-card"><h3>PAUSED</h3><p>${MAP.def.name} · wave ${Math.max(0, R.wave + 1)}/${MAP.def.waves.length} · ❤ ${R.lives}</p>
        <div class="g-keys">Tap a glowing pad to build · tap a tower to upgrade or sell · F speed · N next wave</div>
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
    if (!this.textures.exists(SIEGE_SHADES.atlas)) this.load.atlas(SIEGE_SHADES.atlas, `assets/atlas/${SIEGE_SHADES.atlas}.png`, `assets/atlas/${SIEGE_SHADES.atlas}.json`);
    HEROART.preload(this);
    if (!this.textures.exists('siegeMap')) this.load.image('siegeMap', MAP.def.image);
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
    this.input.on('pointermove', onHover);
    const drop = () => { if (R) R.drag = null; };
    this.input.on('pointerup', drop); this.input.on('pointerupoutside', drop); this.input.on('gameout', drop);
    this.scale.on('resize', () => { layout(); if (R && R.sel && !R.sel.tower) placePop(R.sel.spot); });
    layout();
    banner(MAP.def.name.toUpperCase(), 'Build on the glowing pads, then start the first wave');
  }
  function step(dt){
    R.t += dt;
    for (let i = R.later.length - 1; i >= 0; i--) if (R.later[i].t <= R.t) { const f = R.later[i].fn; R.later.splice(i, 1); f(); }
    updateWaves(dt);
    updateBlocking();
    updateEnemies(dt);
    updateShades(dt);
    updateHero(dt);
    updateBarriers(dt);
    updateTowers(dt);
    updateAbilities();
    updateEffects(dt);
  }
  function update(time, delta){
    if (!R) return;
    // held in portrait on a phone: the rotate overlay covers the game and time stands still
    if (!R.over && !R.paused && !portraitPhone()) { const dt = Math.min(delta, 50)/1000; for (let i = 0; i < R.speed; i++) { step(dt); if (R.over) break; } }
    draw(); hud();
  }

  /* Ask for landscape while Siege is open. Browsers only allow this in fullscreen or an installed app, so it
     often fails quietly; the rotate overlay (CSS, .s-rotate) covers the rest. */
  let locked = false;
  function lockLandscape(on){
    const so = screen.orientation;
    try {
      if (on && so && so.lock) so.lock('landscape').then(() => { locked = true; }, () => {});
      else if (!on && locked && so && so.unlock) { so.unlock(); locked = false; }
    } catch (e) {}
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
    MAP = {def, ...mapGeo(def)};
    R = {t:0, speed:1, paused:false, over:false, lives:SIEGE_RULES.lives, gold:def.startGold, wave:-1, countdown:0, queue:[], waveLeft:{}, waveSpawned:{}, wavePaid:{},
      enemies:[], towers:[], blockers:[], effects:[], later:[], texts:[], nextId:1, sel:null, boss:null, hero:null, rallyUntil:0, keys:{}, keymap:{}, graves:[], tethers:[], trails:[], drag:null,
      stats:{kills:0, dmg:0, leaked:0, harvest:0}};
    buildDom(); lockLandscape(true);
    try { await loadPhaser(); } catch (e) { el.modal.innerHTML = `<div class="g-card"><h3>Couldn't load the game engine</h3><p>Check your connection once so it can be saved for offline play.</p><div class="g-btns"><button class="btn" id="sDone">Back</button></div></div>`; el.modal.classList.add('on'); document.getElementById('sDone').onclick = teardown; return false; }
    const box = boxSize(); dpr = pickDpr(box.w, box.h);
    game = new Phaser.Game({
      type: Phaser.AUTO, parent: 'sCanvas', backgroundColor: '#04060c',
      scale: {mode: Phaser.Scale.NONE, width: Math.round(box.w*dpr), height: Math.round(box.h*dpr), zoom: 1/dpr},     // see "Hi-DPI" above
      fps: {target: 60}, input: {keyboard: false}, render: {antialias: true, roundPixels: false},
      scene: {preload, create, update},
    });
    window.addEventListener('resize', onWinResize);
    return true;
  }
  return {start, setDebug:on => setDebug(on), _debug:() => ({R, MAP, sc, game, api:{build, sell, upgrade, startWave, pathState, statsOf, spawnEnemy, finish, step, raiseShade, pullEnemy, startDrag, dragTo}})};
})();
