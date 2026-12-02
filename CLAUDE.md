# CHUD Leveling

A leveling game for real life, shipped as an installable offline PWA. Plain static files, no build step, no backend.
Live: https://joshuakim9022.github.io/Chud-leveling/ (GitHub Pages, `main` branch, repo root). Saves live in each player's browser (`localStorage`), so a bad change here can break real players' progress.

## Run and test
- No build. Serve the folder statically and open it. A throwaway PowerShell server works; `.claude/launch.json` has a `ascend` config (port 8765) that points at a script in a session scratchpad, so recreate it if it is gone.
- On `localhost` the service worker is **off** (so you always see fresh files). Add `?sw` to the URL to test offline behaviour, then stop the server and reload.
- Unlike a normal page, the gate and Siege (Phaser) do not animate while the preview pane is hidden. Step them by hand: `GATE._debug().sc.game.step(t, 16.67)` in a loop. `GATE._debug()` returns `{R, P, sc, joy}` (run state, derived stats, scene, joystick). `SIEGE._debug()` returns `{R, MAP, sc, game, api}`; `api` has `build(spot, id)`, `upgrade(tower, path)`, `startWave(early)`, `spawnEnemy`, `finish` for scripted tests.
- The browser preview pane keeps its own `localStorage` and service worker. Clear both when a test leaves junk: `caches.keys()` / `navigator.serviceWorker.getRegistrations()`.

## File map
| File | Job |
|---|---|
| `index.html` | Shell. Script order matters: `data → audio → core → gearart → heroart → game → siege-data → siege → ui` |
| `css/app.css` | All styles (appended in sections per feature) |
| `js/data.js` | Pure data: stats, log types, achievements, milestones, shop items, cosmetics, slots. **Add content here** |
| `js/audio.js` | Procedural sound (`sfx.<id>()`, `AUDIO` settings). No audio files |
| `js/core.js` | Save/load + migrations, stat maths (`computeStats`), rewards, shop logic, day rollover |
| `js/gearart.js` | Pixel-art gear overlays, drawn in code, for the paper doll and the in-game sprite |
| `js/heroart.js` | The main character's animated atlas (idle/run/attack per weapon), shared by the gate and Siege. Outfit recolours happen here at runtime |
| `js/game.js` | The daily gate (Phaser 3). Tunables at the top and in `derive()` |
| `js/siege-data.js` | Siege content: rules, enemies, maps + waves, towers + upgrade paths, hero tuning. **Add Siege content here** |
| `js/siege.js` | Siege engine (Phaser 3): iso map, waves, towers, blockers, hero, HUD and menus |
| `js/ui.js` | Screens (`VIEWS.*`), modals, `ACTIONS` (click handlers keyed by `data-act`), PWA install |
| `sw.js` | Offline cache. **Bump `VERSION` and list new files in `APP_FILES` on every release** |
| `lib/phaser.min.js` | Phaser 3.80.1, vendored so the gate works offline. Do not load from a CDN |
| `assets/` | `hero.png` (183x640, the Hero tab paper doll) plus recolours (`-forest/-frost/-shadow/-gold`). `hero-sprite*.png` are no longer used |
| `assets/atlas/` | Texture atlases (PNG + Phaser JSON) made by `tools/sprite-sheet.ps1`: `hero`, `tower1`, `tower2` |
| `art-src/` | Original green-screen sprite sheets (kept for re-processing; not cached by the service worker) |
| `tools/sprite-sheet.ps1` | Sheet to atlas: chroma key + despill, slicing, foot-anchored frames, Phaser JSON. Usage at the top of the file |

## Rules that keep players' saves alive
- Save key is `chud.save`, versioned by `SAVE_VERSION` (data.js) and `MIGRATIONS` (core.js). To change the save shape: add a migration step, and give every new field a default in `freshState()` **and** the fill-in loop in `migrate()`. Never rename or drop a field without migrating it.
- The legacy `ascend.save.v1` is migrated once and kept as a backup. Never delete it.
- The chest slot's key is `'armor'` (label "Chest") for save compatibility. Don't rename it.
- Item and cosmetic ids (`w1`, `a5`, `o_frost`...) are stored in saves: never reuse or renumber them.

## How to add things
- **Milestone**: one object in `MILESTONES` (data.js): `progress: () => [current, goal, unit]` and `grants`. The gate reads grants via `unlocked(kind)`.
- **Log type**: entry in `LOG_TYPES` + a row in `LOG_GROUPS`; stat gains come from `realLifeParts()` in core.js.
- **Shop item**: object in `ITEMS` (stats, tier, cost) **and** a row in `GEARART.ART` (js/gearart.js) so it shows on the character. Gear is capped at ~25% of a stat's total in `computeStats()`, which is deliberate: real life and levels stay the main power source.
- **Sound**: add a def to `DEFS` in audio.js (`sfx.<id>` appears automatically). Frequent sounds need `vary`, a `gap` and a small `max`, and should be quiet.
- **Gear art**: kinds live in `HEAD/CHEST/WEAPON/ACC` in gearart.js, drawn on a 92x320 grid (half of `hero.png`). Anchor points are listed at the top of that file; check changes by rendering the item over `assets/hero.png`.

