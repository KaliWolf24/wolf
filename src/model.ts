export const MODEL_ID = "onnx-community/Qwen2.5-0.5B-Instruct-abliterated-ONNX";
export const MODEL_NAME = "Qwen2.5 0.5B abliterated";

// Smallest ONNX file in the repo. onnx/model_q4.onnx is 769,164,744 bytes,
// and the int8, uint8, bnb4, fp16, and fp32 files are larger too.
export const MODEL_DTYPE = "q4f16" as const;
export const WEIGHT_BYTES = 474_399_372;
export const TOKENIZER_BYTES = 11_421_896;
export const DOWNLOAD_BYTES = WEIGHT_BYTES + TOKENIZER_BYTES;

export function formatDownload(): string {
  return `${Math.round(DOWNLOAD_BYTES / 1_000_000)} MB`;
}
