/* CHUD Leveling: static game data. Edit these tables to tune or extend the game. */

const SAVE_VERSION = 2;

const DIFF = {
  easy:  {label:'Easy',   xp:10,  gold:3,  dmg:4},
  normal:{label:'Normal', xp:25,  gold:8,  dmg:7},
  hard:  {label:'Hard',   xp:50,  gold:15, dmg:10},
  epic:  {label:'Epic',   xp:100, gold:35, dmg:14},
};

const STAT_KEYS = ['str','vit','int','agi','foc','cha'];
const STATS = {
  str:{name:'Strength',     short:'STR', icon:'💪', color:'#ff6b6b', source:'Gym PRs (bench, squat, deadlift vs bodyweight)', effect:'Damage'},
  vit:{name:'Vitality',     short:'VIT', icon:'❤️', color:'#3ddc97', source:'Cardio, steps, sleep',                          effect:'Max HP, HP regen'},
  int:{name:'Intelligence', short:'INT', icon:'🧠', color:'#4fb3ff', source:'Study hours, courses, exams',                   effect:'Spell power, cooldowns'},
  agi:{name:'Agility',      short:'AGI', icon:'🏃', color:'#2ee6d6', source:'Sports, runs, mobility work',                   effect:'Move speed, dodge'},
  foc:{name:'Focus',        short:'FOC', icon:'🎯', color:'#b48cff', source:'Deep work, reading, meditation',                effect:'Crit chance, accuracy, range'},
  cha:{name:'Charisma',     short:'CHA', icon:'🗣️', color:'#ffc94d', source:'Social events, languages, networking',          effect:'Allies, shop discount'},
};

const RANKS  = [[1,'F'],[5,'E'],[10,'D'],[20,'C'],[35,'B'],[50,'A'],[75,'S'],[100,'SS']];
const TITLES = [[1,'Novice'],[5,'Apprentice'],[10,'Adventurer'],[20,'Veteran'],[35,'Elite'],[50,'Champion'],[75,'Legend'],[100,'Chud Lord']];

/* keyword guesses for the quest stat picker */
const STAT_GUESS = {
  str:/gym|lift|bench|squat|deadlift|push|pull|weights|strength/i,
  agi:/run|jog|sprint|sport|ball|soccer|tennis|swim|bike|cycl|climb|yoga|stretch|mobility|hike|dance/i,
  vit:/sleep|water|eat|veg|fruit|cook|meal|vitamin|bed|health|doctor|floss|teeth|skin|shower|nap|protein|walk|steps|cardio/i,
  int:/study|learn|course|code|coding|practice|homework|lecture|research|exam|class|piano|guitar/i,
  foc:/read|book|meditat|journal|deep work|focus|plan|write|clean|chore|work|errand|budget/i,
  cha:/call|friend|family|text|date|meet|social|network|party|talk|mom|dad|message|language|spanish|french|japanese|korean/i,
};

/* ---- real-life logs ----
   Each log type feeds one stat. `xp` returns the EXP the log is worth (gold = xp/3).
   Field types: num, text, select, date (every log also gets a date). */
