/* N1TR0 Stueckel-Test (einmalig, ES5): misst, wie schnell der TV Videodaten
 * "stueckweise" lesen kann. Im Opera-Browser geht das nur ueber Text mit
 * x-user-defined (jedes Byte als Zeichen) und anschliessendes Zurueckwandeln.
 * Quelle ist das Testvideo als lokale Blob-Adresse -> kein Netz, reine Rechenzeit.
 */
(function (w, d) {
  'use strict';
  var FILE = 'memtest.webm', NEED = 4.4;   // MB/s, die 4K60 HDR braucht

  w.N1TR0_STREAMTEST = function (statusEl, probeEl, done) {
    var lines = [], finished = false, t0 = Date.now();
    function now() { return w.performance && performance.now ? performance.now() : Date.now(); }
    function mb(b) { return (b / 1048576).toFixed(1) + ' MB'; }
    function show(head) { statusEl.className = ''; statusEl.innerHTML = head; probeEl.textContent = lines.join('\n'); }
    function finish(head) {
      if (finished) return;
      finished = true;
      lines.push('');
      lines.push('Dauer: ' + Math.round((Date.now() - t0) / 1000) + ' s');
      show(head + '<br><br><b>Bitte ein Foto machen, dann OK druecken - YouTube startet.</b>');
      d.onkeydown = function (e) { if (e.keyCode === 13) { d.onkeydown = null; probeEl.textContent = ''; done(); } };
    }
    setTimeout(function () { finish('Test abgebrochen (Zeitlimit)'); }, 180000);
    show('N1TR0 Stueckel-Test: lade Testvideo ...');

    var x = new XMLHttpRequest();
    x.open('GET', FILE + '?t=' + Date.now(), true);
    x.responseType = 'arraybuffer';
    x.onerror = function () { lines.push('Testvideo nicht geladen (Netz)'); finish('Test nicht moeglich'); };
    x.onload = function () {
      if (x.status !== 200 || !x.response || x.response.byteLength < 1000000) { lines.push('Testvideo fehlt (HTTP ' + x.status + ')'); finish('Test nicht moeglich'); return; }
      var data = new Uint8Array(x.response), url;
      try { url = URL.createObjectURL(new Blob([data])); } catch (e) { lines.push('Blob geht nicht: ' + e); finish('Test nicht moeglich'); return; }
      lines.push('Testvideo: ' + mb(data.byteLength));
      var runs = [], mode = ['ab', 'txt', 'txt', 'txt'], k = 0;
      function next() {
        if (finished) return;
        if (k >= mode.length) { report(); return; }
        var m = mode[k++];
        show('N1TR0 Stueckel-Test laeuft ... (' + k + '/' + mode.length + ')');
        setTimeout(function () { (m === 'ab' ? runAb : runTxt)(function (r) { runs.push(r); setTimeout(next, 300); }); }, 200);
      }
      // Vergleich: ganzer Block wie heute (arraybuffer)
      function runAb(cb) {
        var y = new XMLHttpRequest(), s = now();
        y.open('GET', url, true); y.responseType = 'arraybuffer';
        y.onload = function () { cb({ m: 'ab', ms: now() - s, ok: y.response && y.response.byteLength === data.byteLength }); };
        y.onerror = function () { cb({ m: 'ab', err: 1 }); };
        y.send();
      }
      // Stueckeln: Text x-user-defined, alle >= 1 MB bzw. 300 ms umwandeln (wie es das Relay taete)
      function runTxt(cb) {
        var y = new XMLHttpRequest(), s = now(), pos = 0, lastT = 0, work = 0, chunks = 0, bad = 0, lag = 0, lagMax = 0, tick = now();
        var probe = setInterval(function () { var t = now(), l = t - tick - 20; if (l > 0) { lag += l; if (l > lagMax) lagMax = l; } tick = t; }, 20);
        try { y.open('GET', url, true); y.overrideMimeType('text/plain; charset=x-user-defined'); y.responseType = 'text'; }
        catch (e) { clearInterval(probe); cb({ m: 'txt', err: 'override: ' + e }); return; }
        function pump(fin) {
          var a = now(), str;
          try { str = y.responseText; } catch (e) { return; }
          var n = str.length - pos;
          if (n <= 0 || (!fin && n < 1048576 && a - lastT < 300)) return;
          var u = new Uint8Array(n);
          for (var i = 0, q = pos; i < n; i++, q++) u[i] = str.charCodeAt(q);
          for (var j = 0; j < n; j += 4099) if (u[j] !== data[pos + j]) bad++;
          pos += n; chunks++; lastT = now(); work += lastT - a;
        }
        y.onprogress = function () { pump(false); };
        y.onload = function () {
          pump(true); clearInterval(probe);
          cb({ m: 'txt', ms: now() - s, work: work, chunks: chunks, ok: pos === data.byteLength && !bad, bad: bad, lag: lag, lagMax: lagMax });
        };
        y.onerror = function () { clearInterval(probe); cb({ m: 'txt', err: 'xhr' }); };
        y.send();
      }
      function report() {
        try { URL.revokeObjectURL(url); } catch (e) {}
        var size = data.byteLength / 1048576, ab = runs[0], best = null, i;
        lines.push('');
        if (ab && !ab.err) lines.push('Ganzer Block (heute): ' + Math.round(ab.ms) + ' ms  = ' + (size / (ab.ms / 1000)).toFixed(0) + ' MB/s');
        for (i = 1; i < runs.length; i++) {
          var r = runs[i];
          if (r.err) { lines.push('Stueckeln ' + i + ': Fehler ' + r.err); continue; }
          var rate = size / (r.ms / 1000);
          lines.push('Stueckeln ' + i + ': ' + Math.round(r.ms) + ' ms = ' + rate.toFixed(1) + ' MB/s | Umwandeln ' + Math.round(r.work) + ' ms | ' +
            r.chunks + ' Stuecke | Daten ' + (r.ok ? 'korrekt' : 'FALSCH (' + r.bad + ')') + ' | Haenger max ' + Math.round(r.lagMax) + ' ms');
          if (!best || r.ms < best.ms) best = r;
        }
        if (best) {
          var rate2 = size / (best.ms / 1000), load = Math.round(NEED / rate2 * 100);
          lines.push('');
          lines.push('4K60 HDR braucht ca. ' + NEED + ' MB/s -> TV waere damit zu ca. ' + load + ' % ausgelastet');
          lines.push(load <= 25 ? 'Ergebnis: machbar' : load <= 50 ? 'Ergebnis: knapp' : 'Ergebnis: zu langsam');
        }
        finish('Stueckel-Test fertig');
      }
      next();
    };
    x.send();
  };
})(window, document);
