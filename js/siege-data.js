/* CHUD Leveling: Siege (tower defense) configuration. Everything that defines content lives here, so new
   towers, enemies, waves and maps are added by editing these tables. js/siege.js is the engine.

   COORDINATES. A map is one illustrated background image. Every position in a map (path waypoints, build pads,
   portal, base) is normalized: [x, y] as a share (0-1) of the image's width and height, so it stays on the art
   at any size. The engine's world is the image in its own pixels (world x = nx * size.w), so speeds, ranges
   and radii below are in image pixels. The ground is drawn at an isometric tilt: ranges are ellipses (isoY).

   UPGRADE MODS. Each upgrade tier has `mods`, merged into the tower's stats in order:
     keys ending in Mul multiply (damageMul: 1.4 = +40%), other numbers add (crit: .2 = +20 points),
     objects merge field by field (later tiers override), strings/booleans replace.
   Mods the engine understands (see applyMods/towerAttack in siege.js):
     damage, damageMul, rateMul (attack interval, < 1 is faster), rangeMul, type ('physical'|'shadow'|'holy'),
     crit, critMul, lockStrong (always hit the strongest), execute (kill non-boss enemies under this HP share),
     slow {pct, dur}, shred (armor removed per hit), haunt (damage taken multiplier while slowed),
     cleave {count, pct}, pierce (ignore armor), bleed {pct, dur}, splash {pct, radius}, bossMul,
     soldiers {count, hp, dmg, rate, respawn, explode}, barrier {hp, cap, regen, dr, reflect, radius},
     aura {rateMul, radius} (speeds up other towers), healHero {pct, radius},
     ability {id, every, ...} (tier-5 powers: deathMark, shadowArmy, frostVeil, swordWave, wall, radiantBurst).
   Path rules (Bloons-style): one path can reach tier 5, a second path up to tier 2, the third locks. */

const SIEGE_RULES = {
  lives: 20,
  sellRefund: 0.7,          // share of everything spent on a tower that selling returns
  earlyGoldPerSec: 2,       // calling the next wave early pays this per second left on the countdown
  stars: [18, 10, 1],       // lives left needed for 3 / 2 / 1 stars (a win always gets at least 1)
  isoY: 0.62,               // ranges are ellipses: vertical radius = range * isoY (the ground is tilted)
  /* rewards in the main app (once per day, after the dailies): gold and EXP */
  reward(r){ const g = 30 + r.wave*5 + (r.win ? 40 + r.stars*25 : 0), xp = 15 + r.wave*3 + (r.win ? 20 + r.stars*12 : 0); return {gold:Math.round(g), xp:Math.round(xp)}; },
};

/* damage types: armor only reduces physical damage */
const SIEGE_DAMAGE = {
  physical:{name:'Physical', color:'#e8eefc'},
  shadow:  {name:'Shadow',   color:'#b48cff'},
  holy:    {name:'Holy',     color:'#ffd166'},
};

/* enemies. hp is at wave 1; each wave has an hp multiplier. speed in px/s, dps is damage per second dealt
   to whatever is blocking them, leak = lives lost on reaching the exit, size = body radius. */
const SIEGE_ENEMIES = {
  basic:   {name:'Grunt',      art:'grunt',    hp:45,   speed:30, armor:0,   bounty:8,   leak:1,  dps:6,  size:12},
  fast:    {name:'Skitter',    art:'skitter',  hp:30,   speed:60, armor:0,   bounty:7,   leak:1,  dps:4,  size:10},
  tank:    {name:'Brute',      art:'brute',    hp:280,  speed:20, armor:0,   bounty:28,  leak:2,  dps:16, size:17},
  armored: {name:'Ironback',   art:'ironback', hp:130,  speed:27, armor:.65, bounty:20,  leak:2,  dps:9,  size:14},
  swarm:   {name:'Mite',       art:'mite',     hp:10,   speed:46, armor:0,   bounty:3,   leak:1,  dps:2,  size:8, spread:20},
  boss:    {name:'Gate Tyrant',art:'tyrant',   hp:1600, speed:13, armor:.25, bounty:350, leak:20, dps:70, size:28, boss:true,   // leak 20: it must be killed
            stomp:{every:8, radius:80, stun:1.6}},   // stuns blockers and the hero nearby
};

/* maps. All positions are normalized [x, y] (0-1 of the image), see COORDINATES above.
   image/size: the background and its pixel size (also the world size). path: the road's centreline from spawn to
   exit; the engine smooths it into a curve (Catmull-Rom) through every point, so put points on the dashed
   centre line, closer together in tight bends. spots: centres of the build pads (only these can hold towers).
   portal: where the spawn glow pulses. base: the shield (flashes on a leak, shows lives). safe: the box [x0, y0,
   x1, y1] holding the path, pads and towers; the HUD is kept off it. spread: how far (px) enemies wander off
   the centre line. Check alignment with the debug overlay (Settings > Siege debug overlay). */
