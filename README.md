# PulsoClip (community edition)

[![CI](https://github.com/mdospina/pulsoclip_opensource/actions/workflows/ci.yml/badge.svg)](https://github.com/mdospina/pulsoclip_opensource/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Electron](https://img.shields.io/badge/Electron-desktop-47848f)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![UI](https://img.shields.io/badge/UI-English%20%C2%B7%20Espa%C3%B1ol-ff4d8d)

**English** · [Español](README.es.md)

Turn long videos and live streams into short vertical clips. PulsoClip finds the best moments, burns in
animated captions, reframes for vertical video, makes thumbnails and dubs voices. Rendering, face tracking,
editing and export run on your computer, with your own API keys. The interface is available in English and
Spanish.

<p align="center">
  <img src=".github/assets/pulsoclip-clips.png" alt="Clips found in a long video, each with an editorial score" width="760">
</p>

## What it does

- **Finds the moments.** An AI pass reads the transcript (and, optionally, sampled frames) and picks complete
  stories, with an editorial review so weak or half-told clips are flagged before you export.
- **Captions that fit the video.** Animated caption styles, word highlighting and hook titles, drawn the same way
  in the preview and in the exported file.
- **Vertical, square or wide.** Automatic framing that follows the speaker, split layouts, zoom on emphasis and
  tighten cuts that remove pauses and filler words.
- **Live streams.** Record a YouTube, Twitch or Kick stream and cut the moments where the chat explodes.
- **Thumbnails and dubbing.** AI thumbnails (with your OpenAI key) and voice dubbing with ElevenLabs.
- **Niche finder.** Find which videos are taking off, which small channels are growing fastest and which topics
  several channels are riding right now (needs a free YouTube Data API key).
- **Private by design.** The full video never leaves your computer: only extracted audio, transcript text and
  sampled frames go to the provider you choose.

<p align="center">
  <img src=".github/assets/pulsoclip-editor.png" alt="The clip editor with animated captions, trim bar and layout options" width="760">
</p>

## Community edition vs. PulsoClip licence

| | Community edition (free) | PulsoClip licence |
|---|---|---|
| Cutting, captions, reframing, export, live capture, niche finder | ✅ | ✅ |
| AI with **your own keys** (OpenAI, OpenRouter, any OpenAI-compatible API, ChatGPT plan through Codex) | ✅ | ✅ |
| Local Whisper | ✅ | ✅ |
| AI with **no keys to set up**: AI credits on PulsoClip's service | – | ✅ |
| Moderated AI thumbnails with a prepaid wallet, dubbing voice list, support | – | ✅ |
| Official installer with automatic updates | – | ✅ |

A licence bought at [pulsoclip.online](https://pulsoclip.online) can be activated in this edition
(Settings → License). The paid features run on the PulsoClip service, not inside this code.

## Run it

Requires **Node.js 20+** (Python 3.10+ only for local Whisper). FFmpeg is bundled.

```bash
git clone https://github.com/mdospina/pulsoclip_opensource.git
cd pulsoclip_opensource
npm install
npm run dev        # development with hot reload
npm test           # unit tests
npm run package    # installer for your system (nsis / dmg / AppImage), in release/
```

Add your own keys in **Settings**: OpenAI (or OpenRouter, or a compatible endpoint) for analysis and
transcription, ElevenLabs for dubbing, and a YouTube Data API v3 key for the niche finder (free from
Google Cloud). Keys are stored encrypted on your computer.

To explore the interface without spending anything, seed a demo project:

```bash
npx tsx --tsconfig tsconfig.node.json scripts/seed-demo.ts
```

The macOS build is not Apple-signed; see [`docs/instalacion-mac.md`](docs/instalacion-mac.md) (in
Spanish) for the first-launch steps. Windows builds are not code-signed either, so SmartScreen may
warn on first run: click **More info**, then **Run anyway**.

## How the code is laid out

| Folder | What lives there |
|---|---|
| `src/main/` | Electron main process. `src/main/pipeline/` holds transcription, clip detection, face tracking and rendering. |
| `src/shared/` | Logic used by both the preview and the export (caption layout, cuts, zoom planning, scoring), so the two never disagree. |
| `src/renderer/` | The React interface (Tailwind). |
| `src/preload/` | The typed bridge between the interface and the main process. |
| `src/shared/i18n/` | The Spanish dictionary; English texts are the source. |
| `scripts/` | Offline pipeline tests, benchmarks and the translation tooling. |
| `tests/` | Unit tests (vitest). CI also runs a render test and a UI smoke test. |

`AGENTS.md` has notes for AI coding agents, and is worth a read for humans too.

## Where help is welcome

Good places to start (look for the `good first issue` label):

- **Translations.** The app already works in English and Spanish; adding a language means a new dictionary.
- **Caption styles** and hook-title templates.
- **Tests and docs** for the niche finder, the live-capture stage and the export checks.
- **Platform polish** on macOS and Linux, which get the least testing.

Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) first. Run `npm test`, `npm run typecheck` and
`npm run lint` before opening a pull request. Every pull request is reviewed by the maintainer.

## Security

Please report vulnerabilities privately; see [`SECURITY.md`](SECURITY.md).

## License and trademark

Code: MIT ([`LICENSE`](LICENSE)), including components from the original Cutawan project and
third-party software ([`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)). The name and logo
"PulsoClip" are not covered by the MIT license: see [`TRADEMARK.md`](TRADEMARK.md).
