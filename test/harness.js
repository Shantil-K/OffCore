// OffCore test harness: runs a service's built user script in a node vm with
// mocked XMLHttpRequest / fetch / storage, so rules can be tested off-TV.
//
//   const { load } = require('../core/test/harness');
//   const t = load(serviceDir, { hostname: 'lg.zee5.com', responses: [...] });
//   t.api            -> window[global] debug handle (stats, internal)
//   t.xhr(method, url, { body, text, json, type }) -> finished mock XHR
//   await t.fetch(url, init) -> Response
//   t.fetched        -> list of [input, init] reaching the network
'use strict';
const vm = require('vm');
const path = require('path');
const { buildUserScript, readService } = require('../build/build');

// ES5 syntax check: old webOS runs Chromium 38.
function assertEs5(src) {
  new vm.Script(src);
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
  const m = code.match(/=>|\blet\b|\bconst\b|`/);
  if (m) throw new Error('non-ES5 syntax in user script: ' + m[0]);
}

function makeXhr() {
  function XHR() { this._state = 0; this._type = ''; }
  XHR.prototype.open = function (m, u) { this.method = m; this.openedUrl = u; this._state = 1; };
  XHR.prototype.send = function (b) { this.sentBody = b; };
  ['responseText', 'response', 'responseType', 'readyState'].forEach(function (n) {
    Object.defineProperty(XHR.prototype, n, {
      configurable: true,
      get: function () {
        if (n === 'readyState') return this._state;
        if (n === 'responseType') return this._type;
        if (n === 'response' && this._type === 'json') return this._json;
        return this._text;
      },
      set: function (v) { if (n === 'responseType') this._type = v; }
    });
  });
  return XHR;
}

function makeStorage(init) {
  const store = Object.assign({}, init || {});
  return {
    _store: store,
    get length() { return Object.keys(store).length; },
    key: function (i) { return Object.keys(store)[i]; },
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; }
  };
}

// responses: [{ match: RegExp, body: string|object, type?: content-type, status? }]
function load(serviceDir, opts) {
  opts = opts || {};
  const svc = readService(serviceDir);
  const src = buildUserScript(serviceDir);
  assertEs5(src);
  const hostname = opts.hostname || 'example.com';
  const fetched = [];
  const responses = opts.responses || [];

  function fakeFetch(input, init) {
    fetched.push([input, init]);
    const url = typeof input === 'string' ? input : input.url;
    for (const r of responses) {
      if (r.match.test(url)) {
        const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        return Promise.resolve(new Response(body, {
          status: r.status || 200,
          headers: { 'content-type': r.type || (typeof r.body === 'string' ? 'text/plain' : 'application/json') }
        }));
      }
    }
    return Promise.resolve(new Response('{}', { headers: { 'content-type': 'application/json' } }));
  }

  const head = { children: [], appendChild: function (el) { this.children.push(el); } };
  const doc = {
    head: head,
    documentElement: head,
    getElementById: function (id) { return head.children.filter(function (e) { return e.id === id; })[0] || null; },
    createElement: function (tag) { return { tag: tag, children: [], appendChild: function (c) { this.children.push(c); } }; },
    createTextNode: function (t) { return { text: t }; },
    addEventListener: function () {}
  };

  const beacons = [];
  const win = {
    location: { hostname: hostname, protocol: 'https:', host: hostname, href: 'https://' + hostname + '/' },
    XMLHttpRequest: makeXhr(),
    localStorage: makeStorage(opts.localStorage),
    sessionStorage: makeStorage(),
    navigator: { sendBeacon: function (u) { beacons.push(u); return 'orig'; } },
    document: doc,
    console: opts.quiet === false ? console : { log: function () {} },
    Response: global.Response,
    Request: global.Request,
    fetch: fakeFetch,
    Promise: Promise, JSON: JSON, Array: Array, Object: Object, String: String, Number: Number,
    RegExp: RegExp, Error: Error, TypeError: TypeError, Math: Math, Date: Date,
    decodeURIComponent: decodeURIComponent, encodeURIComponent: encodeURIComponent,
    setTimeout: setTimeout, clearTimeout: clearTimeout
  };
  win.window = win;
  vm.runInNewContext(src, win, { filename: path.join(serviceDir, 'userScript.js') });

  const api = win[svc.global || ('__' + svc.slug.toUpperCase() + '__')] ||
    Object.keys(win).map(function (k) { return win[k]; })
      .filter(function (v) { return v && v.internal && v.stats; })[0];

  function xhr(method, url, r) {
    r = r || {};
    const x = new win.XMLHttpRequest();
    if (r.type) x.responseType = r.type;
    x.open(method, url);
    x.send(r.body === undefined ? null : r.body);
    if (r.json !== undefined) x._json = r.json;
    if (r.text !== undefined) x._text = typeof r.text === 'string' ? r.text : JSON.stringify(r.text);
    x._state = 4;
    return x;
  }

  return {
    svc: svc, src: src, win: win, api: api, fetched: fetched, beacons: beacons, head: head,
    xhr: xhr,
    fetch: function (u, i) { return win.fetch(u, i); }
  };
}

module.exports = { load, assertEs5 };
