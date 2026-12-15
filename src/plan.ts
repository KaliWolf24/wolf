import { QWEN, SMOL_135, SMOL_360, downloadBytes, formatMegabytes, type ModelSpec } from "./model";

export interface RunPlan {
  device: "wasm" | "webgpu";
  /** Tried in order. A later model loads only if the earlier one throws. */
  models: ModelSpec[];
  /** Used when WebGPU throws. Same list as models when the plan is already WASM. */
  wasmModels: ModelSpec[];
  maxNewTokens: number;
  maxPromptTokens: number;
}

const IN_APP_TOKEN =
  /GSA\/|GoogleApp\/|\bFBAN\/|\bFBAV\/|FB_IAB|FB4A|Instagram|Snapchat|\bTwitter|Telegram|Grok|Musical\.ly|Bytedance|TikTok|Line\//i;

export function isInAppBrowser(userAgent: string): boolean {
  if (IN_APP_TOKEN.test(userAgent)) return true;
  const ios = /iPhone|iPad|iPod/i.test(userAgent);
  if (!ios || !/AppleWebKit/i.test(userAgent)) return false;
  if (!/Safari\//.test(userAgent)) return true;
  if (!/CriOS\/|FxiOS\//.test(userAgent) && !/Version\//.test(userAgent)) return true;
  return false;
}

export function isPhoneOrTablet(userAgent: string): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)) return true;
  try {
    return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
  } catch {
    return false;
  }
}

export function previewWakeLabel(userAgent: string): string {
  if (!isPhoneOrTablet(userAgent)) return "Wake up Wolf";
  return `Wake up Wolf (~${formatMegabytes(downloadBytes(SMOL_135))})`;
}

export function memoryRefusal(): string | null {
  try {
    const heap = (performance as Performance & { memory?: { jsHeapSizeLimit?: number } }).memory
      ?.jsHeapSizeLimit;
    const need = downloadBytes(SMOL_135);
    if (typeof heap === "number" && heap > 0 && heap < need + 40_000_000) {
      return `This browser only allows about ${formatMegabytes(heap)} for the page. Wolf's phone model is about ${formatMegabytes(need)}, so it can't load here.`;
    }
  } catch {
    return null;
  }
  return null;
}

export function deviceLabel(kind: RunPlan["device"]): string {
  return kind === "webgpu" ? "WebGPU" : "built-in fallback";
}

function isLowMemory(): boolean {
  try {
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    return typeof memory === "number" && Number.isFinite(memory) && memory > 0 && memory <= 4;
  } catch {
    return false;
  }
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
  try {
    const phone = isPhoneOrTablet(navigator.userAgent) || isLowMemory();
    if (phone) return phonePlan();
    if (!(await hasWebGPU())) return desktopWasmPlan();
    return {
      device: "webgpu",
      models: [QWEN],
      wasmModels: [SMOL_360, SMOL_135],
      maxNewTokens: 180,
      maxPromptTokens: 2048,
    };
  } catch {
    return phonePlan();
  }
}

function phonePlan(): RunPlan {
  // 360M's smallest q4/int8 file is 363 MB, over the iOS budget.
  // Phones load 135M int8. Desktop WASM still tries 360M first.
  return {
    device: "wasm",
    models: [SMOL_135],
    wasmModels: [SMOL_135],
    maxNewTokens: 80,
    maxPromptTokens: 384,
  };
}

function desktopWasmPlan(): RunPlan {
  return {
    device: "wasm",
    models: [SMOL_360, SMOL_135],
    wasmModels: [SMOL_360, SMOL_135],
    maxNewTokens: 96,
    maxPromptTokens: 384,
  };
}
