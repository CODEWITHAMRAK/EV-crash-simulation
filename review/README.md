# Octavia crash review

[Four damage stages from three angles](octavia-stages.jpg) · [Matched original and rebuilt lab](lab-comparison.jpg)

The [50 km/h side study](octavia-50-study.mp4) shows the hood and front wheel against the barrier. The final tracking views cover [10 km/h](crash-10.mp4), [50 km/h](crash-50.mp4), and [120 km/h](crash-120.mp4). The moving frames show the actual simulation at quarter speed, with one 120 Hz physics step per output frame in a 30 fps file.

| Launch speed | Simulated crush | Front tire clearance to wall |
|---|---:|---:|
| 10 km/h | 0.067 m | 0.478 m |
| 50 km/h | 0.460 m | 0.290 m |
| 120 km/h | 0.909 m | 0.110 m |

Across the three stopped vehicles, the rendered nose finished within 0.04 mm of the barrier plane. The exported shapes also passed the front wheel envelope vertex check. The [overhead](final-120-overhead.png) and [side](final-120-side.png) captures show the severe crash from both directions. These measurements describe the simulated geometry.

## Frame timing

Headless Chrome used Intel Iris Xe Graphics through ANGLE Direct3D 11. The WebGL drawing buffer was 1280 × 720, with device pixel ratio 1. Samples were taken inside the React Three Fiber frame loop during a warm orbit and a live 50 km/h crash. The offline video capture uses a separate clock.

| Sample | Frames | Mean | 95th percentile | Mean fps |
|---|---:|---:|---:|---:|
| Orbit | 120 | 16.67 ms | 17.4 ms | 60.0 |
| Crash | 90 | 16.62 ms | 17.6 ms | 60.2 |

The [browser results](review-results.json) include speed, energy, impulse, deceleration, contact clearance, geometry state, and control checks. The [asset check](asset-check.json) measures the decoded GLB at the four stage endpoints.

## Reproduce

Run from the project root. The capture script uses Vite, Chrome, FFmpeg, and playwright-core. Set PLAYWRIGHT_MODULE and CHROME_PATH when using external installations. The baseline images record the preceding release. Running baseline mode renders whichever revision is currently checked out.

```text
node scripts/check-crash-shapes.mjs --save
node scripts/review-crash.mjs asset
node scripts/review-crash.mjs final
```
