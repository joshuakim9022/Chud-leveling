/* CHUD Leveling: Siege (tower defense) configuration. Everything that defines content lives here, so new
   towers, enemies, waves and maps are added by editing these tables. js/siege.js is the engine.

   COORDINATES. A map is one illustrated background image. Every position in a map (path waypoints, build pads,
   portal, base) is normalized: [x, y] as a share (0-1) of the image's width and height, so it stays on the art
   at any size. The engine's world is the image in its own pixels (world x = nx * size.w), so speeds, ranges
   and radii below are in image pixels. The ground is drawn at an isometric tilt: ranges are ellipses (isoY).

   DAMAGE TYPES (SIEGE_DAMAGE): physical is reduced by armor, shadow ignores it, light is reduced by armor unless
   the hit pierces, and every light hit splashes a share of itself around the target. Enemy `armor` is the share
   of damage it blocks (0-0.9). Damage numbers take the type's colour (crits are bigger, with a "!").

   UPGRADE MODS. Each upgrade tier has `mods`, merged into the tower's stats in order:
     keys ending in Mul multiply (damageMul: 1.4 = +40%), other numbers add (crit: .2 = +20 points),
     objects merge field by field (later tiers override), strings/booleans replace.
   Mods the engine understands (see statsOf/towerHit/onHitEffects in siege.js):
     damage, damageMul, rateMul (attack interval, < 1 is faster), rangeMul, type ('physical'|'shadow'|'light'),
     crit (chance), critMul (x the base 2x crit), pierce (ignore all armor), armorPen (ignore this share of armor),
     eliteMul (damage x vs bosses and elites), execute (kill non-boss enemies under this HP share),
     pressureMul (damage x vs enemies that are slowed, stunned or were just pulled),
     slow {pct, dur}, shred {id, pct, max} (each hit strips pct armor, up to max stacks per id),
     dot {id, type, dps | pct (of the hit), dur, max} (stacking damage over time; a new hit refreshes it),
     cleave {count, pct, radius}, lightEdge {pct, radius} (bonus light damage to everything near the target),
     grip {every, track, slow, dur} (every Nth attack pulls the target back `track` of the road, non-bosses only),
     slam {every, dmg, radius, shred:{pct, max}} (every Nth attack: shadow AoE that strips armor),
     dominion {amp, slow} (enemies in range take amp x damage from everything and move slower),
     terror {pct, atk, dur} (enemies entering range: slower, and their attacks and stomps are slower),
     arise {chance, max, hp, dmg, dur, knight, knightHp, knightDmg, gold, rateMul} (kills in range rise as shadows, see
       SIEGE_SHADES; knight = share of raises that become knights; gold = bonus per kill in range),
     barrier {hp, cap, regen, dr, reflect, radius, reform} (a blocker on the road; the player can drag it),
     aura {rateMul, radius, fastCrit} (this tower and towers in radius attack faster, + crit vs fast enemies),
     healHero {pct, radius}, ability {id, every, ...} (tier-5 powers: marshal, crush, blitz, swordWave, aegis,
     radiance; see ABILITY in siege.js). Each tier also has an `icon` and a one-line `desc` for the panel.
   Path rules: one path can reach tier 5, a second path up to tier 2, the third locks. */

const SIEGE_RULES = {
  lives: 20,
  sellRefund: 0.7,          // share of everything spent on a tower that selling returns
  earlyGoldPerSec: 2,       // calling the next wave early pays this per second left on the countdown
  stars: [18, 10, 1],       // lives left needed for 3 / 2 / 1 stars (a win always gets at least 1)
  isoY: 0.62,               // ranges are ellipses: vertical radius = range * isoY (the ground is tilted)
  fastSpeed: 45,            // enemies at least this fast count as "fast" (Hunter's Sense)
  /* rewards in the main app (once per day, after the dailies): gold and EXP */
  reward(r){ const g = 30 + r.wave*5 + (r.win ? 40 + r.stars*25 : 0), xp = 15 + r.wave*3 + (r.win ? 20 + r.stars*12 : 0); return {gold:Math.round(g), xp:Math.round(xp)}; },
};

