/* Shared hamburger + home logo for Bible chapter pages */
(function () {
  function toggleMenu() {
    var drawer = document.getElementById('navDrawer');
    var overlay = document.getElementById('navOverlay');
    if (drawer) drawer.classList.toggle('open');
    if (overlay) overlay.classList.toggle('open');
  }
  window.toggleMenu = toggleMenu;

  // Logo button styles come from home-logo.css (imported by bible/style.css).

  var html =
    '<button class="hamburger" onclick="toggleMenu()" aria-label="Open menu">' +
    '<span></span><span></span><span></span></button>' +
    '<div class="nav-overlay" id="navOverlay" onclick="toggleMenu()"></div>' +
    '<div class="nav-drawer" id="navDrawer">' +
    '<a href="../../../../index.html">Home</a>' +
    '<a href="../../../../about.html">About Us</a>' +
    '<a href="../../../../calendar.html">Calendar</a>' +
    '<a href="../../../../chat.html">Ministry Chats</a>' +
    '<a href="../../../index.html">Bible</a>' +
    '<a href="../../../../give.html">Give on Tithe.ly</a>' +
    '<a href="../../../../sermons.html">Sermons & Live Streams</a>' +
    '<a href="../../../../soul-winning.html">Soul Winning</a>' +
    '<a href="../../../../profile.html">Profile</a>' +
    '<a href="../../../../admin.html" id="drawer-admin" style="display:none;">Admin</a>' +
    '<a href="#" onclick="signOutUser().then(() => window.location.href=\'../../../../index.html\')">Logout</a>' +
    '</div>' +
    '<a id="home-logo-btn" class="home-logo-btn" href="../../../../index.html" title="Home" aria-label="Go to home">' +
    '<img src="../../../../tbc-logo-clear-mark.png" alt="TBC Home" width="176" height="176">' +
    '</a>';

  function logoHtml() {
    return '<a id="home-logo-btn" class="home-logo-btn" href="../../../../index.html" title="Home" aria-label="Go to home">' +
      '<img src="../../../../tbc-logo-clear-mark.png" alt="TBC Home" width="176" height="176"></a>';
  }

  function injectNavChrome() {
    if (!document.getElementById('navDrawer')) {
      // Add the menu; add the logo only if the page does not already have one.
      var hasLogo = !!document.querySelector('.home-logo-btn');
      var navOnly = html.replace(logoHtml(), '');
      document.body.insertAdjacentHTML('afterbegin', hasLogo ? navOnly : html);
    }
    if (!document.querySelector('.home-logo-btn')) {
      document.body.insertAdjacentHTML('afterbegin', logoHtml());
    }
  }

  function loadChrome() {
    if (document.querySelector('script[src*="bible-chrome.js"]')) return;
    var s = document.createElement('script');
    s.src = '../../../bible-chrome.js';
    document.body.appendChild(s);
  }

  function run() {
    injectNavChrome();
    loadChrome();
  }

  if (document.body) {
    run();
  } else {
    document.addEventListener('DOMContentLoaded', run);
  }

  setTimeout(async function () {
    if (typeof firebase === 'undefined') return;
    try {
      var user = firebase.auth().currentUser;
      if (user) {
        var snap = await firebase.firestore().collection('users').doc(user.uid).get();
        if (snap.exists && snap.data().role === 'admin') {
          var adminLink = document.getElementById('drawer-admin');
          if (adminLink) adminLink.style.display = 'block';
        }
      }
    } catch (e) {}
  }, 800);
})();
