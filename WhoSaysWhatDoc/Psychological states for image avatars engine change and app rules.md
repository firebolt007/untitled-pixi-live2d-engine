# Psychological states for image avatars: engine change and app rules

24 Dec 2026 · @fan

## Summary

Image avatars get psychological states made of three layers: a background behind the character, a symbol (漫符) beside it, and movement of the picture. The engine now supplies the movement: 13 effects that run on top of the existing motion presets, in commits `6ec3e58` and `515c74c` on the engine’s `whosayswhat` branch. The app will hold the rule that turns each of 15 states into engine calls, and will draw the symbols and backgrounds itself.

The app work has not started. It waits for approval and will be built on the branch where the app’s file tree has changed, so this doc names no app files.

## Concepts

A psychological state is what the reader picks for a character’s line, for example gloomy (消沉). Each state is made of up to three layers, and its motion has two parts.

- **Background** (効果背景): drawn behind the character, such as gloom lines or flowers.
- **Symbol** (漫符): drawn beside the head or on the chest, such as ? or ♥.
- **Motion**: the picture itself moves. It is a **base motion** (an existing preset: breath, none, elastic, explosion) plus an optional **effect** on top (hop, swell, sink and so on).
- **Sets**: each character uses one set, and every set is complete: it lists every state the character can show, in picker order, each with all its layers. `default` (all 15 states) serves original characters. `zura` (Katsura) and `tksg` (Takasugi) are hand-made sets: they reuse default’s states by name, may have their own version of a state, and may leave a state out. A state id means the same state in every set.

## Engine change

The image avatar gained one call, `setEffect(effect, options)`, next to the existing `setMotion(preset)`. The image adapter exposes it as an optional `setEffect` on the avatar instance; Live2D and PNGTuber avatars do not have it.

| Effect | Movement | Used by |
| --- | --- | --- |
| `hop` | a small hop every 0.9 s, a stretch in the air and a squash on landing | happy |
| `swell` | the face area swells with the inflate timing, then settles after about 3.4 s | confused |
| `nag` | three beats, each a longer puff out then a shorter pull in, then a pause; 2.4 s per burst | nagging |
| `puff` | the whole figure puffs up a little in 0.6 s and stays expanded | smug |
| `jolt` | one hard jolt, then still and a little drained of colour | shocked |
| `sink` | sinks and slumps while the colour drains to grey-blue | gloomy |
| `droop` | slow, heavy breathing while the top sags and leans | bored |
| `push` | a slow push-in toward the viewer, then still | serious |
| `ripple` | a light, slow shock wave with a faint ring, every 2.6 s | happy (tksg) |
| `heartbeat` | the chest bulges at the heart on each lub-dub and the body pulses | lovestruck |
| `melt` | a faint tremble while the lower half melts and the colours cool | afraid |
| `jelly` | only a thin band along the outline sways; warmth arrives slowly | touched |
| `heartRipple` | one light ripple from the heart that fades halfway to the edge; a little warmth | touched (tksg) |

- **Placement**: `face` (default 50% across, 30% down) places swell, nag and puff. `heart` (default 40% across, 66% down) places heartbeat and heartRipple. Values outside 0 to 1 are rejected before anything changes.
- **Clock**: every `setEffect` call restarts the effect’s clock, and `setEffect(null)` removes it. The preset keeps running underneath on its own clock.
- **Same rules as the presets**: effects scale with the picture’s intensity setting. Intensity 0 and reduced motion turn them off and show the plain picture.
- **Colour**: tint changes apply to the picture only, so symbols and backgrounds keep their own colours.
- **Layers**: only `ripple` adds a child layer (its ring), created on first use.
- **Outline effects**: `jelly` and `heartRipple` move pixels near the outline through a WebGL filter. On first use they read the first frame’s pixels and build a small outline map, at most 1024 px on its longest side. The picture’s own border is not an outline, so a body cut off at the bottom stays still there. Where the pixels cannot be read, as in tests, only the colour change shows.
- **Timing helpers**: `nagBeat(time)` and `heartbeat(time)` are exported, so the app’s nagging bubble and heart symbol can pop on the same beats as the picture.

Checks: 38 engine tests pass, 11 of them new. Lint and the type-check pass for the image and avatar code, and every effect was checked in a browser through the built package. The engine’s full check still fails on the missing Cubism SDK, as it did before this change. The main repo’s submodule pointer still names the old engine commit.

## App rules

The app keeps one table that gives every state its four parts; the default set below is what original characters get.

| State | Id | Background | Symbol | Base motion | Effect |
| --- | --- | --- | --- | --- | --- |
| 平常 | `neutral` | — | — | breath | — |
| 开心 | `happy` | a few small pink flowers | — | breath | hop |
| 惊讶 | `surprised` | flickering concentration lines (集中線) | ! | elastic | — |
| 震惊 | `shocked` | white flash, then dark with lightning | dark lines over the top of the figure | none | jolt |
| 生气 | `angry` | pulsing dark red with rising heat | red anger vein | explosion | — |
| 疑惑 | `confused` | drifting grey haze (もやもや) | ? | elastic | swell |
| 无言 | `speechless` | flat, pale and still | … (dots appear one by one) | none | — |
| 消沉 | `gloomy` | dark blue lines hanging from the top (縦線) | sigh puff | none | sink |
| 害怕 | `afraid` | cold, trembling lines | — | breath | melt |
| 感动 | `touched` | — | — | none | jelly |
| 心动 | `lovestruck` | pink bubbles rising | ♥ on the chest | breath | heartbeat |
| 唠叨 | `nagging` | — | speech bubble with a scribble | breath | nag |
| 无聊 | `bored` | flat grey | Zzz | none | droop |
| 得意 | `smug` | sparkles (キラキラ) | glint | breath | puff |
| 认真 | `serious` | steady concentration lines and an aura around the silhouette | — | none | push |

