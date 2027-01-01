// CommonJS launcher for hosts that load the entry file with require() (e.g. Hostinger's
// LiteSpeed Node.js runner). server.js is an ES module with top-level await, which
// require() cannot load, so import it dynamically instead.
import("./server.js").catch((err) => {
  console.error(err);
  process.exit(1);
});
