/* CHUD Leveling: screens, modals, and user actions. */

let tab = 'quests';
try { tab = localStorage.getItem('chud.tab') || localStorage.getItem('ascend.tab') || 'quests'; } catch(e){}
/* line icons (24x24, stroked with currentColor); ico(name) returns the inline SVG */
const ICONS = {
  quests:'<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="m13 19 6-6M16 16l4 4M19 21l2-2"/><path d="M9.5 17.5 21 6V3h-3L6.5 14.5"/><path d="m11 19-6-6M8 16l-4 4M5 21l-2-2"/>',
  log:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v18M12.5 8h3M12.5 12h3"/>',
  gate:'<circle cx="12" cy="12" r="9.5"/><path d="M12 12a1.6 1.6 0 1 1 1.6 1.6 3.4 3.4 0 1 1 3.3-3.4 5.6 5.6 0 1 1-5.4-5.6"/>',
  siege:'<path d="M4 21V9h3V6h2v3h2V6h2v3h2V6h2v3h3v12z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4M4 13h16"/>',
  hero:'<circle cx="12" cy="5" r="2.5"/><path d="M12 8.5v7m0 0-3.5 6m3.5-6 3.5 6M6.5 11.5l5.5-2.5 5.5 2.5"/>',
  shop:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5.5" stroke-opacity=".55"/><path d="M12 9v6"/>',
  journal:'<path d="M18 17V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v2h4"/><path d="M7 5v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2H11v2a2 2 0 0 1-4 0"/><path d="M10.5 8h4M10.5 12h4"/>',
  sound:'<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  mute:'<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9 5 6M21 9l-5 6"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  hospital:'<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
};
const ico = k => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]||''}</svg>`;
/* tab id, icon, label, icon colour */
const TABS = [['quests','quests','Quests','#e8f6ff'],['log','log','Log','#ffd34d'],['gate','gate','Gate','#8c9bff'],['siege','siege','Siege','#ff7ab8'],
  ['hero','hero','Hero','#ff9f43'],['shop','shop','Shop','#ffc94d'],['journal','journal','Journal','#ffb35c']];

/* ---------- small UI helpers ---------- */
const $ = id => document.getElementById(id);
function floatAt(el, text, color){
  if (!el || !el.getBoundingClientRect) return;
  const r = el.getBoundingClientRect();
  const f = document.createElement('div'); f.className='float'; f.textContent=text; f.style.color=color;
  f.style.left = (r.left + r.width/2) + 'px'; f.style.top = (r.top - 6) + 'px';
  document.body.appendChild(f); setTimeout(()=>f.remove(), 1200);
}
function toast(title, msg){
  const t = document.createElement('div'); t.className='toast'; t.innerHTML = `<b>${esc(title)}</b>${esc(msg)}`;
  $('toasts').appendChild(t); setTimeout(()=>{ t.style.transition='opacity .4s'; t.style.opacity=0; setTimeout(()=>t.remove(),400); }, 3600);
}
/* a toast with one button (stays a little longer so there's time to tap it) */
function toastAction(title, msg, label, fn){
  const t = document.createElement('div'); t.className='toast withact'; t.innerHTML = `<div><b>${esc(title)}</b>${esc(msg)}</div><button class="btn">${esc(label)}</button>`;
  const gone = () => { t.style.transition='opacity .4s'; t.style.opacity=0; setTimeout(()=>t.remove(),400); };
  t.querySelector('button').onclick = () => { gone(); fn(); };
  $('toasts').appendChild(t); setTimeout(gone, 7000);
}
function shakePlayer(){ const p=$('player'); p.classList.remove('shake'); void p.offsetWidth; p.classList.add('shake'); }
const modalQueue = [];
function openModal(html, lock=false){
  const m = $('modal'); m.innerHTML = html;
  if (lock) m.dataset.lock = '1'; else delete m.dataset.lock;
  $('modalBg').classList.add('show');
  const f = m.querySelector('input:not([type=checkbox]),textarea'); if (f && !('ontouchstart' in window)) setTimeout(()=>f.focus(), 30);
}
function closeModal(){
  $('modalBg').classList.remove('show');
  const next = modalQueue.shift(); if (next) setTimeout(next, 150);
}
function queueModal(fn){ if ($('modalBg').classList.contains('show')) modalQueue.push(fn); else fn(); }
/* run after any state change: save, surface level-ups/achievements, redraw */
function commit(){
  checkDischarge(); checkMilestones(); checkAchievements(); save(); render();
  flushHospital();
  while (pendingUnlocks.length) { const m = pendingUnlocks.shift(); setTimeout(()=>queueModal(()=>showUnlock(m)), 400); }
  if (pendingLevelUp) { const p = pendingLevelUp; pendingLevelUp = null; setTimeout(()=>queueModal(()=>showLevelUp(p.from, p.rank)), 350); }
  while (pendingToasts.length) { const [a,b] = pendingToasts.shift(); setTimeout(()=>{ toast(a,b); sfx.ach(); }, 500); }
}
const findQ = id => S.quests.find(q=>q.id===id);

/* ---------- actions (data-act="name" data-id="...") ---------- */
const ACTIONS = {
  tab(id){
    if (S.hospital && !HOSPITAL.open.includes(id)) { toast('You are in the hospital', 'Recover first: finish real-life quests or buy medicine.'); sfx.undo(); id = 'hospital'; }
    tab=id; try{localStorage.setItem('chud.tab',id)}catch(e){} render(); window.scrollTo(0,0);
  },
  toggle(id, el){
    const q = findQ(id); if (!q) return;
    if (!q.done) {
      const r = rewardFor(q);
      q.done = true; q.award = {xp:r.xp, gold:r.gold};
      const heal = hospitalHeal(HOSPITAL.questHeal[q.diff]); if (heal) { q.award.heal = heal; setTimeout(()=>floatAt(el, `+${heal} HP`, '#3ddc97'), 250); }
      if (q.type==='daily'){ q.streak++; q.best=Math.max(q.best||0,q.streak); }
      if (q.type==='todo') q.doneAt = Date.now();
      if (q.diff==='epic') S.flags.epic = true;
      q.count = (q.count||0)+1;
      award(r.xp, r.gold, q.stat, `✔ ${q.title}`);
      const dailies = S.quests.filter(x=>x.type==='daily');
      if (dailies.length && dailies.every(x=>x.done) && S.flags.perfectDay!==dayKey()) {
        S.flags.perfectDay = dayKey();
        if (dailies.length>=3) S.flags.perfect = true;
        S.gold += 20; S.totalGold += 20; addLog('All dailies cleared! Bonus +20 G','pos');
        setTimeout(()=>toast('Daily quests complete', S.gate.lastRun===dayKey() ? 'All dailies cleared: bonus +20 G' : "Bonus +20 G. Today's gate is open!"),300);
      }
      floatAt(el, `+${r.xp} XP`, '#4fb3ff'); sfx.done();
    } else {
      const a = q.award || rewardFor(q);
      q.done = false; q.award = null; q.count = Math.max(0,(q.count||0)-1);
      if (q.type==='daily'){ q.streak = Math.max(0,q.streak-1); }
      unaward(a.xp, a.gold, q.stat, q.title);
      unheal(a.heal, `Undid: ${q.title}`);
      floatAt(el, `−${a.xp} XP`, '#ff5c7a'); sfx.undo();
    }
    commit();
  },
  plus(id, el){
    const q = findQ(id); if (!q) return;
    const r = rewardFor(q); q.count=(q.count||0)+1; q.today=(q.today||0)+1;
    if (q.diff==='epic') S.flags.epic = true;
    award(r.xp, r.gold, q.stat, `＋ ${q.title}`);
    const heal = hospitalHeal(HOSPITAL.questHeal[q.diff]); if (heal) setTimeout(()=>floatAt(el, `+${heal} HP`, '#3ddc97'), 250);
    floatAt(el, `+${r.xp} XP`, '#3ddc97'); sfx.done();
    commit();
  },
  minus(id, el){
    const q = findQ(id); if (!q) return;
    q.today=(q.today||0)-1;
    const f = damage(DIFF[q.diff].dmg, `− ${q.title}`);
    floatAt(el, `−${DIFF[q.diff].dmg} HP`, '#ff4d6d'); sfx.hurt(); shakePlayer();
    if (f) showFaint(f);
    commit();
  },
  edit(id){ openQuestForm(findQ(id)); },
  add(type){ openQuestForm(null, type); },
  clearDone(){ S.quests = S.quests.filter(q=>!(q.type==='todo'&&q.done)); save(); render(); },
  buy(id, el){
    const r = S.rewards.find(x=>x.id===id); if (!r || S.gold < r.cost) return;
    S.gold -= r.cost; S.rewardsClaimed++;
    addLog(`Claimed reward: ${r.title}  −${r.cost} G`, '');
    floatAt(el, `−${r.cost} G`, '#ffc94d'); sfx.buy();
    toast('Reward claimed', `Enjoy: ${r.title}`);
    commit();
  },
  editReward(id){ openRewardForm(S.rewards.find(x=>x.id===id)); },
  addReward(){ openRewardForm(null); },
  logNew(type){ openLogForm(type); },
  shopTab(id){ shopTab = id; render(); },
  buyItem(id, el){
    const it = itemById(id) || cosById(id), price = it ? priceOf(it.cost) : 0;
    if (!buyItem(id)) return;
    floatAt(el, `−${price} G`, '#ffc94d'); sfx.buy();
    if (it.slot) toastAction('Purchased', `${it.icon} ${it.name}`, 'Equip now', () => ACTIONS.equipNow(id));
    else toast('Purchased', `${it.icon} ${it.name}`);
    applyStyle(); commit();
  },
  /* "Equip now" after a purchase: equip it and jump to the Hero tab to see it on the character */
  equipNow(id){
    if (!itemById(id) || !S.inventory.includes(id)) return;
    if (S.equip[itemById(id).slot] !== id) equipItem(id);
    sfx.equip(); applyStyle(); closeModal(); tab = 'hero'; try { localStorage.setItem('chud.tab', 'hero'); } catch(e){}
    commit(); window.scrollTo(0, 0);
  },
  invSelect(id){ invSel = invSel === id ? null : id; render(); },
  equip(id){ if (equipItem(id)) { sfx.equip(); applyStyle(); commit(); } },
  gearSlot(slot){ shopTab = 'gear'; ACTIONS.tab('shop'); },
  slotPick(slot){ openSlotPicker(slot); },
  goShop(){ closeModal(); shopTab = 'gear'; ACTIONS.tab('shop'); },
  gearToggle(id){ if (!equipItem(id)) return; sfx.equip(); applyStyle(); closeModal(); commit(); },
  enterGate(){ startGate(false); },
  playSiege(id){ startSiege(id); },
  buyMed(id, el){
    const r = buyMed(id); if (!r) return;
    floatAt(el, `+${r.healed} HP`, '#3ddc97'); sfx.buy();
    commit();
  },
  logDel(id, el){
    if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = 'Delete?'; el.classList.add('sure'); setTimeout(()=>{ if (el.isConnected){ delete el.dataset.sure; el.textContent='✕'; el.classList.remove('sure'); } }, 2500); return; }
    deleteRealLog(id); commit();
  },
  spend(k, el){
    if (S.statPoints <= 0 || !STATS[k]) return;
    S.statPoints--; S.alloc[k] = (S.alloc[k]||0) + 1;
    floatAt(el, `+1 ${STATS[k].short}`, STATS[k].color); sfx.stat();
    commit();
  },
  sound(){ AUDIO.toggleMute(); S.sound = !AUDIO.muted; save(); renderSoundBtn(); if (!AUDIO.muted) sfx.done(); },
  settings(){ openSettings(); },
  rename(){ openSettings(); },
  close(){ closeModal(); },
  install(){
    if (deferredInstall) {
      deferredInstall.prompt();
      deferredInstall.userChoice.finally(()=>{ deferredInstall = null; updateInstallBtn(); });
    } else if (isIOS()) {
      openModal(`<h3>Install on iPhone</h3>
        <div class="sysmsg"><ol style="margin:0;padding-left:18px;line-height:1.9">
          <li>Open this page in <b>Safari</b></li>
          <li>Tap the <b>Share</b> button (square with an arrow)</li>
          <li>Scroll down and tap <b>Add to Home Screen</b></li>
          <li>Tap <b>Add</b>. CHUD Leveling now opens like an app.</li></ol></div>
        <div class="mrow"><button class="btn" data-act="close">Got it</button></div>`);
    }
  },
};

// a soft tick on every button press (pointerdown so it feels instant); abilities in the gate stop propagation and skip this
document.addEventListener('pointerdown', e=>{ if (e.target.closest('button, [data-act]')) sfx.tap(); }, {passive:true});
document.addEventListener('click', e=>{
  const el = e.target.closest('[data-act]'); if (!el) return;
  const fn = ACTIONS[el.dataset.act]; if (fn) fn(el.dataset.id, el, e);
});
document.addEventListener('keydown', e=>{
  if (e.key==='Escape' && !$('modal').dataset.lock) closeModal();
  if ((e.key==='Enter' || e.key===' ') && e.target.matches('[role=button][data-act]')) { e.preventDefault(); e.target.click(); }
  if (e.key==='Enter' && e.target.matches('.quick input')) {
    const t = e.target.value.trim(); if (!t) return;
    const type = e.target.dataset.type;
    const q = {id:uid(), type, title:t, notes:'', diff:'normal', stat:guessStat(t), done:false, streak:0, best:0, count:0, today:0, created:Date.now()};
    if (type==='habit'){ q.pos=true; q.neg=false; q.diff='easy'; }
    S.quests.push(q); save(); render();
    const inp = document.querySelector(`.quick input[data-type="${type}"]`); if (inp) inp.focus();
  }
});
$('modalBg').addEventListener('click', e=>{ if (e.target.id==='modalBg' && !$('modal').dataset.lock) closeModal(); });

/* ---------- render ---------- */
const VIEWS = {};
function render(){
  if (S.hospital && !HOSPITAL.open.includes(tab)) tab = 'hospital';
  if (!S.hospital && tab === 'hospital') tab = 'quests';
  renderPlayer(); renderTabs();
  $('view').innerHTML = (VIEWS[tab] || VIEWS.quests)();
}
function renderSoundBtn(){ $('soundBtn').innerHTML = ico(AUDIO.muted ? 'mute' : 'sound'); $('soundBtn').setAttribute('aria-pressed', String(!AUDIO.muted)); }
function renderPlayer(){
  const need = xpToNext(S.level), mhp = maxHpFor(S.level), streak = activeStreak(S);
  $('player').innerHTML = `
    <button class="avatar" data-act="tab" data-id="hero" title="Open your hero" aria-label="Open your hero"><span class="hex"><span class="hex-img" style="background-image:url(${heroImg()})"></span></span></button>
    <div class="pmain">
      <div class="pname">
        <h2 data-act="rename" title="Click to rename">${esc(S.name)}</h2>
        <span class="title">${pick(TITLES,S.level)} • Rank ${pick(RANKS,S.level)}</span>
      </div>
      <div class="bars">
        <div class="bar xp"><i style="width:${Math.min(100,S.xp/need*100)}%"></i><span><b>EXP</b><em>${S.xp} / ${need}</em></span></div>
        <div class="bar hp"><i style="width:${Math.max(0,S.hp/mhp*100)}%"></i><span><b>HP</b><em>${Math.max(0,S.hp)} / ${mhp}</em></span></div>
      </div>
    </div>
    <div class="pstats">
      <div class="lvl">LEVEL <b>${S.level}</b></div>
      <span class="chip gold" title="Gold"><span class="coin"></span>${S.gold}</span>
      <div class="pchips"><span class="chip fire" title="Days in a row with at least one quest done">🔥 ${streak}</span>
        ${S.statPoints>0?`<button class="chip pts" data-act="tab" data-id="hero" title="Unspent stat points: spend them on the Hero tab">+${S.statPoints}</button>`:''}
        ${S.hospital?`<button class="chip hosp" data-act="tab" data-id="hospital" title="In the hospital until ${dischargeHp()} HP">🏥 Hospital</button>`:''}</div>
    </div>`;
}
function renderTabs(){
  const H = S.hospital, list = H ? [['hospital','hospital','Hospital','#ff3d68'], ...TABS] : TABS;
  $('tabs').innerHTML = list.map(([k,i,l,c])=>{
    const locked = H && !HOSPITAL.open.includes(k);
    const dot = !locked && ((k==='hero'&&S.statPoints>0) || (k==='gate'&&gateStatus().state==='ready') || (k==='siege'&&siegeReward().state==='ready'));
    return `<button class="tab ${tab===k?'on':''} ${locked?'locked':''} ${k==='hospital'?'hosp':''}" data-act="tab" data-id="${k}" style="--tic:${c}" ${tab===k?'aria-current="page"':''} ${locked?`title="Locked while you are in the hospital" aria-label="${l} (locked)"`:''}><span class="ti">${ico(locked?'lock':i)}</span><span class="tl">${l}</span>${dot?'<span class="dot" aria-label="needs attention"></span>':''}</button>`;
  }).join('');
}

/* ---------- quests ---------- */
function questCard(q){
  const st = STATS[q.stat]||STATS.foc;
  const r = q.done && q.award ? {xp:q.award.xp, mult:1} : rewardFor(q);
  const meta = [
    `<span class="tag ${q.diff}">${DIFF[q.diff].label}</span>`,
    `<span class="tag stat" style="--tc2:${st.color}">${st.icon} ${st.short}</span>`,
    q.type==='habit' ? '' : `<span class="tag">+${r.xp} XP</span>`,
    q.type==='daily' && q.streak>0 ? `<span class="tag streak">🔥 ${q.streak}${r.mult>1?` · ×${r.mult.toFixed(2)}`:''}</span>` : '',
    q.type==='habit' && q.today ? `<span class="tag" style="--tc2:${q.today>0?'#3ddc97':'#ff5c7a'}">today ${q.today>0?'+':''}${q.today}</span>` : '',
  ].join('');
  const body = `<div class="qb" data-act="edit" data-id="${q.id}" title="Edit"><div class="qt">${esc(q.title)}</div><div class="qm">${meta}</div></div>`;
  if (q.type==='habit') {
    return `<div class="q card" style="--sc:${st.color};--cc:${st.color}">${body}<div class="hbtns">
      <button class="hb plus" data-act="plus" data-id="${q.id}" ${q.pos?'':'disabled'} title="Did it" aria-label="Did it">+</button>
      <button class="hb minus" data-act="minus" data-id="${q.id}" ${q.neg?'':'disabled'} title="Slipped up" aria-label="Slipped up">−</button></div></div>`;
  }
  return `<div class="q card ${q.done?'done':''}" style="--sc:${st.color};--cc:${st.color}"><button class="check" data-act="toggle" data-id="${q.id}" title="Complete" aria-label="${q.done?'Mark not done':'Complete'}">${q.done?'✓':''}</button>${body}</div>`;
}
VIEWS.quests = function(){
  const dailies = S.quests.filter(q=>q.type==='daily');
  const habits  = S.quests.filter(q=>q.type==='habit');
  const todos   = S.quests.filter(q=>q.type==='todo' && !q.done);
  const done    = S.quests.filter(q=>q.type==='todo' && q.done).sort((a,b)=>(b.doneAt||0)-(a.doneAt||0));
  const dDone = dailies.filter(q=>q.done).length;
  const col = (type, title, sub, items, emptyMsg, extra='') => `
    <section class="panel qcol">
      <div class="panel-h"><div><h3>${title}</h3><div class="sub">${sub}</div></div><button class="iconbtn sm" data-act="add" data-id="${type}" title="New ${title.toLowerCase()} (all options)" aria-label="New ${title.toLowerCase()} with all options">${ico('plus')}</button></div>
      <div class="quick"><input data-type="${type}" placeholder="Quick add... press Enter" maxlength="120" enterkeyhint="done" aria-label="Quick add to ${title}"></div>
      <div class="list">${items.length ? items.map(questCard).join('') : `<div class="empty">${emptyMsg}</div>`}</div>
      ${extra}
    </section>`;
  return `<div class="cols">
    ${col('daily','Daily Quests', `${dDone}/${dailies.length} done • reset at midnight`, dailies, 'No dailies yet. Add something you want to do every day.')}
    ${col('habit','Habits', 'Tap + for good, − for bad', habits, 'Add habits you want to build or break.')}
    ${col('todo','Quests', 'One-time tasks', todos, 'Nothing on the board. Add a quest!',
      `<button class="addbox" data-act="add" data-id="todo"><span class="ab-h">${ico('plus')} New Bounty</span><span class="ab-c"><i>${ico('plus')}</i>Add a Quest</span></button>`
      + (done.length ? `<details class="done-list"><summary>Completed (${done.length})</summary><div class="list">${done.slice(0,30).map(questCard).join('')}</div>
      <div class="mrow" style="margin-top:8px"><button class="btn ghost" data-act="clearDone">Clear completed</button></div></details>` : ''))}
  </div>`;
};

/* ---------- real-life log ---------- */
VIEWS.log = function(){
  const ss = studyStreaks();
  const bw = bodyweight();
  const groups = LOG_GROUPS.map(([k, types])=>`
    <div class="lgroup" style="--sc:${STATS[k].color}">
      <div class="lgh">${STATS[k].icon} <b>${STATS[k].name}</b></div>
      <div class="lbtns">${types.map(t=>`<button class="lbtn" data-act="logNew" data-id="${t}"><span>${LOG_TYPES[t].icon}</span>${LOG_TYPES[t].name}</button>`).join('')}</div>
    </div>`).join('');
  const recent = [...S.logs].sort((a,b)=> (b.date.localeCompare(a.date)) || (b.t-a.t)).slice(0,40);
  const rows = recent.map(l=>{ const d = LOG_TYPES[l.type]; if (!d) return '';
    return `<div class="lrow" style="--sc:${STATS[d.stat].color}"><span class="li">${d.icon}</span>
      <div class="lmain"><b>${d.name}${l.pr?' <span class="prtag">PR</span>':''}</b><span>${esc(d.sum(l))}</span></div>
      <time>${parseDay(l.date).toLocaleDateString([], {month:'short', day:'numeric'})}</time>
      <button class="ldel" data-act="logDel" data-id="${l.id}" title="Delete">✕</button></div>`; }).join('');
  return `<div class="grid2">
    <section class="panel">
      <div class="panel-h"><div><h3>Log activity</h3><div class="sub">Real life feeds your stats. Each log also gives EXP and gold.</div></div></div>
      <div class="lgroups">${groups}</div>
    </section>
    <div class="stack">
      <section class="panel">
        <div class="panel-h"><h3>Records</h3></div>
        <div class="nums" style="margin-top:0">
          <div class="num"><b>${bestLift('bench')||'–'}</b><span>Bench PR (kg)</span></div>
          <div class="num"><b>${bestLift('squat')||'–'}</b><span>Squat PR (kg)</span></div>
          <div class="num"><b>${bestLift('deadlift')||'–'}</b><span>Deadlift PR (kg)</span></div>
          <div class="num"><b>${bw||'–'}</b><span>Bodyweight (kg)</span></div>
          <div class="num"><b>${ss.cur}<small> / best ${ss.best}</small></b><span>Study streak (days)</span></div>
          <div class="num"><b>${Math.round(sumOf('run','km')*10)/10}</b><span>Total km run</span></div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-h"><h3>Recent logs</h3><span class="sub">${S.logs.length} total</span></div>
        <div class="lrows">${rows || '<div class="empty">Nothing logged yet. Pick an activity on the left.</div>'}</div>
      </section>
    </div>
  </div>`;
};
function openLogForm(type){
  const def = LOG_TYPES[type]; if (!def) return;
  const st = STATS[def.stat];
  const field = f => {
    const id = 'lf_'+f.k;
    if (f.type==='select') return `<div class="field"><label>${f.label}</label><select id="${id}">${f.options.map(([v,l])=>`<option value="${v}">${l}</option>`).join('')}</select></div>`;
    const val = f.remember && f.k==='bw' ? (bodyweight()||'') : '';
    return `<div class="field"><label>${f.label}</label><input id="${id}" ${f.type==='num'?`type="number" inputmode="decimal" step="${f.step||1}" min="${f.min||0}"`:'type="text" maxlength="80"'} value="${val}"></div>`;
  };
  openModal(`<h3>${def.icon} ${def.name}</h3>
    <div class="sub" style="margin:-8px 0 12px;color:var(--muted);font-size:12px">Feeds <b style="color:${st.color}">${st.icon} ${st.name}</b> · ${st.effect} in the gate</div>
    ${def.fields.map(field).join('')}
    <div class="field"><label>Date</label><input id="lf_date" type="date" value="${dayKey()}" max="${dayKey()}"></div>
    <div class="mrow"><button class="btn ghost" data-act="close">Cancel</button><button class="btn" id="lfSave">Log it</button></div>`);
  $('lfSave').onclick = ()=>{
    const data = {}; let bad = null;
    for (const f of def.fields) {
      const el = $('lf_'+f.k); let v = el.value.trim();
      if (f.type==='num') { if (v==='' && f.optional) continue; v = +v; if (!(v >= (f.min||0)) || (v===0 && !f.optional)) { bad = el; break; } }
      if (f.type==='text' && !v && !f.optional) { bad = el; break; }
      if (v!=='') data[f.k] = v;
    }
    if (bad) { bad.classList.remove('shake'); void bad.offsetWidth; bad.classList.add('shake'); bad.focus(); return; }
    const d = $('lf_date').value; data.date = d && d <= dayKey() ? d : dayKey();
    const before = computeStats();
    const e = addRealLog(type, data);
    const after = computeStats();
    closeModal(); sfx.done();
    const gain = after[def.stat].real - before[def.stat].real;
    toast(e.pr ? 'New PR!' : 'Logged', `${def.icon} ${def.sum(e)} · +${e.award.xp} XP${gain>0?` · ${st.short} +${gain}`:''}${e.award.heal?` · +${e.award.heal} HP`:''}`);
    commit();
  };
}

/* ---------- hero / character sheet ---------- */
function radar(T){
  const keys = STAT_KEYS, n = keys.length, cx=150, cy=140, R=100;
  const v = keys.map(k=>T[k].total), max = Math.max(20, ...v);
  const pt = (i,f) => { const a = -Math.PI/2 + i*2*Math.PI/n; return [cx+Math.cos(a)*R*f, cy+Math.sin(a)*R*f]; };
  let g = '';
  [.25,.5,.75,1].forEach(f=>{ g += `<polygon points="${keys.map((_,i)=>pt(i,f).join(',')).join(' ')}" fill="none" stroke="#1d3a5e"/>`; });
  keys.forEach((_,i)=>{ const [x,y]=pt(i,1); g += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="#1d3a5e"/>`; });
  g += `<polygon points="${keys.map((_,i)=>pt(i, Math.max(.06, v[i]/max)).join(',')).join(' ')}" style="fill:color-mix(in srgb, var(--accent) 22%, transparent);stroke:var(--accent);filter:drop-shadow(0 0 6px var(--accent))" stroke-width="2"/>`;
  keys.forEach((k,i)=>{ const [x,y]=pt(i,1.2); g += `<text x="${x}" y="${y}" fill="${STATS[k].color}" font-family="Rajdhani, system-ui, sans-serif" font-weight="700" font-size="15" text-anchor="middle" dominant-baseline="middle">${STATS[k].short} ${v[i]}</text>`; });
  return `<svg class="radar" viewBox="0 0 300 280" width="300" height="280">${g}</svg>`;
}
function statSheet(T, withSpend){
  return STAT_KEYS.map(k=>{
    const s = STATS[k], t = T[k];
    const seg = (v,c) => v>0 ? `<i style="flex:${v};background:${c}"></i>` : '';
    return `<div class="srow" style="--sc:${s.color}">
      <div class="staticon">${s.icon}</div>
      <div class="smain">
        <div class="stop"><b>${s.name}</b><span class="seff">${s.effect}</span></div>
        <div class="sbar">${seg(t.level,'#3b4c78')}${seg(t.alloc,'#8b5cff')}${seg(t.real,s.color)}${seg(t.gear,'#ffc94d')}</div>
        <details class="sdet"><summary>Lv ${t.level} · Pts ${t.alloc} · Real ${t.real} · Gear ${t.gear}${t.gearRaw>t.gear?` <span class="capped">(cap ${t.gearCap})</span>`:''}</summary>
          <div class="sparts"><div><span>Level stats</span><b>${t.level}</b></div><div><span>Allocated points</span><b>${t.alloc}</b></div>
          ${t.parts.length ? t.parts.map(p=>`<div><span>${esc(p.label)}</span><b>+${p.value}</b></div>`).join('') : `<div><span class="muted">No real-life logs yet: ${s.source}</span><b>0</b></div>`}
          ${t.real < t.parts.reduce((a,p)=>a+p.value,0) ? `<div><span class="muted">Diminishing returns past 30</span><b>= ${t.real}</b></div>`:''}
          <div><span>Equipment${t.gearRaw>t.gear?` (capped at 25%)`:''}</span><b>${t.gear}</b></div></div></details>
      </div>
      <div class="stot">${t.total}${withSpend && S.statPoints>0 ? `<button class="spend" data-act="spend" data-id="${k}" title="Spend a point on ${s.name}">+</button>`:''}</div>
    </div>`;
  }).join('');
}
VIEWS.hero = function(){
  const T = computeStats();
  const bestStreak = Math.max(0, ...S.quests.map(q=>q.best||0));
  return `<div class="grid2 hero">
    <section class="panel herocard">
      ${paperdoll()}
      <div class="heroinfo">
        <h2>${esc(S.name)}</h2>
        <div class="title">${pick(TITLES,S.level)} · Rank ${pick(RANKS,S.level)} · Level ${S.level}</div>
        ${radar(T)}
      </div>
    </section>
    <section class="panel">
      <div class="panel-h"><div><h3>Stats</h3><div class="sub">Level + points + real life + gear</div></div>
        ${S.statPoints>0?`<span class="chip pts">✦ ${S.statPoints} point${S.statPoints>1?'s':''} to spend</span>`:''}</div>
      <div class="slegend"><span><i style="background:#3b4c78"></i>Level</span><span><i style="background:#8b5cff"></i>Points</span><span><i style="background:linear-gradient(90deg,#ff5d6c,#3ddc97,#4f9dff)"></i>Real life</span><span><i style="background:#ffc94d"></i>Gear</span></div>
      ${statSheet(T, true)}
    </section>
    ${inventoryPanel()}
    <section class="panel span2">
      <div class="panel-h"><div><h3>Milestones</h3><div class="sub">Permanent unlocks earned in real life</div></div>
        <span class="sub">${Object.keys(S.milestones).length}/${MILESTONES.length}</span></div>
      <div class="mstones">${MILESTONES.map(milestoneCard).join('')}</div>
    </section>
    <section class="panel span2">
      <div class="nums" style="margin-top:0">
        <div class="num"><b>${S.totalQuests}</b><span>Quests completed</span></div>
        <div class="num"><b>${S.logs.length}</b><span>Activities logged</span></div>
        <div class="num"><b>${S.totalXp}</b><span>Total EXP</span></div>
        <div class="num"><b>${bestStreak}</b><span>Best daily streak</span></div>
      </div>
    </section>
  </div>`;
};

