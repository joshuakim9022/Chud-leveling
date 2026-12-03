/* CHUD Leveling: procedural sound effects. No audio files: every sound is synthesised from a small
   parameter set (jsfxr-style) into an AudioBuffer the first time it plays, then cached.

   sfx.<id>(opts?)   play a sound. opts: {vol, rate} multipliers.
   AUDIO.setVol(0..1), AUDIO.setMuted(bool), AUDIO.toggleMute(), AUDIO.vol, AUDIO.muted
   Settings persist in localStorage ('chud.audio'). Mobile autoplay: the context is created/resumed on
   the first tap (and re-resumed on later taps if the OS suspended it).

   A sound def: {w, f, f2, d, v, ...} or {parts:[{t, ...}]} to layer/sequence several.
     w: 'sq' | 'saw' | 'tri' | 'sine' | 'noise'   f/f2: start/end Hz (exponential slide)   d: seconds
     v: volume   duty/dutyEnd: square pulse width   vib:[Hz, depth]   arp:[at 0..1, freq multiplier]
     lp: lowpass 0..1 (lower = darker)   tail: decay curve   t: start offset inside a layered sound
   Playback controls: vary (± pitch randomness), gap (min ms between plays), max (simultaneous
   voices of this sound), pri (1 = ignore the global voice cap), combo (rising pitch on rapid repeats). */

