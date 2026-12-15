import { MODEL_DTYPE, formatDownload } from "./model";

export interface RunPlan {
  device: "wasm" | "webgpu";
  dtype: typeof MODEL_DTYPE;
  maxNewTokens: number;
  maxPromptTokens: number;
}

const IN_APP_TOKEN =
  /GSA\/|GoogleApp\/|\bFBAN\/|\bFBAV\/|FB_IAB|FB4A|Instagram|Snapchat|\bTwitter|Telegram|Grok|Musical\.ly|Bytedance|TikTok|Line\//i;

export function isInAppBrowser(userAgent: string): boolean {
  if (IN_APP_TOKEN.test(userAgent)) return true;
  // Grok's iOS browser is a WKWebView and often has no app token.
  // Real Safari has Version/ and Safari/. Chrome iOS has CriOS/.
  const ios = /iPhone|iPad|iPod/i.test(userAgent);
  if (!ios || !/AppleWebKit/i.test(userAgent)) return false;
  if (!/Safari\//.test(userAgent)) return true;
  if (!/CriOS\/|FxiOS\//.test(userAgent) && !/Version\//.test(userAgent)) return true;
  return false;
}

export function memoryRefusal(): string | null {
  try {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const memory = nav.deviceMemory;
    if (typeof memory === "number" && Number.isFinite(memory) && memory > 0 && memory <= 1) {
      return `This device reports ${memory} GB of memory. Wolf's model is about ${formatDownload()}, which is too big for that limit, so the download was not started. Open Wolf on a computer.`;
    }
    const heap = (performance as Performance & { memory?: { jsHeapSizeLimit?: number } }).memory
      ?.jsHeapSizeLimit;
    if (typeof heap === "number" && heap > 0 && heap < 700_000_000) {
      return `This browser only allows about ${Math.round(heap / 1_000_000)} MB for the page. Wolf's model is about ${formatDownload()}, so it can't load here. Open Wolf on a computer.`;
    }
  } catch {
    return null;
  }
  return null;
}

export function deviceLabel(kind: RunPlan["device"]): string {
  return kind === "webgpu" ? "WebGPU" : "built-in fallback";
}

function isMobile(userAgent: string): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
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
    const constrained = isMobile(navigator.userAgent) || isLowMemory() || !(await hasWebGPU());
    if (constrained) return phonePlan();
    return {
      device: "webgpu",
      dtype: MODEL_DTYPE,
      maxNewTokens: 180,
      maxPromptTokens: 2048,
    };
  } catch {
    return phonePlan();
  }
}

function phonePlan(): RunPlan {
  return {
    device: "wasm",
    dtype: MODEL_DTYPE,
    maxNewTokens: 64,
    maxPromptTokens: 512,
  };
}
