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
  var RELAY_SRC = '<!DOCTYPE html><html><head><meta name="referrer" content="no-referrer"></head><body><script>(function(){"use strict";var reqs={};' +
    'function post(m,t){try{if(t)parent.postMessage(m,"*",t);else parent.postMessage(m,"*");}catch(e){}}' +
    'window.addEventListener("message",function(e){if(e.source!==parent)return;var m=e.data;if(!m||m.n1r!==1)return;' +
    'if(m.t==="abort"){var a=reqs[m.id];if(a){delete reqs[m.id];try{a.abort();}catch(x){}}return;}' +
    'if(m.t!=="req")return;var x=new XMLHttpRequest();reqs[m.id]=x;' +
    'try{x.open(m.method,m.url,true);}catch(err){post({n1r:1,id:m.id,t:"error",msg:String(err)});return;}' +
    'x.responseType=(m.rt==="arraybuffer"||m.rt==="blob")?"arraybuffer":"text";' +
    'if(m.timeout)x.timeout=m.timeout;x.withCredentials=!!m.wc;' +
    'for(var i=0;i<m.h.length;i++){try{x.setRequestHeader(m.h[i][0],m.h[i][1]);}catch(z){}}' +
    'var hs=false,lp=0;' +
    'x.onreadystatechange=function(){if(x.readyState>=2&&!hs){hs=true;post({n1r:1,id:m.id,t:"head",status:x.status,st:x.statusText,hd:x.getAllResponseHeaders(),url:x.responseURL});}};' +
    'x.onprogress=function(ev){var n=Date.now();if(n-lp>250){lp=n;post({n1r:1,id:m.id,t:"prog",l:ev.loaded,tt:ev.lengthComputable?ev.total:0});}};' +
    'x.onload=function(){if(!reqs[m.id])return;delete reqs[m.id];var r=x.response;post({n1r:1,id:m.id,t:"done",status:x.status,st:x.statusText,hd:x.getAllResponseHeaders(),url:x.responseURL,r:r},(r instanceof ArrayBuffer)?[r]:null);};' +
    'x.onerror=function(){if(!reqs[m.id])return;delete reqs[m.id];post({n1r:1,id:m.id,t:"error"});};' +
    'x.ontimeout=function(){if(!reqs[m.id])return;delete reqs[m.id];post({n1r:1,id:m.id,t:"timeout"});};' +
    'try{x.send(m.b==null?null:m.b);}catch(err){delete reqs[m.id];post({n1r:1,id:m.id,t:"error",msg:String(err)});}});' +
    'post({n1r:1,t:"ready"});})();<\/script></body></html>';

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
    else if (m.t === 'done') { delete relayPending[m.id]; fx._done(m.status, m.st, m.hd, m.url, m.r); }
    else if (m.t === 'error' || m.t === 'timeout') { delete relayPending[m.id]; fx._fail(m.t); }
  }, false);
  startRelay();
  setTimeout(function () { if (!relayReady) stats.relay = 'NICHT bereit'; }, 8000);

  // =====================================================================
  // XMLHttpRequest-Huelle (Relay fuer YouTube/Video, sonst normales XHR)
  // =====================================================================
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
          x.open(method, url, true);
          x.responseType = 'arraybuffer';
          x.withCredentials = init.credentials === 'include';
          for (var i = 0; i < headers.length; i++) x.setRequestHeader(headers[i][0], headers[i][1]);
          x.onload = function () {
            try {
              var hs = new NativeHeaders();
              var lines = (x._rh || '').split(/\r?\n/);
              for (var j = 0; j < lines.length; j++) {
                var p = lines[j].indexOf(':');
                if (p > 0) {
                  var hn = lines[j].slice(0, p).trim();
                  if (/^set-cookie2?$/i.test(hn)) continue;
                  try { hs.append(hn, lines[j].slice(p + 1).trim()); } catch (e) {}
                }
              }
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
  // =====================================================================
  // Punkte-Fix: YouTube setzt die Trennpunkte "•" per CSS (z. B. .xyz:before{content:"•"}).
  // Auf dem Hisense erscheint dahinter ein schwarzes Kaestchen. Beim Laden des
  // YouTube-Stylesheets werden diese Regeln automatisch erkannt (auch nach
  // YouTube-Updates mit neuen Klassennamen) und der Punkt wird als kleiner
  // runder CSS-Punkt gezeichnet, ohne Schriftzeichen. Kostet nur einmal beim Start.
  // =====================================================================
  var DOT_CONTENT = /content:\s*(["'])\s*(?:\u2022|\u00b7|\\0*2022|\\0*[bB]7)\s*\1/g;
  var DOT_BASE = 'content:""!important;display:inline-block!important;width:.27em!important;height:.27em!important;' +
    'min-width:0!important;padding:0!important;border:0!important;border-radius:50%!important;' +
    'background-color:currentColor!important;background-image:none!important;box-shadow:none!important;' +
    'text-shadow:none!important;vertical-align:middle!important;margin-left:.07em!important;';
  // Punkt-Schrift: der Hisense zeichnet "•" aus einer Ersatzschrift mit schwarzem Kasten.
  // Eigene Mini-Schrift (720 Bytes, nur "•" und "·") wird per unicode-range an
  // YouTubes Schriften gehaengt, damit nie die Ersatzschrift benutzt wird.
  var DOT_FONT_B64 = 'AAEAAAAKAIAAAwAgT1MvMmnMxIwAAAEoAAAAYGNtYXCoQbjWAAABqAAAAKRnbHlmFUqHkAAAAmAAAABmaGVhZC8M6+QAAACsAAAANmhoZWEE/wFHAAAA5AAAACRobXR4BtYAfgAAAYgAAAAgbG9jYQC2AMwAAAJMAAAAFG1heHAACwASAAABCAAAACBuYW1lYr1zIgAAAsgAAABmcG9zdLiqNF0AAAMwAAAAUgABAAAAAQAAqNFi118PPPUAAwPoAAAAAOdMVCkAAAAA50xUKQA/AOkBHwHJAAAAAwACAAAAAAAAAAEAAAOf/wwAAAH0AD8APwEfAAEAAAAAAAAAAAAAAAAAAAAHAAEAAAAJABAAAQAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAwEkAZAABQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACCAAQgQAAAABgAAAAAPz8/PwAAAKD/ZQOf/wwAAAOfAPQAAAAAAAAAAAIQAscAAAAgAAAB9AAAAV4APwD6AD8A+gAAAMgAAADIAAAAAAAAAAAAAAAAAAIAAAADAAAAFAADAAEAAAAUAAQAkAAAACAAIAAEAAAAoAC3A4cgCSALICIgJyAvIGAiGSLFJc8w+/7//2X//wAAAKAAtwOHIAkgCyAiICcgLyBgIhkixSXPMPv+//9l////Y/9L/Hvf+9/739/f29/W36fd6N092jLPBwEJAJ0AAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAdADMAMwAzADMAMwAzADMAAQA/AOkBHwHJAA8AAAEUBgYjIiYmNTQ2NjMyFhYBHx4zHx8zHh4zHx8zHgFZHzMeHjMfHzMeHjMAAAEAPwEbALsBlwALAAATFAYjIiY1NDYzMha7JBoaJCQaGiQBWRokJBoaJCQAAAAAAAQANgABAAAAAAABAAkAAAABAAAAAAACAAcACQADAAEECQABABIAEAADAAEECQACAA4AIk4xVFIwIERvdFJlZ3VsYXIATgAxAFQAUgAwACAARABvAHQAUgBlAGcAdQBsAGEAcgAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACQAAAIcAwwECAQMBBAEFAQYBBwRuYnNwBnRoaW5zcAVubmJzcAR6d3NwAndqA2JvbQAA';
  var dotFontUrl = null;
  function dotFontFaces(css) {
    var fams = [];
    if (/@font-face\s*{[^}]*font-family:\s*["']?Roboto["']?\s*;/.test(css)) fams.push('Roboto');
    if (/@font-face\s*{[^}]*font-family:\s*["']?YTSans["']?\s*;/.test(css)) fams.push('YTSans');
    if (!fams.length) return '';
    if (!dotFontUrl) {
      try {
        var bin = atob(DOT_FONT_B64), u8 = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        dotFontUrl = URL.createObjectURL(new Blob([u8], { type: 'font/ttf' }));
      } catch (e) { dotFontUrl = 'data:font/ttf;base64,' + DOT_FONT_B64; }
    }
    var out = '', ws = [400, 500, 700];
    for (var f = 0; f < fams.length; f++) {
      for (var k = 0; k < ws.length; k++) {
        out += '@font-face{font-family:' + fams[f] + ';font-style:normal;font-weight:' + ws[k] +
          ';src:url(' + dotFontUrl + ') format("truetype");unicode-range:U+2022,U+2219,U+25CF,U+00B7,U+22C5,U+2027,U+0387,U+30FB,U+FF65,U+00A0,U+2009,U+202F,U+200B,U+2060,U+FEFF}\n';
      }
    }
    stats.dotFont = (stats.dotFont || 0) + fams.length;
    return '\n/* N1TR0 Punkt-Schrift */\n' + out;
  }
  function patchDots(css) {
    var out = [], seen = {}, m;
    DOT_CONTENT.lastIndex = 0;
    while ((m = DOT_CONTENT.exec(css))) {
      var open = css.lastIndexOf('{', m.index);
      if (open < 0 || css.lastIndexOf('}', m.index) > open) continue;
      var start = Math.max(css.lastIndexOf('}', open), css.lastIndexOf('{', open - 1)) + 1;
      var sel = css.slice(start, open).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s+|\s+$/g, '');
      if (!sel || sel.charAt(0) === '@' || !/:(?::)?(?:before|after)/i.test(sel) || sel.length > 400 || seen[sel]) continue;
      if (out.length >= 30) break;
      seen[sel] = 1;
      var close = css.indexOf('}', m.index);
      var decl = css.slice(open + 1, close < 0 ? css.length : close);
      var mr = /margin-right:\s*([^;!}]+)/.exec(decl);
      var extra = 'margin-right:' + (mr ? 'calc(' + mr[1].replace(/\s+$/, '') + ' + .07em)' : '.07em') + '!important;';
      // frei positionierte Listenpunkte: Punkt auf Zeilenmitte setzen
      if (/position:\s*absolute/.test(decl) && !/(^|[;\s])top:/.test(decl)) extra += 'top:.55em!important;';
      out.push(sel + '{' + DOT_BASE + extra + '}');
    }
    if (!out.length) return css;
    stats.dots = (stats.dots || 0) + out.length;
    return css + '\n/* N1TR0 Punkte-Fix */\n' + out.join('\n') + '\n';
  }
  function loadCssWithFonts(link, url, nativeSet) {
    getCss(url, function (css) {
      if (!css) { nativeSet.call(link, url); return; }
      css = css.replace(/url\((['"]?)\/\/(?!\/)/g, 'url($1https://').replace(/url\((['"]?)\/(?!\/)/g, 'url($1' + YT + '/');
      try { css = patchDots(css); } catch (e) {}
      try { css += dotFontFaces(css); } catch (e) {}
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
  // Diagnose (nur mit Infokasten): untersucht den obersten sichtbaren Text-Punkt
  var diagTick = 0;
  function dDesc(el) {
    if (!el || !el.tagName) return '?';
    var c = typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
    return (el.tagName.toLowerCase() + (c ? '.' + c : '')).slice(0, 34);
  }
  function dBg(el) {
    try {
      var cs = w.getComputedStyle(el), bg = cs.backgroundColor || '';
      var img = cs.backgroundImage && cs.backgroundImage !== 'none' ? '+img' : '';
      return (/^rgba\(\d+, \d+, \d+, 0\)$|^transparent$/.test(bg) ? 'leer' : bg.replace(/\s+/g, '')) + img;
    } catch (e) { return '?'; }
  }
  // Sonderzeichen = alles, was keine normale Schrift-/Satzzeichen ist (Umlaute, „“ – … € ausgenommen)
  var COMMON = { 0x2013: 1, 0x2014: 1, 0x2018: 1, 0x2019: 1, 0x201a: 1, 0x201c: 1, 0x201d: 1, 0x201e: 1, 0x2026: 1, 0x20ac: 1 };
  function isSpecial(c) {
    if (c === 0xa0 || c === 0xb7 || c === 0x387) return true;
    if (c >= 0xe000 && c <= 0xf8ff) return false;           // YouTube-Icons
    if (c >= 0x2000 && c <= 0x2bff) return !COMMON[c];
    return (c >= 0x2e00 && c <= 0x2e7f) || (c >= 0x3000 && c <= 0x30ff) || (c >= 0xff00 && c <= 0xffef) || (c >= 0xd800 && c <= 0xdbff);
  }
  function dotDiag() {
    if (!d.body || !d.createTreeWalker || !d.createRange) return '';
    var rg = d.createRange(), cnt = 0, shadows = 0, best = null, bi = -1, bt = 1e9, hits = 0;
    function walk(root) {
      var wk = d.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null, false), n;
      while ((n = wk.nextNode()) && cnt < 20000) {
        if (n.nodeType === 1) { if (n.shadowRoot) { shadows++; walk(n.shadowRoot); } continue; }
        cnt++;
        var v = n.nodeValue;
        for (var i = 0; i < v.length; i++) {
          if (!isSpecial(v.charCodeAt(i))) continue;
          var r = null;
          try { rg.setStart(n, i); rg.setEnd(n, i + 1); r = rg.getBoundingClientRect(); } catch (e) { r = null; }
          if (r && r.width && r.top >= 0 && r.top < (w.innerHeight || 1080)) { hits++; if (r.top < bt) { bt = r.top; best = n; bi = i; } }
          break;
        }
      }
    }
    walk(d.body);
    var extra = 'Shadow ' + shadows + ' | Canvas ' + d.getElementsByTagName('canvas').length + ' | Text-Knoten ' + cnt;
    var fontSt = '-';
    try { if (d.fonts && d.fonts.forEach) d.fonts.forEach(function (ff2) { if (/2022/i.test(ff2.unicodeRange || '') && fontSt !== 'loaded') fontSt = ff2.status; }); } catch (e) {}
    extra += ' | Schrift ' + (stats.dotFont || 0) + ' ' + fontSt;
    if (!best) return 'kein Sonderzeichen sichtbar\n' + extra;
    var v2 = best.nodeValue, codes = [], all = [];
    for (var k = Math.max(0, bi - 2); k < Math.min(v2.length, bi + 3); k++) codes.push(v2.charCodeAt(k).toString(16));
    for (var j = 0; j < v2.length && all.length < 6; j++) {
      var cc = v2.charCodeAt(j);
      if (isSpecial(cc) && all.indexOf(cc.toString(16)) === -1) all.push(cc.toString(16));
    }
    var p = best.parentNode, cs = null;
    try { cs = w.getComputedStyle(p); } catch (e) {}
    return 'oben y' + Math.round(bt) + ': ' + codes.join(' ') + ' | ' + dDesc(p) + ' | ' + (cs ? String(cs.fontFamily).split(',')[0] + ' ' + cs.fontSize : '') +
      '\nSonderzeichen dort: ' + all.join(' ') + ' | Treffer ' + hits + '\n' + extra;
  }
  // Zerlegt die Metadaten-Zeile ("... Aufrufe") oben im Bild: Elemente, CSS-Zeichen, Hintergruende
  function hx(t, max) {
    var o = [];
    for (var i = 0; i < t.length && o.length < max; i++) { var c = t.charCodeAt(i); if (c > 126) o.push(c.toString(16)); }
    return o.join(',');
  }
  function pseu(el, which) {
    try {
      var ps = w.getComputedStyle(el, which), c = ps.content;
      if (!c || c === 'none' || c === 'normal') return '';
      var inner = c.replace(/^["']|["']$/g, '');
      var t = which.charAt(2) + ':' + (inner.length ? (hx(inner, 3) || inner.slice(0, 4)) : '""');
      var bg = ps.backgroundColor;
      if (bg && !/^rgba\(\d+, \d+, \d+, 0\)$|^transparent$/.test(bg)) t += '/bg' + bg.replace(/\s+/g, '');
      if (inner === '' || /^[\ue000-\uf8ff]/.test(inner)) t += '/' + Math.round(parseFloat(ps.width) || 0) + 'x' + Math.round(parseFloat(ps.height) || 0) + '/' + String(ps.fontFamily).split(',')[0].slice(0, 12);
      return t;
    } catch (e) { return ''; }
  }
  function lineDump() {
    var wk = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT, null, false), n, rg = d.createRange(), hit = null;
    while ((n = wk.nextNode())) {
      if (!/Aufruf|views|Wiedergabe/i.test(n.nodeValue)) continue;
      var r = null;
      try { rg.selectNodeContents(n); r = rg.getBoundingClientRect(); } catch (e) { r = null; }
      if (!r || !r.width || r.top < 0 || r.top > (w.innerHeight || 1080) * 0.45) continue;
      hit = n; break;
    }
    if (!hit) return 'Zeile: nicht gefunden';
    var L = hit.parentNode, own = (hit.nodeValue || '').length;
    for (var up = 0; up < 5 && L.parentNode && L.parentNode !== d.body; up++) {
      if ((L.textContent || '').length > own + 8) break;
      L = L.parentNode;
    }
    var out = [], count = 0;
    function dump(el, depth) {
      for (var c = el.firstChild; c && count < 30; c = c.nextSibling) {
        count++;
        if (c.nodeType === 3) {
          var t = c.nodeValue;
          if (!/\S/.test(t)) { out.push('_'); continue; }
          var h = hx(t, 3);
          out.push('"' + t.replace(/^\s+/, '').slice(0, 5) + (h ? '{' + h + '}' : '') + '"');
        } else if (c.nodeType === 1) {
          var info = dDesc(c).slice(0, 22), bg = dBg(c), b = pseu(c, '::before'), af = pseu(c, '::after');
          if (bg !== 'leer') info += ' bg' + bg;
          if (b) info += ' ' + b;
          if (af) info += ' ' + af;
          if (!(c.textContent || '').length) info += ' ' + c.offsetWidth + 'x' + c.offsetHeight;
          if (c.firstChild && depth < 4) { out.push('[' + info); dump(c, depth + 1); out.push(']'); }
          else out.push('[' + info + ']');
        }
      }
    }
    var lb = pseu(L, '::before');
    out.push('Zeile ' + dDesc(L) + ' bg' + dBg(L) + (lb ? ' ' + lb : '') + ':');
    dump(L, 0);
    var txt = out.join(' '), lines = [];
    while (txt.length && lines.length < 7) { lines.push(txt.slice(0, 95)); txt = txt.slice(95); }
    return lines.join('\n');
  }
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
    if (diagTick++ % 3 === 0) { try { stats.dotDiag = dotDiag(); } catch (e) {} try { stats.lineDump = lineDump(); } catch (e) { stats.lineDump = 'Zeile: Fehler ' + e; } }
    box.textContent = 'N1TR0 v' + (cfg.version || '?') + ' | ' + (cfg.uiMode || 'animation') + ' | ' + (stats.mode || 'Relay') + ' | Relay: ' + stats.relay + ' (' + stats.relayed + ') | Schriften: ' + stats.fonts + '\n' +
      'API ok: ' + stats.apiOk + ' | Fehler: ' + stats.apiFail + (stats.last ? ' (letzter: ' + stats.last + ')' : '') + '\n' +
      'Verlauf ok: ' + hist.ok + ' | Fehler: ' + hist.fail + ' | Anmeldung: ' + (currentBearer() ? 'ja' : 'nein') +
      ' | Punkte-Fix: ' + (stats.dots || 0) +
      '\nPunkt-Zeichen: ' + (stats.dotDiag || '...') +
      '\n' + (stats.lineDump || '') +
      (stats.errors.length ? '\nJS: ' + stats.errors.join('\nJS: ') : '');
  }
  // Infokasten nur im Test-Modus (App-Adresse mit ?debug=1), im normalen Betrieb unsichtbar
  if (showInfo) boxTimer = w.setInterval(showBox, 2000);

  try { localStorage.removeItem('n1tro-dotfix-v1'); } catch (e) {}
})(window, document);