/* damage types. armor: reduced by enemy armor. splash: every hit of this type also hits enemies within radius
   for pct of its damage. color: the damage numbers. */
const SIEGE_DAMAGE = {
  physical:{name:'Physical', color:'#ffffff', armor:true},
  shadow:  {name:'Shadow',   color:'#b48cff', armor:false},
  light:   {name:'Light',    color:'#ffd166', armor:true, splash:{pct:.3, radius:36}},
};

/* enemies. hp is at wave 1; each wave has an hp multiplier. speed in px/s, armor = share of physical/light damage
   blocked, dps is damage per second dealt to whatever is blocking them, leak = lives lost on reaching the exit,
   size = body radius. elite: takes the eliteMul bonus (Judgement Strike). */
const SIEGE_ENEMIES = {
  basic:   {name:'Grunt',      art:'grunt',    hp:45,   speed:30, armor:.10, bounty:8,   leak:1,  dps:6,  size:12},
  fast:    {name:'Skitter',    art:'skitter',  hp:30,   speed:60, armor:0,   bounty:7,   leak:1,  dps:4,  size:10},
  tank:    {name:'Brute',      art:'brute',    hp:280,  speed:20, armor:.30, bounty:28,  leak:2,  dps:16, size:17, elite:true},
  armored: {name:'Ironback',   art:'ironback', hp:130,  speed:27, armor:.65, bounty:20,  leak:2,  dps:9,  size:14, elite:true},
  swarm:   {name:'Mite',       art:'mite',     hp:10,   speed:46, armor:0,   bounty:3,   leak:1,  dps:2,  size:8, spread:20},
  boss:    {name:'Gate Tyrant',art:'tyrant',   hp:1600, speed:13, armor:.40, bounty:350, leak:20, dps:70, size:28, boss:true,   // leak 20: it must be killed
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
         Balance (bot runs on Neon Breach, Dec 2026, after the tower redesign; build/upgrade list executed as gold allows,
         waves called early, no hero): bonuses were raised (30..108 -> 45..335) so a focused tier 5 is affordable on wave
         12-13: the bot bought its tier 5 on wave 12 or 13 in every run (on wave 15 with the old bonuses).
         18 base towers with no upgrades still lose on the boss wave. "8 towers, then one tower to 5/2, then fill": Ruler's Authority, Sword Dance and S-Rank Aura win with
         20 lives, Monarch's Daggers wins with 8; the blocker paths (Shadow Extraction, Golden Aegis) lose on the last
         waves when the bot leans on them alone (it never drags the barrier to a choke point). Spreading gold over 2/2
         upgrades on all 18 towers wins with 20 lives. Each tower has two winning tier-5 paths and one support path. */
      {hp:1.00, bonus:45, wait:14, groups:[['basic',8,1.5,0]]},
      {hp:1.05, bonus:65, wait:14, groups:[['basic',10,1.2,0], ['fast',4,1.0,6]]},
      {hp:1.10, bonus:85, wait:14, groups:[['fast',12,0.8,0], ['basic',6,1.4,4]]},
      {hp:1.15, bonus:105, wait:15, groups:[['basic',10,1.1,0], ['swarm',16,0.35,5]]},
      {hp:1.20, bonus:125, wait:15, groups:[['tank',2,4,0], ['basic',10,1.0,2]]},
      {hp:1.27, bonus:145, wait:15, groups:[['armored',6,2.0,0], ['basic',8,1.0,3]]},
      {hp:1.34, bonus:165, wait:15, groups:[['swarm',30,0.3,0], ['fast',8,0.8,5]]},
      {hp:1.42, bonus:185, wait:16, groups:[['tank',4,3.2,0], ['armored',4,2.4,2]]},
      {hp:1.55, bonus:210, wait:16, groups:[['fast',20,0.55,0], ['armored',6,2.0,4]]},
      {hp:1.65, bonus:235, wait:16, groups:[['tank',5,2.8,0], ['swarm',30,0.3,3], ['basic',12,0.9,6]]},
      {hp:1.75, bonus:260, wait:17, groups:[['armored',12,1.4,0], ['fast',12,0.7,3]]},
      {hp:1.86, bonus:285, wait:17, groups:[['tank',8,2.2,0], ['armored',6,2.0,4]]},
      {hp:1.96, bonus:310,wait:18, groups:[['swarm',50,0.22,0], ['fast',20,0.5,4], ['tank',3,3,8]]},
      {hp:2.04, bonus:335,wait:20, groups:[['armored',10,1.3,0], ['tank',5,2.4,3], ['basic',12,0.75,6]]},
      {hp:2.10, bonus:0,  wait:0,  boss:true, groups:[['basic',12,0.8,0], ['boss',1,1,6], ['armored',6,1.6,10], ['swarm',30,0.3,14]]},
    ],
  },
};

