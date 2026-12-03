# CHUD Leveling

A leveling game for real life, shipped as an installable offline PWA. Plain static files, no build step, no backend.
Live: https://joshuakim9022.github.io/Chud-leveling/ (GitHub Pages, `main` branch, repo root). Saves live in each player's browser (`localStorage`), so a bad change here can break real players' progress.

## Run and test
- No build. Serve the folder statically and open it. A throwaway PowerShell server works; `.claude/launch.json` (untracked) has a `ascend` config (port 8765) that points at a `serve.ps1 -Root <repo>` in a session scratchpad (an `HttpListener` that serves files with `Cache-Control: no-store`), so recreate it and update the path if it is gone.
- On `localhost` the service worker is **off** (so you always see fresh files). Add `?sw` to the URL to test offline behaviour, then stop the server and reload.
- Unlike a normal page, the gate and Siege (Phaser) do not animate while the preview pane is hidden. Step them by hand: `GATE._debug().sc.game.step(t, 16.67)` in a loop. `GATE._debug()` returns `{R, P, sc, joy}` (run state, derived stats, scene, joystick). `SIEGE._debug()` returns `{R, MAP, sc, game, api}`; `api` has `build(spot, id)`, `upgrade(tower, path)`, `startWave(early)`, `spawnEnemy`, `finish` for scripted tests.
- The browser preview pane keeps its own `localStorage` and service worker. Clear both when a test leaves junk: `caches.keys()` / `navigator.serviceWorker.getRegistrations()`.

