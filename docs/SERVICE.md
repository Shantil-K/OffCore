# Adding a service

## 1. Check that the app can be patched

OffCore only works for **web apps**: `appinfo.json` must contain `"type": "web"`.
Native apps such as Netflix (`"type": "native"`) do not load user scripts.

On a rooted TV:

```
cat /media/cryptofs/apps/usr/palm/applications/<app id>/appinfo.json
```

Store apps are NCG-encrypted on disk. Get a decrypted copy with
[lg-ipk](https://www.npmjs.com/package/lg-ipk):

```
lg-ipk download --country US <app id> -o app.ipk
lg-ipk fetch-cek --app-id <app id> --ipk app.ipk
lg-ipk decrypt app.ipk --output app_dec.ipk --app-id <app id>
```

`index.html` is usually a redirect to the hosted web app, e.g.
`https://lg.zee5.com/` or `https://webos.play.max.com`. Download that site's
JavaScript and find where ads come from: playback API fields, ad-config flags,
VAST/VMAP, DAI/SSAI stream URLs. The service's `development/NOTES.md` records this.

Morphe patches for the Android TV app (<https://morphe-patches.software/>) are a
good map: the web client usually reads the same API responses.

## 2. Create the repo

```
mkdir FooOff && cd FooOff && git init
git submodule add https://github.com/Shantil-K/OffCore core
```

```
service.json
userscript/rules.js
assets/{icon,iconLarge,title}.png     python3 core/build/make_logo.py --prefix foo --bg r,g,b --arc r,g,b ...
hosts.block                            optional
theme.css                              optional
tests/rules.test.js
.github/workflows/build.yml
LICENSE  README.md  development/NOTES.md
```

### service.json

```json
{
  "id": "io.github.shantil-k.foooff",
  "name": "FooOff",
  "slug": "foooff",
  "version": "0.1.0",
  "description": "Foo ad-block patcher",
  "repo": "https://github.com/Shantil-K/FooOff",
  "iconColor": "#101010",
  "hostsLabel": "ad / telemetry",
  "target": { "name": "Foo", "appIds": ["com.foo.app"] },
  "help": "Scope: removes pre-roll and mid-roll ads."
}
```

`target.appIds` is a list: the first installed one is patched (some apps use
different ids per region or firmware). `help` is HTML shown in the Get Help popup.

`id` must be reverse-DNS under a domain you own, or under your GitHub namespace
(`io.github.<username>.<app>`, lowercase), with at least three segments: the
[webosbrew apps-repo](https://github.com/webosbrew/apps-repo/blob/main/AGENTS.md) rejects anything
else. Pick it before the first release: a TV matches installed apps by id, so changing it later
installs a second copy.

### userscript/rules.js

```js
OffCore.run({
  name: 'FooOff',
  version: SERVICE_VERSION,          // injected from service.json
  global: '__FOOOFF__',              // debug handle: __FOOOFF__.stats in ares-inspect
  pages: /(^|\.)foo\.com$/,          // only act on these hostnames
  telemetry: /analytics\.example/,   // answered with an empty 204
  block: /ads\.foo\.com/,            // fails like a network error
  json: [{
    url: /api\.foo\.com\/playback/,
    name: 'playback',                // counted in stats
    fn: function (obj, ctx) {        // edit in place, return true when changed
      return ctx.api.util.clearKeys(obj, ['adBreaks', 'ssaiUrl']) > 0;
    }
  }],
  text: [{ url: /\.mpd/, fn: function (text, ctx) { return null; /* or new text */ } }],
  css: '.pause-ad{display:none!important}'
});
```

The script must be **ES5** (no arrow functions, `let`, `const`, template strings):
old webOS runs Chromium 38. The test harness rejects anything else.

### .github/workflows/build.yml

```yaml
name: Build
on:
  push:
    branches: [main]
    tags: ['v*']
  pull_request:
  workflow_dispatch:
jobs:
  build:
    uses: Shantil-K/OffCore/.github/workflows/service.yml@main
    permissions:
      contents: write
```

## 3. Test and build

```
node tests/rules.test.js
node core/build/build.js            # needs ares-package (npm i -g @webos-tools/cli)
ares-install -d <tv> dist/*.ipk
```

On the TV: start the patcher, launch the app, then inspect it with the
WebAppManager DevTools (`ares-inspect -d <tv> --app <app id>`) and check
`__FOOOFF__.stats`.

## Updating OffCore in a service

```
git submodule update --remote core && git add core && git commit -m "Update OffCore"
```
