export function errorText(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current != null && !seen.has(current) && parts.length < 5) {
    seen.add(current);
    if (typeof current === "string") {
      parts.push(current);
      break;
    }
    if (current instanceof Error) {
      const message = current.message?.trim();
      if (message) parts.push(current.name && current.name !== "Error" ? `${current.name}: ${message}` : message);
      else if (current.name) parts.push(current.name);
      current = current.cause;
      continue;
    }
    if (typeof current === "object" && "message" in current) {
      const message = (current as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) parts.push(message.trim());
    }
    try {
      parts.push(JSON.stringify(current));
    } catch {
      parts.push(String(current));
    }
    break;
  }
  return parts.filter(Boolean).join(" — ") || "Unknown error";
}
