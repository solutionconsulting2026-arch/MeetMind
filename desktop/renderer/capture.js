// Hidden window: captures meeting audio (system/loopback) + your microphone, mixes them
// and streams 5-second WebM/Opus chunks to the main process. Optionally records the
// screen too (VP9, low frame rate, "detail" hint: sharp text at ~160 MB/hour).
let rec, vrec, ctx, micGain, levelTimer, tracks = [];

const warn = (msg) => mm.send("capture:warning", msg);
const QUALITY = {
  efficient: { w: 1280, h: 720, fps: 5, bps: 300_000 },
  balanced: { w: 1920, h: 1080, fps: 10, bps: 700_000 },
  high: { w: 3840, h: 2160, fps: 15, bps: 1_500_000 },
};

// One display capture serves both needs: Windows system audio ('loopback') and the screen video.
function displayStream(opts) {
  const q = QUALITY[opts.screenQuality] || QUALITY.efficient;
  const video = opts.screen
    ? { frameRate: { ideal: q.fps, max: q.fps }, width: { max: q.w }, height: { max: q.h } }
    : { frameRate: 1, width: 320, height: 180 };
  return navigator.mediaDevices.getDisplayMedia({ audio: mm.platform === "win32", video });
}

// macOS/Linux: a loopback input device (BlackHole, Loopback, a PulseAudio monitor…).
async function loopbackAudio(opts) {
  if (opts.loopbackDeviceId) {
    return navigator.mediaDevices.getUserMedia({
      audio: { deviceId: { exact: opts.loopbackDeviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  }
  const devs = await navigator.mediaDevices.enumerateDevices();
  const lb = devs.find((d) => d.kind === "audioinput" && /blackhole|loopback|soundflower|monitor of/i.test(d.label));
  if (lb) return navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: lb.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  return null;
}

mm.on("capture:start", async (opts) => {
  try {
    ctx = new AudioContext({ sampleRate: 48000 });
    const dest = ctx.createMediaStreamDestination();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    let display = null;
    if (mm.platform === "win32" || opts.screen) {
      try {
        display = await displayStream(opts);
        tracks.push(...display.getTracks());
        if (!opts.screen) display.getVideoTracks().forEach((t) => (t.enabled = false));
      } catch (e) {
        warn(opts.screen ? `Screen recording unavailable (${e.message}).` : `Mic only — meeting audio unavailable (${e.message}).`);
      }
    }
    let sys = null;
    if (mm.platform === "win32") {
      if (display?.getAudioTracks().length) sys = new MediaStream(display.getAudioTracks());
      else if (display) warn("Mic only — Windows did not provide system audio.");
    } else {
      try {
        sys = await loopbackAudio(opts);
        if (sys) tracks.push(...sys.getTracks());
      } catch (e) {
        warn(`Mic only — meeting audio unavailable (${e.message}).`);
      }
    }
    if (sys) {
      const src = ctx.createMediaStreamSource(new MediaStream(sys.getAudioTracks()));
      src.connect(dest); src.connect(analyser);
    } else if (mm.platform !== "win32") {
      warn(mm.platform === "darwin"
        ? "Mic only — to record other participants, install BlackHole (see Settings › Audio)."
        : "Mic only — no loopback/monitor input found for meeting audio (see Settings › Audio).");
    }
    if (opts.includeMic) {
      try {
        const mic = await navigator.mediaDevices.getUserMedia({
          audio: { deviceId: opts.micDeviceId ? { exact: opts.micDeviceId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        tracks.push(...mic.getTracks());
        micGain = ctx.createGain();
        ctx.createMediaStreamSource(mic).connect(micGain);
        micGain.connect(dest); micGain.connect(analyser);
      } catch (e) {
        warn(`Microphone unavailable (${e.message}).`);
      }
    }
    if (!tracks.some((t) => t.kind === "audio")) throw new Error("No audio source available — check microphone permission.");

    const buf = new Uint8Array(analyser.frequencyBinCount);
    levelTimer = setInterval(() => {
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128) / 128);
      mm.send("capture:level", Math.min(1, peak * 1.6));
    }, 250);

    rec = new MediaRecorder(dest.stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 64000 });
    rec.ondataavailable = async (e) => { if (e.data.size) mm.send("capture:chunk", new Uint8Array(await e.data.arrayBuffer())); };
    rec.onstop = () => setTimeout(() => { cleanup(); mm.send("capture:stopped"); }, 100);
    rec.start(5000);

    // Screen video (+ the same mixed audio, so the video file plays on its own).
    const vTrack = opts.screen && display?.getVideoTracks()[0];
    if (vTrack) {
      vTrack.contentHint = "detail";
      const q = QUALITY[opts.screenQuality] || QUALITY.efficient;
      const mimeType = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
      vrec = new MediaRecorder(new MediaStream([vTrack, ...dest.stream.getAudioTracks()]), { mimeType, videoBitsPerSecond: q.bps, audioBitsPerSecond: 48000 });
      vrec.ondataavailable = async (e) => { if (e.data.size) mm.send("capture:vchunk", new Uint8Array(await e.data.arrayBuffer())); };
      vTrack.addEventListener("ended", () => { if (vrec?.state === "recording") { warn("Screen capture ended — audio continues."); vrec.stop(); } });
      vrec.start(5000);
    }
    mm.send("capture:started", { system: Boolean(sys), mic: Boolean(micGain), screen: Boolean(vrec) });
  } catch (e) {
    cleanup();
    mm.send("capture:error", e.message);
  }
});

mm.on("capture:mute", (muted) => { if (micGain) micGain.gain.value = muted ? 0 : 1; });
mm.on("capture:stop", () => {
  const live = [rec, vrec].filter((r) => r && r.state !== "inactive");
  if (!live.length) { cleanup(); return mm.send("capture:stopped"); }
  let left = live.length;
  // Wait for both recorders to flush their final chunk before reporting.
  for (const r of live) {
    r.onstop = () => { if (--left === 0) setTimeout(() => { cleanup(); mm.send("capture:stopped"); }, 150); };
    r.stop();
  }
});

function cleanup() {
  clearInterval(levelTimer);
  tracks.forEach((t) => t.stop());
  tracks = [];
  ctx?.close().catch(() => {});
  ctx = rec = vrec = micGain = null;
}
