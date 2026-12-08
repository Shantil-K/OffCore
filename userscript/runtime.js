/*
 * OffCore user script runtime.
 *
 * webOS WebAppManager loads <app>/webOSUserScripts/userScript.js into every
 * page a web app opens. OffCore's build wraps this runtime and a service's
 * rules.js into one IIFE and installs it into the target app.
 *
 * The runtime hooks XMLHttpRequest, fetch and navigator.sendBeacon and lets a
 * service declare, in rules.js:
 *
 *   OffCore.run({
 *     name: 'ZeeOff', version: '0.1.0',     // shown in toast / logs
 *     global: '__ZEEOFF__',                  // optional, defaults to __<SLUG>__
 *     pages: /(^|\.)zee5\.com$/,             // hostnames to act on
 *     telemetry: /conviva\.com|.../,         // answered with an empty 204
 *     block: /dai\.google\.com/,             // failed like a network error
 *     json: [{ url: /getDetails/, name: 'spapi', fn: function (obj, ctx) { return changed; } }],
 *     text: [{ url: /\.mpd/, name: 'mpd', fn: function (text, ctx) { return newTextOrNull; } }],
 *     emptyAdXml: true,                      // VAST / VMAP -> empty document
 *     rewriteUrl: function (url) { return url; },
 *     rewriteBody: function (url, body) { return body; },
 *     css: '.pause-ad{display:none!important}',
 *     init: function (api) {}                // runs once, before the hooks
 *   });
 *
 * ES5 only: old webOS releases run Chromium 38 / 53.
 */
