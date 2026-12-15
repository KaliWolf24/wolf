import { MODEL_DTYPE } from "./model";

export interface RunPlan {
  device: "wasm" | "webgpu";
  dtype: typeof MODEL_DTYPE;
  maxNewTokens: number;
  maxPromptTokens: number;
}

export function isInAppBrowser(userAgent: string): boolean {
  return /GSA\/|GoogleApp\/|\bFBAN\/|\bFBAV\/|FB_IAB|FB4A|Instagram|Snapchat|Twitter/i.test(
    userAgent,
  );
}

export function deviceLabel(kind: RunPlan["device"]): string {
  return kind === "webgpu" ? "WebGPU" : "built-in fallback";
}

function isMobile(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
}

function isLowMemory(): boolean {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof memory === "number" && Number.isFinite(memory) && memory > 0 && memory <= 4;
}

async function hasWebGPU(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return Boolean(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

export async function choosePlan(): Promise<RunPlan> {
  const constrained = isMobile(navigator.userAgent) || isLowMemory() || !(await hasWebGPU());
  if (constrained) {
    return {
      device: "wasm",
      dtype: MODEL_DTYPE,
      maxNewTokens: 64,
      maxPromptTokens: 512,
    };
  }
  return {
    device: "webgpu",
    dtype: MODEL_DTYPE,
    maxNewTokens: 180,
    maxPromptTokens: 2048,
  };
}
