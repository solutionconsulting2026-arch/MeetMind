// Hidden window: captures meeting audio (system/loopback) + your microphone, mixes them
// and streams 5-second WebM/Opus chunks to the main process.
let rec, ctx, micGain, levelTimer, tracks = [];

const warn = (msg) => mm.send("capture:warning", msg);

async function systemAudio(opts) {
  if (mm.platform === "win32") {
    // Main process answers with the whole screen + 'loopback' (Windows system audio).
    const s = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: { frameRate: 1, width: 320, height: 180 } });
    s.getVideoTracks().forEach((t) => (t.enabled = false));
    if (!s.getAudioTracks().length) throw new Error("Windows did not provide system audio");
    return s;
  }
  // macOS/Linux: a loopback input device (BlackHole, Loopback, a PulseAudio monitor…).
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
    let sys = null;
    try {
      sys = await systemAudio(opts);
    } catch (e) {
      warn(`Mic only — meeting audio unavailable (${e.message}).`);
    }
    if (sys) {
      tracks.push(...sys.getTracks());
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
    mm.send("capture:started", { system: Boolean(sys), mic: Boolean(micGain) });
  } catch (e) {
    cleanup();
    mm.send("capture:error", e.message);
  }
});

mm.on("capture:mute", (muted) => { if (micGain) micGain.gain.value = muted ? 0 : 1; });
mm.on("capture:stop", () => { if (rec && rec.state !== "inactive") rec.stop(); else mm.send("capture:stopped"); });

function cleanup() {
  clearInterval(levelTimer);
  tracks.forEach((t) => t.stop());
  tracks = [];
  ctx?.close().catch(() => {});
  ctx = rec = micGain = null;
}
