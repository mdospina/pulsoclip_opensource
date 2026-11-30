# Instalar PulsoClip en Mac (sin firma de Apple)

Mientras la app no esté firmada con un Apple Developer ID, macOS pide un paso extra la primera vez.
Estos son los pasos para los clientes (cópialos en la página de descarga cuando haya versión de Mac).

1. Descarga el `.dmg` que corresponde a tu Mac: **Apple Silicon** (M1, M2, M3, M4) o **Intel**.
   Si no sabes cuál es: menú  → Acerca de este Mac. Si dice "Chip: Apple…" es Apple Silicon.
2. Abre el `.dmg` y arrastra **PulsoClip** a la carpeta **Aplicaciones**.
3. La primera vez, no la abras con doble clic. Ve a **Aplicaciones**, haz clic derecho (o Control + clic) sobre
   PulsoClip y elige **Abrir**; en el aviso pulsa **Abrir** otra vez.
4. Si macOS (Sequoia o posterior) no muestra el botón Abrir: intenta abrirla una vez, luego ve a
   **Ajustes del Sistema → Privacidad y seguridad**, baja hasta el mensaje sobre PulsoClip y pulsa **Abrir de todos modos**.
5. Si dice que la app "está dañada": abre **Terminal** y ejecuta
   `xattr -cr /Applications/PulsoClip.app`, y vuelve a abrirla.

Solo hace falta la primera vez. Las siguientes se abre con normalidad.

## Cómo se generan los instaladores

GitHub → pestaña **Actions** → **PulsoClip installers** → **Run workflow**. Al terminar (unos 15–30 minutos),
los archivos quedan como *artifacts* de esa ejecución durante 14 días: `pulsoclip-windows`, `pulsoclip-mac-apple-silicon`
y `pulsoclip-mac-intel`.

Para firmar en el futuro: Windows (certificado de firma) y Mac (Apple Developer Program, 99 USD al año, que
también permite notarizar) se añaden como *secrets* del repositorio en ese mismo flujo.
