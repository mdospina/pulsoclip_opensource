# PulsoClip (community edition)

AI video editor for creators: finds viral clips in long videos and live streams, burns in animated
captions, reframes for vertical video, makes AI thumbnails and dubs voices. Desktop app
(Electron + Vite + React + TypeScript). Rendering, face tracking, editing and export run on your
computer.

Editor de video con IA para creadores: encuentra clips virales en videos largos y directos, añade
subtítulos animados, recuadra para vertical, crea miniaturas con IA y dobla voces. App de escritorio.
El render, el seguimiento de caras, la edición y la exportación corren en tu computador.

## Community edition vs. PulsoClip licence / Edición comunitaria y licencia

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

## Run it / Ejecutarla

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
transcription, ElevenLabs for dubbing, a YouTube Data API v3 key for the niche finder (free from
Google Cloud). Keys are stored encrypted on your computer. The full video is never uploaded: only
extracted audio, transcript text and sampled frames go to the provider you choose.

The macOS build is not Apple-signed; see `docs/instalacion-mac.md` for the first-launch steps.
Windows builds are not code-signed either, so SmartScreen may warn on first run.

## Contributing / Contribuir

See `CONTRIBUTING.md`. Run `npm test`, `npm run typecheck` and `npm run lint` before opening a pull request.

## License and trademark / Licencia y marca

Code: MIT (`LICENSE`), including components from the original Cutawan project and third-party
software (`THIRD_PARTY_NOTICES.md`). The name and logo "PulsoClip" are not covered by the MIT license:
see `TRADEMARK.md`.