## File map
| File | Job |
|---|---|
| `index.html` | Shell. Script order matters: `data → audio → core → gearart → heroart → game → siege-data → siege → ui` |
| `css/app.css` | All styles: tokens, components, then one numbered section per screen (see "UI design system"). `js/embers.js` loads after `ui.js` |
| `js/data.js` | Pure data: stats, log types, achievements, milestones, shop items, cosmetics, slots. **Add content here** |
| `js/audio.js` | Procedural sound (`sfx.<id>()`, `AUDIO` settings). No audio files |
| `js/core.js` | Save/load + migrations, stat maths (`computeStats`), rewards, shop logic, day rollover |
| `js/gearart.js` | Pixel-art gear overlays, drawn in code, for the paper doll and the in-game sprite |
| `js/heroart.js` | The main character's animated atlas (idle/run/attack per weapon), shared by the gate and Siege. Outfit recolours happen here at runtime |
| `js/game.js` | The daily gate (Phaser 3). Tunables at the top and in `derive()` |
| `js/siege-data.js` | Siege content: rules, enemies, maps + waves, towers + upgrade paths, hero tuning. **Add Siege content here** |
| `js/siege.js` | Siege engine (Phaser 3): illustrated map + layout, waves, towers, blockers, hero, HUD and menus |
| `js/ui.js` | Screens (`VIEWS.*`), modals, `ACTIONS` (click handlers keyed by `data-act`), line icons (`ICONS`, `ico()`), PWA install |
| `js/embers.js` | Decorative ember particles behind the app (one canvas, see "UI design system") |
| `fonts/` | Chakra Petch, Rajdhani, Inter as woff2 so they work offline (licence in `fonts/LICENSE.txt`) |
| `sw.js` | Offline cache. **Bump `VERSION` and list new files in `APP_FILES` on every release** |
| `lib/phaser.min.js` | Phaser 3.80.1, vendored so the gate works offline. Do not load from a CDN |
| `assets/` | `hero.png` (183x640, the Hero tab paper doll) plus recolours (`-forest/-frost/-shadow/-gold`); `siege-map.webp` (the Siege map). `hero-sprite*.png` are no longer used |
| `assets/atlas/` | Texture atlases (PNG + Phaser JSON) made by `tools/sprite-sheet.ps1`: `hero`, `tower1`, `tower2` |
| `art-src/` | Original green-screen sprite sheets (kept for re-processing) and `ui-mockup.webp` (the UI design reference). Not cached by the service worker |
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
- **Content is data** (js/siege-data.js). Enemies, waves and towers are plain tables.
- **Maps are illustrated images** (`assets/siege-map.webp`, 1376x768, the only map: `neon`). A map lists its `image`/`size`, and every position is **normalized** `[x, y]` (0-1 of the image): `path` (road centreline waypoints, portal to base; the engine draws a Catmull-Rom curve through them, so put points on the dashed centre line and closer together in bends), `spots` (pad centres, the only build spots), `portal`, `base` (the shield: flashes on a leak, shows lives) and `safe` (box holding path, pads and towers). The world is the image in its own pixels ((0,0) top-left), so speeds, ranges and radii are image pixels. `mapGeo()` in siege.js converts it all.
- **Checking alignment**: Settings > Developer > Siege debug overlay (stored per device in `localStorage['chud.siegeDebug']`, not in the save; `?siegedebug` in the URL also works; `G` toggles it in a match). It draws the path, its lane edges (`spread`), waypoints, pads (`P<i>` = index in `spots`), portal, base and the safe box. Pad centres and the path were first measured from the image's pixels (bright cyan blobs = pads, centre dashes = path) and then checked with the overlay.
- **Screen fit** (`layout()`): the whole image is shown (letterboxed) and the HUD never covers `safe`. Two HUD arrangements are measured, top/bottom bars or left/right rails (`.siege.rails`, wins on wide phone screens in landscape), and the one that draws the map larger is used. On a phone held in portrait `.s-rotate` covers the game (pure CSS media query) and `update()` stops the clock; `lockLandscape()` also asks for landscape where the browser allows it (installed app / fullscreen). The manifest's `orientation` is `any` so the installed app can rotate.
- **New tower**: make an atlas with `tools/sprite-sheet.ps1`, add it to `SIEGE_TOWERS` (cost, base stats, `anims` frame names, 3 paths x 5 tiers of `mods`), and add the atlas files to `APP_FILES`. Mods use the keys listed at the top of siege-data.js; a brand-new behaviour needs code in siege.js (`onHitEffects`, `syncSummons`, or a new entry in `ABILITY` for a tier-5 power).
- **Path rule** (`pathState`): one path to 5, a second to 2, the third locks. Mods merge in order: `*Mul` keys multiply, other numbers add, objects merge.
- **Depth**: map image -10000, shadows -5000, pad glows -4000, anything standing (towers, enemies, hero, soldiers) uses its foot y so lower on screen draws in front, effects 50000, bars 90000, debug 94000, text 95000. Ranges are ellipses (`SIEGE_RULES.isoY`), use `gdist()` for ground distance.
- **Blockers** (soldiers, guardian barrier, hero) share one interface: `{x, y, r, cap, engaged:Set, alive(), holdsBoss(), hit(dmg, enemy), stun(s)}`. Bosses ignore blockers unless `holdsBoss()` is true.
- **Rewards**: the tab is always playable; `siegeEnd()` (ui.js) pays `SIEGE_RULES.reward()` once per day, only after all dailies are done, and records the best stars per map in `S.siege`. Retreating pays nothing.
- **Sounds**: Siege maps game events to sounds in `SOUND` (siege.js); its own defs are the `t*` entries in audio.js (tBuild, tUpgrade, tSell, tBlade, tSword, tLeak, tWave, tFreeze, tBurst, tWaveSw, tSoldier).
- **Balance** was tuned with a scripted bot (build/upgrade list executed as gold allows, game stepped by hand). Results are noted above the waves in siege-data.js. Re-run something similar after changing costs, HP or bounties: no-upgrade play should lose on the boss wave, a sensible upgraded defense should win.
- **Towers ignore real-life stats.** Only the hero reads `computeStats()`, through `SIEGE_HERO.stats(T)`: STR damage, VIT HP/regen, AGI speed, INT ability power/cooldowns, FOC crit, CHA respawn. Milestone passives adjust it in `heroStats()`; milestone abilities (Sprint, Arcane) appear as extra buttons via `SIEGE_HERO.abilities[id].has(unlocks)`.
- **Hero**: the shared atlas from heroart.js (same weapon-based swings as the gate). Tapping empty ground sets its post; it walks there, holds up to `SIEGE_HERO.block` enemies, steps out to meet enemies near the post and walks back. It dies and respawns at the post after `respawn` seconds.
- **Keyboard (desktop)**: WASD / arrow keys move the hero 8-way (diagonals normalised, clamped to `MAP.safe`). Keys override a tapped destination and the spot where it stops becomes the new post. Held keys live in `R.keys` (read in `updateHero`), are cleared on window blur, and every key is ignored while an input/textarea/select is focused or Ctrl/Meta/Alt is down. The Gate (`onKey` in game.js) has the same guards and the same WASD/arrows.
- **Abilities**: `SIEGE_HERO.abilities` entries have `kind: 'active'` (always owned, keys Q, E in order) or `'milestone'` (unlocked by milestones, keys 1, 2, 3 in order among the ones owned); `SIEGE_HERO.keys` lists the keys and `buildAbilityButtons()` builds `R.keymap`. Buttons show a recharge ring (`--cd`), seconds left (`.cdn`), a key badge (`kbd`, only on mouse devices) and flash when cast/ready. Rally draws a gold aura while active. Iron Grip, Iron Lungs, Still Mind and Socialite are **passives** (no button): see `heroStats()`.
- **Hi-DPI**: the canvas is `Phaser.Scale.NONE` at CSS size x `dpr` (`pickDpr()`: device ratio, max 3, max ~8.5M pixels) with `zoom: 1/dpr`; `onWinResize()` re-sizes it. All layout maths (`fitFor`, `hudInsets`, `toScreen`, popup placement) is in CSS pixels and the camera zoom is `f.z*dpr`. Never go back to `Scale.RESIZE`: it is always 1 canvas pixel per CSS pixel and blurs on any screen with a pixel ratio above 1. The Gate still uses RESIZE (pixel-style art, same blur on hi-DPI, not yet changed).
- **Map image**: shown at the logical size `def.size` (1376x768) with bilinear filtering, so a higher-resolution file of the same aspect ratio (43:24) can replace `assets/siege-map.webp` without changing any coordinate. For crisp output on big/hi-DPI screens export 2752x1536 (2x), WebP quality 90+ or lossless; stay at or under 4096 px wide (older phone GPUs cap textures there).

