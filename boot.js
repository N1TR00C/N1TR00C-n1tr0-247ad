/* N1TR0 YouTube lite Standalone v0.7.31 - Bootstrap (ES5, Chromium 59 / VIDAA U4)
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
 *  - fetch() wird auf diese Huelle umgebaut; Videos laedt der Player per XHR.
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

  // Video-Laden per XHR: YouTubes Player nimmt fetch nur, wenn es AbortController gibt.
  // Per XHR misst er die Geschwindigkeit ueber Fortschrittsmeldungen (vom Relay alle
  // 250 ms) statt "2 s nichts, dann alles" -> richtige Schaetzung, stabiler Puffer.
  // Bewusst AbortController (wie v0.7.12, am TV bewaehrt): ohne ihn bricht der Player
  // auch keine laufenden Video-Anfragen per Zeitlimit ab (jeder Abbruch kostet ueber
  // das Relay Zeit). ReadableStream zu verstecken (v0.7.13) lief am TV schlechter.
  try { delete w.AbortController; } catch (e) {}
  try { if (w.AbortController) w.AbortController = undefined; } catch (e) {}
  stats.xhrMode = !w.AbortController;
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

  // Kontoauswahl/"Wer schaut"-Bildschirme beim Start ueberspringen (wie im Laptop-Proxy).
  // Frueh hier, damit YouTube es schon beim Start sieht; respektiert "Bypass Nag Screens" im Menue.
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

  // ---------------------------------------------------------------------
  // YouTube-Lautstaerke-Angleichung (Menue). YouTube senkt laute Videos auf einen
  // Zielwert ab und gibt diesen Zielwert von Video zu Video weiter (nur nach unten).
  // Bei Musik: ab dem 2. Lied 1 s laut, dann leiser; nach Spulen wieder laut.
  // Ausgeschaltet: Lautheitswerte aus der Player-Antwort entfernen -> jedes Video
  // in Originallautstaerke (Statistik zeigt dann "Normalized 100%").
  // ---------------------------------------------------------------------
  var LOUD_OFF = menuCfg.n1troLoudness === false;
  var PLAYER_API = /\/youtubei\/v\d+\/(player|get_watch|reel\/reel_item_watch)(\?|$)/;
  var nParse = JSON.parse;                        // vor dem Menue-Hook gesichert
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
  function stripLoudnessBuf(buf) {                // fetch-Weg: Antwort kommt als ArrayBuffer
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
    var reqs = {};
    function post(m, t) { try { if (t) parent.postMessage(m, '*', t); else parent.postMessage(m, '*'); } catch (e) {} }
    function xhrReq(m) {
      var x = new XMLHttpRequest(); reqs[m.id] = x;
      try { x.open(m.method, m.url, true); } catch (err) { post({ n1r: 1, id: m.id, t: 'error', msg: String(err) }); return; }
      // Stueckeln (wie Cobalt): Text mit x-user-defined liefert die Bytes schon waehrend des Ladens
      var st = !!m.st, pos = 0, lastT = 0;
      if (st) { try { x.overrideMimeType('text/plain; charset=x-user-defined'); x.responseType = 'text'; } catch (z) { st = false; } }
      if (!st) x.responseType = (m.rt === 'arraybuffer' || m.rt === 'blob') ? 'arraybuffer' : 'text';
      function pump(fin) {
        var s;
        try { s = x.responseText; } catch (z) { return; }
        var n = s.length - pos;
        if (n <= 0) return;
        var now = Date.now();
        if (!fin && n < 1572864 && now - lastT < 400) return;   // grosse Stuecke sparen Rechenzeit
        var u = new Uint8Array(n);
        for (var i = 0, q = pos; i < n; i++, q++) u[i] = s.charCodeAt(q);   // U+F7xx -> Byte xx
        pos += n; lastT = now;
        post({ n1r: 1, id: m.id, t: 'chunk', b: u.buffer }, [u.buffer]);
      }
      if (m.timeout) x.timeout = m.timeout;
      x.withCredentials = !!m.wc;
      for (var i = 0; i < m.h.length; i++) { try { x.setRequestHeader(m.h[i][0], m.h[i][1]); } catch (z) {} }
      var hs = false, lp = 0;
      x.onreadystatechange = function () { if (x.readyState >= 2 && !hs) { hs = true; post({ n1r: 1, id: m.id, t: 'head', status: x.status, st: x.statusText, hd: x.getAllResponseHeaders(), url: x.responseURL }); } };
      x.onprogress = function (ev) {
        if (st) { if (reqs[m.id]) pump(false); return; }
        var n = Date.now(); if (n - lp > 250) { lp = n; post({ n1r: 1, id: m.id, t: 'prog', l: ev.loaded, tt: ev.lengthComputable ? ev.total : 0 }); }
      };
      x.onload = function () {
        if (!reqs[m.id]) return; delete reqs[m.id];
        if (st) { pump(true); post({ n1r: 1, id: m.id, t: 'done', status: x.status, st: x.statusText, hd: x.getAllResponseHeaders(), url: x.responseURL, r: null }); return; }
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
        return;
      }
      if (m.t === 'req') xhrReq(m);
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
    var fx = relayPending[m.id];
    if (!fx) return;
    if (m.t === 'head') fx._head(m.status, m.st, m.hd, m.url);
    else if (m.t === 'prog') fx._progress(m.l, m.tt);
    else if (m.t === 'chunk') fx._chunk(m.b);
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
  // Stocker-Diagnose (nur Infokasten): offene Video-Anfragen, Abbrueche, Fehler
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
    this._sf = null; this._sn = 0;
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
    this._sf = null; this._sn = 0;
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
    if (showInfo && MEDIA_RE.test(this._u)) mediaStart(this);   // Messung nur fuer den Infokasten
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
      rt: this.responseType, timeout: this.timeout || 0, wc: !!this.withCredentials, st: !!this._sf }, transfer);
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
  // Cobalt-Schnittstelle xhr.fetch(proStueck, modus, body). Wird erst NACH dem Laden des
  // Players eingeschaltet (enableStreamXhr): so bleibt YouTube grundsaetzlich im XHR-Modus
  // und stueckelt nur dort, wo wir es erlauben (4K60 HDR).
  w.__n1troTestStream = function () { enableStreamXhr(); streamReady = true; };   // nur fuer Tests
  function enableStreamXhr() {
    FX.prototype.fetch = function (onChunk, onMode, body) {
      this._sf = typeof onChunk === 'function' ? onChunk : function () {};
      this.responseType = 'arraybuffer';
      stats.streamReq = (stats.streamReq || 0) + 1;
      this.send(body);
    };
  }
  FX.prototype._chunk = function (buf) {
    if (this._finished || this._aborted || !this._sf || !buf || !buf.byteLength) return;
    this._sn += buf.byteLength;
    try { this._sf(new Uint8Array(buf)); } catch (err) { setTimeout(function () { throw err; }, 0); }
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
    if (this._sf) {                                   // gestueckelt: Rest (Ausweichweg) als letztes Stueck
      if (r && r.byteLength) this._chunk(r);
      r = null;
      if (this._media) mediaEnd(this, this._sn, status >= 200 && status < 300, 'HTTP ' + status);
    } else
    if (this._media) mediaEnd(this, r ? (r.byteLength || r.length || 0) : 0, status >= 200 && status < 300, 'HTTP ' + status);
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
    if (rt === 'arraybuffer') {
      if (LOUD_OFF && r && PLAYER_API.test(this._u)) r = stripLoudnessBuf(r);
      this.response = r;
    }
    else if (rt === 'blob') {
      try { this.response = new Blob([r], { type: this.getResponseHeader('content-type') || '' }); } catch (e) { this.response = null; }
    } else {
      var text = typeof r === 'string' ? r : '';
      if (LOUD_OFF && text && PLAYER_API.test(this._u)) text = stripLoudness(text);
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
    var size = this._sf ? this._sn : ((r && r.byteLength) || (typeof r === 'string' ? r.length : 0));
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

  // Verlaufs-Ping selbst senden (fuer Bild-/Beacon-Pings), ueber das Relay
  function sendHistory(method, url, body, withAuth) {
    var x = new FX();
    x.open(method, url, true);
    x._histPublic = withAuth === false;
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

  // ---------------------------------------------------------------------
  // 4K-Puffer (Menue "4K-Puffer"): YouTubes Player reserviert fuer alles ueber
  // 1080p fest 35 MB Video-Vorrat (bei 4K60 ca. 10 s). Auf Wunsch wird genau
  // diese eine Zahl im Player-Skript beim Laden ersetzt. Klappt etwas nicht
  // (Zahl nicht eindeutig gefunden, Ladefehler, 15 s Zeitlimit), laedt der
  // Player unveraendert wie bisher.
  // ---------------------------------------------------------------------
  // YouTube gibt vorne zusaetzlich so viel Vorrat, wie hinten mehr als 11 s liegt
  // (html5_min_readbehind_secs=11); alte Daten raeumt der Browser selbst weg.
  // 60 MB vorne waren am TV zu viel ("Speicher voll" -> YouTube setzt neu an und
  // verkleinert danach selbst seinen Puffer um je 20 %). Maximum daher 45 MB.
  // Stufen: Standard 35 MB (Original), 40 MB, 45 MB. Alte Einstellung "gross" zaehlt als 45.
  var BUF_SEL = menuCfg.n1troBuffer4k;
  var BUF_BYTES = BUF_SEL === 'mb40' ? 41943040
    : (BUF_SEL === 'mittel' || BUF_SEL === 'gross') ? 47185920 : 0;
  var BUF_OLD = '36700160';
  var PLAYER_JS = /^https:\/\/www\.youtube\.com\/s\/player\/[^?#]*\/tv-player-ias\.js(\?|#|$)/;
  var PATCH_PLAYER = true;
  stats.buf = 'wartet';
  // ---------------------------------------------------------------------
  // 4K60 HDR: Der Opera-Browser haelt nur ~47 MB Videodaten (Speichertest am TV).
  // Darin liegt immer der laufende Abschnitt bis zum naechsten Schluesselbild (bis ~7 s).
  // Fuer Videos mit hoher Datenrate (> 2,8 MB/s) werden die Daten deshalb gestueckelt
  // geholt (keine 15-MB-Bloecke) und der Vorrat laufend so bemessen, dass
  // laufender Abschnitt + Vorrat in den Speicher passen. Alle anderen Videos: wie bisher.
  // ---------------------------------------------------------------------
  var BUF_CAP = BUF_BYTES || 36700160;
  var MSE_KEY = 'n1tro-mse-limit', MSE_DEF = 48234496, HI_RATE = 2936012, GOP_MAX = 7, MARGIN = 3145728, BUF_MIN = 12582912;
  var mseLimit = 0, streamReady = false, lastHiT = 0, vidEl = null, vidSb = null;
  try { mseLimit = +localStorage.getItem(MSE_KEY) || 0; } catch (e) {}
  if (mseLimit && (mseLimit < 25165824 || mseLimit > 536870912)) mseLimit = 0;
  stats.bufB = 0; stats.bufR = 0; stats.hi = false;
  // Was der Browser vom Gesehenen behalten MUSS: ab dem letzten Keyframe vor der Abspielstelle.
  // Ohne bekannte Keyframes: hoechstens GOP_MAX Sekunden (aelteres raeumt der Browser selbst).
  function behindSec() {
    if (!vidEl || !vidEl.parentNode) vidEl = d.querySelector('video');
    if (!vidEl) return 0;
    var t, all = 0;
    try {
      t = vidEl.currentTime;
      var b = vidEl.buffered;
      for (var i = 0; i < b.length; i++) if (b.start(i) <= t + 0.1 && t <= b.end(i) + 0.1) { all = Math.max(0, t - b.start(i)); break; }
    } catch (e) { return 0; }
    var kf = vidSb && vidSb.__n1kf, best = -1;
    if (kf) for (var j = 0; j < kf.length; j++) if (kf[j] <= t + 0.05 && kf[j] > best) best = kf[j];
    if (best >= 0 && t - best <= 15) { stats.kfUse = (stats.kfUse || 0) + 1; return Math.min(all || (t - best), t - best); }
    return Math.min(all, GOP_MAX);
  }
  w.__n1B = function (avg, peak) {
    var rate = avg > 0 ? avg : (peak > 0 ? peak * 0.7 : 0), b = BUF_CAP;
    var hi = streamReady && rate > HI_RATE;
    if (hi) {
      lastHiT = Date.now();
      var L = mseLimit || MSE_DEF;
      b = Math.max(BUF_MIN, Math.min(L - MARGIN, Math.floor(L - behindSec() * rate - MARGIN)));
    }
    stats.bufB = b; stats.bufR = rate; stats.hi = hi;
    return b;
  };
  // Vom Player bei jeder Videoanfrage gefragt: stueckeln?
  w.__n1St = function () { return streamReady && Date.now() - lastHiT < 4000; };
  function learnLimit(est) {
    stats.mseEst = est;
    if (!(est >= 25165824 && est <= 536870912)) return;
    if (!mseLimit || est < mseLimit) {
      mseLimit = Math.floor(est);
      try { localStorage.setItem(MSE_KEY, String(mseLimit)); } catch (e) {}
    }
  }
  function bufInfo() {
    if (!stats.bufB) return stats.buf;
    if (!stats.hi) return Math.round(stats.bufB / 1048576) + ' MB';
    return 'Stueckeln ' + Math.round(stats.bufB / 1048576) + ' MB (Grenze ' + Math.round((mseLimit || MSE_DEF) / 1048576) + ' MB, ' +
      (stats.bufR / 1048576).toFixed(1) + ' MB/s, ' + (stats.streamReq || 0) + ' Anfragen)';
  }
  stats.loudP = LOUD_OFF ? 'wartet' : '';
  var lastPatch = { buf: false, sabr: false, loud: false }, loudPatched = false;
  function esc(t) { return t.replace(/\$/g, '\\$'); }
  // Budget als Getter: "<pol>.<prop>=36700160" -> Object.defineProperty(<pol>,"<prop>",{get:...})
  function patchBuf(js) {
    var i = js.indexOf(BUF_OLD);
    if (i < 1 || js.indexOf(BUF_OLD, i + 1) !== -1) return null;
    if (/\d/.test(js.charAt(i + BUF_OLD.length))) return null;
    var m = /([\w$]+)\.video\.qualityOrdinal>1080&&!([\w$]+)\.[\w$]+&&\(\2\.([\w$]+)=$/.exec(js.slice(Math.max(0, i - 160), i));
    if (!m) return null;
    var fmt = m[1], pol = m[2], prop = m[3], start = i - (pol.length + prop.length + 2);
    var pk = new RegExp('5\\*' + esc(fmt) + '\\.([\\w$]+)\\)').exec(js.slice(i, i + 2500));
    if (!pk) return null;
    var av = new RegExp('[,{]' + esc(pk[1]) + ':[\\w$]+,([\\w$]+):[\\w$]+,contentLength:').exec(js);
    var rateArgs = (av ? fmt + '.' + av[1] : '0') + ',' + fmt + '.' + pk[1];
    var expr = 'Object.defineProperty(' + pol + ',"' + prop + '",{configurable:!0,enumerable:!0,get:function(){' +
      'return window.__n1B?window.__n1B(' + rateArgs + '):' + BUF_CAP + '},set:function(){}})';
    return js.slice(0, start) + expr + js.slice(i + BUF_OLD.length);
  }
  // Videoanfrage (SABR): "this.xhr=<kW>(this.X,this.policy.Y,this.Z,<KC>,b)" -> stueckeln wenn __n1St()
  function patchSabr(js) {
    var k = /var ([\w$]+)=[\w$]+\(\)\?!0:!\(typeof window\.fetch!=="function"/.exec(js);
    if (!k) return null;
    var re = new RegExp('(this\\.xhr=[\\w$]+\\(this\\.[\\w$]+,this\\.policy\\.[\\w$]+,this\\.[\\w$]+,)' + esc(k[1]) + ',b\\)', 'g');
    var hits = js.match(re);
    if (!hits || hits.length !== 1) return null;
    return js.replace(re, '$1(' + k[1] + '||!!(window.__n1St&&window.__n1St())),b)');
  }
  // Lautheits-Angleichung: Verstaerkung = min(1, 10^(dB/20)) -> immer 1 (100 %)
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
  function patchPlayerJs(js) {
    var out = js, r;
    lastPatch = { buf: false, sabr: false, loud: false };
    if ((r = patchBuf(out))) { out = r; lastPatch.buf = true; }
    if (lastPatch.buf && (r = patchSabr(out))) { out = r; lastPatch.sabr = true; }
    if (LOUD_OFF && (r = patchLoud(out))) { out = r; lastPatch.loud = true; }
    return (lastPatch.buf || lastPatch.loud) ? out : null;
  }
  w.__n1troPatchPlayerJs = patchPlayerJs;
  function loadPatchedPlayer(el, url, set) {
    var done = false;
    stats.buf = 'laedt';
    if (LOUD_OFF) stats.loudP = 'laedt';
    function plain(why) {
      if (done) return;
      done = true;
      stats.buf = why + ' -> Standard';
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
      var out = js ? patchPlayerJs(js) : null, lp = lastPatch;
      js = null;
      if (!out) { plain(x.status >= 200 && x.status < 300 ? 'Stelle nicht gefunden' : 'Ladefehler ' + x.status); return; }
      var blobUrl;
      try { blobUrl = URL.createObjectURL(new Blob([out], { type: 'text/javascript' })); } catch (e) { plain('Blob-Fehler'); return; }
      out = null;
      done = true;
      el.addEventListener('load', function () {
        stats.buf = lp.buf ? (lp.sabr ? 'bereit (Stueckeln fuer 4K60)' : 'bereit (ohne Stueckeln)') : 'Stelle nicht gefunden -> Standard';
        if (lp.buf && lp.sabr) { enableStreamXhr(); streamReady = true; }
        if (LOUD_OFF) { loudPatched = lp.loud; stats.loudP = lp.loud ? 'Player 100 %' : 'Stelle nicht gefunden -> Sperre'; }
        setTimeout(function () { try { URL.revokeObjectURL(blobUrl); } catch (e) {} }, 1000);
      }, false);
      el.addEventListener('error', function () { stats.buf = 'Startfehler'; if (LOUD_OFF) stats.loudP = 'Startfehler'; }, false);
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

  // Rueckfall, falls der Player nicht angepasst werden konnte: Absenkung (Lautstaerke
  // unter 100 %) am Video selbst sperren. Stumm (0) bleibt erlaubt.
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

  // ---------------------------------------------------------------------
  // "Speicher voll" (nur mit Infokasten): TV lehnt neue Videodaten ab.
  // Ohne Infokasten wird hier nichts veraendert.
  // ---------------------------------------------------------------------
  stats.quota = 0; stats.quotaAt = ''; stats.mseEst = 0;
  if (w.SourceBuffer && w.SourceBuffer.prototype && typeof w.SourceBuffer.prototype.appendBuffer === 'function') {
    (function () {
      var oAppend = w.SourceBuffer.prototype.appendBuffer;
      function ended(sb) {
        var p = sb.__n1p; sb.__n1p = 0;
        if (!p) return;
        var e = 0;
        try { var b = sb.buffered; if (b.length) e = b.end(b.length - 1); } catch (x) {}
        sb.__n1t.push([p, e]);
        if (sb.__n1t.length > 600) sb.__n1t.splice(0, 200);
      }
      function retained(sb) {
        var t = sb.__n1t, s0, sum = 0, k = 0;
        try { var b = sb.buffered; if (!b.length) return 0; s0 = b.start(0); } catch (x) { return 0; }
        while (k < t.length && t[k][1] <= s0) k++;
        if (k) t.splice(0, k);
        for (var i = 0; i < t.length; i++) sum += t[i][0];
        return sum;
      }
      // Keyframes merken (Anfang jedes WebM-Clusters), nur wenn gestueckelt wird. Damit
      // weiss die Puffer-Rechnung, wie viel Gesehenes der Browser noch halten MUSS.
      function vint(b, p) {
        if (p >= b.length) return null;
        var first = b[p], len = 1, mask = 0x80;
        while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
        if (len > 8 || p + len > b.length) return null;
        var v = first & (mask - 1);
        for (var i = 1; i < len; i++) v = v * 256 + b[p + i];
        return [v, len];
      }
      function uint(b, p, n) { var v = 0; for (var i = 0; i < n; i++) v = v * 256 + b[p + i]; return v; }
      // Videopuffer erkennen (MIME beim Anlegen)
      var MSP = w.MediaSource && w.MediaSource.prototype;
      if (MSP && typeof MSP.addSourceBuffer === 'function') {
        var oAdd = MSP.addSourceBuffer;
        MSP.addSourceBuffer = function (type) {
          var sb = oAdd.apply(this, arguments);
          try { if (/^video\//i.test(String(type))) sb.__n1vid = 1; } catch (e) {}
          return sb;
        };
      }
      function noteSegment(sb, data) {
        var b;
        try { b = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength); } catch (e) { return; }
        if (b.length < 16) return;
        if (b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) {   // Init-Segment
          sb.__n1kf = [];
          for (var i = 0, lim = Math.min(b.length - 8, 8192); i < lim; i++) {
            if (b[i] === 0x2A && b[i + 1] === 0xD7 && b[i + 2] === 0xB1) {
              var s1 = vint(b, i + 3);
              if (s1 && s1[0] >= 1 && s1[0] <= 8) sb.__n1tcs = uint(b, i + 3 + s1[1], s1[0]) / 1e9;
              break;
            }
          }
          return;
        }
        if (!(b[0] === 0x1F && b[1] === 0x43 && b[2] === 0xB6 && b[3] === 0x75)) return;   // Cluster-Anfang
        var cs = vint(b, 4); if (!cs) return;
        var p = 4 + cs[1];
        if (b[p] !== 0xE7) return;
        var ts = vint(b, p + 1); if (!ts || ts[0] < 1 || ts[0] > 8) return;
        var tc = uint(b, p + 1 + ts[1], ts[0]);
        p = p + 1 + ts[1] + ts[0];
        for (var k = 0; k < 3 && p < b.length - 8; k++) {
          var id = b[p];
          if (id === 0xA7 || id === 0xAB) { var es = vint(b, p + 1); if (!es) return; p += 1 + es[1] + es[0]; continue; }
          if (id !== 0xA3) return;
          var bs = vint(b, p + 1); if (!bs) return;
          var q = p + 1 + bs[1], tn = vint(b, q); if (!tn) return;
          q += tn[1];
          if (q + 2 >= b.length) return;
          var rel = (b[q] << 8) | b[q + 1]; if (rel & 0x8000) rel -= 0x10000;
          if (!(b[q + 2] & 0x80)) return;                                   // kein Keyframe
          var t = (tc + rel) * (sb.__n1tcs || 0.001) + (sb.timestampOffset || 0);
          var kf = sb.__n1kf || (sb.__n1kf = []);
          if (kf.indexOf(t) === -1) { kf.push(t); stats.kf = (stats.kf || 0) + 1; if (kf.length > 120) kf.shift(); }
          return;
        }
      }
      w.SourceBuffer.prototype.appendBuffer = function (data) {
        var sb = this, n = (data && data.byteLength) || 0;
        if (streamReady && n && sb.__n1vid) { vidSb = sb; try { noteSegment(sb, data); } catch (e) {} }
        if (!sb.__n1t) {
          sb.__n1t = []; sb.__n1p = 0;
          try { sb.addEventListener('updateend', function () { ended(sb); }, false); } catch (x) {}
        }
        try { var r = oAppend.apply(this, arguments); sb.__n1p += n; return r; }
        catch (e) {
          if (e && (e.name === 'QuotaExceededError' || e.code === 22)) {
            stats.quota++; stats.quotaT = Date.now(); stats.quotaAt = hms(stats.quotaT);
            if (n > 65536) learnLimit(retained(sb) + n / 2);      // Grenze liegt zwischen Bestand und Bestand + Block
          }
          throw e;
        }
      };
    })();
  }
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
    // Schnellweg: nur 3-4 Zeichen lange Namen koennen src/href sein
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

  // =====================================================================
  // Diagnose-Kasten (30 s, mit ?debug=1 dauerhaft)
  // =====================================================================
  function onErr(e) {
    if (stats.errors.length >= 3) return;
    var t = e && e.target;
    if (t && t !== w && t.tagName && /doubleclick\.net|googlesyndication|googleadservices|\/pagead\//.test(String(t.src || t.href || ''))) return; // Werbung, absichtlich blockiert
    if (t && t.tagName === 'VIDEO') return; // eigene Zeile "Video-Fehler"
    if (t && t !== w && t.tagName) {
      stats.errors.push('Laden fehlgeschlagen: ' + t.tagName + ' ' + String(t.src || t.href || '').replace(/^https?:\/\//, '').slice(0, 60));
    } else {
      stats.errors.push(String((e && e.message) || 'Fehler').slice(0, 100));
    }
  }
  if (showInfo) w.addEventListener('error', onErr, true);

  // ---------------------------------------------------------------------
  // Stocker-Diagnose (nur mit Infokasten): Was war los, als das Bild stand?
  //  - Stocker = Video wartet auf Daten (nicht direkt nach Vorspulen/Skip)
  //  - Momentaufnahme: offene Video-Anfragen (wie lange schon), Vorrat, JS-Speicher
  //  - Video-Fehler, "Speicher voll" (Anhaengen abgelehnt), Neu-Laden des Videos
  // ---------------------------------------------------------------------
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
    // Standbild: Video soll laufen, Zeit bleibt aber stehen (auch ohne 'waiting')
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
  function stallInfo() {
    return '\nStocker: ' + vd.stall + (vd.snap ? ' | letzter: ' + vd.snap : '') +
      '\nStandbild: ' + vd.freeze + (vd.fsnap ? ' | letztes: ' + vd.fsnap : '') +
      '\nVideo-Anfragen: Abbrueche ' + mStat.abort + ' | Fehler ' + (mStat.fail + mStat.bad) + (mStat.lastBad ? ' (' + mStat.lastBad + ')' : '') +
      ' | langsamste ' + (stats.slow ? (stats.slow / 1000).toFixed(1) + ' s' : '-') + ' | Neu geladen ' + vd.loads +
      '\nVideo-Fehler: ' + (vd.err || 'keine') + ' | Speicher voll: ' + stats.quota + (stats.quotaAt ? ' (' + stats.quotaAt + ')' : '') + ' | JS-Speicher ' + memInfo();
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
    if (!box) {
      box = d.createElement('div');
      box.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483646;background:rgba(0,0,0,.8);' +
        'color:#8ef7c9;font:19px monospace;padding:10px 14px;white-space:pre;pointer-events:none;border-radius:6px';
      d.body.appendChild(box);
    }
    if (grayTick++ % 3 === 0) { try { stats.gray = grayButtons(); } catch (e) { stats.gray = '?'; } }
    box.textContent = 'N1TR0 v' + (cfg.version || '?') + ' | ' + (cfg.uiMode || 'animation') + ' | ' + (stats.mode || 'Relay') + ' | Relay: ' + stats.relay + ' (' + stats.relayed + ') | Schriften: ' + stats.fonts + '\n' +
      'API ok: ' + stats.apiOk + ' | Fehler: ' + stats.apiFail + (stats.last ? ' (letzter: ' + stats.last + ')' : '') + ' | 4K-Puffer: ' + bufInfo() + ' | Lautstaerke: ' + (LOUD_OFF ? 'Original (' + stats.loudP + (stats.loudLock ? ', gesperrt ' + stats.loudLock + 'x' : '') + ', ' + (stats.loud + (w.__n1troLoudParse || 0)) + ' Antw.)' : 'YouTube') + '\n' +
      'Verlauf ok: ' + hist.ok + ' | Fehler: ' + hist.fail + ' | Anmeldung: ' + (currentBearer() ? 'ja' : 'nein') +
      ' | Punkte-Fix: ' + (stats.dots || 0) +
      '\nGraue Buttons: ' + (stats.gray || '...') +
      '\nVideo (' + (stats.xhrMode ? 'XHR-Modus' : 'fetch-Modus') + '): ' + mediaInfo() + stallInfo() +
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
  w.addEventListener('keydown', function () {
    if (dotScans < 30 && d.documentElement.className.indexOf('ytaf-remove-borders') !== -1) setTimeout(scanDots, 500);
  }, true);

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
