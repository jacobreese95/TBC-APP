(function () {
  var frame = document.getElementById('homeWelcomeFrame');
  var video = document.getElementById('homeWelcomeVideo');
  var unmute = document.getElementById('homeWelcomeUnmute');
  if (!frame || !video) return;
  // The frame is visible from the start with the poster image. If the video
  // can't load, keep the poster as a still image and hide the sound button.
  frame.classList.add('show');
  function noVideo() { frame.classList.add('no-video'); }
  video.addEventListener('loadeddata', function () {
    frame.classList.remove('no-video');
    video.play().catch(function () {});
  });
  video.addEventListener('error', noVideo);
  var sources = video.querySelectorAll('source');
  if (sources.length) sources[sources.length - 1].addEventListener('error', noVideo);
  if (unmute) {
    unmute.addEventListener('click', function () {
      video.muted = !video.muted;
      unmute.textContent = video.muted ? 'Tap for sound' : 'Sound on';
      video.play().catch(function () {});
    });
  }
})();
