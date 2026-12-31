# Impact Lab audio

Metal, glass, breaking, wood and rock samples are from rubberduck’s [75 CC0 breaking / falling / hit SFX](https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Source archive [sfx_breaking_and_falling.zip](https://opengameart.org/sites/default/files/sfx_breaking_and_falling.zip). Files bfh1_NAME_0N.ogg become NAMEN.wav after mono conversion, resampling, leading silence trimming and high-pass filtering.

## Synthesized effects

The vehicle engines, collision thump and crumple are synthesized locally. Run `node scripts/prepare-audio.mjs` with FFmpeg installed to regenerate them. Supply the ZIP path as the first argument to also rebuild the secondary Foley effects with tar. Tire and scrub loops are procedural. The hall impulse response is synthesized in AudioEngine.js.