const AUDIO = (() => {
  const SR = 22050, KEY = 'chud.audio', MAX_VOICES = 10;
  let ctx = null, master = null, vol = 0.6, muted = false, hadSaved = false;
  const cache = {}, st = {};
  let voices = 0, comboAt = 0, comboN = 0;

  /* ---- the sounds ---- */
  const seq = (freqs, step, o) => freqs.map((f, i) => ({t: i*step, f, ...o}));
  const DEFS = {
    /* app */
    tap:    {w:'sq', f:880, f2:640, d:.04, v:.14, duty:.4, vary:.05, gap:25, max:3},
    done:   {parts:[{w:'sq',f:660,d:.07,v:.26,duty:.5},{t:.06,w:'sq',f:990,d:.13,v:.26,duty:.5}], vary:.03, max:3},
    undo:   {w:'sq', f:520, f2:300, d:.14, v:.24, duty:.5, max:2},
    hurt:   {parts:[{w:'saw',f:220,f2:90,d:.22,v:.36,lp:.5},{w:'noise',f:6000,d:.14,v:.18,lp:.4}], vary:.05, gap:80, max:2},
    level:  {parts:seq([523,659,784,1047,1319], .085, {w:'sq',d:.17,v:.26,duty:.25}), pri:1},
    stat:   {parts:[{w:'sq',f:700,d:.06,v:.22,duty:.5},{t:.05,w:'tri',f:1400,f2:1900,d:.13,v:.3}], vary:.03, max:3},
    buy:    {parts:[{w:'sq',f:988,d:.06,v:.26,duty:.5},{t:.06,w:'sq',f:1319,d:.2,v:.26,duty:.5,tail:3}], max:2},
    equip:  {parts:[{w:'noise',f:3500,d:.05,v:.3,lp:.7},{t:.02,w:'tri',f:1250,f2:850,d:.1,v:.32},{t:.05,w:'sq',f:300,f2:190,d:.1,v:.2,duty:.3}], vary:.05, max:2},
    ach:    {parts:seq([784,988,1175], .09, {w:'tri',d:.2,v:.36}), max:2},
    unlock: {parts:[...seq([392,523,659,784,1047,1319,1568], .075, {w:'sq',d:.22,v:.22,duty:.375,tail:2.5}),
                    {t:.5,w:'tri',f:2093,f2:2637,d:.5,v:.22,vib:[9,.02]}], pri:1},
    /* gate */
    shoot:  {w:'sq', f:1100, f2:380, d:.07, v:.13, duty:.3, vary:.12, gap:70, max:3},
    ehit:   {parts:[{w:'noise',f:2400,d:.05,v:.2,lp:.55},{w:'sq',f:240,f2:150,d:.04,v:.1,duty:.5}], vary:.15, gap:45, max:3},
    edie:   {parts:[{w:'noise',f:1800,f2:300,d:.14,v:.28,lp:.4},{w:'sq',f:320,f2:90,d:.12,v:.2,duty:.5}], vary:.12, gap:55, max:3},
    crit:   {parts:[{w:'sq',f:1500,f2:2500,d:.06,v:.26,duty:.25},{t:.03,w:'noise',f:5000,d:.1,v:.22,lp:.8}], vary:.05, gap:60, max:2},
    phurt:  {parts:[{w:'saw',f:260,f2:70,d:.2,v:.4,lp:.45},{w:'noise',f:3000,d:.12,v:.26,lp:.35}], vary:.05, gap:150, max:2, pri:1},
    dodge:  {w:'sine', f:900, f2:1600, d:.12, v:.2, gap:100, max:1},
    orb:    {w:'sq', f:1050, f2:1450, d:.06, v:.12, duty:.25, gap:35, max:3, combo:true},
    heart:  {parts:[{w:'tri',f:600,d:.08,v:.3},{t:.07,w:'tri',f:900,d:.13,v:.3}], max:2},
    glevel: {parts:seq([392,523,659,784], .06, {w:'sq',d:.13,v:.2,duty:.25}), pri:1},
    dash:   {parts:[{w:'noise',f:2600,f2:900,d:.22,v:.28,lp:.25},{w:'saw',f:300,f2:900,d:.2,v:.1,lp:.4}], vary:.04, gap:100, max:1},
    spell:  {parts:[{w:'sine',f:150,f2:40,d:.42,v:.5},{w:'noise',f:2400,f2:200,d:.36,v:.32,lp:.2},{w:'sq',f:660,f2:220,d:.2,v:.1,duty:.5}], max:2, pri:1},
    arcane: {parts:[{w:'sine',f:500,f2:1400,d:.3,v:.24,vib:[18,.04]},{t:.04,w:'tri',f:700,f2:1700,d:.26,v:.2}], max:2},
    bossIn: {parts:[{w:'saw',f:90,f2:55,d:.9,v:.4,lp:.2,vib:[7,.05],tail:1.2},{t:.15,w:'sq',f:70,f2:48,d:.8,v:.26,duty:.5,tail:1.5},{w:'noise',f:800,d:.7,v:.18,lp:.12}], pri:1},
    bossDie:{parts:[{w:'noise',f:2800,f2:80,d:1.1,v:.42,lp:.3,tail:1.4},{w:'saw',f:260,f2:30,d:1.0,v:.36,lp:.3,tail:1.5},{t:.55,w:'sq',f:392,f2:784,d:.4,v:.16,duty:.25}], pri:1},
    win:    {parts:[...seq([523,659,784,1047], .11, {w:'sq',d:.2,v:.24,duty:.25}), {t:.5,w:'sq',f:1319,d:.7,v:.24,duty:.25,tail:1.6},
                    {t:.5,w:'tri',f:659,d:.7,v:.3,tail:1.6}, {t:.5,w:'tri',f:784,d:.7,v:.26,tail:1.6}], pri:1},
    lose:   {parts:seq([392,330,262,196], .2, {w:'tri',d:.34,v:.4,tail:1.6}), pri:1},
    /* siege */
    tBuild:  {parts:[{w:'noise',f:900,f2:200,d:.12,v:.32,lp:.35},{w:'sq',f:160,f2:90,d:.12,v:.2,duty:.5},{t:.1,w:'tri',f:880,d:.1,v:.24},{t:.17,w:'tri',f:1320,d:.16,v:.24}], max:2},
    tUpgrade:{parts:[...seq([523,784,1047,1568], .055, {w:'sq',d:.1,v:.18,duty:.25}), {t:.22,w:'tri',f:2093,f2:2637,d:.3,v:.16,vib:[10,.02]}], max:2},
    tSell:   {parts:[{w:'sq',f:1319,d:.06,v:.2,duty:.5},{t:.06,w:'sq',f:988,d:.06,v:.2,duty:.5},{t:.12,w:'sq',f:784,d:.14,v:.2,duty:.5,tail:3}], max:2},
    tBlade:  {parts:[{w:'noise',f:7000,f2:2500,d:.07,v:.12,lp:.6},{w:'sine',f:1400,f2:700,d:.05,v:.05}], vary:.15, gap:60, max:2},
    tSword:  {parts:[{w:'noise',f:3200,f2:700,d:.12,v:.16,lp:.4},{t:.05,w:'sq',f:620,f2:480,d:.07,v:.07,duty:.2}], vary:.08, gap:90, max:2},
    tLeak:   {parts:[{w:'saw',f:180,f2:110,d:.28,v:.32,lp:.35},{w:'sq',f:90,d:.24,v:.16,duty:.5}], gap:180, max:2, pri:1},
    tWave:   {parts:[{w:'saw',f:220,f2:233,d:.5,v:.22,lp:.25,vib:[5,.01]},{t:.05,w:'saw',f:330,f2:349,d:.55,v:.16,lp:.25,tail:1.4}], pri:1},
    tFreeze: {parts:[{w:'sine',f:2400,f2:900,d:.4,v:.18,vib:[22,.05]},{w:'noise',f:9000,f2:4000,d:.35,v:.1,lp:.7}], max:1},
    tBurst:  {parts:[{w:'sine',f:300,f2:1200,d:.35,v:.24},{t:.05,w:'tri',f:1568,f2:2093,d:.45,v:.18,tail:1.5},{w:'noise',f:3000,f2:600,d:.4,v:.14,lp:.3}], max:1, pri:1},
    tWaveSw: {parts:[{w:'noise',f:2400,f2:300,d:.6,v:.3,lp:.25,tail:1.2},{w:'saw',f:140,f2:60,d:.5,v:.18,lp:.3}], max:1, pri:1},
    // tower upgrades (Shadow Blades / Sword Knight paths)
    tArise:  {parts:[{w:'sine',f:110,f2:330,d:.42,v:.2,vib:[9,.04]},{w:'noise',f:600,f2:2600,d:.36,v:.1,lp:.25},{t:.12,w:'tri',f:440,f2:660,d:.3,v:.08,vib:[14,.03]}], vary:.08, gap:140, max:2},
    tShadeDie:{parts:[{w:'noise',f:2200,f2:300,d:.32,v:.1,lp:.3,tail:1.4},{w:'sine',f:420,f2:140,d:.3,v:.07}], vary:.1, gap:120, max:2},
    tPull:   {parts:[{w:'sine',f:900,f2:180,d:.22,v:.16},{w:'sq',f:300,f2:120,d:.18,v:.06,duty:.3},{w:'noise',f:1500,f2:400,d:.16,v:.06,lp:.4}], vary:.08, gap:110, max:2},
    tSlam:   {parts:[{w:'sine',f:140,f2:45,d:.3,v:.32},{w:'noise',f:900,f2:150,d:.24,v:.16,lp:.25},{t:.02,w:'sq',f:220,f2:110,d:.1,v:.06,duty:.5}], vary:.06, gap:160, max:2},
    tCrush:  {parts:[{w:'sine',f:120,f2:32,d:.7,v:.5,tail:1.3},{w:'noise',f:1800,f2:90,d:.6,v:.28,lp:.22,tail:1.3},{t:.05,w:'saw',f:240,f2:60,d:.45,v:.12,lp:.3},{t:.1,w:'sine',f:1200,f2:300,d:.3,v:.06,vib:[20,.04]}], max:1, pri:1},
    tBlitz:  {parts:[{w:'noise',f:8000,f2:3000,d:.06,v:.14,lp:.7},{w:'sq',f:1800,f2:2600,d:.05,v:.06,duty:.25}], vary:.12, gap:70, max:3},
    tMarshal:{parts:[{w:'saw',f:110,d:.8,v:.14,lp:.2,vib:[5,.01],tail:1.4},{w:'saw',f:165,d:.8,v:.1,lp:.2,vib:[5,.01],tail:1.4},{w:'saw',f:220,f2:233,d:.8,v:.08,lp:.22,tail:1.4},{t:.1,w:'noise',f:500,f2:2400,d:.5,v:.08,lp:.2}], max:1, pri:1},
    tAegis:  {parts:[{w:'tri',f:784,d:.4,v:.16,tail:1.5},{t:.05,w:'tri',f:1175,d:.45,v:.14,tail:1.5},{t:.1,w:'sine',f:1568,f2:1760,d:.5,v:.1,vib:[8,.02],tail:1.6},{w:'noise',f:5000,d:.2,v:.05,lp:.6}], max:1, pri:1},
    tRadiance:{parts:[{w:'sine',f:400,f2:1600,d:.25,v:.2},{t:.08,w:'tri',f:1047,d:.6,v:.16,tail:1.6},{t:.08,w:'tri',f:1319,d:.6,v:.13,tail:1.6},{t:.08,w:'tri',f:1568,d:.6,v:.11,tail:1.6},{w:'noise',f:9000,f2:5000,d:.5,v:.06,lp:.8}], max:1, pri:1},
    tSoldier:{parts:[{w:'noise',f:1200,f2:300,d:.16,v:.18,lp:.3},{w:'sine',f:300,f2:120,d:.16,v:.14}], vary:.1, gap:120, max:2},
  };

  /* ---- synthesis ---- */
  function gen(def){
    const parts = def.parts || [def];
    let len = 0; for (const p of parts) len = Math.max(len, (p.t || 0) + p.d);
    const out = new Float32Array(Math.ceil(len*SR) + 1);
    for (const p of parts) {
      const off = Math.floor((p.t || 0)*SR), m = Math.floor(p.d*SR), f2 = p.f2 || p.f;
      const d0 = p.duty == null ? .5 : p.duty, d1 = p.dutyEnd == null ? d0 : p.dutyEnd;
      const at = p.a == null ? .003 : p.a, tail = p.tail == null ? 2 : p.tail;
      let ph = 0, lpv = 0, nz = 0, lastFloor = 0;
      for (let i = 0; i < m; i++) {
        const u = i/m;
        let f = p.f * Math.pow(f2/p.f, u);
        if (p.vib) f *= 1 + Math.sin(2*Math.PI*p.vib[0]*i/SR)*p.vib[1];
        if (p.arp && u >= p.arp[0]) f *= p.arp[1];
        ph += f/SR;
        let s;
        switch (p.w) {
          case 'sq':   s = (ph % 1) < d0 + (d1-d0)*u ? 1 : -1; break;
          case 'saw':  s = 2*(ph % 1) - 1; break;
          case 'tri':  s = 4*Math.abs((ph % 1) - .5) - 1; break;
          case 'sine': s = Math.sin(2*Math.PI*ph); break;
          default:     { const fl = Math.floor(ph); if (fl !== lastFloor) { lastFloor = fl; nz = Math.random()*2 - 1; } s = nz; }
        }
        if (p.lp != null) { lpv += (s - lpv)*p.lp; s = lpv; }
        const t = i/SR, env = t < at ? t/at : Math.pow(Math.max(0, 1 - (t-at)/(p.d-at)), tail);
        out[off + i] += s*env*(p.v == null ? .5 : p.v);
      }
    }
    for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i]));
    for (let i = 0; i < 64 && i < out.length; i++) out[out.length - 1 - i] *= i/64;   // no click at the end
    return out;
  }

  /* ---- context / unlock ---- */
  function ensure(){
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      const comp = ctx.createDynamicsCompressor();      // keeps stacked sounds from clipping
      master.connect(comp); comp.connect(ctx.destination);
      applyGain(true);
    } catch (e) { ctx = null; }
    return ctx;
  }
  function applyGain(now){
    if (!master) return;
    const g = muted ? 0 : vol*vol;                       // squared: slider feels even to the ear
    if (now) master.gain.value = g; else master.gain.setTargetAtTime(g, ctx.currentTime, .015);
  }
  function unlock(){
    const c = ensure(); if (!c) return;
    if (c.state !== 'running') { try { c.resume(); } catch (e) {} }
    try { const s = c.createBufferSource(); s.buffer = c.createBuffer(1, 1, SR); s.connect(c.destination); s.start(0); } catch (e) {}   // iOS wants a sound started inside the gesture
  }
  // first tap/key unlocks audio; keep listening so a later OS suspend (backgrounding) recovers on the next tap
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach(ev => window.addEventListener(ev, unlock, {capture:true, passive:true}));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx && ctx.state !== 'running') { try { ctx.resume(); } catch (e) {} } });

  /* ---- playback ---- */
  function play(id, o){
    o = o || {};
    if (muted || vol <= 0) return;
    const def = DEFS[id]; if (!def) return;
    const c = ensure(); if (!c) return;
    if (c.state !== 'running') { try { c.resume(); } catch (e) {} return; }       // not unlocked yet: drop, don't queue a burst
    const now = performance.now(), s = st[id] || (st[id] = {last:-1e9, active:0});
    if (now - s.last < (def.gap || 0)) return;
    if (s.active >= (def.max || 4)) return;
    if (!def.pri && voices >= MAX_VOICES) return;
    s.last = now;
    let rate = o.rate || 1;
    if (def.vary) rate *= 1 + (Math.random()*2 - 1)*def.vary;
    if (def.combo) { comboN = now - comboAt < 320 ? Math.min(comboN + 1, 6) : 0; comboAt = now; rate *= Math.pow(2, comboN*2/12); }
    let buf = cache[id];
    if (!buf) { const data = gen(def); buf = cache[id] = c.createBuffer(1, data.length, SR); buf.copyToChannel(data, 0); }
    const src = c.createBufferSource(), g = c.createGain();
    src.buffer = buf; src.playbackRate.value = rate; g.gain.value = o.vol == null ? 1 : o.vol;
    src.connect(g); g.connect(master);
    s.active++; voices++;
    src.onended = () => { s.active--; voices--; try { g.disconnect(); } catch (e) {} };
    src.start();
  }

  /* ---- settings ---- */
  function save(){ try { localStorage.setItem(KEY, JSON.stringify({vol, mute:muted})); } catch (e) {} }
  (function load(){
    try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j) { hadSaved = true; if (typeof j.vol === 'number') vol = Math.max(0, Math.min(1, j.vol)); muted = !!j.mute; } } catch (e) {}
  })();

  const sfx = {};
  Object.keys(DEFS).forEach(id => { sfx[id] = o => play(id, o); });
  sfx.play = play;
  const api = {
    sfx, play, unlock,
    get vol(){ return vol; }, get muted(){ return muted; }, get ctx(){ return ctx; },
    setVol(v){ vol = Math.max(0, Math.min(1, +v || 0)); applyGain(); save(); },
    setMuted(m){ muted = !!m; applyGain(); save(); },
    toggleMute(){ api.setMuted(!muted); return muted; },
    /* older saves had a plain on/off flag: honour it once if the player never touched the new settings */
    adoptLegacy(soundOn){ if (!hadSaved && soundOn === false) { muted = true; save(); hadSaved = true; } },
    _defs: DEFS, _gen: gen,
  };
  return api;
})();
const sfx = AUDIO.sfx;
