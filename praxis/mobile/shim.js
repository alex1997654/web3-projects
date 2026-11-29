// Praxis frozen-data shim: serves recorded responses locally, blocks all live network.
// The app above never contacts the live system; every fetch resolves from __FROZEN__.
(function () {
  if (!window.__FROZEN__) return;
  var origFetch = window.fetch ? window.fetch.bind(window) : null;
  function norm(u) {
    try { return new URL(u, location.href).pathname + new URL(u, location.href).search; }
    catch (e) { return String(u); }
  }
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    var p = norm(url);
    var m = /^\/api\/token-image\/([^/?]+)/.exec(p);
    if (m && window.__TOKEN_IMG && window.__TOKEN_IMG[m[1]]) {
      return origFetch('assets-token/' + window.__TOKEN_IMG[m[1]]);
    }
    var method = (init && init.method) || (input && input.method) || 'GET';
    if (method !== 'GET') {
      return Promise.resolve(new Response(JSON.stringify({ ok: true, frozen: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
    }
    var hit = window.__FROZEN__[p];
    if (hit) return Promise.resolve(new Response(hit.body, { status: 200, headers: { 'content-type': hit.ct || 'application/json' } }));
    var pathOnly = p.replace(/\?.*$/, '');
    var keys = Object.keys(window.__FROZEN__);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].replace(/\?.*$/, '') === pathOnly) {
        var h2 = window.__FROZEN__[keys[i]];
        return Promise.resolve(new Response(h2.body, { status: 200, headers: { 'content-type': h2.ct || 'application/json' } }));
      }
    }
    return Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
  };
  function FakeWS(url) {
    var self = this;
    self.url = url; self.readyState = 0;
    self.onopen = null; self.onclose = null; self.onerror = null; self.onmessage = null;
    self.addEventListener = function () {}; self.removeEventListener = function () {};
    self.send = function () {}; self.close = function () { self.readyState = 3; };
    setTimeout(function () {
      self.readyState = 1;
      if (self.onopen) { try { self.onopen({ type: 'open' }); } catch (e) {} }
      // replay the recorded frame stream: the app receives its frozen history once, then settles
      var frames = null;
      try {
        var suffix = String(url).replace(/^wss?:\/\//, '').replace(/^[^/]+/, '');
        if (window.__WS_FRAMES__ && window.__WS_FRAMES__[suffix]) frames = window.__WS_FRAMES__[suffix];
      } catch (e) {}
      if (frames) {
        for (var i = 0; i < frames.length; i++) {
          (function (f) {
            setTimeout(function () {
              if (self.readyState !== 1 || !self.onmessage) return;
              try { self.onmessage({ data: f.d }); } catch (e) {}
            }, Math.max(100, f.t));
          })(frames[i]);
        }
      }
    }, 50);
  }
  FakeWS.CONNECTING = 0; FakeWS.OPEN = 1; FakeWS.CLOSING = 2; FakeWS.CLOSED = 3;
  window.WebSocket = FakeWS;
})();