## Things that bit us (don't repeat)
- **Gate depth/bounds.** The world was once unbounded and characters used `depth = y` against a floor at depth -1000, so walking up made everything vanish. The arena is now fixed (`ARENA` in game.js); use `zOf(y)` for character depth and keep ground items at 50, projectiles 4000+, effects 5000+, text 6000. The camera bounds extend past the arena by the measured HUD height so the HUD never covers a character at a wall.
- **Audio autoplay.** The `AudioContext` can only start from a user gesture. `audio.js` unlocks on the first tap and re-resumes after the OS suspends it; sounds are dropped (not queued) until then. Don't create a context at load time.
- **Hero picture sizing.** `.stage` has the art's exact 183:640 aspect ratio and a height computed from the viewport. Gear layers are `inset:0` children of the stage, so they stay aligned at any size. Don't give the character image its own fixed height.
- **The in-game hero is an atlas, not the paper doll.** Gear overlays (gearart.js) only fit `hero.png`'s pose, so they are not drawn on the animated sprite; the equipped weapon picks the attack animation instead (`HEROART.STYLE`). All atlas frames share one logical size with the feet at the same point (the frame pivot), so `(x, y)` is the ground point and animations never jitter. Arcade bodies are set explicitly around the legs.
- **Siege tower range is very sensitive to pad distance.** On the illustrated map the pads sit 65-105 px from the road centre (more in ground distance, since vertical pixels count 1/isoY). Ranges 120/105 lost on wave 9 with no upgrades; 135/118 holds to the boss. The boss leaks 20 (it must be killed). Re-run the bot after moving pads or changing ranges.
- **Browser preview screenshots at 125% DPI** can show a cropped, zoomed copy of the page while clicks still map to the full viewport. To look at Siege, show `game.renderer.snapshot()` as an `<img>` at 80% size, or trust coordinates over the picture.
- **Service worker + `file://`.** Service workers don't run from a file, only over http(s) (localhost counts). A cache that lacks a new file makes installed copies break offline, so cross-check `APP_FILES` against what `index.html` loads.

