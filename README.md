# OffCore

> Shared library for patch-based ad-block apps for streaming apps on rooted LG webOS TVs.
> Forked from [AmazOff](https://github.com/azoffshowy/AmazOff) by azoffshowy.

OffCore holds everything the "…Off" patchers have in common. A service repo
(HotsOff, DisnOff, ZeeOff, MaxOff, …) only adds what is specific to one streaming app:

| OffCore (this repo) | Service repo |
|---|---|
| TV UI: start/stop, autostart, log, help (`app/`) | `service.json`: name, ids, target app ids, help text |
| Root scripts: install user script into store, sideloaded or (via overlay) system apps, hosts block, autostart (`tools/`) | `userscript/rules.js`: what to rewrite / block |
| User script runtime: XHR / fetch / sendBeacon hooks, JSON + text rewriting, VAST/VMAP emptying, telemetry block, CSS, toast (`userscript/runtime.js`) | `hosts.block`, `theme.css`, `assets/` (logo) |
| Build to IPK + Homebrew Channel manifest (`build/build.js`), logo generator (`build/make_logo.py`) | `tests/*.test.js` using `core/test/harness.js` |
| Reusable GitHub workflow (`.github/workflows/service.yml`) | 10-line `.github/workflows/build.yml` |

Service repos include OffCore as a git submodule at `./core`.

## How it works

The targeted webOS apps (`"type": "web"`) are thin launchers for a hosted web app.
webOS WebAppManager injects `<app dir>/webOSUserScripts/userScript.js` into every page
of such an app. `tools/patchctl.sh start` (run as root through Homebrew Channel) copies
the service's user script there. Preinstalled apps in the read-only rootfs get a
bind-mount overlay. Autostart re-applies the patch on boot, because app updates replace
the folder.

The user script rewrites the app's own API traffic, e.g. it removes ad-stitched
stream URLs from a playback response so the player falls back to the clean stream.

## Services

| Service | Patches | Repo |
|---|---|---|
| HotsOff | Hotstar (`hotstar`) | [Shantil-K/HotsOff](https://github.com/Shantil-K/HotsOff) |
| DisnOff | Disney+ (`com.disney.disneyplus-prod`) | [Shantil-K/DisnOff](https://github.com/Shantil-K/DisnOff) |
| ZeeOff | ZEE5 (`com.zee5.app`) | [Shantil-K/ZeeOff](https://github.com/Shantil-K/ZeeOff) |
| MaxOff | HBO Max (`com.wbd.stream`) | [Shantil-K/MaxOff](https://github.com/Shantil-K/MaxOff) |

Adding a service: see [docs/SERVICE.md](docs/SERVICE.md).

## Development

```
node test/core.test.js        # runtime, build staging, shell scripts
```

## License

GPL-3.0, see [LICENSE](LICENSE). OffCore is derived from AmazOff (MIT); the original
notice is in [LICENSES/MIT-AmazOff.txt](LICENSES/MIT-AmazOff.txt).

- `app/js/spatial_navigation.js`: [js-spatial-navigation](https://github.com/luke-chang/js-spatial-navigation) by Luke Chang, MPL 2.0 (unmodified).
- `app/js/webOSTVjs-1.2.10`: LG webOS TV library, Apache 2.0.

Not affiliated with LG or any streaming service.
