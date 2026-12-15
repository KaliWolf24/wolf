import type { Message, ProgressInfo } from "@huggingface/transformers";
import { errorText } from "./errors";
import type { ModelSpec } from "./model";
import { systemPrompt } from "./persona";
import type { RunPlan } from "./plan";
import { mapProgress } from "./progress";
import type { WorkerIn, WorkerOut } from "./protocol";
import type { ChatMessage } from "./storage";

type Transformers = typeof import("@huggingface/transformers");

type ChatGenerator = {
  tokenizer: {
    apply_chat_template: (
      messages: Message[],
      options: { tokenize: true; return_tensor: false; add_generation_prompt: true },
    ) => unknown;
  };
  (
    messages: Message[],
    options: {
      max_new_tokens: number;
      do_sample: boolean;
      temperature: number;
      top_p: number;
      repetition_penalty: number;
      streamer: InstanceType<Transformers["TextStreamer"]>;
      stopping_criteria: InstanceType<Transformers["InterruptableStoppingCriteria"]>;
    },
  ): Promise<unknown>;
};

type WasmBackend = {
  numThreads?: number;
  proxy?: boolean;
  wasmPaths?: { mjs: string; wasm: string };
};

let transformers: Transformers | null = null;
let generator: ChatGenerator | null = null;
let activePlan: RunPlan | null = null;
let stopping: { interrupt: () => void } | null = null;

export { errorText };

export async function handleWorkerMessage(
  data: WorkerIn,
  post: (message: WorkerOut) => void,
): Promise<void> {
  if (data.type === "stop") {
    stopping?.interrupt();
    return;
  }
  if (data.type === "load") {
    await load(data.plan, post);
    return;
  }
  await generate(data.id, data.messages, data.uncensored, post);
}

async function load(plan: RunPlan, post: (message: WorkerOut) => void): Promise<void> {
  const runtime = await loadTransformers();
  post({ type: "progress", ratio: 0, label: "Loading Wolf's runtime…" });
  const loaded = await loadFirst(runtime, plan, post);
  activePlan = loaded.plan;
  post({
    type: "ready",
    kind: loaded.plan.device,
    modelId: loaded.model.id,
    modelName: loaded.model.name,
    dtype: loaded.model.dtype,
  });
}

async function loadFirst(
  runtime: Transformers,
  plan: RunPlan,
  post: (message: WorkerOut) => void,
): Promise<{ plan: RunPlan; model: ModelSpec }> {
  const errors: string[] = [];
  const first = await tryModels(runtime, plan.device, plan.models, plan, post, errors);
  if (first) return first;
  if (plan.device === "wasm") {
    throw new Error(errors.join("\n"));
  }
  post({
    type: "progress",
    ratio: 0,
    label: "WebGPU didn't start. Trying the smaller model…",
  });
  const wasmPlan: RunPlan = {
    ...plan,
    device: "wasm",
    models: plan.wasmModels,
    maxNewTokens: Math.min(plan.maxNewTokens, 80),
    maxPromptTokens: Math.min(plan.maxPromptTokens, 384),
  };
  const second = await tryModels(runtime, "wasm", plan.wasmModels, wasmPlan, post, errors);
  if (second) return second;
  throw new Error(errors.join("\n"));
}

async function tryModels(
  runtime: Transformers,
  device: RunPlan["device"],
  models: ModelSpec[],
  plan: RunPlan,
  post: (message: WorkerOut) => void,
  errors: string[],
): Promise<{ plan: RunPlan; model: ModelSpec } | null> {
  for (let index = 0; index < models.length; index += 1) {
    const model = models[index];
    if (!model) continue;
    try {
      generator = await createGenerator(runtime, model, device, post);
      return {
        model,
        plan: { ...plan, device, models: [model] },
      };
    } catch (error) {
      generator = null;
      errors.push(`${model.id} (${model.dtype}): ${errorText(error)}`);
      const next = models[index + 1];
      if (next) {
        post({
          type: "progress",
          ratio: 0,
          label: `${model.name} didn't start. Trying ${next.name}…`,
        });
      }
    }
  }
  return null;
}

async function loadTransformers(): Promise<Transformers> {
  if (transformers) return transformers;
  // GitHub Pages cannot send COOP/COEP. onnxruntime tries to invent a
  // SharedArrayBuffer by allocating shared memory, and that throws here.
  installSharedArrayBufferShim();
  const runtime = await import("@huggingface/transformers");
  configureRuntime(runtime);
  transformers = runtime;
  return runtime;
}

function installSharedArrayBufferShim(): void {
  try {
    if (typeof globalThis.SharedArrayBuffer === "function") return;
    Object.defineProperty(globalThis, "SharedArrayBuffer", {
      value: ArrayBuffer,
      configurable: true,
      writable: true,
    });
  } catch {
    // The load path reports the real error if wasm init still throws.
  }
}

function configureRuntime(runtime: Transformers): void {
  runtime.env.allowLocalModels = false;
  runtime.env.useBrowserCache = true;
  runtime.env.useWasmCache = true;
  const wasm = runtime.env.backends.onnx.wasm as WasmBackend | undefined;
  if (!wasm) return;
  // One thread and no proxy worker. Both need SharedArrayBuffer, which
  // GitHub Pages cannot enable.
  wasm.numThreads = 1;
  wasm.proxy = false;
  wasm.wasmPaths = localWasmUrls();
}