- **tksg (Takasugi)** has 14 states: default’s without `afraid`. Two are his own versions: `touched` is breath with heartRipple at his heart (50% across, 55% down), and `happy` is breath with ripple, keeping default’s flowers. The other 12 are default’s, reused by name.
- **zura (Katsura)** has no versions of its own yet, so its set is default’s 15.
- **Which set**: 桂 uses zura, 高杉 uses tksg, and every other character uses default.
- **Symbols** are drawn at about 65% of the prototype’s first size, without a white outline. Default places them at a guessed head spot in the upper right of the picture; the ♥ sits on the heart point.

## How a state is applied

*Diagram: One saved state becomes two engine calls and two app layers (applying a state · 4 steps, 4 parts)*

+ Reader picks a state · per line and character
+ Saved with the line · a state id, such as gloomy
+ Line is shown · on the stage
+ Look up the state in the character’s set · 桂 → zura · 高杉 → tksg · everyone else → default
+ Base motion (highlighted) · setMotion · such as none
+ Effect (highlighted) · setEffect · such as sink
+ Symbol · beside the head · such as a sigh puff
+ Background · behind the character · such as gloom lines
+ two engine calls · two layers the app draws
+ Reader picks a state → Saved with the line
+ Saved with the line → Line is shown
+ Line is shown → Look up the state in the character’s set
+ Look up the state in the character’s set → Base motion; Effect; Symbol; Background

When a line is shown, the stage looks up the state in the character’s set. The set already holds all of the state’s layers, so nothing is filled in from default at that point; a state the set does not have shows no state. Only the base motion and the effect go through the engine; the app draws the symbol and the background itself.

## Why it is designed this way

- **The rule lives in the app.** The states, their symbols and backgrounds, and the zura and tksg versions are this site’s design and characters. The app draws symbols and backgrounds anyway, so the whole rule stays in one place. The engine only offers building blocks, and another host could build different states from them.
- **Two engine calls: base motion and effect.** A state often needs two movements at once, on different clocks: confused is one elastic bounce plus a held swell, lovestruck is breathing plus a heartbeat, touched is a still picture plus jelly. One call would need an id for every combination and every character’s variant. `setMotion` also stays the call every avatar format already has, and a picked motion can replace the base without dropping the effect. The app wraps both calls in one place.
- **The same ids in every set, and every set complete.** The saved choice is a state id that does not depend on the character, so it stays meaningful when the picture changes or another character plays the line; if the character’s set does not have it, the line shows no state. Each character’s picker shows its own set. A set lists every state it has: it reuses one of default’s by name, or builds its own version from it in place (tksg’s happy is default’s happy with ripple instead of hop). So what a character can show is written in one place, a state is left out by not listing it, a new default state reaches a hand-made set only when it is added there, and looking a state up needs no fallback or merging at run time. The cost is a longer hand-made set (tksg lists 14 states), and a state meant for everyone has to be added to each hand-made set.
- **Default works without knowing where the face is.** Original characters’ pictures are unknown, so default uses only a background, a symbol at a guessed head spot, and movement of the whole picture. Face and eye symbols (heart eyes, blush, spiral eyes) belong in character sets, where face points can be placed by hand. The swell assumes the face is in the upper part and reaches 80% of the picture’s size, so a wrong guess still reads as the upper body puffing up.
- **Outline effects use a filter.** The picture’s mesh is a 25 × 25 grid, about 26 px per cell on a 650 px portrait: too coarse for a thin band along the outline. A map built from the picture’s alpha lets the filter move only that band. The heart ripple follows the body’s overall shape, an oval, because following the exact edge in every direction made a spiky, torn ring.
- **Effects follow the presets’ rules.** They tint only the picture and obey intensity and reduced motion, so they behave like the motions the engine already had.

## Open decisions

- [ ] **Motion row for image avatars**: keep it as an override of the state’s base motion (recommended), or hide it.
- [ ] **Scope**: image avatars only for now (recommended), while PNGTuber and Live2D keep their own expressions.
- [ ] **Background area**: only behind the character’s slot with a soft fade, as the prototype does, or the whole stage. This matters when two characters are on stage.
- [ ] **Head positions for zura and tksg**, so their symbols sit beside the real head instead of the guessed spot.
- [ ] **Cubism SDK**: installing it (a licensed download) is needed to run the app’s stage tests.

## Next steps

The app work comes in three small steps, each type-checked and tested, after approval:

1. The state table and the complete sets; the picker lists the character’s states for image avatars; the choice is saved per line; the motion layer is applied through the two engine calls. Tests that expect an image to have no states change.
2. The symbols layer, timed with `nagBeat` and `heartbeat`.
3. Backgrounds behind each character’s slot.

The first app change also moves the main repo’s submodule pointer to the engine commits. The approved prototype’s source is kept in `local/states-prototype/` (not tracked by git) as the visual reference.
