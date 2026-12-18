// Run the CPU VBD+OGC solver off the browser's main thread.
import init, * as wasm from "./pkg/fashioncraft_wasm.js";
import { simulationHandler } from "./sim-worker-api.js";

const handle = simulationHandler({ ...wasm, init }, (data, transfer = []) => self.postMessage(data, transfer));
self.onmessage = ({ data }) => handle(data);