const LOG_TYPES = {
  lift:      {name:'Lift PR',       icon:'🏋️', stat:'str', fields:[
                {k:'lift', label:'Lift', type:'select', options:[['bench','Bench press'],['squat','Squat'],['deadlift','Deadlift']]},
                {k:'kg',   label:'Weight (kg)', type:'num', step:0.5, min:1},
                {k:'bw',   label:'Bodyweight (kg)', type:'num', step:0.1, min:20, remember:true}],
              xp:e=>20, sum:e=>`${({bench:'Bench',squat:'Squat',deadlift:'Deadlift'})[e.lift]} ${e.kg} kg @ ${e.bw} kg BW`},
  run:       {name:'Run',           icon:'👟', stat:'agi', fields:[{k:'km',label:'Distance (km)',type:'num',step:0.01,min:0.1},{k:'min',label:'Time (min, optional)',type:'num',step:1,min:0,optional:true}],
              xp:e=>Math.min(60, Math.round(10 + e.km*5)), sum:e=>`${e.km} km${e.min?` in ${e.min} min`:''}`},
  sports:    {name:'Sports',        icon:'⚽', stat:'agi', fields:[{k:'min',label:'Minutes',type:'num',step:5,min:5},{k:'note',label:'Sport',type:'text',optional:true}],
              xp:e=>Math.min(40, Math.round(e.min/3)), sum:e=>`${e.note?e.note+' · ':''}${e.min} min`},
  mobility:  {name:'Mobility',      icon:'🤸', stat:'agi', fields:[{k:'min',label:'Minutes',type:'num',step:5,min:5}],
              xp:e=>Math.min(25, Math.round(e.min/2)), sum:e=>`${e.min} min`},
  cardio:    {name:'Cardio',        icon:'🚴', stat:'vit', fields:[{k:'min',label:'Minutes',type:'num',step:5,min:5}],
              xp:e=>Math.min(40, Math.round(e.min/3)), sum:e=>`${e.min} min`},
  steps:     {name:'Steps',         icon:'🚶', stat:'vit', fields:[{k:'steps',label:'Steps',type:'num',step:100,min:100}],
              xp:e=>Math.min(25, Math.round(e.steps/1000)), sum:e=>`${Number(e.steps).toLocaleString()} steps`},
  sleep:     {name:'Sleep',         icon:'😴', stat:'vit', fields:[{k:'hours',label:'Hours slept',type:'num',step:0.25,min:1}],
              xp:e=>e.hours>=7 ? 15 : 5, sum:e=>`${e.hours} h`},
  study:     {name:'Study session', icon:'📚', stat:'int', fields:[{k:'hours',label:'Hours',type:'num',step:0.25,min:0.25},{k:'note',label:'Subject',type:'text',optional:true}],
              xp:e=>Math.min(60, Math.round(e.hours*15)), sum:e=>`${e.note?e.note+' · ':''}${e.hours} h`},
  course:    {name:'Finished course',icon:'🎓', stat:'int', fields:[{k:'note',label:'Course name',type:'text'}],
              xp:e=>80, sum:e=>e.note},
  exam:      {name:'Exam',          icon:'📝', stat:'int', fields:[{k:'note',label:'Exam',type:'text'}],
              xp:e=>50, sum:e=>e.note},
  deepwork:  {name:'Deep work',     icon:'🧑‍💻', stat:'foc', fields:[{k:'min',label:'Minutes',type:'num',step:5,min:5}],
              xp:e=>Math.min(50, Math.round(e.min/4)), sum:e=>`${e.min} min`},
  reading:   {name:'Reading',       icon:'📖', stat:'foc', fields:[{k:'min',label:'Minutes',type:'num',step:5,min:5},{k:'note',label:'Book',type:'text',optional:true}],
              xp:e=>Math.min(35, Math.round(e.min/3)), sum:e=>`${e.note?e.note+' · ':''}${e.min} min`},
  meditation:{name:'Meditation',    icon:'🧘', stat:'foc', fields:[{k:'min',label:'Minutes',type:'num',step:1,min:1}],
              xp:e=>Math.min(25, Math.round(e.min)), sum:e=>`${e.min} min`},
  social:    {name:'Social / networking', icon:'🎉', stat:'cha', fields:[
                {k:'kind',label:'Type',type:'select',options:[['event','Social event'],['network','Networking']]},
                {k:'note',label:'What',type:'text',optional:true}],
              xp:e=>25, sum:e=>`${e.kind==='network'?'Networking':'Social event'}${e.note?' · '+e.note:''}`},
  language:  {name:'Language practice', icon:'🈶', stat:'cha', fields:[{k:'min',label:'Minutes',type:'num',step:5,min:5},{k:'note',label:'Language',type:'text',optional:true}],
              xp:e=>Math.min(35, Math.round(e.min/3)), sum:e=>`${e.note?e.note+' · ':''}${e.min} min`},
};
/* order + grouping on the Log screen */
const LOG_GROUPS = [
  ['str', ['lift']],
  ['vit', ['cardio','steps','sleep']],
  ['int', ['study','course','exam']],
  ['agi', ['run','sports','mobility']],
  ['foc', ['deepwork','reading','meditation']],
  ['cha', ['social','language']],
];

