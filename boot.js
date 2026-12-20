/* N1TR0 YouTube lite Standalone v0.7 - Bootstrap (ES5, Chromium 59 / VIDAA U4)
 * Laeuft als ERSTES Skript in der geladenen YouTube-TV-Seite.
 *
 * Erkenntnisse vom echten TV (18.12.2026):
 *  - Als installierte VIDAA-App darf XMLHttpRequest fremde Seiten lesen, fetch() NICHT.
 *  - YouTube lehnt Anfragen mit fremder Absenderadresse (Origin) mit 403 ab,
 *    beantwortet aber Anfragen OHNE Absender (Origin: null) normal.
 * Loesung:
 *  - "Relay": ein abgeschottetes, unsichtbares iframe (sandbox, Origin null) schickt
 *    alle YouTube-/Video-Anfragen ab und reicht die Antworten zurueck.
 *  - XMLHttpRequest wird durch eine kompatible Huelle ersetzt (Relay oder normales XHR).
 *  - fetch() wird auf diese Huelle umgebaut.
 *  - HistoryBridge (aus v06), Symbol-Schriften, VIDAA-Umgebung wie bisher.
 */
(function (w, d) {
  'use strict';
  if (w.__N1TR0_BOOTED__) return;
  w.__N1TR0_BOOTED__ = true;

  var YT = 'https://www.youtube.com';
  var YT_TV = YT + '/tv';
  var OWN_FILES = /\/(userScript\.js|boot\.js|n1tro_lite_perf\.js|index\.html|icon\.png|thumb\.png|manifest\.json)(\?|#|$)/;
  // YouTube, Videoserver und Google-Anmeldung laufen ueber das Relay (ohne Absender)
  var RELAY_HOSTS = /^https:\/\/(([a-z0-9-]+\.)*youtube\.com|([a-z0-9-]+\.)*googlevideo\.com|([a-z0-9-]+\.)*googleapis\.com|accounts\.google\.com|([a-z0-9-]+\.)*youtube-nocookie\.com)(:\d+)?\//i;
  var cfg = w.__N1TR0_CFG__ || {};
  // Einstellungen aus dem Extended-Menue (Bereich "N1TR0"), gespeichert im TV
  var menuCfg = {};
  try { menuCfg = JSON.parse(localStorage.getItem('ytaf-configuration') || '{}') || {}; } catch (e) {}
  var urlMode = (/[?&]mode=(full|memory|animation)(&|$)/.exec(w.location.search || '') || [])[1];
  cfg.uiMode = urlMode || (/^(full|memory|animation)$/.test(menuCfg.n1troUiMode || '') ? menuCfg.n1troUiMode : 'animation');
  var showInfo = !!(cfg.debug || menuCfg.n1troInfoBox);
  var strat = cfg.strategy || {};
  var stats = { apiOk: 0, apiFail: 0, last: '', errors: [], relay: 'startet', relayed: 0, fonts: 0 };
  var hist = { ok: 0, fail: 0 };

  var NativeXHR = w.XMLHttpRequest;
  var nOpen = NativeXHR.prototype.open;
  var nSetHeader = NativeXHR.prototype.setRequestHeader;
  var nSend = NativeXHR.prototype.send;
  var nAbort = NativeXHR.prototype.abort;

  // =====================================================================
  // VIDAA-Umgebung
  // =====================================================================
  w.__ORIGINAL_USER_AGENT__ = navigator.userAgent || '';
  w.__NUVIO_PLATFORM__ = 'vidaa';
  w.__YOUTUBE_PLATFORM__ = 'vidaa';
  try { d.documentElement.className += ' vidaa-tv'; } catch (e) {}
  var smartTvUA = 'Mozilla/5.0 (Linux; NetCast; U) AppleWebKit/537.31 (KHTML, like Gecko) Chrome/87.0.4280.88 Safari/537.31 SmartTV/10.0';
  try { Object.defineProperty(navigator, 'userAgent', { get: function () { return smartTvUA; }, configurable: true }); } catch (e) {}

  // Kontoauswahl/"Wer schaut"-Bildschirme beim Start ueberspringen (wie im Laptop-Proxy)
  try {
    var recKey = 'yt.leanback.default::recurring_actions';
    var now = Date.now();
    var future = now + 7 * 24 * 60 * 60 * 1000;
    var rawRec = localStorage.getItem(recKey);
    var recObj = rawRec ? JSON.parse(rawRec) : { data: { data: {}, idData: {}, lastPruned: now }, e: now + 365 * 24 * 60 * 60 * 1000 };
    if (!recObj.data) recObj.data = { data: {}, idData: {}, lastPruned: now };
    if (!recObj.data.data) recObj.data.data = {};
    var actions = ['startup-screen-account-selector-with-guest', 'whos_watching_fullscreen_zero_accounts', 'startup-screen-signed-out-welcome-back'];
    for (var i = 0; i < actions.length; i++) {
      recObj.data.data[actions[i]] = { timesFired: 1, earliestKnownTime: now, lastFired: future, dailiesBitSet: 1, dailiesTimestamp: now };
    }
    localStorage.setItem(recKey, JSON.stringify(recObj));
  } catch (e) {}
  // Darstellungsstufe: Standard = weniger Animationen (fluessiger auf schwachen TVs).
  // ?mode=memory -> YouTube-Sparmodus (kleinere Vorschaubilder), ?mode=full -> alle Animationen (alt)
  var uiFlag = cfg.uiMode === 'full' ? 'env_forceFullAnimation=1'
    : cfg.uiMode === 'memory' ? 'env_isLimitedMemory=1' : 'env_isLimitedAnimation=1';
  if (!w.location.hash || w.location.hash === '#' || w.location.hash.indexOf('env_forceFullAnimation') !== -1) {
    try {
      w.history.replaceState(null, '', w.location.pathname + w.location.search +
        '#/?' + uiFlag + '&env_enableWebSpeech=1&env_enableVoice=1');
    } catch (e) {}
  }

  // =====================================================================
  // URL-Umleitung: relative YouTube-Pfade -> https://www.youtube.com
  // =====================================================================
  function mapUrl(raw, isRequest) {
    if (!raw || typeof raw !== 'string') return raw;
    if (/^(data|blob|about|javascript):/i.test(raw)) return raw;
    if (isRequest && (raw.indexOf('/eligibility_check') !== -1 || raw.indexOf('panelresearch.googlevideo.com') !== -1 || raw.indexOf('doubleclick.net') !== -1)) {
      return 'data:application/json,{}';
    }
    if (raw.indexOf('//') === 0) return 'https:' + raw;
    if (raw.charAt(0) === '/') return (raw.indexOf('/complete/') === 0 ? 'https://clients1.google.com' : YT) + raw;
    var origin = w.location.protocol + '//' + w.location.host;
    if (raw.indexOf(origin + '/') === 0) {
      var rest = raw.slice(origin.length);
      if (OWN_FILES.test(rest)) return raw;
      return (rest.indexOf('/complete/') === 0 ? 'https://clients1.google.com' : YT) + rest;
    }
    return raw;
  }
  w.__n1troMapUrl = mapUrl;
  function isApi(url) { return typeof url === 'string' && url.indexOf('/youtubei/') !== -1; }

  function patchBody(url, body) {
    if (typeof body !== 'string' || typeof url !== 'string') return body;
    if (url.indexOf('/youtubei/v1/player') === -1 && url.indexOf('/youtubei/v1/next') === -1) return body;
    try {
      var j = JSON.parse(body);
      j.contentCheckOk = true;
      j.racyCheckOk = true;
      if (j.playbackContext && j.playbackContext.contentPlaybackContext) {
        j.playbackContext.contentPlaybackContext.referer = YT_TV;
        delete j.playbackContext.contentPlaybackContext.isLivingRoomDeeplink;
      }
      if (j.context && j.context.client) j.context.client.originalUrl = YT_TV;
      return JSON.stringify(j);
    } catch (e) { return body; }
  }

  // =====================================================================
  // HistoryBridge (aus v06): Bearer nur im Arbeitsspeicher (10 Min)
  // =====================================================================
  var HIST_TTL = 10 * 60 * 1000;
  var bearer = null, bearerAt = 0;
  var AUTH_SRC = /^https:\/\/www\.youtube\.com\/youtubei\/v1\/(browse|next|player)(\?|$)/;
  function histKind(url) {
    var m = typeof url === 'string' && /^https:\/\/www\.youtube\.com\/api\/stats\/(watchtime|playback)(\?|$)/.exec(url);
    return m ? m[1] : null;
  }
  function captureAuth(url, value) {
    if (!AUTH_SRC.test(url || '')) return;
    if (typeof value === 'string' && /^Bearer [^\s]{16,8192}$/i.test(value)) { bearer = value; bearerAt = Date.now(); }
  }
  function currentBearer() { return bearer && Date.now() - bearerAt < HIST_TTL ? bearer : null; }

  // =====================================================================
  // Relay-iframe (Origin: null)
  // =====================================================================
  // Laeuft im Relay-iframe (Origin null). Wird als Text ins iframe geschrieben.
  function relayMain() {
    'use strict';
    var reqs = {}, streams = {}, sFails = 0, noStream = false;
    function post(m, t) { try { if (t) parent.postMessage(m, '*', t); else parent.postMessage(m, '*'); } catch (e) {} }
    function hdrs(r) { var o = ''; try { r.headers.forEach(function (v, k) { o += k + ': ' + v + '\r\n'; }); } catch (e) {} return o; }
    // Video-Daten als Strom: jedes Stueck wird sofort weitergereicht
    function streamReq(m) {
      if (noStream || !window.fetch || !window.ReadableStream || !window.Headers) { xhrStream(m); return; }
      var st = { rd: null, off: false };
      streams[m.id] = st;
      function fail(e) { if (st.off) return; delete streams[m.id]; post({ n1r: 1, id: m.id, t: 'error', msg: String(e) }); }
      var h = new Headers();
      for (var i = 0; i < m.h.length; i++) { try { h.append(m.h[i][0], m.h[i][1]); } catch (z) {} }
      var init = { method: m.method, headers: h, credentials: 'omit', mode: 'cors', cache: 'no-store' };
      if (m.b != null && m.method !== 'GET' && m.method !== 'HEAD') init.body = m.b;
      var p;
      try { p = fetch(m.url, init); } catch (e0) { p = Promise.reject(e0); }
      p.then(function (r) {
        if (st.off) { try { r.body.cancel(); } catch (e) {} return; }
        sFails = 0;
        post({ n1r: 1, id: m.id, t: 'head', status: r.status, st: r.statusText, hd: hdrs(r), url: r.url, s: 'fetch' });
        if (!r.body || !r.body.getReader) {
          r.arrayBuffer().then(function (ab) { if (st.off) return; delete streams[m.id]; post({ n1r: 1, id: m.id, t: 'chunk', r: ab }, [ab]); post({ n1r: 1, id: m.id, t: 'end' }); }, fail);
          return;
        }
        var rd = st.rd = r.body.getReader();
        (function pump() {
          rd.read().then(function (x) {
            if (st.off) return;
            if (x.done) { delete streams[m.id]; post({ n1r: 1, id: m.id, t: 'end' }); return; }
            var v = x.value, buf = (v.byteOffset === 0 && v.byteLength === v.buffer.byteLength) ? v.buffer : v.slice().buffer;
            post({ n1r: 1, id: m.id, t: 'chunk', r: buf }, [buf]);
            pump();
          }, fail);
        })();
      }, function (e) {
        if (st.off) return;
        delete streams[m.id];
        sFails++; if (sFails >= 2) noStream = true;
        xhrStream(m);   // fetch blockiert (z. B. VIDAA) -> Strom per XHR
      });
    }
    // Strom per XHR (wenn fetch blockiert ist): Text-Modus "x-user-defined" liefert
    // die Bytes schon waehrend des Ladens; alle ~250 ms wird der neue Teil umgewandelt.
    function xhrStream(m) {
      var x = new XMLHttpRequest(); reqs[m.id] = x;
      try { x.open(m.method, m.url, true); x.overrideMimeType('text/plain; charset=x-user-defined'); }
      catch (err) { delete reqs[m.id]; post({ n1r: 1, id: m.id, t: 'nostream', msg: 'xhr: ' + String(err) }); return; }
      if (m.timeout) x.timeout = m.timeout;
      for (var i = 0; i < m.h.length; i++) { try { x.setRequestHeader(m.h[i][0], m.h[i][1]); } catch (z) {} }
      var hs = false, sent = 0, last = 0, cv = 0;
      function flush() {
        var s = x.responseText || '', L = s.length;
        if (L <= sent) return;
        var t = Date.now(), n = L - sent, u = new Uint8Array(n), off = sent;
        for (var k = 0; k < n; k++) u[k] = s.charCodeAt(off + k) & 255;
        sent = L; cv += Date.now() - t;
        post({ n1r: 1, id: m.id, t: 'chunk', r: u.buffer }, [u.buffer]);
      }
      x.onreadystatechange = function () {
        if (x.readyState >= 2 && !hs) { hs = true; post({ n1r: 1, id: m.id, t: 'head', status: x.status, st: x.statusText, hd: x.getAllResponseHeaders(), url: x.responseURL, s: 'xhr' }); }
      };
      x.onprogress = function () { var n = Date.now(); if (n - last >= 250 && reqs[m.id]) { last = n; flush(); } };
      x.onload = function () { if (!reqs[m.id]) return; delete reqs[m.id]; flush(); post({ n1r: 1, id: m.id, t: 'end', cv: cv }); };
      x.onerror = function () { if (!reqs[m.id]) return; delete reqs[m.id]; post({ n1r: 1, id: m.id, t: 'error' }); };
      x.ontimeout = function () { if (!reqs[m.id]) return; delete reqs[m.id]; post({ n1r: 1, id: m.id, t: 'timeout' }); };
      try { x.send(m.b == null ? null : m.b); } catch (err) { delete reqs[m.id]; post({ n1r: 1, id: m.id, t: 'error', msg: String(err) }); }
    }
    function xhrReq(m) {
      var x = new XMLHttpRequest(); reqs[m.id] = x;
      try { x.open(m.method, m.url, true); } catch (err) { post({ n1r: 1, id: m.id, t: 'error', msg: String(err) }); return; }
      x.responseType = (m.rt === 'arraybuffer' || m.rt === 'blob') ? 'arraybuffer' : 'text';
      if (m.timeout) x.timeout = m.timeout;
      x.withCredentials = !!m.wc;
      for (var i = 0; i < m.h.length; i++) { try { x.setRequestHeader(m.h[i][0], m.h[i][1]); } catch (z) {} }
      var hs = false, lp = 0;
      x.onreadystatechange = function () { if (x.readyState >= 2 && !hs) { hs = true; post({ n1r: 1, id: m.id, t: 'head', status: x.status, st: x.statusText, hd: x.getAllResponseHeaders(), url: x.responseURL }); } };
      x.onprogress = function (ev) { var n = Date.now(); if (n - lp > 250) { lp = n; post({ n1r: 1, id: m.id, t: 'prog', l: ev.loaded, tt: ev.lengthComputable ? ev.total : 0 }); } };
      x.onload = function () {
        if (!reqs[m.id]) return; delete reqs[m.id];
        var r = x.response;
        post({ n1r: 1, id: m.id, t: 'done', status: x.status, st: x.statusText, hd: x.getAllResponseHeaders(), url: x.responseURL, r: r }, (r instanceof ArrayBuffer) ? [r] : null);
      };
      x.onerror = function () { if (!reqs[m.id]) return; delete reqs[m.id]; post({ n1r: 1, id: m.id, t: 'error' }); };
      x.ontimeout = function () { if (!reqs[m.id]) return; delete reqs[m.id]; post({ n1r: 1, id: m.id, t: 'timeout' }); };
      try { x.send(m.b == null ? null : m.b); } catch (err) { delete reqs[m.id]; post({ n1r: 1, id: m.id, t: 'error', msg: String(err) }); }
    }
    window.addEventListener('message', function (e) {
      if (e.source !== parent) return;
      var m = e.data;
      if (!m || m.n1r !== 1) return;
      if (m.t === 'abort') {
        var a = reqs[m.id]; if (a) { delete reqs[m.id]; try { a.abort(); } catch (x) {} }
        var s2 = streams[m.id]; if (s2) { delete streams[m.id]; s2.off = true; if (s2.rd) { try { s2.rd.cancel(); } catch (x) {} } }
        return;
      }
      if (m.t === 'sreq') { streamReq(m); return; }
      if (m.t === 'req') xhrReq(m);
    });
    post({ n1r: 1, t: 'ready' });
  }
  var RELAY_SRC = '<!DOCTYPE html><html><head><meta name="referrer" content="no-referrer"></head><body><script>(' +
    relayMain.toString() + ')();<\/script></body></html>';

  var relayFrame = null, relayWin = null, relayReady = false, relayQueue = [], relayPending = {}, relaySeq = 0;
  var streamPending = {};
  function relayPost(msg, transfer) {
    if (!relayReady) { relayQueue.push([msg, transfer]); return; }
    try {
      if (transfer && transfer.length) relayWin.postMessage(msg, '*', transfer);
      else relayWin.postMessage(msg, '*');
    } catch (e) {
      var fx = relayPending[msg.id];
      if (fx) { delete relayPending[msg.id]; fx._fail('error'); }
    }
  }
  function startRelay() {
    if (relayFrame) return;
    relayFrame = d.createElement('iframe');
    relayFrame.setAttribute('sandbox', 'allow-scripts');
    relayFrame.setAttribute('aria-hidden', 'true');
    relayFrame.setAttribute('tabindex', '-1');
    relayFrame.style.cssText = 'position:absolute;left:-20px;top:-20px;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
    relayFrame.srcdoc = RELAY_SRC;
    (d.body || d.documentElement).appendChild(relayFrame);
    relayWin = relayFrame.contentWindow;
  }
  w.addEventListener('message', function (e) {
    var m = e.data;
    if (!m || m.n1r !== 1 || !relayFrame || e.source !== relayFrame.contentWindow) return;
    if (m.t === 'ready') {
      relayWin = relayFrame.contentWindow;
      relayReady = true;
      stats.relay = 'aktiv';
      var q = relayQueue; relayQueue = [];
      for (var i = 0; i < q.length; i++) relayPost(q[i][0], q[i][1]);
      return;
    }
    var sp = streamPending[m.id];
    if (sp) { sp(m); return; }
    var fx = relayPending[m.id];
    if (!fx) return;
    if (m.t === 'head') fx._head(m.status, m.st, m.hd, m.url);
    else if (m.t === 'prog') fx._progress(m.l, m.tt);
    else if (m.t === 'done') { delete relayPending[m.id]; fx._done(m.status, m.st, m.hd, m.url, m.r); }
    else if (m.t === 'error' || m.t === 'timeout') { delete relayPending[m.id]; fx._fail(m.t); }
  }, false);
  startRelay();
  setTimeout(function () { if (!relayReady) stats.relay = 'NICHT bereit'; }, 8000);

  // =====================================================================
  // XMLHttpRequest-Huelle (Relay fuer YouTube/Video, sonst normales XHR)
  // =====================================================================
  // Video-Lade-Messung (nur Anzeige im Infokasten): googlevideo-Anfragen
  var MEDIA_RE = /googlevideo\.com\/videoplayback/i, mediaLog = [], mediaActive = 0, mediaMaxPar = 0;
  function mediaStart(fx) {
    fx._media = { t0: Date.now(), th: 0, via: fx._viaFetch ? 'fetch' : 'xhr', m: fx._m || 'GET' };
    mediaActive++; if (mediaActive > mediaMaxPar) mediaMaxPar = mediaActive;
  }
  function mediaEnd(fx, bytes, ok) {
    var md = fx._media; if (!md) return;
    fx._media = null; mediaActive = Math.max(0, mediaActive - 1);
    if (!ok) return;
    md.td = Date.now(); md.b = bytes || 0; if (!md.th) md.th = md.td;
    mediaLog.push(md); if (mediaLog.length > 20) mediaLog.shift();
  }
  function mediaInfo() {
    var n = mediaLog.length; if (!n) return 'noch keine';
    var b = 0, tx = 0, tot = 0, ttfb = 0, kinds = [];
    for (var i = 0; i < n; i++) {
      var e = mediaLog[i]; b += e.b; tx += Math.max(1, e.td - e.th); tot += Math.max(1, e.td - e.t0); ttfb += e.th - e.t0;
      if (kinds.indexOf(e.via) === -1) kinds.push(e.via);
    }
    var span = Math.max(1, mediaLog[n - 1].td - mediaLog[0].t0);
    return n + 'x ' + kinds.join('+') + ' ' + mediaLog[n - 1].m + ' | Schnitt ' + Math.round(b / n / 1024) + ' KB' +
      ' | Wartezeit ' + Math.round(ttfb / n) + ' ms\nVideo-Speed: Uebertragung ' + Math.round(b * 8 / tx / 1000) + ' Mbit/s | pro Anfrage ' +
      Math.round(b * 8 / tot / 1000) + ' | real ' + Math.round(b * 8 / span / 1000) + ' Mbit/s | parallel max ' + mediaMaxPar +
      (cvN ? ' | Umwandlung ' + Math.round(cvSum / cvDur * 100) + '%' : '');
  }
  function FX() {
    this._l = {};
    this.readyState = 0;
    this.status = 0;
    this.statusText = '';
    this.response = '';
    this.responseText = '';
    this.responseType = '';
    this.responseURL = '';
    this.responseXML = null;
    this.timeout = 0;
    this.withCredentials = false;
    this.upload = { addEventListener: function () {}, removeEventListener: function () {}, dispatchEvent: function () { return true; } };
    this.onreadystatechange = this.onload = this.onerror = this.onabort = this.ontimeout =
      this.onloadstart = this.onloadend = this.onprogress = null;
    this._h = []; this._rh = ''; this._native = null; this._rid = 0; this._finished = false;
  }
  FX.UNSENT = FX.prototype.UNSENT = 0;
  FX.OPENED = FX.prototype.OPENED = 1;
  FX.HEADERS_RECEIVED = FX.prototype.HEADERS_RECEIVED = 2;
  FX.LOADING = FX.prototype.LOADING = 3;
  FX.DONE = FX.prototype.DONE = 4;

  FX.prototype.addEventListener = function (type, fn) {
    if (!fn) return;
    var a = this._l[type] || (this._l[type] = []);
    if (a.indexOf(fn) === -1) a.push(fn);
  };
  FX.prototype.removeEventListener = function (type, fn) {
    var a = this._l[type]; if (!a) return;
    var i = a.indexOf(fn); if (i !== -1) a.splice(i, 1);
  };
  FX.prototype.dispatchEvent = function (ev) { this._fire(ev && ev.type, ev); return true; };
  FX.prototype._fire = function (type, extra) {
    var self = this;
    var ev = {
      type: type, target: self, currentTarget: self, srcElement: self,
      loaded: (extra && extra.loaded) || 0, total: (extra && extra.total) || 0,
      lengthComputable: !!(extra && extra.total),
      bubbles: false, cancelable: false, defaultPrevented: false, timeStamp: Date.now(),
      preventDefault: function () {}, stopPropagation: function () {}, stopImmediatePropagation: function () {}
    };
    var list = [];
    if (typeof self['on' + type] === 'function') list.push(self['on' + type]);
    var a = self._l[type];
    if (a) list = list.concat(a);
    for (var i = 0; i < list.length; i++) {
      try {
        if (typeof list[i] === 'function') list[i].call(self, ev);
        else if (list[i] && typeof list[i].handleEvent === 'function') list[i].handleEvent(ev);
      } catch (err) { setTimeout(function () { throw err; }, 0); }
    }
  };
  FX.prototype.open = function (method, url, async) {
    this._m = String(method || 'GET').toUpperCase();
    this._u = mapUrl(typeof url === 'string' ? url : String(url), true);
    this._async = async !== false;
    this._h = []; this._rh = ''; this._auth = false; this._histAdded = false; this._finished = false; this._aborted = false;
    this.status = 0; this.statusText = ''; this.response = ''; this.responseText = ''; this.responseURL = '';
    this.readyState = 1;
    this._fire('readystatechange');
  };
  FX.prototype.setRequestHeader = function (name, value) {
    var n = String(name).toLowerCase();
    if (n === 'x-origin') value = YT;
    if (n === 'authorization') { this._auth = true; captureAuth(this._u, value); }
    this._h.push([name, String(value)]);
  };
  FX.prototype.getResponseHeader = function (name) {
    if (!this._rh) return null;
    var n = String(name).toLowerCase(), lines = this._rh.split(/\r?\n/), out = null;
    for (var i = 0; i < lines.length; i++) {
      var p = lines[i].indexOf(':');
      if (p > 0 && lines[i].slice(0, p).trim().toLowerCase() === n) {
        var v = lines[i].slice(p + 1).trim();
        out = out === null ? v : out + ', ' + v;
      }
    }
    return out;
  };
  FX.prototype.getAllResponseHeaders = function () { return this._rh || ''; };
  FX.prototype.overrideMimeType = function () {};
  FX.prototype.send = function (body) {
    if (this.readyState !== 1) throw new Error('InvalidStateError');
    body = patchBody(this._u, body);
    var hk = histKind(this._u);
    if (hk && !this._auth && currentBearer()) {
      this._h.push(['Authorization', currentBearer()]);
      this._histAdded = true;
    }
    this._body = body;
    this._fire('loadstart');
    if (MEDIA_RE.test(this._u)) mediaStart(this);
    var formData = typeof FormData !== 'undefined' && body instanceof FormData;
    if (RELAY_HOSTS.test(this._u) && this._async && !formData) this._sendRelay(body);
    else this._sendNative(body);
  };
  function stripKey(u) {
    if (!strat.stripKey || u.indexOf('/youtubei/') === -1) return u;
    return u.replace(/([?&])key=[^&#]*&?/, '$1').replace(/[?&](#|$)/, '$1');
  }
  FX.prototype._sendRelay = function (body) {
    var id = ++relaySeq;
    this._rid = id;
    relayPending[id] = this;
    stats.relayed++;
    var transfer = null;
    relayPost({ n1r: 1, t: 'req', id: id, method: this._m, url: stripKey(this._u), h: this._h, b: body === undefined ? null : body,
      rt: this.responseType, timeout: this.timeout || 0, wc: !!this.withCredentials }, transfer);
  };
  FX.prototype._sendNative = function (body) {
    var self = this, x = new NativeXHR();
    self._native = x;
    nOpen.call(x, self._m, self._u, self._async);
    var rt = self.responseType;
    if (self._async && rt && rt !== 'json' && rt !== 'document') { try { x.responseType = rt; } catch (e) {} }
    if (self._async && self.timeout) x.timeout = self.timeout;
    try { x.withCredentials = !!self.withCredentials; } catch (e) {}
    for (var i = 0; i < self._h.length; i++) { try { nSetHeader.call(x, self._h[i][0], self._h[i][1]); } catch (e) {} }
    x.onreadystatechange = function () {
      if (self._aborted) return;
      if (x.readyState === 2 || (x.readyState === 4 && self.readyState < 2)) self._head(x.status, x.statusText, x.getAllResponseHeaders(), x.responseURL);
    };
    x.onprogress = function (ev) { if (!self._aborted) self._progress(ev.loaded, ev.lengthComputable ? ev.total : 0); };
    x.onload = function () {
      if (self._aborted) return;
      var r;
      try { r = (x.responseType === '' || x.responseType === 'text') ? x.responseText : x.response; } catch (e) { r = x.response; }
      self._done(x.status, x.statusText, x.getAllResponseHeaders(), x.responseURL, r);
    };
    x.onerror = function () { if (!self._aborted) self._fail('error'); };
    x.ontimeout = function () { if (!self._aborted) self._fail('timeout'); };
    nSend.call(x, body === undefined ? null : body);
  };
  FX.prototype._head = function (status, st, hd, url) {
    if (this._media && !this._media.th) this._media.th = Date.now();
    if (this._finished || this.readyState >= 2) return;
    // API-Antworten erst beim Abschluss melden (ermoeglicht unsichtbare Wiederholung)
    if (this._rid && isApi(this._u) && this._retryable !== false && !arguments[4]) return;
    this.status = status; this.statusText = st || ''; this._rh = hd || ''; this.responseURL = url || this._u;
    this.readyState = 2; this._fire('readystatechange');
    this.readyState = 3; this._fire('readystatechange');
  };
  FX.prototype._progress = function (loaded, total) {
    if (this._finished) return;
    this._fire('progress', { loaded: loaded, total: total });
  };
  FX.prototype._done = function (status, st, hd, url, r) {
    if (this._finished || this._aborted) return;
    if (this._media) mediaEnd(this, r ? (r.byteLength || r.length || 0) : 0, status >= 200 && status < 300);
    if (this._rid && status === 403 && isApi(this._u) && !strat.stripKey && /[?&]key=/.test(this._u) && !this._retried) {
      strat.stripKey = true;           // YouTube will den Key nicht -> ab jetzt immer ohne
      stats.mode = 'Relay ohne Key (auto)';
      this._retried = true;
      this._sendRelay(this._body);
      return;
    }
    if (this.readyState < 2) this._head(status, st, hd, url, true);
    this._finished = true;
    this.status = status; this.statusText = st || ''; this._rh = hd || this._rh; this.responseURL = url || this.responseURL || this._u;
    var rt = this.responseType;
    if (rt === 'arraybuffer') { this.response = r; }
    else if (rt === 'blob') {
      try { this.response = new Blob([r], { type: this.getResponseHeader('content-type') || '' }); } catch (e) { this.response = null; }
    } else {
      var text = typeof r === 'string' ? r : '';
      if (rt === 'json') { try { this.response = text ? JSON.parse(text) : null; } catch (e) { this.response = null; } }
      else { this.responseText = text; this.response = text; }
    }
    if (isApi(this._u)) {
      if (status >= 200 && status < 400) stats.apiOk++;
      else { stats.apiFail++; stats.last = status + ' ' + this._u.split('?')[0].split('/').pop(); }
    }
    if (histKind(this._u)) {
      if (this._histAdded && (status === 400 || status === 401 || status === 403)) {
        sendHistory(this._m, this._u, this._body, false);   // einmal ohne Anmeldung wiederholen
      } else if (status >= 200 && status < 300) hist.ok++; else hist.fail++;
    }
    var size = (r && r.byteLength) || (typeof r === 'string' ? r.length : 0);
    this.readyState = 4;
    this._fire('progress', { loaded: size, total: size });
    this._fire('readystatechange');
    this._fire('load', { loaded: size, total: size });
    this._fire('loadend', { loaded: size, total: size });
  };
  FX.prototype._fail = function (kind) {
    if (this._finished || this._aborted) return;
    if (this._media) mediaEnd(this, 0, false);
    this._finished = true;
    this.status = 0; this.statusText = '';
    if (isApi(this._u)) { stats.apiFail++; stats.last = kind + ' ' + this._u.split('?')[0].split('/').pop(); }
    if (histKind(this._u)) hist.fail++;
    this.readyState = 4;
    this._fire('readystatechange');
    this._fire(kind);
    this._fire('loadend');
  };
  FX.prototype.abort = function () {
    if (this._finished || this.readyState === 0 || this._aborted) return;
    if (this._media) mediaEnd(this, 0, false);
    this._aborted = true;
    if (this._rid && relayPending[this._rid]) { delete relayPending[this._rid]; relayPost({ n1r: 1, t: 'abort', id: this._rid }); }
    if (this._native) { try { nAbort.call(this._native); } catch (e) {} }
    this._finished = true;
    this.status = 0;
    this.readyState = 4;
    this._fire('readystatechange');
    this._fire('abort');
    this._fire('loadend');
    this.readyState = 0;
  };
  w.XMLHttpRequest = FX;

  // Verlaufs-Ping selbst senden (fuer Bild-/Beacon-Pings), ueber das Relay
  function sendHistory(method, url, body, withAuth) {
    var x = new FX();
    x.open(method, url, true);
    x.withCredentials = true;
    var b = withAuth ? currentBearer() : null;
    if (b) { x._h.push(['Authorization', b]); x._histAdded = true; x._auth = true; }
    try { x.send(body == null ? null : body); } catch (e) { hist.fail++; }
  }

  // =====================================================================
  // fetch() -> ueber die XHR-Huelle (VIDAA blockiert fetch zu fremden Seiten)
  // =====================================================================
  var NativeHeaders = w.Headers, NativeResponse = w.Response, NativeRequest = w.Request;
  function headerPairs(h) {
    var out = [];
    if (!h) return out;
    try {
      if (typeof h.forEach === 'function' && !(h instanceof Array)) { h.forEach(function (v, k) { out.push([k, v]); }); return out; }
      if (h instanceof Array) { for (var i = 0; i < h.length; i++) out.push([h[i][0], h[i][1]]); return out; }
      for (var k in h) if (Object.prototype.hasOwnProperty.call(h, k)) out.push([k, h[k]]);
    } catch (e) {}
    return out;
  }
  function abortError() {
    try { return new DOMException('The user aborted a request.', 'AbortError'); } catch (e) { var er = new Error('Aborted'); er.name = 'AbortError'; return er; }
  }
  function rawToHeaders(raw) {
    var hs = new NativeHeaders(), lines = (raw || '').split(/\r?\n/);
    for (var j = 0; j < lines.length; j++) {
      var p = lines[j].indexOf(':');
      if (p > 0) {
        var hn = lines[j].slice(0, p).trim();
        if (/^set-cookie2?$/i.test(hn)) continue;
        try { hs.append(hn, lines[j].slice(p + 1).trim()); } catch (e) {}
      }
    }
    return hs;
  }
  // Kann dieser Browser Antworten als Datenstrom bauen? (asynchron gepruefte Faehigkeit)
  var STREAM_OK = false, streamFails = 0, cvSum = 0, cvDur = 0, cvN = 0;
  stats.stream = '-';
  if (NativeResponse && w.ReadableStream) {
    try {
      new NativeResponse(new w.ReadableStream({ start: function (c) { c.enqueue(new Uint8Array([79, 75])); c.close(); } })).text().then(function (t) {
        STREAM_OK = (t === 'OK'); stats.stream = STREAM_OK ? 'bereit' : 'nicht moeglich';
      }, function () { stats.stream = 'nicht moeglich'; });
    } catch (e) { stats.stream = 'nicht moeglich'; }
  }
  if (NativeResponse) {
    w.fetch = function (input, init) {
      init = init || {};
      return new Promise(function (resolve, reject) {
        var url, method = 'GET', headers = [], bodyP = null, signal = init.signal;
        if (typeof input === 'string') url = input;
        else if (input && typeof input.url === 'string' && NativeRequest && input instanceof NativeRequest) {
          url = input.url; method = input.method || 'GET'; headers = headerPairs(input.headers); signal = signal || input.signal;
          if (method !== 'GET' && method !== 'HEAD' && init.body === undefined) bodyP = input.arrayBuffer();
        } else url = String(input);
        if (init.method) method = String(init.method).toUpperCase();
        if (init.headers) headers = headerPairs(init.headers);
        var body = init.body;
        if (body && typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
          body = body.toString();
          headers.push(['Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8']);
        }
        if (body && body.buffer instanceof ArrayBuffer && !(body instanceof ArrayBuffer)) {
          body = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
        }
        function go(b) {
          if (STREAM_OK && relayReady && MEDIA_RE.test(url) && RELAY_HOSTS.test(url)) streamFetch(b);
          else goXhr(b);
        }
        // Video-Daten als Strom ueber das Relay (Stueck fuer Stueck an den Player)
        function streamFetch(b) {
          var id = ++relaySeq, ctl = null, headDone = false, closed = false, bytes = 0;
          var md = { t0: Date.now(), th: 0, via: 'stream', m: method };
          mediaActive++; if (mediaActive > mediaMaxPar) mediaMaxPar = mediaActive;
          function finish(ok) {
            if (closed) return;
            closed = true; delete streamPending[id]; mediaActive = Math.max(0, mediaActive - 1);
            if (ok) { md.td = Date.now(); md.b = bytes; if (!md.th) md.th = md.td; mediaLog.push(md); if (mediaLog.length > 20) mediaLog.shift(); }
          }
          function stop() { relayPost({ n1r: 1, t: 'abort', id: id }); }
          var rs = new w.ReadableStream({
            start: function (c) { ctl = c; },
            cancel: function () { if (!closed) { finish(false); stop(); } }
          });
          streamPending[id] = function (m) {
            if (closed) return;
            if (m.t === 'head') {
              headDone = true; md.th = Date.now(); streamFails = 0; stats.stream = 'aktiv' + (m.s ? ' ' + m.s : '');
              try {
                var st = m.status;
                var resp = new NativeResponse(rs, { status: (st >= 200 && st <= 599) ? st : 200, statusText: m.st || '', headers: rawToHeaders(m.hd) });
                try { Object.defineProperty(resp, 'url', { value: m.url || url }); } catch (e) {}
                resolve(resp);
              } catch (e) { finish(false); stop(); reject(e); }
            } else if (m.t === 'chunk') {
              if (m.r && m.r.byteLength) { bytes += m.r.byteLength; try { ctl.enqueue(new Uint8Array(m.r)); } catch (e) {} }
            } else if (m.t === 'end') {
              if (m.cv != null) {
                // Schutz: frisst die Umwandlung zu viel Rechenzeit -> Strom aus, bisheriger Weg
                cvSum += m.cv; cvDur += Math.max(1, Date.now() - md.t0); cvN++;
                if (cvN >= 3 && cvSum / cvDur > 0.35) { STREAM_OK = false; stats.stream = 'aus: zu viel Rechenlast ' + Math.round(cvSum / cvDur * 100) + '%'; }
              }
              finish(true); try { ctl.close(); } catch (e) {}
            } else if (m.t === 'nostream') {
              // Strom hier nicht moeglich -> bisheriger Weg (ganze Antwort)
              closed = true; delete streamPending[id]; mediaActive = Math.max(0, mediaActive - 1);
              streamFails++; if (streamFails >= 2) STREAM_OK = false;
              stats.stream = 'aus: ' + String(m.msg || '').slice(0, 40);
              goXhr(b);
            } else if (m.t === 'error' || m.t === 'timeout') {
              finish(false);
              if (!headDone) reject(new TypeError('Failed to fetch'));
              else { try { ctl.error(new TypeError('network error')); } catch (e) {} }
            }
          };
          if (signal) {
            if (signal.aborted) { finish(false); reject(abortError()); return; }
            try {
              signal.addEventListener('abort', function () {
                if (closed) return;
                finish(false); stop();
                if (!headDone) reject(abortError()); else { try { ctl.error(abortError()); } catch (e) {} }
              });
            } catch (e) {}
          }
          stats.relayed++;
          relayPost({ n1r: 1, t: 'sreq', id: id, method: method, url: mapUrl(url, true), h: headers, b: b === undefined ? null : b });
        }
        function goXhr(b) {
          var x = new FX();
          x._viaFetch = true;
          x.open(method, url, true);
          x.responseType = 'arraybuffer';
          x.withCredentials = init.credentials === 'include';
          for (var i = 0; i < headers.length; i++) x.setRequestHeader(headers[i][0], headers[i][1]);
          x.onload = function () {
            try {
              var hs = rawToHeaders(x._rh);
              var st = x.status;
              var noBody = st === 204 || st === 205 || st === 304 || method === 'HEAD';
              var resp = new NativeResponse(noBody ? null : x.response, { status: (st >= 200 && st <= 599) ? st : 200, statusText: x.statusText || '', headers: hs });
              try { Object.defineProperty(resp, 'url', { value: x.responseURL || url }); } catch (e) {}
              try { Object.defineProperty(resp, 'redirected', { value: !!(x.responseURL && x.responseURL !== url) }); } catch (e) {}
              resolve(resp);
            } catch (e) { reject(e); }
          };
          x.onerror = x.ontimeout = function () { reject(new TypeError('Failed to fetch')); };
          x.onabort = function () { reject(abortError()); };
          if (signal) {
            if (signal.aborted) { reject(abortError()); return; }
            try { signal.addEventListener('abort', function () { x.abort(); }); } catch (e) {}
          }
          x.send(b === undefined ? null : b);
        }
        if (bodyP) bodyP.then(go, reject); else go(body);
      });
    };
  }

  if (navigator.sendBeacon) {
    var oBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      var mapped = mapUrl(url, true);
      if (RELAY_HOSTS.test(mapped)) {
        // YouTube lehnt fremde Absender ab -> ueber das Relay senden
        var x = new FX();
        x.open('POST', mapped, true);
        x.withCredentials = true;
        if (typeof data === 'string') x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');
        try { x.send(data == null ? null : data); } catch (e) {}
        return true;
      }
      return oBeacon(mapped, data);
    };
  }

  // =====================================================================
  // Bilder/Skripte/Stylesheets: Pfade umbiegen, Verlaufs-Pixel ueber Relay,
  // Symbol-Schriften selbst laden (sonst Kaestchen)
  // =====================================================================
  var PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  function imgMap(v) {
    var m = typeof v === 'string' ? mapUrl(v, false) : v;
    if (histKind(m)) { sendHistory('GET', m, null, true); return PIXEL; }
    return m;
  }
  function hookProp(Ctor, prop, mapper) {
    if (!Ctor || !Ctor.prototype) return;
    var desc = Object.getOwnPropertyDescriptor(Ctor.prototype, prop);
    if (!desc || !desc.set) return;
    Object.defineProperty(Ctor.prototype, prop, {
      configurable: true, enumerable: desc.enumerable, get: desc.get,
      set: function (v) { desc.set.call(this, typeof v === 'string' ? mapper(v) : v); }
    });
  }
  var mapAsset = function (v) { return mapUrl(v, false); };
  hookProp(w.HTMLScriptElement, 'src', mapAsset);
  hookProp(w.HTMLImageElement, 'src', imgMap);
  hookProp(w.HTMLIFrameElement, 'src', mapAsset);

  var fontCache = {};
  var FONT_RE = /url\((['"]?)(https:\/\/[^)'"]+\.(?:ttf|woff2?|otf))(\?[^)'"]*)?\1\)/g;
  var EAGER_FONT = /YouTubeIcons|YTSans|Roboto-(Regular|Medium|Bold)-/;
  function rawGet(url, type, cb) {
    var x = new NativeXHR();
    nOpen.call(x, 'GET', url, true);
    if (type) x.responseType = type;
    x.onload = function () { cb(x.status >= 200 && x.status < 300 ? x.response : null); };
    x.onerror = function () { cb(null); };
    try { nSend.call(x); } catch (e) { cb(null); }
  }
  function getCss(url, cb) {
    // YouTube-CSS ueber das Relay (www.youtube.com), Rest direkt
    if (RELAY_HOSTS.test(url)) {
      var x = new FX();
      x.open('GET', url, true);
      x.onload = function () { cb(x.status >= 200 && x.status < 300 ? x.responseText : null); };
      x.onerror = x.ontimeout = function () { cb(null); };
      x.send();
    } else rawGet(url, 'text', cb);
  }
  function isYtCss(url) {
    return typeof url === 'string' && /^https:\/\/www\.youtube\.com\/s\//.test(url) && (url.indexOf('/ss/') !== -1 || /\.css(\?|$)/.test(url));
  }
  function loadCssWithFonts(link, url, nativeSet) {
    getCss(url, function (css) {
      if (!css) { nativeSet.call(link, url); return; }
      css = css.replace(/url\((['"]?)\/\/(?!\/)/g, 'url($1https://').replace(/url\((['"]?)\/(?!\/)/g, 'url($1' + YT + '/');
      var fonts = [];
      css.replace(FONT_RE, function (m, q, u) { if (EAGER_FONT.test(u) && fonts.indexOf(u) === -1) fonts.push(u); return m; });
      var pending = fonts.length;
      function finish() {
        css = css.replace(FONT_RE, function (m, q, u) { return fontCache[u] ? 'url(' + fontCache[u] + ')' : m; });
        try { nativeSet.call(link, URL.createObjectURL(new Blob([css], { type: 'text/css' }))); }
        catch (e) { nativeSet.call(link, url); }
      }
      if (!pending) { finish(); return; }
      for (var i = 0; i < fonts.length; i++) {
        (function (u) {
          if (fontCache[u]) { if (--pending === 0) finish(); return; }
          rawGet(u, 'arraybuffer', function (buf) {
            if (buf) {
              var mime = /woff2$/.test(u) ? 'font/woff2' : /woff$/.test(u) ? 'font/woff' : 'font/ttf';
              try { fontCache[u] = URL.createObjectURL(new Blob([buf], { type: mime })); stats.fonts++; } catch (e) {}
            }
            if (--pending === 0) finish();
          });
        })(fonts[i]);
      }
    });
  }
  var linkSet = null;
  (function hookLink() {
    var L = w.HTMLLinkElement;
    var desc = L && Object.getOwnPropertyDescriptor(L.prototype, 'href');
    if (!desc || !desc.set) return;
    linkSet = desc.set;
    Object.defineProperty(L.prototype, 'href', {
      configurable: true, enumerable: desc.enumerable, get: desc.get,
      set: function (v) {
        var m = typeof v === 'string' ? mapUrl(v, false) : v;
        if (isYtCss(m)) loadCssWithFonts(this, m, desc.set); else desc.set.call(this, m);
      }
    });
  })();
  var oSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    var n = name && String(name).toLowerCase();
    if ((n === 'src' || n === 'href') && typeof value === 'string') {
      var t = this.tagName;
      if (t === 'IMG') value = imgMap(value);
      else if (t === 'LINK' && n === 'href') {
        var m = mapUrl(value, false);
        if (isYtCss(m) && linkSet) { loadCssWithFonts(this, m, linkSet); return; }
        value = m;
      } else if (t === 'SCRIPT' || t === 'IFRAME') value = mapUrl(value, false);
    }
    return oSetAttr.call(this, name, value);
  };

  // =====================================================================
  // Diagnose-Kasten (30 s, mit ?debug=1 dauerhaft)
  // =====================================================================
  function onErr(e) {
    if (stats.errors.length >= 3) return;
    var t = e && e.target;
    if (t && t !== w && t.tagName && /doubleclick\.net|googlesyndication|googleadservices|\/pagead\//.test(String(t.src || t.href || ''))) return; // Werbung, absichtlich blockiert
    if (t && t !== w && t.tagName) {
      stats.errors.push('Laden fehlgeschlagen: ' + t.tagName + ' ' + String(t.src || t.href || '').replace(/^https?:\/\//, '').slice(0, 60));
    } else {
      stats.errors.push(String((e && e.message) || 'Fehler').slice(0, 100));
    }
  }
  if (showInfo) w.addEventListener('error', onErr, true);
  var started = Date.now(), box = null, boxTimer = null;
  function showBox() {
    var keep = showInfo || (stats.apiFail > 0 && stats.apiOk === 0);
    if (!keep && Date.now() - started > 30000) {
      if (box && box.parentNode) box.parentNode.removeChild(box);
      box = null;
      if (boxTimer) { clearInterval(boxTimer); boxTimer = null; }
      return;
    }
    if (!d.body) return;
    if (!box) {
      box = d.createElement('div');
      box.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483646;background:rgba(0,0,0,.8);' +
        'color:#8ef7c9;font:19px monospace;padding:10px 14px;white-space:pre;pointer-events:none;border-radius:6px';
      d.body.appendChild(box);
    }
    if (grayTick++ % 3 === 0) { try { stats.gray = grayButtons(); } catch (e) { stats.gray = '?'; } }
    box.textContent = 'N1TR0 v' + (cfg.version || '?') + ' | ' + (cfg.uiMode || 'animation') + ' | ' + (stats.mode || 'Relay') + ' | Relay: ' + stats.relay + ' (' + stats.relayed + ') | Schriften: ' + stats.fonts + '\n' +
      'API ok: ' + stats.apiOk + ' | Fehler: ' + stats.apiFail + (stats.last ? ' (letzter: ' + stats.last + ')' : '') + '\n' +
      'Verlauf ok: ' + hist.ok + ' | Fehler: ' + hist.fail + ' | Anmeldung: ' + (currentBearer() ? 'ja' : 'nein') +
      ' | Punkte-Fix: ' + (stats.dots || 0) +
      '\nGraue Buttons: ' + (stats.gray || '...') +
      '\nVideo (Strom: ' + stats.stream + '): ' + mediaInfo() +
      (stats.errors.length ? '\nJS: ' + stats.errors.join('\nJS: ') : '');
  }
  // Infokasten nur im Test-Modus (App-Adresse mit ?debug=1), im normalen Betrieb unsichtbar
  if (showInfo) boxTimer = w.setInterval(showBox, 2000);

  // =====================================================================
  // Punkte-Fix fuer "New Liquid Glass UI": YouTube setzt die Trennpunkte als
  // CSS-Punkt (span.QFqCxd::before "•") MIT schwarzem Hintergrund. Liquid Glass
  // macht nur die Text-Hintergruende durchsichtig -> Kaestchen hinter dem Punkt.
  // Fest: .QFqCxd:before. Falls YouTube den Namen aendert, lernt die App neue
  // Punkt-Elemente selbst (nur bei Liquid Glass, nach Tastendruck, max. 30x pro
  // Start, jedes Element nur einmal geprueft) und merkt sie sich.
  // =====================================================================
  try { localStorage.removeItem('n1tro-dotfix-v1'); } catch (e) {}
  var DOT_KEY = 'n1tro-dotbg-v1', DOT_FIXED = ['.QFqCxd:before'];
  var dotSel = [];
  try { dotSel = JSON.parse(localStorage.getItem(DOT_KEY) || '[]') || []; } catch (e) { dotSel = []; }
  var dotStyle = null, dotScans = 0, dotLast = 0;
  function applyDots() {
    var all = DOT_FIXED.concat(dotSel);
    if (!dotStyle) {
      dotStyle = d.createElement('style');
      dotStyle.id = 'n1tro-dotfix';
      (d.head || d.documentElement).appendChild(dotStyle);
    }
    dotStyle.textContent = all.map(function (sel) { return 'html.ytaf-remove-borders ' + sel; }).join(',\n') +
      '{background-color:transparent!important;background-image:none!important;box-shadow:none!important}';
    stats.dots = all.length;
  }
  function clear(c) { return !c || c === 'transparent' || /^rgba\(\d+,\s*\d+,\s*\d+,\s*0\)$/.test(c); }
  function checkDot(el) {
    if (!el || el.__n1d || typeof el.className !== 'string') return false;
    el.__n1d = 1;
    var cls = el.className.split(/\s+/).filter(Boolean)[0];
    if (!cls || !/^[A-Za-z_][\w-]*$/.test(cls)) return false;
    var hit = false, kinds = ['before', 'after'];
    for (var k = 0; k < 2; k++) {
      var ps = w.getComputedStyle(el, '::' + kinds[k]), c = ps && ps.content;
      if (!c || c === 'none' || c === 'normal' || !/[\u2022\u00b7\u2219\u22c5]|\\2022|\\b7/i.test(c)) continue;
      if (clear(ps.backgroundColor) && (!ps.backgroundImage || ps.backgroundImage === 'none')) continue;
      var sel = '.' + cls + ':' + kinds[k];
      if (DOT_FIXED.indexOf(sel) === -1 && dotSel.indexOf(sel) === -1 && dotSel.length < 12) { dotSel.push(sel); hit = true; }
    }
    return hit;
  }
  function scanDots() {
    var root = d.documentElement;
    if (!root || root.className.indexOf('ytaf-remove-borders') === -1 || !d.body || dotScans >= 30) return;
    var now = Date.now();
    if (now - dotLast < 1500) return;
    dotLast = now; dotScans++;
    var list = d.getElementsByTagName('yt-formatted-string'), added = false;
    for (var i = 0; i < list.length && i < 200; i++) {
      var p = list[i].parentNode;
      if (!p || p.__n1d) continue;
      if (checkDot(p)) added = true;
      if (checkDot(p.previousElementSibling)) added = true;
    }
    if (added) {
      try { localStorage.setItem(DOT_KEY, JSON.stringify(dotSel)); } catch (e) {}
      applyDots();
    }
  }
  applyDots();
  w.addEventListener('keydown', function () { setTimeout(scanDots, 500); }, true);

  // =====================================================================
  // Glas-Ergaenzung fuer "New Liquid Glass UI": Das Extended-Menue macht nur
  // .ltewod-Buttons glaesern. YouTube nutzt fuer Player-Buttons (Beschreibung,
  // Abonnieren, Vor/Zurueck) dieselbe Button-Familie mit anderen Namen.
  // Fokus (.BZ345e, weiss) bleibt unveraendert. Menue-Listen (.iM3bAd) nicht.
  // =====================================================================
  var GLASS_BTN = ['.JNVg0c', '.WqNcAe', '.sWjjxf'];
  (function () {
    // .UMztjd.CgA6bd/.MYPwTc = nicht fokussiert (Fokus wechselt die Klasse);
    // [class="tkZjRe"] = nur ohne Zusatzklasse, also nie im Fokus-Zustand
    var extra = ['.UMztjd.CgA6bd', '.UMztjd.MYPwTc', '[class="tkZjRe"]'];
    var css = GLASS_BTN.map(function (c) { return 'html.ytaf-remove-borders ' + c + ':not(.BZ345e):not(.BPRblb)'; })
      .concat(extra.map(function (c) { return 'html.ytaf-remove-borders ' + c; })).join(',\n') +
      '{background-color:rgba(45,45,45,0.45)!important;background-image:linear-gradient(180deg,rgba(255,255,255,0.12) 0%,rgba(255,255,255,0) 100%)!important;box-shadow:0 1px 4px rgba(0,0,0,0.3)!important}\n' +
      GLASS_BTN.concat('.ltewod').map(function (c) { return 'html.ytaf-remove-borders ' + c + '.fcGEVd:not(.BZ345e)'; }).join(',\n') +
      '{background-color:rgba(96,96,96,0.55)!important}\n';
    var st = d.createElement('style');
    st.id = 'n1tro-glass';
    st.textContent = css;
    (d.head || d.documentElement).appendChild(st);
  })();
  // Diagnose (nur mit Infokasten): Buttons, die noch undurchsichtig grau (#373737) sind
  function grayButtons() {
    var all = d.body ? d.body.getElementsByTagName('*') : [], out = [];
    for (var i = 0; i < all.length && i < 4000 && out.length < 5; i++) {
      var el = all[i];
      if (typeof el.className !== 'string' || !el.className) continue;
      var bg = w.getComputedStyle(el).backgroundColor;
      if (bg !== 'rgb(55, 55, 55)') continue;
      var r = el.getBoundingClientRect();
      if (!r.width || r.top < 0 || r.top > (w.innerHeight || 1080)) continue;
      var c = '.' + el.className.split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      if (out.indexOf(c) === -1) out.push(c);
    }
    return out.length ? out.join(' ') : 'keine';
  }
  var grayTick = 0;
})(window, document);
