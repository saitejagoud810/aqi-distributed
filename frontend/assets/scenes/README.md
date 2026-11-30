# Photo mode (optional)

By default the dashboard draws an illustrated living room. To use photo backgrounds instead:

1. Add up to 5 landscape images (16:9, e.g. 1600x900), one per weather scene. The images should
   contain no text, cards, charts or buttons, because the dashboard draws those itself.
2. Save them here as `sunny.jpg`, `rain.jpg`, `snow.jpg`, `fog.jpg`, `storm.jpg`.
3. Copy `manifest.example.json` to `manifest.json`.
4. Set `window` for each image: `[left, top, width, height]` of the window glass,
   in percent of the image. The live rain / snow / fog / lightning animation is drawn in that area.
   Keep it above the heads of anyone sitting in front of the window.

Any scene that has no image falls back to the illustration. Photo mode needs the page served
over http (the gateway, or `python -m http.server` in `frontend/`), not opened as a file.

Suggested look for each scene, so all five match: the same room and camera angle, with only the
weather outside the window and the lighting changing.

- **sunny.jpg**: clear morning sky, skyline and trees outside, warm light
- **rain.jpg**: grey afternoon, raindrops on the glass, cool tones
- **snow.jpg**: snowy evening, warm lamp light inside
- **fog.jpg**: misty morning, muted colours
- **storm.jpg**: dark stormy night, room lit by the lamp
