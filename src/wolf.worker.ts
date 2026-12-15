import {
  InterruptableStoppingCriteria,
  TextStreamer,
  env,
  pipeline,
  type Message,
  type ProgressInfo,
} from "@huggingface/transformers";
import { MODEL_ID } from "./model";
import { systemPrompt } from "./persona";
import type { RunPlan } from "./plan";
import { mapProgress } from "./progress";
import type { WorkerIn, WorkerOut } from "./protocol";
import type { ChatMessage } from "./storage";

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
      streamer: InstanceType<typeof TextStreamer>;
      stopping_criteria: InstanceType<typeof InterruptableStoppingCriteria>;
    },
  ): Promise<unknown>;
};

let generator: ChatGenerator | null = null;
let activePlan: RunPlan | null = null;
let stopping: InstanceType<typeof InterruptableStoppingCriteria> | null = null;

function post(message: WorkerOut): void {
  self.postMessage(message);
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Wolf couldn't start the model in this browser.";
}

function configureRuntime(): void {
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  env.useWasmCache = true;
  const wasm = env.backends.onnx.wasm as { numThreads?: number; proxy?: boolean } | undefined;
  if (wasm) {
    wasm.numThreads = 1;
    wasm.proxy = false;
  }
}

async function createGenerator(plan: RunPlan): Promise<ChatGenerator> {
  const created = await pipeline("text-generation", MODEL_ID, {
    dtype: plan.dtype,
    device: plan.device,
    progress_callback: (info: ProgressInfo) => {
      const update = mapProgress(info);
      if (update) post({ type: "progress", ratio: update.ratio, label: update.label });
    },
  });
  return created as unknown as ChatGenerator;
}

async function load(plan: RunPlan): Promise<void> {
  configureRuntime();
  post({ type: "progress", ratio: 0, label: "Loading Wolf's runtime…" });
  let kind: RunPlan["device"] = plan.device;
  try {
    generator = await createGenerator(plan);
    activePlan = plan;
  } catch (error) {
    if (plan.device === "wasm") throw error;
    kind = "wasm";
    activePlan = {
      device: "wasm",
      dtype: plan.dtype,
      maxNewTokens: 64,
      maxPromptTokens: 512,
    };
    post({
      type: "progress",
      ratio: 0,
      label: "WebGPU didn't start. Switching to the built-in fallback…",
    });
    generator = await createGenerator(activePlan);
  }
  post({ type: "ready", kind });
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

async function generate(id: number, history: ChatMessage[], uncensored: boolean): Promise<void> {
  if (!generator || !activePlan) {
    post({ type: "error", id, message: "Wolf isn't ready yet." });
    return;
  }
  stopping = new InterruptableStoppingCriteria();
  let full = "";
  const streamer = new TextStreamer(generator.tokenizer as ConstructorParameters<typeof TextStreamer>[0], {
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
      stopping_criteria: stopping,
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

self.onmessage = (event: MessageEvent<WorkerIn>) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  if (data.type === "stop") {
    stopping?.interrupt();
    return;
  }
  const task = data.type === "load" ? load(data.plan) : generate(data.id, data.messages, data.uncensored);
  task.catch((error: unknown) => {
    post({
      type: "error",
      id: data.type === "generate" ? data.id : undefined,
      message: errorText(error),
    });
  });
};
