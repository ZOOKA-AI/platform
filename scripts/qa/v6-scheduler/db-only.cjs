"use strict";
// Guard the Node QA processes, including caught fetch/socket errors. No URL,
// request details or environment values should reach a failure log.
const { Socket } = require("node:net");
const { writeSync } = require("node:fs");

function refuse() {
  writeSync(2, "Scheduler QA refused a non-fixture connection\n");
  process.exit(78);
}

const connect = Socket.prototype.connect;
Socket.prototype.connect = function (port, host, ...rest) {
  // postgres.js uses socket.connect(port, host). Deny other forms by default.
  if (host !== "127.0.0.1" || Number(port) !== 5432) {
    return refuse();
  }
  return connect.call(this, port, host, ...rest);
};
globalThis.fetch = refuse;