const SIEGE_MAPS = {
  neon: {
    name: 'Neon Breach',
    image: 'assets/siege-map.webp', size: {w:1376, h:768},
    startGold: 300,
    spread: 14,
    path: [[0.1715,0.2214],[0.2049,0.2604],[0.2391,0.2878],[0.2813,0.3281],[0.3176,0.3802],[0.3176,0.444],[0.2834,0.5052],
      [0.242,0.5508],[0.2071,0.5898],[0.1759,0.6315],[0.1621,0.694],[0.1781,0.7513],[0.2173,0.7917],[0.2667,0.8073],[0.3147,0.793],
      [0.3597,0.7539],[0.4004,0.7018],[0.4259,0.6536],[0.4477,0.599],[0.4688,0.5417],[0.4906,0.4831],[0.5109,0.4271],[0.5334,0.3711],
      [0.5705,0.3164],[0.6265,0.2786],[0.6853,0.2734],[0.7464,0.2943],[0.7863,0.3359],[0.8089,0.3984],[0.806,0.4609],[0.7791,0.5208],
      [0.7456,0.5599],[0.7086,0.6016],[0.6846,0.6523],[0.6977,0.7188],[0.7326,0.7539],[0.7783,0.7969],[0.8285,0.8333],[0.8685,0.849]],
    spots: [[0.3285,0.2344],[0.5203,0.2428],[0.248,0.4082],[0.1712,0.4993],[0.1044,0.5905],[0.268,0.666],[0.0861,0.7214],[0.1384,0.8405],
      [0.2326,0.8926],[0.3227,0.8893],[0.3989,0.832],[0.6028,0.1855],[0.7361,0.1764],[0.6071,0.3945],[0.6642,0.3555],[0.7236,0.3763],
      [0.6099,0.6289],[0.8693,0.5137]],
    portal: [0.1665,0.146],
    base: [0.914,0.668],
    safe: [0.064,0.104,0.891,0.926],
    waves: [
      /* groups: [enemy, count, gap seconds, start delay seconds]. hp multiplies enemy hp. wait: countdown before
         the next wave once this one has finished spawning. bonus: gold when the wave is fully cleared.
         Balance (bot runs on Neon Breach, Dec 2026; 18 pads, ranges 135/118, boss hp 1600 and leak 20 so it must die):
         base towers on all 18 pads with no upgrades clear waves 1-14 without a leak and lose to the boss (it reaches
         the base with ~25% hp); 10 base towers fall on wave 14; filling the pads and then upgrading Radiant to T4 on
         three Sword Knights and Assassin to T3 on three Shadow Blades kills the boss with all 20 lives. Spreading
         gold over many T1-T2 upgrades fell just short (boss at 8-18% hp). Range is the touchiest number: 120/105
         lost on wave 9. The bot never used the hero's abilities, so players have some extra headroom. */
      {hp:1.00, bonus:30, wait:14, groups:[['basic',8,1.5,0]]},
      {hp:1.05, bonus:36, wait:14, groups:[['basic',10,1.2,0], ['fast',4,1.0,6]]},
      {hp:1.10, bonus:42, wait:14, groups:[['fast',12,0.8,0], ['basic',6,1.4,4]]},
      {hp:1.15, bonus:48, wait:15, groups:[['basic',10,1.1,0], ['swarm',16,0.35,5]]},
      {hp:1.20, bonus:54, wait:15, groups:[['tank',2,4,0], ['basic',10,1.0,2]]},
      {hp:1.27, bonus:60, wait:15, groups:[['armored',6,2.0,0], ['basic',8,1.0,3]]},
      {hp:1.34, bonus:66, wait:15, groups:[['swarm',30,0.3,0], ['fast',8,0.8,5]]},
      {hp:1.42, bonus:72, wait:16, groups:[['tank',4,3.2,0], ['armored',4,2.4,2]]},
      {hp:1.55, bonus:78, wait:16, groups:[['fast',20,0.55,0], ['armored',6,2.0,4]]},
      {hp:1.65, bonus:84, wait:16, groups:[['tank',5,2.8,0], ['swarm',30,0.3,3], ['basic',12,0.9,6]]},
      {hp:1.75, bonus:90, wait:17, groups:[['armored',12,1.4,0], ['fast',12,0.7,3]]},
      {hp:1.86, bonus:96, wait:17, groups:[['tank',8,2.2,0], ['armored',6,2.0,4]]},
      {hp:1.96, bonus:102,wait:18, groups:[['swarm',50,0.22,0], ['fast',20,0.5,4], ['tank',3,3,8]]},
      {hp:2.04, bonus:108,wait:20, groups:[['armored',10,1.3,0], ['tank',5,2.4,3], ['basic',12,0.75,6]]},
      {hp:2.10, bonus:0,  wait:0,  boss:true, groups:[['basic',12,0.8,0], ['boss',1,1,6], ['armored',6,1.6,10], ['swarm',30,0.3,14]]},
    ],
  },
};

