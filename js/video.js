// Reads length and a poster frame from a video file, without ever blocking the
// save: if the browser cannot decode the format, both are simply left out.

const once = (target, event, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => done(reject), ms);
  const done = (settle) => {
    clearTimeout(timer);
    target.removeEventListener(event, ok);
    target.removeEventListener('error', fail);
    settle();
  };
  const ok = () => done(resolve);
  const fail = () => done(reject);
  target.addEventListener(event, ok);
  target.addEventListener('error', fail);
});

export async function inspectVideo(blob) {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  const info = { duration: null, thumb: null };
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const loaded = once(video, 'loadeddata', 10000);
    // Safari can report that it is ready before there is a picture to draw.
    const frame = () => new Promise((resolve) => {
      setTimeout(resolve, 1500);
      video.requestVideoFrameCallback?.(resolve) ?? resolve();
    });
    const firstFrame = frame();
    video.src = url;
    video.load();
    // iOS does not decode a frame until playback has been asked for.
    video.play().then(() => video.pause(), () => {});
    await loaded;
    await firstFrame;
    video.pause();
    if (Number.isFinite(video.duration)) info.duration = video.duration;

    const seeked = once(video, 'seeked', 5000).then(() => {}, () => {});
    const nextFrame = frame();
    video.currentTime = Math.min(1.5, (info.duration ?? 0) / 2);
    await seeked;
    await nextFrame;

    const scale = Math.min(1, 360 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    if (canvas.width && canvas.height) {
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      info.thumb = canvas.toDataURL('image/jpeg', 0.75);
    }
  } catch {
    // Unsupported format. Keep the file, skip the preview.
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
  return info;
}
