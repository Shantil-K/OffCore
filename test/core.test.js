// OffCore self-test: runtime hooks, build staging and shell scripts.
// Run: node test/core.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { load } = require('./harness');
const { stage, buildUserScript, CORE_VERSION } = require('../build/build');

const FIX = path.join(__dirname, 'fixture');
const CORE = path.join(__dirname, '..');

(async function () {
  // ---- runtime -------------------------------------------------------------
  const t = load(FIX, { hostname: 'app.test.example' });
  const api = t.api;
  assert(api && api.internal, 'debug handle exposed');
  assert.strictEqual(api.version, '1.2.3');
  assert(t.src.indexOf('TestOff user script 1.2.3') > 0, 'user script marker present');
  assert(t.src.indexOf("version: '" + CORE_VERSION + "'") > 0, 'core version substituted');
  assert(t.src.indexOf('var SERVICE_GLOBAL = "__TESTOFF__";') > 0, 'global injected');

  // JSON rule through XHR (text), XHR (json) and fetch
  let x = t.xhr('GET', 'https://api.test.example/play?id=1', { text: { a: 1, adBreaks: [1, 2], n: { adBreaks: [3] } } });
  assert.deepStrictEqual(JSON.parse(x.responseText), { a: 1, adBreaks: null, n: { adBreaks: null } });
  assert.strictEqual(JSON.parse(x.response).adBreaks, null);
  x = t.xhr('GET', 'https://api.test.example/play', { type: 'json', json: { adBreaks: [1] } });
  assert.strictEqual(x.response.adBreaks, null);
  x = t.xhr('GET', 'https://api.test.example/other', { text: { adBreaks: [1] } });
  assert.deepStrictEqual(JSON.parse(x.responseText).adBreaks, [1], 'non matching url untouched');
  assert.strictEqual(api.stats.play, 2);

  // URL + body rewrite
  x = t.xhr('POST', 'https://api.test.example/x?ads=1', { body: '{"ads":true}' });
  assert.strictEqual(x.openedUrl, 'https://api.test.example/x?ads=0');
  assert.strictEqual(x.sentBody, '{"ads":false}');

  // telemetry + block
  x = t.xhr('POST', 'https://tracker.example/e');
  assert(x.openedUrl.indexOf('127.0.0.1:9') > 0);
  x = t.xhr('GET', 'https://ads.example/stream/1');
  assert(x.openedUrl.indexOf('127.0.0.1:9') > 0);
  assert.strictEqual(t.win.navigator.sendBeacon('https://tracker.example/b'), true);
  assert.strictEqual(t.win.navigator.sendBeacon('https://ok.example/b'), 'orig');

  // VAST / VMAP emptying, other XML untouched
  assert(/<VAST version="4.0"><\/VAST>/.test(api.internal.transformText('https://x/vast', '<?xml version="1.0"?><VAST version="3.0"><Ad id="1"></Ad></VAST>')));
  assert(/VMAP/.test(api.internal.transformText('https://x/v', '<vmap:VMAP xmlns:vmap="x" version="1.0"><vmap:AdBreak/></vmap:VMAP>')));
  assert.strictEqual(api.internal.transformText('https://x/vast', '<VAST version="3.0"></VAST>'), null);
  assert.strictEqual(api.internal.transformText('https://x/m.mpd', '<?xml version="1.0"?><MPD></MPD>'), null);

  // text rule
  assert.strictEqual(api.internal.transformText('https://cdn/x.m3u8', '#EXTM3U\n#AD x\nad.ts\nc.ts\n'), '#EXTM3U\nc.ts\n');

  // CSS injected once
  assert.strictEqual(t.head.children.length, 1);
  assert(/\.ad\{display:none/.test(t.head.children[0].children[0].text));

  // fetch: telemetry 204, blocked rejects, json rewritten, body rewritten
  const tf = load(FIX, {
    hostname: 'app.test.example',
    responses: [
      { match: /api\.test\.example\/play/, body: { adBreaks: [1], ok: true } },
      { match: /vast/, body: '<?xml version="1.0"?><VAST version="3.0"><Ad id="1"><InLine/></Ad></VAST>', type: 'application/xml' }
    ]
  });
  let r = await tf.fetch('https://tracker.example/t');
  assert.strictEqual(r.status, 204);
  await assert.rejects(tf.fetch('https://ads.example/stream/2'));
  r = await tf.fetch('https://api.test.example/play');
  assert.deepStrictEqual(await r.json(), { adBreaks: null, ok: true });
  r = await tf.fetch('https://ads.example/vast');
  assert(/<VAST version="4.0"><\/VAST>/.test(await r.text()));
  await tf.fetch('https://api.test.example/p?ads=1', { method: 'POST', body: '{"ads":true}' });
  const last = tf.fetched[tf.fetched.length - 1];
  assert.strictEqual(last[0], 'https://api.test.example/p?ads=0');
  assert.strictEqual(last[1].body, '{"ads":false}');

  // other origins: script stays passive
  const other = load(FIX, { hostname: 'elsewhere.example' });
  x = other.xhr('POST', 'https://tracker.example/e');
  assert.strictEqual(x.openedUrl, 'https://tracker.example/e');

  // ---- build staging --------------------------------------------------------
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'offcore-'));
  const { st } = stage(FIX, out);
  const appinfo = JSON.parse(fs.readFileSync(path.join(st, 'appinfo.json'), 'utf8'));
  assert.strictEqual(appinfo.id, 'com.testoff.patcher');
  assert.strictEqual(appinfo.version, '1.2.3');
  const html = fs.readFileSync(path.join(st, 'index.html'), 'utf8');
  assert(html.indexOf('Launch Test App') > 0 && html.indexOf('{{') < 0, 'html templated');
  assert(fs.readFileSync(path.join(st, 'js', 'service.js'), 'utf8').indexOf('"com.test.app"') > 0);
  assert.strictEqual(fs.readFileSync(path.join(st, 'resources/webOSUserScripts/userScript.js'), 'utf8'), buildUserScript(FIX));
  assert(fs.existsSync(path.join(st, 'resources/config/hosts.block')));
  for (const f of ['icon.png', 'iconLarge.png', 'assets/title.png', 'LICENSES/MIT-AmazOff.txt']) {
    assert(fs.existsSync(path.join(st, f)), f);
  }

  // ---- shell: service.conf drives common.sh ---------------------------------
  const conf = fs.readFileSync(path.join(st, 'tools', 'service.conf'), 'utf8');
  assert(/TARGET_IDS='com.test.app testapp'/.test(conf));
  for (const f of ['patchctl.sh', 'autostart.sh', 'lib/common.sh', 'lib/patch.sh']) {
    execFileSync('sh', ['-n', path.join(st, 'tools', f)]);
  }
  const probe = execFileSync('sh', ['-c',
    'TOOLS_DIR="$1/tools"; . "$1/tools/lib/common.sh"; echo "$SERVICE_SLUG|$APP_ID|$TARGET_APP_ID|$AUTOSTART_ENTRY|$USERSCRIPT_MARK|$HOSTS_MARK_BEGIN"',
    'probe', st], { encoding: 'utf8', env: Object.assign({}, process.env) });
  assert.strictEqual(probe.trim(),
    'testoff|com.testoff.patcher|com.test.app|50-custom-testoff|TestOff user script|# >>> testoff >>>');

  // patch.sh backup handling: foreign scripts are kept, our own old builds
  // (also minified ones without the header comment) are not.
  const tgt = fs.mkdtempSync(path.join(os.tmpdir(), 'offcore-tgt-'));
  const us = path.join(tgt, 'webOSUserScripts');
  const sh = function (fn) {
    return execFileSync('sh', ['-c',
      'TOOLS_DIR="$1/tools"; . "$1/tools/lib/common.sh"; . "$1/tools/lib/patch.sh"; ' +
      'TARGET_DIR="$2"; TARGET_MODE=store; USERSCRIPT_SRC="$1/resources/webOSUserScripts/userScript.js"; ' + fn,
      'sh', st, tgt], { encoding: 'utf8' });
  };
  const read = function (f) { return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null; };
  const ours = fs.readFileSync(path.join(st, 'resources/webOSUserScripts/userScript.js'), 'utf8');
  fs.mkdirSync(us);
  fs.writeFileSync(path.join(us, 'userScript.js'), '/* other mod */');
  sh('patch_userscript; patch_userscript');
  assert.strictEqual(read(path.join(us, 'userScript.js')), ours);
  assert.strictEqual(read(path.join(us, 'userScript.js.bak')), '/* other mod */', 'foreign script backed up once');
  sh('unpatch_userscript');
  assert.strictEqual(read(path.join(us, 'userScript.js')), '/* other mod */', 'foreign script restored');
  assert.strictEqual(read(path.join(us, 'userScript.js.bak')), null);
  // minified old build of ours + stale backup of ours
  fs.writeFileSync(path.join(us, 'userScript.js'), '!function(){if(!window.__TESTOFF__){}}();');
  fs.writeFileSync(path.join(us, 'userScript.js.bak'), '!function(){window.__TESTOFF__={}}();');
  sh('patch_userscript');
  assert.strictEqual(read(path.join(us, 'userScript.js')), ours);
  assert.strictEqual(read(path.join(us, 'userScript.js.bak')), null, 'own old builds are not backed up');
  fs.writeFileSync(path.join(us, 'userScript.js.bak'), '!function(){window.__TESTOFF__={}}();');
  sh('unpatch_userscript');
  assert(!fs.existsSync(path.join(us, 'userScript.js')) && !fs.existsSync(path.join(us, 'userScript.js.bak')),
    'unpatch removes ours instead of restoring an old build');
  fs.rmSync(tgt, { recursive: true, force: true });

  // patchctl refuses to run without root (hbchannel exec runs it as root)
  const res = require('child_process').spawnSync('sh', [path.join(st, 'tools', 'patchctl.sh'), 'status'], { encoding: 'utf8' });
  if (process.getuid && process.getuid() !== 0) {
    assert.strictEqual(res.status, 1);
    assert(/not root/.test(res.stdout), 'refuses without root');
  }
  fs.rmSync(out, { recursive: true, force: true });

  // core app files are ES5 as well (Chromium 38)
  require('./harness').assertEs5(fs.readFileSync(path.join(CORE, 'app/js/app.core.js'), 'utf8'));

  console.log('OffCore ' + CORE_VERSION + ': ALL TESTS PASSED');
})().catch(function (e) { console.error(e); process.exit(1); });
