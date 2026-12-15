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
  modelId: string;
  modelName: string;
  dtype: string;
  generate(
    history: ChatMessage[],
    uncensored: boolean,
    onDelta: (text: string) => void,
  ): Promise<string>;
  stop(): void;
  release(): void;
}

export { deviceLabel };

class WorkerStartupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkerStartupError";
  }
}

interface PendingReply {
  id: number;
  onDelta: (text: string) => void;
  resolve: (text: string) => void;
  reject: (error: Error) => void;
}

interface Transport {
  send(message: WorkerIn): void;
  close(): void;
  onMessage(handler: (data: WorkerOut) => void): void;
  onError(handler: (error: Error) => void): void;
}

export function loadEngine(
  onProgress: (update: LoadUpdate) => void,
  onCrash: (error: Error) => void,
): Promise<WolfEngine> {
  return loadWithFallback(onProgress, onCrash);
}

async function loadWithFallback(
  onProgress: (update: LoadUpdate) => void,
  onCrash: (error: Error) => void,
): Promise<WolfEngine> {
  let startupError: WorkerStartupError | null = null;
  if (moduleWorkerSupported()) {
    try {
      return await loadInWorker(onProgress, onCrash);
    } catch (error) {
      if (!(error instanceof WorkerStartupError)) throw error;
      startupError = error;
    }
  }
  try {
    return await loadOnPage(onProgress, onCrash);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (startupError) {
      throw new Error(`${message}\nWorker: ${startupError.message}`);
    }
    throw error instanceof Error ? error : new Error(message);
  }
}

function moduleWorkerSupported(): boolean {
  if (typeof Worker !== "function") return false;
  try {
    const ua = navigator.userAgent || "";
    const ios =
      /iPhone|iPad|iPod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (ios) {
      // Module workers arrived in iOS 15. Blob-URL probes throw on iOS even
      // when a same-origin module worker would work, so trust the OS version.
      const match = ua.match(/(?:iPhone )?OS (\d+)[_.]/);
      const major = match ? Number(match[1]) : 16;
      return major >= 15;
    }
    const url = URL.createObjectURL(new Blob(["export {};"], { type: "text/javascript" }));
    try {
      const worker = new Worker(url, { type: "module" });
      worker.terminate();
      return true;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return false;
  }
}

async function loadInWorker(
  onProgress: (update: LoadUpdate) => void,
  onCrash: (error: Error) => void,
): Promise<WolfEngine> {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./wolf.worker.ts", import.meta.url), { type: "module" });
  } catch (error) {
    throw new WorkerStartupError(
      error instanceof Error ? error.message : "This browser can't start a module worker.",
    );
  }
  try {
    await waitForAlive(worker);
  } catch (error) {
    worker.terminate();
    throw error instanceof WorkerStartupError
      ? error
      : new WorkerStartupError(error instanceof Error ? error.message : "The model worker did not start.");
  }
  return openSession(
    {
      send(message) {
        worker.postMessage(message);
      },
      close() {
        worker.terminate();
      },
      onMessage(handler) {
        worker.onmessage = (event: MessageEvent<WorkerOut>) => {
          handler(event.data);
        };
      },
      onError(handler) {
        worker.onerror = (event) => {
          event.preventDefault();
          handler(new Error(event.message || "The model worker failed."));
        };
      },
    },
    onProgress,
    onCrash,
    true,
  );
}

function waitForAlive(worker: Worker): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new WorkerStartupError("The model worker did not start."));
    }, 6000);
    const onMessage = (event: MessageEvent<WorkerOut>) => {
      if (event.data?.type !== "alive") return;
      cleanup();
      resolve();
    };
    const onError = (event: ErrorEvent) => {
      event.preventDefault();
      cleanup();
      reject(new WorkerStartupError(event.message || "The model worker failed to start."));
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
  });
}

async function loadOnPage(
  onProgress: (update: LoadUpdate) => void,
  onCrash: (error: Error) => void,
): Promise<WolfEngine> {
  const runtime = await import("./runtime");
  let handler: ((data: WorkerOut) => void) | null = null;
  let closed = false;
  return openSession(
    {
      send(message) {
        if (closed) return;
        void runtime.handleWorkerMessage(message, (out) => handler?.(out)).catch((error: unknown) => {
          handler?.({
            type: "error",
            id: message.type === "generate" ? message.id : undefined,
            message: runtime.errorText(error),
          });
        });
      },
      close() {
        closed = true;
        handler = null;
      },
      onMessage(next) {
        handler = next;
      },
      onError() {
        // Page-thread failures arrive as error messages.
      },
    },
    onProgress,
    onCrash,
    false,
  );
}

function openSession(
  transport: Transport,
  onProgress: (update: LoadUpdate) => void,
  onCrash: (error: Error) => void,
  fallbackStartup: boolean,
): Promise<WolfEngine> {
  let settled = false;
  let pending: PendingReply | null = null;
  let nextId = 0;
  let crashed = false;
  let sawProgress = false;
  let startupTimer = 0;

  return new Promise<WolfEngine>((resolve, reject) => {
    const fail = (error: Error) => {
      window.clearTimeout(startupTimer);
      const startup =
        fallbackStartup && !sawProgress && !(error instanceof WorkerStartupError)
          ? new WorkerStartupError(error.message)
          : error;
      if (!settled) {
        settled = true;
        transport.close();
        reject(startup);
        return;
      }
      crashed = true;
      pending?.reject(error);
      pending = null;
      onCrash(error);
    };

    startupTimer = window.setTimeout(() => {
      if (settled || sawProgress) return;
      fail(new Error("Wolf started, but the runtime never reported progress."));
    }, 45000);

    transport.onError(fail);
    transport.onMessage((data) => {
      if (!data || typeof data !== "object") return;
      if (data.type === "alive") return;
      if (data.type === "progress") {
        sawProgress = true;
        window.clearTimeout(startupTimer);
        onProgress({ ratio: data.ratio, label: data.label });
        return;
      }
      if (data.type === "ready") {
        if (settled) return;
        settled = true;
        window.clearTimeout(startupTimer);
        resolve({
          kind: data.kind,
          modelId: data.modelId,
          modelName: data.modelName,
          dtype: data.dtype,
          stop() {
            transport.send({ type: "stop" });
          },
          release() {
            transport.close();
          },
          generate(history, uncensored, onDelta) {
            if (crashed) {
              return Promise.reject(new Error("The model crashed after it loaded."));
            }
            const id = ++nextId;
            return new Promise<string>((resolveReply, rejectReply) => {
              if (pending) pending.reject(new Error("Wolf started another reply."));
              pending = { id, onDelta, resolve: resolveReply, reject: rejectReply };
              transport.send({ type: "generate", id, messages: history, uncensored });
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
        if (!settled) fail(error);
      }
    });

    choosePlan()
      .then((plan) => {
        if (settled) return;
        transport.send({ type: "load", plan });
      })
      .catch((error: unknown) => {
        fail(error instanceof Error ? error : new Error(String(error)));
      });
  });
}
