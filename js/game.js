/* CHUD Leveling: the Daily Gate, a survivors-style action run built on Phaser 3.
   GATE.start(opts) opens a full-screen run. opts:
     T        computed stats (computeStats())
     gate     gate number (difficulty)
     unlocks  {ability:[...], passive:[...], spell:[...]}
     outfit   sprite suffix ('' | '-forest' | ...)
     aura     aura color (number) or null
     onEnd    (result) => {gold, loot} — called once when the run ends */

const GATE_RUN = {waveSec:30, waves:10, bossAt:300, maxSec:600};

/* The arena is a fixed rectangle. Everything lives inside it, the camera is clamped to it, and the
   walls are drawn, so what you can walk on is what you can see. (Before, the world was unbounded and
   draw order was `depth = y`: walking up drove y below the floor's depth and everything vanished.)
   Depth layers: floor -1000, wall -900, ground items 50, shadow 70, characters 100+y (y is always
   0..ARENA.h now), projectiles 4000+, effects 5000, floating text 6000. */
const ARENA = {w:1800, h:1800, wall:44};
const zOf = y => 100 + y;

/* in-run upgrades (pick 1 of 3 when the run level goes up) */
const GATE_UPGRADES = [
  {id:'dmg',    icon:'🗡️', name:'Sharpened',    desc:'+20% damage',                      max:6, apply:p=>{ p.dmg*=1.2; }},
  {id:'rate',   icon:'🔫', name:'Rapid Fire',   desc:'+18% attack speed',                max:6, apply:p=>{ p.fireInt/=1.18; }},
  {id:'multi',  icon:'🎯', name:'Multishot',    desc:'+1 projectile',                    max:4, apply:p=>{ p.shots++; }},
  {id:'pierce', icon:'📌', name:'Piercing',     desc:'Shots pierce +1 enemy',            max:3, apply:p=>{ p.pierce++; }},
  {id:'speed',  icon:'👟', name:'Swift',        desc:'+10% move speed',                  max:4, apply:p=>{ p.speed*=1.1; }},
  {id:'hp',     icon:'❤️', name:'Vigor',        desc:'+20% max HP and heal 30%',         max:5, apply:(p,g)=>{ p.maxHp*=1.2; g.heal(p.maxHp*.3); }},
  {id:'regen',  icon:'💚', name:'Regeneration', desc:'+1 HP per second',                 max:5, apply:p=>{ p.regen+=1; }},
  {id:'magnet', icon:'🧲', name:'Magnet',       desc:'+50% pickup range',                max:3, apply:p=>{ p.pickup*=1.5; }},
  {id:'crit',   icon:'👁️', name:'Keen Eye',     desc:'+8% crit chance',                  max:4, apply:p=>{ p.crit=Math.min(.85,p.crit+.08); }},
  {id:'blades', icon:'🌀', name:'Orbit Blades', desc:'+1 blade circling you',            max:5, apply:(p,g)=>{ p.blades++; g.rebuildBlades(); }},
  {id:'spell',  icon:'✨', name:'Spell Surge',  desc:'+25% spell power, −12% cooldowns',  max:4, apply:p=>{ p.spellPower*=1.25; p.cdr=Math.min(.7,p.cdr+.12); }},
  {id:'range',  icon:'🔭', name:'Long Shot',    desc:'+15% attack range',                max:3, apply:p=>{ p.range*=1.15; }},
  {id:'ally',   icon:'🤝', name:'Rally',        desc:'+1 ally for this run',             max:2, apply:(p,g)=>{ p.allies++; g.rebuildAllies(); }},
];

/* enemy roster. hp/dmg are scaled by gate number and wave. */
const GATE_ENEMIES = {
  slime: {tex:'slime', hp:20, speed:58,  dmg:8,  xp:1, r:11, from:1},
  bat:   {tex:'bat',   hp:12, speed:110, dmg:6,  xp:1, r:10, from:2, wobble:true},
  hex:   {tex:'hex',   hp:30, speed:52,  dmg:7,  xp:2, r:11, from:3, ranged:true},
  brute: {tex:'brute', hp:95, speed:42,  dmg:16, xp:5, r:18, from:5},
};

