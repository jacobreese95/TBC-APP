/* TBC App – Firebase Cloud Messaging service worker (background push).
 * Registered by push.js at scope /firebase-cloud-messaging-push-scope so it does not
 * replace the offline service worker (/sw.js). */
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyChN8xvRz0R2Zo6NUEeHRBHib2XoxVb4nE",
  authDomain: "tbc-app-60125.firebaseapp.com",
  projectId: "tbc-app-60125",
  storageBucket: "tbc-app-60125.firebasestorage.app",
  messagingSenderId: "813699285807",
  appId: "1:813699285807:web:50216bcc58355a49ca97da"
});

var messaging = firebase.messaging();

messaging.onBackgroundMessage(function (payload) {
  var n = (payload && payload.notification) || {};
  var data = (payload && payload.data) || {};
  // Messages that already carry a notification are shown by the browser/FCM itself.
  if (n.title && payload.notification && payload.from) return;
  self.registration.showNotification(n.title || data.title || 'TBC Church App', {
    body: n.body || data.body || '',
    icon: '/app-icon-519.png',
    badge: '/app-icon.png',
    data: { link: data.link || '/index.html' }
  });
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var link = (event.notification.data && event.notification.data.link) || '/index.html';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        if ('focus' in list[i]) { list[i].navigate(link); return list[i].focus(); }
      }
      return clients.openWindow(link);
    })
  );
});
