import type { WorkerIn, WorkerOut } from "./protocol";

function post(message: WorkerOut): void {
  self.postMessage(message);
}

// Posted before any model import so a silent module-worker failure can time out
// and fall back to the page thread instead of leaving the button unchanged.
post({ type: "alive" });

self.onmessage = (event: MessageEvent<WorkerIn>) => {
  const data = event.data;
  if (!data || typeof data !== "object" || !("type" in data)) return;
  void import("./runtime")
    .then((runtime) => runtime.handleWorkerMessage(data, post))
    .catch((error: unknown) => {
      const message =
        error instanceof Error && error.message
          ? error.message
          : "Wolf couldn't start the model in this browser.";
      const id = data.type === "generate" ? data.id : undefined;
      post({ type: "error", id, message });
    });
};
