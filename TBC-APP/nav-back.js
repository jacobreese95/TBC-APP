/* Consistent back link for inner pages (ux/nav-back).
   Each inner page has <a class="back-link" data-nav-back href="...home..."> as the first
   element of its content. Clicking it goes back in history when the previous page was
   inside the app; otherwise it follows the href (home, or the parent page in the Bible).
   The href keeps working with no JavaScript, middle-click and open-in-new-tab. */
(function () {
  var KEY = 'tbc-nav-depth';

  function sameOriginReferrer() {
    try {
      if (!document.referrer) return false;
      return new URL(document.referrer).origin === window.location.origin;
    } catch (e) { return false; }
  }

  // Pages opened inside this tab from within the app since it was opened.
  function depth() {
    try { return parseInt(sessionStorage.getItem(KEY) || '0', 10) || 0; } catch (e) { return 0; }
  }
  function setDepth(n) {
    try { sessionStorage.setItem(KEY, String(Math.max(0, n))); } catch (e) {}
  }

  function navType() {
    try {
      var e = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
      return e ? e.type : 'navigate';
    } catch (err) { return 'navigate'; }
  }

  var type = navType();
  if (type === 'back_forward') {
    setDepth(depth() - 1);
  } else if (type === 'navigate') {
    setDepth(sameOriginReferrer() ? depth() + 1 : 0);
  }
  // reload: keep the stored depth

  function cameFromInsideApp() {
    return depth() > 0 && window.history.length > 1;
  }

  function wire(link) {
    if (link.getAttribute('data-nav-wired')) return;
    link.setAttribute('data-nav-wired', '1');
    link.addEventListener('click', function (ev) {
      if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      if (!cameFromInsideApp()) return; // follow href (home or parent)
      ev.preventDefault();
      window.history.back();
    });
  }

  function init() {
    var links = document.querySelectorAll('a[data-nav-back]');
    for (var i = 0; i < links.length; i++) {
      var link = links[i];
      wire(link);
      var fromInside = cameFromInsideApp();
      link.setAttribute('data-back-mode', fromInside ? 'history' : 'href');
      if (fromInside) {
        link.textContent = '\u2190 Back';
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
  // Page scripts (e.g. the Bible reader) may relabel their back link while loading.
  window.addEventListener('load', init);
})();
