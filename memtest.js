/* N1TR0 Speichertest (einmalig, ES5): misst, wie viel Videospeicher der TV-Browser
 * fuer 4K60 HDR (VP9 Profil 2) hergibt. Haengt eine 3,5-s-Testdatei (4K60 HDR,
 * ca. 32 Mbit/s) immer wieder an, ohne abzuspielen, bis der TV "voll" meldet.
 * Danach in kleinen Stuecken weiter, um die Grenze genau zu treffen.
 */
(function (w, d) {
  'use strict';
  var TYPE_HDR = 'video/webm; codecs="vp09.02.51.10.01.09.16.09.00"';
  var TYPE_VP9 = 'video/webm; codecs="vp9"';
  var FILE = 'memtest.webm', DUR = 3.5, PIECE = 524288, MAX_BYTES = 629145600;

  w.N1TR0_MEMTEST = function (statusEl, probeEl, done) {
    var lines = [], t0 = Date.now(), finished = false, v = null, ms = null, url = null;
    function mb(b) { return (b / 1048576).toFixed(1) + ' MB'; }
    function show(head, extra) {
      statusEl.className = '';
      statusEl.innerHTML = head;
      probeEl.textContent = lines.concat(extra ? [extra] : []).join('\n');
    }
    function add(l) { lines.push(l); show(statusEl.innerHTML); }
    function cleanup() {
      try { if (v) { v.removeAttribute('src'); v.load(); if (v.parentNode) v.parentNode.removeChild(v); } } catch (e) {}
      try { if (url) URL.revokeObjectURL(url); } catch (e) {}
      v = ms = null;
    }
    function finish(head) {
      if (finished) return;
      finished = true;
      cleanup();
      lines.push('');
      lines.push('Dauer: ' + Math.round((Date.now() - t0) / 1000) + ' s');
      show(head + '<br><br><b>Bitte ein Foto machen, dann OK druecken - YouTube startet.</b>');
      d.onkeydown = function (e) {
        if (e.keyCode === 13) { d.onkeydown = null; probeEl.textContent = ''; done(); }
      };
    }
    setTimeout(function () { finish('Speichertest abgebrochen (Zeitlimit)'); }, 150000);

    show('N1TR0 Speichertest laeuft (ca. 1 Minute) ...');
    var MS = w.MediaSource || w.WebKitMediaSource;
    if (!MS) { add('MediaSource: fehlt'); finish('Speichertest nicht moeglich'); return; }
    var hdrOk = false, vp9Ok = false;
    try { hdrOk = MS.isTypeSupported(TYPE_HDR); vp9Ok = MS.isTypeSupported(TYPE_VP9); } catch (e) {}
    add('VP9 4K60 HDR moeglich: ' + (hdrOk ? 'ja' : 'nein') + ' | VP9: ' + (vp9Ok ? 'ja' : 'nein'));
    if (!hdrOk && !vp9Ok) { finish('Speichertest nicht moeglich'); return; }

    var x = new XMLHttpRequest();
    x.open('GET', FILE + '?t=' + Date.now(), true);
    x.responseType = 'arraybuffer';
    x.onprogress = function (ev) { if (!finished) show('N1TR0 Speichertest: lade Testvideo ... ' + mb(ev.loaded)); };
    x.onerror = function () { add('Testvideo nicht geladen (Netz)'); finish('Speichertest nicht moeglich'); };
    x.onload = function () {
      if (finished) return;
      if (x.status !== 200 || !x.response || x.response.byteLength < 1000000) { add('Testvideo fehlt (HTTP ' + x.status + ')'); finish('Speichertest nicht moeglich'); return; }
      run(new Uint8Array(x.response));
    };
    x.send();

    function run(data) {
      var size = data.byteLength, rate = size / DUR;
      add('Testvideo: ' + mb(size) + ' fuer ' + DUR + ' s (' + Math.round(rate * 8 / 1048576) + ' Mbit/s)');
      v = d.createElement('video');
      v.muted = true;
      v.style.cssText = 'position:absolute;left:0;top:0;width:2px;height:2px;opacity:0';
      d.body.appendChild(v);
      ms = new MS();
      url = URL.createObjectURL(ms);
      v.src = url;
      ms.addEventListener('sourceopen', function () {
        var sb;
        try { sb = ms.addSourceBuffer(hdrOk ? TYPE_HDR : TYPE_VP9); }
        catch (e) { add('Puffer anlegen: ' + (e.name || e)); finish('Speichertest nicht moeglich'); return; }
        var copy = 0, appended = 0, fullBlockFail = 0, phase = 'A', off = 0, shrink = 0, lastSec = 0, errEv = 0;
        function held() {
          var b = sb.buffered, s = 0;
          for (var i = 0; i < b.length; i++) s += b.end(i) - b.start(i);
          return s;
        }
        sb.addEventListener('error', function () { errEv++; });
        sb.addEventListener('updateend', function () {
          if (finished) return;
          var sec = held();
          if (phase === 'A') {
            if (sec < lastSec + DUR * 0.8) shrink++;          // TV hat selbst Daten verworfen
            lastSec = sec;
          }
          show('N1TR0 Speichertest: ' + mb(appended) + ' im Speicher (' + sec.toFixed(1) + ' s Video)');
          setTimeout(step, 30);
        });
        function report(reason) {
          var sec = held();
          lines.push('');
          lines.push('Ganzer 14-MB-Block abgelehnt ab: ' + (fullBlockFail ? mb(fullBlockFail) : '-'));
          lines.push('Videospeicher TV-Browser: ' + mb(appended) + '  (' + sec.toFixed(1) + ' s 4K60 HDR)');
          if (shrink) lines.push('Achtung: TV hat ' + shrink + 'x selbst Daten verworfen');
          if (errEv) lines.push('Fehler-Ereignisse: ' + errEv);
          lines.push('Ende: ' + reason);
          finish('Speichertest fertig');
        }
        function step() {
          if (finished) return;
          if (sb.updating) { setTimeout(step, 30); return; }
          if (appended >= MAX_BYTES) { report('keine Grenze bis ' + mb(MAX_BYTES)); return; }
          var chunk;
          if (phase === 'A') {
            try { sb.timestampOffset = copy * DUR; } catch (e) {}
            chunk = data;
          } else {
            if (off === 0) { try { sb.timestampOffset = copy * DUR; } catch (e) {} }
            chunk = data.subarray(off, Math.min(off + PIECE, size));
          }
          try {
            sb.appendBuffer(chunk);
          } catch (e) {
            if (e && (e.name === 'QuotaExceededError' || e.code === 22)) {
              if (phase === 'A') { fullBlockFail = appended; phase = 'B'; off = 0; setTimeout(step, 30); return; }
              report('Speicher voll'); return;
            }
            report('Fehler ' + (e && e.name || e)); return;
          }
          appended += chunk.byteLength;
          if (phase === 'A') copy++;
          else { off += chunk.byteLength; if (off >= size) { off = 0; copy++; } }
        }
        step();
      }, false);
    }
  };
})(window, document);
