// Plays videos Safari can't open by itself (MKV, MPEG-TS) by repackaging them, without re-encoding, into fragmented
// MP4 that is streamed into a MediaSource on the page's <video>. Only the container changes: the picture and the sound
// are copied as they are, so a codec the device can't decode still can't play.
// Built into ../remux.js with tools/build-remux.sh. Uses Mediabunny (MPL-2.0, https://github.com/Vanilagy/mediabunny).
import {
  Input, BlobSource, MATROSKA, WEBM, MPEG_TS, MP4, QTFF, EncodedPacketSink,
  Output, Mp4OutputFormat, StreamTarget, EncodedVideoPacketSource, EncodedAudioPacketSource,
} from 'mediabunny';

const NAMES = { avc: 'H.264', hevc: 'HEVC', vp9: 'VP9', vp8: 'VP8', av1: 'AV1', aac: 'AAC', opus: 'Opus', mp3: 'MP3',
  vorbis: 'Vorbis', flac: 'FLAC', ac3: 'Dolby Digital (AC-3)', eac3: 'Dolby Digital Plus (E-AC-3)', dts: 'DTS', truehd: 'Dolby TrueHD' };
export const codecName = c => NAMES[c] || (c ? String(c).toUpperCase() : 'unknown');
const LANGS = { eng: 'English', fre: 'French', fra: 'French', ger: 'German', deu: 'German', spa: 'Spanish', ita: 'Italian',
  por: 'Portuguese', dut: 'Dutch', nld: 'Dutch', rus: 'Russian', jpn: 'Japanese', chi: 'Chinese', zho: 'Chinese',
  kor: 'Korean', ara: 'Arabic', hin: 'Hindi', tur: 'Turkish', pol: 'Polish', swe: 'Swedish', gre: 'Greek', ell: 'Greek' };

export class PlayError extends Error { constructor(msg, kind) { super(msg); this.kind = kind; } }

const openInput = file => new Input({ source: new BlobSource(file), formats: [MATROSKA, WEBM, MPEG_TS, MP4, QTFF] });

// duration in seconds for the library list, or 0
export async function duration(file) {
  const input = openInput(file);
  try { const d = await input.computeDuration(); const s = await input.getFirstTimestamp().catch(() => 0); return Math.max(0, d - Math.max(0, s)); }
  catch (e) { return 0; } finally { try { input.dispose(); } catch (e) {} }
}

