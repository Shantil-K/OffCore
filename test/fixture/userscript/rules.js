OffCore.run({
  name: 'TestOff',
  version: SERVICE_VERSION,
  global: '__TESTOFF__',
  pages: /(^|\.)test\.example$/,
  telemetry: /tracker\.example/,
  block: /ads\.example\/stream/,
  json: [{
    url: /api\.test\.example\/play/,
    name: 'play',
    fn: function (obj, ctx) {
      return ctx.api.util.clearKeys(obj, ['adBreaks']) > 0;
    }
  }],
  text: [{
    url: /\.m3u8/,
    name: 'm3u8',
    fn: function (text) {
      return text.indexOf('#AD') < 0 ? null : text.replace(/#AD[^\n]*\n[^\n]*\n/g, '');
    }
  }],
  rewriteUrl: function (url) { return url.replace('ads=1', 'ads=0'); },
  rewriteBody: function (url, body) { return body.replace('"ads":true', '"ads":false'); },
  css: '.ad{display:none!important}'
});