/* towers. art: atlas key + frames (names from tools/sprite-sheet.ps1, r<row>c<col>). Names are placeholders. */
const SIEGE_TOWERS = {
  t1: {
    name: 'Shadow Blades', icon: '🗡️', cost: 100, color: '#b48cff',
    blurb: 'Fast dual-blade strikes. Shadow damage ignores armor.',
    atlas: 'tower1', scale: 0.44,
    anims: {idle:['t1_r1c1','t1_r1c2','t1_r1c3'], attack:[['t1_r2c1','t1_r2c2','t1_r2c3'], ['t1_r3c1','t1_r3c2','t1_r3c3']]},
    base: {damage:11, type:'shadow', rate:0.45, range:135, crit:0, critMul:2},
    fx: {slash:0x9d6bff, hit:0xc9a9ff},
    paths: [
      {name:'Assassin', color:'#ff5c7a', tiers:[
        {name:'Keen Edge',    cost:120,  desc:'25% chance to crit for double damage.',            mods:{crit:.25}},
        {name:'Deep Cuts',    cost:210,  desc:'Crits deal 3.5x damage.',                          mods:{critMul:1.75}},
        {name:'Mark the Strong', cost:380, desc:'Always hunts the strongest enemy in range. +20% damage.', mods:{lockStrong:true, damageMul:1.2, rangeMul:1.1}},
        {name:'Execute',      cost:560,  desc:'Instantly kills non-boss enemies below 25% HP.',   mods:{execute:.25}},
        {name:'Death Mark',   cost:1600, desc:'Every 8s: an instant-kill strike on the strongest non-boss enemy in range.', mods:{ability:{id:'deathMark', every:8}, crit:.10}},
      ]},
      {name:'Shadow', color:'#7b6bff', tiers:[
        {name:'Shadow Soldier', cost:150, desc:'Summons a shadow soldier that blocks the path.',   mods:{soldiers:{count:1, hp:90, dmg:7, rate:.9, respawn:10}}},
        {name:'Legion',       cost:260,  desc:'2 soldiers, +50% HP and damage.',                  mods:{soldiers:{count:2, hp:135, dmg:10}}},
        {name:'Volatile Shades', cost:420, desc:'Soldiers explode when they fall (60 shadow damage around them).', mods:{soldiers:{explode:60}}},
        {name:'Shadow Knights', cost:620, desc:'3 soldiers, double HP, faster respawn.',          mods:{soldiers:{count:3, hp:270, dmg:16, respawn:6, explode:90}}},
        {name:'Shadow Army',  cost:1800, desc:'Every 20s: raises 8 extra soldiers along the path for 10s.', mods:{ability:{id:'shadowArmy', every:20, count:8, dur:10}}},
      ]},
      {name:'Phantom', color:'#6fd6ff', tiers:[
        {name:'Chilling Strike', cost:110, desc:'Hits slow enemies by 30% for 1.5s.',              mods:{slow:{pct:.30, dur:1.5}}},
        {name:'Long Reach',   cost:180,  desc:'+35% range.',                                      mods:{rangeMul:1.35}},
        {name:'Rend',         cost:360,  desc:'Each hit strips 10% armor (down to none).',         mods:{shred:.10}},
        {name:'Haunt',        cost:560,  desc:'Slowed enemies take 30% more damage from everything.', mods:{haunt:1.3, slow:{pct:.40}}},
        {name:'Frozen Veil',  cost:1700, desc:'Every 25s: freezes every enemy for 3s (the boss for 1.5s).', mods:{ability:{id:'frostVeil', every:25, dur:3}}},
      ]},
    ],
  },
  t2: {
    name: 'Sword Knight', icon: '🛡️', cost: 120, color: '#ffd166',
    blurb: 'Heavy close-range sword hits. Physical damage.',
    atlas: 'tower2', scale: 0.44,
    anims: {idle:['t2_r1c4','t2_r1c5','t2_r1c6'], attack:[['t2_r2c4','t2_r2c5','t2_r2c6'], ['t2_r3c4','t2_r3c5','t2_r3c6']]},
    base: {damage:34, type:'physical', rate:1.1, range:118, crit:0, critMul:2},
    fx: {slash:0xfff0b0, hit:0xffffff},
    paths: [
      {name:'Blade', color:'#ff9f43', tiers:[
        {name:'Honed Steel',  cost:130,  desc:'+50% damage.',                                     mods:{damageMul:1.5}},
        {name:'Cleave',       cost:240,  desc:'Each swing also hits 2 enemies near the target for 60%.', mods:{cleave:{count:2, pct:.6}}},
        {name:'Sunder',       cost:400,  desc:'Armor-piercing: ignores armor.',                   mods:{pierce:true, damageMul:1.15}},
        {name:'Hemorrhage',   cost:580,  desc:'Hits make enemies bleed 50% of the damage over 3s.', mods:{bleed:{pct:.5, dur:3}}},
        {name:'Sword Wave',   cost:1800, desc:'Every 12s: a massive wave rolls down the path hitting everything for 320.', mods:{ability:{id:'swordWave', every:12, dmg:320}}},
      ]},
      {name:'Guardian', color:'#4fb3ff', tiers:[
        {name:'Hold the Line', cost:140, desc:'Raises a barrier on the path that holds 2 enemies in place.', mods:{barrier:{hp:260, cap:2, regen:6, radius:16}}},
        {name:'Taunt',        cost:230,  desc:'Barrier holds 4 and pulls in enemies around it.',   mods:{barrier:{cap:4, radius:30}}},
        {name:'Bulwark',      cost:380,  desc:'Barrier takes 50% less damage.',                    mods:{barrier:{dr:.5, hp:420}}},
        {name:'Retribution',  cost:560,  desc:'Barrier reflects 60% of the damage it takes.',      mods:{barrier:{reflect:.6, regen:14}}},
        {name:'Unbreakable Wall', cost:1600, desc:'Every 18s: the wall can\'t break for 5s and holds even the boss.', mods:{ability:{id:'wall', every:18, dur:5}}},
      ]},
      {name:'Radiant', color:'#ffe08a', tiers:[
        {name:'Holy Strike',  cost:120,  desc:'Hits splash 40% holy damage around the target.',    mods:{splash:{pct:.4, radius:42}}},
        {name:'Battle Hymn',  cost:220,  desc:'Towers nearby attack 20% faster.',                  mods:{aura:{rateMul:.8333, radius:180}}},
        {name:'Mending Light',cost:360,  desc:'Heals your hero in range (4% HP per second).',      mods:{healHero:{pct:.04, radius:190}}},
        {name:'Smite',        cost:540,  desc:'Double damage against bosses.',                     mods:{bossMul:2, type:'holy'}},
        {name:'Radiant Burst',cost:1700, desc:'Every 20s: a burst of light hits every enemy on the map for 180.', mods:{ability:{id:'radiantBurst', every:20, dmg:180}}},
      ]},
    ],
  },
};

