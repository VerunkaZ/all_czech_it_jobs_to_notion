import { Socket } from "node:net";

// Tests replace HTTP clients with fixtures. Fail if a real request escapes.
function denyNetwork() {
  throw new Error("Network access is disabled during offline tests");
}

Socket.prototype.connect = denyNetwork;
globalThis.fetch = denyNetwork;
