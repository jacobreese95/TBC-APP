(function () {
  // Site footer for the app's public pages (home, sermons, give, about).
  // Copied from the main church site footer (TBC-Website index.html).
  // The bottom ministry bar (Church / Generation One / Academy links) was removed on Dec 22, 2026
  // (Jacob: the app will eventually be a native app). This file was ministry-bar.js.
  // The footer's Service Times column was removed on Dec 22, 2026 (Jacob: not needed at the bottom).
  // Service times stay on the About page and in the signed-out events empty state.
  if (document.querySelector('.site-footer')) return;
  var style = document.createElement('style');
  style.textContent =
    '.site-footer{background:#404040;color:#dcdcdc;padding:2.2rem 1rem 1.4rem;font-size:.95rem;line-height:1.55}' +
    '.site-footer .footer-grid{display:grid;gap:1.5rem;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));max-width:960px;margin:0 auto}' +
    '.site-footer h3{margin:0 0 .65rem;color:var(--on-color);font-size:1rem}' +
    '.site-footer p{margin:0 0 .5rem;color:#dcdcdc}' +
    '.site-footer a{color:#80b2de;text-decoration:none;display:inline-block;min-height:24px}' +
    '.site-footer a:hover,.site-footer a:focus-visible{color:var(--on-color);text-decoration:underline}' +
    '.site-footer .footer-bottom{max-width:960px;margin:1.75rem auto 0;padding-top:1rem;border-top:1px solid rgba(220,220,220,.18);font-size:.9rem;color:#b9c0c9;text-align:center}';
  document.head.appendChild(style);
  var footer = document.createElement('footer');
  footer.className = 'site-footer';
  footer.innerHTML =
    '<div class="footer-grid">' +
    '<div><h3>Temple Baptist Church</h3><p>11801 E Lincoln St<br>Wichita, KS 67207</p><p><a href="tel:+13163480260">(316) 348-0260</a><br><a href="mailto:tbcwichita@gmail.com">tbcwichita@gmail.com</a></p></div>' +
    '<div><h3>Quick Links</h3><p><a href="https://tbc-website.jacobreese95.workers.dev/">Church Website</a><br><a href="give.html">Give</a><br><a href="about.html">About</a><br><a href="sermons.html">Sermons &amp; Live</a></p></div>' +
    '</div>' +
    '<div class="footer-bottom"><p>&copy; ' + new Date().getFullYear() + ' Temple Baptist Church &middot; Wichita, Kansas</p></div>';
  document.body.appendChild(footer);
})();