function localWasmUrls(): { mjs: string; wasm: string } {
  const stem = needsPlainWasm() ? "ort-wasm-simd-threaded" : "ort-wasm-simd-threaded.asyncify";
  const baseHref = globalThis.location?.href ?? "https://kaliwolf24.github.io/wolf/";
  const base = new URL(import.meta.env.BASE_URL, baseHref);
  return {
    mjs: new URL(`onnx/${stem}.js`, base).href,
    wasm: new URL(`onnx/${stem}.wasm`, base).href,
  };
}

function needsPlainWasm(): boolean {
  const ua = navigator.userAgent || "";
  const vendor = navigator.vendor || "";
  const apple =
    vendor.includes("Apple") &&
    !/CriOS|FxiOS|EdgiOS|OPiOS|Chrome|Android/i.test(ua);
  if (!apple) return false;
  const gpu = (navigator as Navigator & { gpu?: unknown }).gpu;
  const version = ua.match(/Version\/(\d+)/);
  // In-app WebKit often has no Version token. Treat that as pre-26 Safari,
  // which cannot run the asyncify wasm build.
  const below26 = version ? Number(version[1]) < 26 : /iPhone|iPad|iPod|Macintosh/.test(ua);
  return below26 && !gpu;
}

async function createGenerator(
  runtime: Transformers,
  model: ModelSpec,
  device: RunPlan["device"],
  post: (message: WorkerOut) => void,
): Promise<ChatGenerator> {
  const wasm = runtime.env.backends.onnx.wasm as WasmBackend | undefined;
  if (wasm) {
    wasm.numThreads = 1;
    wasm.proxy = false;
    if (!wasm.wasmPaths) wasm.wasmPaths = localWasmUrls();
  }
  const created = await runtime.pipeline("text-generation", model.id, {
    dtype: model.dtype,
    device,
    progress_callback: (info: ProgressInfo) => {
      const update = mapProgress(info);
      if (update) post({ type: "progress", ratio: update.ratio, label: update.label });
    },
  });
  return created as unknown as ChatGenerator;
}

function tokenCount(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (value && typeof value === "object") {
    const record = value as { length?: number; data?: ArrayLike<unknown>; dims?: number[] };
    if (record.data && typeof record.data.length === "number") return record.data.length;
    if (record.dims && record.dims.length > 0) return record.dims[record.dims.length - 1] ?? 0;
  }
  return Number.POSITIVE_INFINITY;
}

function fitHistory(history: ChatMessage[], uncensored: boolean, plan: RunPlan): Message[] {
  const system: Message = { role: "system", content: systemPrompt(uncensored) };
  const recent: Message[] = history
    .filter((message) => message.content.trim().length > 0)
    .slice(-6)
    .map((message) => ({
      role: message.role,
      content: message.content.slice(0, plan.maxPromptTokens > 512 ? 2000 : 800),
    }));
  let messages: Message[] = [system, ...recent];
  const tokenizer = generator?.tokenizer;
  if (!tokenizer) return messages;
  const countOf = (batch: Message[]) =>
    tokenCount(
      tokenizer.apply_chat_template(batch, {
        tokenize: true,
        return_tensor: false,
        add_generation_prompt: true,
      }),
    );
  while (messages.length > 2 && countOf(messages) > plan.maxPromptTokens) {
    messages = [system, ...messages.slice(2)];
  }
  if (messages.length > 1 && countOf(messages) > plan.maxPromptTokens) {
    const last = messages[messages.length - 1];
    if (last) {
      messages = [...messages.slice(0, -1), { role: last.role, content: last.content.slice(0, 240) }];
    }
  }
  return messages;
}

async function generate(
  id: number,
  history: ChatMessage[],
  uncensored: boolean,
  post: (message: WorkerOut) => void,
): Promise<void> {
  const runtime = transformers;
  if (!generator || !activePlan || !runtime) {
    post({ type: "error", id, message: "Wolf isn't ready yet." });
    return;
  }
  const criteria = new runtime.InterruptableStoppingCriteria();
  stopping = criteria;
  let full = "";
  const streamer = new runtime.TextStreamer(generator.tokenizer as ConstructorParameters<Transformers["TextStreamer"]>[0], {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (chunk) => {
      full += chunk;
      post({ type: "delta", id, text: full });
    },
  });
  try {
    await generator(fitHistory(history, uncensored, activePlan), {
      max_new_tokens: activePlan.maxNewTokens,
      do_sample: true,
      temperature: 0.8,
      top_p: 0.9,
      repetition_penalty: 1.08,
      streamer,
      stopping_criteria: criteria,
    });
    post({ type: "done", id, text: full.replace(/\u0000/g, "").trim() });
  } catch (error) {
    const text = full.replace(/\u0000/g, "").trim();
    if (text) post({ type: "done", id, text });
    else post({ type: "error", id, message: errorText(error) });
  } finally {
    stopping = null;
  }
}
