import "@fontsource/fraunces/latin-600.css";
import "@fontsource/outfit/latin-400.css";
import "@fontsource/outfit/latin-500.css";
import "@fontsource/outfit/latin-600.css";
import "./style.css";
import { deviceLabel, loadEngine, type WolfEngine } from "./engine";
import { MODEL_DTYPE, MODEL_NAME, formatDownload } from "./model";
import { isInAppBrowser } from "./plan";
import { WELCOME } from "./persona";
import {
  loadAgeConfirmed,
  loadAsked,
  loadMessages,
  loadUncensored,
  saveAgeConfirmed,
  saveAsked,
  saveMessages,
  saveUncensored,
  type ChatMessage,
} from "./storage";

type Phase = "asleep" | "loading" | "ready" | "generating" | "error";

const app = must<HTMLElement>("app");
const log = must<HTMLElement>("log");
const draft = must<HTMLTextAreaElement>("draft");
const send = must<HTMLButtonElement>("send");
const stop = must<HTMLButtonElement>("stop");
const form = must<HTMLFormElement>("composer");
const status = must<HTMLElement>("status");
const statusLabel = must<HTMLElement>("status-label");
const statusNote = must<HTMLElement>("status-note");
const bar = must<HTMLElement>("bar");
const barFill = must<HTMLElement>("bar-fill");
const retry = must<HTMLButtonElement>("retry");
const wake = must<HTMLButtonElement>("wake");
const inAppTip = must<HTMLElement>("inapp-tip");
const copyLink = must<HTMLButtonElement>("copy-link");
const dismissTip = must<HTMLButtonElement>("dismiss-tip");
const uncensoredButton = must<HTMLButtonElement>("uncensored");
const clearButton = must<HTMLButtonElement>("clear");
const modelLine = must<HTMLElement>("model-line");
const announce = must<HTMLElement>("announce");
const ageDialog = must<HTMLDialogElement>("age-dialog");
const ageYes = must<HTMLButtonElement>("age-yes");
const ageNo = must<HTMLButtonElement>("age-no");
const clearDialog = must<HTMLDialogElement>("clear-dialog");
const clearYes = must<HTMLButtonElement>("clear-yes");
const clearNo = must<HTMLButtonElement>("clear-no");

const CACHE_NOTE = `The first wake downloads about ${formatDownload()} once. After that, your browser keeps it cached.`;

let phase: Phase = "asleep";
let acceptProgress = false;
let messages = seedMessages();
let uncensored = loadUncensored();
let pinned = true;
let engine: WolfEngine | null = null;
let saveTimer = 0;
let generation = 0;

renderAll();
syncUncensored();
showAsleep();
setupInAppTip();

if (!loadAsked()) {
  ageDialog.showModal();
}

uncensoredButton.addEventListener("click", () => {
  if (uncensored) {
    setUncensored(false);
    return;
  }
  if (loadAgeConfirmed()) {
    setUncensored(true);
    return;
  }
  if (!ageDialog.open) ageDialog.showModal();
});

ageYes.addEventListener("click", () => {
  saveAgeConfirmed();
  saveAsked();
  setUncensored(true);
  ageDialog.close();
});

ageNo.addEventListener("click", () => {
  saveAsked();
  setUncensored(false);
  ageDialog.close();
});

ageDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  saveAsked();
  setUncensored(false);
  ageDialog.close();
});

clearButton.addEventListener("click", () => {
  if (!clearDialog.open) clearDialog.showModal();
});

clearYes.addEventListener("click", () => {
  generation += 1;
  engine?.stop();
  messages = [{ role: "assistant", content: WELCOME }];
  saveMessages(messages);
  renderAll();
  if (phase === "generating") setPhase(engine ? "ready" : "loading");
  clearDialog.close();
  announce.textContent = "Chat cleared.";
});

clearNo.addEventListener("click", () => clearDialog.close());

retry.addEventListener("click", () => {
  void boot();
});

wake.addEventListener("click", () => {
  void boot();
});

dismissTip.addEventListener("click", () => {
  inAppTip.hidden = true;
  try {
    sessionStorage.setItem("wolf.inapp", "hidden");
  } catch {
    // The tip stays dismissed for this page view.
  }
});

