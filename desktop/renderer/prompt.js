const $ = (s) => document.querySelector(s);
const t = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
mm.on("prompt:info", (info) => {
  $("#title").textContent = info.title;
  $("#plat").textContent = info.platform;
  $("#plat").className = `pill ${info.platform.toLowerCase().split(" ").pop()}`;
  const c = info.calendar || {};
  const parts = [];
  if (c.start) parts.push(`${t(c.start)}–${t(c.end)}`);
  if (c.organizer) parts.push(`by ${c.organizer}`);
  if (c.attendees?.length) parts.push(`${c.attendees.length} attendees`);
  if (!c.start) parts.push("Not on your calendar");
  $("#meta").textContent = parts.join(" · ");
  if (info.mode === "reminder") {
    $("#what").textContent = "· ";
    const w = document.createElement("span"); w.className = "when"; w.textContent = info.when; $("#what").append(w);
    $("#alwaysRow").hidden = true; $("#detRow").hidden = true; $("#remRow").hidden = false;
    if (!info.hasLink) { $("#join").textContent = "● Record now"; $("#join").dataset.action = "record"; }
  }
});
const answer = (record) => mm.send("prompt:answer", { record, always: $("#always").checked });
$("#rec").onclick = () => answer(true);
$("#skip").onclick = () => answer(false);
$("#close").onclick = () => answer(false);
const act = (action) => mm.send("prompt:answer", { action });
$("#dismiss").onclick = () => act("dismiss");
$("#arm").onclick = () => act("arm");
$("#join").onclick = () => act($("#join").dataset.action || "join");