function milestoneCard(m){
  const got = S.milestones[m.id], p = milestoneProgress(m);
  return `<div class="mstone ${got?'got':''}">
    <div class="mico">${m.icon}</div>
    <div class="mbody">
      <div class="mtop"><b>${m.name}</b><span class="mkind k-${m.kind.toLowerCase()}">${m.kind}</span></div>
      <div class="mreq">${got ? `Unlocked ${new Date(got).toLocaleDateString()}` : m.req}</div>
      <div class="mbar"><i style="width:${got?100:p.pct*100}%"></i><span>${got ? 'UNLOCKED' : `${p.v} / ${p.goal} ${p.unit}`}</span></div>
      <div class="mdesc">${m.desc}</div>
    </div></div>`;
}
function showUnlock(m){
  sfx.unlock();
  const bits = Array.from({length:28}, (_,i)=>`<i style="--a:${i*360/28}deg;--d:${80+Math.random()*90}px;--c:${['#ffc94d','#4fb3ff','#b48cff','#3ddc97','#ff6b6b'][i%5]};animation-delay:${Math.random()*.15}s"></i>`).join('');
  openModal(`<div class="unlock">
    <div class="burst">${bits}</div>
    <div class="uico">${m.icon}</div>
    <div class="ulabel">Milestone unlocked</div>
    <div class="uname">${m.name}</div>
    <span class="mkind k-${m.kind.toLowerCase()}">${m.kind}</span>
    <p>${m.desc}</p>
    <p class="muted" style="font-size:12px">Earned by: ${m.req}</p>
    <div class="mrow" style="justify-content:center"><button class="btn" data-act="close">Awesome</button></div>
  </div>`);
}

