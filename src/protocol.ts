import type { RunPlan } from "./plan";
import type { ChatMessage } from "./storage";

export type WorkerIn =
  | { type: "load"; plan: RunPlan }
  | { type: "generate"; id: number; messages: ChatMessage[]; uncensored: boolean }
  | { type: "stop" };

export type WorkerOut =
  | { type: "alive" }
  | { type: "progress"; ratio: number; label: string }
  | { type: "ready"; kind: RunPlan["device"]; modelId: string; modelName: string; dtype: string }
  | { type: "delta"; id: number; text: string }
  | { type: "done"; id: number; text: string }
  | { type: "error"; id?: number; message: string };
