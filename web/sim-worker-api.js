function serializeScene(ses) {
  const clothPositions = ses.clothPositions();
  const clothNormals = ses.clothNormals();
  const clothColors = ses.clothColors();
  const clothIndices = ses.clothIndices();
  const avatarPositions = ses.avatarPositions();
  const avatarNormals = ses.avatarNormals();
  const avatarIndices = ses.avatarIndices();
  const summary = JSON.parse(ses.summaryJson());
  const patternSvg = ses.patternSvg();

  return {
    payload: {
      summary,
      patternSvg,
      clothPositions,
      clothNormals,
      clothColors,
      clothIndices,
      avatarPositions,
      avatarNormals,
      avatarIndices,
    },
    transfer: [
      clothPositions.buffer,
      clothNormals.buffer,
      clothColors.buffer,
      clothIndices.buffer,
      avatarPositions.buffer,
      avatarNormals.buffer,
      avatarIndices.buffer,
    ],
  };
}

// The caller supplies the bindings and transport used by the dedicated worker.
export function simulationHandler(api, postMessage) {
  let session = null;
  let sceneId = null;
  let omittedAssets = [];

  return async ({ id, type, data, sceneId: requestedScene }) => {
    const send = (result, transfer) => postMessage({ id, ok: true, result }, transfer);
    const sendScene = (result, transfer) => send({ ...result, sceneId }, transfer);
    try {
      if (type === "init") {
        await api.init();
        send({ version: api.version(), presets: JSON.parse(api.listPresetsJson()) });
        return;
      }
      if (type === "measureBody") {
        send(JSON.parse(api.measureBody(data.bodyJson)));
        return;
      }
      if (type === "importDxf") {
        send(JSON.parse(api.importDxfWithReportJson(data.dxfText)));
        return;
      }

      if (type === "load") {
        if (!Number.isSafeInteger(requestedScene) || requestedScene <= (sceneId ?? 0)) {
          throw new Error("Stale simulation scene request");
        }
        const { source, json, bodyJson, simOptionsJson } = data;
        const replacement = source === "template"
          ? api.DrapeSession.fromTemplate(json, bodyJson ?? null, simOptionsJson ?? null)
          : api.DrapeSession.fromSpec(json, bodyJson ?? null, simOptionsJson ?? null);
        let assets;
        try {
          const { payload, transfer } = serializeScene(replacement);
          assets = payload.summary.glb_omitted_assets;
          send({ ...payload, sceneId: requestedScene }, transfer);
        } catch (error) {
          replacement.free();
          throw error;
        }
        const previous = session;
        session = replacement;
        sceneId = requestedScene;
        omittedAssets = assets;
        previous?.free();
        return;
      }

      if (!session) throw new Error("No active draping session");
      if (requestedScene !== sceneId) throw new Error("Stale simulation scene request");

      if (type === "step" || type === "reset") {
        let metrics;
        if (type === "step") metrics = { report: JSON.parse(session.step(data.count)) };
        else {
          session.reset();
          metrics = { summary: JSON.parse(session.summaryJson()) };
        }
        const clothPositions = session.clothPositions();
        const clothNormals = session.clothNormals();
        sendScene({ ...metrics, clothPositions, clothNormals }, [clothPositions.buffer, clothNormals.buffer]);
        return;
      }

      if (type === "check" || type === "comfort") {
        const report = type === "check" ? session.checkGarmentJson() : session.comfortJson();
        sendScene({ report: JSON.parse(report) });
        return;
      }

      if (type === "export") {
        const { kind, includeAvatar } = data;
        switch (kind) {
          case "glb": {
            const bytes = session.exportGlb(Boolean(includeAvatar));
            sendScene({ bytes, omittedAssets }, [bytes.buffer]);
            return;
          }
          case "obj": sendScene({ text: session.exportObj() }); return;
          case "svg": sendScene({ text: session.patternSvg() }); return;
          case "print-svg": sendScene({ text: session.printPatternSvg() }); return;
          case "dxf": sendScene({ text: session.exportDxf() }); return;
          case "json": sendScene({ text: session.templateJson() }); return;
          default: throw new Error(`Unknown export kind: ${kind}`);
        }
      }
      throw new Error(`Unknown worker command: ${type}`);
    } catch (err) {
      postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };
}