const GATE = (() => {
  let game = null, sc = null, opts = null, P = null, R = null, el = {}, keys = {}, joy = {x:0, y:0, id:null, ox:0, oy:0};
  const rnd = (a,b) => a + Math.random()*(b-a);
  const now = () => sc ? sc.time.now : 0;

  /* ---------- stats → combat numbers ---------- */
  function derive(T, u){
    const has = id => u.passive.includes(id);
    const p = {
      dmg:      8 + T.str.total*1.0,
      maxHp:    80 + T.vit.total*6,
      regen:    0.15 + T.vit.total*0.05,
      speed:    Math.min(330, 150 + T.agi.total*2.2),
      dodge:    Math.min(.35, T.agi.total*0.005),
      crit:     Math.min(.6, .05 + T.foc.total*0.006),
      spread:   Math.max(0, .22 - T.foc.total*0.006),
      range:    Math.min(460, 230 + T.foc.total*3),
      spellPower: 1 + T.int.total*0.035,
      cdr:      Math.min(.5, T.int.total*0.007),
      allies:   Math.min(6, Math.floor(T.cha.total/10)) + (has('socialite')?1:0),
      fireInt:  650, shots:1, pierce:0, pickup:90, blades:0, knock:30,
    };
    if (has('irongrip')) { p.dmg *= 1.15; p.knock = 140; }
    if (has('ironlungs')) p.speed *= 1.08;
    if (has('zen')) p.crit = Math.min(.85, p.crit + .05);
    p.spellDmg = 18 + T.int.total*1.6;
    return p;
  }
  function describe(T, u){
    const p = derive(T, u);
    return [
      ['💥','Damage', Math.round(p.dmg)], ['❤️','Max HP', Math.round(p.maxHp)], ['💚','Regen', p.regen.toFixed(1)+'/s'],
      ['👟','Speed', Math.round(p.speed)], ['💨','Dodge', Math.round(p.dodge*100)+'%'], ['🎯','Crit', Math.round(p.crit*100)+'%'],
      ['🔭','Range', Math.round(p.range)], ['✨','Spell power', Math.round(p.spellDmg*p.spellPower)], ['⏱️','Cooldowns', '−'+Math.round(p.cdr*100)+'%'],
      ['🤝','Allies', p.allies],
    ];
  }

  /* ---------- Phaser loading ---------- */
  function loadPhaser(){
    if (window.Phaser) return Promise.resolve();
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'lib/phaser.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  }

  /* ---------- DOM overlay ---------- */
  function buildDom(){
    const g = document.createElement('div'); g.id = 'gate'; g.className = 'gate';
    g.innerHTML = `
      <div class="g-canvas" id="gCanvas"></div>
      <div class="g-joyzone" id="gJoyZone"><div class="g-joy" id="gJoy"><i></i></div></div>
      <div class="g-hud">
        <div class="g-top">
          <div class="g-hp"><div class="g-bar hp"><i id="gHp"></i><span id="gHpT"></span></div>
            <div class="g-bar xp"><i id="gXp"></i><span id="gLv">Lv 1</span></div></div>
          <div class="g-mid"><b id="gTime">0:00</b><span id="gWave">WAVE 1</span></div>
          <button class="g-pause" id="gPause" title="Pause">⏸</button>
        </div>
        <div class="g-boss" id="gBoss"><span>GATEKEEPER</span><div class="g-bar boss"><i id="gBossHp"></i></div></div>
        <div class="g-passives" id="gPassives"></div>
      </div>
      <div class="g-banner" id="gBanner"></div>
      <div class="g-abil" id="gAbil"></div>
      <div class="g-modal" id="gModal"></div>`;
    document.body.appendChild(g); document.body.classList.add('in-gate');
    ['gHp','gHpT','gXp','gLv','gTime','gWave','gBoss','gBossHp','gBanner','gAbil','gModal','gJoy','gJoyZone','gPassives'].forEach(id => el[id] = document.getElementById(id));
    el.root = g;
    document.getElementById('gPause').onclick = () => pause(true);
    // floating joystick: touch/drag anywhere that isn't a button
    const zone = el.gJoyZone;
    zone.addEventListener('pointerdown', e => { if (joy.id !== null) return; joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY;
      el.gJoy.style.left = e.clientX+'px'; el.gJoy.style.top = e.clientY+'px'; el.gJoy.classList.add('on'); zone.setPointerCapture(e.pointerId); moveJoy(e); });
    zone.addEventListener('pointermove', e => { if (e.pointerId === joy.id) moveJoy(e); });
    const up = e => { if (e.pointerId !== joy.id) return; joy.id = null; joy.x = joy.y = 0; el.gJoy.classList.remove('on'); el.gJoy.firstElementChild.style.transform = ''; };
    zone.addEventListener('pointerup', up); zone.addEventListener('pointercancel', up);
    window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKey);
    document.addEventListener('visibilitychange', onVis);
  }
  function moveJoy(e){
    let dx = e.clientX - joy.ox, dy = e.clientY - joy.oy; const d = Math.hypot(dx,dy), m = 52;
    if (d > m) { dx = dx/d*m; dy = dy/d*m; }
    joy.x = dx/m; joy.y = dy/m;
    el.gJoy.firstElementChild.style.transform = `translate(${dx}px,${dy}px)`;
  }
  function onKey(e){
    const down = e.type === 'keydown', k = e.key.toLowerCase();
    if (['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright'].includes(k)) { keys[k] = down; e.preventDefault(); }
    if (!down || !R || R.over) return;
    if (k === 'escape' || k === 'p') pause(!R.paused);
    if (R.paused) return;
    if (k === ' ' || k === 'shift') { cast('sprint'); e.preventDefault(); }
    if (k === 'q' || k === '1') cast('shock');
    if (k === 'e' || k === '2') cast('arcane');
  }
  function onVis(){ if (document.hidden && R && !R.over && !R.paused) pause(true); }
  function teardown(){
    window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey);
    document.removeEventListener('visibilitychange', onVis);
    if (game) { game.destroy(true); game = null; }
    sc = null; R = null; keys = {}; joy = {x:0,y:0,id:null,ox:0,oy:0};
    if (el.root) el.root.remove(); el = {};
    document.body.classList.remove('in-gate');
  }

  /* ---------- abilities ---------- */
  const ABILITIES = {
    shock:  {icon:'💥', name:'Shockwave',      key:'Q', cd:9000, has:()=>true},
    arcane: {icon:'🔮', name:'Arcane Barrage', key:'E', cd:7000, has:u=>u.spell.includes('arcane')},
    sprint: {icon:'💨', name:'Sprint',         key:'Space', cd:5000, has:u=>u.ability.includes('sprint')},
  };
  function buildAbilityButtons(){
    R.abil = {};
    el.gAbil.innerHTML = Object.entries(ABILITIES).filter(([,a]) => a.has(opts.unlocks)).map(([id,a]) =>
      `<button class="g-ab" data-ab="${id}" title="${a.name} (${a.key})"><span>${a.icon}</span><i></i><em>${a.name}</em></button>`).join('');
    el.gAbil.querySelectorAll('[data-ab]').forEach(b => { R.abil[b.dataset.ab] = {ready:0, btn:b}; b.addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); cast(b.dataset.ab); }); });
    const pas = [];
    if (opts.unlocks.passive.includes('irongrip')) pas.push('✊ Iron Grip');
    if (opts.unlocks.passive.includes('ironlungs')) pas.push('🫁 Iron Lungs');
    if (opts.unlocks.passive.includes('zen')) pas.push('🪷 Still Mind');
    if (opts.unlocks.passive.includes('socialite')) pas.push('🤝 Socialite');
    el.gPassives.innerHTML = pas.map(t => `<span>${t}</span>`).join('');
  }
  function cdOf(id){ const base = ABILITIES[id].cd; return id === 'sprint' ? base*(1-P.cdr*.5) : base*(1-P.cdr); }
  function cast(id){
    const a = R && R.abil && R.abil[id]; if (!a || R.paused || R.over || now() < a.ready) return;
    a.ready = now() + cdOf(id); a.total = cdOf(id);
    if (id === 'shock') spellShock();
    if (id === 'arcane') spellArcane();
    if (id === 'sprint') dash();
  }
  function spellShock(){
    sfx.spell();
    const pl = R.player, radius = 150 + Math.min(150, opts.T.int.total*1.5), dmg = P.spellDmg*P.spellPower;
    const ring = sc.add.image(pl.x, pl.y, 'ring').setDepth(5000).setBlendMode('ADD').setScale(.1).setTint(0x9fd4ff);
    sc.tweens.add({targets:ring, scale:radius/64, alpha:{from:1,to:0}, duration:380, onComplete:()=>ring.destroy()});
    sc.cameras.main.shake(120, .004);
    forEnemies(e => { const d = Phaser.Math.Distance.Between(pl.x,pl.y,e.x,e.y); if (d < radius + e.def.r) hitEnemy(e, dmg, {kb:260, from:pl, spell:true}); });
    if (R.boss && R.boss.active) { const d = Phaser.Math.Distance.Between(pl.x,pl.y,R.boss.x,R.boss.y); if (d < radius + 40) hitBoss(dmg); }
  }
  function spellArcane(){
    sfx.arcane();
    const n = 8, dmg = (10 + opts.T.int.total*0.9)*P.spellPower;
    for (let i=0;i<n;i++) {
      const m = R.missiles.get(R.player.x, R.player.y, 'missile'); if (!m) break;
      m.enableBody(true, R.player.x, R.player.y, true, true); m.setDepth(4000).setBlendMode('ADD');
      const a = i/n*Math.PI*2; m.vx = Math.cos(a)*260; m.vy = Math.sin(a)*260; m.dmg = dmg; m.life = 2600; m.body.setCircle(6, 2, 2);
    }
  }
  function dash(){
    sfx.dash();
    let dx = R.moveX, dy = R.moveY; if (!dx && !dy) { dx = R.player.flipX ? -1 : 1; dy = 0; }
    const d = Math.hypot(dx,dy); R.dash = {vx:dx/d*P.speed*3.4, vy:dy/d*P.speed*3.4, until:now()+200};
    R.invuln = Math.max(R.invuln, now()+380);
    for (let i=0;i<5;i++) sc.time.delayedCall(i*35, () => { if (!R) return; const gh = sc.add.image(R.player.x, R.player.y, R.heroKey).setScale(R.player.scale).setFlipX(R.player.flipX).setAlpha(.45).setTint(0x9fd4ff).setDepth(R.player.depth-1); sc.tweens.add({targets:gh, alpha:0, duration:260, onComplete:()=>gh.destroy()}); });
  }

  /* ---------- textures (drawn in code so no art files are needed) ---------- */
  function makeTextures(s){
    const G = (key, w, h, fn) => { const g = s.make.graphics({x:0, y:0, add:false}); fn(g); g.generateTexture(key, w, h); g.destroy(); };
    G('tile', 96, 96, g => { g.fillStyle(0x0d0a1f); g.fillRect(0,0,96,96); g.lineStyle(1, 0x1b1638, 1); g.strokeRect(0,0,96,96);
      g.fillStyle(0x221c45); g.fillRect(47,47,2,2); g.fillStyle(0x15112d); g.fillRect(12,70,3,3); g.fillRect(70,18,2,2); });
    G('shadow', 40, 14, g => { g.fillStyle(0x000000, .45); g.fillEllipse(20,7,40,14); });
    G('bolt', 16, 16, g => { g.fillStyle(0x4fb3ff, .35); g.fillCircle(8,8,8); g.fillStyle(0xbfe6ff); g.fillCircle(8,8,4); });
    G('ebolt', 14, 14, g => { g.fillStyle(0xff4d6d, .4); g.fillCircle(7,7,7); g.fillStyle(0xffc2cc); g.fillCircle(7,7,3); });
    G('missile', 16, 16, g => { g.fillStyle(0xb48cff, .4); g.fillCircle(8,8,8); g.fillStyle(0xf0e4ff); g.fillCircle(8,8,3.5); });
    G('ring', 128, 128, g => { g.lineStyle(6, 0xffffff, 1); g.strokeCircle(64,64,60); g.lineStyle(14, 0xffffff, .25); g.strokeCircle(64,64,54); });
    G('orb', 14, 14, g => { g.fillStyle(0x3ddc97, .35); g.fillCircle(7,7,7); g.fillStyle(0x9dffd2); g.fillPoints([{x:7,y:2},{x:11,y:7},{x:7,y:12},{x:3,y:7}], true); });
    G('heart', 18, 16, g => { g.fillStyle(0xff4d6d); g.fillCircle(5,5,5); g.fillCircle(13,5,5); g.fillTriangle(0,7,18,7,9,16); });
    G('spark', 8, 8, g => { g.fillStyle(0xffffff); g.fillCircle(4,4,3); });
    G('blade', 28, 28, g => { g.fillStyle(0xd6ecff); g.fillTriangle(14,0,20,14,8,14); g.fillTriangle(14,28,8,14,20,14); g.fillStyle(0x4fb3ff); g.fillCircle(14,14,4); });
    G('ally', 26, 26, g => { g.fillStyle(0xffc94d, .3); g.fillCircle(13,13,13); g.fillStyle(0xffe7a3); g.fillCircle(13,13,8); g.fillStyle(0x3a2a00); g.fillCircle(10,12,1.6); g.fillCircle(16,12,1.6); g.fillRect(10,16,6,1.5); });
    G('slime', 30, 26, g => { g.fillStyle(0x0b2a14); g.fillEllipse(15,15,30,22); g.fillStyle(0x3ddc63); g.fillEllipse(15,15,26,18); g.fillStyle(0x8dffad); g.fillEllipse(10,10,8,4);
      g.fillStyle(0x0b2a14); g.fillCircle(11,15,2.2); g.fillCircle(19,15,2.2); });
    G('bat', 36, 20, g => { g.fillStyle(0x2a1640); g.fillTriangle(0,4,15,10,8,18); g.fillTriangle(36,4,21,10,28,18); g.fillStyle(0x7b4bc4); g.fillTriangle(2,5,15,10,9,16); g.fillTriangle(34,5,21,10,27,16);
      g.fillStyle(0x4a2a7a); g.fillCircle(18,10,7); g.fillStyle(0xff3355); g.fillCircle(15.5,9,1.8); g.fillCircle(20.5,9,1.8); });
    G('hex', 26, 32, g => { g.fillStyle(0x1a0f2e); g.fillTriangle(13,8,1,32,25,32); g.fillStyle(0x6b3fa0); g.fillTriangle(13,10,4,31,22,31);
      g.fillStyle(0xe8e2d0); g.fillCircle(13,8,7); g.fillStyle(0x1a0f2e); g.fillCircle(10.5,8,2); g.fillCircle(15.5,8,2); g.fillStyle(0xc77dff); g.fillCircle(23,16,3); });
    G('brute', 48, 46, g => { g.fillStyle(0x2a0a0a); g.fillRoundedRect(2,8,44,38,12); g.fillStyle(0xc0392b); g.fillRoundedRect(5,11,38,32,10);
      g.fillStyle(0xf5e6c8); g.fillTriangle(8,12,4,0,14,10); g.fillTriangle(40,12,44,0,34,10); g.fillStyle(0xffd23f); g.fillCircle(17,24,3.2); g.fillCircle(31,24,3.2);
      g.fillStyle(0x2a0a0a); g.fillRect(15,33,18,3); });
    G('boss', 110, 110, g => { g.fillStyle(0x7b2cff, .18); g.fillCircle(55,55,55); g.fillStyle(0x12081f); g.fillRoundedRect(17,22,76,80,22); g.fillStyle(0x3a1d6b); g.fillRoundedRect(22,27,66,70,18);
      g.fillStyle(0xffc94d); g.fillTriangle(30,28,24,4,40,24); g.fillTriangle(80,28,86,4,70,24); g.fillTriangle(55,24,49,6,61,6);
      g.fillStyle(0x12081f); g.fillRoundedRect(30,46,50,18,8); g.fillStyle(0xff3d7f); g.fillCircle(43,55,5); g.fillCircle(67,55,5); g.fillStyle(0xffffff); g.fillCircle(44,54,1.6); g.fillCircle(68,54,1.6);
      g.fillStyle(0x12081f); g.fillRect(38,76,34,5); });
  }

  /* ---------- scene ---------- */
  function preload(){ sc = this; this.load.image('hero', `assets/hero-sprite${opts.outfit||''}.png`); }
  /* Bake the equipped gear into the sprite. Gear art lives on a 92x320 grid (see js/gearart.js); the sprite
     PNG is the same picture at half size. Compose at the big size, then box-filter down to the sprite's
     size so the player keeps the exact same dimensions and hitbox as before. At 66px tall on screen the
     gear reads as colour and silhouette (helm, armour tint, weapon), not fine detail. */
  function composePlayerTexture(scene){
    const layers = opts.layers || [];
    if (!layers.length || typeof GEARART === 'undefined') return 'hero';
    const base = scene.textures.get('hero').getSourceImage(), bw = base.width, bh = base.height;
    const big = document.createElement('canvas'); big.width = GEARART.W; big.height = GEARART.H;
    const x = big.getContext('2d');
    x.imageSmoothingEnabled = false; layers.filter(l => l.z === 'back').forEach(l => x.drawImage(l.canvas, 0, 0));
    x.imageSmoothingEnabled = true; x.drawImage(base, 0, 0, big.width, big.height);
    x.imageSmoothingEnabled = false; layers.filter(l => l.z === 'front').forEach(l => x.drawImage(l.canvas, 0, 0));
    const out = document.createElement('canvas'); out.width = bw; out.height = bh;
    const o = out.getContext('2d'); o.imageSmoothingEnabled = true; o.imageSmoothingQuality = 'high'; o.drawImage(big, 0, 0, bw, bh);
    if (scene.textures.exists('herogear')) scene.textures.remove('herogear');
    scene.textures.addCanvas('herogear', out);
    return 'herogear';
  }
  function create(){
    sc = this; makeTextures(this);
    const cam = this.cameras.main;
    // arena: floor + walls, world/physics/camera bounds all agree
    const W = ARENA.w, H = ARENA.h, wl = ARENA.wall;
    R.bg = this.add.tileSprite(0, 0, W, H, 'tile').setOrigin(0).setDepth(-1000);
    const wallG = this.add.graphics().setDepth(-900);
    wallG.fillStyle(0x07041a, 1); wallG.fillRect(0, 0, W, wl); wallG.fillRect(0, H-wl, W, wl); wallG.fillRect(0, 0, wl, H); wallG.fillRect(W-wl, 0, wl, H);
    wallG.lineStyle(4, 0x7b4bff, .9); wallG.strokeRect(wl, wl, W-2*wl, H-2*wl);
    wallG.lineStyle(14, 0x7b4bff, .12); wallG.strokeRect(wl+7, wl+7, W-2*wl-14, H-2*wl-14);
    R.bounds = {x:wl, y:wl+4, w:W-2*wl, h:H-2*wl-4};
    this.physics.world.setBounds(R.bounds.x, R.bounds.y, R.bounds.w, R.bounds.h);
    // the camera may scroll a little past the arena so the HUD (top) and ability buttons (bottom) never sit on
    // top of a character who is standing at a wall. The top pad is measured from the real HUD (notches included).
    const hud = el.root && el.root.querySelector('.g-hud');
    const padTop = Math.round((hud ? hud.getBoundingClientRect().bottom : 60) + 70), padBottom = 100;
    cam.setBounds(0, -padTop, W, H + padTop + padBottom);
    // player
    R.heroKey = composePlayerTexture(this);
    const pl = this.physics.add.sprite(W/2, H/2, R.heroKey);
    pl.setScale(66/pl.height); pl.setOrigin(.5, .9);
    pl.body.setSize(pl.width*.7, pl.height*.3).setOffset(pl.width*.15, pl.height*.62);
    pl.setCollideWorldBounds(true);
    R.player = pl;
    R.shadow = this.add.image(0, 0, 'shadow').setDepth(70);
    if (opts.aura) {
      R.aura = this.add.image(0,0,'ring').setBlendMode('ADD').setTint(opts.aura).setAlpha(.35).setScale(.55);
      this.tweens.add({targets:R.aura, scale:{from:.5, to:.62}, alpha:{from:.25, to:.45}, yoyo:true, repeat:-1, duration:700});
      R.auraFx = this.add.particles(0, 0, 'spark', {follow:pl, followOffset:{x:0,y:-26}, speed:{min:10,max:40}, lifespan:700, scale:{start:.8,end:0}, alpha:{start:.9,end:0}, frequency:90, tint:opts.aura, blendMode:'ADD'});
    }
    cam.startFollow(pl, true, .15, .15);
    cam.centerOn(pl.x, pl.y);
    // groups
    R.enemies  = this.physics.add.group({maxSize:220, collideWorldBounds:true});
    R.bullets  = this.physics.add.group({maxSize:160});
    R.ebullets = this.physics.add.group({maxSize:120});
    R.missiles = this.physics.add.group({maxSize:48});
    R.orbs = []; R.hearts = []; R.blades = []; R.allies = []; R.texts = [];
    this.physics.add.overlap(R.bullets, R.enemies, (b, e) => onBulletHit(b, e));
    this.physics.add.overlap(R.missiles, R.enemies, (m, e) => { if (!m.active || !e.active) return; hitEnemy(e, m.dmg, {kb:60, from:m, spell:true}); m.disableBody(true,true); });
    this.physics.add.overlap(pl, R.enemies, (p, e) => { if (e.active) hurtPlayer(e.dmg); });
    this.physics.add.overlap(pl, R.ebullets, (p, b) => { if (!b.active) return; b.disableBody(true,true); hurtPlayer(b.dmg); });
    rebuildAllies(); rebuildBlades();
    buildAbilityButtons();
    banner(`GATE ${opts.gate}`, 'Survive the waves. Defeat the Gatekeeper.');
    R.started = this.time.now;
  }

  function update(time, delta){
    if (!R || R.over) return;
    const dt = Math.min(delta, 50) / 1000;
    R.t += dt;
    const pl = R.player;
    // input
    let mx = joy.x, my = joy.y;
    if (keys.a || keys.arrowleft) mx -= 1; if (keys.d || keys.arrowright) mx += 1;
    if (keys.w || keys.arrowup) my -= 1;   if (keys.s || keys.arrowdown) my += 1;
    const ml = Math.hypot(mx,my); if (ml > 1) { mx/=ml; my/=ml; }
    R.moveX = mx; R.moveY = my;
    if (R.dash && time < R.dash.until) pl.body.setVelocity(R.dash.vx, R.dash.vy);
    else { R.dash = null; pl.body.setVelocity(mx*P.speed, my*P.speed); }
    if (mx < -.1) pl.setFlipX(true); else if (mx > .1) pl.setFlipX(false);
    // walk bob
    const moving = ml > .1; pl.rotation = moving ? Math.sin(time/90)*.06 : 0;
    pl.setDepth(zOf(pl.y)); R.shadow.setPosition(pl.x, pl.y+2);
    if (R.aura) R.aura.setPosition(pl.x, pl.y-26).setDepth(zOf(pl.y)-1);
    pl.setAlpha(time < R.invuln && Math.floor(time/80)%2 ? .55 : 1);
    // regen
    if (R.hp < P.maxHp) R.hp = Math.min(P.maxHp, R.hp + P.regen*dt);
    // waves / boss / timeout
    const wave = Math.min(GATE_RUN.waves, Math.floor(R.t / GATE_RUN.waveSec) + 1);
    if (wave !== R.wave && !R.bossSpawned) { R.wave = wave; if (wave > 1) banner(`WAVE ${wave}`, wave >= 8 ? 'Elites incoming' : ''); }
    if (!R.bossSpawned && R.t >= GATE_RUN.bossAt) spawnBoss();
    if (R.t >= GATE_RUN.maxSec) return finish(false, 'The gate collapsed before the Gatekeeper fell.');
    spawnTick(dt);
    // auto attack
    if (time >= R.nextShot) { const bs = R.boss && R.boss.active && Phaser.Math.Distance.Between(pl.x, pl.y-20, R.boss.x, R.boss.y) < P.range ? R.boss : null;   // the boss gets priority
      const tgt = bs || nearest(pl.x, pl.y-20, P.range); if (tgt) { fire(tgt); R.nextShot = time + P.fireInt; } }
    // enemies
    forEnemies(e => {
      const dx = pl.x - e.x, dy = (pl.y-16) - e.y, d = Math.hypot(dx,dy) || 1;
      let sp = e.speed, vx, vy;
      if (e.def.ranged && d < 230) { vx = -dx/d*sp*.6; vy = -dy/d*sp*.6; if (time > e.nextShot) { e.nextShot = time + 2400; enemyShoot(e, dx/d, dy/d); } }
      else { vx = dx/d*sp; vy = dy/d*sp; }
      if (e.def.wobble) { const w = Math.sin(time/180 + e.seed)*sp*.8; vx += -dy/d*w; vy += dx/d*w; }
      if (e.kx || e.ky) { vx += e.kx; vy += e.ky; e.kx *= .86; e.ky *= .86; if (Math.abs(e.kx)+Math.abs(e.ky) < 4) e.kx = e.ky = 0; }
      e.body.setVelocity(vx, vy); e.setFlipX(dx < 0); e.setDepth(zOf(e.y));
      if (d > 1400) e.disableBody(true, true);   // too far behind: recycle
    });
    updateBoss(time, dt);
    // projectiles
    R.bullets.children.iterate(b => { if (b && b.active && (b.life -= delta) <= 0) b.disableBody(true,true); });
    R.ebullets.children.iterate(b => { if (b && b.active && (b.life -= delta) <= 0) b.disableBody(true,true); });
    R.missiles.children.iterate(m => { if (!m || !m.active) return; if ((m.life -= delta) <= 0) return m.disableBody(true,true);
      const t = R.boss && R.boss.active ? R.boss : nearest(m.x, m.y, 600); if (t) { const a = Math.atan2(t.y-m.y, t.x-m.x); m.vx += Math.cos(a)*900*dt; m.vy += Math.sin(a)*900*dt; }
      const v = Math.hypot(m.vx, m.vy), mxv = 420; if (v > mxv) { m.vx = m.vx/v*mxv; m.vy = m.vy/v*mxv; }
      m.body.setVelocity(m.vx, m.vy);
      if (R.boss && R.boss.active && Phaser.Math.Distance.Between(m.x,m.y,R.boss.x,R.boss.y) < 46) { hitBoss(m.dmg); m.disableBody(true,true); } });
    // blades
    if (R.blades.length) { const n = R.blades.length; R.blades.forEach((b,i) => { const a = time/260 + i/n*Math.PI*2; b.setPosition(pl.x + Math.cos(a)*74, pl.y - 22 + Math.sin(a)*74); b.rotation = a*2; b.setDepth(zOf(b.y));
      forEnemies(e => { if (time < (e.bladeCd||0)) return; if (Math.abs(e.x-b.x) < 22 && Math.abs(e.y-b.y) < 22) { e.bladeCd = time + 420; hitEnemy(e, P.dmg*.6, {kb:80, from:pl}); } });
      if (R.boss && R.boss.active && time > (R.boss.bladeCd||0) && Phaser.Math.Distance.Between(b.x,b.y,R.boss.x,R.boss.y) < 52) { R.boss.bladeCd = time + 420; hitBoss(P.dmg*.6); } }); }
    // allies
    R.allies.forEach((a,i) => { const n = R.allies.length, ang = time/1400 + i/n*Math.PI*2, tx = pl.x + Math.cos(ang)*58, ty = pl.y - 40 + Math.sin(ang)*30;
      a.x += (tx-a.x)*.12; a.y += (ty-a.y)*.12; a.setDepth(zOf(a.y));
      if (time >= a.next) { const t = R.boss && R.boss.active && Phaser.Math.Distance.Between(a.x,a.y,R.boss.x,R.boss.y) < P.range ? R.boss : nearest(a.x, a.y, P.range*.9);
        if (t) { a.next = time + 1100; fire(t, a, true); } } });
    // pickups
    const pr = P.pickup;
    for (let i = R.orbs.length-1; i >= 0; i--) { const o = R.orbs[i], dx = pl.x-o.x, dy = (pl.y-20)-o.y, d = Math.hypot(dx,dy);
      if (d < pr || o.pull) { o.pull = true; const s = Math.max(260, 700 - d); o.x += dx/d*s*dt; o.y += dy/d*s*dt; }
      if (d < 18) { sfx.orb(); gainXp(o.val); o.destroy(); R.orbs.splice(i,1); } }
    for (let i = R.hearts.length-1; i >= 0; i--) { const h = R.hearts[i]; if (Phaser.Math.Distance.Between(pl.x, pl.y-20, h.x, h.y) < 30) { heal(P.maxHp*.2); sfx.heart(); floatText(h.x, h.y, '+HP', '#ff8fa3'); h.destroy(); R.hearts.splice(i,1); } }
    hud(time);
  }

  /* ---------- spawning ---------- */
  function scaleHp(){ return (1 + .30*(opts.gate-1)) * (1 + .12*(R.wave-1)); }
  function scaleDmg(){ return (1 + .15*(opts.gate-1)) * (1 + .06*(R.wave-1)); }
  function spawnTick(dt){
    R.spawnAcc += dt;
    let interval = Math.max(.3, 1.15 * Math.pow(.88, R.wave-1)) / (1 + .1*(opts.gate-1));
    if (R.bossSpawned) interval *= 4;
    while (R.spawnAcc >= interval) {
      R.spawnAcc -= interval;
      const batch = 1 + Math.floor((R.wave-1)/3);
      for (let i=0;i<batch;i++) spawnEnemy();
    }
  }
  /* A point inside the arena, just off-screen if possible, and at least minDist from the player. */
  function spawnPoint(minDist){
    const b = R.bounds, pl = R.player, cam = sc.cameras.main, m = 24;
    const rad = Math.hypot(cam.width, cam.height)/2/cam.zoom + 60;
    const inside = (x, y) => x > b.x+m && x < b.x+b.w-m && y > b.y+m && y < b.y+b.h-m;
    for (let i=0;i<12;i++) { const a = Math.random()*Math.PI*2, x = pl.x + Math.cos(a)*rad, y = pl.y + Math.sin(a)*rad; if (inside(x, y)) return {x, y}; }
    // the player is hugging a wall or corner: take any arena point that is far enough away
    for (let i=0;i<40;i++) { const x = rnd(b.x+m, b.x+b.w-m), y = rnd(b.y+m, b.y+b.h-m); if (Math.hypot(x-pl.x, y-pl.y) >= minDist) return {x, y}; }
    return {x: pl.x < b.x+b.w/2 ? b.x+b.w-m : b.x+m, y: pl.y < b.y+b.h/2 ? b.y+b.h-m : b.y+m};
  }
  function spawnEnemy(kind){
    if (R.enemies.countActive(true) >= 180) return;
    if (!kind) { const pool = Object.keys(GATE_ENEMIES).filter(k => GATE_ENEMIES[k].from <= R.wave); const w = pool.map(k => k==='brute' ? 1 : k==='hex' ? 2 : 4);
      let r = Math.random()*w.reduce((a,b)=>a+b,0); kind = pool[pool.length-1]; for (let i=0;i<pool.length;i++){ r -= w[i]; if (r <= 0){ kind = pool[i]; break; } } }
    const def = GATE_ENEMIES[kind], {x, y} = spawnPoint(260);
    const e = R.enemies.get(x, y, def.tex); if (!e) return;
    e.enableBody(true, x, y, true, true); e.setTexture(def.tex);
    e.body.setCollideWorldBounds(true);
    const elite = R.wave >= 7 && Math.random() < .08 + .02*(R.wave-7);
    e.def = def; e.kind = kind; e.elite = elite; e.seed = Math.random()*10;
    e.maxHp = e.hp = def.hp * scaleHp() * (elite ? 3 : 1); e.dmg = def.dmg * scaleDmg() * (elite ? 1.4 : 1);
    e.speed = def.speed * (1 + .03*(opts.gate-1)) * rnd(.9, 1.1); e.kx = e.ky = 0; e.nextShot = sc.time.now + rnd(800, 2000);
    e.setScale(elite ? 1.3 : 1); e.baseTint = elite ? 0xffd166 : null; if (elite) e.setTint(0xffd166); else e.clearTint();
    e.body.setCircle(def.r, e.width/2 - def.r, e.height/2 - def.r);
  }
  function spawnBoss(){
    R.bossSpawned = true; sfx.bossIn();
    const pl = R.player, sp = spawnPoint(380), b = sc.physics.add.sprite(sp.x, sp.y, 'boss').setDepth(zOf(sp.y));
    b.setCollideWorldBounds(true);
    b.maxHp = b.hp = 1200 * (1 + .4*(opts.gate-1)); b.dmg = 22 * (1 + .15*(opts.gate-1)); b.speed = 62 + 3*(opts.gate-1);
    b.body.setCircle(40, 15, 15); b.nextBurst = sc.time.now + 2500; b.nextCharge = sc.time.now + 6000; b.nextSummon = sc.time.now + 9000; b.state = 'chase';
    R.boss = b;
    sc.physics.add.overlap(R.player, b, () => { if (b.active) hurtPlayer(b.dmg); });
    el.gBoss.classList.add('on');
    banner('GATEKEEPER', 'The boss has appeared!'); sc.cameras.main.shake(300, .006);
  }
  function updateBoss(time){
    const b = R.boss; if (!b || !b.active) return;
    const pl = R.player, dx = pl.x - b.x, dy = (pl.y-20) - b.y, d = Math.hypot(dx,dy) || 1;
    if (b.state === 'chase') {
      b.body.setVelocity(dx/d*b.speed, dy/d*b.speed);
      if (time > b.nextBurst) { b.nextBurst = time + 3400; const n = 14 + Math.min(10, opts.gate*2), off = Math.random();
        for (let i=0;i<n;i++) { const a = (i+off)/n*Math.PI*2; shootFrom(b.x, b.y, Math.cos(a), Math.sin(a), 170, b.dmg*.6); } }
      if (time > b.nextCharge) { b.state = 'wind'; b.windUntil = time + 650; b.body.setVelocity(0,0); b.setTint(0xff6680); b.cdx = dx/d; b.cdy = dy/d; }
      if (time > b.nextSummon) { b.nextSummon = time + 12000; for (let i=0;i<5;i++) spawnEnemy(i%2 ? 'bat' : 'slime'); }
    } else if (b.state === 'wind') {
      if (time > b.windUntil) { b.state = 'charge'; b.chargeUntil = time + 600; b.clearTint(); }
    } else if (b.state === 'charge') {
      b.body.setVelocity(b.cdx*520, b.cdy*520);
      if (time > b.chargeUntil) { b.state = 'chase'; b.nextCharge = time + 6500; }
    }
    b.setFlipX(dx < 0); b.setDepth(zOf(b.y));
    if (time > (b.flashUntil||0) && b.state !== 'wind') b.clearTint();
  }
  function shootFrom(x, y, ux, uy, speed, dmg){
    const s = R.ebullets.get(x, y, 'ebolt'); if (!s) return;
    s.enableBody(true, x, y, true, true); s.setDepth(4500); s.body.setCircle(5, 2, 2);
    s.body.setVelocity(ux*speed, uy*speed); s.dmg = dmg; s.life = 4200;
  }
  function enemyShoot(e, ux, uy){ shootFrom(e.x, e.y, ux, uy, 190, e.dmg*1.2); }

  /* ---------- combat ---------- */
  function forEnemies(fn){ const list = R.enemies.getChildren(); for (let i=0;i<list.length;i++) if (list[i].active) fn(list[i]); }
  function nearest(x, y, range){
    let best = null, bd = range*range;
    forEnemies(e => { const d = (e.x-x)*(e.x-x) + (e.y-y)*(e.y-y); if (d < bd) { bd = d; best = e; } });
    if (R.boss && R.boss.active) { const d = (R.boss.x-x)**2 + (R.boss.y-y)**2; if (d < bd) best = R.boss; }
    return best;
  }
  function fire(t, src, ally){
    if (ally) sfx.shoot({vol:.45, rate:1.35}); else sfx.shoot();
    const sx = src ? src.x : R.player.x, sy = src ? src.y : R.player.y - 30;
    const base = Math.atan2(t.y - sy, t.x - sx), n = ally ? 1 : P.shots;
    for (let i=0;i<n;i++) {
      const a = base + (i - (n-1)/2)*.16 + (Math.random()-.5)*P.spread;
      const b = R.bullets.get(sx, sy, 'bolt'); if (!b) return;
      b.enableBody(true, sx, sy, true, true); b.setDepth(4000).setBlendMode('ADD').setScale(ally ? .8 : 1).setTint(ally ? 0xffd27a : 0xffffff);
      b.body.setCircle(5, 3, 3); b.body.setVelocity(Math.cos(a)*560, Math.sin(a)*560);
      b.life = 900; b.pierce = ally ? 0 : P.pierce; b.ally = !!ally; b.hitSet = null;
    }
  }
  function onBulletHit(b, e){
    if (!b.active || !e.active) return;
    if (b.hitSet && b.hitSet.has(e)) return;
    const crit = !b.ally && Math.random() < P.crit, dmg = P.dmg * (b.ally ? .45 : 1) * (crit ? 2 : 1);
    hitEnemy(e, dmg, {crit, kb:P.knock, from:b});
    if (b.pierce > 0) { b.pierce--; (b.hitSet = b.hitSet || new Set()).add(e); } else b.disableBody(true,true);
  }
  // boss is a separate body: bullets check it manually
  function bulletsVsBoss(){
    const bs = R.boss; if (!bs || !bs.active) return;
    R.bullets.children.iterate(b => { if (!b || !b.active) return; if (Phaser.Math.Distance.Between(b.x,b.y,bs.x,bs.y) < 44) {
      const crit = !b.ally && Math.random() < P.crit; hitBoss(P.dmg*(b.ally?.45:1)*(crit?2:1), crit); b.disableBody(true,true); } });
  }
  function hitEnemy(e, dmg, o={}){
    e.hp -= dmg;
    if (o.crit) sfx.crit(); else if (e.hp > 0) sfx.ehit();
    if (o.from && o.kb) { const a = Math.atan2(e.y - o.from.y, e.x - o.from.x), k = o.kb * (e.kind==='brute' ? .4 : 1) * (e.elite ? .6 : 1); e.kx += Math.cos(a)*k; e.ky += Math.sin(a)*k; }
    e.setTintFill(0xffffff); sc.time.delayedCall(60, () => { if (e.active) { e.clearTint(); if (e.baseTint) e.setTint(e.baseTint); } });
    if (o.crit || o.spell || dmg >= 40) floatText(e.x, e.y-14, Math.round(dmg), o.crit ? '#ffd166' : o.spell ? '#c9a9ff' : '#ffffff', o.crit);
    if (e.hp <= 0) killEnemy(e);
  }
  function hitBoss(dmg, crit){
    const b = R.boss; if (!b || !b.active) return;
    b.hp -= dmg; R.bossDmg += dmg;
    if (crit) sfx.crit(); else sfx.ehit({vol:1.2, rate:.7});
    b.setTintFill(0xffffff); b.flashUntil = sc.time.now + 60;
    floatText(b.x + rnd(-20,20), b.y - 50, Math.round(dmg), crit ? '#ffd166' : '#ffffff', crit);
    if (b.hp <= 0) { sfx.bossDie(); b.disableBody(true, true); burst(b.x, b.y, 0xffc94d, 40); sc.cameras.main.shake(500, .01); R.kills++; finish(true, 'The Gatekeeper has fallen!'); }
  }
  function killEnemy(e){
    R.kills++; sfx.edie();
    burst(e.x, e.y, e.kind==='slime' ? 0x3ddc63 : e.kind==='bat' ? 0x7b4bc4 : e.kind==='hex' ? 0xc77dff : 0xc0392b, 6);
    const o = sc.add.image(e.x, e.y, 'orb').setDepth(50); o.val = e.def.xp * (e.elite ? 4 : 1); R.orbs.push(o);
    if (R.orbs.length > 120) { const old = R.orbs.shift(); gainXp(old.val); old.destroy(); }   // cap clutter: oldest orbs auto-collect
    if (Math.random() < .015 + (e.elite ? .2 : 0)) { const h = sc.add.image(e.x+8, e.y, 'heart').setDepth(50); R.hearts.push(h); }
    e.disableBody(true, true);
  }
  function burst(x, y, color, n){
    const p = sc.add.particles(x, y, 'spark', {speed:{min:40,max:160}, lifespan:380, scale:{start:.9,end:0}, tint:color, emitting:false, blendMode:'ADD'});
    p.setDepth(5000); p.explode(n); sc.time.delayedCall(500, () => p.destroy());
  }
  function floatText(x, y, txt, color, big){
    let t = R.texts.find(t => !t.visible);
    if (!t) { if (R.texts.length >= 40) t = R.texts.shift(); else t = sc.add.text(0,0,'',{fontFamily:'Rajdhani, system-ui, sans-serif', fontStyle:'bold', stroke:'#000', strokeThickness:3}).setOrigin(.5); R.texts.push(t); }
    sc.tweens.killTweensOf(t);
    t.setText(String(txt)).setPosition(x, y).setColor(color).setFontSize(big ? 20 : 14).setDepth(6000).setAlpha(1).setVisible(true);
    sc.tweens.add({targets:t, y:y-28, alpha:0, duration:650, onComplete:()=>t.setVisible(false)});
  }
  function hurtPlayer(dmg){
    const t = sc.time.now; if (t < R.invuln || R.over) return;
    if (Math.random() < P.dodge) { R.invuln = t + 300; sfx.dodge(); floatText(R.player.x, R.player.y-70, 'DODGE', '#2ee6d6'); return; }
    R.hp -= dmg; R.invuln = t + 500; R.dmgTaken += dmg; sfx.phurt();
    R.player.setTint(0xff6680); sc.time.delayedCall(120, () => R && R.player.clearTint());
    sc.cameras.main.shake(90, .003);
    if (R.hp <= 0) { R.hp = 0; finish(false, 'You were defeated.'); }
  }
  function heal(n){ R.hp = Math.min(P.maxHp, R.hp + n); }
  function gainXp(v){
    R.xp += v;
    while (R.xp >= R.need) { R.xp -= R.need; R.lvl++; sfx.glevel(); R.need = 4 + R.lvl*3; R.pendingPicks++; }
    if (R.pendingPicks && !R.picking) offerUpgrade();
  }
  function offerUpgrade(){
    const pool = GATE_UPGRADES.filter(u => (R.picks[u.id]||0) < u.max);
    if (!pool.length) { R.pendingPicks = 0; return; }
    const choice = Phaser.Utils.Array.Shuffle(pool.slice()).slice(0, 3);
    R.picking = true; sc.scene.pause();
    el.gModal.innerHTML = `<div class="g-card"><h3>LEVEL ${R.lvl}</h3><p>Choose an upgrade for this run</p><div class="g-ups">${choice.map(u =>
      `<button class="g-up" data-up="${u.id}"><span>${u.icon}</span><b>${u.name}</b><small>${u.desc}</small>${R.picks[u.id] ? `<em>${R.picks[u.id]}/${u.max}</em>` : ''}</button>`).join('')}</div></div>`;
    el.gModal.classList.add('on');
    el.gModal.querySelectorAll('[data-up]').forEach(b => b.onclick = () => {
      const u = GATE_UPGRADES.find(x => x.id === b.dataset.up); R.picks[u.id] = (R.picks[u.id]||0) + 1; u.apply(P, api);
      el.gModal.classList.remove('on'); el.gModal.innerHTML = ''; R.picking = false; R.pendingPicks--;
      if (sc) sc.scene.resume();
      if (R.pendingPicks > 0) setTimeout(offerUpgrade, 120);
    });
  }
  function rebuildAllies(){
    R.allies.forEach(a => a.destroy()); R.allies = [];
    for (let i=0;i<P.allies;i++) { const a = sc.add.image(R.player.x, R.player.y, 'ally'); a.next = 0; R.allies.push(a);
      sc.tweens.add({targets:a, scale:{from:.9,to:1.1}, yoyo:true, repeat:-1, duration:500 + i*60}); }
  }
  function rebuildBlades(){
    R.blades.forEach(b => b.destroy()); R.blades = [];
    for (let i=0;i<P.blades;i++) R.blades.push(sc.add.image(0,0,'blade').setBlendMode('ADD'));
  }
  const api = {heal, rebuildAllies, rebuildBlades};

  /* ---------- HUD ---------- */
  function fmt(s){ s = Math.floor(s); return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`; }
  function hud(time){
    bulletsVsBoss();
    el.gHp.style.width = (R.hp/P.maxHp*100)+'%'; el.gHpT.textContent = `${Math.ceil(R.hp)} / ${Math.round(P.maxHp)}`;
    el.gXp.style.width = (R.xp/R.need*100)+'%'; el.gLv.textContent = `Lv ${R.lvl}`;
    el.gTime.textContent = fmt(R.t);
    el.gWave.textContent = R.bossSpawned ? `BOSS · ${fmt(GATE_RUN.maxSec - R.t)} left` : `WAVE ${R.wave}/${GATE_RUN.waves} · boss ${fmt(GATE_RUN.bossAt - R.t)}`;
    if (R.boss && R.boss.active) el.gBossHp.style.width = Math.max(0, R.boss.hp/R.boss.maxHp*100)+'%';
    for (const id in R.abil) { const a = R.abil[id], left = Math.max(0, a.ready - time), pct = a.total ? left/a.total : 0;
      a.btn.style.setProperty('--cd', pct); a.btn.classList.toggle('cool', left > 0); }
  }
  function banner(title, sub){
    el.gBanner.innerHTML = `<b>${title}</b>${sub ? `<span>${sub}</span>` : ''}`;
    el.gBanner.classList.remove('on'); void el.gBanner.offsetWidth; el.gBanner.classList.add('on');
  }

  /* ---------- pause / end ---------- */
  function pause(on){
    if (!R || R.over || R.picking) return;
    R.paused = on;
    if (on) { sc.scene.pause();
      el.gModal.innerHTML = `<div class="g-card"><h3>PAUSED</h3><p>Gate ${opts.gate} · ${fmt(R.t)} · ${R.kills} kills</p>
        <div class="g-keys">Move: joystick / WASD · Abilities: buttons or Q, E, Space</div>
        <div class="g-btns"><button class="btn" id="gResume">Resume</button><button class="btn danger" id="gQuit">Give up</button></div>
        <div class="g-btns"><button class="btn ghost" id="gSnd">${AUDIO.muted ? '🔇 Sound off' : '🔊 Sound on'}</button></div></div>`;
      el.gModal.classList.add('on');
      document.getElementById('gSnd').onclick = e => { AUDIO.toggleMute(); e.currentTarget.textContent = AUDIO.muted ? '🔇 Sound off' : '🔊 Sound on'; };
      document.getElementById('gResume').onclick = () => pause(false);
      document.getElementById('gQuit').onclick = () => { R.paused = false; el.gModal.classList.remove('on'); finish(false, 'You retreated from the gate.'); };
    } else { el.gModal.classList.remove('on'); el.gModal.innerHTML = ''; sc.scene.resume(); }
  }
  function finish(win, msg){
    if (R.over) return; R.over = true;
    if (win) setTimeout(() => sfx.win(), 900); else sfx.lose();
    const result = {win, msg, gate:opts.gate, wave:R.bossSpawned ? GATE_RUN.waves : R.wave, bossReached:R.bossSpawned,
      bossPct: R.boss ? Math.min(1, R.bossDmg / R.boss.maxHp) : 0, kills:R.kills, time:Math.round(R.t), level:R.lvl};
    if (sc) { sc.physics.pause(); sc.time.delayedCall(win ? 900 : 500, () => sc && sc.scene.pause()); }
    let rewards = {gold:0, loot:null};
    try { rewards = opts.onEnd(result) || rewards; } catch(e){ console.error(e); }
    setTimeout(() => {
      if (!el.gModal) return;
      el.gModal.innerHTML = `<div class="g-card result ${win?'win':'lose'}">
        <h3>${win ? 'GATE CLEARED' : 'RUN OVER'}</h3><p>${msg}</p>
        <div class="g-stats"><div><b>${fmt(result.time)}</b><span>Time</span></div><div><b>${result.bossReached ? 'Boss' : result.wave}</b><span>Reached</span></div>
          <div><b>${result.kills}</b><span>Kills</span></div><div><b>${result.level}</b><span>Run level</span></div></div>
        <div class="g-loot"><div class="g-gold">🪙 +${rewards.gold} gold</div>
          ${rewards.loot ? `<div class="g-item" style="--tc:${rewards.loot.color}">${rewards.loot.icon} <b>${rewards.loot.name}</b><span>${rewards.loot.tier}</span></div>` : ''}
          ${rewards.note ? `<div class="g-note">${rewards.note}</div>` : ''}</div>
        <div class="g-btns"><button class="btn" id="gDone">Return</button></div></div>`;
      el.gModal.classList.add('on');
      document.getElementById('gDone').onclick = () => { const cb = opts.onClose; teardown(); if (cb) cb(); };
    }, win ? 1100 : 700);
  }

  /* ---------- start ---------- */
  async function start(o){
    if (game) return;
    opts = o;
    P = derive(o.T, o.unlocks);
    R = {t:0, wave:1, hp:P.maxHp, xp:0, lvl:1, need:7, pendingPicks:0, picks:{}, picking:false, paused:false, over:false,
      kills:0, dmgTaken:0, bossDmg:0, invuln:0, nextShot:0, spawnAcc:0, moveX:0, moveY:0, bossSpawned:false, boss:null, abil:{}};
    buildDom();
    try { await loadPhaser(); } catch(e) { el.gModal.innerHTML = `<div class="g-card"><h3>Couldn't load the game engine</h3><p>Check your connection once so it can be saved for offline play.</p><div class="g-btns"><button class="btn" id="gDone">Back</button></div></div>`; el.gModal.classList.add('on'); document.getElementById('gDone').onclick = teardown; return false; }
    game = new Phaser.Game({
      type: Phaser.AUTO, parent: 'gCanvas', backgroundColor: '#0b0618',
      scale: {mode: Phaser.Scale.RESIZE, width: '100%', height: '100%'},
      physics: {default: 'arcade', arcade: {debug: false}},
      fps: {target: 60}, input: {keyboard: false},
      scene: {preload, create, update},
    });
    return true;
  }
  return {start, describe, derive, abilities:ABILITIES, _debug:() => ({R, P, sc, joy})};
})();
