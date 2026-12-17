const $ = (s) => document.querySelector(s);
const fmt = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return (h ? `${h}:${String(m).padStart(2, "0")}` : m) + `:${String(x).padStart(2, "0")}`; };
mm.on("widget:state", (r) => {
  if (!r) return;
  $("#title").textContent = r.title;
  const sub = $("#sub");
  let text = r.starting ? "Starting…" : `${fmt(r.elapsed)} · ${r.cloud === "live" ? "syncing to MeetMind" : r.cloud === "offline" ? "saved locally (offline)" : "saved locally"}`;
  sub.className = "sub";
  if (r.endingIn != null) { text = `Meeting ended — stopping in ${r.endingIn}s`; sub.className = "sub warn"; }
  else if (r.warnings?.length) { text = `⚠ ${r.warnings.at(-1)}`; sub.className = "sub warn"; sub.title = r.warnings.join("\n"); }
  sub.textContent = text;
  $("#keep").style.display = r.endingIn != null ? "block" : "none";
  $("#lvl").style.width = `${Math.round((r.level || 0) * 100)}%`;
  $("#mute").classList.toggle("on", r.muted);
  $("#mute").textContent = r.muted ? "🔇" : "🎙";
});
$("#stop").onclick = () => mm.send("widget:stop");
$("#mute").onclick = () => mm.send("widget:mute");
$("#keep").onclick = () => mm.send("widget:keep");
$(".info").ondblclick = () => mm.send("widget:open");
