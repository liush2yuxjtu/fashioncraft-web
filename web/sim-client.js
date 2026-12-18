// Scene-scoped RPC client shared by the studio and its worker regression tests.
const sceneCommands = new Set(["step", "reset", "check", "comfort", "export"]);

export class SimClient {
  constructor(worker, onFatal = () => {}) {
    this.worker = worker;
    this.sequence = 0;
    this.pending = new Map();
    this.sceneId = null;
    this.loading = false;
    this.failure = null;
    this.measurement = null;

    worker.onmessage = ({ data }) => {
      const { id, ok, result, error } = data;
      const request = this.pending.get(id);
      if (!request) return;
      this.pending.delete(id);
      if (!ok) request.reject(new Error(error));
      else if (request.sceneId !== null &&
        (result.sceneId !== request.sceneId || (request.scoped && this.sceneId !== request.sceneId))) {
        request.reject(new Error("Stale simulation scene response"));
      } else request.resolve(result);
    };

    const fail = (event) => {
      if (this.failure) return;
      this.failure = new Error(event.message || "Simulation worker communication failed");
      this.measurement = null;
      for (const { reject } of this.pending.values()) reject(this.failure);
      this.pending.clear();
      worker.terminate();
      onFatal(this.failure);
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
  }

  get available() {
    return this.failure === null;
  }

  request(type, data, sceneId = null, scoped = false) {
    if (this.failure) return Promise.reject(this.failure);
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, sceneId, scoped });
      try {
        this.worker.postMessage({ id, type, data, sceneId });
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  call(type, data) {
    if (!sceneCommands.has(type)) return this.request(type, data);
    if (this.failure) return Promise.reject(this.failure);
    if (this.loading) return Promise.reject(new Error("A draping scene is loading"));
    if (this.sceneId === null) return Promise.reject(new Error("No active draping session"));
    return this.request(type, data, this.sceneId, true);
  }

  async load(data) {
    if (this.loading) throw new Error("A draping scene is loading");
    this.loading = true;
    const sceneId = this.sequence + 1;
    try {
      const scene = await this.request("load", data, sceneId);
      this.sceneId = sceneId;
      return scene;
    } finally {
      this.loading = false;
    }
  }

  measureBody(bodyJson) {
    if (this.measurement?.bodyJson === bodyJson) return this.measurement.result;
    const result = this.call("measureBody", { bodyJson }).catch((error) => {
      if (this.measurement?.result === result) this.measurement = null;
      throw error;
    });
    this.measurement = { bodyJson, result };
    return result;
  }
}

export async function advanceDrape(limit, active, step, applyStep) {
  const continuous = limit === Infinity;
  let done = 0;
  while (active() && (continuous || done < limit)) {
    const batch = continuous ? 1 : Math.min(2, limit - done);
    const result = await step(batch);
    done += result.report.steps_executed;
    applyStep(result, done);
  }
}
