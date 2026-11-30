# PulsoClip branding

PulsoClip is the desktop product name. Electron uses it for the window title, menus, executable and installer. The logo master is `build/PulsoClip.png`. The packaged app and browser icon use the 512 px `build/icon.png`, and the toolbar uses the 128 px `src/renderer/src/assets/icon.webp`.

## Existing installations

The npm package name `cutawan`, installer ID `org.cutawan.app`, project directory, `CUTAWAN_` environment overrides, and preload API keep their established identifiers. The app uses the existing profile resolver to locate settings, projects and absolute media paths, including older ClipForge profiles. OS keychain access across upgrades should be checked on each target platform.

## Distribution

Release tooling expects PulsoClip artifact names. The configured GitHub repository, website and Windows package identifier still use the original project identifiers. Historical releases and screenshots show the branding used when they were produced.

Run `npm run screenshots` to capture the current desktop UI in an isolated demo profile. The public website lives in a separate repository.
