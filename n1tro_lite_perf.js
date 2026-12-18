/* N1TR0 Lite v0.1 - passive ES5 diagnose, no UI by default. */
(function (w, d) {
  'use strict';
  var debug = /[?&]n1trodebug=1(?:&|$)/.test(w.location.search || '');
  var state = { started: Date.now(), videoChanges: 0, waits: 0, stalls: 0,
    errors: 0, lastEvent: 'bereit', position: 0, lastProgress: Date.now() };
  var video = null, box = null;
  function mb(v) { return typeof v === 'number' ? (v / 1048576).toFixed(1) : 'n/a'; }
  function record(label) {
    state.lastEvent = label;
    if (label === 'waiting') state.waits++;
    if (label === 'stalled') state.stalls++;
    if (label === 'error') state.errors++;
  }
  function attachVideo() {
    var current = d.querySelector('video');
    if (current === video) return;
    if (video) {
      video.removeEventListener('waiting', waitEvent, false);
      video.removeEventListener('stalled', stallEvent, false);
      video.removeEventListener('error', errorEvent, false);
      video.removeEventListener('playing', playingEvent, false);
    }
    video = current;
    if (!video) return;
    state.videoChanges++;
    state.position = video.currentTime || 0;
    state.lastProgress = Date.now();
    video.addEventListener('waiting', waitEvent, false);
    video.addEventListener('stalled', stallEvent, false);
    video.addEventListener('error', errorEvent, false);
    video.addEventListener('playing', playingEvent, false);
  }
  function waitEvent(){record('waiting');}
  function stallEvent(){record('stalled');}
  function errorEvent(){record('error');}
  function playingEvent(){record('playing');}
  function createBox() {
    if (box || !d.body) return;
    box = d.createElement('div');
    box.style.cssText = 'position:fixed;right:9px;bottom:9px;background:rgba(0,0,0,.83);'+
      'color:#8ef7c9;font:17px monospace;padding:12px;z-index:2147483640;'+
      'pointer-events:none;white-space:pre;max-width:65vw';
    d.body.appendChild(box);
  }
  function poll() {
    attachVideo();
    if (video && !video.paused && !video.ended) {
      if (Math.abs((video.currentTime || 0) - state.position) > 0.25) {
        state.lastProgress = Date.now();
        state.position = video.currentTime || 0;
      }
    }
    if (!debug) return;
    createBox();
    var heap = (w.performance && w.performance.memory) ? w.performance.memory.usedJSHeapSize : null;
    var stuck = video && !video.paused && !video.ended ? Math.floor((Date.now() - state.lastProgress) / 1000) : 0;
    var status = 'N1TR0 | YouTube lite DIAG\nVideoelement: ' + (video ? 'Ja' : 'Nein') +
      ' | Neuanlagen: ' + state.videoChanges + '\nWarten: ' + state.waits +
      ' | Stalls: ' + state.stalls + ' | Fehler: ' + state.errors +
      '\nLetztes Event: ' + state.lastEvent + '\nJS Heap: ' + mb(heap) +
      ' MB | ohne Fortschritt: ' + stuck + 's';
    if (video) status += '\nTime: ' + (video.currentTime || 0).toFixed(1) +
      ' | ReadyState: ' + video.readyState + ' | NetworkState: ' + video.networkState;
    if (box) box.textContent = status;
  }
  if (d.addEventListener) {
    w.setInterval(poll, 2500);
    w.addEventListener('pagehide', function () { if (box && box.parentNode) box.parentNode.removeChild(box); }, false);
  }
})(window, document);