- **Siege HUD buttons that listen for `pointerdown` die under a capture-phase `stopPropagation`.** The root once had `addEventListener('pointerdown', stop, true)` to keep HUD taps off Phaser; capture runs before the target, so the ability buttons never got the event. Keep that guard in the bubble phase (it still stops the event reaching Phaser's window listeners) and test HUD buttons with real clicks, not only by calling the function.
- **Iron Grip knockback never ran**: the enemy the hero hits is always held by it (`blockedBy === hero`), and the check required `!blockedBy`.
- **Blurry Siege map**: canvas at 1 pixel per CSS pixel on a hi-DPI screen, plus a 1376x768 lossy source. See "Hi-DPI" and "Map image" under Siege.
- **Phaser listens for mouse/touch events, not pointer events.** To simulate a tap in a test, use a real click (or `MouseEvent`), a synthetic `PointerEvent` on the canvas does nothing. The preview pane's viewport emulation changes `innerWidth` without firing `resize`: dispatch it yourself.

## UI design system (css/app.css)
The look follows `art-src/ui-mockup.webp`: dark navy, glowing cyan frames, chamfered panels, embers. The file has numbered sections: 1 fonts, 2 tokens, 3 base + background, 4 components, 5 shell, 6 Quests, 7 other screens and modals, 8 Gate/Siege overlays.
- **Use the tokens, not raw colours.** `--accent`/`--accent2` are overwritten at runtime by the Colors cosmetic (`applyStyle()` in ui.js), so glows and edges are `color-mix()`ed from them. Other tokens: surfaces `--fill/--fill2/--fill3`, `--line/--line2`, `--edge/--edge-soft/--glow`, text `--text/--muted`, meaning `--gold/--hp/--good/--bad/--fire/--pts`, fonts `--f-display` (Chakra Petch: titles, buttons), `--f-num` (Rajdhani: numbers), `--f-body` (Inter), sizes `--r*`, `--s*`, `--cut`, `--tap` (44px).
- **Components**: `.panel` (frame is `::before`, corner brackets and the cut accent are `::after`, the shape is a `clip-path`, so nothing inside may stick out past its corners), `.card` (tinted by `--cc`), `.tag` (in-card chip, `--tc2`), `.chip` (status pill, `--chc`), `.btn` (+ `.ghost`, `.danger`, `.big`), `.iconbtn` (+ `.sm`), `.bar.xp/.hp` (striped), `.tabs/.tab`, inputs, `.empty`, `.modal`, `.toast`. Rows in section 7 (`.lrow, .item, .grow, .mstone, .gab`...) share the card look through one grouped selector; set `--cc` (stat `--sc`, tier `--tc`) to tint them.
- **One colour per stat**, the same everywhere: STR red, VIT green, INT blue, AGI amber, FOC purple, CHA pink. They live in `STATS[k].color` (data.js) and as `--c-*` tokens; keep both in sync.
- **Icons**: the tab bar, header and add buttons use the line icons in `ICONS` / `ico(name)` at the top of ui.js (24x24, stroked with `currentColor`). Content (stats, items, logs) keeps its emoji.
- **Fonts are local** (`fonts/*.woff2`, latin subset). No network font requests; the service worker caches them.
- **Embers** (`js/embers.js`): one small canvas behind the app. Stops while the tab is hidden or a game overlay is open (`body.in-gate`), and stays off with `prefers-reduced-motion`.
- **Phones** (≤700px): the tab bar becomes a fixed bottom nav and the profile card stacks. Touch targets are at least 44px (`@media (pointer:coarse)` rules, plus `::after` hit-area extenders on the small checkbox and points pill).
- **Siege HUD sizes**: `layout()` measures `#sHud`/`#sBar`, so bigger chips or bars shrink the map. Check both bars and rails (e.g. 844x390) after changing them.

## Shop and gear flow
The shop only buys. Equipping happens on the Hero tab (slot buttons around the character, or the Inventory list). After a purchase the toast offers "Equip now". Stat comparisons use `statsWith(slot, id)`, which runs the real `computeStats()` with a hypothetical item, so the numbers include the gear cap and match what you get. Cosmetics (outfits, colours, auras) are still chosen in the shop.

## Deploy
- Repo: `joshuakim9022/Chud-leveling` (renamed from `ascend`). Commit, then **ask before pushing**.
- Release: bump `VERSION` in `sw.js` (currently `chud-v7`), add new files to `APP_FILES`, push to `main`; Pages rebuilds in about a minute. Installed copies update on the next online open and reload once.
- The old address `/ascend/` is a redirect page in the separate `joshuakim9022.github.io` repo (its `main` branch), not in this repo.
- Commits use GitHub's noreply email (set repo-locally).
