# PulsoClip (edición comunitaria)

[![CI](https://github.com/mdospina/pulsoclip_opensource/actions/workflows/ci.yml/badge.svg)](https://github.com/mdospina/pulsoclip_opensource/actions/workflows/ci.yml)
[![Licencia: MIT](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)
![Electron](https://img.shields.io/badge/Electron-escritorio-47848f)
![TypeScript](https://img.shields.io/badge/TypeScript-estricto-3178c6)
![Interfaz](https://img.shields.io/badge/interfaz-Espa%C3%B1ol%20%C2%B7%20English-ff4d8d)

[English](README.md) · **Español**

Convierte videos largos y transmisiones en vivo en clips verticales cortos. PulsoClip encuentra los mejores
momentos, añade subtítulos animados, recuadra a vertical, crea miniaturas y dobla voces. El render, el
seguimiento de caras, la edición y la exportación corren en tu computador, con tus propias claves de API. La
interfaz está en español e inglés.

<p align="center">
  <img src=".github/assets/pulsoclip-clips.png" alt="Clips encontrados en un video largo, cada uno con su puntaje editorial" width="760">
</p>

## Qué hace

- **Encuentra los momentos.** Una pasada de IA lee la transcripción (y, si quieres, fotogramas de muestra) y
  elige historias completas, con una revisión editorial que marca los clips débiles o a medias antes de exportar.
- **Subtítulos que encajan.** Estilos animados, palabras resaltadas y títulos de gancho, dibujados igual en la
  vista previa y en el archivo exportado.
- **Vertical, cuadrado o ancho.** Encuadre automático que sigue a quien habla, pantallas divididas, zoom en los
  énfasis y cortes que quitan pausas y muletillas.
- **Transmisiones en vivo.** Graba un directo de YouTube, Twitch o Kick y corta los momentos en que el chat explota.
- **Miniaturas y doblaje.** Miniaturas con IA (con tu clave de OpenAI) y doblaje de voz con ElevenLabs.
- **Buscador de nichos.** Descubre qué videos despegan, qué canales pequeños crecen más rápido y qué temas
  aprovechan varios canales ahora mismo (requiere una clave gratuita de YouTube Data API).
- **Privado por diseño.** El video completo nunca sale de tu computador: solo el audio extraído, el texto de la
  transcripción y fotogramas de muestra van al proveedor que elijas.

<p align="center">
  <img src=".github/assets/pulsoclip-editor.png" alt="El editor de clips con subtítulos animados, barra de recorte y opciones de encuadre" width="760">
</p>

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

Añade tus propias claves en **Ajustes**: OpenAI (u OpenRouter, o un endpoint compatible) para el análisis y la
transcripción, ElevenLabs para el doblaje y una clave de YouTube Data API v3 para el buscador de nichos (es
gratis en Google Cloud). Las claves se guardan cifradas en tu computador.

Para explorar la interfaz sin gastar nada, crea un proyecto de demostración:

```bash
npx tsx --tsconfig tsconfig.node.json scripts/seed-demo.ts
```

La versión de macOS no está firmada por Apple; mira [`docs/instalacion-mac.md`](docs/instalacion-mac.md)
para los pasos de la primera vez. Las versiones de Windows tampoco están firmadas, así que
SmartScreen puede avisar al abrirla: pulsa **Más información** y luego **Ejecutar de todos modos**.

## Cómo está organizado el código

| Carpeta | Qué hay |
|---|---|
| `src/main/` | Proceso principal de Electron. `src/main/pipeline/` tiene la transcripción, la detección de clips, el seguimiento de caras y el render. |
| `src/shared/` | Lógica que usan a la vez la vista previa y la exportación (diseño de subtítulos, cortes, zoom, puntajes), para que nunca se contradigan. |
| `src/renderer/` | La interfaz en React (Tailwind). |
| `src/preload/` | El puente tipado entre la interfaz y el proceso principal. |
| `src/shared/i18n/` | El diccionario en español; los textos en inglés son el origen. |
| `scripts/` | Pruebas del pipeline sin conexión, benchmarks y las herramientas de traducción. |
| `tests/` | Pruebas unitarias (vitest). La CI también ejecuta una prueba de render y una prueba de humo de la interfaz. |

`AGENTS.md` tiene notas para agentes de código con IA, y también vale la pena leerlo si eres persona.

## Dónde se agradece ayuda

Buenos lugares para empezar (busca la etiqueta `good first issue`):

- **Traducciones.** La app ya funciona en inglés y español; añadir un idioma es crear un diccionario nuevo.
- **Estilos de subtítulos** y plantillas de títulos de gancho.
- **Pruebas y documentación** del buscador de nichos, la captura en vivo y las comprobaciones de exportación.
- **Pulido por plataforma** en macOS y Linux, que son las que menos se prueban.

Lee primero [`CONTRIBUTING.md`](CONTRIBUTING.md) (en inglés). Ejecuta `npm test`, `npm run typecheck` y
`npm run lint` antes de abrir un pull request. El mantenedor revisa todos los pull requests.

## Seguridad

Reporta las vulnerabilidades en privado; mira [`SECURITY.md`](SECURITY.md).

## Licencia y marca

Código: MIT ([`LICENSE`](LICENSE)), incluidos componentes del proyecto original Cutawan y software de
terceros ([`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)). El nombre y el logo «PulsoClip» no
están cubiertos por la licencia MIT: mira [`TRADEMARK.md`](TRADEMARK.md).
