export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

const messagesKey = "wolf.v1.messages";
const uncensoredKey = "wolf.v1.uncensored";
const ageKey = "wolf.v1.age";
const askedKey = "wolf.v1.asked";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode can reject storage. The chat still works for this visit.
  }
}

function isMessage(value: unknown): value is ChatMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as ChatMessage;
  return (
    (message.role === "user" || message.role === "assistant") &&
    typeof message.content === "string"
  );
}

export function loadMessages(): ChatMessage[] {
  const raw = read(messagesKey);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isMessage).slice(-80);
  } catch {
    return [];
  }
}

export function saveMessages(messages: ChatMessage[]): void {
  write(messagesKey, JSON.stringify(messages.slice(-80)));
}

export function loadUncensored(): boolean {
  return read(uncensoredKey) === "on";
}

export function saveUncensored(on: boolean): void {
  write(uncensoredKey, on ? "on" : "off");
}

export function loadAgeConfirmed(): boolean {
  return read(ageKey) === "yes";
}

export function saveAgeConfirmed(): void {
  write(ageKey, "yes");
}

export function loadAsked(): boolean {
  return read(askedKey) === "yes";
}

export function saveAsked(): void {
  write(askedKey, "yes");
}
