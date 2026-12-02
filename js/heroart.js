/* CHUD Leveling: the main character's animated sprite, shared by the Daily Gate and Siege.

   The art is assets/atlas/hero.png + hero.json, made from art-src/hero-sheet.jpg by tools/sprite-sheet.ps1
   (green-screen removal, slicing, foot-anchored frames). Every frame has the same logical size with the feet
   at the same point, and the atlas carries that point as each frame's pivot, so a sprite's (x, y) is where
   its feet touch the ground and flipX turns it around on the spot.

   Sheet layout (frame names are hero_r<row>c<col>):
     r1c1 r2c1         standing            r1c2 r1c3 r2c2 r2c3   moving stances
     r2c6 r3c3 r3c5    guard / punch / hook (unarmed)   r3c2   palm strike with a purple slash
     r1c4 r2c4         flaming bat          r1c5   metal bat swing
     r1c6 r2c5 r3c6    pipe wrench (overhead, swing, follow-through), r3c4 holding the wrench

   HEROART.preload(scene)                 queue the atlas (call from preload)
   HEROART.prepare(scene, outfit)         -> texture key; recolours the flannel for outfit cosmetics and
                                             registers the animations for that texture (call from create)
   HEROART.styleOf(weaponId)              -> 'fist' | 'magic' | 'wrench' | 'bat' | 'flamebat'
   HEROART.anim(key, name)                -> animation key, e.g. anim(tex, 'attack_wrench')
   HEROART.FX[style]                      projectile / slash colours that match the weapon */

const HEROART = (() => {
  const f = n => 'hero_' + n;
  const ANIMS = {
    idle:            {frames:['r1c1','r2c1'], rate:2.2, repeat:-1, yoyo:true},
    run:             {frames:['r1c2','r2c2','r1c3','r2c3'], rate:8, repeat:-1},
    attack_fist:     {frames:['r2c6','r3c3','r3c5'], rate:12},
    attack_magic:    {frames:['r2c6','r3c2','r3c3'], rate:12},
    attack_wrench:   {frames:['r1c6','r2c5','r3c6'], rate:11},
    attack_bat:      {frames:['r2c6','r1c5','r1c5'], rate:10},
    attack_flamebat: {frames:['r1c4','r2c4','r2c4'], rate:10},
  };
  /* weapons that appear on the sheet get their own swing; everything else fights unarmed (magic items
     use the palm strike). Add a weapon here when a sheet with its animation is added. */
  const STYLE = {w11:'wrench', w12:'bat', w13:'flamebat', w2:'magic', w4:'magic', w7:'magic', w9:'magic'};
  const FX = {
    fist:     {tint:0xffffff, slash:0xffe2b0},
    magic:    {tint:0xc9a2ff, slash:0xb48cff},
    wrench:   {tint:0xffd0a8, slash:0xfff2e0},
    bat:      {tint:0xfff1c2, slash:0xffb347},
    flamebat: {tint:0xffa040, slash:0xff7a1a},
  };
  /* outfit recolours: hue/saturation/value applied to the red flannel (same numbers as the old PNG variants) */
  const OUTFITS = {'-forest':[135,.9,1], '-frost':[205,.95,1.15], '-shadow':[268,.8,.85], '-gold':[45,1.05,1.35]};

  function preload(scene){
    if (!scene.textures.exists('hero_atlas')) scene.load.atlas('hero_atlas', 'assets/atlas/hero.png', 'assets/atlas/hero.json');
    scene.load.json('hero_atlas_json', 'assets/atlas/hero.json');
  }
  function hsv(r, g, b){ r/=255; g/=255; b/=255; const mx = Math.max(r,g,b), mn = Math.min(r,g,b), d = mx-mn; let h = 0;
    if (d) { h = mx === r ? 60*(((g-b)/d)%6) : mx === g ? 60*((b-r)/d+2) : 60*((r-g)/d+4); } if (h < 0) h += 360; return [h, mx ? d/mx : 0, mx]; }
  function rgb(h, s, v){ const c = v*s, x = c*(1-Math.abs((h/60)%2-1)), m = v-c; let R=0,G=0,B=0;
    if (h<60){R=c;G=x;} else if (h<120){R=x;G=c;} else if (h<180){G=c;B=x;} else if (h<240){G=x;B=c;} else if (h<300){R=x;B=c;} else {R=c;B=x;}
    return [Math.round((R+m)*255), Math.round((G+m)*255), Math.round((B+m)*255)]; }
  /* returns the texture key to use for this outfit ('' = the original red flannel) */
  function prepare(scene, outfit){
    let key = 'hero_atlas';
    const o = OUTFITS[outfit || ''];
    if (o) {
      key = 'hero_atlas' + outfit;
      if (!scene.textures.exists(key)) {
        const src = scene.textures.get('hero_atlas').getSourceImage(), cv = document.createElement('canvas');
        cv.width = src.width; cv.height = src.height;
        const x = cv.getContext('2d'); x.drawImage(src, 0, 0);
        const im = x.getImageData(0, 0, cv.width, cv.height), d = im.data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i+3] < 8) continue;
          const [h, s, v] = hsv(d[i], d[i+1], d[i+2]);
          // flannel red; the rust-orange wrench (hue ~12-20) and skin stay as they are
          if (!((h <= 9 || h >= 336) && s >= .35 && v >= .06 && v <= .82)) continue;
          const c = rgb(o[0], Math.min(1, s*o[1]), Math.min(1, v*o[2])); d[i] = c[0]; d[i+1] = c[1]; d[i+2] = c[2];
        }
        x.putImageData(im, 0, 0);
        scene.textures.addAtlas(key, cv, scene.cache.json.get('hero_atlas_json'));
      }
    }
    for (const name in ANIMS) {
      const a = ANIMS[name], k = anim(key, name);
      if (scene.anims.exists(k)) continue;
      scene.anims.create({key:k, frames:a.frames.map(n => ({key, frame:f(n)})), frameRate:a.rate, repeat:a.repeat || 0, yoyo:!!a.yoyo});
    }
    return key;
  }
  const anim = (key, name) => key + ':' + name;
  const styleOf = id => STYLE[id] || 'fist';
  /* how long one attack animation lasts, in ms */
  const attackMs = style => { const a = ANIMS['attack_' + style]; return a.frames.length / a.rate * 1000; };
  return {preload, prepare, anim, styleOf, attackMs, FX, ANIMS, FIRST:f('r1c1')};
})();
