// Writes the Outlook calendar PowerShell script to a file so CI can syntax-check it on Windows.
const Module = require("module");
const orig = Module._load;
Module._load = function (r, ...a) {
  if (r === "electron") return { net: {}, shell: {}, app: { getPath: () => require("os").tmpdir() } };
  return orig.call(this, r, ...a);
};
const cal = require("../src/calendar.js");
require("fs").writeFileSync(process.argv[2] || "outlook.ps1", cal._outlookScript);