copyLink.addEventListener("click", () => {
  void copyPageLink();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void sendDraft();
});

draft.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (phase === "ready") void sendDraft();
  }
});

draft.addEventListener("input", () => {
  resizeDraft();
  syncSend();
});

stop.addEventListener("click", () => {
  engine?.stop();
});

log.addEventListener("scroll", () => {
  pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 96;
});

function showAsleep(): void {
  acceptProgress = false;
  setPhase("asleep");
  status.hidden = false;
  statusLabel.textContent = "Wolf is asleep.";
  statusNote.textContent = `Waking Wolf downloads about ${formatDownload()} once. After that, your browser keeps it cached.`;
  bar.hidden = true;
  retry.hidden = true;
  wake.hidden = false;
}

function setupInAppTip(): void {
  if (!isInAppBrowser(navigator.userAgent)) return;
  try {
    if (sessionStorage.getItem("wolf.inapp") === "hidden") return;
  } catch {
    // Show the tip when storage is blocked.
  }
  inAppTip.hidden = false;
}

async function copyPageLink(): Promise<void> {
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    const area = document.createElement("textarea");
    area.value = url;
    area.setAttribute("readonly", "");
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  copyLink.textContent = "Copied";
  window.setTimeout(() => {
    copyLink.textContent = "Copy link";
  }, 1600);
}

async function boot(): Promise<void> {
  if (phase === "loading" || phase === "generating") return;
  engine?.release();
  engine = null;
  acceptProgress = true;
  setPhase("loading");
  retry.hidden = true;
  wake.hidden = true;
  showProgress(0, "Loading Wolf's runtime…", true);
  try {
    engine = await loadEngine(
      (update) => {
        if (!acceptProgress) return;
        const indeterminate = update.ratio <= 0;
        showProgress(update.ratio, update.label, indeterminate);
      },
      (error) => {
        engine?.release();
        engine = null;
        acceptProgress = false;
        modelLine.textContent = "";
        setPhase("error");
        showFailure(error);
      },
    );
    acceptProgress = false;
    app.dataset.device = engine.kind;
    app.dataset.dtype = MODEL_DTYPE;
    modelLine.textContent = `${MODEL_NAME} · ${MODEL_DTYPE} · ${deviceLabel(engine.kind)}`;
    status.hidden = true;
    setPhase("ready");
    draft.focus();
  } catch (error) {
    acceptProgress = false;
    engine = null;
    modelLine.textContent = "";
    setPhase("error");
    showFailure(error);
  }
}

async function sendDraft(): Promise<void> {
  if (!engine || phase !== "ready") return;
  const text = draft.value.trim();
  if (!text) return;

  const ticket = ++generation;
  draft.value = "";
  resizeDraft();
  messages.push({ role: "user", content: text });
  messages.push({ role: "assistant", content: "" });
  saveMessages(messages.filter((message) => message.content.trim().length > 0));
  renderAll();
  const body = lastBody();
  const bubble = body?.closest(".msg");
  bubble?.classList.add("streaming");
  setPhase("generating");
  pinned = true;
  scrollIfPinned();

  let stopped = false;
  const onStop = () => {
    stopped = true;
  };
  stop.addEventListener("click", onStop, { once: true });

  try {
    const reply = await engine.generate(messages.slice(0, -1), uncensored, (partial) => {
      if (ticket !== generation) return;
      const current = messages[messages.length - 1];
      if (current && current.role === "assistant") current.content = partial;
      if (body) body.textContent = partial;
      scrollIfPinned();
      scheduleSave();
    });
    if (ticket !== generation) return;
    const current = messages[messages.length - 1];
    if (current && current.role === "assistant") {
      const textOut = reply || (stopped ? "Stopped." : "I lost the thread. Ask me once more.");
      current.content = textOut;
      if (body) body.textContent = textOut;
    }
    saveMessages(messages);
    announce.textContent = stopped ? "Wolf stopped." : "Wolf replied.";
  } catch {
    if (ticket !== generation) return;
    const current = messages[messages.length - 1];
    if (current && current.role === "assistant" && !current.content.trim()) {
      current.content = "That one slipped into the trees. Try again.";
      if (body) body.textContent = current.content;
    }
    saveMessages(messages);
    announce.textContent = "Wolf hit a snag.";
  } finally {
    stop.removeEventListener("click", onStop);
    if (ticket !== generation) return;
    bubble?.classList.remove("streaming");
    if (engine) setPhase("ready");
    scrollIfPinned();
  }
}

