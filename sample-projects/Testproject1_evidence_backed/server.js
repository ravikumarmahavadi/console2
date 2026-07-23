"use strict";

const http = require("http");
const { handler } = require("./app");

const port = Number(process.env.PORT || 3000);
const server = http.createServer(handler);
server.listen(port, "0.0.0.0", () => console.log(`topoflow-demo-order-api listening on ${port}`));

function shutdown(signal) {
  console.log(`${signal} received; shutting down order-api`);
  server.close(error => process.exit(error ? 1 : 0));
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
