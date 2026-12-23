/* N1TR0 YouTube lite v0.7.69 */
(function (w, d) {
  'use strict';
  if (w.__N1TR0_BOOTED__) return;
  w.__N1TR0_BOOTED__ = true;
  var YT = 'https://www.youtube.com';
  var YT_TV = YT + '/tv';
  var OWN_FILES = /\/(userScript\.js|boot\.js|n1tro_lite_perf\.js|index\.html|icon\.png|thumb\.png|manifest\.json)(\?|#|$)/;
  var RELAY_HOSTS = /^https:\/\/(([a-z0-9-]+\.)*youtube\.com|([a-z0-9-]+\.)*googlevideo\.com|([a-z0-9-]+\.)*googleapis\.com|accounts\.google\.com|([a-z0-9-]+\.)*youtube-nocookie\.com)(:\d+)?\//i;
  var cfg = w.__N1TR0_CFG__ || {};
  var menuCfg = {};
  try { menuCfg = JSON.parse(localStorage.getItem('ytaf-configuration') || '{}') || {}; } catch (e) {}
  var urlMode = (/[?&]mode=(full|memory|animation)(&|$)/.exec(w.location.search || '') || [])[1];
  cfg.uiMode = urlMode || (/^(full|memory|animation)$/.test(menuCfg.n1troUiMode || '') ? menuCfg.n1troUiMode : 'animation');
  var showInfo = !!(cfg.debug || menuCfg.n1troInfoBox);
  var strat = cfg.strategy || {};
  var stats = { apiOk: 0, apiFail: 0, last: '', errors: [], relay: 'startet', relayed: 0, fonts: 0 };
  try { delete w.AbortController; } catch (e) {}
  try { if (w.AbortController) w.AbortController = undefined; } catch (e) {}
  stats.xhrMode = !w.AbortController;
  var hist = { ok: 0, fail: 0 };
  var NativeXHR = w.XMLHttpRequest;
  var nOpen = NativeXHR.prototype.open;
  var nSetHeader = NativeXHR.prototype.setRequestHeader;
  var nSend = NativeXHR.prototype.send;
  var nAbort = NativeXHR.prototype.abort;
  w.__ORIGINAL_USER_AGENT__ = navigator.userAgent || '';
  w.__NUVIO_PLATFORM__ = 'vidaa';
  w.__YOUTUBE_PLATFORM__ = 'vidaa';
  try { d.documentElement.className += ' vidaa-tv'; } catch (e) {}
  var smartTvUA = 'Mozilla/5.0 (Linux; NetCast; U) AppleWebKit/537.31 (KHTML, like Gecko) Chrome/87.0.4280.88 Safari/537.31 SmartTV/10.0';
  try { Object.defineProperty(navigator, 'userAgent', { get: function () { return smartTvUA; }, configurable: true }); } catch (e) {}
  if (menuCfg.enableAutoLogin !== false) try {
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
  var uiFlag = cfg.uiMode === 'full' ? 'env_forceFullAnimation=1'
    : cfg.uiMode === 'memory' ? 'env_isLimitedMemory=1' : 'env_isLimitedAnimation=1';
  if (!w.location.hash || w.location.hash === '#' || w.location.hash.indexOf('env_forceFullAnimation') !== -1) {
    try {
      w.history.replaceState(null, '', w.location.pathname + w.location.search +
        '#/?' + uiFlag + '&env_enableWebSpeech=1&env_enableVoice=1');
    } catch (e) {}
  }
  var ORIGIN = w.location.protocol + '//' + w.location.host;
  function mapUrl(raw, isRequest) {
    if (!raw || typeof raw !== 'string') return raw;
    if (/^(data|blob|about|javascript):/i.test(raw)) return raw;
    if (isRequest && (raw.indexOf('/eligibility_check') !== -1 || raw.indexOf('panelresearch.googlevideo.com') !== -1 || raw.indexOf('doubleclick.net') !== -1)) {
      return 'data:application/json,{}';
    }
    if (raw.indexOf('//') === 0) return 'https:' + raw;
    if (raw.charAt(0) === '/') return (raw.indexOf('/complete/') === 0 ? 'https://clients1.google.com' : YT) + raw;
    if (raw.indexOf(ORIGIN + '/') === 0) {
      var rest = raw.slice(ORIGIN.length);
      if (OWN_FILES.test(rest)) return raw;
      return (rest.indexOf('/complete/') === 0 ? 'https://clients1.google.com' : YT) + rest;
    }
    return raw;
  }
  w.__n1troMapUrl = mapUrl;
  function isApi(url) { return typeof url === 'string' && url.indexOf('/youtubei/') !== -1; }
  var LOUD_OFF = menuCfg.n1troLoudness === false;
  var PLAYER_API = /\/youtubei\/v\d+\/(player|get_watch|reel\/reel_item_watch)(\?|$)/;
  var nParse = JSON.parse;
  var LOUD_KEYS = ['loudnessDb', 'perceptualLoudnessDb', 'trackAbsoluteLoudnessLkfs', 'loudnessTargetLkfs', 'loudnessNormalizationConfig'];
  stats.loud = 0;
  function stripPlayer(o) {
    var n = 0, i, j;
    if (!o || typeof o !== 'object') return 0;
    var ac = o.playerConfig && o.playerConfig.audioConfig;
    if (ac) for (i = 0; i < LOUD_KEYS.length; i++) if (LOUD_KEYS[i] in ac) { delete ac[LOUD_KEYS[i]]; n++; }
    var sd = o.streamingData, lists = sd ? [sd.adaptiveFormats, sd.formats] : [];
    for (i = 0; i < lists.length; i++) {
      var l = lists[i];
      if (!l || !l.length) continue;
      for (j = 0; j < l.length; j++) {
        if (!l[j]) continue;
        if ('loudnessDb' in l[j]) { delete l[j].loudnessDb; n++; }
        if ('trackAbsoluteLoudnessLkfs' in l[j]) { delete l[j].trackAbsoluteLoudnessLkfs; n++; }
      }
    }
    if (o.playerResponse) n += stripPlayer(o.playerResponse);
    return n;
  }
  function stripLoudness(text) {
    if (!text || text.indexOf('oudness') === -1) return text;
    try {
      var o = nParse.call(JSON, text), n = 0, i;
      if (o && o.length && typeof o !== 'string') { for (i = 0; i < o.length; i++) n += stripPlayer(o[i]); }
      else n = stripPlayer(o);
      if (!n) return text;
      stats.loud++;
      return JSON.stringify(o);
    } catch (e) { return text; }
  }
  function stripLoudnessBuf(buf) {
    if (!w.TextDecoder || !w.TextEncoder || !(buf instanceof ArrayBuffer)) return buf;
    try {
      var t = new TextDecoder('utf-8').decode(new Uint8Array(buf)), t2 = stripLoudness(t);
      if (t2 === t) return buf;
      var u = new TextEncoder().encode(t2);
      return u.byteLength === u.buffer.byteLength ? u.buffer : u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength);
    } catch (e) { return buf; }
  }
  w.__n1troStripLoudness = stripLoudness;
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
  function relayMain() {
    'use strict';
    var reqs = {};
    function post(m, t) { try { if (t) parent.postMessage(m, '*', t); else parent.postMessage(m, '*'); } catch (e) {} }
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
    // Videodaten schon waehrend des Ladens weiterreichen, gebuendelt zu rund 256 KB
    function streamReq(m) {
      var st = { rd: null, off: false, list: [], n: 0, timer: 0 };
      reqs[m.id] = { abort: function () { st.off = true; clearTimeout(st.timer); try { if (st.rd) st.rd.cancel().catch(function () {}); } catch (x) {} } };
      function flush() {
        clearTimeout(st.timer); st.timer = 0;
        if (!st.n || st.off) return;
        var u = new Uint8Array(st.n), o = 0;
        for (var i = 0; i < st.list.length; i++) { u.set(st.list[i], o); o += st.list[i].length; }
        st.list = []; st.n = 0;
        post({ n1r: 1, id: m.id, t: 'chunk', r: u.buffer }, [u.buffer]);
      }
      function fail(err) { if (st.off) return; flush(); delete reqs[m.id]; post({ n1r: 1, id: m.id, t: 'serror', msg: String(err) }); }
      function pump() {
        st.rd.read().then(function (v) {
          if (st.off) return;
          if (v.done) { flush(); delete reqs[m.id]; post({ n1r: 1, id: m.id, t: 'send' }); return; }
          st.list.push(v.value); st.n += v.value.length;
          if (st.n >= 262144) flush(); else if (!st.timer) st.timer = setTimeout(flush, 150);
          pump();
        }).catch(fail);
      }
      fetch(m.url, { method: 'POST', body: m.b, credentials: 'include', cache: 'no-store' }).then(function (r) {
        if (st.off) { try { r.body.cancel().catch(function () {}); } catch (x) {} return; }
        var hd = ''; r.headers.forEach(function (v, k) { hd += k + ': ' + v + '\r\n'; });
        st.rd = r.body.getReader();
        post({ n1r: 1, id: m.id, t: 'shead', status: r.status, hd: hd });
        pump();
      }).catch(fail);
    }
    window.addEventListener('message', function (e) {
      if (e.source !== parent) return;
      var m = e.data;
      if (!m || m.n1r !== 1) return;
      if (m.t === 'abort') {
        var a = reqs[m.id]; if (a) { delete reqs[m.id]; try { a.abort(); } catch (x) {} }
        return;
      }
      if (m.t === 'req') xhrReq(m); else if (m.t === 'sreq') streamReq(m);
    });
    post({ n1r: 1, t: 'ready' });
  }
  var RELAY_SRC = '<!DOCTYPE html><html><head><meta name="referrer" content="no-referrer"></head><body><script>(' +
    relayMain.toString() + ')();<\/script></body></html>';
  var relayFrame = null, relayWin = null, relayReady = false, relayQueue = [], relayPending = {}, relaySeq = 0;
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
    if (streams[m.id]) { streams[m.id](m); return; }
    var fx = relayPending[m.id];
    if (!fx) return;
    if (m.t === 'head') fx._head(m.status, m.st, m.hd, m.url);
    else if (m.t === 'prog') fx._progress(m.l, m.tt);
    else if (m.t === 'done') { delete relayPending[m.id]; fx._done(m.status, m.st, m.hd, m.url, m.r); }
    else if (m.t === 'error' || m.t === 'timeout') { delete relayPending[m.id]; fx._fail(m.t); }
  }, false);
  // N1TR0: fliessendes Laden. Kam nach zwei Starts damit kein Bild, bleibt es fuer diese Version aus.
  var streams = {}, STREAM_KEY = 'n1tro-stream-0.7.69', streamTry = 0;
  try { streamTry = +localStorage.getItem(STREAM_KEY) || 0; } catch (e) {}
  var STREAM = streamTry < 2 && typeof w.fetch === 'function' && !!w.ReadableStream && !!w.Request && !!w.Response && 'body' in w.Response.prototype;
  stats.sm = STREAM ? 'bereit' : streamTry >= 2 ? 'aus (kein Bild)' : 'nicht moeglich'; stats.smN = 0; stats.smReq = 0; stats.smErr = 0;
  function streamMark(n) { streamTry = n; try { localStorage.setItem(STREAM_KEY, String(n)); } catch (e) {} }
  function streamFetch(req, fallback) {
    return new Promise(function (resolve, reject) {
      req.clone().arrayBuffer().then(function (body) {
        var id = ++relaySeq, q = [], wait = null, over = false, err = null, head = false, bytes = 0;
        var md = { _viaFetch: true, _m: 'POST' };
        if (!stats.smReq++) {
          streamMark(streamTry + 1);
          var chk = setInterval(function () { var v = n1MainVideo(); if (v && v.currentTime > 1 && stats.smN) { clearInterval(chk); streamMark(0); } }, 1000);
        }
        if (showInfo) mediaStart(md);
        function settle() {
          if (!wait) return;
          var p = wait;
          if (q.length) { wait = null; p[0]({ done: false, value: q.shift() }); }
          else if (err) { wait = null; p[1](err); }
          else if (over) { wait = null; p[0]({ done: true, value: undefined }); }
        }
        function stop() {
          if (!over && !err) { delete streams[id]; relayPost({ n1r: 1, t: 'abort', id: id }); mediaEnd(md, 0, false, 'abort'); }
          over = true; q = []; settle();
          return Promise.resolve();
        }
        streams[id] = function (m) {
          if (m.t === 'shead') {
            head = true;
            if (md._media) md._media.th = Date.now();
            var hs = rawToHeaders(m.hd), used = false;
            resolve({
              ok: m.status >= 200 && m.status < 300, status: m.status, statusText: '', headers: hs, url: req.url,
              body: {
                cancel: stop,
                getReader: function (o) {
                  if (o && o.mode) throw new TypeError('byob');
                  if (used) throw new TypeError('locked');
                  used = true;
                  return { cancel: stop, releaseLock: function () {}, read: function () { return new Promise(function (a, b) { wait = [a, b]; settle(); }); } };
                }
              }
            });
          } else if (m.t === 'chunk') { stats.smN++; bytes += m.r.byteLength; q.push(new Uint8Array(m.r)); settle(); }
          else if (m.t === 'send') { delete streams[id]; over = true; mediaEnd(md, bytes, true); settle(); }
          else if (m.t === 'serror') {
            delete streams[id]; stats.smErr++; err = new TypeError('Failed to fetch');
            mediaEnd(md, 0, false, 'Netzfehler');
            if (head) settle(); else fallback().then(resolve, reject);
          }
        };
        relayPost({ n1r: 1, t: 'sreq', id: id, url: mapUrl(req.url, true), b: body });
      }).catch(function () { fallback().then(resolve, reject); });
    });
  }
  startRelay();
  setTimeout(function () { if (!relayReady) stats.relay = 'NICHT bereit'; }, 8000);
  var MEDIA_RE = /googlevideo\.com\/videoplayback/i, mediaLog = [], mediaActive = 0, mediaMaxPar = 0;
  var mediaOpen = [], mStat = { abort: 0, fail: 0, bad: 0, lastBad: '' };
  function mediaStart(fx) {
    fx._media = { t0: Date.now(), th: 0, via: fx._viaFetch ? 'fetch' : 'xhr', m: fx._m || 'GET' };
    mediaOpen.push(fx._media);
    mediaActive++; if (mediaActive > mediaMaxPar) mediaMaxPar = mediaActive;
  }
  function mediaEnd(fx, bytes, ok, why) {
    var md = fx._media; if (!md) return;
    fx._media = null; mediaActive = Math.max(0, mediaActive - 1);
    var oi = mediaOpen.indexOf(md); if (oi !== -1) mediaOpen.splice(oi, 1);
    if (!ok) {
      if (why === 'abort') mStat.abort++;
      else { if (/^HTTP/.test(why || '')) mStat.bad++; else mStat.fail++; mStat.lastBad = (why || '?') + ' nach ' + (Date.now() - md.t0) + ' ms'; }
      return;
    }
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
    var span = Math.max(1, mediaLog[n - 1].td - mediaLog[0].t0), slow = 0;
    for (var j = 0; j < n; j++) slow = Math.max(slow, mediaLog[j].td - mediaLog[j].t0);
    stats.slow = slow;
    return n + 'x ' + kinds.join('+') + ' ' + mediaLog[n - 1].m + ' | Schnitt ' + Math.round(b / n / 1024) + ' KB' +
      ' | Wartezeit ' + Math.round(ttfb / n) + ' ms\nVideo-Speed: Uebertragung ' + Math.round(b * 8 / tx / 1000) + ' Mbit/s | pro Anfrage ' +
      Math.round(b * 8 / tot / 1000) + ' | real ' + Math.round(b * 8 / span / 1000) + ' Mbit/s | parallel max ' + mediaMaxPar;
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
    this._h = []; this._rh = ''; this._auth = false; this._histAdded = false; this._histPublic = false; this._finished = false; this._aborted = false;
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
    if (this._rhSrc !== this._rh) {
      var map = {}, lines = this._rh.split(/\r?\n/);
      for (var i = 0; i < lines.length; i++) {
        var p = lines[i].indexOf(':');
        if (p > 0) {
          var k = ' ' + lines[i].slice(0, p).trim().toLowerCase(), v = lines[i].slice(p + 1).trim();
          map[k] = map.hasOwnProperty(k) ? map[k] + ', ' + v : v;
        }
      }
      this._rhMap = map; this._rhSrc = this._rh;
    }
    var key = ' ' + String(name).toLowerCase();
    return this._rhMap.hasOwnProperty(key) ? this._rhMap[key] : null;
  };
  FX.prototype.getAllResponseHeaders = function () { return this._rh || ''; };
  FX.prototype.overrideMimeType = function () {};
  FX.prototype.send = function (body) {
    if (this.readyState !== 1) throw new Error('InvalidStateError');
    body = patchBody(this._u, body);
    var hk = histKind(this._u);
    if (hk && !this._histPublic && !this._auth && currentBearer()) {
      this._h.push(['Authorization', currentBearer()]);
      this._histAdded = true;
    }
    this._body = body;
    this._fire('loadstart');
    if (showInfo && MEDIA_RE.test(this._u)) mediaStart(this);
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
    if (this._media) mediaEnd(this, r ? (r.byteLength || r.length || 0) : 0, status >= 200 && status < 300, 'HTTP ' + status);
    if (this._rid && status === 403 && isApi(this._u) && !strat.stripKey && /[?&]key=/.test(this._u) && !this._retried) {
      strat.stripKey = true;
      stats.mode = 'Relay ohne Key (auto)';
      this._retried = true;
      this._sendRelay(this._body);
      return;
    }
    if (this.readyState < 2) this._head(status, st, hd, url, true);
    this._finished = true;
    this.status = status; this.statusText = st || ''; this._rh = hd || this._rh; this.responseURL = url || this.responseURL || this._u;
    var rt = this.responseType;
    if (rt === 'arraybuffer') {
      if (LOUD_OFF && !loudPatched && r && PLAYER_API.test(this._u)) r = stripLoudnessBuf(r);
      this.response = r;
    }
    else if (rt === 'blob') {
      try { this.response = new Blob([r], { type: this.getResponseHeader('content-type') || '' }); } catch (e) { this.response = null; }
    } else {
      var text = typeof r === 'string' ? r : '';
      if (LOUD_OFF && !loudPatched && text && PLAYER_API.test(this._u)) text = stripLoudness(text);
      if (rt === 'json') { try { this.response = text ? JSON.parse(text) : null; } catch (e) { this.response = null; } }
      else { this.responseText = text; this.response = text; }
    }
    if (isApi(this._u)) {
      if (status >= 200 && status < 400) stats.apiOk++;
      else { stats.apiFail++; stats.last = status + ' ' + this._u.split('?')[0].split('/').pop(); }
    }
    if (histKind(this._u)) {
      if (this._histAdded && (status === 400 || status === 401 || status === 403)) {
        sendHistory(this._m, this._u, this._body, false);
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
    if (this._media) mediaEnd(this, 0, false, kind === 'timeout' ? 'Zeitlimit' : 'Netzfehler');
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
    if (this._media) mediaEnd(this, 0, false, 'abort');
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
  function sendHistory(method, url, body, withAuth) {
    var x = new FX();
    x.open(method, url, true);
    x._histPublic = withAuth === false;
    x.withCredentials = true;
    var b = withAuth ? currentBearer() : null;
    if (b) { x._h.push(['Authorization', b]); x._histAdded = true; x._auth = true; }
    try { x.send(body == null ? null : body); } catch (e) { hist.fail++; }
  }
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
  if (NativeResponse) {
    var fetchFull;
    w.fetch = function (input, init) {
      if (w.__n1Stream && !init && input instanceof NativeRequest && input.method === 'POST' && MEDIA_RE.test(input.url)) {
        return streamFetch(input, function () { return fetchFull(input); });
      }
      return fetchFull(input, init);
    };
    fetchFull = function (input, init) {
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
  var BUF_SEL = menuCfg.n1troBuffer4k;
  var BUF_BYTES = BUF_SEL === 'mb40' ? 41943040
    : (BUF_SEL === 'mittel' || BUF_SEL === 'gross') ? 47185920 : 0;
  var BUF_OLD = '36700160';
  var PLAYER_JS = /^https:\/\/www\.youtube\.com\/s\/player\/[^?#]*\/tv-player-ias\.js(\?|#|$)/;
  var PATCH_PLAYER = true;
  stats.buf = BUF_BYTES ? 'wartet' : 'Standard 35 MB';
  stats.loudP = LOUD_OFF ? 'wartet' : '';
  var lastPatch = { buf: false, loud: false }, loudPatched = false;
  function near(js, anchor, re, back, fwd, all) {
    var i = -1, hits = [], last = -1;
    while ((i = js.indexOf(anchor, i + 1)) >= 0) {
      var a = Math.max(0, i - back), m = js.slice(a, i + fwd).match(re);
      if (!m || a + m.index === last) continue;
      m.at = last = a + m.index;
      if (!all) return m;
      hits.push(m);
    }
    return all ? hits : null;
  }
  function swapOne(js, anchor, re, back, fwd, make) {
    var h = near(js, anchor, re, back, fwd, true);
    if (h.length !== 1) return null;
    return js.slice(0, h[0].at) + make.apply(null, h[0]) + js.slice(h[0].at + h[0][0].length);
  }
  function patchBuf(js) {
    var i = js.indexOf(BUF_OLD);
    if (i < 1 || js.indexOf(BUF_OLD, i + 1) !== -1) return null;
    if (js.charAt(i - 1) !== '=' || /\d/.test(js.charAt(i + BUF_OLD.length))) return null;
    if (js.slice(Math.max(0, i - 120), i).indexOf('qualityOrdinal>1080') === -1) return null;
    return js.slice(0, i) + BUF_BYTES + js.slice(i + BUF_OLD.length);
  }
  var LOUD_ANCHOR = '"agc",{stnorm:';
  var LOUD_GAIN = 'Math.min(1,Math.pow(10,';
  function patchLoud(js) {
    var a = js.indexOf(LOUD_ANCHOR);
    if (a < 0 || js.indexOf(LOUD_ANCHOR, a + 1) !== -1) return null;
    var f = js.lastIndexOf('function ', a);
    if (f < 0 || a - f > 3000) return null;
    var seg = js.slice(f, a), parts = seg.split(LOUD_GAIN);
    if (parts.length < 2 || parts.length > 3) return null;
    return js.slice(0, f) + parts.join('Math.min(1,1||Math.pow(10,') + js.slice(a);
  }
  var QUOTA_RE = /function ([\w$]+)\(a\)\{(return a\.([\w$]+)\?a\.([\w$]+)\?!0:\(a\.\4=!0,a\.N\.seekTo\(a\.getCurrentTime\(\),\{[\w$]+:"quotaExceeded"[^}]*\}\),!1\):\(a\.\3=!0,!1\))\}/;
  function patchQuota(js) {
    return swapOne(js, '"quotaExceeded"', QUOTA_RE, 300, 200, function (all, name, rest) {
      return 'function ' + name + '(a){if(window.__n1Q&&window.__n1Q())return!1;' + rest + '}';
    });
  }
  var qFirst = 0, qLast = 0, qMoveT = -1, qMoveAt = 0, qEnd = false;
  stats.qEp = 0; stats.qGive = 0; stats.qStuck = 0;
  function n1MainVideo() {
    var vs = d.getElementsByTagName('video');
    for (var i = 0; i < vs.length; i++) if (vs[i].readyState > 0 || vs[i].currentSrc) return vs[i];
    return vs[0] || null;
  }
  w.__n1Q = function () {
    var now = Date.now(), v = n1MainVideo(), t = v ? v.currentTime : -1;
    if (!qFirst || now - qLast > 3000) { qFirst = now; qMoveT = t; qMoveAt = now; qEnd = false; stats.qEp++; }
    qLast = now;
    w.__n1Q.lastFull = now;
    if (t !== qMoveT) { qMoveT = t; qMoveAt = now; }
    else if (v && v.paused && aheadOf(v) >= 1) qMoveAt = now;
    if (now - qMoveAt >= 3000) { if (!qEnd) { qEnd = true; stats.qStuck++; } w.__n1Q.lastBad = now; return false; }
    if (now - qFirst < 20000) return true;
    if (!qEnd) { qEnd = true; stats.qGive++; }
    w.__n1Q.lastBad = now;
    return false;
  };
  w.__n1Vp = function (size) {
    if (size && size.width === 1920 && size.height === 1080) { stats.vpN = (stats.vpN || 0) + 1; return { width: 3840, height: 2160 }; }
    return size;
  };
  var VP_SABR_RE = /([\w$]+)=([\w$]+)\.([\w$]+)\(\),([\w$]+)=\1\.width,([\w$]+)=\1\.height;([\w$]+)\.([\w$]+)=Math\.max\(\4,([\w$]+)\);\6\.([\w$]+)=Math\.max\(\5,([\w$]+)\);/;
  var VP_CAP_RE = /var c=this\.([\w$]+)\((!!a\.[\w$]+\.[\w$]+)\);([\w$]+\(a\.videoData\)\|\|[\w$]+\(a\.videoData\);a=a\.[\w$]+\.videoInfos;)/;
  function patchViewport(js) {
    if (js.indexOf('__n1Vp') >= 0) return null;
    var out = swapOne(js, '.height;', VP_SABR_RE, 120, 160, function (all, h, c, f) {
      return all.replace(h + '=' + c + '.' + f + '()', function () { return h + '=window.__n1Vp?window.__n1Vp(' + c + '.' + f + '()):' + c + '.' + f + '()'; });
    });
    return out && swapOne(out, '(a.videoData)||', VP_CAP_RE, 80, 120, function (all, f, arg, rest) {
      return 'var c=window.__n1Vp?window.__n1Vp(this.' + f + '(' + arg + ')):this.' + f + '(' + arg + ');' + rest;
    });
  }
  w.__n1Ao = function () { stats.aoN = (stats.aoN || 0) + 1; return false; };
  var AO_FLAGS = ['cast_prefer_audio_only_for_atv_and_uploads', 'kabuki_pangea_prefer_audio_only_for_atv_and_uploads'];
  function patchAudioOnly(js) {
    var n = 0;
    for (var i = 0; i < AO_FLAGS.length; i++) {
      var part = '.L("' + AO_FLAGS[i] + '")', at = js.indexOf(part);
      if (at < 0 || js.indexOf(part, at + 1) !== -1) continue;
      js = js.slice(0, at) + part + '&&(window.__n1Ao?window.__n1Ao():!1)' + js.slice(at + part.length);
      n++;
    }
    return n ? js : null;
  }
  (function () {
    var KEY = 'triggerAudioPlaybackWarning';
    function srcOf(v) { return v.currentSrc || v.getAttribute('src') || ''; }
    function wrap(orig) {
      var busy = false;
      return function (reason) {
        var self = this, args = arguments, v = n1MainVideo();
        if (String(reason).indexOf('buffering') < 0 || !v) return orig.apply(self, args);
        if (busy) return;
        var t0 = v.currentTime, src0 = srcOf(v), n = 0;
        busy = true;
        stats.apwN = (stats.apwN || 0) + 1;
        stats.apwAt = hms(Date.now()) + ', Vorrat ' + aheadOf(v).toFixed(1) + ' s' +
          (w.__n1Q.lastFull && Date.now() - w.__n1Q.lastFull < 30000 ? ', Speicher voll' : '');
        (function check() {
          var v2 = n1MainVideo();
          if (!v2 || v2 !== v || srcOf(v2) !== src0) { busy = false; return; }
          if (v2.currentTime > t0 + 0.5) { busy = false; stats.apwOk = (stats.apwOk || 0) + 1; return; }
          if (++n >= 15) { busy = false; stats.apwFail = (stats.apwFail || 0) + 1; try { orig.apply(self, args); } catch (e) {} return; }
          setTimeout(check, 1000);
        })();
      };
    }
    try {
      if (Object.getOwnPropertyDescriptor(Object.prototype, KEY)) return;
      Object.defineProperty(Object.prototype, KEY, {
        configurable: true,
        get: function () { return undefined; },
        set: function (fn) {
          try { delete Object.prototype[KEY]; } catch (e) {}
          Object.defineProperty(this, KEY, { value: typeof fn === 'function' ? wrap(fn) : fn, writable: true, configurable: true, enumerable: true });
          stats.apwHook = true;
        }
      });
    } catch (e) {}
  })();
  w.__n1Atv = function () { stats.atvN = (stats.atvN || 0) + 1; return true; };
  var ATV_MSE_RE = /(\.[\w$]+=function\(\)\{return this\.qa\(\)\.j\.ea\([\w$]+\)&&!this\.videoData\.isLivePlayback&&[^{}]{0,200}?&&!\(this\.qa\(\)\.j\.ea\([\w$]+\)&&\()this\.videoData\.musicVideoType==="MUSIC_VIDEO_TYPE_ATV"\|\|/;
  function patchAtvMse(js) {
    var t = 'this.videoData.musicVideoType==="MUSIC_VIDEO_TYPE_ATV"';
    return swapOne(js, t + '||', ATV_MSE_RE, 450, 80, function (all, head) {
      return head + '(' + t + '&&!(window.__n1Atv&&window.__n1Atv()))||';
    });
  }
  function n1Names(js) {
    var R = {}, m;
    if (!(m = near(js, ',a.length===0&&(a=', /([\w$]+)\(([\w$]+)\.gd\)&&!\2\.ka\?\2=\[\]:\(a=([\w$]+)\(\2\),a\.length===0&&\(a=\2\.K\),\2=([\w$]+)\(\2,a\)\);b\.([\w$]+)=\2;/, 160, 160))) return null;
    R.JW = m[1]; R.X = m[2]; R.Z1a = m[3]; R.OZ = m[4]; R.field = m[5]; R.anchor = m[0];
    var at = R.at = m.at, before = js.slice(Math.max(0, at - 400), at);
    var u = before.match(new RegExp('\\b' + R.X.replace(/\$/g, '\\$') + '=this\\.([\\w$]+);[^;]*$'));
    if (!u) return null; R.Ud = u[1];
    if (!(m = near(js, 'var b={},c=a.N,d=a.la', /var b=\{\},c=a\.N,d=a\.la,e=a\.([\w$]+),f=c\.getVideoData\(\)/, 0, 120))) return null; R.Mb = m[1];
    if (!(m = near(js, '(e,!t)}var v=', /b\.[\w$]+=([\w$]+)\(e,!t\)\}var v=/, 60, 40))) return null; R.bU = m[1];
    if (!(m = near(js, '==="9"||a.', /function ([\w$]+)\(a\)\{return a\.([\w$]+)==="9"\|\|a\.\2==="\("\|\|a\.\2==="9h"\|\|a\.\2==="\(h"\}/, 60, 120))) return null; R.NH = m[1]; R.Ja = m[2];
    if (!(m = near(js, '().isInline()', /a\.N\.([\w$]+)\(\)\.isInline\(\)/, 40, 40))) return null; R.Ql = m[1];
    if (!(m = near(js, 'getVideoLoadedFraction=function(){if(', /getVideoLoadedFraction=function\(\)\{if\([\w$]+\(this\.getVideoData\(\)\)\)return 1;var a=this\.N\.([\w$]+)\(\);/, 0, 180))) return null; R.Cb = m[1];
    if (!(m = near(js, '(a);this.videoData.', /this\.[\w$]+\(a\);this\.videoData\.([\w$]+)=a;if\(this\.[\w$]+&&b\)\{b=this\./, 40, 120))) return null; R.Dg = m[1];
    if (!(m = near(js, '.videoId;', /if\(!([\w$]+)\.([\w$]+)\(\)\)\{var ([\w$]+)=\1\.videoId;/, 90, 40))) return null; R.gb = m[2];
    if (!(m = near(js, 'A=f.', /A=f\.([\w$]+)\(\)\|\|[\w$]+\(f\),/, 0, 60))) return null; R.be = m[1];
    if (!(m = near(js, 'this.N=a;this.schedule=b;this.policy=c;', /this\.N=a;this\.schedule=b;this\.policy=c;this\.[\w$]+=d;this\.[\w$]+=l;this\.[\w$]+=m;this\.([\w$]+)=this\.za=null;/, 0, 260))) return null; R.yb = m[1];
    if (!(m = near(js, '"quotaExceeded"', /function [\w$]+\(a\)\{(?:if\(window\.__n1Q&&window\.__n1Q\(\)\)return!1;)?return a\.([\w$]+)\?a\.[\w$]+\?!0:\(a\.[\w$]+=!0,a\.N\.seekTo\(a\.getCurrentTime\(\),\{[\w$]+:"quotaExceeded"/, 300, 60))) return null; R.OB = m[1];
    if (!(m = near(js, '()>=5&&(k=', /a\.mediaElement\.([\w$]+)\(\)>=5&&\(k=/, 60, 40))) return null; R.wc = m[1];
    if (!(m = near(js, 'this.id=a;this.mimeType=b;c.', /this\.id=a;this\.mimeType=b;c\.([\w$]+)>0\|\|\(c\.\1=16E3\)/, 0, 120))) return null; R.xb = m[1];
    return R;
  }
  // n1Need: Bedarf in Byte/s. YouTube meldet nur die Spitzenrate; mit Dateigroesse und Dauer zaehlt
  // der Durchschnitt + 25 %, mindestens die halbe und hoechstens die ganze Spitzenrate.
  var AF_TPL =
    "function n1Need(f){\n" +
    "  var a=f.contentLength/(f.approxDurationMs/1000);\n" +
    "  return a>0&&isFinite(a)?Math.min(f.@xb,Math.max(a*1.25,f.@xb*.5)):f.@xb;\n" +
    "}\n" +
    "function n1AutoFormats(s,original){\n" +
    "  var state=s._n1AutoUhd,peek=s._n1Peek,begin;\n" +
    "  function release(){if(state) state.off=true;return original;}\n" +
    "  function dip(){if(state&&!state.low){state.low=true;if(++state.dips>5) state.off=true;}return original;}\n" +
    "  try {\n" +
    "    var p=s.N,u=s.@Ud,d=s.videoData,l=s.loader,id=d.videoId;\n" +
    "    if(!id) return original;\n" +
    "    if(state&&state.id!==id) state=s._n1AutoUhd=null;\n" +
    "    if(state&&state.off) return original;\n" +
    "    begin=s._n1Start;if(begin&&begin.id!==id) begin=s._n1Start=null;\n" +
    "    if(!original||!@JW(u.gd)||!u.B||u.B.isLocked()||u.isAudioOnly||(d.@Dg&&(d.@Dg.B||d.@Dg.j))||\n" +
    "       p.getPreferredQuality()!==\"auto\") return original;\n" +
    "    var tapped=u.ka&&u.B.reason===\"m\"&&!u.B.j&&!u.B.B&&original.length>1;\n" +
    "    if((u.ka||original.length)&&!tapped) return original;\n" +
    "    if(d.isAd()||d.isLivePlayback||d.@gb()||d.@be()||p.@Ql().isInline()||\n" +
    "       l.@yb||l.isSuspended||l.@OB||p.getPlaybackRate()!==1) return original;\n" +
    "    var now=Date.now(),quota=window.__n1Q&&window.__n1Q.lastBad;\n" +
    "    if(quota&&now-quota<30000) return dip();\n" +
    "    var el=p.@Cb(),ahead=el?el.@wc():0,seek=!!(el&&el.isSeeking())||l.isSeeking();\n" +
    "    if(!(ahead>=0)) ahead=0;\n" +
    "    var start=!peek&&!tapped&&!(state&&state.low)&&(seek||(!state&&ahead<4));\n" +
    "    if(!start&&(!el||(el.isPaused()&&!state)||seek||!isFinite(ahead))) return original;\n" +
    "    if(start&&begin&&begin.n>=6) return original;\n" +
    "    if(begin&&!seek&&ahead>=4) begin.n=0;\n" +
    "    var cur=d.C&&d.C.video?d.C:u.D&&u.D.info,v=cur&&cur.video;\n" +
    "    if(!v&&!start) return original;\n" +
    "    if(v&&((cur.@Ja!==\"9\"&&cur.@Ja!==\"9h\")||cur.isEncrypted()||!(v.fps>0&&v.fps<=60))) return original;\n" +
    "    var speed=@bU(s.@Mb,false);\n" +
    "    if(start&&(!v||seek)&&window.__n1Spd) speed=Math.max(speed||0,window.__n1Spd()*.8);\n" +
    "    if(!(speed>0&&isFinite(speed))) return original;\n" +
    "    var formats=@Z1a(u),choice=null,best=null,i,f,t,b,fps=v?v.fps:0,hdr=!!v&&v.isHdr();\n" +
    "    if(!v) for(i=0;i<formats.length;i++){\n" +
    "      f=formats[i];t=f.video;if(!t) continue;\n" +
    "      if(t.isHdr()) return original;\n" +
    "      if(f.@Ja===\"9\"&&t.qualityOrdinal>=1080&&t.fps<=60&&t.fps>fps) fps=t.fps;\n" +
    "    }\n" +
    "    var max=Math.min(fps>32||hdr?1440:2160,u.B.j||2160);\n" +
    "    if(!state&&!start&&!begin&&!(v.qualityOrdinal<max)) return original;\n" +
    "    if(state&&!start){\n" +
    "      var got=u.D&&u.D.info&&u.D.info.video&&u.D.info.video.qualityOrdinal===state.q;\n" +
    "      if(got) state.requests=0;\n" +
    "      else if(state.requests>=8) return release();\n" +
    "    }\n" +
    "    for(i=0;i<formats.length;i++){\n" +
    "      f=formats[i];t=f.video;\n" +
    "      if(!t||!(t.qualityOrdinal>=1080&&t.qualityOrdinal<=max)||!(t.width>=t.height)||!(t.fps>0&&t.fps<=60)||(t.fps>32)!==(fps>32)||\n" +
    "         !@NH(f)||f.@Ja!==(v?cur.@Ja:\"9\")||(v&&f.containerType!==cur.containerType)||t.isHdr()!==hdr||f.isEncrypted()||!(f.@xb>16000)) continue;\n" +
    "      b=best&&best.video.qualityOrdinal;\n" +
    "      if(!best||t.qualityOrdinal>b||(t.qualityOrdinal===b&&f.@xb<best.@xb)) best=f;\n" +
    "      if(speed<n1Need(f)*(start?1.5:state&&!state.low&&f.id===state.fid?1.12:1.35)) continue;\n" +
    "      b=choice&&choice.video.qualityOrdinal;\n" +
    "      if(!choice||t.qualityOrdinal>b||(t.qualityOrdinal===b&&f.@xb<choice.@xb)) choice=f;\n" +
    "    }\n" +
    "    if(!best) return original;\n" +
    "    if(!choice) return start?original:dip();\n" +
    "    var ratio=speed/n1Need(choice);\n" +
    "    if(!start){\n" +
    "      window.__n1AF&&window.__n1AF(speed,n1Need(best),best.video.qualityOrdinal);\n" +
    "      if(!(ahead>=(state?(state.low?(ratio>=1.5?5:10):(ratio>=1.5?2:5)):(ratio>=1.5?4:10)))){if(state) state.low=true;return original;}\n" +
    "    }\n" +
    "    var q=!start&&el.getVideoPlaybackQuality&&el.getVideoPlaybackQuality(),total,drops,record=false;\n" +
    "    if(q&&q.totalVideoFrames>=0&&q.droppedVideoFrames>=0){\n" +
    "      total=q.totalVideoFrames;drops=q.droppedVideoFrames;\n" +
    "      if(state&&state.frames>=0&&total>=state.frames&&drops>=state.drops){total-=state.frames;drops-=state.drops;}\n" +
    "      if(total>=120&&drops>=4&&drops>total*.02) return release();\n" +
    "      record=!state||total>=120||q.totalVideoFrames<state.frames;\n" +
    "    }\n" +
    "    var result=@OZ(u,[choice]);\n" +
    "    if(!result||result.length!==1||!(result[0].itag>0)) return start?original:release();\n" +
    "    if(tapped){\n" +
    "      for(i=0;i<original.length;i++) if(original[i].itag===result[0].itag&&original[i].xtags===result[0].xtags) break;\n" +
    "      if(i===original.length) return release();\n" +
    "    }\n" +
    "    if(start){\n" +
    "      s._n1Start={id:id,n:(begin?begin.n:0)+1};\n" +
    "      window.__n1St&&window.__n1St(choice.video.qualityOrdinal);\n" +
    "      return result;\n" +
    "    }\n" +
    "    if(!state) state=s._n1AutoUhd={id:id,fid:choice.id,requests:0,dips:0};\n" +
    "    if(state.fid!==choice.id){state.fid=choice.id;state.requests=0;}\n" +
    "    state.q=choice.video.qualityOrdinal;\n" +
    "    if(record){state.frames=q.totalVideoFrames;state.drops=q.droppedVideoFrames;}\n" +
    "    state.low=false;if(!peek) state.requests++;\n" +
    "    state.ja=cur.@Ja;state.keep=ratio>=3?3000:ratio>=1.5?5000:8000;\n" +
    "    if(!peek) window.__n1AF4&&window.__n1AF4(state.q);\n" +
    "    return result;\n" +
    "  }catch(ignore){return release();}\n" +
    "}\n";
  // Zuletzt gemessenes Tempo (Byte/s, max. 1 Tag alt), damit schon die erste Anfrage hoch einsteigen kann
  var spd = null, spdSaved = 0;
  try { spd = JSON.parse(localStorage.getItem('n1tro-speed') || 'null'); } catch (e) {}
  w.__n1Spd = function () { return spd && spd.v > 0 && Date.now() - spd.t < 864e5 ? spd.v : 0; };
  w.__n1St = function (q) { stats.st = (stats.st || 0) + 1; stats.stQ = q; };
  w.__n1AF = function (speed, rate, q) {
    stats.afSpeed = speed; stats.afRate = rate; stats.afBest = q;
    var t = Date.now();
    spd = { v: speed, t: t };
    if (t - spdSaved > 30000) { spdSaved = t; try { localStorage.setItem('n1tro-speed', JSON.stringify(spd)); } catch (e) {} }
  };
  w.__n1AF4 = function (q) { stats.af4 = (stats.af4 || 0) + 1; stats.afQ = q; };
  var foundNames = null;
  function patchAutoFormats(js) {
    if (js.indexOf('n1AutoFormats') >= 0) return null;
    var R = foundNames = n1Names(js);
    if (!R) return null;
    var helper = AF_TPL.replace(/@([A-Za-z0-9]+)/g, function (all, k) { return R[k] || all; });
    if (/@[A-Za-z]/.test(helper.replace(/"[^"]*"/g, ''))) return null;
    var at = R.at;
    var from = Math.max(0, at - 20000), part = js.slice(from, at), stmt = -1, mm;
    var re = /h\.[\w$]+=function\(a\)\{var b=[\w$]+\(this\.loader\)&&a&&a\.[\w$]+!==void 0/g;
    while ((mm = re.exec(part))) stmt = from + mm.index;
    if (stmt < 0) return null;
    stmt -= 1;
    var newAnchor = R.anchor.replace('b.' + R.field + '=' + R.X + ';', 'b.' + R.field + '=n1AutoFormats(this,' + R.X + ');');
    return js.slice(0, stmt + 1) + helper + js.slice(stmt + 1, at) + newAnchor + js.slice(at + R.anchor.length);
  }
  // n1SwapGate entscheidet selbst (alle 0,4 s), statt auf die naechste Anfrage des Players zu warten.
  // Schneller hochschalten: Was hinter den naechsten 3-8 s noch in niedrigerer Qualitaet im Puffer liegt,
  // wird dem Server als fehlend gemeldet und in hoher Qualitaet nachgeladen. Der alte Vorrat bleibt
  // liegen, bis er ueberschrieben wird - geht das Nachladen schief, laeuft er einfach weiter.
  var SW_TPL =
    "function n1Swap(s,list){\n" +
    "  try {\n" +
    "    var st=s._n1AutoUhd,l=s.loader;\n" +
    "    if(!st||st.off||st.low||st.noSwap||!(st.keep>0)||!list||!list.length||st.id!==s.videoData.videoId||\n" +
    "       l.isSeeking()||l.isSuspended||s.N.getPlaybackRate()!==1) return list;\n" +
    "    var off=l.@Gb()||0,add=s.videoTrack.@tl.@sq,cut=(l.getCurrentTime()+off)*1000+st.keep,out=[],hit=false,i,r,f,v,k,c,p;\n" +
    "    if(!(cut>0&&isFinite(cut)&&add>=0)) return list;\n" +
    "    for(i=0;i<list.length;i++){\n" +
    "      r=list[i];f=s.@ya.@map.get(@key(r.formatId));v=f&&f.info&&f.info.video;\n" +
    "      if(!v||v.qualityOrdinal>=st.q||r.startTimeMs+r.durationMs<=cut){out.push(r);continue;}\n" +
    "      if(f.info.@Ja!==st.ja) return list;\n" +
    "      if(r.startTimeMs>=cut){hit=true;continue;}\n" +
    "      k=f.index.@at(cut/1000-off);\n" +
    "      if(f.index.@at((r.startTimeMs+r.durationMs)/1000-off-.05)+add!==r.@to) return list;\n" +
    "      if(!(k+add>=r.@from&&k+add<r.@to)){out.push(r);continue;}\n" +
    "      c={};for(p in r) if(Object.prototype.hasOwnProperty.call(r,p)) c[p]=r[p];\n" +
    "      c.@to=k+add;c.durationMs=(f.index.@end(k)+off)*1000-r.startTimeMs;\n" +
    "      if(!(c.durationMs>0&&c.durationMs<r.durationMs)) return list;\n" +
    "      out.push(c);hit=true;\n" +
    "    }\n" +
    "    return hit?out:list;\n" +
    "  }catch(ignore){return list;}\n" +
    "}\n" +
    "function n1SwapReq(s,b){\n" +
    "  try {\n" +
    "    var st=s._n1AutoUhd,old=b.@Sb,now=n1Swap(s,old),raw,i,f,v,front=0;\n" +
    "    if(!st) return;\n" +
    "    raw=@CZraw(s,s.videoTrack).@Sb;\n" +
    "    if(n1Swap(s,raw)===raw){st.tries=0;return;}\n" +
    "    for(i=0;i<raw.length;i++){\n" +
    "      f=s.@ya.@map.get(@key(raw[i].formatId));v=f&&f.info&&f.info.video;\n" +
    "      if(v&&v.qualityOrdinal>=st.q) front=Math.max(front,raw[i].startTimeMs+raw[i].durationMs);\n" +
    "    }\n" +
    "    if(front>(st.front||0)+500){st.front=front;st.tries=0;}\n" +
    "    st.tries=(st.tries||0)+1;\n" +
    "    if(st.tries>4){st.noSwap=true;window.__n1Sw&&window.__n1Sw(-1);return;}\n" +
    "    if(st.swq!==st.q){st.swq=st.q;st.swaps=(st.swaps||0)+1;if(st.swaps>4){st.noSwap=true;return;}window.__n1Sw&&window.__n1Sw(st.keep);}\n" +
    "    b.@Sb=now;\n" +
    "    b.@yk=b.@yk.filter(function(x){var g=s.@ya.@map.get(@key(x.formatId)),u=g&&g.info&&g.info.video;return !u||u.qualityOrdinal>=st.q;});\n" +
    "  }catch(ignore){}\n" +
    "}\n" +
    "function n1SwapGate(s,t,ahead){\n" +
    "  try{var n=Date.now();if(!s._n1AutoUhd&&!(n-s._n1PeekT<400)){s._n1PeekT=n;s._n1Peek=true;try{n1AutoFormats(s,[]);}finally{s._n1Peek=false;}}}catch(ignore){}\n" +
    "  try{var raw=@CZraw(s,s.videoTrack).@Sb,l=n1Swap(s,raw);return l===raw?ahead:Math.min(ahead,@GZ(l,t));}catch(ignore){return ahead;}\n" +
    "}\n" +
    "function @CZ(a,b){var r=@CZraw(a,b),l;if(b!==a.videoTrack) return r;l=n1Swap(a,r.@Sb);return l===r.@Sb?r:{@Sb:l,@yk:r.@yk};}\n";
  w.__n1Sw = function (keep) { if (keep < 0) stats.swBad = (stats.swBad || 0) + 1; else { stats.sw = (stats.sw || 0) + 1; stats.swKeep = keep; } };
  function patchSwap(js) {
    if (js.indexOf('n1SwapReq') >= 0) return null;
    var R = foundNames, h, m;
    foundNames = null;
    if (!R) return null;
    h = near(js, '=a.loader.isSeeking();var c={', /function ([\w$]+)\(a,b\)\{[\w$]+\(a\);a\.loader\.([\w$]+)\(\);a=a\.loader\.isSeeking\(\);var c=\{([\w$]+):\[\],([\w$]+):\[\]\},d,e;return\(e=\(d=b\.([\w$]+)\)==null\?void 0:d\.[\w$]+\(a\)\)!=null\?e:c\}/, 120, 160, true);
    if (h.length !== 1) return null;
    var cz = h[0]; R.CZ = cz[1]; R.CZraw = 'n1Raw'; R.Gb = cz[2]; R.Sb = cz[3]; R.yk = cz[4]; R.tl = cz[5];
    var S = R.Sb.replace(/\$/g, '\\$&');
    m = near(js, 'pEvict:"1"', new RegExp('=a\\.([\\w$]+)\\.([\\w$]+)\\.get\\(([\\w$]+)\\(a\\.' + S + '\\[g\\]\\.formatId\\)\\),v=Math\\.max\\(m,k\\);k=t\\.index\\.([\\w$]+)\\(v\\+a\\.j/1E3\\);m=t\\.index\\.getStartTime\\(k\\);var y=k\\+ \\+\\(Math\\.abs\\(m-\\s*v\\)>a\\.j/1E3\\);v=y\\+a\\.([\\w$]+);'), 420, 20);
    if (!m) return null;
    R.ya = m[1]; R.map = m[2]; R.key = m[3]; R.at = m[4]; R.sq = m[5];
    m = near(js, 'pEvict:"1"', /v=t\.index\.([\w$]+)\(m\);m-=[\s\S]{0,60}?k=m\+a\.[\w$]+;t=t\.index\.\1\(m\)\*1E3;q\.([\w$]+)=k;q\.durationMs=t-q\.startTimeMs;q\.([\w$]+)<=q\.\2&&e\.push\(q\)/, 0, 900);
    if (!m) return null;
    R.end = m[1]; R.to = m[2]; R.from = m[3];
    var gate = near(js, '}else e=d,a=c;return{', new RegExp('=([\\w$]+)\\(a\\.[\\w$]+\\.' + S + ',b\\);a=\\1\\(a\\.[\\w$]+\\.' + S + ',b\\)\\}else e=d,a=c;return\\{'), 80, 30, true);
    if (gate.length !== 1) return null;
    R.GZ = gate[0][1];
    var req = near(js, '=n1AutoFormats(this,', /b\.[\w$]+=n1AutoFormats\(this,[\w$]+\);/, 20, 60, true);
    if (req.length !== 1 || js.slice(Math.max(0, req[0].at - 2500), req[0].at).indexOf(',' + R.Sb + ':e,' + R.yk + ':g,') < 0) return null;
    var helper = SW_TPL.replace(/@([A-Za-z0-9]+)/g, function (all, k) { return R[k] || all; });
    if (/@[A-Za-z]/.test(helper)) return null;
    var edits = [
      [cz.at, cz[0], function () { return cz[0].replace('function ' + cz[1] + '(', function () { return 'function n1Raw('; }) + '\n' + helper; }],
      [gate[0].at, gate[0][0], function () { return gate[0][0].replace('a=c;return{', 'a=n1SwapGate(a,b,c);return{'); }],
      [req[0].at, req[0][0], function () { return req[0][0] + 'n1SwapReq(this,b);'; }]
    ].sort(function (a, b) { return b[0] - a[0]; });
    for (var i = 0; i < edits.length; i++) js = js.slice(0, edits[i][0]) + edits[i][2]() + js.slice(edits[i][0] + edits[i][1].length);
    return js;
  }
  // Player auf fliessendes Laden stellen; SABR bleibt dabei genauso erlaubt wie ohne
  function patchStream(js) {
    var V = '"html5_enable_sabr_vod_streaming_xhr"', VN = '"html5_enable_sabr_vod_non_streaming_xhr"';
    var out = swapOne(js, '!window.ReadableStream||!window.AbortController', /=([\w$]+\(\)\?!0:!\(typeof window\.fetch!=="function"\|\|!window\.ReadableStream\|\|!window\.AbortController)/, 80, 60, function (all, rest) {
      return '=window.__n1Stream?!0:' + rest;
    });
    out = out && swapOne(out, 'a.L(' + V + ')', /a\.L\("html5_enable_sabr_vod_streaming_xhr"\)/, 0, 60, function (all) { return '(' + all + '||a.L(' + VN + '))'; });
    return out && swapOne(out, '"html5_enable_sabr_live_non_streaming_xhr"', /&&![\w$]+&&(a\.L\("html5_enable_sabr_live_non_streaming_xhr"\))/, 30, 60, function (all, l) { return '&&' + l; });
  }
  var PERF_OLD = '.L("html5_disable_performance_downgrade")';
  function patchPerf(js) {
    var i = js.indexOf(PERF_OLD);
    if (i < 0 || js.indexOf(PERF_OLD, i + 1) !== -1) return null;
    return js.slice(0, i) + PERF_OLD + '||!0' + js.slice(i + PERF_OLD.length);
  }
  function patchPlayerJs(js) {
    var out = js, r;
    lastPatch = { buf: false, loud: false, quota: false, perf: false };
    if (STREAM) {
      r = patchStream(out);
      if (r) out = r;
      w.__n1Stream = !!r;
      stats.sm = r ? 'an' : 'Stelle nicht gefunden';
    }
    if ((r = patchPerf(out))) { out = r; lastPatch.perf = true; }
    stats.perfP = lastPatch.perf ? 'aus' : 'Stelle nicht gefunden';
    if (BUF_BYTES && (r = patchBuf(out))) { out = r; lastPatch.buf = true; }
    if (LOUD_OFF && (r = patchLoud(out))) { out = r; lastPatch.loud = true; }
    if ((r = patchQuota(out))) { out = r; lastPatch.quota = true; }
    if ((r = patchViewport(out))) { out = r; lastPatch.autoSize = true; }
    if ((r = patchAudioOnly(out))) { out = r; lastPatch.audioOnly = true; }
    if (lastPatch.audioOnly && (r = patchAtvMse(out))) { out = r; lastPatch.atvMse = true; }
    stats.aoP = lastPatch.audioOnly ? 'als Video' + (lastPatch.atvMse ? ' (Speicher wie Video)' : '') : 'Stelle nicht gefunden';
    if (lastPatch.autoSize && lastPatch.quota && (r = patchAutoFormats(out))) { out = r; lastPatch.autoFormats = true; }
    if (lastPatch.autoFormats && (r = patchSwap(out))) { out = r; lastPatch.swap = true; }
    stats.swapP = lastPatch.swap ? 'an' : 'Stelle nicht gefunden';
    stats.autoP = lastPatch.autoSize ? (lastPatch.autoFormats ? 'bis 4K' : 'Fenster 4K') : 'Stelle nicht gefunden';
    stats.quotaP = lastPatch.quota ? 'abwarten' : 'Stelle nicht gefunden';
    return (lastPatch.buf || lastPatch.loud || lastPatch.quota || lastPatch.perf || lastPatch.autoSize || lastPatch.audioOnly) ? out : null;
  }
  w.__n1troPatchPlayerJs = patchPlayerJs;
  function loadPatchedPlayer(el, url, set) {
    var done = false;
    if (BUF_BYTES) stats.buf = 'laedt';
    if (LOUD_OFF) stats.loudP = 'laedt';
    function plain(why) {
      if (done) return;
      w.__n1Stream = false;
      done = true;
      if (BUF_BYTES) stats.buf = why + ' -> Standard';
      if (LOUD_OFF) stats.loudP = why + ' -> Sperre';
      set.call(el, url);
    }
    var timer = setTimeout(function () { plain('Zeitlimit'); }, 15000);
    var x = new FX();
    x.open('GET', url, true);
    x.onload = function () {
      clearTimeout(timer);
      if (done) return;
      var js = x.status >= 200 && x.status < 300 ? x.responseText : '';
      x.response = x.responseText = '';
      var out = js ? patchPlayerJs(js) : null, lp = lastPatch;
      js = null;
      if (!out) { plain(x.status >= 200 && x.status < 300 ? 'Stelle nicht gefunden' : 'Ladefehler ' + x.status); return; }
      var blobUrl;
      try { blobUrl = URL.createObjectURL(new Blob([out], { type: 'text/javascript' })); } catch (e) { plain('Blob-Fehler'); return; }
      out = null;
      done = true;
      el.addEventListener('load', function () {
        if (BUF_BYTES) stats.buf = lp.buf ? Math.round(BUF_BYTES / 1048576) + ' MB aktiv' : 'Stelle nicht gefunden -> Standard';
        if (LOUD_OFF) { loudPatched = lp.loud; stats.loudP = lp.loud ? 'Player 100 %' : 'Stelle nicht gefunden -> Sperre'; }
        setTimeout(function () { try { URL.revokeObjectURL(blobUrl); } catch (e) {} }, 1000);
      }, false);
      el.addEventListener('error', function () { if (BUF_BYTES) stats.buf = 'Startfehler'; if (LOUD_OFF) stats.loudP = 'Startfehler'; }, false);
      set.call(el, blobUrl);
    };
    x.onerror = x.ontimeout = function () { clearTimeout(timer); plain('Ladefehler'); };
    x.send();
  }
  var scriptSrcSet = null;
  (function hookScript() {
    var S = w.HTMLScriptElement;
    var desc = S && Object.getOwnPropertyDescriptor(S.prototype, 'src');
    if (!desc || !desc.set) return;
    scriptSrcSet = desc.set;
    Object.defineProperty(S.prototype, 'src', {
      configurable: true, enumerable: desc.enumerable, get: desc.get,
      set: function (v) {
        var m = typeof v === 'string' ? mapUrl(v, false) : v;
        if (PATCH_PLAYER && typeof m === 'string' && PLAYER_JS.test(m)) { loadPatchedPlayer(this, m, desc.set); return; }
        desc.set.call(this, m);
      }
    });
  })();
  hookProp(w.HTMLImageElement, 'src', imgMap);
  if (LOUD_OFF && w.HTMLMediaElement) {
    (function () {
      var P = w.HTMLMediaElement.prototype, vd = Object.getOwnPropertyDescriptor(P, 'volume');
      if (!vd || !vd.set) return;
      Object.defineProperty(P, 'volume', {
        configurable: true, enumerable: vd.enumerable, get: vd.get,
        set: function (v) {
          if (!loudPatched && typeof v === 'number' && v > 0 && v < 1) { v = 1; stats.loudLock = (stats.loudLock || 0) + 1; }
          vd.set.call(this, v);
        }
      });
    })();
  }
  // N1TR0: Notnagel fuer grosse Video-Pakete. Normal geht jedes Paket am Stueck in den Puffer. Nur wenn
  // es nicht hineinpasst UND der Vorrat unter LOW Sekunden faellt, wird es in Stuecken nachgelegt, statt
  // zu warten, bis der Puffer fast leer ist. Fuer den Player sieht es wie ein einziges appendBuffer aus.
  var lastKey = 0;
  w.addEventListener('keydown', function () { lastKey = Date.now(); }, true);
  stats.pkMax = 0; stats.pkN = 0; stats.pkWait = 0; stats.pkWaitMax = 0; stats.pkGive = 0; stats.pk = 'aus';
  (function () {
    var SLICE = 1024 * 1024, MIN = 1536 * 1024, RETRY = 300, STUCK = 8000, LOW = 6;
    var SB = w.SourceBuffer && w.SourceBuffer.prototype, MP = w.MediaSource && w.MediaSource.prototype;
    var ud = SB && Object.getOwnPropertyDescriptor(SB, 'updating');
    if (!SB || !MP || !ud || !ud.get || !ud.configurable) return;
    var oAppend = SB.appendBuffer, oAbort = SB.abort, oRemove = SB.remove, oAdd = MP.addSourceBuffer;
    function ahead() { var v = n1MainVideo(); return v ? aheadOf(v) : 0; }
    // Genug Vorrat (oder es wird gerade gescrollt und reicht noch): nichts tun, nur spaeter nachsehen
    function calm() { var a = ahead(); return a > LOW || (a > 3 && Date.now() - lastKey < 400); }
    function busy(sb) { return ud.get.call(sb); }
    function fire(sb, type) { var ev = d.createEvent('Event'); ev.initEvent(type, false, false); sb.dispatchEvent(ev); }
    function isQuota(e) { return !!e && (e.name === 'QuotaExceededError' || e.code === 22); }
    function endWait(p) {
      if (!p.waitAt) return;
      stats.pkWaitMax = Math.max(stats.pkWaitMax, Date.now() - p.waitAt);
      p.waitAt = 0;
    }
    function stuck(p) {
      var v = n1MainVideo(), t = v ? v.currentTime : -1, now = Date.now();
      if (t !== p.t || (v && v.paused)) { p.t = t; p.tAt = now; }
      return now - p.tAt > STUCK;
    }
    function step(sb, p) {
      p.timer = 0;
      if (sb.__n1p !== p) return;
      if (!p.waitAt && calm()) { p.timer = setTimeout(function () { step(sb, p); }, 250); return; }
      try {
        oAppend.call(sb, p.data.subarray(p.pos, p.pos + SLICE));
        p.pos += SLICE; p.fly = true; lastBig = Date.now();
        endWait(p);
      } catch (e) {
        if (isQuota(e)) {
          if (!p.waitAt) { p.waitAt = p.tAt = Date.now(); p.t = -2; stats.pkWait++; }
          if (!stuck(p)) { p.timer = setTimeout(function () { step(sb, p); }, RETRY); return; }
        }
        endWait(p);
        stats.pkGive++;
        sb.__n1p = null;
        fire(sb, 'updateend');
      }
    }
    // Vor allen Listenern des Players angemeldet, damit Zwischen-Ereignisse nicht bei ihm ankommen
    function watch(sb) {
      sb.__n1w = true;
      sb.addEventListener('updatestart', function (e) {
        var p = sb.__n1p; if (!p) return;
        if (p.begun) e.stopImmediatePropagation(); else p.begun = true;
      });
      sb.addEventListener('update', function (e) {
        var p = sb.__n1p; if (p && p.pos < p.data.length) e.stopImmediatePropagation();
      });
      sb.addEventListener('error', function () { sb.__n1p = null; });
      sb.addEventListener('updateend', function (e) {
        var p = sb.__n1p; if (!p) return;
        if (busy(sb)) { e.stopImmediatePropagation(); return; }
        p.fly = false;
        if (p.pos >= p.data.length) { sb.__n1p = null; return; }
        e.stopImmediatePropagation();
        step(sb, p);
      });
    }
    MP.addSourceBuffer = function () {
      var sb = oAdd.apply(this, arguments);
      try { if (!sb.__n1w) watch(sb); } catch (e) {}
      return sb;
    };
    SB.appendBuffer = function (data) {
      var n = (data && data.byteLength) || 0;
      if (n > stats.pkMax) stats.pkMax = n;
      if (this.__n1p) throw new DOMException('SourceBuffer is updating', 'InvalidStateError');
      try { var r0 = oAppend.call(this, data); if (n > 1048576) lastBig = Date.now(); return r0; }
      catch (e) { if (isQuota(e)) lastFull = Date.now(); if (!isQuota(e) || !this.__n1w || n <= MIN || calm()) throw e; }
      var u = data.buffer ? new Uint8Array(data.buffer, data.byteOffset, n) : new Uint8Array(data);
      // Passt schon das erste Stueck nicht, kommt der Fehler wie gewohnt beim Player an
      oAppend.call(this, u.subarray(0, SLICE));
      this.__n1p = { data: u, pos: SLICE, fly: true, begun: false, timer: 0, waitAt: 0, t: -2, tAt: 0 };
      stats.pkN++;
    };
    SB.abort = function () {
      var p = this.__n1p;
      this.__n1p = null;
      if (p && p.timer) { clearTimeout(p.timer); endWait(p); }
      var r = oAbort.apply(this, arguments);
      if (p && !p.fly) { fire(this, 'abort'); fire(this, 'updateend'); }
      return r;
    };
    SB.remove = function () {
      if (this.__n1p) throw new DOMException('SourceBuffer is updating', 'InvalidStateError');
      return oRemove.apply(this, arguments);
    };
    Object.defineProperty(SB, 'updating', {
      configurable: true, enumerable: ud.enumerable,
      get: function () { return !!this.__n1p || busy(this); }
    });
    stats.pk = 'an';
  })();
  w.__n1troStats = stats;
  // N1TR0: ausgelassene Bilder zaehlen, getrennt danach, was gerade laeuft
  var fr = { src: '', t: -1, d: 0, c: null, run: 0, best: 0 }, lastBig = 0, lastFull = 0;
  // Wie der YouTube-Player: aeltere TV-Browser kennen nur die webkit-Zaehler
  function frameCount(v) {
    if (typeof v.getVideoPlaybackQuality === 'function') return v.getVideoPlaybackQuality();
    if (typeof v.webkitDecodedFrameCount !== 'number') return null;
    return { totalVideoFrames: v.webkitDecodedFrameCount, droppedVideoFrames: v.webkitDroppedFrameCount || 0 };
  }
  function frameTick() {
    var v = n1MainVideo(), q = v && frameCount(v);
    if (!q) { if (v) fr.none = true; return; }
    var id = (v.currentSrc || v.src) + '|' + v.videoWidth, t = q.totalVideoFrames, dr = q.droppedVideoFrames, now = Date.now();
    if (id !== fr.src) { fr.src = id; fr.t = -1; fr.run = fr.best = 0; fr.c = { ruhig: [0, 0], laden: [0, 0], paket: [0, 0], voll: [0, 0], taste: [0, 0] }; }
    if (fr.t >= 0 && t > fr.t && dr >= fr.d && !v.paused && !v.seeking) {
      var c = fr.c[now - lastKey < 6000 ? 'taste' : now - lastBig < 1500 ? 'paket' : now - lastFull < 1000 ? 'voll' : mediaActive > 0 ? 'laden' : 'ruhig'];
      c[0] += t - fr.t; c[1] += dr - fr.d;
      if (dr > fr.d) fr.run = now; else if (!fr.run) fr.run = now;
      fr.best = Math.max(fr.best, now - fr.run);
    }
    fr.t = t; fr.d = dr;
  }
  function frText() {
    if (!fr.c) return fr.none ? 'Browser liefert keine Zahlen' : '-';
    return ['ruhig', 'laden', 'paket', 'voll', 'taste'].map(function (k) {
      var c = fr.c[k];
      return k + ' ' + (c[0] ? (c[1] / c[0] * 100).toFixed(1) + '% (' + c[1] + '/' + c[0] + ')' : '-');
    }).join(' | ') + ' | laengste Zeit ohne ' + Math.round(fr.best / 1000) + ' s';
  }
  if (showInfo) setInterval(frameTick, 500);
  stats.quota = 0; stats.quotaAt = '';
  if (showInfo && w.SourceBuffer && w.SourceBuffer.prototype && typeof w.SourceBuffer.prototype.appendBuffer === 'function') {
    (function () {
      var oAppend = w.SourceBuffer.prototype.appendBuffer;
      w.SourceBuffer.prototype.appendBuffer = function () {
        try { return oAppend.apply(this, arguments); }
        catch (e) {
          if (e && (e.name === 'QuotaExceededError' || e.code === 22)) { stats.quota++; stats.quotaT = Date.now(); stats.quotaAt = hms(stats.quotaT); }
          throw e;
        }
      };
    })();
  }
  stats.perfCap = 'keine';
  (function () {
    var found = [];
    ['yt-player-performance-cap', 'yt-player-performance-cap-active-set'].forEach(function (k) {
      [w.localStorage, w.sessionStorage].forEach(function (st) {
        try {
          var raw = st && st.getItem(k);
          if (!raw) return;
          if (k === 'yt-player-performance-cap') {
            try {
              var o = JSON.parse(raw), dat = o && typeof o.data === 'string' ? JSON.parse(o.data) : (o && o.data) || o;
              for (var key in dat) if (dat.hasOwnProperty(key)) found.push(key + '>' + dat[key]);
            } catch (e) { found.push('?'); }
          }
          st.removeItem(k);
        } catch (e) {}
      });
    });
    if (found.length) stats.perfCap = found.join(',') + ' geloescht';
  })();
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
    var n = (typeof value === 'string' && typeof name === 'string' && (name.length === 3 || name.length === 4)) ? name.toLowerCase() : '';
    if (n === 'src' || n === 'href') {
      var t = this.tagName;
      if (t === 'IMG') value = imgMap(value);
      else if (t === 'LINK' && n === 'href') {
        var m = mapUrl(value, false);
        if (isYtCss(m) && linkSet) { loadCssWithFonts(this, m, linkSet); return; }
        value = m;
      } else if (t === 'SCRIPT' || t === 'IFRAME') {
        value = mapUrl(value, false);
        if (t === 'SCRIPT' && n === 'src' && PATCH_PLAYER && scriptSrcSet && PLAYER_JS.test(value)) { loadPatchedPlayer(this, value, scriptSrcSet); return; }
      }
    }
    return oSetAttr.call(this, name, value);
  };
  function onErr(e) {
    if (stats.errors.length >= 3) return;
    var t = e && e.target;
    if (t && t !== w && t.tagName && /doubleclick\.net|googlesyndication|googleadservices|\/pagead\//.test(String(t.src || t.href || ''))) return;
    if (t && t.tagName === 'VIDEO') return;
    if (t && t !== w && t.tagName) {
      stats.errors.push('Laden fehlgeschlagen: ' + t.tagName + ' ' + String(t.src || t.href || '').replace(/^https?:\/\//, '').slice(0, 60));
    } else {
      stats.errors.push(String((e && e.message) || 'Fehler').slice(0, 100));
    }
  }
  if (showInfo) w.addEventListener('error', onErr, true);
  var vd = { stall: 0, lastSeek: 0, snap: '', stallAt: 0, err: '', loads: 0, freeze: 0, fsnap: '' };
  stats.slow = 0;
  function hms(t) {
    var x = new Date(t);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return p(x.getHours()) + ':' + p(x.getMinutes()) + ':' + p(x.getSeconds());
  }
  function memInfo() {
    var m = w.performance && w.performance.memory;
    if (!m || !m.jsHeapSizeLimit) return 'n/a';
    return Math.round(m.usedJSHeapSize / 1048576) + '/' + Math.round(m.jsHeapSizeLimit / 1048576) + ' MB';
  }
  function aheadOf(v) {
    try {
      var b = v.buffered, t = v.currentTime;
      for (var i = 0; i < b.length; i++) if (b.start(i) <= t + 0.3 && b.end(i) >= t) return Math.max(0, b.end(i) - t);
    } catch (e) {}
    return 0;
  }
  function openInfo() {
    if (!mediaOpen.length) return 'keine Anfrage offen';
    var now = Date.now(), old = 0;
    for (var i = 0; i < mediaOpen.length; i++) old = Math.max(old, now - mediaOpen[i].t0);
    return mediaOpen.length + ' Anfrage offen seit ' + (old / 1000).toFixed(1) + ' s';
  }
  function isVid(e) { return e && e.target && e.target.tagName === 'VIDEO'; }
  if (showInfo) {
    d.addEventListener('seeking', function (e) { if (isVid(e)) vd.lastSeek = Date.now(); }, true);
    d.addEventListener('waiting', function (e) {
      if (!isVid(e)) return;
      var v = e.target;
      if (Date.now() - vd.lastSeek < 2000 || v.currentTime < 1) return;
      vd.stall++; vd.stallAt = Date.now();
      vd.snap = hms(vd.stallAt) + ', ' + openInfo() + ', Vorrat ' + aheadOf(v).toFixed(1) + ' s, JS ' + memInfo();
    }, true);
    d.addEventListener('playing', function (e) {
      if (!isVid(e) || !vd.stallAt) return;
      vd.snap += ', Dauer ' + ((Date.now() - vd.stallAt) / 1000).toFixed(1) + ' s';
      vd.stallAt = 0;
    }, true);
    d.addEventListener('error', function (e) {
      if (!isVid(e) || !e.target.error) return;
      var er = e.target.error;
      vd.err = hms(Date.now()) + ' Code ' + er.code + (er.message ? ' ' + String(er.message).slice(0, 70) : '');
    }, true);
    d.addEventListener('loadstart', function (e) { if (isVid(e)) vd.loads++; }, true);
    var fzT = -1, fzSince = 0, fzOn = false;
    setInterval(function () {
      var vids = d.getElementsByTagName('video'), v = null;
      for (var i = 0; i < vids.length; i++) if (vids[i].readyState > 0 && !vids[i].paused) { v = vids[i]; break; }
      if (!v || v.seeking || v.ended) { fzT = -1; fzOn = false; return; }
      var t = v.currentTime, now = Date.now();
      if (t !== fzT) { fzT = t; fzSince = now; fzOn = false; return; }
      if (!fzOn && now - fzSince >= 1500) {
        fzOn = true; vd.freeze++;
        vd.fsnap = hms(now) + ', Vorrat ' + aheadOf(v).toFixed(1) + ' s, ' + openInfo() +
          (stats.quotaT ? ', Speicher voll vor ' + ((now - stats.quotaT) / 1000).toFixed(0) + ' s' : '');
      }
    }, 500);
  }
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
    var pv = n1MainVideo();
    if (showInfo && pv && pv.readyState > 0 && !pv.paused && !pv.ended) {
      if (box) box.style.display = 'none';
      return;
    }
    if (box) box.style.display = '';
    if (!box) {
      box = d.createElement('div');
      box.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483646;background:rgba(0,0,0,.8);' +
        'color:#8ef7c9;font:19px monospace;padding:10px 14px;white-space:pre;pointer-events:none;border-radius:6px';
      d.body.appendChild(box);
    }
    mediaInfo();
    var miss = [];
    if (stats.quotaP === 'Stelle nicht gefunden') miss.push('Speicher');
    if (stats.autoP && stats.autoP !== 'bis 4K') miss.push('Auto');
    if (stats.swapP === 'Stelle nicht gefunden') miss.push('Schnell-Hochschalten');
    if (stats.aoP === 'Stelle nicht gefunden') miss.push('Musik');
    if (stats.perfP === 'Stelle nicht gefunden') miss.push('Leistung');
    if (LOUD_OFF && /nicht gefunden|fehler|limit/i.test(stats.loudP)) miss.push('Lautstaerke');
    box.textContent = 'N1TR0 v' + (cfg.version || '?') + ' | Relay ' + stats.relay + ' | Fehler: YouTube ' + stats.apiFail + (stats.last ? ' (' + stats.last + ')' : '') +
      ', Verlauf ' + hist.fail + ', Video ' + (mStat.fail + mStat.bad) + (mStat.lastBad ? ' (' + mStat.lastBad + ')' : '') +
      '\nAuto: ' + (stats.st ? 'Start ' + stats.stQ + 'p | ' : '') + (stats.af4 ? 'Wahl ' + stats.af4 + 'x ' + stats.afQ + 'p' : 'noch keine Wahl') +
      (stats.sw ? ' | Vorrat ersetzt ' + stats.sw + 'x ab +' + stats.swKeep / 1000 + ' s' + (stats.swBad ? ' (aufgegeben ' + stats.swBad + 'x)' : '') : '') +
      (stats.afSpeed ? ' | Leitung ' + (stats.afSpeed * 8 / 1e6).toFixed(0) + ', ' + stats.afBest + 'p braucht ' + (stats.afRate * 8 * 1.35 / 1e6).toFixed(0) + ' Mbit/s' : '') +
      '\nStocker ' + vd.stall + ' | Standbild ' + vd.freeze + ' | Speicher voll ' + stats.quota + ' (abgewartet ' + stats.qEp + 'x' + (stats.qGive + stats.qStuck ? ', erfolglos ' + (stats.qGive + stats.qStuck) : '') + ')' +
      ' | langsamste ' + (stats.slow ? (stats.slow / 1000).toFixed(1) + ' s' : '-') +
      '\nAusgelassen: ' + frText() + ' | ' + (stats.k4v || '-') +
      '\nFliessend laden: ' + stats.sm + ' | Anfragen ' + stats.smReq + ' | Stuecke ' + stats.smN + (stats.smErr ? ' | Fehler ' + stats.smErr : '') +
      '\nPakete: ' + (stats.pk === 'an' ? 'Aufteilung an' : 'Aufteilung aus') + ' | groesstes ' + (stats.pkMax / 1048576).toFixed(1) + ' MB | geteilt ' + stats.pkN +
      'x | auf Platz gewartet ' + stats.pkWait + 'x (max ' + (stats.pkWaitMax / 1000).toFixed(1) + ' s)' + (stats.pkGive ? ' | aufgegeben ' + stats.pkGive + 'x' : '') +
      '\nTasten: nachgeholt ' + stats.kLost + ', gesperrt ' + stats.kLock + ' | Haenger ' + (stats.lag || 0) + ' ms' + (stats.lagAt ? ' (' + stats.lagAt + ')' : '') +
      ' | Kapitel-Puffer: ' + stats.chap + ' | Musik-Nachfrist ' + (stats.apwN ? stats.apwN + 'x (' + stats.apwAt + ')' : '0x') +
      (vd.snap ? '\nLetzter Stocker: ' + vd.snap : '') + (vd.fsnap ? '\nLetztes Standbild: ' + vd.fsnap : '') + (vd.err ? '\nVideo-Fehler: ' + vd.err : '') +
      (miss.length ? '\nPlayer-Anpassung fehlt: ' + miss.join(', ') : '') +
      (stats.errors.length ? '\nJS: ' + stats.errors.join('\nJS: ') : '');
  }
  if (showInfo) {
    boxTimer = w.setInterval(showBox, 2000);
    ['pause', 'play'].forEach(function (n) { d.addEventListener(n, function (e) { if (isVid(e)) setTimeout(showBox, 0); }, true); });
  }
  try { localStorage.removeItem('n1tro-dotfix-v1'); } catch (e) {}
  var DOT_KEY = 'n1tro-dotbg-v1', DOT_FIXED = ['.QFqCxd:before'];
  var dotSel = [];
  try { dotSel = JSON.parse(localStorage.getItem(DOT_KEY) || '[]') || []; } catch (e) { dotSel = []; }
  var dotStyle = null, dotScans = 0, dotLast = 0, dotTimer = null;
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
    if (d.querySelector('.QFqCxd')) { dotScans = 30; return; }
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
  w.addEventListener('keydown', function () {
    if (dotScans >= 30 || d.documentElement.className.indexOf('ytaf-remove-borders') === -1) return;
    clearTimeout(dotTimer); dotTimer = setTimeout(scanDots, 600);
  }, true);
  var GLASS_BTN = ['.JNVg0c', '.WqNcAe', '.sWjjxf'];
  (function () {
    var extra = ['.UMztjd.CgA6bd', '.UMztjd.MYPwTc', '[class="tkZjRe"]'];
    var G = 'html.ytaf-remove-borders:not(.n1tro-glass-text) ';
    var css = GLASS_BTN.map(function (c) { return G + c + ':not(.BZ345e):not(.BPRblb)'; })
      .concat(extra.map(function (c) { return G + c; })).join(',\n') +
      '{background-color:rgba(45,45,45,0.45)!important;background-image:linear-gradient(180deg,rgba(255,255,255,0.12) 0%,rgba(255,255,255,0) 100%)!important;box-shadow:0 1px 4px rgba(0,0,0,0.3)!important}\n' +
      GLASS_BTN.concat('.ltewod').map(function (c) { return G + c + '.fcGEVd:not(.BZ345e)'; }).join(',\n') +
      '{background-color:rgba(96,96,96,0.55)!important}\n';
    var st = d.createElement('style');
    st.id = 'n1tro-glass';
    st.textContent = css;
    (d.head || d.documentElement).appendChild(st);
  })();
  (function () {
    var down = {}, seenUp = false, reached = false;
    stats.kLost = 0; stats.kLock = 0; stats.kLate = 0; stats.kLateAt = '';
    function arrow(e) { var c = e.keyCode; return c >= 37 && c <= 40 && !e.__n1k ? c : 0; }
    function release(c, target) {
      var ev;
      try { ev = new KeyboardEvent('keyup', { bubbles: true, cancelable: true }); }
      catch (x) { ev = d.createEvent('Event'); ev.initEvent('keyup', true, true); }
      var name = { 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' }[c];
      try { Object.defineProperties(ev, { keyCode: { value: c }, which: { value: c }, key: { value: name }, code: { value: name } }); } catch (x) {}
      ev.__n1k = ev.__vidaaNormalized = ev.__ytafSynthetic = true;
      (target && target.dispatchEvent ? target : d.body || d).dispatchEvent(ev);
    }
    w.addEventListener('keydown', function (e) {
      var c = arrow(e), now = Date.now();
      if (!c) return;
      if (seenUp && down[c] && !e.repeat && now - down[c] > 1000) { stats.kLost++; release(c, e.target); }
      var fresh = !e.repeat && now - (down[c] || 0) > 1000;
      down[c] = now;
      if (!showInfo) return;
      var late = w.performance && e.timeStamp > 0 && e.timeStamp < 1e12 ? performance.now() - e.timeStamp : 0;
      if (late > stats.kLate) { stats.kLate = late; stats.kLateAt = hms(now); }
      reached = false;
      if (fresh) setTimeout(function () { if (!reached) stats.kLock++; }, 0);
    }, true);
    w.addEventListener('keyup', function (e) { var c = arrow(e); if (c) { seenUp = true; down[c] = 0; } }, true);
    if (!showInfo) return;
    d.documentElement.addEventListener('keydown', function (e) { if (arrow(e)) reached = true; }, true);
    var last = Date.now(); stats.lag = 0; stats.lagAt = '';
    setInterval(function () { var n = Date.now(), l = n - last - 200; last = n; if (l > stats.lag && !d.hidden) { stats.lag = l; stats.lagAt = hms(n); } }, 200);
  })();
  (function () {
    var TRACK = 'ytlr-multi-markers-player-bar-renderer [idomkey="progress-bar"]', DARK = 'rgba(0,0,0,.3)';
    var timer = null, miss = 0, marked = [];
    var st = d.createElement('style');
    st.id = 'n1tro-chapbuf';
    st.textContent = TRACK + '::after{content:"";position:absolute;left:0;right:0;top:var(--n1t,0);height:var(--n1h,0);' +
      'background-image:var(--n1b,none);pointer-events:none;z-index:3}';
    (d.head || d.documentElement).appendChild(st);
    stats.chap = '-';
    function put(t, k, v) { if (t.style.getPropertyValue(k) !== v) t.style.setProperty(k, v); }
    function shown(el) {
      if (w.getComputedStyle(el).visibility === 'hidden') return false;
      for (var i = 0; el && el !== d.body && i < 12; i++, el = el.parentElement) {
        if (el.classList.contains('zylon-hidden') || +w.getComputedStyle(el).opacity < 0.05) return false;
      }
      return true;
    }
    function solid(c) { return c && c !== 'transparent' && !/,\s*0\)$/.test(c); }
    function grey(chap, cr, x1, x2) {
      var hit = null, all = [chap].concat([].slice.call(chap.getElementsByTagName('*'), 0, 16));
      for (var i = 0; i < all.length; i++) {
        var r = all[i].getBoundingClientRect();
        if (!r.height || r.left > x1 + 6 || r.right < cr.right - 2 || r.right < x2 - 2) continue;
        var c = w.getComputedStyle(all[i]);
        if (solid(c.backgroundColor) && !(r.width < r.height * 1.3 && /%|[1-9]\dpx/.test(c.borderTopLeftRadius))) hit = { el: all[i], r: r };
      }
      return hit;
    }
    function over(t, stops, last) {
      if (stops.length) {
        var box = t.getBoundingClientRect(), g = grey(last.el, last.r, last.r.left, last.r.right), r = g ? g.r : last.r;
        if (w.getComputedStyle(t).position === 'static') t.style.position = 'relative';
        put(t, '--n1t', Math.round(r.top - box.top) + 'px');
        put(t, '--n1h', Math.round(r.height) + 'px');
      }
      put(t, '--n1b', stops.length ? 'linear-gradient(to right,' + stops.join(',') + ')' : 'none');
    }
    function band(a, b) { return 'transparent ' + a + ',' + DARK + ' ' + a + ',' + DARK + ' ' + b + ',transparent ' + b; }
    function paint(list) {
      marked.forEach(function (el) {
        if (!list.some(function (p) { return p.el === el; })) el.style.removeProperty('background-image');
      });
      list.forEach(function (p) {
        if (p.el.__n1b !== p.bg || !p.el.style.backgroundImage) { p.el.__n1b = p.bg; p.el.style.setProperty('background-image', p.bg, 'important'); }
      });
      marked = list.map(function (p) { return p.el; });
    }
    var edgeEl = null;
    function edgeOk(el, r, x, h, ch) {
      if (!r.width || !r.height || Math.abs(r.right - x) > 30) return false;
      if (r.height > Math.max(h, 4) * 1.5 || ch.some(function (c) { return Math.abs(c.r.right - r.right) < 1; })) return false;
      var c = w.getComputedStyle(el);
      if (+c.opacity < 0.05 || c.visibility === 'hidden' || !(solid(c.backgroundColor) || c.backgroundImage !== 'none')) return false;
      return !(r.width < r.height * 1.3 && /%|[1-9]\dpx/.test(c.borderTopLeftRadius));
    }
    function edge(t, ch, x) {
      if (edgeEl && edgeEl.isConnected) {
        var er = edgeEl.getBoundingClientRect();
        if (Math.abs(er.right - x) <= 4 && edgeOk(edgeEl, er, x, ch[0].r.height, ch)) return er.right;
      }
      edgeEl = null;
      var box = t.closest('ytlr-multi-markers-player-bar-renderer') || t, all = box.getElementsByTagName('*');
      var best = -1, max = Math.min(all.length, 400), h = ch[0].r.height;
      for (var i = 0; i < max; i++) {
        var r = all[i].getBoundingClientRect(), off = Math.abs(r.right - x);
        if (best >= 0 && off >= Math.abs(best - x) || !edgeOk(all[i], r, x, h, ch)) continue;
        edgeEl = all[i];
        best = r.right;
      }
      return best;
    }
    function draw() {
      var t = d.querySelector(TRACK), v = n1MainVideo(), ch = [], list = [], stops = [], i, r;
      if (!t || !v || !(v.duration > 0 && isFinite(v.duration))) return false;
      for (i = 0; i < t.children.length; i++) {
        if (String(t.children[i].getAttribute('idomkey')).indexOf('chapter-') !== 0) continue;
        r = t.children[i].getBoundingClientRect();
        if (r.width > 0) ch.push({ el: t.children[i], r: r });
      }
      if (ch.length < 2 || !shown(t)) { over(t, []); return false; }
      var left = t.getBoundingClientRect().left, x0 = ch[0].r.left, pps = (ch[ch.length - 1].r.right - x0) / v.duration;
      var foc = t.classList.contains('zylon-focus') || t.querySelector('.zylon-focus') || t.parentElement.closest('.zylon-focus');
      var xs = x0 + v.currentTime * pps, e = edge(t, ch, xs);
      if (e >= 0) xs = e;
      var xe = xs + aheadOf(v) * pps;
      for (i = 0; i < ch.length; i++) {
        r = ch[i].r;
        var x1 = Math.max(xs, r.left), x2 = Math.min(xe, r.right);
        if (x2 <= x1) continue;
        var g = grey(ch[i].el, r, x1, x2);
        if (!g) {
          if (foc && xs > r.left) x1 += 12;
          if (x2 > x1) stops.push(band(Math.round(x1 - left) + 'px', Math.round(x2 - left) + 'px'));
          continue;
        }
        var p1 = Math.max(0, (x1 - (e >= 0 ? 1 : 10) - g.r.left) / g.r.width * 100), p2 = Math.min(100, (x2 - g.r.left) / g.r.width * 100);
        list.push({ el: g.el, bg: 'linear-gradient(to right,' + band(p1.toFixed(2) + '%', p2.toFixed(2) + '%') + ')' });
      }
      paint(list);
      over(t, stops, ch[ch.length - 1]);
      stats.chap = ch.length + ' Kapitel' + (stops.length ? ', darueber' : list.length ? ', im Balken' : '') + (e >= 0 ? ', Kante ok' : ', Kante gerechnet');
      return true;
    }
    function tick() {
      var ok = false;
      timer = null;
      if (!idle()) { timer = setTimeout(tick, 300); return; }
      try { ok = draw(); } catch (e) { stats.chap = 'Fehler'; }
      miss = ok ? 0 : miss + 1;
      if (miss < 3) timer = setTimeout(tick, ok ? 1000 : 500);
      else if (marked.length) paint([]);
    }
    function kick() { miss = 0; if (!timer) timer = setTimeout(tick, 250); }
    function idle() { return Date.now() - lastKey >= 600; }
    w.addEventListener('keydown', kick, true);
    ['pause', 'play', 'seeked'].forEach(function (n) { d.addEventListener(n, function (e) { if (isVid(e)) kick(); }, true); });
  })();
  (function () {
    var root = d.documentElement, on = false, k4 = false, hdr = false, sel = '', timer = null, tries = 0, urls = [];
    var NAME = '[idomkey="TRANSPORT_CONTROLS_BUTTON_TYPE_PLAYBACK_SETTINGS"]';
    var st = d.createElement('style');
    st.id = 'n1tro-4k';
    (d.head || root).appendChild(st);
    stats.k4 = 'wartet';
    function hdrType(t) {
      t = String(t).toLowerCase();
      var m = t.match(/(?:vp09|av01)\.([\w.]+)/), f = m ? m[1].split('.') : [];
      if (/smpte2084|arib-std-b67/.test(t) || t.indexOf('vp9.2') > 0) return true;
      f = f[t.indexOf('av01') >= 0 ? 6 : 5];
      return f === '16' || f === '18';
    }
    try {
      var mp = w.MediaSource.prototype, oAdd = mp.addSourceBuffer, oUrl = w.URL.createObjectURL;
      var rec = function (ms) { return ms.__n1h || (ms.__n1h = { u: '', hdr: false }); };
      mp.addSourceBuffer = function (type) {
        try { if (/^video/i.test(type)) rec(this).hdr = hdrType(type); } catch (e) {}
        return oAdd.apply(this, arguments);
      };
      w.URL.createObjectURL = function (o) {
        var u = oUrl.apply(w.URL, arguments);
        try { if (o instanceof w.MediaSource) { rec(o).u = u; urls.push(o.__n1h); if (urls.length > 6) urls.shift(); } } catch (e) {}
        return u;
      };
    } catch (e) {}
    function isHdr(v) {
      var u = String(v.currentSrc || v.src).split('#')[0];
      for (var i = 0; i < urls.length; i++) if (urls[i].u === u) return urls[i].hdr;
      return false;
    }
    function find() {
      var g = d.querySelector(NAME), how = 'Name', q = NAME;
      if (!g) {
        var c = d.querySelector('[idomkey="controls"]'), b = c ? c.querySelectorAll('[aria-label]') : [];
        for (var i = b.length - 1; i >= 0 && !g; i--) {
          var l = b[i].getAttribute('aria-label');
          if (/einstellung|setting/i.test(l)) { g = b[i]; how = 'Beschriftung'; q = '[idomkey="controls"] [aria-label="' + l.replace(/["\\]/g, '\\$&') + '"]'; }
        }
      }
      if (!g) return false;
      var ic = g.querySelector('yt-icon');
      if (ic) { g = ic; q += ' yt-icon'; how += '+Symbol'; }
      var pos = w.getComputedStyle(g).position, r = g.getBoundingClientRect();
      sel = q;
      st.textContent = (pos === 'absolute' || pos === 'fixed' ? '' : 'html.n1tro-4k ' + q + ',html.n1tro-hdr ' + q + '{position:relative!important}\n') +
        'html.n1tro-4k ' + q + '::after,html.n1tro-hdr ' + q + '::after{content:"4K"!important;display:block;' +
        'position:absolute!important;left:50%;top:50%;width:24px;height:16px;margin:-23px 0 0 -12px;z-index:5;text-align:center;box-sizing:border-box;pointer-events:none;' +
        'background:#d80000;color:#fff;font:bold 14px/16px Roboto,Arial,sans-serif;padding:0;border-radius:4px;letter-spacing:0;word-spacing:-1px;text-indent:0;white-space:nowrap}\n' +
        'html.n1tro-hdr ' + q + '::after{content:"HDR"!important;width:34px;margin-left:-17px}\n' +
        'html.n1tro-4k.n1tro-hdr ' + q + '::after{content:"4K HDR"!important;width:52px;margin-left:-26px}';
      stats.k4 = 'an (' + how + ', ' + pos + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ')';
      return true;
    }
    function look() {
      if (!on || sel || timer) return;
      tries = 0;
      (function next() {
        timer = setTimeout(function () {
          timer = null;
          if (!on || find()) return;
          if (++tries < 5) next(); else stats.k4 = 'Zahnrad nicht gefunden';
        }, 300 + tries * 400);
      })();
    }
    function check(v) {
      var is4k = !!v && (v.videoWidth >= 3840 || v.videoHeight >= 2160);
      stats.k4v = v ? v.videoWidth + 'x' + v.videoHeight : '-';
      var h = !!v && v.videoWidth > 0 && isHdr(v);
      if (is4k !== k4) { k4 = is4k; root.classList[k4 ? 'add' : 'remove']('n1tro-4k'); }
      if (h !== hdr) { hdr = h; root.classList[hdr ? 'add' : 'remove']('n1tro-hdr'); }
      if (hdr) stats.k4v += ' HDR';
      on = k4 || hdr;
      look();
    }
    function ev(e) { if (e.target && e.target.tagName === 'VIDEO') check(e.target); }
    d.addEventListener('resize', ev, true);
    d.addEventListener('loadedmetadata', ev, true);
    d.addEventListener('emptied', ev, true);
    w.addEventListener('keydown', function () { check(n1MainVideo()); }, true);
  })();
})(window, document);
