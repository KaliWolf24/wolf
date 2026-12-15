import type { ProgressInfo } from "@huggingface/transformers";

export interface LoadUpdate {
  ratio: number;
  label: string;
}

export function mapProgress(info: ProgressInfo): LoadUpdate | null {
  if (info.status === "progress_total" || info.status === "progress") {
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

function formatMB(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (!Number.isFinite(mb) || mb <= 0) return "0 MB";
  if (mb < 10) return `${mb.toFixed(1)} MB`;
  return `${Math.round(mb)} MB`;
}

function clamp(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}