/* ---------- shop ---------- */
let shopTab = 'gear';
const statText = st => Object.entries(st).map(([k,v])=>`<span style="color:${STATS[k].color}">+${v} ${STATS[k].short}</span>`).join(' ');
function priceTag(cost, T){
  const p = priceOf(cost, T);
  return p < cost ? `<span class="rc">🪙 ${p}</span> <s class="muted">${cost}</s>` : `<span class="rc">🪙 ${cost}</span>`;
}
function itemCard(it, T){
  const owned = S.inventory.includes(it.id), eq = S.equip[it.slot]===it.id, p = priceOf(it.cost, T), tr = TIERS[it.tier];
  return `<div class="item ${eq?'eq':''}" style="--tc:${tr.color}">
    <div class="iico">${it.icon}</div>
    <div class="ibody"><b>${it.name}</b><div class="itier">${tr.name} ${SLOTS[it.slot].name}</div><div class="istats">${statText(it.stats)}</div></div>
    <div class="iact">${owned
      ? `<span class="ownedtag ${eq?'on':''}">${eq?'✓ Equipped':'Owned'}</span>`
      : `<div>${priceTag(it.cost, T)}</div><button class="btn" data-act="buyItem" data-id="${it.id}" ${S.gold<p?'disabled':''}>Buy</button>`}</div>
  </div>`;
}
function cosCard(c, T){
  const owned = S.cosmetics.includes(c.id), on = S.style[c.kind]===c.id, p = priceOf(c.cost, T);
  const sw = c.kind==='color' ? `<i class="swatch" style="background:linear-gradient(135deg,${c.accent},${c.accent2})"></i>`
    : c.kind==='outfit' ? `<img class="cprev" src="assets/hero${c.img}.png" alt="" loading="lazy">`
    : `<i class="swatch" style="background:radial-gradient(circle, ${c.glow||'#333'} 0%, transparent 70%)"></i>`;
  return `<div class="cos ${on?'on':''}">${sw}<b>${c.icon} ${c.name}</b>
    ${owned ? `<button class="btn ${on?'ghost':''}" data-act="equip" data-id="${c.id}" ${on?'disabled':''}>${on?'Active':'Use'}</button>`
      : `<div>${priceTag(c.cost, T)}</div><button class="btn" data-act="buyItem" data-id="${c.id}" ${S.gold<p?'disabled':''}>Buy</button>`}</div>`;
}
VIEWS.shop = function(){
  const T = computeStats(), disc = chaDiscount(T);
  const sub = [['gear','Equipment'],['cos','Cosmetics'],['rewards','Rewards']].map(([k,l])=>`<button class="${shopTab===k?'on':''}" data-act="shopTab" data-id="${k}">${l}</button>`).join('');
  let body = '';
  if (shopTab==='gear') {
    body = SLOT_ORDER.map(slot=>`<h4 class="slh">${SLOTS[slot].icon} ${SLOTS[slot].plural}</h4>
      <div class="items">${ITEMS.filter(i=>i.slot===slot).map(i=>itemCard(i,T)).join('')}</div>`).join('')
      + `<p class="muted" style="font-size:12px">Gear can add at most 25% of a stat's total. Past the cap it stops helping, so real life and levels stay your main source of power.</p>`;
  } else if (shopTab==='cos') {
    body = [['outfit','Outfits','Recolor your character'],['color','Colors','App accent theme'],['effect','Effects','Aura in the gate']].map(([k,l,d])=>`<h4 class="slh">${l} <span class="muted">· ${d}</span></h4>
      <div class="coss">${COSMETICS.filter(c=>c.kind===k).map(c=>cosCard(c,T)).join('')}</div>`).join('');
  } else {
    body = `<div class="panel-h" style="margin-top:4px"><div class="sub">Treats you set yourself (no discount).</div><button class="btn" data-act="addReward">＋ New</button></div>
      <div class="shopgrid">${S.rewards.map(r=>`<div class="reward">
      <div class="rt">${esc(r.title)}</div><div class="rc">🪙 ${r.cost}</div>
      <div class="row"><button class="btn" data-act="buy" data-id="${r.id}" ${S.gold<r.cost?'disabled':''}>Claim</button>
      <button class="btn ghost" data-act="editReward" data-id="${r.id}" title="Edit">✎</button></div></div>`).join('') || '<div class="empty">No rewards yet.</div>'}</div>`;
  }
  return `<section class="panel">
    <div class="panel-h"><div><h3>Shop</h3><div class="sub">You have <b style="color:var(--gold)">🪙 ${S.gold}</b>${disc>0?` · <span style="color:${STATS.cha.color}">🗣️ Charisma discount ${Math.round(disc*100)}%</span>`:''}</div></div></div>
    <div class="subtabs">${sub}</div>
    ${body}</section>`;
};
const heroImg = () => `assets/hero${styleOf('outfit').img||''}.png`;
function applyStyle(){
  const c = styleOf('color'), o = styleOf('outfit'), e = styleOf('effect'), r = document.documentElement.style;
  r.setProperty('--accent', c.accent); r.setProperty('--accent2', c.accent2);
  r.setProperty('--hero-filter', [e.glow?`drop-shadow(0 0 10px ${e.glow})`:''].filter(Boolean).join(' ') || 'brightness(1)');
}
/* ---------- hero: paper doll (character + equipped gear + slots) ---------- */
/* Gear layers sit in the same box as the character PNG (see js/gearart.js), so they line up at any size. */
function stageHtml(){
  const L = GEARART.layers(S.equip);
  const layer = l => `<img class="layer gl t${l.tier}" src="${l.url}" alt="" style="--tc:${TIERS[l.tier].color}">`;
  return `<div class="stage">${L.filter(l=>l.z==='back').map(layer).join('')}<img class="hero-img" src="${heroImg()}" alt="Your character">${L.filter(l=>l.z==='front').map(layer).join('')}</div>`;
}
function slotBtn(slot){
  const it = itemById(S.equip[slot]), tr = it && TIERS[it.tier];
  return `<button class="slot-btn ${it?'has':''}" data-act="slotPick" data-id="${slot}" ${it?`style="--tc:${tr.color}" title="${esc(it.name)}"`:`title="Empty ${SLOTS[slot].name} slot"`}>
    <span class="si">${it?it.icon:SLOTS[slot].icon}</span><span class="sl">${SLOTS[slot].name}</span></button>`;
}
function paperdoll(){
  return `<div class="paperdoll"><div class="pd-col">${slotBtn('head')}${slotBtn('armor')}</div>${stageHtml()}<div class="pd-col">${slotBtn('weapon')}${slotBtn('accessory')}</div></div>`;
}