function seedMessages(): ChatMessage[] {
  const saved = loadMessages();
  if (saved.length > 0) return saved;
  const seeded: ChatMessage[] = [{ role: "assistant", content: WELCOME }];
  saveMessages(seeded);
  return seeded;
}

function renderAll(): void {
  log.replaceChildren();
  for (const message of messages) {
    log.append(renderMessage(message));
  }
  scrollIfPinned();
}

function renderMessage(message: ChatMessage): HTMLElement {
  const article = document.createElement("article");
  article.className = message.role === "user" ? "msg user" : "msg wolf";
  const who = document.createElement("span");
  who.className = "who";
  who.textContent = message.role === "user" ? "You" : "Wolf";
  const body = document.createElement("p");
  body.className = "body";
  body.textContent = message.content;
  article.append(who, body);
  return article;
}

function lastBody(): HTMLElement | null {
  return log.querySelector(".msg:last-child .body");
}

function setUncensored(on: boolean): void {
  uncensored = on;
  saveUncensored(on);
  syncUncensored();
}

function syncUncensored(): void {
  uncensoredButton.setAttribute("aria-checked", uncensored ? "true" : "false");
  uncensoredButton.classList.toggle("is-on", uncensored);
}

function setPhase(next: Phase): void {
  phase = next;
  app.dataset.phase = next;
  const ready = next === "ready";
  draft.disabled = next === "asleep" || next === "loading" || next === "error";
  draft.placeholder =
    next === "ready" || next === "generating"
      ? "Say something to Wolf"
      : next === "error"
        ? "Wolf isn't ready yet"
        : next === "asleep"
          ? "Wake Wolf to start"
          : "Wolf is on the way…";
  send.hidden = next === "generating";
  stop.hidden = next !== "generating";
  wake.hidden = next !== "asleep";
  if (next !== "error") retry.hidden = true;
  syncSend();
  if (ready) resizeDraft();
}

function syncSend(): void {
  send.disabled = phase !== "ready" || draft.value.trim().length === 0;
}

function showProgress(ratio: number, label: string, indeterminate: boolean): void {
  status.hidden = false;
  retry.hidden = true;
  wake.hidden = true;
  statusLabel.textContent = label;
  statusNote.textContent = CACHE_NOTE;
  bar.hidden = false;
  bar.classList.toggle("indeterminate", indeterminate);
  const percent = Math.round(ratio * 100);
  barFill.style.width = indeterminate ? "40%" : `${percent}%`;
  bar.setAttribute("aria-valuenow", String(percent));
}

function showFailure(error: unknown): void {
  status.hidden = false;
  wake.hidden = true;
  retry.hidden = false;
  bar.hidden = true;
  bar.classList.remove("indeterminate");
  barFill.style.width = "0%";
  bar.setAttribute("aria-valuenow", "0");
  statusLabel.textContent = friendlyError(error);
  statusNote.textContent =
    "Wolf needs a current Chrome, Edge, Safari, or Firefox, plus enough free memory for a small model. WebGPU is used on desktop when this browser has it.";
}

function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/out of memory|allocation|oom/i.test(message)) {
    return "This device ran out of memory while loading the model. Close other tabs and try again.";
  }
  if (/failed to fetch|networkerror|network error|net::/i.test(message)) {
    return "Wolf couldn't download the model. Check the connection and try again.";
  }
  return "Wolf couldn't start the model in this browser.";
}

function resizeDraft(): void {
  draft.style.height = "auto";
  draft.style.height = `${Math.min(draft.scrollHeight, 140)}px`;
}

function scrollIfPinned(): void {
  if (!pinned) return;
  log.scrollTop = log.scrollHeight;
}

function scheduleSave(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => saveMessages(messages), 400);
}

function must<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}
