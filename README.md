# Empire at War: Browser Edition - Admiral's Directive

<img width="1730" height="909" alt="Star Wars Empire at War: Admiral's Directive" src="docs/admirals-directive.png" />

<a href="https://hostileninja.github.io/Empire-At-War-Browser-Edition-Admirals-Directive/"><img src="docs/play-now.svg" alt="Play Now" height="48"></a>

<a href="https://github.com/hostileninja/Empire-At-War-Browser-Edition-Admirals-Directive/releases/latest/download/AdmiralsDirective-setup.exe"><img src="docs/download-windows.svg" alt="Download Installer" height="48"></a>

**Prefer a desktop app?** [Download the latest installer](https://github.com/hostileninja/Empire-At-War-Browser-Edition-Admirals-Directive/releases/latest/download/AdmiralsDirective-setup.exe) (about 16 MB, no browser needed; see [download/](download/) for notes).

A mod of [Glenn332's Empire at War: Browser Edition](https://github.com/Glenn332/Empire-At-War-Browser-Edition),
which runs *Star Wars: Empire at War* and *Forces of Corruption* on a new engine in your browser. This version adds a
ship builder and makes individual ships matter in galactic conquest. It is published with the original author's
permission.

 <a href="https://discord.gg/TrtdzKJmYc"><img src="public/icons/discord-button.svg" alt="Get Involved"></a>


## What this mod adds

- **Ship designer:** in galactic conquest, build your own variants of ships and space stations. Swap weapons, place
  new gun mounts, change the fighter hangar, shields, armor, engines and abilities, all within a tonnage budget.
- **Directional shields:** shielded ships have separate fore, aft, port and starboard shields.
- **GC delayed reinforcements:** fleets already on their way to a planet jump into the battle there, later the further out
  they were.
- **Persistent ship damage:** damaged ships stay damaged between battles until they are repaired over time above a friendly planet.
- **Ship component research and refits:** unlock designer options with a research tree, and refit ships you already own.
- **Named ships with experience:** ships earn ranks, and you choose which one arrives as reinforcement.
- **Fleet rosters:** one list of everything you have in space. **Can rename any ship at will**.
- **Wrecks:** destroyed frigates and larger ships stay on the battlefield. Ships steer around them and they block
  weapons fire. Hulks that a death animation drops out of the fight stop blocking.
- **Boarding actions:** board and capture enemy capital ships. First phase, for the human player only.
- **Ship stats:** ship descriptions show hull, shields, weapons and fighters.
- **Ground units (first step):** the Design Bureau's **Ground units** tab designs infantry platoons: how many squads, and which soldier (rifle, carbine, grenadier, rocketeer, officer ...) stands in each slot, with a 3D view of the soldiers and their weapons as you edit, and abilities you can give a squad from any the faction has. It reads platoons, squads and weapons from the game data, so mods work; Age of the Clone Wars is the main test.
- **Computer players adapt:** an AI that keeps losing works out which of its ships die most and redesigns them against what it met, such as anti-fighter batteries against swarms. It reads each weapon's role from the game data, so modded weapons work.

The ship designer works in single-player galactic conquest only, and the computer does not design ships yet. Details are in
[the ship builder notes](docs/shipbuilder/DESIGN.md) and [the boarding notes](docs/boarding/DESIGN.md).

## Screenshots

<img width="1280" height="733" alt="image" src="https://github.com/user-attachments/assets/b021d80b-a42f-4008-b53d-834e7115008b" />
<img width="1274" height="725" alt="image" src="https://github.com/user-attachments/assets/260be334-a8d8-4b78-a85c-9e92c1056470" />
<img width="2549" height="1295" alt="image" src="https://github.com/user-attachments/assets/97859e7f-f33e-478d-8cc7-5523a7f95204" />

## How to play it

**[Play the mod in your browser](https://hostileninja.github.io/Empire-At-War-Browser-Edition-Admirals-Directive/)** with
Chrome, Edge, Brave or Firefox on a computer. You need your own copy of *Star Wars: Empire at War - Gold Pack*; on
first start, point the game at your installed game folder. Internet multiplayer does not work on this site yet.

[playeaw.com](https://playeaw.com) and the original's Windows app run the original game **without** these additions.

### Running it on your own computer

For development. You need
[Git](https://git-scm.com), [Node.js](https://nodejs.org) and your own copy of *Star Wars: Empire at War - Gold Pack*.

```bash
git clone -b shipbuilder https://github.com/hostileninja/Empire-At-War-Browser-Edition-Admirals-Directive.git
cd Empire-At-War-Browser-Edition-Admirals-Directive
npm install
npm start
```

Then open http://localhost:8377/. The server reads the game from a `Star Wars Empire at War` folder next to this one,
or from `SWR_GAME=<path>`. Nothing of the game is hosted or shipped here.

## The base game

Everything below comes from the original project: space and land skirmish, galactic conquest, multiplayer and mods.
[progression.md](progression.md) shows what is finished, partial and missing. If you enjoy it, support its author on
[Ko-fi](https://ko-fi.com/Z4S429CUIG) or join the [original's Discord](https://discord.gg/KMv48XHfQe).

## Built for big battles

The point is to play battles the original engine struggles with:

- Hundreds of ships and fighters at once. The built-in benchmark starts at 100 against 100 and goes up to 400 ships
  per side.
- Hot paths such as route planning and the soldiers' animation run in WebAssembly. The space battle can step on a
  thread of its own, apart from the drawing.
- Rendering uses WebGL or WebGPU, with instancing and batching, so dense mod battles stay fluid.
- Press **F2** in any battle or on the galaxy map to see frame times live.

## Faithful to the original

The engine is new code, not a port of the original executable. It behaves like the original because it reads the
same files and follows the same rules: the XML unit database, the `.meg` archives, the models and animations,
particles, maps, the Lua story and AI scripts, the audio events and the game's own dialogs. Where the original's
behaviour is not obvious from its data, it is worked out from how the original engine does it. Where something is
still our own approximation, the progress list says so.

## Controls

The controls are the same as the original:

| | |
|---|---|
| Left click / drag | select, box-select (Shift adds, double click selects the same type) |
| Right click | move, or attack what is under the cursor |
| Ctrl + right click | attack-move |
| M / T / F / G / X | move, attack, attack-move, guard, stop |
| WASD / arrows / screen edge / middle-drag | pan |
| Wheel / Q, E | zoom / rotate |
| Ctrl + middle-drag | turn and tilt the camera, also on the galaxy map (remap it under Controls → Other) |
| Ctrl+1…9, 1…9 | set / recall a control group |
| P, + / - | pause, game speed |
| Esc | cancel, deselect, menu |

## For developers

It is plain JavaScript modules on three.js, with no build step needed to run it.

```bash
npm install
npm start
```

This starts a development server on http://localhost:8377/. It serves the game data straight out of an install next
to this folder (`../Star Wars Empire at War`) or from `SWR_GAME=<path>`. Add `--mod <path>` to lay a mod over it.

Some useful addresses:

- `play.html?autostart&faction=Empire&enemy=Rebel&map=KUAT` skips the setup screen.
- `play.html?mode=land` starts a land battle.
- `play.html?benchmark=100` starts the space benchmark, and `play.html?mode=land&benchmark=30` the land one.
- `viewer.html?model=EV_STARDESTROYER.ALO` opens the model viewer.

Other commands:

| Command | What it does |
|---|---|
| `npm run wasm` | rebuild the WebAssembly modules from `wasm/` |
| `npm run build:prod` | build the site into `dist/` |
| `npm run deploy:prod` | build and publish the site and the multiplayer lobby (`lobby/`) to Cloudflare |
| `npm run app` | build the desktop app, "Admirals Directive", for the system it runs on (`src-tauri/`, Tauri; Windows, macOS or Linux). It installs beside the original Browser Edition app (own name, data folder, `admiralsdirective://` links and update feed). Set `TAURI_SIGNING_PRIVATE_KEY` to the updater key; the installer lands in `src-tauri/target/release/bundle/nsis/` |
| `npm run app:android` | build the Android app (an APK; needs JDK 17, `ANDROID_HOME` and `NDK_HOME`; `-- --debug` for a test build, `-- --tester` for a release APK signed with the SDK debug key to share with testers) |

The code lives in a few places:

- `public/` is the whole site.
- `public/js/` holds the file formats, rendering and audio.
- `public/js/game/` holds the simulation, AI, HUD, land battles and galactic conquest.
- `tools/` has Node helpers and tests.

## Use of AI

The additions in this mod were written with Anthropic's Claude. The original project is also AI-assisted; see
[its README](https://github.com/Glenn332/Empire-At-War-Browser-Edition#use-of-ai). The project has no generated assets:
every model, texture, sound and voice line comes from your own copy of the game.

## License

Copyright (C) 2026 Glenn332 (original engine)  
Modifications copyright (C) 2026 hostileninja, made in December 2026

The engine's code is free software: you can redistribute it and/or modify it under the terms of the GNU General
Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option)
any later version. It is distributed in the hope that it will be useful, but without any warranty. See
[LICENSE](LICENSE) for the full text.

Bundled libraries keep their own licenses: three.js and Fengari are MIT (`public/vendor/three/LICENSE`,
`public/vendor/fengari/LICENSE`), and the FFmpeg core is GPL-2.0-or-later (`public/vendor/ffmpeg/COPYING.GPLv2`,
source in `public/vendor/ffmpeg/SOURCE.md`).

## Legal

This is a non-commercial fan project. It is not affiliated with or endorsed by Lucasfilm, Disney, Petroglyph or
Electronic Arts. *Star Wars*, *Star Wars: Empire at War* and its game data are © and ™ Lucasfilm Ltd. / Petroglyph.
The license above covers only this project's own code. It grants no rights to the game, its data, or the Star Wars
names and trademarks. The engine contains none of the original game's code or data; you need your own copy of the
game to play.