/* ---------- gear: comparison + rows (used by the slot picker and the inventory) ---------- */
/* totals as they would be with `id` (or nothing) in `slot`, after the 25% gear cap */
function statsWith(slot, id){ const prev = S.equip[slot]; S.equip[slot] = id; const T = computeStats(); S.equip[slot] = prev; return T; }
function compareDeltas(slot, id){
  const cur = computeStats(), nxt = statsWith(slot, id);
  return STAT_KEYS.map(k => ({k, d: nxt[k].total - cur[k].total, cap: nxt[k].gearRaw > nxt[k].gear})).filter(x => x.d !== 0);
}
const deltaChips = ds => ds.length
  ? ds.map(x => `<span class="dchip ${x.d>0?'up':'down'}" title="${STATS[x.k].name}${x.cap?' (gear cap reached)':''}">${x.d>0?'+':'−'}${Math.abs(x.d)} ${STATS[x.k].short}${x.cap?'*':''}</span>`).join('')
  : `<span class="dchip same">no change</span>`;
function gearRow(it, open){
  const eq = S.equip[it.slot] === it.id, tr = TIERS[it.tier];
  const cmp = eq ? '' : `<div class="dcmp"><span class="muted">vs ${S.equip[it.slot] ? esc(itemById(S.equip[it.slot]).name) : 'empty slot'}:</span> ${deltaChips(compareDeltas(it.slot, it.id))}</div>`;
  return `<div class="grow ${eq?'eq':''}" style="--tc:${tr.color}">
    <div class="iico">${it.icon}</div>
    <div class="ibody"><b>${it.name}</b><div class="itier">${tr.name} ${SLOTS[it.slot].name}${eq?' · equipped':''}</div><div class="istats">${statText(it.stats)}</div>${cmp}</div>
    <div class="iact"><button class="btn ${eq?'ghost':''}" data-act="gearToggle" data-id="${it.id}">${eq?'Unequip':'Equip'}</button></div></div>`;
}
const ownedIn = slot => S.inventory.map(itemById).filter(i => i && i.slot === slot).sort((a,b) => b.tier - a.tier || b.cost - a.cost);
/* ---------- hero: inventory (everything you own, grouped by slot) ---------- */
let invSel = null;       // the item whose comparison is open
/* all six stats before -> after for equipping `it` (or unequipping it, if it's on) */
function compareBlock(it){
  const eq = S.equip[it.slot] === it.id, cur = computeStats(), nxt = statsWith(it.slot, eq ? null : it.id);
  const old = itemById(S.equip[it.slot]);
  const title = eq ? `If you unequip ${esc(it.name)}` : old ? `If you swap ${esc(old.name)} for ${esc(it.name)}` : `If you equip ${esc(it.name)}`;
  let capped = false;   // a * marks a change that the 25% gear cap is holding back (only on stats that actually change)
  const cells = STAT_KEYS.map(k => { const d = nxt[k].total - cur[k].total, cap = !eq && d !== 0 && nxt[k].gearRaw > nxt[k].gear; if (cap) capped = true;
    return `<div class="cmpc ${d>0?'up':d<0?'down':''}" style="--sc:${STATS[k].color}"><span>${STATS[k].short}</span><b>${cur[k].total}${d ? ` → ${nxt[k].total}` : ''}</b><em>${d>0?'+':d<0?'−':''}${d?Math.abs(d):'–'}${cap?'*':''}</em></div>`; }).join('');
  return `<div class="cmpbox"><div class="cmpt">${title}</div><div class="cmpg">${cells}</div>${capped ? `<div class="cmpn">* the gear bonus is capped at 25% of that stat</div>` : ''}</div>`;
}
function invRow(it){
  const eq = S.equip[it.slot] === it.id, sel = invSel === it.id, tr = TIERS[it.tier];
  return `<div class="grow inv ${eq?'eq':''} ${sel?'sel':''}" style="--tc:${tr.color}">
    <div class="gmain" data-act="invSelect" data-id="${it.id}" role="button" tabindex="0" aria-expanded="${sel}">
      <div class="iico">${it.icon}</div>
      <div class="ibody"><b>${it.name}</b><div class="itier">${tr.name}${eq?' · equipped':''}</div><div class="istats">${statText(it.stats)}</div></div></div>
    <div class="iact"><button class="btn ${eq?'ghost':''}" data-act="gearToggle" data-id="${it.id}">${eq?'Unequip':'Equip'}</button></div>
    ${sel ? compareBlock(it) : ''}</div>`;
}
function inventoryPanel(){
  const total = S.inventory.map(itemById).filter(Boolean).length;
  const groups = SLOT_ORDER.map(slot => { const list = ownedIn(slot);
    return `<h4 class="slh">${SLOTS[slot].icon} ${SLOTS[slot].plural} <span class="muted">· ${list.length} owned</span></h4>
      ${list.length ? `<div class="invlist">${list.map(invRow).join('')}</div>` : `<div class="empty small">None yet.</div>`}`; }).join('');
  return `<section class="panel span2">
    <div class="panel-h"><div><h3>Inventory</h3><div class="sub">Tap an item to compare it with what you have on. The shop only sells; equip here.</div></div>
      <button class="btn ghost" data-act="goShop">Shop</button></div>
    ${total ? groups : `<div class="empty">You don't own any gear yet. Buy some in the shop or win it from the daily gate.</div>`}
  </section>`;
}
function openSlotPicker(slot){
  const list = ownedIn(slot), cur = itemById(S.equip[slot]);
  openModal(`<h3>${SLOTS[slot].icon} ${SLOTS[slot].name}</h3>
    <div class="sub" style="color:var(--muted);font-size:12px;margin:-8px 0 10px">${cur ? `Equipped: ${cur.icon} ${esc(cur.name)}` : 'Nothing equipped'}. Green is better, red is worse, compared with what you have on.</div>
    <div class="glist">${list.length ? list.map(i => gearRow(i)).join('')
      : `<div class="empty">You don't own any ${SLOTS[slot].plural.toLowerCase()} yet.</div>`}</div>
    <div class="mrow">${list.length ? '' : '<button class="btn" data-act="goShop">Visit the shop</button>'}<span class="spacer"></span><button class="btn ghost" data-act="close">Close</button></div>`);
}

/* ---------- daily gate ---------- */
function gateUnlocks(){ return {ability:unlocked('ability'), passive:unlocked('passive'), spell:unlocked('spell')}; }
function gateStatus(){
  const dailies = S.quests.filter(q=>q.type==='daily'), left = dailies.filter(q=>!q.done);
  if (S.gate.lastRun === dayKey()) return {state:'done'};
  if (!dailies.length) return {state:'nodailies'};
  if (left.length) return {state:'locked', left};
  return {state:'ready'};
}
function untilMidnight(){ const n = new Date(), m = new Date(n); m.setHours(24,0,0,0); const s = Math.round((m-n)/1000); return `${Math.floor(s/3600)}h ${Math.floor(s%3600/60)}m`; }
VIEWS.gate = function(){
  const T = computeStats(), u = gateUnlocks(), st = gateStatus(), last = S.gate.history[0];
  const portal = {
    ready:    `<button class="btn big" data-act="enterGate">⚔️ Enter Gate ${S.gate.num}</button><p class="muted">All dailies done. One run per day.</p>`,
    locked:   `<p>Finish today's dailies to open the gate.</p><ul class="gleft">${(st.left||[]).map(q=>`<li>⬜ ${esc(q.title)}</li>`).join('')}</ul><button class="btn ghost" data-act="tab" data-id="quests">Go to quests</button>`,
    nodailies:`<p>Add at least one daily quest. The gate opens once all of today's dailies are done.</p><button class="btn ghost" data-act="tab" data-id="quests">Add a daily</button>`,
    done:     `<p>You've run today's gate${last && last.date===dayKey() ? `: <b>${last.win?'cleared':'reached '+(last.bossReached?'the boss':'wave '+last.wave)}</b>, +${last.gold} G${last.loot?`, ${esc(last.loot)}`:''}` : ''}.</p><p class="muted">Next gate opens in ${untilMidnight()}.</p>`,
  }[st.state];
  const abil = [
    `<div class="gab"><span>💥</span><div><b>Shockwave</b><small>Spell · knocks back everything nearby · Q</small></div></div>`,
    ...(u.spell.includes('arcane') ? [`<div class="gab"><span>🔮</span><div><b>Arcane Barrage</b><small>Spell · 8 homing missiles · E</small></div></div>`] : []),
    ...(u.ability.includes('sprint') ? [`<div class="gab"><span>💨</span><div><b>Sprint</b><small>Ability · dash with invincibility · Space</small></div></div>`] : []),
    ...MILESTONES.filter(m=>S.milestones[m.id] && m.grants.passive).map(m=>`<div class="gab"><span>${m.icon}</span><div><b>${m.name}</b><small>Passive · ${m.desc}</small></div></div>`),
  ].join('');
  const locked = MILESTONES.filter(m=>!S.milestones[m.id]).map(m=>`<span class="glock">🔒 ${m.name}: ${m.req}</span>`).join('');
  const hist = S.gate.history.slice(0,8).map(h=>`<div class="ghist ${h.win?'win':''}"><b>Gate ${h.gate}</b><span>${h.win?'Cleared':h.bossReached?'Boss reached':'Wave '+h.wave}</span><span>${h.kills} kills</span><span class="gold">+${h.gold} G</span><time>${parseDay(h.date).toLocaleDateString([], {month:'short', day:'numeric'})}</time></div>`).join('');
  return `<div class="grid2">
    <section class="panel gportal ${st.state}">
      <div class="portalfx"><div class="pring"></div><div class="pring r2"></div><div class="pcore">${S.gate.num}</div></div>
      <h3>Daily Gate ${S.gate.num}</h3>
      ${portal}
      <p class="muted small">Gates get harder each time you clear one. Rewards: gold, plus gear on a clear or a deep run.</p>
    </section>
    <div class="stack">
      <section class="panel"><div class="panel-h"><div><h3>Combat stats</h3><div class="sub">From your real-life stats</div></div></div>
        <div class="gstats">${GATE.describe(T, u).map(([i,l,v])=>`<div><span>${i} ${l}</span><b>${v}</b></div>`).join('')}</div></section>
      <section class="panel"><div class="panel-h"><h3>Abilities</h3></div><div class="gabs">${abil}</div>${locked?`<div class="glocks">${locked}</div>`:''}</section>
      ${hist ? `<section class="panel"><div class="panel-h"><h3>Recent runs</h3><span class="sub">${S.gate.clears} cleared</span></div><div class="ghists">${hist}</div></section>` : ''}
    </div>
  </div>`;
};
function gateRewards(r){
  const g = r.gate;
  // gate 1: ~40 G for an early death, ~120 G for a deep run, ~290 G for a clear; +15% per gate
  let gold = Math.round((10 + r.wave*8 + Math.min(80, r.kills*0.1) + (r.bossReached ? 20 + 40*r.bossPct : 0) + (r.win ? 60 : 0)) * (1 + .15*(g-1)));
  let loot = null, note = '';
  const tier = Math.min(5, Math.ceil(g/2) + (r.win ? 1 : 0));
  if (r.win || (r.wave >= 6 && Math.random() < .5)) {
    const it = rollLoot(tier);
    if (it) { S.inventory.push(it.id); if (!S.equip[it.slot]) S.equip[it.slot] = it.id; loot = {icon:it.icon, name:it.name, tier:`${TIERS[it.tier].name} ${SLOTS[it.slot].name}`, color:TIERS[it.tier].color}; }
    else { gold += 100*tier; note = 'You already own every item of this tier, so it became gold.'; }
  }
  S.gold += gold; S.totalGold += gold;
  if (r.win) { S.gate.num++; S.gate.clears++; note = (note ? note+' ' : '') + `Gate ${g+1} unlocked.`; }
  S.gate.history.unshift({date:dayKey(), gate:g, win:r.win, wave:r.wave, bossReached:r.bossReached, kills:r.kills, time:r.time, gold, loot:loot&&loot.name});
  S.gate.history.length = Math.min(S.gate.history.length, 30);
  addLog(`Gate ${g} ${r.win?'cleared':'run'}: ${r.kills} kills  +${gold} G${loot?` · ${loot.name}`:''}`, 'pos');
  save();
  return {gold, loot, note};
}
function startGate(force){
  if (S.hospital || (!force && gateStatus().state !== 'ready')) return;
  S.gate.lastRun = dayKey(); S.gate.runs++; save();   // one gate per day, even if the run is abandoned
  const aura = styleOf('effect');
  GATE.start({T:computeStats(), gate:S.gate.num, unlocks:gateUnlocks(), outfit:styleOf('outfit').img, weapon:S.equip.weapon, aura:aura.color||null,
    onEnd:gateRewards, onClose:()=>{ applyStyle(); renderSoundBtn(); commit(); }});
}

