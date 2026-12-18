import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { advanceDrape, SimClient } from "./sim-client.js";
import { simulationHandler } from "./sim-worker-api.js";

function localTransport() {
  return {
    sent: [],
    terminated: false,
    postMessage(message) { this.sent.push(message); },
    reply(message, result) {
      this.onmessage({ data: { id: message.id, ok: true, result } });
    },
    terminate() { this.terminated = true; },
  };
}

async function testClientFailureAndStaleResponse() {
  for (const event of ["error", "messageerror"]) {
    const transport = localTransport();
    const client = new SimClient(transport);
    const waiting = [client.call("init"), client.measureBody("{}")];
    transport[`on${event}`]({ message: `test worker ${event}` });
    await Promise.all(waiting.map((promise) => assert.rejects(promise, /test worker/)));
    assert.equal(client.pending.size, 0);
    assert.equal(client.available, false);
    assert.equal(transport.terminated, true);
    await assert.rejects(client.call("init"), /test worker/);
  }

  const transport = localTransport();
  const client = new SimClient(transport);
  const first = client.load({});
  transport.reply(transport.sent[0], { sceneId: 1 });
  await first;
  const stale = client.call("reset");
  const pending = client.load({});
  transport.reply(transport.sent[2], { sceneId: 3 });
  await pending;
  transport.reply(transport.sent[1], { sceneId: 1 });
  await assert.rejects(stale, /Stale simulation scene response/);
  assert.equal(client.sceneId, 3);
}

async function testWorkerSerializationFailure() {
  let failedFreed = false;
  let currentFreed = false;
  const empty3 = () => new Float32Array();
  const emptyIndices = () => new Uint32Array();
  const session = {
    clothPositions: empty3, clothNormals: empty3, clothColors: empty3, clothIndices: emptyIndices,
    avatarPositions: empty3, avatarNormals: empty3, avatarIndices: emptyIndices,
    summaryJson: () => '{"glb_omitted_assets":[]}', patternSvg: () => "<svg/>",
    exportObj: () => "current session",
    free() { currentFreed = true; },
  };
  const broken = {
    ...session,
    patternSvg() { throw new Error("test scene serialization"); },
    free() { failedFreed = true; },
  };
  const messages = [];
  const api = { DrapeSession: { fromTemplate: (json) => json === "broken" ? broken : session } };
  const handle = simulationHandler(api, (message) => messages.push(message));
  await handle({ id: 1, type: "load", sceneId: 1, data: { source: "template" } });
  await handle({ id: 2, type: "load", sceneId: 2, data: { source: "template", json: "broken" } });
  await handle({ id: 3, type: "export", sceneId: 1, data: { kind: "obj" } });
  assert.match(messages[1].error, /test scene serialization/);
  assert.equal(messages[2].result.text, "current session");
  assert.equal(failedFreed, true);
  assert.equal(currentFreed, false);
}

export async function testWorker(packagePath, template, secondTemplate, bodyJson) {
  await testClientFailureAndStaleResponse();
  await testWorkerSerializationFailure();

  const source = `
    import { parentPort, workerData } from "node:worker_threads";
    import { createRequire } from "node:module";
    import { simulationHandler } from ${JSON.stringify(new URL("./sim-worker-api.js", import.meta.url).href)};
    const wasm = createRequire(workerData)(workerData);
    const handle = simulationHandler({ ...wasm, init() {} }, (data, transfer = []) => parentPort.postMessage(data, transfer));
    parentPort.on("message", handle);
  `;
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(source)}`), { workerData: packagePath });
  const wire = {
    postMessage: (message) => worker.postMessage(message),
    terminate: () => worker.terminate(),
  };
  worker.on("message", (data) => wire.onmessage({ data }));
  worker.on("error", (error) => wire.onerror(error));
  worker.on("messageerror", (error) => wire.onmessageerror(error));
  const client = new SimClient(wire);
  try {
    await client.call("init");
    const measure = client.measureBody(bodyJson);
    assert.strictEqual(client.measureBody(bodyJson), measure);
    const firstBody = await measure;
    const nextBody = await client.measureBody('{"mode":"mannequin","gender":1,"height_cm":192,"weight":1}');
    assert.notEqual(nextBody.bust_cm, firstBody.bust_cm);
    const load = (json) => client.load({ source: "template", json, bodyJson: '{"mode":"none"}' });
    const first = await load(template);
    const startPositions = first.clothPositions.slice();

    let sent = 0;
    let playing = true;
    let pause;
    const firstBatch = new Promise((resolve) => { pause = resolve; });
    const stepping = advanceDrape(Infinity, () => playing, async (count) => {
      sent++;
      await firstBatch;
      return client.call("step", { count });
    }, (result) => assert.equal(result.sceneId, first.sceneId));
    assert.equal(sent, 1);
    playing = false;
    pause();
    await stepping;
    assert.equal(sent, 1, "Pause queued a step after the in-flight step");
    const reset = await client.call("reset");
    assert.equal(reset.summary.total_steps, 0);
    assert.deepEqual(reset.clothPositions, startPositions);

    const failed = load('{"invalid":true}');
    await assert.rejects(client.call("reset"), /scene is loading/);
    await assert.rejects(client.call("step", { count: 1 }), /scene is loading/);
    await assert.rejects(failed, /Invalid template JSON/);
    assert.equal(client.sceneId, first.sceneId);
    const exported = await client.call("export", { kind: "json" });
    assert.equal(JSON.parse(exported.text).name, JSON.parse(template).name);

    const second = await load(secondTemplate);
    assert.notEqual(second.sceneId, first.sceneId);
    assert.notEqual(second.clothPositions.length, startPositions.length, "fixtures need different mesh topology");
    const staleReply = new Promise((resolve) => {
      const listener = (message) => {
        if (message.id !== -1) return;
        worker.off("message", listener);
        resolve(message);
      };
      worker.on("message", listener);
    });
    worker.postMessage({ id: -1, type: "reset", sceneId: first.sceneId });
    assert.match((await staleReply).error, /Stale simulation scene request/);
    const fresh = await client.call("reset");
    assert.equal(fresh.sceneId, second.sceneId);
    assert.deepEqual(fresh.clothPositions, second.clothPositions);
    console.log("Worker passed Pause (one in-flight step), scene IDs, transactional load, Reset, and fatal error handling.");
  } finally {
    await worker.terminate();
  }
}
