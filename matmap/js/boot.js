// Loading screen guard (plain script, not a module, so it runs even when the
// app's modules are stuck or fail). index.html shows "Loading MatMap…" right
// away; js/app.js removes it once the first tab is drawn. If that hasn't
// happened after 8 s, or a script fails to load, show an error + Try again.
(function () {
  var WAIT_MS = 8000;
  var box = document.getElementById('mm-boot');
  if (!box) return;
  var ready = function () { return document.documentElement.dataset.mmReady === '1'; };

  function fail() {
    if (ready() || !document.body.contains(box)) return;
    box.querySelector('.mm-boot-msg').textContent = "Couldn't load MatMap. Check your connection.";
    var btn = document.getElementById('mm-boot-retry');
    btn.hidden = false;
    btn.onclick = function () { location.reload(); };
    btn.focus();
  }

  setTimeout(fail, WAIT_MS);
  // A script that fails to load (e.g. the CDN), or an error while the app starts.
  window.addEventListener('error', function (e) {
    if (ready()) return;
    if (e.target instanceof HTMLScriptElement || e instanceof ErrorEvent) fail();
  }, true);
}());
