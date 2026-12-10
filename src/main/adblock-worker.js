'use strict';
// Parses filter lists off the main thread (a few seconds of CPU) and hands back the
// serialized engine, which the main thread loads in milliseconds.
const { parentPort, workerData } = require('worker_threads');
const { FiltersEngine } = require('@ghostery/adblocker');

const engine = FiltersEngine.parse(workerData.lists, {
  loadNetworkFilters: true,
  loadCosmeticFilters: true,
  enableMutationObserver: true,
});
engine.updateEnv(new Map([['env_chromium', true], ['ext_ublock', true]])); // same as adblock.js ENV
if (workerData.resources) engine.updateResources(workerData.resources, String(workerData.resources.length));
const buf = engine.serialize();
parentPort.postMessage(buf, [buf.buffer]);
