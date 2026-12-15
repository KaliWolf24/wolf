import { choosePlan, deviceLabel, type RunPlan } from "./plan";
import type { WorkerIn, WorkerOut } from "./protocol";
import type { ChatMessage } from "./storage";

export type EngineKind = RunPlan["device"];

export interface LoadUpdate {
  ratio: number;
  label: string;
}

export interface WolfEngine {
  kind: EngineKind;
  generate(
    history: ChatMessage[],
    uncensored: boolean,
    onDelta: (text: string) => void,
  ): Promise<string>;
  stop(): void;
  release(): void;
}

export { deviceLabel };

interface PendingReply {
  id: number;
  onDelta: (text: string) => void;
  resolve: (text: string) => void;
  reject: (error: Error) => void;
}

export function loadEngine(
  onProgress: (update: LoadUpdate) => void,
  onCrash: (error: Error) => void,
): Promise<WolfEngine> {
  const worker = new Worker(new URL("./wolf.worker.ts", import.meta.url), { type: "module" });
  let settled = false;
  let pending: PendingReply | null = null;
  let nextId = 0;
  let crashed = false;

  return new Promise<WolfEngine>((resolve, reject) => {
    const rejectLoad = (error: Error) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      reject(error);
    };

    worker.onerror = (event) => {
      event.preventDefault();
      const error = new Error(event.message || "Wolf couldn't start the model in this browser.");
      if (!settled) {
        rejectLoad(error);
        return;
      }
      crashed = true;
      pending?.reject(error);
      pending = null;
      onCrash(error);
    };

    worker.onmessage = (event: MessageEvent<WorkerOut>) => {
      const data = event.data;
      if (!data || typeof data !== "object") return;
      if (data.type === "progress") {
        onProgress({ ratio: data.ratio, label: data.label });
        return;
      }
      if (data.type === "ready") {
        if (settled) return;
        settled = true;
        resolve({
          kind: data.kind,
          stop() {
            const message: WorkerIn = { type: "stop" };
            worker.postMessage(message);
          },
          release() {
            worker.terminate();
          },
          generate(history, uncensored, onDelta) {
            if (crashed) {
              return Promise.reject(new Error("Wolf couldn't start the model in this browser."));
            }
            const id = ++nextId;
            return new Promise<string>((resolveReply, rejectReply) => {
              if (pending) pending.reject(new Error("Wolf started another reply."));
              pending = { id, onDelta, resolve: resolveReply, reject: rejectReply };
              const message: WorkerIn = {
                type: "generate",
                id,
                messages: history,
                uncensored,
              };
              worker.postMessage(message);
            });
          },
        });
        return;
      }
      if (data.type === "delta" && pending && pending.id === data.id) {
        pending.onDelta(data.text);
        return;
      }
      if (data.type === "done" && pending && pending.id === data.id) {
        const current = pending;
        pending = null;
        current.resolve(data.text);
        return;
      }
      if (data.type === "error") {
        const error = new Error(data.message);
        if (pending && (data.id === undefined || pending.id === data.id)) {
          const current = pending;
          pending = null;
          current.reject(error);
          return;
        }
        if (!settled) rejectLoad(error);
      }
    };

    choosePlan()
      .then((plan) => {
        if (settled) return;
        const message: WorkerIn = { type: "load", plan };
        worker.postMessage(message);
      })
      .catch((error: unknown) => {
        rejectLoad(error instanceof Error ? error : new Error(String(error)));
      });
  });
}