/* ---------- siege (tower defense) ---------- */
/* playable any time; the gold + EXP reward is paid once per day, for the first finished match after the dailies are done */
function siegeReward(){
  const dailies = S.quests.filter(q=>q.type==='daily');
  if (S.siege.lastReward === dayKey()) return {state:'claimed'};
  if (!dailies.length) return {state:'nodailies'};
  const left = dailies.filter(q=>!q.done);
  return left.length ? {state:'locked', left:left.length} : {state:'ready'};
}
const starRow = n => [1,2,3].map(i=>`<span class="${i<=n?'on':''}">★</span>`).join('');
VIEWS.siege = function(){
  const T = computeStats(), h = SIEGE_HERO.stats(T), u = gateUnlocks(), rw = siegeReward();
  const rwText = {
    ready:    `<span class="good">✔ Today's reward is ready</span>: gold and EXP for your next finished match.`,
    claimed:  `Today's reward is claimed. You can keep playing for stars; the next reward unlocks tomorrow.`,
    locked:   `Finish today's dailies (${rw.left} left) to earn the daily reward. You can still play now.`,
    nodailies:`Add a daily quest and finish it to earn the daily reward. You can still play now.`,
  }[rw.state];
  const maps = Object.entries(SIEGE_MAPS).map(([id, m]) => { const b = S.siege.best[id];
    return `<div class="smap"><div class="smap-art" style="background-image:url(${m.image})"></div><div class="smap-b"><b>${esc(m.name)}</b><small>${m.waves.length} waves · boss on the last</small>
      <div class="s-stars sm">${starRow(b ? b.stars : 0)}</div><small class="muted">${b ? (b.win ? `Best: won with ${b.lives} lives` : `Best: reached wave ${b.wave}`) : 'Not played yet'}</small></div>
      <button class="btn big" data-act="playSiege" data-id="${id}">Play</button></div>`; }).join('');
  const towers = Object.values(SIEGE_TOWERS).map(t => `<div class="gab"><span>${t.icon}</span><div><b>${esc(t.name)}</b> <em class="scost">🪙 ${t.cost}</em><small>${esc(t.blurb)} Paths: ${t.paths.map(p=>p.name).join(', ')}.</small></div></div>`).join('');
  const abil = Object.values(SIEGE_HERO.abilities).filter(a=>a.has(u)).map(a=>`<div class="gab"><span>${a.icon}</span><div><b>${a.name}</b><small>${a.desc}</small></div></div>`).join('');
  const stat = [['💥','Damage',Math.round(h.damage)],['❤️','HP',Math.round(h.maxHp)],['💚','Regen',h.regen.toFixed(1)+'/s'],['👟','Speed',Math.round(h.speed)],
    ['✨','Ability power',Math.round(h.power*100)+'%'],['⏱️','Cooldowns','−'+Math.round(h.cdr*100)+'%'],['🎯','Crit',Math.round(h.crit*100)+'%'],['⏳','Respawn',h.respawn.toFixed(1)+'s']];
  return `<div class="grid2">
    <div class="stack">
      <section class="panel siegep"><div class="panel-h"><div><h3>Siege</h3><div class="sub">Tower defense · hold the base for 15 waves</div></div></div>
        <div class="sysmsg small">${rwText}</div>
        <div class="smaps">${maps}</div>
        <p class="muted small">Stars come from lives left: ${SIEGE_RULES.stars[0]}+ for ★★★, ${SIEGE_RULES.stars[1]}+ for ★★. ${S.siege.wins} wins in ${S.siege.plays} matches.</p></section>
      <section class="panel"><div class="panel-h"><h3>Towers</h3><span class="sub">Not affected by your stats</span></div><div class="gabs">${towers}</div></section>
    </div>
    <div class="stack">
      <section class="panel"><div class="panel-h"><div><h3>Your hero</h3><div class="sub">Powered by your real-life stats</div></div></div>
        <div class="gstats">${stat.map(([i,l,v])=>`<div><span>${i} ${l}</span><b>${v}</b></div>`).join('')}</div></section>
      <section class="panel"><div class="panel-h"><h3>Hero abilities</h3></div><div class="gabs">${abil}</div></section>
    </div></div>`;
};
function siegeEnd(r){
  S.siege.plays++;
  let gold = 0, xp = 0, note = '';
  if (!r.retreat) {
    const b = S.siege.best[r.map];
    if (r.win) S.siege.wins++;
    if (!b || r.stars > b.stars || (!b.win && (r.win || r.wave > b.wave)) || (r.win && r.stars === b.stars && r.lives > b.lives))
      S.siege.best[r.map] = {stars:r.stars, wave:r.wave, win:r.win, lives:r.lives};
    S.siege.history.unshift({date:dayKey(), map:r.map, win:r.win, stars:r.stars, wave:r.wave, lives:r.lives});
    S.siege.history.length = Math.min(S.siege.history.length, 30);
    const rw = siegeReward();
    if (rw.state === 'ready') {
      ({gold, xp} = SIEGE_RULES.reward(r));
      S.siege.lastReward = dayKey();
      award(xp, gold, null, `🏰 Siege ${r.win ? 'victory '+'★'.repeat(r.stars) : 'wave '+r.wave}`, false);
      note = "Today's Siege reward. The next one unlocks tomorrow.";
    } else note = rw.state === 'claimed' ? "Today's reward was already claimed. Stars still count." : "Finish today's dailies to earn the daily reward.";
  } else note = 'Retreating gives no reward.';
  save();
  return {gold, xp, note};
}
function startSiege(map){
  if (S.hospital) return;
  SIEGE.start({map, T:computeStats(), unlocks:gateUnlocks(), outfit:styleOf('outfit').img, weapon:S.equip.weapon,
    onEnd:siegeEnd, onClose:()=>{ applyStyle(); renderSoundBtn(); commit(); }});
}

