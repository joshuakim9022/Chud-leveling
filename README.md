# CHUD Leveling

A leveling game for real life. Complete real quests to earn EXP, log what you actually do to grow your stats, and spend those stats in a daily action gate.

Play: **https://joshuakim9022.github.io/Chud-leveling/**

Install it as an app: open the site on your phone and tap **Install** (Android) or **Share → Add to Home Screen** (iPhone). Works offline. Progress is saved on your device; use Settings → Export to back it up.

## How it works

- **Quests** (dailies, habits, one-time tasks) give EXP and gold. Leveling comes from quests.
- **Every level-up** gives +1 to all six stats and 1 free point you assign on the level-up screen (or later from the Hero tab).
- **Log tab**: real-life activity feeds stats.

  | Stat | Real-life source | In the gate |
  |---|---|---|
  | Strength | Lift PRs (bench, squat, deadlift vs bodyweight) | Damage |
  | Vitality | Cardio, steps, sleep | Max HP, regen |
  | Intelligence | Study hours, courses, exams | Spell power, cooldowns |
  | Agility | Runs, sports, mobility | Speed, dodge |
  | Focus | Deep work, reading, meditation | Crit, accuracy, range |
  | Charisma | Social events, networking, languages | Allies, shop discount |

  Total stat = level stats + allocated points + real-life bonus + gear (gear is capped at 25% of the total).
- **Milestones** unlock permanently from real logs: first 5K run → *Sprint*, 100 kg bench → *Iron Grip*, 30-day study streak → *Arcane School*, and more.
- **Shop**: buy equipment (head, chest, weapon, accessory), cosmetics (flannel colors, app themes, auras) and your own real-life rewards. Charisma gives a discount. Equip gear on the **Hero** tab: it shows on your character, with a stat comparison before you commit.
- **Daily Gate**: once all of today's dailies are done, you get one survivors-style run: 10 waves, then the Gatekeeper boss. Clearing it raises the gate number and difficulty. Rewards: gold and gear.

## Code map

- `index.html`: page shell
- `css/app.css`: styles
- `js/data.js`: game data (stats, log types, milestones, items, cosmetics, achievements). Add milestones or items here.
- `js/audio.js`: procedural sound effects (no audio files)
- `js/core.js`: save data, migrations, stat math, rewards
- `js/gearart.js`: pixel-art gear overlays drawn in code
- `js/ui.js`: screens and actions
- `js/game.js`: the gate (Phaser 3); tunables at the top
- `lib/phaser.min.js`: Phaser 3.80.1, vendored so it works offline
- `sw.js`: offline cache

Saves are versioned (`SAVE_VERSION` in `data.js`, `MIGRATIONS` in `core.js`). Old Ascend saves migrate automatically and are kept as a backup.

## Updating

After changing any file, bump `VERSION` in `sw.js` (e.g. `chud-v3`) so installed copies pick up the update, then commit and push. On `localhost` the service worker is skipped so you always see fresh files; add `?sw` to the URL to test offline mode locally.