/* the hero: your character, powered by your real-life stats (T = computeStats()).
   Strength = damage, Vitality = HP/regen, Agility = move speed, Intelligence = ability power and cooldowns,
   Focus = crit chance, Charisma = shorter respawn. */
const SIEGE_HERO = {
  scale: 0.40,
  block: 2,              // enemies the hero can hold at once
  range: 34,             // melee reach (px)
  stats(T){
    return {
      damage:   10 + T.str.total*1.1,
      maxHp:    160 + T.vit.total*9,
      regen:    2 + T.vit.total*0.12,
      speed:    Math.min(150, 62 + T.agi.total*1.2),
      power:    1 + T.int.total*0.035,
      cdr:      Math.min(.45, T.int.total*0.007),
      crit:     Math.min(.55, .05 + T.foc.total*0.006),
      respawn:  Math.max(6, 18 - T.cha.total*0.18),
      rate:     0.85,
    };
  },
  /* active abilities (buttons). `has(u)` decides if the player has it (u = unlocked milestone grants).
     kind 'active' = always owned, keys Q and E in order; kind 'milestone' = earned in real life, keys 1, 2, 3 in order
     among the ones owned. (Iron Grip, Iron Lungs, Still Mind and Socialite are passives: no button, see heroStats().) */
  abilities: {
    shock:  {kind:'active',    icon:'💥', name:'Shockwave',      cd:14, has:()=>true,                         desc:'Damages and stuns enemies around the hero.'},
    rally:  {kind:'active',    icon:'📣', name:'Rallying Cry',   cd:22, has:()=>true,                         desc:'Towers near the hero attack 40% faster for 6s.'},
    sprint: {kind:'milestone', icon:'💨', name:'Sprint',         cd:10, has:u=>u.ability.includes('sprint'),  desc:'Run 2.6x faster for 2s, untouchable for the first second.'},
    arcane: {kind:'milestone', icon:'🔮', name:'Arcane Barrage', cd:12, has:u=>u.spell.includes('arcane'),    desc:'Homing missiles hit enemies across the map.'},
  },
  keys: {active:['q', 'e'], milestone:['1', '2', '3']},
};