/* ---------- hospital (HP under HOSPITAL.admitBelow; see core.js) ---------- */
VIEWS.hospital = function(){
  const H = S.hospital; if (!H) return VIEWS.quests();
  const goal = dischargeHp(), need = Math.max(0, goal - S.hp);
  const todo = S.quests.filter(q => (q.type==='daily' || q.type==='todo') && !q.done);
  const habits = S.quests.filter(q => q.type==='habit' && q.pos);
  const heal = HOSPITAL.questHeal;
  const meds = HOSPITAL.meds.map(m => { const price = priceOf(m.cost), poor = S.gold < price;
    return `<div class="med card"><span class="mi">${m.icon}</span><div><b>${m.name}</b><small>${m.desc}</small></div>
      <button class="btn" data-act="buyMed" data-id="${m.id}" ${poor?'disabled':''}>🪙 ${price}</button></div>`; }).join('');
  return `<div class="grid2 hospital">
    <div class="stack">
      <section class="panel hward">
        <div class="panel-h"><div><h3>🏥 Hospital</h3><div class="sub">Admitted ${new Date(H.since).toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'})} · ${esc(H.reason)}</div></div></div>
        <div class="sysmsg">Your HP fell under ${HOSPITAL.admitBelow}. Gate, Siege, Hero, Shop and Journal stay locked until you are back to <b>${goal} HP</b>.</div>
        <div class="bar hp hrec"><i style="width:${Math.min(100, S.hp/goal*100)}%"></i><span><b>Recovery</b><em>${S.hp} / ${goal} HP</em></span></div>
        <p class="muted small">${need} HP to go. While you are admitted, every real-life quest heals you:
          Easy +${heal.easy}, Normal +${heal.normal}, Hard +${heal.hard}, Epic +${heal.epic} HP. Each activity log heals +${HOSPITAL.logHeal} HP.</p>
      </section>
      <section class="panel">
        <div class="panel-h"><div><h3>Recover through real life</h3><div class="sub">Finish quests here or on the Quests tab</div></div>
          <button class="btn ghost" data-act="tab" data-id="log">Log activity</button></div>
        <div class="list">${todo.length ? todo.slice(0,12).map(questCard).join('') : `<div class="empty">Nothing open. Add a quest on the Quests tab, or log an activity.</div>`}</div>
        ${habits.length ? `<h4 class="slh">Habits</h4><div class="list">${habits.map(questCard).join('')}</div>` : ''}
      </section>
    </div>
    <section class="panel">
      <div class="panel-h"><div><h3>Pharmacy</h3><div class="sub">Pay to heal faster · you have <b style="color:var(--gold)">🪙 ${S.gold}</b></div></div></div>
      <div class="meds">${meds}</div>
      <p class="muted small">Charisma discounts apply here too.</p>
    </section>
  </div>`;
};
function flushHospital(){
  const p = pendingHospital; pendingHospital = null; if (!p) return;
  if (p === 'in') {
    sfx.hurt();
    queueModal(()=>openModal(`<h3>🏥 Sent to the hospital</h3>
      <div class="sysmsg">Your HP dropped to <b>${S.hp}</b>, under ${HOSPITAL.admitBelow}. The rest of the game is locked until you recover to <b>${dischargeHp()} HP</b>.</div>
      <ul class="small" style="line-height:1.8"><li>Finish real-life quests and log activities: each one heals you.</li><li>Or buy medicine in the hospital pharmacy with gold.</li></ul>
      <div class="mrow"><button class="btn" data-act="close">Go to the hospital</button></div>`, true));
  } else {
    sfx.level();
    queueModal(()=>openModal(`<h3>Discharged</h3><div class="sysmsg">You are back on your feet with <b>${S.hp} HP</b>. Every part of the game is open again.</div>
      <div class="mrow"><button class="btn" data-act="close">Back to it</button></div>`));
  }
}

