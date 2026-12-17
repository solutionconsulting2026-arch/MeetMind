// Narrow bridge between the local MeetMind windows and the main process.
const { contextBridge, ipcRenderer } = require("electron");
const ok = (ch) => /^(state|calendar|library|record|event|settings|folder|open|upload|prompt|widget|capture|app):/.test(ch);
contextBridge.exposeInMainWorld("mm", {
  invoke: (ch, ...a) => (ok(ch) ? ipcRenderer.invoke(ch, ...a) : Promise.reject(new Error("blocked channel"))),
  send: (ch, ...a) => ok(ch) && ipcRenderer.send(ch, ...a),
  on: (ch, fn) => ok(ch) && ipcRenderer.on(ch, (_e, ...a) => fn(...a)),
  platform: process.platform,
});
