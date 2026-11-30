/* Frozen snapshot loader for the Praxis demo copy.
   Data source: data.db (SQLite), read locally with sql.js (MIT).
   The app's fetch and WebSocket are replaced before any app script runs,
   so nothing can reach a network: GETs resolve from the database, any other
   method returns a canned no-op, and the socket replays the recorded frames
   once, instantly, in order, then goes silent.
   The page clock is pinned to the snapshot epoch: nothing ticks.
   King action buttons (pin / make real / dethrone / stop / sells) are
   display-only: clicks are intercepted before the app sees them. */
(function () {
  'use strict';
  var EPOCH = 1795973828833;
  var TOKEN_DIR = '../app/assets-token/';
  var db = null;
  var readyResolve;
  var ready = new Promise(function (r) { readyResolve = r; });
  var realFetch = window.fetch ? window.fetch.bind(window) : null;

  // pinned clock
  var NativeDate = window.Date;
  class FrozenDate extends NativeDate {
    constructor() {
      if (arguments.length === 0) super(EPOCH); else super(...arguments);
    }
    static now() { return EPOCH; }
  }
  try { Object.defineProperty(window, 'Date', { value: FrozenDate, configurable: false }); } catch (e) {}

  function q(sql, params) {
    var res = db.exec(sql, params);
    return res.length ? res[0].values : [];
  }
  function q1(sql, params) {
    var rows = q(sql, params);
    return rows.length ? rows[0] : null;
  }

  window.__DSH_INIT = (async function () {
    try {
      var SQL = await window.initSqlJs({ locateFile: function (f) { return f; } });
      var buf = await realFetch('../app/data.db?v=' + (window.__DSH_DB_REV || '1'));
      var bytes = new Uint8Array(await buf.arrayBuffer());
      db = new SQL.Database(bytes);
    } catch (e) {
      console.error('[dsh] snapshot db failed:', e);
    }
    readyResolve();
  })();

  function cleanUrl(u) {
    var s = String(u).replace(/^https?:\/\/[^\/]+/i, '');
    var h = s.indexOf('#');
    if (h >= 0) s = s.slice(0, h);
    return s;
  }
  function isGz(v) {
    return v && v.length > 2 && v[0] === 0x1f && v[1] === 0x8b;
  }
  async function inflate(v) {
    if (!isGz(v)) return typeof v === 'string' ? v : new TextDecoder().decode(v);
    var st = new Blob([v]).stream().pipeThrough(new DecompressionStream('gzip'));
    return await new Response(st).text();
  }
  async function sha1(s) {
    var b = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
    return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('').slice(0, 20);
  }

  window.fetch = async function (input, init) {
    var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    if (method !== 'GET') {
      return new Response('{\"ok\":true,\"frozen\":true}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    var path = cleanUrl(url);
    await ready;
    var m = /^\/dsh\/token-image\/([^\/?]+)\/bytes/.exec(path);
    if (m) {
      var row = q1('SELECT ext FROM imgs WHERE mint = ?', [m[1]]);
      if (row) return realFetch(TOKEN_DIR + m[1] + '.' + row[0]);
      return new Response('', { status: 404 });
    }
    if (!db) return new Response('{\"error\":\"no snapshot\"}', { status: 503, headers: { 'Content-Type': 'application/json' } });
    if (path.indexOf('/dsh/') !== 0 && path.indexOf('/dsh-tr/') !== 0 && path.indexOf('/api/') !== 0) {
      return realFetch(path, init);
    }
    if (path.indexOf('/api/') === 0) path = '/dsh/' + path.slice(5);
    var k = await sha1(path);
    var hit = q1('SELECT b, ct FROM http WHERE k = ?', [k]);
    if (hit) {
      var bodyText = await inflate(hit[0]);
      return new Response(bodyText, { status: 200, headers: { 'Content-Type': hit[1] || 'application/json' } });
    }
    if (path.indexOf('/dsh/token-image/') === 0) return new Response('{\"image_url\":null}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    return new Response('{\"error\":\"not in snapshot\"}', { status: 404, headers: { 'Content-Type': 'application/json' } });
  };

  function FrozenSocket(url) {
    var self = this;
    this.url = String(url);
    this.readyState = 0;
    this.onopen = null; this.onmessage = null; this.onclose = null; this.onerror = null;
    setTimeout(function () {
      self.readyState = 1;
      if (self.onopen) self.onopen();
      (async function () {
        await ready;
        if (!db) return;
        var rows = q('SELECT t, frame FROM ws ORDER BY seq') || [];
        var texts = await Promise.all(rows.map(function (r) { return inflate(r[1]); }));
        rows.forEach(function (r, i) {
          setTimeout(function () {
            if (self.readyState === 1 && self.onmessage) self.onmessage({ data: texts[i] });
          }, Math.max(0, r[0] - 30));
        });
      })();
    }, 30);
  }
  FrozenSocket.prototype.addEventListener = function () {};
  FrozenSocket.prototype.removeEventListener = function () {};
  FrozenSocket.prototype.send = function () {};
  FrozenSocket.prototype.close = function () { this.readyState = 3; };
  window.WebSocket = FrozenSocket;

  var DEAD = [/makeKingReal/i, /kingDethrone/i, /kingHardStop/i, /kingSoftStop/i, /kingGoLive/i,
    /kingCancelLive/i, /kingCherryReal/i, /kingKMoneyReal/i, /kingRetry/i, /setKingPin/i,
    /sellPosition/i, /sellCustom/i, /SellPct/i, /walletAction/i, /setManualSellPct/i,
    /setManualSlippage/i, /waConfirm/i, /KingGlobalMode/i];
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[onclick]') : null;
    if (!el) return;
    var oc = el.getAttribute('onclick') || '';
    for (var i = 0; i < DEAD.length; i++) {
      if (DEAD[i].test(oc)) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); return; }
    }
  }, true);
})();