/* ---------- journal ---------- */
function heatmap(){
  const weeks = 20, today = new Date(), start = new Date(today);
  start.setDate(today.getDate() - (weeks-1)*7 - today.getDay());
  let cells = '', tk = dayKey(today);
  for (let d = new Date(start); d <= today; d.setDate(d.getDate()+1)) {
    const k = dayKey(d), c = S.history[k]||0, l = c===0?0:c<=2?1:c<=4?2:c<=7?3:4;
    cells += `<i data-l="${l}" class="${k===tk?'today':''}" title="${k}: ${c}"></i>`;
  }
  return `<div class="heat">${cells}</div>`;
}
VIEWS.journal = function(){
  const achs = ACH.map(a=>{ const got=S.achievements[a.id];
    return `<div class="ach ${got?'got':'locked'}" title="${got?'Unlocked '+new Date(got).toLocaleDateString():'Locked'}"><div class="ai">${a.icon}</div><div><b>${a.name}</b><span>${a.desc}</span></div></div>`; }).join('');
  const log = S.log.slice(0,80).map(l=>`<div><span class="${l.cls}">${esc(l.text)}</span><time>${new Date(l.t).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})}</time></div>`).join('');
  return `<div class="grid2">
    <div class="stack">
      <section class="panel"><div class="panel-h"><h3>Activity</h3><span class="sub">Last 20 weeks</span></div>${heatmap()}</section>
      <section class="panel"><div class="panel-h"><h3>Achievements</h3><span class="sub">${Object.keys(S.achievements).length}/${ACH.length} · +25 G each</span></div><div class="achs">${achs}</div></section>
    </div>
    <section class="panel"><div class="panel-h"><h3>System Log</h3></div><div class="log">${log || '<div class="empty">Your story starts with your first quest.</div>'}</div></section>
  </div>`;
};