/* Achievements (+25 gold each). `test` receives (S, T) where T = computed totals. */
const ACH = [
  {id:'first',  icon:'👣', name:'First Step',         desc:'Complete your first quest',           test:s=>s.totalQuests>=1},
  {id:'q10',    icon:'📜', name:'Getting Started',    desc:'Complete 10 quests',                  test:s=>s.totalQuests>=10},
  {id:'q50',    icon:'🗡️', name:'Quest Hunter',       desc:'Complete 50 quests',                  test:s=>s.totalQuests>=50},
  {id:'q100',   icon:'🛡️', name:'Centurion',          desc:'Complete 100 quests',                 test:s=>s.totalQuests>=100},
  {id:'q500',   icon:'☄️', name:'Unstoppable',        desc:'Complete 500 quests',                 test:s=>s.totalQuests>=500},
  {id:'l5',     icon:'⭐', name:'Rising',             desc:'Reach level 5',                       test:s=>s.level>=5},
  {id:'l10',    icon:'🌟', name:'Double Digits',      desc:'Reach level 10',                      test:s=>s.level>=10},
  {id:'l25',    icon:'💫', name:'Seasoned',           desc:'Reach level 25',                      test:s=>s.level>=25},
  {id:'l50',    icon:'👑', name:'Royalty',            desc:'Reach level 50',                      test:s=>s.level>=50},
  {id:'s7',     icon:'🔥', name:'On Fire',            desc:'7-day streak on a daily quest',       test:s=>s.quests.some(q=>(q.best||0)>=7)},
  {id:'s30',    icon:'⛓️', name:'Iron Will',          desc:'30-day streak on a daily quest',      test:s=>s.quests.some(q=>(q.best||0)>=30)},
  {id:'d7',     icon:'📅', name:'Consistent',         desc:'Be active 7 days in a row',           test:s=>activeStreak(s)>=7},
  {id:'perfect',icon:'✨', name:'Perfect Day',        desc:'Finish every daily in a day (min 3)', test:s=>!!s.flags.perfect},
  {id:'epic',   icon:'🐉', name:'Epic Feat',          desc:'Complete an Epic quest',              test:s=>!!s.flags.epic},
  {id:'log1',   icon:'📒', name:'Field Notes',        desc:'Log your first real-life activity',   test:s=>s.logs.length>=1},
  {id:'log100', icon:'📚', name:'Chronicler',         desc:'Log 100 real-life activities',        test:s=>s.logs.length>=100},
  {id:'shop',   icon:'🎁', name:'Treat Yourself',     desc:'Claim a reward from the shop',        test:s=>s.rewardsClaimed>=1},
  {id:'g500',   icon:'💰', name:'Treasure Hoard',     desc:'Earn 500 gold in total',              test:s=>s.totalGold>=500},
  {id:'stat25', icon:'📈', name:'Specialist',         desc:'Get any stat to 25',                  test:(s,T)=>STAT_KEYS.some(k=>T[k].total>=25)},
  {id:'bal',    icon:'⚖️', name:'Well-Rounded',       desc:'Get every stat to 15',                test:(s,T)=>STAT_KEYS.every(k=>T[k].total>=15)},
  {id:'faint',  icon:'💀', name:'Back From the Brink',desc:'Faint, then keep going',              test:s=>!!s.flags.fainted},
];

/* ---- milestones: permanent unlocks from real-life logs ----
   To add one: give it an id, a `progress` function returning [current, goal, unit],
   and `grants` (ability / passive / spell ids the gate understands, see GATE_* in game.js). */
const MILESTONES = [
  {id:'sprint',    icon:'💨', name:'Sprint',        kind:'Ability', req:'Log your first 5K run',
   desc:'Dash ability in the gate: a quick burst of speed with a moment of invincibility.',
   progress:()=>[maxOf('run','km'), 5, 'km'], grants:{ability:'sprint'}},
  {id:'irongrip',  icon:'✊', name:'Iron Grip',     kind:'Passive', req:'Log a 100 kg bench press',
   desc:'+15% damage, and your hits knock enemies back.',
   progress:()=>[bestLift('bench'), 100, 'kg'], grants:{passive:'irongrip'}},
  {id:'arcane',    icon:'🔮', name:'Arcane School', kind:'Spell',   req:'Reach a 30-day study streak',
   desc:'New spell school. Arcane Barrage fires a volley of homing missiles.',
   progress:()=>[studyStreaks().best, 30, 'days'], grants:{spell:'arcane'}},
  {id:'ironlungs', icon:'🫁', name:'Iron Lungs',    kind:'Passive', req:'Run 50 km in total',
   desc:'+8% move speed in the gate.',
   progress:()=>[sumOf('run','km'), 50, 'km'], grants:{passive:'ironlungs'}},
  {id:'socialite', icon:'🤝', name:'Socialite',     kind:'Passive', req:'Log 10 social or networking events',
   desc:'+1 ally companion fights with you in the gate.',
   progress:()=>[logsOf('social').length, 10, 'events'], grants:{passive:'socialite'}},
  {id:'zen',       icon:'🪷', name:'Still Mind',    kind:'Passive', req:'Meditate for 10 hours in total',
   desc:'+5% crit chance in the gate.',
   progress:()=>[sumOf('meditation','min')/60, 10, 'h'], grants:{passive:'zen'}},
];
