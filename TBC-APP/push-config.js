/* TBC App – web push (FCM) public configuration.
 *
 * TBC_FCM_VAPID_KEY is the *public* Web Push certificate key from:
 *   Firebase console > Project settings > Cloud Messaging > Web Push certificates > Key pair
 * It is safe to ship in client code, but it must come from Jacob's console.
 * Leave the placeholder as-is until then: push stays disabled and the app works normally.
 */
window.TBC_FCM_VAPID_KEY = 'REPLACE_WITH_FIREBASE_WEB_PUSH_VAPID_PUBLIC_KEY';
