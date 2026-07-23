"use strict";

const assert = require("assert");
const http = require("http");
const { handler } = require("../app");

const server = http.createServer(handler);
server.listen(0, "127.0.0.1", () => {
  const { port } = server.address();
  http.get(`http://127.0.0.1:${port}/health`, response => {
    let body = "";
    response.on("data", chunk => { body += chunk; });
    response.on("end", () => {
      try {
        const payload = JSON.parse(body);
        assert.strictEqual(response.statusCode, 200);
        assert.strictEqual(payload.status, "UP");
        assert.strictEqual(payload.service, "topoflow-demo-order-api");
        console.log("Health test passed.");
        server.close();
      } catch (error) {
        server.close(() => { throw error; });
      }
    });
  }).on("error", error => server.close(() => { throw error; }));
});