var OffCore = (function () {
  var isArray = Array.isArray || function (a) {
    return Object.prototype.toString.call(a) === '[object Array]';
  };
  var hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  function noop() {}

  // Depth-first walk over a JSON tree. fn(node, key, parent) may return true to
  // signal a change. Returns true when anything changed.
  function walk(node, fn, maxDepth, depth, key, parent) {
    depth = depth || 0;
    if (maxDepth === undefined) maxDepth = 40;
    var changed = false;
    if (fn(node, key, parent) === true) changed = true;
    if (!node || typeof node !== 'object' || depth >= maxDepth) return changed;
    if (isArray(node)) {
      for (var i = node.length - 1; i >= 0; i--) {
        if (walk(node[i], fn, maxDepth, depth + 1, i, node)) changed = true;
      }
    } else {
      for (var k in node) {
        if (!hasOwn(node, k)) continue;
        if (walk(node[k], fn, maxDepth, depth + 1, k, node)) changed = true;
      }
    }
    return changed;
  }

  // Sets every listed key found anywhere in the tree to `value` (default null)
  // when it holds something non-empty. Returns the number of keys changed.
  function clearKeys(root, keys, value, maxDepth) {
    if (value === undefined) value = null;
    var n = 0;
    walk(root, function (node) {
      if (!node || typeof node !== 'object' || isArray(node)) return false;
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (hasOwn(node, k) && node[k] !== null && node[k] !== undefined && node[k] !== value) {
          node[k] = value;
          n++;
        }
      }
      return false;
    }, maxDepth);
    return n;
  }

  var EMPTY_VAST = '<?xml version="1.0" encoding="UTF-8"?><VAST version="4.0"></VAST>';
  var EMPTY_VMAP = '<?xml version="1.0" encoding="UTF-8"?><vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap" version="1.0"></vmap:VMAP>';

  function adXmlReplacement(text) {
    var head = text.slice(0, 600);
    if (/<(\w+:)?VMAP[\s>]/.test(head)) return EMPTY_VMAP;
    if (/<VAST[\s>]/.test(head)) {
      if (!/<Ad[\s>]/.test(text)) return null; // already empty
      return EMPTY_VAST;
    }
    return null;
  }

  function run(svc) {
    var win = window;
    var G = svc.global || (typeof SERVICE_GLOBAL === 'string' ? SERVICE_GLOBAL : '__OFFCORE__');
    if (win[G]) return win[G];

    var stats = { json: 0, text: 0, xml: 0, blocked: 0, telemetry: 0 };
    var api = {
      name: svc.name,
      version: svc.version,
      stats: stats,
      util: { isArray: isArray, walk: walk, clearKeys: clearKeys },
      count: function (key, n) { stats[key] = (stats[key] || 0) + (n === undefined ? 1 : n); },
      log: function (msg) {
        try { console.log('[' + svc.name + '] ' + msg); } catch (e) {}
      }
    };
    win[G] = api;

    if (svc.pages && !svc.pages.test(win.location.hostname)) return api;

    var jsonRules = svc.json || [];
    var textRules = svc.text || [];
    var rewriteUrlFn = svc.rewriteUrl || function (u) { return u; };
    var rewriteBodyFn = svc.rewriteBody || function (u, b) { return b; };

    function absUrl(url) {
      url = String(url || '');
      if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
      var loc = win.location;
      if (url.indexOf('//') === 0) return loc.protocol + url;
      return loc.protocol + '//' + loc.host + (url.charAt(0) === '/' ? '' : '/') + url;
    }

    function isTelemetry(url) { return !!svc.telemetry && svc.telemetry.test(absUrl(url)); }
    function isBlocked(url) { return !!svc.block && svc.block.test(absUrl(url)); }

    function matching(rules, url) {
      var out = [];
      url = absUrl(url);
      for (var i = 0; i < rules.length; i++) if (rules[i].url.test(url)) out.push(rules[i]);
      return out;
    }

    function wantsJson(url) { return matching(jsonRules, url).length > 0; }
    function wantsText(url) { return matching(textRules, url).length > 0; }

    // Applies the JSON rules for url to obj in place. Returns true when changed.
    function applyJson(url, obj) {
      var rules = matching(jsonRules, url);
      var changed = false;
      for (var i = 0; i < rules.length; i++) {
        try {
          if (rules[i].fn(obj, { url: absUrl(url), api: api }) === true) {
            changed = true;
            if (rules[i].name) api.count(rules[i].name);
          }
        } catch (e) { api.log('rule ' + (rules[i].name || i) + ' failed: ' + e); }
      }
      if (changed) stats.json++;
      return changed;
    }

    // Transform a text response. Returns the new text or null when unchanged.
    function transformText(url, text) {
      if (typeof text !== 'string' || !text) return null;
      var out = null;
      var rules = matching(textRules, url);
      for (var i = 0; i < rules.length; i++) {
        try {
          var r = rules[i].fn(out === null ? text : out, { url: absUrl(url), api: api });
          if (typeof r === 'string') {
            out = r;
            if (rules[i].name) api.count(rules[i].name);
          }
        } catch (e) { api.log('rule ' + (rules[i].name || i) + ' failed: ' + e); }
      }
      if (out !== null) { stats.text++; return out; }

      var c = text.charAt(0) === '﻿' ? text.charAt(1) : text.charAt(0);
      if (c === '<' || /^\s*</.test(text.slice(0, 64))) {
        if (svc.emptyAdXml === false) return null;
        var x = adXmlReplacement(text);
        if (x !== null) { stats.xml++; api.log('emptied ad XML from ' + url); }
        return x;
      }
      if ((c === '{' || c === '[') && wantsJson(url) && text.length < 16 * 1024 * 1024) {
        try {
          var obj = JSON.parse(text);
          if (applyJson(url, obj)) return JSON.stringify(obj);
        } catch (e) {}
      }
      return null;
    }

    function rewriteBody(url, body) {
      if (typeof body !== 'string') return body;
      try { return rewriteBodyFn(absUrl(url), body); } catch (e) { return body; }
    }

    // -------------------------------------------------------------------------
    // XMLHttpRequest
    // -------------------------------------------------------------------------
    function hookXhr() {
      var X = win.XMLHttpRequest;
      if (!X || !X.prototype) return;
      var proto = X.prototype;
      var origOpen = proto.open;
      var origSend = proto.send;

      function protoGetter(name) {
        var d = Object.getOwnPropertyDescriptor(proto, name);
        return d && d.get ? d.get : null;
      }
      var getText = protoGetter('responseText');
      var getResp = protoGetter('response');
      var getType = protoGetter('responseType');
      var getState = protoGetter('readyState');
      var canPatch = !!(getText && getResp && getState);

      function processed(xhr) {
        if (xhr.__ocDone) return xhr.__ocResult;
        if ((getState ? getState.call(xhr) : xhr.readyState) !== 4) return null;
        xhr.__ocDone = true;
        xhr.__ocResult = null;
        try {
          var type = getType ? getType.call(xhr) : xhr.responseType;
          if (type === '' || type === 'text') {
            xhr.__ocResult = { text: transformText(xhr.__ocUrl, getText.call(xhr)) };
          } else if (type === 'json') {
            var obj = getResp.call(xhr);
            if (obj && typeof obj === 'object') applyJson(xhr.__ocUrl, obj);
          }
        } catch (e) { api.log('xhr transform failed: ' + e); }
        return xhr.__ocResult;
      }

      function patchInstance(xhr) {
        if (!canPatch || xhr.__ocPatched) return;
        xhr.__ocPatched = true;
        try {
          Object.defineProperty(xhr, 'responseText', {
            configurable: true,
            get: function () {
              var r = processed(this);
              return r && r.text !== null ? r.text : getText.call(this);
            }
          });
          Object.defineProperty(xhr, 'response', {
            configurable: true,
            get: function () {
              var r = processed(this);
              return r && r.text !== null ? r.text : getResp.call(this);
            }
          });
        } catch (e) { api.log('cannot patch xhr: ' + e); }
      }

      proto.open = function (method, url) {
        var args = Array.prototype.slice.call(arguments);
        this.__ocUrl = String(url);
        this.__ocDone = false;
        if (isTelemetry(url)) {
          stats.telemetry++;
          args[1] = 'https://127.0.0.1:9/offcore-blocked';
        } else if (isBlocked(url)) {
          stats.blocked++;
          args[1] = 'https://127.0.0.1:9/offcore-blocked';
        } else {
          args[1] = rewriteUrlFn(String(url));
        }
        return origOpen.apply(this, args);
      };

      proto.send = function (body) {
        body = rewriteBody(this.__ocUrl, body);
        if (wantsJson(this.__ocUrl) || wantsText(this.__ocUrl) || svc.emptyAdXml !== false) patchInstance(this);
        return origSend.call(this, body);
      };
    }

    // -------------------------------------------------------------------------
    // fetch
    // -------------------------------------------------------------------------
    function hookFetch() {
      var origFetch = win.fetch;
      if (typeof origFetch !== 'function' || typeof win.Response !== 'function') return;

      win.fetch = function (input, init) {
        var isReq = typeof win.Request === 'function' && input instanceof win.Request;
        var url = isReq ? input.url : String(input);

        if (isTelemetry(url)) {
          stats.telemetry++;
          return Promise.resolve(new win.Response(null, { status: 204, statusText: 'No Content' }));
        }
        if (isBlocked(url)) {
          stats.blocked++;
          return Promise.reject(new TypeError('Failed to fetch'));
        }

        var newUrl = rewriteUrlFn(url);
        if (newUrl !== url) input = isReq ? new win.Request(newUrl, input) : newUrl;

        if (init && typeof init.body === 'string') {
          var b = rewriteBody(url, init.body);
          if (b !== init.body) {
            var copy = {};
            for (var k in init) copy[k] = init[k];
            copy.body = b;
            init = copy;
          }
        }

        return origFetch.call(this, input, init).then(function (res) {
          try {
            if (res.status === 204 || res.type === 'opaque') return res;
            var ct = (res.headers && res.headers.get('content-type')) || '';
            var wanted = wantsJson(url) || wantsText(url) ||
              (svc.emptyAdXml !== false && /xml|text\/plain/i.test(ct));
            if (!wanted) return res;
            return res.clone().text().then(function (text) {
              var out = transformText(url, text);
              if (out === null) return res;
              return new win.Response(out, {
                status: res.status,
                statusText: res.statusText,
                headers: res.headers
              });
            }, function () { return res; });
          } catch (e) {
            return res;
          }
        });
      };
    }

    // -------------------------------------------------------------------------
    // sendBeacon (telemetry)
    // -------------------------------------------------------------------------
    function hookBeacon() {
      var nav = win.navigator;
      if (!nav || typeof nav.sendBeacon !== 'function' || !svc.telemetry) return;
      var orig = nav.sendBeacon;
      try {
        nav.sendBeacon = function (url) {
          if (isTelemetry(url) || isBlocked(url)) { stats.telemetry++; return true; }
          return orig.apply(nav, arguments);
        };
      } catch (e) {}
    }

    // -------------------------------------------------------------------------
    // CSS fallback for ad containers
    // -------------------------------------------------------------------------
    function injectCss() {
      if (!svc.css) return;
      var id = String(G).replace(/[^a-z0-9]/gi, '').toLowerCase() + '-style';
      var doc = win.document;
      var add = function () {
        if (doc.getElementById(id)) return true;
        var root = doc.head || doc.documentElement;
        if (!root) return false;
        var el = doc.createElement('style');
        el.id = id;
        el.appendChild(doc.createTextNode(svc.css));
        root.appendChild(el);
        return true;
      };
      add();
      doc.addEventListener('DOMContentLoaded', add);
    }

    // -------------------------------------------------------------------------
    // Toast so the user can see the patch is active (once per session)
    // -------------------------------------------------------------------------
    function toast() {
      if (svc.toast === false) return;
      var key = '__' + G + '_toast';
      try {
        if (win.sessionStorage.getItem(key)) return;
        win.sessionStorage.setItem(key, '1');
      } catch (e) {}
      try {
        if (typeof win.PalmServiceBridge !== 'function') return;
        var bridge = new win.PalmServiceBridge();
        bridge.onservicecallback = noop;
        bridge.call('luna://com.webos.notification/createToast',
          JSON.stringify({ message: svc.name + ' loaded', noaction: true }));
        api.bridge = bridge; // keep a reference until the call returns
      } catch (e) {}
    }

    // Exposed for debugging (ares-inspect) and tests.
    api.internal = {
      transformText: transformText,
      applyJson: applyJson,
      rewriteUrl: rewriteUrlFn,
      rewriteBody: rewriteBody,
      isTelemetry: isTelemetry,
      isBlocked: isBlocked
    };

    try { if (svc.init) svc.init(api); } catch (e) { api.log('init failed: ' + e); }
    try { hookXhr(); } catch (e) { api.log('xhr hook failed: ' + e); }
    try { hookFetch(); } catch (e) { api.log('fetch hook failed: ' + e); }
    try { hookBeacon(); } catch (e) {}
    try { injectCss(); } catch (e) {}
    try { toast(); } catch (e) {}
    api.log('active v' + svc.version + ' (OffCore ' + OffCore.version + ')');
    return api;
  }

  return { version: '{{OFFCORE_VERSION}}', run: run, util: { isArray: isArray, walk: walk, clearKeys: clearKeys } };
})();
