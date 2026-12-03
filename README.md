# Rival Script — Chrome-Ready 2.5D Tactical Rooftop Fighter

A locked-60 FPS, zero-dependency, Chrome-ready 2.5D tactical fighting game translating every core system of the **Rival Script Design Blueprint** into HTML5 Canvas + Web Audio API.

## Play Immediately in Chrome
- **Modular project (works via `file://` or any static server):** Open `index.html` directly in Google Chrome.
- **Single-file portable build:** Open `dist/rival-script-standalone.html` in Chrome (zero external assets, works 100% offline).
- **Rebuild standalone bundle:** `python3 build_singlefile.py`

## Controls (Keyboard, Sifu Ergonomics, Touch, or Chrome Gamepad)
| Action | Primary Key | Alternate / Sifu Style |
| --- | --- | --- |
| Move Left / Right | `A` / `D` | `←` / `→` |
| **Guided Duck / Weave Slip** (High, Mid, Unblockable) | `S` | `↓` or `Guard + A/D/S` |
| **Guided Hop Slip** (Low, Unblockable) | `W` | `↑` or `Guard + W` |
| **Guard** (disabled with Chrono Tape) | Hold `Shift` / `Space` | Gamepad `L1`/`L2` |
| **Light Jab (`L`)** — 5f startup | `J` | `Z` |
| **Mid Hook (`M`)** — 8f startup | `K` | `X` |
| **Low Sweep (`2M`)** — 10f startup | `U` | `S + K` |
| **Heavy Finisher (`H`)** — 12f startup | `L` | `C` |
| **EX Crimson Fang (`EX`, 50 Focus)** — 10f startup | `I` | `V` / `E` |
| Toggle **Training Mode Hitboxes & Markov Overlay** | `T` | HUD Toolbar |
| Pause / Single-Frame Advance (Training Mode) | `P` / `.` | Training Panel |
| Retry Moment (Replay Takeover) | `R` | Takeover Bar |

## Implemented Blueprint Systems (Subagents 1–9)
1. **60 Hz Frame Data & Asymmetric Balance (`js/constants.js`, `js/engine.js`):** 850 HP Viper vs 1,400 HP Colossus (~1.57× EHP via Guts curves below 70% HP), 1–3 hit Hyper-Armor & Poise, Guard Crack math (34/48/38 Guard dmg + unscaled chip), Focus & Negative Penalty, Neutral vs Guided Slip Counter combo proration (`L-M-M-H-EX` = `387.3` dmg, `464.8` in Round 3 Redline), and Round 2+ High Feint → Low (`16f + 24f`).
2. **Adaptive Multi-Markov AI (`js/ai.js`):** Human-observable delayed perception (zero frame-0 input reading) driving parallel `m = 1..7` Markov chains (`D = 0.9` decay) that dynamically adapt attack weights to player habits.
3. **2.5D Plane Physics & 2D Virtual AABBs (`js/engine.js`):** ±550 cm arena bounds, 600 cm separation tether, Pushbox separation, reciprocal corner pushback transfer, decoupled hitstop hurtboxes, and interactive Training Mode overlay.
4. **Cinematic 2.5D Rooftop & Fighters (`js/renderer.js`):** 52.0° horizontal FOV midpoint dolly camera (`360–740 cm`, `316.8 cm` Redline, `259.2 cm` Slip zoom), Chiaroscuro Void pre-match rig, Channel 1/2 rim lighting, Viper 7-node Verlet cloth sash, wet puddles with mirror reflections + ripples, boot-bending crack weeds, eroding Overdrive cracks, and double-coded CVD-safe telegraphs.
5. **Pre-Match Artifacts, Expected Points & Replay Takeover (`js/telemetry.js`):** Glass Fang, Chrono Tape, Vengeance Core, Iron Lung; Chess.com V2 logistic `EP(t)` win-probability chart and Brilliant–Blunder event grading; 20 Hz circular ring buffer for unlimited Replay Takeover + frame scrubbing.
6. **Adaptive Web Audio Engine (`js/audio.js`):** 124 BPM beat-quantized 4-stem music (Round 1 Drums+Pad → Round 2 Bass → Round 3 Glitch/Lead) synced to rooftop neon signage, Submix LPF slow-mo sweeps, sidechain ducking + Overdrive pre-impact silence pocket, layered rain ambience, and 4-layer psychoacoustic punch foley.
