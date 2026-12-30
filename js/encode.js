// Which kind of video this device can make at a given size. H.264 plays everywhere, so it comes first; H.265 only for sizes H.264 cannot do here.
const AVC = [['avc1.640028', 8192, 245760], ['avc1.4d0028', 8192, 245760], ['avc1.42e028', 8192, 245760], ['avc1.42e01f', 3600, 108000], ['avc1.640032', 22080, 589824], ['avc1.4d0032', 22080, 589824], ['avc1.42e032', 22080, 589824], ['avc1.640033', 36864, 983040], ['avc1.640034', 36864, 2073600], ['avc1.64003c', 139264, 4177920], ['avc1.64003e', 139264, 16711680]]; // name, blocks in a picture, blocks in a second
const HEVC = [['hvc1.1.6.L150.B0', 8912896], ['hvc1.1.6.L153.B0', 8912896], ['hvc1.1.6.L180.B0', 35651584]];
export async function videoFor(w, h, fps) { // the settings for VideoEncoder, or null
  if (typeof VideoEncoder !== 'function') return null;
  const blocks = Math.ceil(w / 16) * Math.ceil(h / 16), base = { width: w, height: h, framerate: fps, bitrate: Math.round(Math.max(2e6, w * h * fps * 0.13)), latencyMode: 'quality' };
  const list = [...AVC.filter(c => blocks <= c[1] && blocks * fps <= c[2]).map(c => ({ ...base, codec: c[0], avc: { format: 'avc' } })), ...HEVC.filter(c => w * h <= c[1]).map(c => ({ ...base, codec: c[0], hevc: { format: 'hevc' }, bitrate: Math.round(base.bitrate * 0.7) }))];
  for (const c of list) if ((await VideoEncoder.isConfigSupported(c).catch(() => null))?.supported) return c;
  return null;
}
