export type ModelDtype = "q4" | "int8" | "q4f16";

export interface ModelSpec {
  id: string;
  name: string;
  dtype: ModelDtype;
  /** onnx/model_<dtype>.onnx size in bytes, from the Hugging Face tree API. */
  weightBytes: number;
  tokenizerBytes: number;
}

// Desktop WebGPU. Smallest file in this repo; q4 and int8 are larger.
export const QWEN: ModelSpec = {
  id: "onnx-community/Qwen2.5-0.5B-Instruct-abliterated-ONNX",
  name: "Qwen2.5 0.5B abliterated",
  dtype: "q4f16",
  weightBytes: 474_399_372,
  tokenizerBytes: 11_421_896,
};

// Smallest non-fp16 file. q4 is 386,495,938 bytes and q4f16 is mixed precision.
export const SMOL_360: ModelSpec = {
  id: "onnx-community/SmolLM2-360M-Instruct-ONNX",
  name: "SmolLM2 360M",
  dtype: "int8",
  weightBytes: 363_115_149,
  tokenizerBytes: 3_522_656,
};

// Smallest non-fp16 file. q4 is 180,581,125 bytes. No abliterated ONNX exists.
export const SMOL_135: ModelSpec = {
  id: "onnx-community/SmolLM2-135M-Instruct-ONNX",
  name: "SmolLM2 135M",
  dtype: "int8",
  weightBytes: 135_658_354,
  tokenizerBytes: 3_522_656,
};

export function downloadBytes(model: ModelSpec): number {
  return model.weightBytes + model.tokenizerBytes;
}

export function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}