/* towers. art: atlas key + frames (names from tools/sprite-sheet.ps1, r<row>c<col>). Every tier: name, icon, cost,
   a one-line desc (shown in the upgrade panel) and mods (see UPGRADE MODS above). */
const SIEGE_TOWERS = {
  t1: {
    name: 'Shadow Blades', icon: '🗡️', cost: 100, color: '#b48cff',
    blurb: 'Fast twin-blade striker. Shadow damage ignores armor.',
    atlas: 'tower1', scale: 0.44,
    anims: {idle:['t1_r1c1','t1_r1c2','t1_r1c3'], attack:[['t1_r2c1','t1_r2c2','t1_r2c3'], ['t1_r3c1','t1_r3c2','t1_r3c3']]},
    base: {damage:11, type:'shadow', rate:0.45, range:135, crit:0, critMul:2},
    fx: {slash:0x9d6bff, hit:0xc9a9ff},
    paths: [
      {name:'Shadow Extraction', color:'#9d6bff', tiers:[
        {name:'Arise', icon:'💀', cost:150, desc:'Kills in range: 25% chance to rise as a Shadow Soldier for 12s (max 3).',
          mods:{arise:{chance:.25, max:3, hp:75, dmg:6, dur:12, knight:0, knightHp:210, knightDmg:15, gold:0}}},
        {name:'Shadow Storage', icon:'👥', cost:260, desc:'Up to 5 shadows. Shadows +35% HP, +25% damage.',
          mods:{arise:{max:5, hp:101, dmg:7.5}}},
        {name:'Knight Rank', icon:'⚔️', cost:430, desc:'15% of raises are Shadow Knights (210 HP, 15 dmg, cleave).',
          mods:{arise:{knight:.15}}},
        {name:'Soul Harvest', icon:'🪙', cost:610, desc:'Raise chance 45%. Every kill in range gives +2 gold.',
          mods:{arise:{chance:.45, gold:2}}},
        {name:"Marshal's Command", icon:'👑', cost:1750, desc:'Every 18s: raises up to 6 fallen enemies for 12s. All shadows attack 40% faster.',
          mods:{ability:{id:'marshal', every:18, count:6, dur:12, radiusMul:1.5, memory:20}, arise:{rateMul:1/1.4}}},
      ]},
      {name:"Ruler's Authority", color:'#6f8dff', tiers:[
        {name:'Telekinetic Grip', icon:'🧲', cost:110, desc:'Every 4th attack pulls the target back 15% of the road and slows it 25% for 1s.',
          mods:{grip:{every:4, track:.15, slow:.25, dur:1}}},
        {name:'Crushing Pressure', icon:'🗜️', cost:190, desc:'+25% damage to slowed or pulled enemies. +15% range.',
          mods:{pressureMul:1.25, rangeMul:1.15}},
        {name:'Gravity Slam', icon:'🌀', cost:370, desc:'Every 6th attack: 45 shadow damage around the target, strips 15% armor (3 stacks).',
          mods:{slam:{every:6, dmg:45, radius:52, shred:{pct:.15, max:3}}}},
        {name:"Ruler's Dominion", icon:'👁️', cost:540, desc:'Enemies in range take +20% damage from everything and move 15% slower.',
          mods:{dominion:{amp:1.2, slow:.15}}},
        {name:"Monarch's Crush", icon:'🌑', cost:1650, desc:'Every 20s: 220 shadow damage nearby, yanks enemies back 25% and stuns 1.5s.',
          mods:{ability:{id:'crush', every:20, dmg:220, radius:230, track:.25, stun:1.5, bossSlow:.4, bossDur:2}}},
      ]},
      {name:"Monarch's Daggers", color:'#ff5c7a', tiers:[
        {name:'Venom & Edge', icon:'🧪', cost:120, desc:'Hits apply a shadow bleed: 6 damage/s for 2s, stacks 3 times.',
          mods:{dot:{id:'venom', type:'shadow', dps:6, dur:2, max:3}}},
        {name:'Dagger Mastery', icon:'🗡️', cost:200, desc:'+30% attack speed. +20% crit chance (crits deal 2x).',
          mods:{rateMul:1/1.3, crit:.20}},
        {name:'Bloodlust', icon:'🩸', cost:380, desc:'Enemies entering range are terrified 2.5s: -20% speed, -15% attack speed.',
          mods:{terror:{pct:.20, atk:.15, dur:2.5}}},
        {name:'Mutilation', icon:'🔪', cost:540, desc:'Crits deal 3x. Hits execute non-boss enemies below 20% HP.',
          mods:{critMul:1.5, execute:.20}},
        {name:"Sovereign's Blitz", icon:'⚡', cost:1700, desc:'Every 10s: blinks through up to 5 enemies for 95 shadow crits. +15% crit.',
          mods:{ability:{id:'blitz', every:10, count:5, dmg:95}, crit:.15}},
      ]},
    ],
  },
  t2: {
    name: 'Sword Knight', icon: '🛡️', cost: 120, color: '#ffd166',
    blurb: 'Heavy melee swordsman. Physical damage (reduced by armor).',
    atlas: 'tower2', scale: 0.44,
    anims: {idle:['t2_r1c4','t2_r1c5','t2_r1c6'], attack:[['t2_r2c4','t2_r2c5','t2_r2c6'], ['t2_r3c4','t2_r3c5','t2_r3c6']]},
    base: {damage:34, type:'physical', rate:1.1, range:118, crit:0, critMul:2},
    fx: {slash:0xfff0b0, hit:0xffffff},
    paths: [
      {name:'Sword Dance', color:'#ff9f43', tiers:[
        {name:'Swift Footwork', icon:'👣', cost:130, desc:'Attack interval 1.1s → 0.9s.',
          mods:{rateMul:0.9/1.1}},
        {name:'Twin-Arc Slash', icon:'⚔️', cost:240, desc:'Each swing also hits up to 2 nearby enemies for 65%.',
          mods:{cleave:{count:2, pct:.65, radius:46}}},
        {name:'Armor Piercer', icon:'🎯', cost:400, desc:'Ignores 50% of armor. +15% damage.',
          mods:{armorPen:.5, damageMul:1.15}},
        {name:'Crimson Flow', icon:'🩸', cost:570, desc:'Hits bleed for 55% of the hit over 3s (2 stacks).',
          mods:{dot:{id:'crimson', type:'physical', pct:.55, dur:3, max:2}}},
        {name:'Tempest of Blades', icon:'🌪️', cost:1780, desc:'Every 12s: a sword wave sweeps the whole road for 340 physical damage.',
          mods:{ability:{id:'swordWave', every:12, dmg:340}}},
      ]},
      {name:'Golden Aegis', color:'#ffc94d', tiers:[
        {name:'Vanguard Stance', icon:'🛡️', cost:140, desc:'A golden barrier on the road holds 2 enemies (270 HP, +6 HP/s). Drag it to move it.',
          mods:{barrier:{hp:270, cap:2, regen:6, radius:16, reform:8}}},
        {name:'Intimidating Presence', icon:'📯', cost:230, desc:'Barrier holds 4 and pulls in enemies from wider.',
          mods:{barrier:{cap:4, radius:30}}},
        {name:'Golden Bulwark', icon:'🧱', cost:380, desc:'Barrier takes 50% less damage. 430 HP.',
          mods:{barrier:{dr:.5, hp:430}}},
        {name:'Radiant Counter', icon:'🪞', cost:570, desc:'Barrier reflects 65% of damage taken. +15 HP/s.',
          mods:{barrier:{reflect:.65, regen:15}}},
        {name:'Unbroken Will', icon:'👑', cost:1600, desc:'Every 18s: barrier invulnerable 5s, holds 4 more, and holds bosses.',
          mods:{ability:{id:'aegis', every:18, dur:5, cap:4}}},
      ]},
      {name:'S-Rank Aura', color:'#ffe08a', tiers:[
        {name:"Light's Edge", icon:'🌟', cost:120, desc:'Hits deal +40% bonus light damage in a small splash.',
          mods:{lightEdge:{pct:.4, radius:40}}},
        {name:"Hunter's Sense", icon:'🦅', cost:220, desc:'Towers within 180: +20% attack speed, +10% crit vs fast enemies.',
          mods:{aura:{rateMul:1/1.2, radius:180, fastCrit:.10}}},
        {name:'Purifying Light', icon:'💖', cost:360, desc:'Heals your hero 4% HP/s within 190. Hits strip 15% armor.',
          mods:{healHero:{pct:.04, radius:190}, shred:{id:'purify', pct:.15, max:6}}},
        {name:'Judgement Strike', icon:'⚖️', cost:560, desc:'Attacks become light that ignores armor. 2x vs bosses and elites.',
          mods:{type:'light', pierce:true, eliteMul:2}},
        {name:"Sovereign's Radiance", icon:'☀️', cost:1700, desc:'Every 20s: a flash hits every enemy for 190 light and slows 25% for 2.5s.',
          mods:{ability:{id:'radiance', every:20, dmg:190, slow:.25, dur:2.5}}},
      ]},
    ],
  },
};

/* shadows raised by Shadow Blades (Shadow Extraction). Their HP and damage come from the tower's `arise` mod.
   Art: assets/atlas/shadows (tools/sprite-sheet.ps1 -Gray, from art-src/shadows-sheet.jpg). Frames are single
   poses; `face` is the way a frame looks (-1 left, 1 right), so it can be flipped toward the target.
   Shadows are blockers: they hold `cap` enemies, step out to meet enemies near their post, never hold bosses. */
const SIEGE_SHADES = {
  atlas: 'shadows',
  rise: 0.5, fade: 0.7,        // seconds of the spawn (purple rising) and death (fade) animations
  soldier: {name:'Shadow Soldier', scale:.33, r:9,  cap:1, rate:.45,
    frames:{idle:'sh_r1c1', rise:'sh_r2c1', die:'sh_r2c2', attack:[['sh_r1c2', 1]]}, face:-1},
  knight:  {name:'Shadow Knight',  scale:.35, r:11, cap:2, rate:.6, cleave:{count:2, pct:.6, radius:42},
    frames:{idle:'sh_r1c3', rise:'sh_r1c3', die:'sh_r2c4', attack:[['sh_r1c4', 1], ['sh_r2c3', -1]]}, face:-1},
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