/* ---------- modals ---------- */
function openQuestForm(q, type='todo'){
  const isNew = !q;
  const f = q ? {...q} : {type, title:'', notes:'', diff:'normal', stat:'foc', pos:true, neg:false};
  const draw = () => openModal(`
    <h3>${isNew?'New quest':'Edit quest'}</h3>
    <div class="field"><label>Title</label><input id="fTitle" value="${esc(f.title)}" maxlength="120" placeholder="e.g. Go for a 20 minute run"></div>
    <div class="field"><label>Type</label><div class="seg types">
      ${[['daily','Daily'],['habit','Habit'],['todo','One-time']].map(([k,l])=>`<button data-f="type" data-v="${k}" class="${f.type===k?'on':''}">${l}</button>`).join('')}</div></div>
    <div class="field"><label>Difficulty</label><div class="seg">
      ${Object.entries(DIFF).map(([k,d])=>`<button data-f="diff" data-v="${k}" class="${f.diff===k?'on':''}">${d.label}<br><small style="color:var(--muted)">${d.xp} XP</small></button>`).join('')}</div></div>
    <div class="field"><label>Trains stat</label><div class="statpick">
      ${STAT_KEYS.map(k=>`<button data-f="stat" data-v="${k}" class="${f.stat===k?'on':''}" style="--sc:${STATS[k].color}">${STATS[k].icon} ${STATS[k].short}</button>`).join('')}</div></div>
    ${f.type==='habit'?`<div class="field"><label>Habit direction</label><div class="checkrow">
      <label><input type="checkbox" id="fPos" ${f.pos?'checked':''}> Good (+ gives EXP)</label>
      <label><input type="checkbox" id="fNeg" ${f.neg?'checked':''}> Bad (− costs HP)</label></div></div>`:''}
    <div class="field"><label>Notes</label><textarea id="fNotes" rows="2" maxlength="500">${esc(f.notes||'')}</textarea></div>
    ${!isNew && q.type==='daily' ? `<div class="sub" style="color:var(--muted);font-size:12px">Current streak ${q.streak} · best ${q.best||0} · done ${q.count||0}×</div>`:''}
    <div class="mrow">${isNew?'':'<button class="btn danger" id="fDel">Delete</button>'}<span class="spacer"></span>
      <button class="btn ghost" data-act="close">Cancel</button><button class="btn" id="fSave">${isNew?'Create':'Save'}</button></div>`);
  const sync = () => {
    f.title = $('fTitle').value; f.notes = $('fNotes').value;
    const p = $('fPos'), n = $('fNeg'); if (p){ f.pos=p.checked; f.neg=n.checked; }
  };
  const bind = () => {
    const m = $('modal');
    m.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{ sync(); if (b.dataset.f==='stat') f.statTouched=true; f[b.dataset.f]=b.dataset.v; draw(); bind(); });
    const t = $('fTitle');
    t.onkeydown = e=>{ if(e.key==='Enter') $('fSave').click(); };
    if (isNew) t.oninput = ()=>{ if (!f.statTouched) { const g = guessStat(t.value); if (g!==f.stat){ f.stat=g; m.querySelectorAll('[data-f="stat"]').forEach(b=>b.classList.toggle('on', b.dataset.v===g)); } } };
    $('fSave').onclick = ()=>{
      sync(); const title = f.title.trim();
      if (!title) { t.classList.add('shake'); t.focus(); return; }
      if (f.type==='habit' && !f.pos && !f.neg) f.pos = true;
      if (isNew) S.quests.push({id:uid(), type:f.type, title, notes:f.notes, diff:f.diff, stat:f.stat, pos:f.pos, neg:f.neg, done:false, streak:0, best:0, count:0, today:0, created:Date.now()});
      else {
        if (q.type!==f.type){ q.done=false; q.streak=0; q.award=null; }
        Object.assign(q, {type:f.type, title, notes:f.notes, diff:f.diff, stat:f.stat, pos:f.pos, neg:f.neg});
      }
      save(); closeModal(); render();
    };
    const del = $('fDel');
    if (del) del.onclick = ()=>{ if (del.dataset.sure){ S.quests = S.quests.filter(x=>x.id!==q.id); save(); closeModal(); render(); } else { del.dataset.sure=1; del.textContent='Really delete?'; } };
  };
  draw(); bind();
}
function openRewardForm(r){
  const isNew = !r;
  openModal(`<h3>${isNew?'New reward':'Edit reward'}</h3>
    <div class="field"><label>Reward</label><input id="rTitle" value="${esc(r?r.title:'')}" maxlength="100" placeholder="e.g. Movie night"></div>
    <div class="field"><label>Cost (gold)</label><input id="rCost" type="number" inputmode="numeric" min="1" max="99999" value="${r?r.cost:50}"></div>
    <div class="sub" style="color:var(--muted);font-size:12px">Tip: an Easy quest earns ~3 G, Normal ~8 G, Hard ~15 G, Epic ~35 G.</div>
    <div class="mrow">${isNew?'':'<button class="btn danger" id="rDel">Delete</button>'}<span class="spacer"></span>
      <button class="btn ghost" data-act="close">Cancel</button><button class="btn" id="rSave">${isNew?'Create':'Save'}</button></div>`);
  $('rSave').onclick = ()=>{
    const title = $('rTitle').value.trim(), cost = Math.max(1, Math.round(+$('rCost').value||0));
    if (!title) return $('rTitle').focus();
    if (isNew) S.rewards.push({id:uid(), title, cost}); else Object.assign(r, {title, cost});
    save(); closeModal(); render();
  };
  const del = $('rDel');
  if (del) del.onclick = ()=>{ if (del.dataset.sure){ S.rewards = S.rewards.filter(x=>x.id!==r.id); save(); closeModal(); render(); } else { del.dataset.sure=1; del.textContent='Really delete?'; } };
}
function openSettings(){
  openModal(`<h3>Settings</h3>
    <div class="field"><label>Your name</label><input id="sName" value="${esc(S.name)}" maxlength="30"></div>
    <div class="field"><label>Sound</label>
      <div class="volrow"><button class="btn ghost" id="sMute"></button>
        <input type="range" id="sVol" min="0" max="100" step="1" aria-label="Master volume"><span id="sVolT"></span></div></div>
    <div class="field"><label>Backup</label><div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn ghost" id="sExport">Export save</button>
      <button class="btn ghost" id="sImport">Import save</button>
      <input type="file" id="sFile" accept="application/json,.json" style="display:none"></div></div>
    <div class="field"><label>Developer</label><label class="devrow">
      <input type="checkbox" id="sDbg"> Siege debug overlay (road path and pad markers; G toggles it in a match)</label></div>
    <div class="sysmsg"><b>How it works</b><ul>
      <li>Complete quests to earn EXP and gold. Log real-life activity to grow your stats.</li>
      <li>Each level gives +1 to all six stats and 1 free point to spend.</li>
      <li>Dailies build streaks: +5% rewards per streak day (max +50%).</li>
      <li>Missed dailies at midnight cost HP. At 0 HP you faint and lose half your current EXP and a quarter of your gold.</li>
      <li>Under ${HOSPITAL.admitBelow} HP you go to the hospital: only Quests and Log stay open until you heal to half your max HP, through real-life quests or medicine.</li>
      <li>Your save lives on this device. Export it now and then.</li></ul></div>
    <div class="mrow"><button class="btn danger" id="sReset">Reset everything</button><span class="spacer"></span>
      <button class="btn ghost" data-act="close">Close</button><button class="btn" id="sSave">Save</button></div>`);
  // sound settings apply (and persist) immediately, no need to press Save
  const paintSound = () => { $('sMute').textContent = AUDIO.muted ? '🔇 Muted' : '🔊 On'; $('sVol').value = Math.round(AUDIO.vol*100); $('sVolT').textContent = Math.round(AUDIO.vol*100)+'%'; renderSoundBtn(); };
  paintSound();
  $('sMute').onclick = ()=>{ AUDIO.toggleMute(); S.sound = !AUDIO.muted; save(); paintSound(); if (!AUDIO.muted) sfx.done(); };
  $('sVol').oninput = e=>{ AUDIO.setVol(e.target.value/100); if (AUDIO.muted && +e.target.value > 0) { AUDIO.setMuted(false); S.sound = true; save(); } paintSound(); };
  $('sVol').onchange = ()=> sfx.done();      // a preview blip when you let go
  // a per-device dev switch, kept out of the save on purpose
  try { $('sDbg').checked = localStorage.getItem('chud.siegeDebug') === '1'; } catch (e) {}
  $('sDbg').onchange = e=>{ try { e.target.checked ? localStorage.setItem('chud.siegeDebug', '1') : localStorage.removeItem('chud.siegeDebug'); } catch (err) {} };
  $('sSave').onclick = ()=>{ S.name = $('sName').value.trim() || 'Player'; save(); closeModal(); render(); };
  $('sExport').onclick = ()=>{
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(S,null,2)],{type:'application/json'}));
    a.download = `chud-leveling-save-${dayKey()}.json`; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href), 1000);
  };
  $('sImport').onclick = ()=>$('sFile').click();
  $('sFile').onchange = e=>{
    const file = e.target.files[0]; if (!file) return;
    file.text().then(t=>{ const d = JSON.parse(t); if (!d || !Array.isArray(d.quests)) throw 0; S = migrate(d); save(); closeModal(); applyStyle(); render(); renderSoundBtn(); toast('Save imported', `Welcome back, ${S.name}`); })
      .catch(()=>toast('Import failed','That file is not a CHUD Leveling save.'));
  };
  const rs = $('sReset');
  rs.onclick = ()=>{ if (rs.dataset.sure){ S = freshState(); save(); closeModal(); applyStyle(); render(); renderSoundBtn(); } else { rs.dataset.sure=1; rs.textContent='Click again to wipe all progress'; } };
}
function showLevelUp(oldLevel, oldRank){
  const newRank = pick(RANKS,S.level), newTitle = pick(TITLES,S.level), oldTitle = pick(TITLES,oldLevel), gained = S.level - oldLevel;
  sfx.level();
  const draw = () => {
    const T = computeStats();
    openModal(`<div class="levelup">
      <div class="big">LEVEL UP</div>
      <div class="n">${S.level}</div>
      <p>+${gained} to all six stats · HP fully restored</p>
      ${newRank!==oldRank?`<div class="sysmsg">Rank up! <b>${oldRank} → ${newRank}</b></div>`:''}
      ${newTitle!==oldTitle?`<div class="sysmsg">New title earned: <b>${newTitle}</b></div>`:''}
      ${S.statPoints>0 ? `<h4 class="pickh">Choose a stat for your free point <span>(${S.statPoints} left)</span></h4>
        <div class="lvpick">${STAT_KEYS.map(k=>`<button class="lvstat" data-lv="${k}" style="--sc:${STATS[k].color}"><span>${STATS[k].icon}</span><b>${STATS[k].short}</b><em>${T[k].total}</em><small>${STATS[k].effect}</small></button>`).join('')}</div>
        <div class="mrow" style="justify-content:center"><button class="btn ghost" data-act="close">Save for later</button></div>`
      : `<div class="mrow" style="justify-content:center"><button class="btn" data-act="close">Continue</button></div>`}
    </div>`, S.statPoints>0);
    $('modal').querySelectorAll('[data-lv]').forEach(b=>b.onclick=()=>{
      const k = b.dataset.lv; if (S.statPoints<=0) return;
      S.statPoints--; S.alloc[k]++; sfx.stat(); save(); render(); draw();
    });
  };
  draw();
}
function showDailyReport(rep){
  sfx.hurt(); shakePlayer();
  openModal(`<h3>Daily Report</h3>
    <div class="sysmsg">${rep.gap>1?`You were away for ${rep.gap} days. `:''}You didn't finish ${rep.missed.length} daily quest${rep.missed.length===1?'':'s'}:
      <ul>${rep.missed.map(m=>`<li>${esc(m)}</li>`).join('')}</ul></div>
    <p style="color:var(--hp);font-weight:600">−${rep.dmg} HP</p>
    ${rep.fainted?`<div class="sysmsg" style="border-color:#6b1f35">💀 You fainted. Lost ${rep.fainted.lostXp} EXP and ${rep.fainted.lostGold} G.</div>`:''}
    <p style="color:var(--muted)">A new day has started. Your dailies have reset.</p>
    <div class="mrow"><button class="btn" data-act="close">Start the day</button></div>`, true);
}
function showFaint(f){
  queueModal(()=>openModal(`<h3>You fainted</h3><div class="sysmsg">💀 Your HP hit zero. You lost ${f.lostXp} EXP and ${f.lostGold} G.</div>
    <div class="mrow"><button class="btn" data-act="close">Continue</button></div>`, true));
}

/* ---------- PWA ---------- */
let deferredInstall = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
function updateInstallBtn(){ $('installBtn').classList.toggle('show', !isStandalone() && !!(deferredInstall || isIOS())); }
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; updateInstallBtn(); });
window.addEventListener('appinstalled', () => { deferredInstall = null; updateInstallBtn(); toast('Installed', 'CHUD Leveling is on your home screen.'); });
const devHost = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && !/[?&]sw\b/.test(location.search);
if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !devHost) {
  window.addEventListener('load', () => {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(()=>{});
    // a new version took over: reload once so every file comes from the same version
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !window.__reloading) { window.__reloading = true; location.reload(); } });
  });
}
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch(e){}

/* ---------- boot ---------- */
load();
AUDIO.adoptLegacy(S.sound);
applyStyle();
renderSoundBtn();
updateInstallBtn();
render();
function dayCheck(){ const rep = processDay(); if (rep) { render(); queueModal(()=>showDailyReport(rep)); flushHospital(); } }
dayCheck();
setInterval(()=>{ if (S.lastDay !== dayKey()) dayCheck(); }, 30000);
