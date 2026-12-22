// Storage outage fallback (img-fallback.js).
// Firebase Storage can fail for any reason (for example HTTP 402 when billing is
// closed). This helper keys off image load errors and upload errors in general,
// not off one status code:
//   - a broken avatar <img> is replaced by an initials circle in the brand colours;
//   - a broken gallery/photo <img> is swapped for a neutral placeholder;
//   - upload/delete code uses friendlyUploadError() for a clear message.
// Image "error" events do not bubble, so one capture-phase listener on window
// covers images that are already on the page and images added later (chat, DMs,
// directory, gallery). Pages opt images in with data-fallback="avatar" (+
// data-fallback-name) or data-fallback="photo".
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.TBCImgFallback = api;
  if (typeof document !== 'undefined' && root && root.addEventListener) api.install(root);
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var UPLOAD_UNAVAILABLE_MSG = 'Photo uploads are temporarily unavailable. Please try again later.';

  // "Jane Doe" -> "JD", "Cher" -> "C", "  " / null -> "?"
  function initials(name) {
    var s = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
    if (!s || s.indexOf('@') !== -1 && s.indexOf(' ') === -1) {
      // An email address: use the first letter of the part before the @.
      if (s) s = s.split('@')[0];
    }
    var parts = s.split(' ').filter(function (p) { return /[\p{L}\p{N}]/u.test(p); });
    if (!parts.length) return '?';
    function first(p) {
      var m = p.match(/[\p{L}\p{N}]/u);
      return m ? m[0] : '';
    }
    var out = first(parts[0]);
    if (parts.length > 1) out += first(parts[parts.length - 1]);
    return out.toUpperCase() || '?';
  }

  function isAvatar(img) {
    if (img.getAttribute('data-fallback') === 'avatar') return true;
    var c = img.classList;
    return !!(c && (c.contains('dir-avatar') || c.contains('msg-avatar') || c.contains('dm-avatar') ||
                    c.contains('admin-avatar') || img.id === 'picImg'));
  }

  function isPhoto(img) {
    if (img.getAttribute('data-fallback') === 'photo') return true;
    if (img.id === 'lbImage' || img.id === 'homePhotoImg') return true;
    return !!(img.closest && img.closest('.gallery-item'));
  }

  function nameFor(img) {
    var n = img.getAttribute('data-fallback-name');
    if (n) return n;
    var scope = img.closest && (img.closest('.dir-card') || img.closest('.message') || img.closest('.dm-conv') ||
                                img.closest('.user-card') || img.closest('.profile-form'));
    if (scope) {
      var el = scope.querySelector('.dir-name, .msg-content strong, .dm-conv-name, .user-name, #name');
      if (el) return el.value != null && el.tagName === 'INPUT' ? el.value : el.textContent;
    }
    var alt = img.getAttribute('alt');
    return alt && alt !== 'Photo' && alt !== 'Profile' ? alt : '';
  }

  function makeInitials(doc, img, name) {
    var ph = doc.createElement('div');
    ph.className = (img.className ? img.className + ' ' : '') + 'tbc-initials';
    ph.setAttribute('role', 'img');
    var label = String(name || '').trim();
    ph.setAttribute('aria-label', label ? label : 'Profile photo unavailable');
    ph.textContent = initials(name);
    if (img.id) ph.id = img.id;
    return ph;
  }

  function makePlaceholder(doc, img) {
    var ph = doc.createElement('div');
    ph.className = (img.className ? img.className + ' ' : '') + 'tbc-photo-placeholder';
    ph.setAttribute('role', 'img');
    ph.setAttribute('aria-label', 'Photo unavailable');
    ph.textContent = 'Photo unavailable';
    if (img.id) ph.id = img.id;
    return ph;
  }

  function clearFallback(img) {
    var prev = img.previousSibling;
    if (prev && prev.nodeType === 1 && prev.getAttribute && prev.getAttribute('data-fallback-for') === '1') {
      prev.parentNode.removeChild(prev);
    }
    img.style.display = img.__tbcPrevDisplay || '';
    img.removeAttribute('data-fallback-done');
  }

  // Handle one failed <img>. The <img> itself stays in the DOM (hidden), so code
  // that later sets its src again (profile picture, lightbox) keeps working; the
  // fallback element is inserted just before it. Returns the fallback element,
  // or null if the image is not one this helper manages.
  function handleImageError(img) {
    if (!img || img.tagName !== 'IMG' || img.getAttribute('data-fallback-done') === '1') return null;
    var src = img.getAttribute('src') || '';
    if (!src || src.indexOf('data:') === 0) return null; // empty/placeholder src is not a failure
    var doc = img.ownerDocument;
    var repl = null;
    if (isAvatar(img)) repl = makeInitials(doc, img, nameFor(img));
    else if (isPhoto(img)) repl = makePlaceholder(doc, img);
    if (!repl || !img.parentNode) return null;
    repl.removeAttribute('id'); // ids stay on the original <img>
    repl.setAttribute('data-fallback-for', '1');
    img.setAttribute('data-fallback-done', '1');
    img.__tbcPrevDisplay = img.style.display;
    img.parentNode.insertBefore(repl, img);
    img.style.display = 'none';
    return repl;
  }

  function handleImageLoad(img) {
    if (!img || img.tagName !== 'IMG' || img.getAttribute('data-fallback-done') !== '1') return;
    if (!img.naturalWidth) return;
    clearFallback(img);
  }

  function install(win) {
    if (!win || win.__tbcImgFallbackInstalled) return;
    win.__tbcImgFallbackInstalled = true;
    win.addEventListener('error', function (e) {
      var t = e && e.target;
      if (t && t.tagName === 'IMG') handleImageError(t);
    }, true);
    win.addEventListener('load', function (e) {
      var t = e && e.target;
      if (t && t.tagName === 'IMG') handleImageLoad(t);
    }, true);
  }

  // Upload/delete failures: log the real error, show one friendly message.
  // Local validation errors (bad file type, too large, unreadable image) keep
  // their own message, because the user can fix those.
  function isLocalValidationError(err) {
    var m = String((err && err.message) || err || '');
    return /choose an image|could not read photo|could not load photo|could not process photo|must be under|too large|resized/i.test(m);
  }

  function friendlyUploadError(err, context) {
    try { console.error(context || 'Photo upload/delete failed', err); } catch (e) {}
    if (isLocalValidationError(err)) return String(err.message || err);
    return UPLOAD_UNAVAILABLE_MSG;
  }

  // Gallery delete. The stored file is deleted first; the Firestore record is
  // deleted only if that succeeded or the file was already gone
  // (storage/object-not-found). Any other file-delete failure (e.g. Storage
  // unavailable) is rethrown so the record is kept and no false success shows.
  function isObjectNotFound(err) {
    return !!err && err.code === 'storage/object-not-found';
  }

  // deps: { storagePath, deleteFile(path) -> Promise, deleteRecord() -> Promise }
  // Resolves to { fileAlreadyGone: bool }. Rejects if the file or record delete failed.
  async function deleteGalleryPhoto(deps) {
    var fileAlreadyGone = false;
    if (deps.storagePath) {
      try {
        await deps.deleteFile(deps.storagePath);
      } catch (err) {
        if (!isObjectNotFound(err)) throw err;
        fileAlreadyGone = true;
        try { console.warn('Stored photo file already gone; removing its record', err); } catch (e) {}
      }
    }
    await deps.deleteRecord();
    return { fileAlreadyGone: fileAlreadyGone };
  }

  return {
    UPLOAD_UNAVAILABLE_MSG: UPLOAD_UNAVAILABLE_MSG,
    initials: initials,
    handleImageError: handleImageError,
    handleImageLoad: handleImageLoad,
    install: install,
    isLocalValidationError: isLocalValidationError,
    friendlyUploadError: friendlyUploadError,
    isObjectNotFound: isObjectNotFound,
    deleteGalleryPhoto: deleteGalleryPhoto
  };
});
