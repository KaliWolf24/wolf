import type { Message, ProgressInfo } from "@huggingface/transformers";
import { MODEL_DTYPE, MODEL_ID } from "./model";
import { systemPrompt } from "./persona";
import type { ChatMessage } from "./storage";

export type EngineKind = "webgpu" | "wasm";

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
}

type Runtime = typeof import("@huggingface/transformers");

let runtimePromise: Promise<Runtime> | null = null;

function loadRuntime(): Promise<Runtime> {
  runtimePromise ??= import("@huggingface/transformers");
  return runtimePromise;
}

function configureRuntime(runtime: Runtime): void {
  runtime.env.allowLocalModels = false;
  runtime.env.useBrowserCache = true;
  const wasm = runtime.env.backends.onnx.wasm as { numThreads?: number; proxy?: boolean } | undefined;
  if (wasm) {
    wasm.numThreads = 1;
    // Run WASM off the main thread so tokens can stream and Stop can interrupt.
    wasm.proxy = true;
  }
}

export async function detectEngineKind(): Promise<EngineKind> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
  if (!gpu) return "wasm";
  try {
    const adapter = await gpu.requestAdapter();
    return adapter ? "webgpu" : "wasm";
  } catch {
    return "wasm";
  }
}

function formatMB(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (!Number.isFinite(mb) || mb <= 0) return "0 MB";
  if (mb < 10) return `${mb.toFixed(1)} MB`;
  return `${Math.round(mb)} MB`;
}

function mapProgress(info: ProgressInfo): LoadUpdate | null {
  if (info.status === "progress_total") {
    const ratio = info.total > 0 ? info.loaded / info.total : info.progress / 100;
    const label =
      ratio >= 0.995
        ? "Getting the model ready on this device…"
        : `Downloading the model… ${formatMB(info.loaded)} of ${formatMB(info.total)}`;
    return { ratio: clamp(ratio), label };
  }
  if (info.status === "progress") {
    const ratio = info.total > 0 ? info.loaded / info.total : info.progress / 100;
    const label =
      ratio >= 0.995
        ? "Getting the model ready on this device…"
        : `Downloading the model… ${formatMB(info.loaded)} of ${formatMB(info.total)}`;
    return { ratio: clamp(ratio), label };
  }
  if (info.status === "initiate" || info.status === "download") {
    return { ratio: 0, label: "Starting the model download…" };
  }
  if (info.status === "done") {
    return { ratio: 1, label: "Getting the model ready on this device…" };
  }
  return null;
}

function clamp(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

async function createPipeline(kind: EngineKind, onProgress: (update: LoadUpdate) => void) {
  const runtime = await loadRuntime();
  configureRuntime(runtime);
  const generator = await runtime.pipeline("text-generation", MODEL_ID, {
    dtype: MODEL_DTYPE,
    device: kind,
    progress_callback: (info: ProgressInfo) => {
      const update = mapProgress(info);
      if (update) onProgress(update);
    },
  });
  return { runtime, generator };
}

export async function loadEngine(onProgress: (update: LoadUpdate) => void): Promise<WolfEngine> {
  onProgress({ ratio: 0, label: "Loading Wolf's runtime…" });
  const preferred = await detectEngineKind();
  if (preferred === "wasm") {
    onProgress({
      ratio: 0,
      label: "No WebGPU in this browser. Wolf will run on the built-in fallback, still on your device.",
    });
  }

  let kind: EngineKind = preferred;
  let loaded: Awaited<ReturnType<typeof createPipeline>>;
  try {
    loaded = await createPipeline(preferred, onProgress);
  } catch (error) {
    if (preferred === "wasm") throw error;
    kind = "wasm";
    onProgress({
      ratio: 0,
      label: "WebGPU didn't start. Switching to the built-in fallback…",
    });
    loaded = await createPipeline("wasm", onProgress);
  }

  return bindEngine(loaded.runtime, loaded.generator, kind);
}

function bindEngine(
  runtime: Runtime,
  generator: Awaited<ReturnType<Runtime["pipeline"]>>,
  kind: EngineKind,
): WolfEngine {
  let stopping: InstanceType<Runtime["InterruptableStoppingCriteria"]> | null = null;
  const chat = generator as unknown as {
    tokenizer: ConstructorParameters<Runtime["TextStreamer"]>[0];
    (
      messages: Message[],
      options: {
        max_new_tokens: number;
        do_sample: boolean;
        temperature: number;
        top_p: number;
        repetition_penalty: number;
        streamer: InstanceType<Runtime["TextStreamer"]>;
        stopping_criteria: InstanceType<Runtime["InterruptableStoppingCriteria"]>;
      },
    ): Promise<unknown>;
  };

  return {
    kind,
    stop() {
      stopping?.interrupt();
    },
    async generate(history, uncensored, onDelta) {
      stopping = new runtime.InterruptableStoppingCriteria();
      let full = "";
      const streamer = new runtime.TextStreamer(chat.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (chunk) => {
          full += chunk;
          onDelta(full);
        },
      });

      const recent = history
        .filter((message) => message.content.trim().length > 0)
        .slice(-8)
        .map((message) => ({
          role: message.role,
          content: message.content.slice(0, 2000),
        }));

      const messages: Message[] = [
        { role: "system", content: systemPrompt(uncensored) },
        ...recent,
      ];

      try {
        await chat(messages, {
          max_new_tokens: 180,
          do_sample: true,
          temperature: 0.8,
          top_p: 0.9,
          repetition_penalty: 1.08,
          streamer,
          stopping_criteria: stopping,
        });
      } finally {
        stopping = null;
      }

      return full.replace(/\u0000/g, "").trim();
    },
  };
}

export function deviceLabel(kind: EngineKind): string {
  return kind === "webgpu" ? "WebGPU" : "built-in fallback";
}
