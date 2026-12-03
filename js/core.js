/* CHUD Leveling: save data, migration, stat math, and the core reward loop. */

/* ---------- helpers ---------- */
const xpToNext  = l => Math.round(60 * Math.pow(l, 1.4));
const maxHpFor  = l => 100 + (l-1)*5;
const statLevel = xp => Math.floor(Math.sqrt(xp/15)) + 1;
const pick = (table,l) => table.reduce((a,[lv,v]) => l>=lv ? v : a, table[0][1]);
const uid = () => Math.random().toString(36).slice(2,10) + Date.now().toString(36).slice(-4);
const esc = s => String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dayKey = (d=new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const parseDay = k => { const [y,m,d]=k.split('-').map(Number); return new Date(y,m-1,d); };
const daysBetween = (a,b) => Math.round((parseDay(b)-parseDay(a))/86400000);
const addDays = (k,n) => { const d=parseDay(k); d.setDate(d.getDate()+n); return dayKey(d); };
const guessStat = t => STAT_KEYS.find(k => STAT_GUESS[k].test(t)) || 'foc';
const zeroStats = () => ({str:0,vit:0,int:0,agi:0,foc:0,cha:0});
const clamp = (v,a,b) => Math.max(a, Math.min(b, v));

/* ---------- state ---------- */
const KEY = 'chud.save';
const LEGACY_KEYS = ['ascend.save.v1'];

function freshState(){
  const q = (type,title,diff,stat,extra={}) => ({id:uid(), type, title, notes:'', diff, stat, done:false, streak:0, best:0, count:0, today:0, created:Date.now(), ...extra});
  return {
    v:SAVE_VERSION,
    name:'Player', level:1, xp:0, totalXp:0, gold:0, totalGold:0, hp:100,
    statXp:zeroStats(),            // EXP earned per stat from quests ("training")
    alloc:zeroStats(),             // free points the player spent
    statPoints:0,                  // unspent free points
    logs:[],                       // real-life activity logs
    profile:{bw:null},
    totalQuests:0, rewardsClaimed:0, flags:{}, achievements:{}, milestones:{},
    inventory:[], equip:{head:null, armor:null, weapon:null, accessory:null},
    cosmetics:['o_default','c_azure','e_none'], style:{outfit:'o_default', color:'c_azure', effect:'e_none'},
    gate:{num:1, lastRun:null, runs:0, clears:0, history:[]},
    siege:freshSiege(),
    hospital:null,                 // {since, reason} while admitted (see HOSPITAL in data.js)
    history:{}, log:[], lastDay:dayKey(), sound:true,
    quests:[
      q('daily','Drink 8 glasses of water','easy','vit'),
      q('daily','30 minute workout','normal','str'),
      q('daily','Study for 1 hour','normal','int'),
      q('daily','Meditate for 10 minutes','easy','foc'),
      q('habit','Take the stairs','easy','agi',{pos:true,neg:false}),
      q('habit','Reach out to a friend','easy','cha',{pos:true,neg:false}),
      q('habit','Doomscroll social media','normal','foc',{pos:false,neg:true}),
      q('todo','Clean your room','normal','foc'),
      q('todo','Finish a big project milestone','hard','foc'),
    ],
    rewards:[
      {id:uid(), title:'Watch an episode of a show', cost:30},
      {id:uid(), title:'1 hour of gaming', cost:60},
      {id:uid(), title:'Order takeout', cost:150},
    ],
  };
}

/* Siege (tower defense): lastReward = day the daily reward was claimed, best[mapId] = {stars, wave, win, lives} */
const freshSiege = () => ({lastReward:null, plays:0, wins:0, best:{}, history:[]});

/* Each step upgrades a save by one version. Never drop player data. */
const MIGRATIONS = {
  // v1 (Ascend) -> v2: six new stats, stat points, real-life logs
  1: d => {
    const st = d.stats || {};
    d.statXp = {str:st.str||0, vit:st.vit||0, int:st.int||0, agi:0, foc:(st.wis||0)+(st.dis||0), cha:st.cha||0};
    delete d.stats;
    (d.quests||[]).forEach(q => { if (q.stat==='wis' || q.stat==='dis') q.stat = 'foc'; });
    d.statPoints = Math.max(0, (d.level||1) - 1);   // retroactive free points for levels already earned
    d.alloc = zeroStats();
    d.logs = d.logs || [];
    d.v = 2;
    return d;
  },
  // v2 -> v3: Siege mode progress (nothing else changes)
  2: d => { d.siege = Object.assign(freshSiege(), d.siege); d.v = 3; return d; },
  // v3 -> v4: hospital (nobody starts admitted; the next hit below the line admits)
  3: d => { d.hospital = null; d.v = 4; return d; },
};
function migrate(d){
  if (!d.v) d.v = 1;
  while (d.v < SAVE_VERSION && MIGRATIONS[d.v]) d = MIGRATIONS[d.v](d);
  const f = freshState();
  for (const k in f) if (d[k] === undefined) d[k] = f[k];
  for (const k of ['statXp','alloc']) d[k] = Object.assign(zeroStats(), d[k]);
  d.profile = Object.assign({bw:null}, d.profile);
  d.equip = Object.assign({head:null, armor:null, weapon:null, accessory:null}, d.equip);   // saves from before the head slot gain it empty
  d.style = Object.assign({outfit:'o_default', color:'c_azure', effect:'e_none'}, d.style);
  d.gate = Object.assign({num:1, lastRun:null, runs:0, clears:0, history:[]}, d.gate);
  d.siege = Object.assign(freshSiege(), d.siege); d.siege.best = d.siege.best || {};
  d.flags = d.flags || {};
  return d;
}

let S;
function load(){
  let raw = null, from = null;
  try {
    raw = localStorage.getItem(KEY);
    if (!raw) for (const k of LEGACY_KEYS) { raw = localStorage.getItem(k); if (raw) { from = k; break; } }
  } catch(e){}
  if (raw) { try { S = migrate(JSON.parse(raw)); if (from) { save(); console.info('Migrated save from', from); } return; } catch(e){ console.error('Save load failed', e); } }
  S = freshState();
}
function save(){ try { localStorage.setItem(KEY, JSON.stringify(S)); } catch(e){} }


/* ---------- real-life stat bonuses ---------- */
const soft = x => x <= 30 ? x : 30 + (x-30)*0.5;   // diminishing returns past 30
function logsOf(type){ return S.logs.filter(l => l.type === type); }
function sumOf(type, k){ return logsOf(type).reduce((a,l) => a + (+l[k]||0), 0); }
function maxOf(type, k){ return logsOf(type).reduce((a,l) => Math.max(a, +l[k]||0), 0); }
function bestLift(lift){ return S.logs.filter(l=>l.type==='lift'&&l.lift===lift).reduce((a,l)=>Math.max(a,+l.kg||0),0); }
function bodyweight(){ return S.profile.bw || (S.logs.filter(l=>l.type==='lift'&&l.bw).sort((a,b)=>b.t-a.t)[0]||{}).bw || null; }
function studyStreaks(){
  const days = new Set(logsOf('study').filter(l=>+l.hours>0).map(l=>l.date));
  let best = 0, run = 0, prev = null;
  [...days].sort().forEach(d => { run = (prev && daysBetween(prev,d)===1) ? run+1 : 1; best = Math.max(best, run); prev = d; });
  let cur = 0, k = dayKey(); if (!days.has(k)) k = addDays(k,-1);
  while (days.has(k)) { cur++; k = addDays(k,-1); }
  return {cur, best};
}
/* returns {stat: [{label, value}]} so the character sheet can show where points came from */
function realLifeParts(){
  const p = {str:[],vit:[],int:[],agi:[],foc:[],cha:[]};
  const bw = bodyweight(), b = bestLift('bench'), sq = bestLift('squat'), dl = bestLift('deadlift');
  if (bw && (b||sq||dl)) p.str.push({label:`Big 3 total ${b+sq+dl} kg = ${((b+sq+dl)/bw).toFixed(2)}× BW`, value:Math.round((b+sq+dl)/bw*5)});
  const cardio = sumOf('cardio','min'), steps = sumOf('steps','steps'), goodSleep = logsOf('sleep').filter(l=>+l.hours>=7).length;
  if (cardio) p.vit.push({label:`${Math.round(cardio/60*10)/10} h cardio`, value:Math.floor(cardio/60)});
  if (steps) p.vit.push({label:`${steps.toLocaleString()} steps`, value:Math.floor(steps/100000)});
  if (goodSleep) p.vit.push({label:`${goodSleep} nights of 7h+ sleep`, value:Math.floor(goodSleep/5)});
  const study = sumOf('study','hours'), courses = logsOf('course').length, exams = logsOf('exam').length;
  if (study) p.int.push({label:`${study} h studied`, value:Math.floor(study/2)});
  if (courses) p.int.push({label:`${courses} course${courses>1?'s':''} finished`, value:courses*4});
  if (exams) p.int.push({label:`${exams} exam${exams>1?'s':''}`, value:exams*2});
  const km = sumOf('run','km'), sport = sumOf('sports','min'), mob = sumOf('mobility','min');
  if (km) p.agi.push({label:`${Math.round(km*10)/10} km run`, value:Math.floor(km/5)});
  if (sport) p.agi.push({label:`${Math.round(sport/60*10)/10} h sports`, value:Math.floor(sport/90)});
  if (mob) p.agi.push({label:`${Math.round(mob/60*10)/10} h mobility`, value:Math.floor(mob/120)});
  const dw = sumOf('deepwork','min'), rd = sumOf('reading','min'), md = sumOf('meditation','min');
  if (dw) p.foc.push({label:`${Math.round(dw/60*10)/10} h deep work`, value:Math.floor(dw/120)});
  if (rd) p.foc.push({label:`${Math.round(rd/60*10)/10} h reading`, value:Math.floor(rd/120)});
  if (md) p.foc.push({label:`${Math.round(md/60*10)/10} h meditation`, value:Math.floor(md/60)});
  const ev = logsOf('social').filter(l=>l.kind!=='network').length, net = logsOf('social').filter(l=>l.kind==='network').length, lang = sumOf('language','min');
  if (ev) p.cha.push({label:`${ev} social event${ev>1?'s':''}`, value:Math.floor(ev/2)});
  if (net) p.cha.push({label:`${net} networking event${net>1?'s':''}`, value:net});
  if (lang) p.cha.push({label:`${Math.round(lang/60*10)/10} h language practice`, value:Math.floor(lang/90)});
  for (const k of STAT_KEYS) { const t = statLevel(S.statXp[k]||0) - 1; if (t > 0) p[k].push({label:`Quest training`, value:t}); }
  return p;
}
/* ---------- shop: equipment + cosmetics ---------- */
const itemById = id => ITEMS.find(i => i.id === id);
const cosById  = id => COSMETICS.find(c => c.id === id);
function gearRaw(){
  const g = zeroStats();
  for (const slot in S.equip) { const it = itemById(S.equip[slot]); if (it) for (const k in it.stats) g[k] += it.stats[k]; }
  return g;
}
function chaDiscount(T){ return Math.min(CHA_DISCOUNT_MAX, (T || computeStats()).cha.total * CHA_DISCOUNT_PER_POINT); }
function priceOf(cost, T){ return Math.max(0, Math.round(cost * (1 - chaDiscount(T)))); }
function buyItem(id){
  const it = itemById(id) || cosById(id); if (!it) return false;
  const isCos = !!cosById(id), owned = isCos ? S.cosmetics.includes(id) : S.inventory.includes(id);
  const price = priceOf(it.cost); if (owned || S.gold < price) return false;
  S.gold -= price;
  if (isCos) { S.cosmetics.push(id); S.style[it.kind] = id; }
  else S.inventory.push(id);                 // the shop only buys; equipping happens on the Hero tab
  addLog(`Bought ${it.name}  −${price} G`, '');
  return true;
}
function equipItem(id){
  const it = itemById(id); if (it && S.inventory.includes(id)) { S.equip[it.slot] = S.equip[it.slot]===id ? null : id; return true; }
  const c = cosById(id); if (c && S.cosmetics.includes(id)) { S.style[c.kind] = id; return true; }
  return false;
}
/* loot from gate runs: an unowned item near the given tier, or null */
function rollLoot(tier){
  const pool = ITEMS.filter(i => !S.inventory.includes(i.id) && i.tier <= tier && i.tier >= tier-1);
  const any = pool.length ? pool : ITEMS.filter(i => !S.inventory.includes(i.id) && i.tier <= tier);
  return any.length ? any[Math.floor(Math.random()*any.length)] : null;
}
const styleOf = kind => cosById(S.style[kind]) || COSMETICS.find(c => c.kind===kind && c.cost===0);
/* Total = level stats + allocated points + real-life bonuses + equipment (gear capped at 25% of the total) */
function computeStats(){
  const parts = realLifeParts(), gr = gearRaw(), T = {};
  for (const k of STAT_KEYS) {
    const level = 4 + S.level;
    const alloc = S.alloc[k]||0;
    const real = Math.floor(soft(parts[k].reduce((a,x)=>a+x.value,0)));
    const base = level + alloc + real;
    const gearCap = Math.round(base/3);              // gear <= 25% of the final total
    const gear = Math.min(gr[k]||0, gearCap);
    T[k] = {level, alloc, real, gear, gearRaw:gr[k]||0, gearCap, total:base+gear, parts:parts[k]};
  }
  return T;
}

/* ---------- core reward loop ---------- */
function addLog(text, cls=''){ S.log.unshift({t:Date.now(), text, cls}); S.log.length = Math.min(S.log.length, 200); }
let pendingLevelUp = null;   // {from, rank} — UI shows the level-up screen
function award(xp, gold, stat, text, countQuest=true){
  S.xp += xp; S.totalXp += xp; S.gold += gold; S.totalGold += gold;
  if (stat) S.statXp[stat] = (S.statXp[stat]||0) + xp;
  if (countQuest) S.totalQuests++;
  const k = dayKey(); S.history[k] = (S.history[k]||0) + 1;
  S.hp = Math.min(maxHpFor(S.level), S.hp + 2);
  addLog(`${text}  +${xp} XP · +${gold} G`, 'pos');
  const oldLevel = S.level, oldRank = pick(RANKS,S.level);
  while (S.xp >= xpToNext(S.level)) { S.xp -= xpToNext(S.level); S.level++; }
  if (S.level > oldLevel) {
    const gained = S.level - oldLevel;
    S.statPoints += gained;
    S.hp = maxHpFor(S.level);
    addLog(`Reached level ${S.level}! +${gained} to all stats, +${gained} stat point${gained>1?'s':''}`, 'pos');
    pendingLevelUp = pendingLevelUp || {from:oldLevel, rank:oldRank};
  }
}
function unaward(xp, gold, stat, text, countQuest=true){
  S.xp = Math.max(0, S.xp - xp); S.totalXp = Math.max(0, S.totalXp - xp);
  S.gold = Math.max(0, S.gold - gold); S.totalGold = Math.max(0, S.totalGold - gold);
  if (stat) S.statXp[stat] = Math.max(0, (S.statXp[stat]||0) - xp);
  if (countQuest) S.totalQuests = Math.max(0, S.totalQuests - 1);
  const k = dayKey(); S.history[k] = Math.max(0, (S.history[k]||0) - 1);
  addLog(`Undid: ${text}  −${xp} XP`, 'neg');
}
function damage(n, reason){
  S.hp -= n;
  addLog(`${reason}  −${n} HP`, 'neg');
  const f = S.hp <= 0 ? faint() : null;
  admitIfLow(reason);
  return f;
}
function faint(){
  const lostXp = Math.floor(S.xp * .5), lostGold = Math.floor(S.gold * .25);
  S.xp -= lostXp; S.gold -= lostGold; S.hp = 1; S.flags.fainted = true;   // you wake up in the hospital
  addLog(`You fainted! Lost ${lostXp} XP and ${lostGold} G`, 'neg');
  return {lostXp, lostGold};
}

/* ---------- hospital ---------- */
let pendingHospital = null;   // 'in' | 'out': the UI shows the matching screen once
const dischargeHp = () => HOSPITAL.dischargeAt(maxHpFor(S.level));
function admitIfLow(reason){
  if (S.hospital || S.hp >= HOSPITAL.admitBelow) return false;
  S.hospital = {since:Date.now(), reason:reason || 'Low HP'};
  addLog(`Admitted to the hospital (${S.hp} HP)`, 'neg');
  pendingHospital = 'in';
  return true;
}
function checkDischarge(){
  if (!S.hospital || S.hp < dischargeHp()) return false;
  S.hospital = null;
  addLog(`Discharged from the hospital (${S.hp} HP)`, 'pos');
  pendingHospital = 'out';
  return true;
}
/* extra HP for real-life work while admitted (0 when not admitted) */
function hospitalHeal(n){
  if (!S.hospital || !(n > 0)) return 0;
  const before = S.hp; S.hp = Math.min(maxHpFor(S.level), S.hp + n);
  return S.hp - before;
}
/* take a hospital heal back when its quest or log is undone; if that drops you under the discharge line you go back in */
function unheal(n, reason){
  if (!n) return;
  S.hp = Math.max(1, S.hp - n);
  if (!S.hospital && S.hp < dischargeHp()) {
    S.hospital = {since:Date.now(), reason};
    addLog(`Back to the hospital (${S.hp} HP)`, 'neg');
    pendingHospital = 'in';
  }
}
function buyMed(id){
  const m = HOSPITAL.meds.find(x => x.id === id); if (!m || !S.hospital) return null;
  const price = priceOf(m.cost); if (S.gold < price) return null;
  S.gold -= price;
  const mhp = maxHpFor(S.level), before = S.hp;
  S.hp = m.heal === 'full' ? mhp : Math.min(mhp, S.hp + m.heal);
  addLog(`${m.icon} ${m.name}  −${price} G · +${S.hp - before} HP`, '');
  return {m, price, healed:S.hp - before};
}
function rewardFor(q){
  const d = DIFF[q.diff];
  const mult = q.type==='daily' ? 1 + Math.min(q.streak,10)*.05 : 1;
  return {xp:Math.round(d.xp*mult), gold:Math.round(d.gold*mult), mult};
}
function activeStreak(s){
  const d = new Date(); if (!(s.history[dayKey(d)]>0)) d.setDate(d.getDate()-1);
  let n=0; while (s.history[dayKey(d)]>0) { n++; d.setDate(d.getDate()-1); } return n;
}
let pendingToasts = [];
function checkAchievements(){
  const T = computeStats();
  for (const a of ACH) {
    if (!S.achievements[a.id] && a.test(S, T)) {
      S.achievements[a.id] = Date.now(); S.gold += 25; S.totalGold += 25;
      addLog(`Achievement unlocked: ${a.name}  +25 G`, 'pos');
      pendingToasts.push(['Achievement unlocked', `${a.icon} ${a.name} — +25 G`]);
    }
  }
}

/* ---------- milestones ---------- */
let pendingUnlocks = [];
function milestoneProgress(m){ try { const [v,goal,unit] = m.progress(); return {v:Math.round(v*10)/10, goal, unit, pct:Math.min(1, v/goal)}; } catch(e){ return {v:0, goal:1, unit:'', pct:0}; } }
function checkMilestones(){
  for (const m of MILESTONES) {
    if (S.milestones[m.id]) continue;               // unlocks are permanent, even if logs are deleted later
    const p = milestoneProgress(m);
    if (p.v >= p.goal) { S.milestones[m.id] = Date.now(); addLog(`Milestone unlocked: ${m.name}`, 'pos'); pendingUnlocks.push(m); }
  }
}
/* everything the gate needs to know about unlocks */
function unlocked(kind){ return MILESTONES.filter(m => S.milestones[m.id] && m.grants[kind]).map(m => m.grants[kind]); }
function hasUnlock(id){ return MILESTONES.some(m => S.milestones[m.id] && Object.values(m.grants).includes(id)); }

/* ---------- logs ---------- */
function addRealLog(type, data){
  const def = LOG_TYPES[type];
  const entry = {id:uid(), type, t:Date.now(), date:data.date || dayKey(), ...data};
  if (type==='lift') {
    const prev = bestLift(entry.lift);
    entry.pr = +entry.kg > prev;
    if (entry.bw) S.profile.bw = +entry.bw;
  }
  let xp = def.xp(entry); if (entry.pr) xp += 30;
  const gold = Math.round(xp/3);
  entry.award = {xp, gold};
  S.logs.push(entry);
  // stat growth from logs comes from realLifeParts(), so don't also count it as quest training
  award(xp, gold, null, `${def.icon} ${def.name}: ${def.sum(entry)}${entry.pr?' (PR!)':''}`, false);
  const heal = hospitalHeal(HOSPITAL.logHeal); if (heal) entry.award.heal = heal;
  return entry;
}
function deleteRealLog(id){
  const e = S.logs.find(l=>l.id===id); if (!e) return;
  S.logs = S.logs.filter(l=>l.id!==id);
  if (e.award) unaward(e.award.xp, e.award.gold, null, `${LOG_TYPES[e.type].name} log`, false);
  if (e.award && e.award.heal) unheal(e.award.heal, 'Deleted a log');
}

/* ---------- day rollover: punish missed dailies, reset ---------- */
function processDay(){
  const today = dayKey();
  if (S.lastDay === today) return null;
  const gap = Math.max(1, daysBetween(S.lastDay, today));
  const missed = []; let dmg = 0;
  for (const q of S.quests) {
    if (q.type === 'daily') {
      const extraDays = Math.min(gap-1, 2);
      if (!q.done) { missed.push(q.title); dmg += DIFF[q.diff].dmg; q.streak = 0; }
      if (extraDays > 0) { dmg += DIFF[q.diff].dmg * extraDays; q.streak = 0; }
      q.done = false; q.award = null;
    }
    if (q.type === 'habit') q.today = 0;
  }
  S.lastDay = today;
  let fainted = null;
  if (dmg > 0) fainted = damage(dmg, `Missed ${missed.length} daily quest${missed.length===1?'':'s'}`);
  save();
  return dmg > 0 ? {missed, dmg, gap, fainted} : null;
}
