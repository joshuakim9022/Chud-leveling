/* CHUD Leveling: equipment overlay art.

   The character is one PNG (assets/hero.png, 183x640). Gear is drawn as extra layers on a 92x320 pixel
   grid, exactly half of that PNG, so a layer stretched over the same box lines up with the body.
   Overlays are generated here in code (pixel-art style: flat shaded shapes, hard edges, auto outline)
   so every item has matching art without shipping dozens of image files.

   Anchor points on the 92x320 grid (read off the art with a coordinate grid):
     head centre x=48, hair top y=2, forehead y 14-22, eyes y~27, chin y~55
     neck y 52-62, shoulders y 62-72, torso x 26-76 (flannel spans 17-85), waist y~156, hem y~165
     left hand (viewer's left, hanging) centre (14,179), left wrist/watch (5-16, 150-160)
     right hand is in the pocket around (64,158), feet y 282-318
   To add art for a new item: add a row to ART below ([kind, palette, opts]) or write a new kind.

   GEARART.layers(equip)  -> [{id, slot, z:'back'|'front', canvas, url, tier}] in draw order
   GEARART.render(id)     -> the item's 92x320 canvas (cached) */

const GEARART = (() => {
  const W = 92, H = 320, OUT = '#150c26', cache = {};

  /* ---- colour + shape helpers ---- */
  const hx = c => [parseInt(c.slice(1,3),16), parseInt(c.slice(3,5),16), parseInt(c.slice(5,7),16)];
  const mix = (c, t, k) => { const a = hx(c), b = hx(t); return '#' + a.map((v,i) => Math.round(v + (b[i]-v)*k).toString(16).padStart(2,'0')).join(''); };
  const lite = (c, k=.32) => mix(c, '#ffffff', k), dark = (c, k=.38) => mix(c, '#000000', k);
  const rect = (x, X, Y, w, h, c) => { x.fillStyle = c; x.fillRect(X, Y, w, h); };
  const path = (x, pts) => { x.beginPath(); pts.forEach(([a,b], i) => i ? x.lineTo(a,b) : x.moveTo(a,b)); x.closePath(); };
  const poly = (x, pts, c) => { x.fillStyle = c; path(x, pts); x.fill(); };
  const disc = (x, cx, cy, r, c) => { x.fillStyle = c; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill(); };
  const ell  = (x, cx, cy, rx, ry, c) => { x.fillStyle = c; x.beginPath(); x.ellipse(cx, cy, rx, ry, 0, 0, 7); x.fill(); };
  const stroke = (x, c, lw, fn) => { x.strokeStyle = c; x.lineWidth = lw; x.lineCap = 'butt'; x.beginPath(); fn(x); x.stroke(); };
  /* a polygon with a light left band, a dark right band and a dark base, clipped to the shape */
  const body = (x, pts, c) => {
    poly(x, pts, c); x.save(); path(x, pts); x.clip();
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const bw = Math.max(1, Math.round((x1-x0)*.26)), bh = Math.max(1, Math.round((y1-y0)*.13));
    rect(x, x0, y0, bw, y1-y0, lite(c, .26)); rect(x, x1-bw, y0, bw, y1-y0, dark(c, .26)); rect(x, x0, y1-bh, x1-x0, bh, dark(c, .22));
    x.restore();
  };
  const sparkle = (x, X, Y, c='#ffffff') => { rect(x, X, Y-1, 1, 3, c); rect(x, X-1, Y, 3, 1, c); };
  const mirror = pts => pts.map(([a,b]) => [96-a, b]);          // reflect about the head/torso centre line (x=48)

  /* ---- head (y 0-34, centre x=48; leave eyes at y~27 and the face clear) ---- */
  const HEAD = {
    cap(x,p){ body(x,[[31,15],[32,8],[38,2],[48,0],[58,2],[64,8],[65,15]],p.a); rect(x,29,13,40,3,p.b); rect(x,29,13,40,1,lite(p.b,.3)); rect(x,46,0,4,2,p.b); rect(x,44,6,8,1,lite(p.a,.45));
      body(x,[[33,16],[63,16],[59,22],[37,22]],dark(p.b,.1)); },   // the bill, seen from the front
    grad(x,p){ rect(x,35,8,26,7,p.b); body(x,[[22,6],[48,0],[74,6],[48,13]],p.a); rect(x,47,4,3,3,p.c); rect(x,70,6,1,16,p.c); rect(x,69,20,3,5,p.c); },
    helm(x,p){
      body(x,[[29,19],[29,9],[35,2],[48,0],[61,2],[67,9],[67,19],[62,19],[62,13],[34,13],[34,19]],p.a);
      rect(x,29,12,38,3,p.b); rect(x,29,12,38,1,lite(p.b,.35)); rect(x,46,0,4,12,p.c || lite(p.a,.35));
      body(x,[[29,19],[34,19],[34,29],[30,29]],p.a); body(x,[[67,19],[62,19],[62,29],[66,29]],p.a); rect(x,47,13,3,10,p.b);
      disc(x,31,14,1,lite(p.a,.7)); disc(x,65,14,1,lite(p.a,.7));
    },
    hood(x,p){
      body(x,[[26,34],[26,14],[32,4],[48,0],[64,4],[70,14],[70,34],[62,30],[61,20],[56,14],[40,14],[35,20],[34,30]],p.a);
      rect(x,34,14,28,3,p.b); rect(x,34,14,28,1,lite(p.b,.4)); rect(x,45,14,6,3,lite(p.b,.6));
    },
    band(x,p){
      rect(x,30,16,38,4,p.a); rect(x,30,16,38,1,lite(p.a,.35)); rect(x,30,19,38,1,dark(p.a,.3)); disc(x,48,18,2.2,p.c);
      body(x,[[66,16],[71,15],[72,21],[66,20]],p.b); poly(x,[[70,20],[77,29],[74,31],[69,23]],p.a); poly(x,[[69,21],[73,33],[70,33],[67,24]],p.b);
    },
    sage(x,p){
      ell(x,48,14,27,4.5,p.b); rect(x,21,13,54,1,lite(p.b,.3));
      body(x,[[33,14],[39,6],[45,1],[53,0],[58,6],[63,14]],p.a); rect(x,33,10,30,3,p.c); disc(x,47,6,1.6,p.c);
    },
    horned(x,p){
      HEAD.helm(x,{...p, c:p.a});
      const horn = [[31,13],[26,11],[22,6],[20,1],[24,3],[28,7],[33,10]];
      body(x,horn,p.horn); body(x,mirror(horn),p.horn);
    },
    halo(x,p){
      stroke(x,p.a,2.6,c=>c.ellipse(48,4,22,3.4,0,0,7)); stroke(x,p.b,1,c=>c.ellipse(48,3.4,22,3.2,0,3.4,6.1));
      sparkle(x,24,2,p.b); sparkle(x,72,5,p.b); sparkle(x,48,0,'#ffffff');
    },
  };

  /* ---- chest (torso x 26-76, shoulders y~66, waist y~156) ---- */
  const TOR = [[27,67],[39,62],[45,62],[49,73],[53,62],[59,62],[71,67],[77,77],[74,128],[71,157],[31,157],[27,128],[23,77]];
  const CHEST = {
    hoodie(x,p){
      body(x,TOR,p.a); ell(x,48,62,14,7,p.b); ell(x,48,63,8,4,dark(p.a,.55));
      rect(x,44,66,1,13,'#e8eefc'); rect(x,52,66,1,13,'#e8eefc'); rect(x,44,79,1,2,'#e8eefc'); rect(x,52,79,1,2,'#e8eefc');
      body(x,[[35,124],[65,124],[69,148],[31,148]],p.b); rect(x,35,124,30,1,lite(p.b,.3));
    },
    jacket(x,p){
      body(x,TOR,p.a); rect(x,48,73,1,84,p.c); rect(x,31,72,3,84,p.b); rect(x,63,72,3,84,p.b);
      body(x,[[37,60],[48,66],[59,60],[57,71],[48,74],[39,71]],p.b); rect(x,28,150,45,6,p.b);
    },
    vest(x,p){
      body(x,TOR,p.a); for (let y = 84; y < 150; y += 13) rect(x,26,y,50,1,dark(p.a,.38));
      rect(x,48,74,1,82,dark(p.a,.45)); for (let y = 90; y < 150; y += 20) disc(x,48,y,1.4,p.b);
      rect(x,24,76,3,52,p.b); rect(x,74,76,3,52,p.b);
    },
    gi(x,p){
      body(x,TOR,p.a); poly(x,[[38,62],[48,68],[64,112],[56,114]],p.b); poly(x,[[58,62],[48,68],[32,112],[40,114]],lite(p.b,.1));
      body(x,[[29,146],[73,146],[73,158],[29,158]],p.c); rect(x,44,150,10,13,dark(p.c,.2)); rect(x,40,158,5,10,p.c); rect(x,53,158,5,10,p.c);
    },
    plate(x,p){
      body(x,TOR,p.a); rect(x,47,72,2,70,lite(p.a,.45)); rect(x,32,100,38,1,dark(p.a,.35)); rect(x,32,122,38,1,dark(p.a,.35));
      disc(x,22,72,9,p.b); disc(x,22,70,6,p.a); disc(x,80,72,9,p.b); disc(x,80,70,6,dark(p.a,.15));
      rect(x,29,150,44,6,p.b); rect(x,45,150,9,6,p.c);
      [[33,80],[63,80],[33,136],[65,136]].forEach(([a,b]) => disc(x,a,b,1.3,p.rivet));
    },
    cloak(x,p){   /* front part only: a shoulder mantle and a clasp (the cape itself is a back layer) */
      body(x,[[25,67],[39,62],[48,71],[57,62],[71,67],[78,84],[18,84]],p.b); rect(x,18,82,60,2,dark(p.b,.4)); disc(x,48,70,2.6,p.c); disc(x,48,69,1,'#ffffff');
    },
    dragon(x,p){
      body(x,TOR,p.a);
      for (let r = 0, y = 80; y < 154; y += 7, r++) for (let X = 31 + (r%2)*4; X < 74; X += 8) disc(x,X,y,3.2,r%2 ? p.b : lite(p.b,.12));
      poly(x,[[14,72],[22,54],[31,68]],p.c); poly(x,[[82,72],[74,54],[65,68]],p.c);
      poly(x,[[44,62],[48,76],[52,62]],dark(p.a,.3)); disc(x,48,100,3,p.c); disc(x,48,100,1.2,'#ffe9a8');
    },
    aegis(x,p){
      body(x,TOR,p.a); rect(x,27,148,48,3,p.c);
      body(x,[[39,86],[58,86],[58,112],[48,126],[39,112]],p.b); rect(x,47,92,3,28,p.c); rect(x,42,100,13,3,p.c);
      const wing = [[16,78],[20,62],[30,69],[28,82]]; body(x,wing,p.b); body(x,mirror(wing),p.b);
      rect(x,31,74,3,3,p.c); rect(x,62,74,3,3,p.c);
    },
  };
  const BACK = {   /* drawn behind the body */
    cloak(x,p){
      body(x,[[24,62],[72,62],[88,196],[82,238],[62,226],[48,238],[34,226],[14,238],[8,196]],p.a);
      for (const X of [28,40,56,68]) rect(x,X,90,1,130,dark(p.a,.45));
    },
  };

  /* ---- weapon (held in the hanging left hand, grip at (14,179)) ---- */
  const WEAPON = {
    gloves(x,p){ ell(x,14,178,10,11,p.a); ell(x,10,174,4,5,lite(p.a,.3)); ell(x,22,177,3.5,4.5,p.a); rect(x,7,165,14,6,p.b); rect(x,7,168,14,1,dark(p.b,.3)); },
    wand(x,p){ rect(x,13,142,3,52,p.a); rect(x,13,142,1,52,lite(p.a,.35)); disc(x,14,141,4.2,p.g); disc(x,13,140,1.6,'#ffffff'); sparkle(x,20,134,p.g); sparkle(x,8,146,p.g); },
    knuckles(x,p){
      if (p.long) { body(x,[[4,142],[24,142],[22,168],[6,168]],p.b); rect(x,4,142,20,2,lite(p.b,.4)); rect(x,4,155,20,2,dark(p.b,.3)); }
      ell(x,14,179,10,11,p.a); ell(x,10,175,4,5,lite(p.a,.35));
      for (let i = 0; i < 4; i++) { disc(x,8+i*4,169,1.6,lite(p.a,.5)); if (p.spikes) poly(x,[[6+i*4,168],[8+i*4,162],[10+i*4,168]],lite(p.a,.6)); }
    },
    tome(x,p){ body(x,[[4,166],[24,166],[24,193],[4,193]],p.a); rect(x,4,166,3,27,dark(p.a,.35)); rect(x,24,168,3,24,'#f3ead2'); rect(x,24,168,1,24,'#d8cba6'); disc(x,15,179,3.4,p.c); disc(x,15,178,1.2,'#ffffff'); rect(x,9,171,11,1,lite(p.a,.45)); rect(x,9,187,11,1,lite(p.a,.45)); },
    bow(x,p){
      stroke(x,p.a,3.2,c=>{ c.moveTo(7,124); c.quadraticCurveTo(28,170,7,216); }); rect(x,6,124,1,92,'#e6e6ea'); rect(x,15,172,5,12,p.b);
    },
    staff(x,p){
      rect(x,13,116,3,82,p.a); rect(x,13,116,1,82,lite(p.a,.3));
      poly(x,[[14,98],[20,108],[14,120],[8,108]],p.g); poly(x,[[14,98],[20,108],[14,108]],lite(p.g,.5));
      poly(x,[[8,114],[5,106],[10,110]],p.b); poly(x,[[20,114],[23,106],[18,110]],p.b); for (const y of [150,162,174]) rect(x,12,y,5,1,p.b);
    },
    orb(x,p){
      poly(x,[[7,172],[10,166],[12,172]],p.b); poly(x,[[21,172],[18,166],[16,172]],p.b); poly(x,[[12,172],[14,168],[16,172]],p.b);
      disc(x,14,160,9,dark(p.a,.2)); disc(x,14,160,7.5,p.a); disc(x,13,159,5,p.b); disc(x,12,157,2.6,p.c); sparkle(x,22,150,p.c); sparkle(x,6,164,p.b);
    },
    blade(x,p){
      body(x,[[14,96],[19,107],[17,118],[21,131],[17,143],[20,157],[17,170],[11,170],[8,157],[11,143],[7,131],[11,118],[9,107]],p.a);
      rect(x,13,102,2,62,'#ffffff'); rect(x,3,169,22,4,p.c); rect(x,12,173,4,13,p.b); disc(x,14,189,3,p.c); sparkle(x,22,112,p.a); sparkle(x,5,138,p.a);
    },
    /* pipe wrench hanging from the hand, jaw at the bottom */
    wrench(x,p){
      rect(x,11,150,6,58,p.a); rect(x,11,150,2,58,lite(p.a,.3)); rect(x,15,150,2,58,dark(p.a,.3));
      body(x,[[6,206],[22,206],[22,214],[17,214],[17,226],[22,226],[22,232],[6,232]],p.a);
      rect(x,7,214,10,3,p.b); rect(x,8,219,8,2,dark(p.a,.4)); rect(x,10,170,8,10,p.b);
    },
    /* baseball bat held at the knob, barrel pointing down; p.fire adds flames along the barrel */
    bat(x,p){
      rect(x,12,170,4,14,p.b); disc(x,14,170,3.2,p.b);
      body(x,[[11,184],[17,184],[20,230],[19,246],[9,246],[8,230]],p.a);
      rect(x,12,186,1,56,lite(p.a,.5));
      if (p.fire) { poly(x,[[8,246],[4,226],[9,234],[10,214],[14,230],[18,210],[19,232],[24,222],[20,246]],p.fire);
        poly(x,[[10,246],[9,234],[13,238],[15,226],[17,240],[18,246]],lite(p.fire,.55)); }
    },
  };

  /* ---- accessories ---- */
  const ACC = {
    coin(x,p){ disc(x,47,85,5,p.b); disc(x,47,85,3.6,p.a); rect(x,45,82,1,3,'#ffffff'); rect(x,47,83,1,5,dark(p.a,.3)); },
    watch(x,p){ rect(x,4,149,13,12,p.b); rect(x,6,151,9,8,'#0b1220'); rect(x,7,152,7,6,p.a); rect(x,8,153,1,1,'#ffffff'); rect(x,9,155,4,1,p.g); },
    bracelet(x,p){ p.cols.forEach((c, i) => { rect(x,5+i*2.4|0,150+(i%2),3,9-(i%2)*2,c); }); },
    headphones(x,p){
      stroke(x,p.a,3,c=>c.arc(48,29,20,Math.PI,2*Math.PI)); stroke(x,lite(p.a,.3),1,c=>c.arc(48,28,20,Math.PI*1.1,Math.PI*1.9));
      body(x,[[24,24],[32,24],[32,40],[24,40]],p.b); body(x,[[64,24],[72,24],[72,40],[64,40]],p.b); rect(x,32,26,2,12,p.a); rect(x,62,26,2,12,p.a);
    },
    chain(x,p){ stroke(x,p.a,2,c=>{ c.moveTo(37,57); c.quadraticCurveTo(48,98,59,57); }); disc(x,48,83,3.2,p.b); disc(x,48,83,1.4,p.a); },
    ring(x,p){ rect(x,10,175,8,3,p.a); rect(x,10,175,8,1,lite(p.a,.5)); disc(x,14,174,2.4,p.g); sparkle(x,21,168,p.g); for (const [a,b,c] of [[2,298,9],[1,304,12],[3,310,8]]) rect(x,a,b,c,1,p.g); },
    crown(x,p){
      rect(x,34,9,28,5,p.a); rect(x,34,9,28,1,lite(p.a,.5)); rect(x,34,13,28,1,p.b);
      for (const X of [35,41.5,48,54.5,61]) poly(x,[[X-3,9],[X,X===48?0:2],[X+3,9]],p.a);
      for (const X of [38,48,58]) disc(x,X,11,1.4,p.g);
    },
    amulet(x,p){
      stroke(x,p.a,1.6,c=>{ c.moveTo(37,57); c.quadraticCurveTo(48,110,59,57); });
      poly(x,[[48,85],[56,89],[56,99],[48,103],[40,99],[40,89]],p.a); poly(x,[[48,87],[54,90],[54,98],[48,101],[42,98],[42,90]],p.b);
      ['#ff6b6b','#ffc94d','#3ddc97','#4fb3ff','#b48cff','#ff9ff3'].forEach((c,i) => { const a = i/6*6.283; disc(x,48+Math.cos(a)*4.3,94+Math.sin(a)*4.3,1.5,c); }); disc(x,48,94,1.6,'#ffffff');
    },
  };

  /* ---- which art each item uses: id -> [kind, palette] ---- */
  const KINDS = {head:HEAD, armor:CHEST, weapon:WEAPON, accessory:ACC};
  const ART = {
    h1:['cap',{a:'#3b82f6',b:'#1d4ed8'}], h2:['grad',{a:'#2e2e48',b:'#1b1b2e',c:'#ffc94d'}], h3:['hood',{a:'#2b2f4a',b:'#7b4bff'}], h4:['band',{a:'#8b5cff',b:'#6a43d6',c:'#ffd166'}],
    h5:['helm',{a:'#9aa7c7',b:'#5d6b8f',c:'#c9d3ea'}], h6:['sage',{a:'#4b3a9c',b:'#32286d',c:'#ffd166'}], h7:['horned',{a:'#8e97b3',b:'#4a5372',horn:'#f3e7c9'}], h8:['halo',{a:'#ffd86b',b:'#fff3b0'}],
    w1:['gloves',{a:'#e23b3b',b:'#ffffff'}], w2:['wand',{a:'#7b4a2a',g:'#8be9ff'}], w3:['knuckles',{a:'#9aa7c7',b:'#5d6b8f'}], w4:['tome',{a:'#2f5fb8',c:'#ffc94d'}], w5:['bow',{a:'#8a5a2b',b:'#4a3018'}],
    w6:['knuckles',{a:'#b8c4de',b:'#6b7aa0',long:1}], w7:['staff',{a:'#5a3d8a',b:'#ffd166',g:'#7df0ff'}], w8:['knuckles',{a:'#d9a441',b:'#8a5a1e',long:1,spikes:1}],
    w9:['orb',{a:'#6a2fd1',b:'#a36bff',c:'#efe0ff'}], w10:['blade',{a:'#7df0ff',b:'#3a2b6b',c:'#ffd166'}],
    w11:['wrench',{a:'#b4502e',b:'#7a3a22'}], w12:['bat',{a:'#c3c8d4',b:'#2a2f42'}], w13:['bat',{a:'#e0a03c',b:'#3a2416',fire:'#ff7a1a'}],
    a1:['hoodie',{a:'#6b7a99',b:'#4f5d7a'}], a2:['jacket',{a:'#2563eb',b:'#f1f5f9',c:'#cbd5e1'}], a3:['vest',{a:'#c28a3a',b:'#8a5a1e'}], a4:['gi',{a:'#2b2f4a',b:'#454b73',c:'#c0392b'}],
    a5:['plate',{a:'#9aa7c7',b:'#5d6b8f',c:'#ffd166',rivet:'#e8eefc'}], a6:['cloak',{a:'#2a1a4d',b:'#47307a',c:'#b48cff'}], a7:['dragon',{a:'#1f7a4a',b:'#2fb067',c:'#d94a3a'}], a8:['aegis',{a:'#e8d28a',b:'#fff3c4',c:'#d4a017'}],
    c1:['coin',{a:'#ffc94d',b:'#e0a82a'}], c2:['watch',{a:'#2ee6d6',b:'#2a2f42',g:'#9ffff5'}], c3:['bracelet',{cols:['#ff6b6b','#ffc94d','#3ddc97','#4fb3ff','#b48cff']}], c4:['headphones',{a:'#2a2f42',b:'#8b5cff'}],
    c5:['chain',{a:'#ffc94d',b:'#ffe08a'}], c6:['ring',{a:'#ffd166',g:'#7df0ff'}], c7:['crown',{a:'#ffc94d',b:'#e0a82a',g:'#ff4d6d'}], c8:['amulet',{a:'#ffc94d',b:'#2a2f42'}],
  };
  const hasBack = id => !!(ART[id] && BACK[ART[id][0]]);

  /* ---- rendering ---- */
  function canvas(){ const c = document.createElement('canvas'); c.width = W; c.height = H; return c; }
  function finish(cv){
    const x = cv.getContext('2d'), im = x.getImageData(0, 0, W, H), d = im.data, solid = new Uint8Array(W*H), o = hx(OUT);
    for (let i = 0; i < W*H; i++) { d[i*4+3] = d[i*4+3] >= 120 ? 255 : 0; solid[i] = d[i*4+3] ? 1 : 0; }   // hard pixel edges, no blur
    for (let y = 0; y < H; y++) for (let X = 0; X < W; X++) {            // 1px dark outline around the silhouette
      const i = y*W + X; if (solid[i]) continue;
      if ((X>0 && solid[i-1]) || (X<W-1 && solid[i+1]) || (y>0 && solid[i-W]) || (y<H-1 && solid[i+W])) { d[i*4] = o[0]; d[i*4+1] = o[1]; d[i*4+2] = o[2]; d[i*4+3] = 255; }
    }
    x.putImageData(im, 0, 0);
  }
  /* part: 'front' (default) or 'back' (cape behind the body) */
  function render(id, part){
    part = part || 'front'; const key = id + ':' + part; if (cache[key]) return cache[key];
    const def = ART[id], cv = canvas(); cache[key] = cv; if (!def) return cv;
    const it = typeof itemById === 'function' ? itemById(id) : null, x = cv.getContext('2d');
    const fn = part === 'back' ? BACK[def[0]] : it && KINDS[it.slot] && KINDS[it.slot][def[0]];
    if (fn) { try { fn(x, def[1]); } catch (e) { console.error('gear art failed', id, e); } }
    finish(cv); return cv;
  }
  const slotOrder = ['armor', 'accessory', 'head', 'weapon'];   // draw order of front layers
  function layers(equip){
    const out = [];
    for (const slot of Object.keys(equip || {})) { const id = equip[slot]; if (id && hasBack(id)) out.push({id, slot, z:'back', canvas:render(id,'back')}); }
    for (const slot of slotOrder) { const id = equip && equip[slot]; if (id && ART[id] && (!BACK[ART[id][0]] || CHEST[ART[id][0]])) out.push({id, slot, z:'front', canvas:render(id,'front')}); }
    for (const l of out) { l.url = l.canvas.toDataURL(); const it = typeof itemById === 'function' ? itemById(l.id) : null; l.tier = it ? it.tier : 1; }
    return out;
  }
  return {W, H, render, layers, ART, hasArt:id => !!ART[id]};
})();
