# Avisos de terceros

PulsoClip incluye código y componentes de terceros. Sus avisos de copyright y
licencias se conservan aquí, como exigen sus términos.

## Cutawan (MIT)

Parte de PulsoClip se basa en el proyecto Cutawan.

```
MIT License

Copyright (c) 2026 Cutawan Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Otros componentes

- **FFmpeg** (vía `ffmpeg-static`): binarios con licencia GPL. Código fuente y
  licencia: https://ffmpeg.org/ — PulsoClip lo ejecuta como proceso aparte.
- **ONNX Runtime** (MIT), **Electron** (MIT), **React** (MIT), **Tailwind CSS** (MIT).
- **Fuentes** Anton, Poppins, Noto Emoji y Noto Color Emoji: SIL Open Font
  License 1.1. Los textos de licencia están en `resources/fonts/`.
- **yt-dlp** (Unlicense), descargado en tiempo de ejecución.

Las dependencias npm completas y sus licencias se pueden listar con
`npx license-checker --production`. Revisa este archivo antes de cada release.