## Siege (tower defense)
- **Content is data** (js/siege-data.js). A map is a path of tile waypoints (straight legs along u or v), build spots, a view size and its waves. Enemies, waves and towers are plain tables. Tile coords: `x = (u - v) * 32`, `y = (u + v) * 16`, (0,0) is the playfield centre.
- **New tower**: make an atlas with `tools/sprite-sheet.ps1`, add it to `SIEGE_TOWERS` (cost, base stats, `anims` frame names, 3 paths x 5 tiers of `mods`), and add the atlas files to `APP_FILES`. Mods use the keys listed at the top of siege-data.js; a brand-new behaviour needs code in siege.js (`onHitEffects`, `syncSummons`, or a new entry in `ABILITY` for a tier-5 power).
- **Path rule** (`pathState`): one path to 5, a second to 2, the third locks. Mods merge in order: `*Mul` keys multiply, other numbers add, objects merge.
- **Depth**: ground image -10000, shadows -5000, anything standing uses its foot y, effects 50000, bars 90000, text 95000. Ranges are ellipses (`SIEGE_RULES.isoY`), use `gdist()` for ground distance.
- **Blockers** (soldiers, guardian barrier, hero) share one interface: `{x, y, r, cap, engaged:Set, alive(), holdsBoss(), hit(dmg, enemy), stun(s)}`. Bosses ignore blockers unless `holdsBoss()` is true.
- **Rewards**: the tab is always playable; `siegeEnd()` (ui.js) pays `SIEGE_RULES.reward()` once per day, only after all dailies are done, and records the best stars per map in `S.siege`. Retreating pays nothing.
- **Sounds**: Siege maps game events to sounds in `SOUND` (siege.js); its own defs are the `t*` entries in audio.js (tBuild, tUpgrade, tSell, tBlade, tSword, tLeak, tWave, tFreeze, tBurst, tWaveSw, tSoldier).
- **Balance** was tuned with a scripted bot (build/upgrade list executed as gold allows, game stepped by hand). Results are noted above the waves in siege-data.js. Re-run something similar after changing costs, HP or bounties: no-upgrade play should lose on the boss wave, a sensible upgraded defense should win.
- **Towers ignore real-life stats.** Only the hero reads `computeStats()`, through `SIEGE_HERO.stats(T)`: STR damage, VIT HP/regen, AGI speed, INT ability power/cooldowns, FOC crit, CHA respawn. Milestone passives adjust it in `heroStats()`; milestone abilities (Sprint, Arcane) appear as extra buttons via `SIEGE_HERO.abilities[id].has(unlocks)`.
- **Hero**: the shared atlas from heroart.js (same weapon-based swings as the gate). Tapping empty ground sets its post; it walks there, holds up to `SIEGE_HERO.block` enemies, steps out to meet enemies near the post and walks back. It dies and respawns at the post after `respawn` seconds.

## Things that bit us (don't repeat)
- **Gate depth/bounds.** The world was once unbounded and characters used `depth = y` against a floor at depth -1000, so walking up made everything vanish. The arena is now fixed (`ARENA` in game.js); use `zOf(y)` for character depth and keep ground items at 50, projectiles 4000+, effects 5000+, text 6000. The camera bounds extend past the arena by the measured HUD height so the HUD never covers a character at a wall.
- **Audio autoplay.** The `AudioContext` can only start from a user gesture. `audio.js` unlocks on the first tap and re-resumes after the OS suspends it; sounds are dropped (not queued) until then. Don't create a context at load time.
- **Hero picture sizing.** `.stage` has the art's exact 183:640 aspect ratio and a height computed from the viewport. Gear layers are `inset:0` children of the stage, so they stay aligned at any size. Don't give the character image its own fixed height.
- **The in-game hero is an atlas, not the paper doll.** Gear overlays (gearart.js) only fit `hero.png`'s pose, so they are not drawn on the animated sprite; the equipped weapon picks the attack animation instead (`HEROART.STYLE`). All atlas frames share one logical size with the feet at the same point (the frame pivot), so `(x, y)` is the ground point and animations never jitter. Arcade bodies are set explicitly around the legs.
- **Phaser Blitter ignores its own scale.** Siege's ground was once a Blitter at `setScale(1/RES)`: bobs drew at 2x and the road didn't match the enemies' path. The ground is now painted once into a canvas and shown as one image.
- **Service worker + `file://`.** Service workers don't run from a file, only over http(s) (localhost counts). A cache that lacks a new file makes installed copies break offline, so cross-check `APP_FILES` against what `index.html` loads.

## Shop and gear flow
The shop only buys. Equipping happens on the Hero tab (slot buttons around the character, or the Inventory list). After a purchase the toast offers "Equip now". Stat comparisons use `statsWith(slot, id)`, which runs the real `computeStats()` with a hypothetical item, so the numbers include the gear cap and match what you get. Cosmetics (outfits, colours, auras) are still chosen in the shop.

## Deploy
- Repo: `joshuakim9022/Chud-leveling` (renamed from `ascend`). Commit, then **ask before pushing**.
- Release: bump `VERSION` in `sw.js` (currently `chud-v4`), add new files to `APP_FILES`, push to `main`; Pages rebuilds in about a minute. Installed copies update on the next online open and reload once.
- The old address `/ascend/` is a redirect page in the separate `joshuakim9022.github.io` repo (its `main` branch), not in this repo.
- Commits use GitHub's noreply email (set repo-locally).
