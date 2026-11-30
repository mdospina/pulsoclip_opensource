# PulsoClip (edición comunitaria)

[English](README.md) · **Español**

Editor de video con IA para creadores: encuentra clips virales en videos largos y transmisiones en
vivo, añade subtítulos animados, recuadra para video vertical, crea miniaturas con IA y dobla voces.
App de escritorio (Electron + Vite + React + TypeScript). El render, el seguimiento de caras, la
edición y la exportación corren en tu computador. La interfaz está en español e inglés.

## Edición comunitaria y licencia de PulsoClip

| | Edición comunitaria (gratis) | Licencia de PulsoClip |
|---|---|---|
| Cortes, subtítulos, recuadro, exportar, captura de directos, buscador de nichos | ✅ | ✅ |
| IA con **tus propias claves** (OpenAI, OpenRouter, cualquier API compatible con OpenAI, plan de ChatGPT con Codex) | ✅ | ✅ |
| Whisper local | ✅ | ✅ |
| IA **sin configurar claves**: créditos de IA en el servicio de PulsoClip | – | ✅ |
| Miniaturas con IA moderadas y con billetera prepagada, lista de voces de doblaje, soporte | – | ✅ |
| Instalador oficial con actualizaciones automáticas | – | ✅ |

Una licencia comprada en [pulsoclip.online](https://pulsoclip.online) se puede activar en esta
edición (Ajustes → Licencia). Las funciones de pago corren en el servicio de PulsoClip, no dentro de
este código.

## Ejecutarla

Requiere **Node.js 20+** (Python 3.10+ solo para Whisper local). FFmpeg viene incluido.

```bash
git clone https://github.com/mdospina/pulsoclip_opensource.git
cd pulsoclip_opensource
npm install
npm run dev        # desarrollo con recarga en caliente
npm test           # pruebas unitarias
npm run package    # instalador para tu sistema (nsis / dmg / AppImage), en release/
```

Añade tus propias claves en **Ajustes**: OpenAI (u OpenRouter, o un endpoint compatible) para el
análisis y la transcripción, ElevenLabs para el doblaje y una clave de YouTube Data API v3 para el
buscador de nichos (es gratis en Google Cloud). Las claves se guardan cifradas en tu computador. El
video completo nunca se sube: solo el audio extraído, el texto de la transcripción y fotogramas de
muestra van al proveedor que elijas.

La versión de macOS no está firmada por Apple; mira [`docs/instalacion-mac.md`](docs/instalacion-mac.md)
para los pasos de la primera vez. Las versiones de Windows tampoco están firmadas, así que
SmartScreen puede avisar al abrirla: pulsa **Más información** y luego **Ejecutar de todos modos**.

## Contribuir

Mira [`CONTRIBUTING.md`](CONTRIBUTING.md) (en inglés). Ejecuta `npm test`, `npm run typecheck` y
`npm run lint` antes de abrir un pull request.

## Licencia y marca

Código: MIT ([`LICENSE`](LICENSE)), incluidos componentes del proyecto original Cutawan y software de
terceros ([`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)). El nombre y el logo «PulsoClip» no
están cubiertos por la licencia MIT: mira [`TRADEMARK.md`](TRADEMARK.md).
