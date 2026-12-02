# Auditoría de seguridad (corrida 1)

Hecha con la skill `cloudflare/security-audit-skill` (perfil `standard`) sobre `server/` y `src/`, **solo leyendo código**: este equipo Windows no tiene el sandbox que la skill exige para ejecutar código del objetivo, así que ningún hallazgo pudo pasar a "confirmado". Cobertura parcial: quedaron 5 unidades sin revisar (ipc, ingesta de texto externo, exportación y marca de agua local, ayudantes del pipeline, interfaz que muestra texto remoto).

## Corregido en el código (versión 0.17.7)

| Pista | Arreglo | Prueba |
|---|---|---|
| Edición de imágenes: dos campos `prompt`, solo el primero se moderaba | Se rechaza más de un `prompt`; a OpenAI llega solo el texto moderado; máximo 6 imágenes | `tests/server/securityFixes.test.ts` |
| Chat cobrado después de responder, sin tope | Solo se reenvían los campos que usa la app; `n = 1`; tope de tokens siempre presente | ídem |
| Transcripción: campos `file`/`model` duplicados | Se rechazan repetidos; se reenvía el archivo medido, el modelo fijo y las opciones conocidas | ídem |
| Duración MP3 calculada con el primer cuadro | Se recorren todos los cuadros; lo ilegible se cobra a 8 kbps (cota superior) | ídem |
| Prueba gratis: rotar direcciones IPv6 | Los límites cuentan un /64 como una sola dirección | ídem |
| `yt-dlp` recibía el enlace sin `--` ni validación | Solo http(s), siempre tras `--`; la URL de página que devuelve el extractor se revalida | `tests/securityHardening.test.ts` |
| Id de proyecto del renderizador entraba a rutas del disco | `projectDir` solo acepta ids simples | ídem |
| Actualización manual de Mac consultaba el repositorio del proyecto original | La edición comercial ya no la usa; remite a pulsoclip.online/mac.html | revisión de código |

## Acciones del dueño (no se resuelven con código)

1. **Firma de Windows y acceso de escritura al bucket** `pulsoclip-downloads`: hoy quien pueda escribir en `download.pulsoclip.online` controla las actualizaciones. Firmar el instalador y fijar `publisherName`; limitar quién tiene tokens de escritura de R2.
2. **Cloudflare**: regla de límite de peticiones o Turnstile en `/v1/trial/start`; el identificador de equipo lo elige el cliente.
3. **Creem (sandbox)**: comprobar si la billetera se enlaza por correo sin verificar; si sí, exigir correo verificado o enlazar por id de cliente.
4. **OpenAI**: fijar un tope de gasto mensual en el proyecto de la clave del servidor.
5. **`wrangler.toml`**: `PADDLE_ENV = "produccion"` debe ser `"production"` si se usa la ruta heredada de Paddle.
6. Revisar las unidades aplazadas en una segunda corrida.