// Starts playing `file` in `video` from `start` seconds. Returns {info, destroy()}; throws PlayError when it can't.
// isCurrent: returns false once another video was opened, so a slow start never takes over the <video> it no longer owns.
// ahead: seconds buffered ahead of the playhead before reading pauses; behind: seconds kept behind it.
export async function play(file, video, { start = 0, onError = () => {}, isCurrent = () => true, ahead: AHEAD = 60, behind: BEHIND = 30 } = {}) {
  const MS = window.MediaSource || window.ManagedMediaSource;
  if (!MS) throw new PlayError('This browser can’t play this kind of file.', 'nomse');
  const input = openInput(file);
  let url = null;
  const release = () => { // undo everything this call set up
    try { input.dispose(); } catch (e) {}
    if (!url) return;
    if (video.src === url) { video.removeAttribute('src'); try { video.load(); } catch (e) {} }
    URL.revokeObjectURL(url); url = null;
  };
  const STALE = () => new PlayError('Another video was opened.', 'stale');
  let vt, at = null, ac = null, info, base, ms, sb, vConfig, aConfig, total;
  try {
    let ats;
    try {
      if (!(await input.canRead())) throw 0;
      vt = await input.getPrimaryVideoTrack();
      ats = await input.getAudioTracks();
    } catch (e) { throw new PlayError('This file isn’t a video this player can read.', 'format'); }
    if (!vt) throw new PlayError('This file has no picture this player can read.', 'novideo');
    const fmt = new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 1 });
    const ok = fmt.getSupportedCodecs();
    const vc = vt.codec && ok.includes(vt.codec) ? await vt.getCodecParameterString().catch(() => null) : null;
    const type = a => 'video/mp4; codecs="' + [vc, a].filter(Boolean).join(',') + '"';
    if (!vc || !MS.isTypeSupported(type())) throw new PlayError('This video’s picture format (' + codecName(vt.codec) + ') can’t play on this device.', 'vcodec');
    // sound: the file's default track if it can play, else the first one that can
    const primary = await input.getPrimaryAudioTrack().catch(() => null);
    const order = primary ? [primary, ...ats.filter(a => a !== primary)] : ats;
    const skipped = [];
    for (const a of order) {
      const c = a.codec && ok.includes(a.codec) ? await a.getCodecParameterString().catch(() => null) : null;
      if (c && MS.isTypeSupported(type(c))) { at = a; ac = c; break; }
      skipped.push(a);
    }
    const lang = a => { const l = a && a.languageCode; return l && l !== 'und' ? LANGS[l] || l : ''; };
    info = {
      video: codecName(vt.codec),
      audio: at ? codecName(at.codec) : '',
      audioLang: lang(at),
      skippedAudio: skipped.map(a => codecName(a.codec) + (lang(a) ? ' (' + lang(a) + ')' : '')),
      noSound: !at && ats.length > 0,
    };
    base = await input.getFirstTimestamp(at ? [vt, at] : [vt]).catch(() => 0) || 0;
    total = await input.computeDuration(at ? [vt, at] : [vt]).catch(() => 0);
    vConfig = await vt.getDecoderConfig(); aConfig = at ? await at.getDecoderConfig() : null;
    if (!isCurrent()) throw STALE();

    ms = new MS();
    if (window.ManagedMediaSource && ms instanceof window.ManagedMediaSource) video.disableRemotePlayback = true;
    url = URL.createObjectURL(ms);
    video.src = url;
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new PlayError('The player didn’t start.', 'open')), 15000);
      ms.addEventListener('sourceopen', () => { clearTimeout(t); res(); }, { once: true });
    });
    if (!isCurrent() || video.src !== url) throw STALE();
    if (total > base) ms.duration = total - base;
    sb = ms.addSourceBuffer(type(ac));
    sb.mode = 'segments';
    sb.timestampOffset = -base; // the video's timeline starts at 0 even when the file's doesn't
  } catch (e) {
    release();
    if (!isCurrent()) throw STALE();
    throw e instanceof PlayError ? e : new PlayError('This video couldn’t be opened.', 'open');
  }
  const length = total > base ? total - base : Infinity;

  let gen = 0, runPos = -1, runFrom = 0, runDone = false, running = null, dead = false;
  const ABORT = new Error('stopped');
  const ended = () => dead || ms.readyState === 'closed';
  const idle = () => new Promise(r => { if (!sb.updating) r(); else sb.addEventListener('updateend', r, { once: true }); });
  const tick = ms2 => new Promise(r => setTimeout(r, ms2));
  const rangeAt = t => { const b = sb.buffered; for (let i = 0; i < b.length; i++) if (t >= b.start(i) - 0.3 && t <= b.end(i) + 0.3) return [b.start(i), b.end(i)]; return null; };
  // the reader is adding to range r (or is about to start inside it)
  const feeding = r => !runDone && (runPos < 0 ? runFrom >= r[0] - 1 && runFrom <= r[1] + 1 : runPos >= r[0] - 1 && runPos <= r[1] + 1);
  // the picture can start a moment after the playhead (TS recordings that begin mid-picture, sound that starts first):
  // step over such a small gap, or the video would wait there for data that never comes
  const hop = () => {
    const t = video.currentTime, b = sb.buffered;
    for (let i = 0; i < b.length; i++) {
      if (t >= b.start(i) && t <= b.end(i)) return;
      if (b.start(i) > t) { if (b.start(i) - t < 3) video.currentTime = Math.min(b.start(i) + 0.01, b.end(i)); return; }
    }
  };
  async function trim() {
    if (ended() || sb.updating) return;
    const t = video.currentTime, b = sb.buffered;
    if (!b.length) return;
    const cut = t - BEHIND;
    if (b.start(0) < cut - 1) { sb.remove(0, cut); await idle(); return; }
    const far = t + AHEAD * 3;
    if (b.end(b.length - 1) > far + 1) { sb.remove(far, Infinity); await idle(); }
  }
  async function room(g) { // wait while enough is buffered ahead of the playhead
    for (;;) {
      if (g !== gen || ended()) throw ABORT;
      const t = video.currentTime, r = rangeAt(t);
      const lead = r ? r[1] - t : runPos - t; // not in buffered data yet: how far the reader already is past the playhead
      if (lead < AHEAD) return;
      await tick(400);
    }
  }
  async function append(data, g) {
    await room(g);
    for (let tries = 0; ; tries++) {
      await idle(); if (g !== gen || ended()) throw ABORT;
      await trim(); if (g !== gen || ended()) throw ABORT;
      try { sb.appendBuffer(data); await idle(); if (g === gen) hop(); return; }
      catch (e) {
        if (!e || e.name !== 'QuotaExceededError' || tries >= 30) throw e;
        // this device holds less video than asked (large, high-bitrate files): keep less from now on
        AHEAD = Math.max(8, AHEAD * 0.7); BEHIND = Math.max(3, BEHIND * 0.7);
        await tick(500); await room(g);
      }
    }
  }
  async function run(from, g) {
    const vSink = new EncodedPacketSink(vt), aSink = at ? new EncodedPacketSink(at) : null;
    const t = from + base;
    // the picture has to start on a whole frame: the last one at or before `from`, else the file's first one
    // (a TS recording can begin in the middle of a picture)
    const vKey = (await vSink.getKeyPacket(t, { verifyKeyPackets: true })) || (await vSink.getFirstKeyPacket({ verifyKeyPackets: true }));
    if (!vKey) throw new PlayError('This video’s picture can’t be read.', 'open');
    const aFirst = aSink ? ((await aSink.getPacket(vKey.timestamp)) || (await aSink.getFirstPacket())) : null;
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 1 }),
      target: new StreamTarget(new WritableStream({ write: c => append(c.data, g) })),
    });
    const vs = new EncodedVideoPacketSource(vt.codec);
    output.addVideoTrack(vs, { rotation: await vt.getRotation().catch(() => 0) });
    const as = at ? new EncodedAudioPacketSource(at.codec) : null;
    if (as) output.addAudioTrack(as);
    try {
      await output.start();
      const vi = vSink.packets(vKey), ai = aSink && aFirst ? aSink.packets(aFirst) : null;
      let vp = await vi.next(), ap = ai ? await ai.next() : { done: true }, v1 = true, a1 = true;
      while (!vp.done || !ap.done) {
        if (g !== gen || ended()) throw ABORT;
        if (!vp.done && (ap.done || vp.value.timestamp <= ap.value.timestamp)) {
          await vs.add(vp.value, v1 ? { decoderConfig: vConfig } : undefined); v1 = false;
          if (g === gen) runPos = vp.value.timestamp - base;
          vp = await vi.next();
        } else {
          await as.add(ap.value, a1 ? { decoderConfig: aConfig } : undefined); a1 = false; ap = await ai.next();
        }
      }
      await output.finalize();
      await idle();
      if (g === gen && !ended()) { runDone = true; if (ms.readyState === 'open') ms.endOfStream(); }
    } catch (e) {
      try { await output.cancel(); } catch (x) {}
      if (e !== ABORT && g === gen && !ended()) throw e;
    }
  }
  function restart(from) {
    const g = ++gen;
    runPos = -1; runFrom = from; runDone = false;
    const prev = running || Promise.resolve();
    running = prev.catch(() => {}).then(async () => {
      if (g !== gen || ended()) return;
      await idle();
      if (ms.readyState === 'open') { try { sb.abort(); } catch (e) {} sb.timestampOffset = -base; }
      return run(Math.max(0, from), g);
    }).catch(e => { if (g === gen && !ended()) onError(e instanceof PlayError ? e : new PlayError('Playback stopped: this video can’t be read to the end.', 'read')); });
  }
  const onSeeking = () => {
    const t = video.currentTime, r = rangeAt(t);
    if (r) {
      // already buffered: if the reader is busy somewhere else (an earlier seek), bring it back to carry on after this part
      if (!feeding(r) && r[1] < length - 0.5) restart(r[1]);
      return;
    }
    if (!runDone && (runPos < 0 ? Math.abs(t - runFrom) < 1 : t >= runPos - 1 && t - runPos < 6)) return; // the reader is about to get there
    restart(t);
  };
  let stallT = 0;
  const onWaiting = () => { clearTimeout(stallT); stallT = setTimeout(() => { if (!dead && !rangeAt(video.currentTime) && video.readyState < 3) restart(video.currentTime); }, 4000); };
  video.addEventListener('seeking', onSeeking);
  video.addEventListener('waiting', onWaiting);
  if (start > 0) video.currentTime = start;
  restart(start);

  return {
    info,
    destroy() {
      if (dead) return; dead = true; gen++; clearTimeout(stallT);
      video.removeEventListener('seeking', onSeeking);
      video.removeEventListener('waiting', onWaiting);
      const u = url; url = null;
      if (video.src === u) { video.removeAttribute('src'); try { video.load(); } catch (e) {} }
      (running || Promise.resolve()).catch(() => {}).then(() => { try { input.dispose(); } catch (e) {} });
      URL.revokeObjectURL(u);
    },
  };
}
