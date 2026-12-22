(function () {
  // Copied from TBC-Website js/ministry-bar.js (main 08d87d6) for the app's public pages
  // (home, sermons, give, about), plus the site footer. App changes: image paths point to
  // img/logo/ in the app, and the Church link goes to the main church site (https://tbc-website.jacobreese95.workers.dev/).
  if (document.querySelector('.ministry-bar')) return;
  // Shared ministry bar standard (TBC Design Consistency Bot, Dec 21, 2026):
  // 240x80 logo boxes on desktop, 180x60 on mobile, object-fit: contain, on #7a8fac, label below.
  // Church wordmark and TBA eagle artwork about 64px tall (48px mobile); Generation One at 94% of its
  // fitted size so its artwork also lands at about 64px. All three rendered as white silhouettes.
  var style = document.createElement('style');
  style.textContent =
    '.ministry-bar{display:flex;justify-content:center;align-items:flex-start;gap:2.5rem;flex-wrap:wrap;background:#7a8fac;padding:2rem 1rem 2.4rem}' +
    '.ministry-bar a{display:flex;flex-direction:column;align-items:center;gap:.75rem;color:#0D1B40;text-decoration:none;font-weight:700;font-size:15.2px;letter-spacing:.04em;text-transform:uppercase}' +
    '.ministry-bar a:hover,.ministry-bar a:focus-visible{color:#0D1B40}' +
    '.ministry-bar a,.ministry-bar .label{color:#0D1B40;font-weight:700;font-size:15.2px;text-transform:uppercase;letter-spacing:.04em}' +
    '.ministry-bar a:hover,.ministry-bar .label:hover{text-decoration:underline;text-underline-offset:3px;text-decoration-thickness:2px}' +
    '.ministry-bar a:focus-visible,.ministry-bar .label:focus-visible{outline:2px solid #fff;outline-offset:2px;border-radius:4px}' +
    '@media (max-width:860px){.ministry-bar a,.ministry-bar .label{font-size:14px}}' +
    '.ministry-bar .ministry-logo{display:flex;align-items:center;justify-content:center;width:240px;height:80px;background:#7a8fac}' +
    '.ministry-bar .ministry-logo img{display:block;width:100%;height:100%;max-width:100%;object-fit:contain;background:transparent;border-radius:0;filter:brightness(0) invert(1)}' +
    '.ministry-bar .ministry-logo-genone img{width:94%;height:94%}' +
    '.ministry-bar .ministry-logo-academy img{width:90%;height:90%}' +
    '@media (max-width:760px){.ministry-bar{gap:1.5rem;padding:1.5rem 1rem 1.8rem}.ministry-bar .ministry-logo{width:180px;height:60px}.ministry-bar a,.ministry-bar .label{font-size:14px}}';
  style.textContent +=
    '.site-footer{background:#404040;color:#dcdcdc;padding:2.2rem 1rem 1.4rem;font-size:.95rem;line-height:1.55}' +
    '.site-footer .footer-grid{display:grid;gap:1.5rem;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));max-width:960px;margin:0 auto}' +
    '.site-footer h3{margin:0 0 .65rem;color:var(--on-color);font-size:1rem}' +
    '.site-footer p{margin:0 0 .5rem;color:#dcdcdc}' +
    '.site-footer a{color:#80b2de;text-decoration:none;display:inline-block;min-height:24px}' +
    '.site-footer a:hover,.site-footer a:focus-visible{color:var(--on-color);text-decoration:underline}' +
    '.site-footer .footer-bottom{max-width:960px;margin:1.75rem auto 0;padding-top:1rem;border-top:1px solid rgba(220,220,220,.18);font-size:.9rem;color:#b9c0c9;text-align:center}';
  document.head.appendChild(style);
  var bar = document.createElement('nav');
  bar.className = 'ministry-bar';
  bar.setAttribute('aria-label', 'Church ministries');
  bar.innerHTML =
    '<a href="https://tbc-website.jacobreese95.workers.dev/"><span class="ministry-logo ministry-logo-church"><img loading="lazy" decoding="async" src="img/logo/tbc-wordmark-160.png" srcset="img/logo/tbc-wordmark-160.png 1x, img/logo/tbc-wordmark-320.png 2x" alt="Temple Baptist Church" width="274" height="80"></span><span>Church</span></a>' +
    '<a href="https://generationoneict.com"><span class="ministry-logo ministry-logo-genone"><img loading="lazy" decoding="async" src="img/logo/gen-one-logo-160.png" srcset="img/logo/gen-one-logo-160.png 1x, img/logo/gen-one-logo-320.png 2x" alt="Generation One" width="252" height="80"></span><span>Generation One</span></a>' +
    '<a href="https://tbc-academy.jacobreese95.workers.dev"><span class="ministry-logo ministry-logo-academy"><img loading="lazy" decoding="async" src="img/logo/tba-eagle-256.png" alt="Temple Baptist Academy" width="80" height="80"></span><span>Academy</span></a>';
  // Site footer, copied from the main church site footer (TBC-Website index.html).
  if (!document.querySelector('.site-footer')) {
    var footer = document.createElement('footer');
    footer.className = 'site-footer';
    footer.innerHTML =
      '<div class="footer-grid">' +
      '<div><h3>Temple Baptist Church</h3><p>11801 E Lincoln St<br>Wichita, KS 67207</p><p><a href="tel:+13163480260">(316) 348-0260</a><br><a href="mailto:tbcwichita@gmail.com">tbcwichita@gmail.com</a></p></div>' +
      '<div><h3>Service Times</h3><p>Sunday School &mdash; 9:45 AM<br>Sunday Morning &mdash; 11:00 AM<br>Sunday Evening &mdash; 5:00 PM<br>Wednesday &mdash; 7:00 PM</p></div>' +
      '<div><h3>Quick Links</h3><p><a href="https://tbc-website.jacobreese95.workers.dev/">Church Website</a><br><a href="give.html">Give</a><br><a href="about.html">About</a><br><a href="sermons.html">Sermons &amp; Live</a></p></div>' +
      '</div>' +
      '<div class="footer-bottom"><p>&copy; ' + new Date().getFullYear() + ' Temple Baptist Church &middot; Wichita, Kansas</p></div>';
    document.body.appendChild(footer);
  }
  document.body.appendChild(bar);
})();
