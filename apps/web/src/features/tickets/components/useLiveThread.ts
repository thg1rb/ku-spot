"use client";

import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { ApiError } from "@/lib/api/client";
import { getTicketThread, type PrivateMessage, type TicketThread } from "@/lib/api/threads";

type Connection = "live" | "reconnecting" | "polling";

type ThreadState = Pick<TicketThread, "canView" | "canPost"> & {
  ticketId: string;
  ticketStatus: "IN_PROGRESS" | "RESOLVED" | "VOIDED";
  message?: PrivateMessage;
};

function writable(thread: TicketThread | null) {
  return thread?.canView && thread.ticketStatus === "WAITING_INFORMATION";
}

// PostgreSQL can distinguish messages within the same millisecond.
function submillisecond(timestamp: string) {
  const fraction = timestamp.match(/\.(\d+)/)?.[1] ?? "";
  return Number(fraction.padEnd(6, "0").slice(3, 6));
}

function mergeMessages(messages: PrivateMessage[], message: PrivateMessage) {
  if (messages.some(({ id }) => id === message.id)) return messages;
  return [...messages, message].sort(
    (a, b) =>
      Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
      submillisecond(a.createdAt) - submillisecond(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}

function decode<T>(event: Event): T | undefined {
  if (!(event instanceof MessageEvent)) return;
  try {
    return JSON.parse(event.data) as T;
  } catch {
    return undefined;
  }
}

export function useLiveThread(ticketId: string, onTicketStateChange?: () => void) {
  const [thread, setThread] = useState<TicketThread | null>(null);
  const [error, setError] = useState(false);
  const [connection, setConnection] = useState<Connection>("reconnecting");
  const [attempt, setAttempt] = useState(0);
  const notify = useEffectEvent(() => onTicketStateChange?.());

  useEffect(() => {
    return connectThread(ticketId, { setThread, setError, setConnection, notify: () => notify() });
  }, [ticketId, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const append = useCallback((message: PrivateMessage) => {
    setThread((current) =>
      current && writable(current)
        ? { ...current, messages: mergeMessages(current.messages, message) }
        : current,
    );
  }, []);

  return { thread, connection, error, reload, append };
}

type ThreadUpdates = {
  setThread: React.Dispatch<React.SetStateAction<TicketThread | null>>;
  setError: (error: boolean) => void;
  setConnection: (connection: Connection) => void;
  notify: () => void;
};

function connectThread(ticketId: string, ui: ThreadUpdates) {
  const controller = new AbortController();
  let source: EventSource | undefined;
  let cursor: string | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let retryAt = 0;
  let failures = 0;
  let waiting = false;
  let loading = false;

  function closeStream() {
    source?.close();
    source = undefined;
  }

  function stop() {
    waiting = false;
    clearTimeout(pollTimer);
    closeStream();
  }

  function applySnapshot(snapshot: TicketThread) {
    const changed = waiting && !writable(snapshot);
    waiting = Boolean(writable(snapshot));
    cursor = snapshot.messages.at(-1)?.id;
    ui.setThread(snapshot);
    ui.setError(false);
    if (!waiting) stop();
    if (changed) ui.notify();
  }

  async function load() {
    if (loading) return;
    loading = true;
    await loadSnapshot(ticketId, controller.signal, {
      accept: applySnapshot,
      deny: () => {
        const changed = waiting;
        stop();
        ui.setThread(null);
        ui.setError(false);
        if (changed) ui.notify();
      },
      failed: () => {
        if (!waiting) ui.setError(true);
      },
    });
    loading = false;
  }

  async function poll() {
    if (!waiting || document.hidden || controller.signal.aborted || loading) return;
    await load();
    if (!waiting || document.hidden || controller.signal.aborted) return;
    if (Date.now() >= retryAt && typeof EventSource !== "undefined") openStream();
    else pollTimer = setTimeout(() => void poll(), 7_000);
  }

  function startPolling() {
    closeStream();
    retryAt = Date.now() + 60_000;
    ui.setConnection("polling");
    clearTimeout(pollTimer);
    void poll();
  }

  async function resync() {
    closeStream();
    cursor = undefined;
    await load();
    if (!controller.signal.aborted && waiting && !document.hidden) openStream();
  }

  function openStream() {
    if (source || !waiting || document.hidden || controller.signal.aborted) return;
    if (typeof EventSource === "undefined") return startPolling();
    retryAt = 0;
    ui.setConnection("reconnecting");
    const stream = new EventSource(streamURL(ticketId, cursor));
    source = stream;

    bindStream(stream, ticketId, ui, {
      current: () => source === stream,
      opened: () => {
        failures = 0;
      },
      failed: () => ++failures >= 3,
      advance: (id) => {
        cursor = id;
      },
      stop,
      startPolling,
      resync: () => void resync(),
    });
  }

  const unwatch = watchVisibility(
    closeStream,
    () => clearTimeout(pollTimer),
    () => (retryAt ? void poll() : openStream()),
  );
  void load().then(openStream);
  return () => {
    controller.abort();
    stop();
    unwatch();
  };
}

type StreamLifecycle = {
  current: () => boolean;
  opened: () => void;
  failed: () => boolean;
  advance: (id: string) => void;
  stop: () => void;
  startPolling: () => void;
  resync: () => void;
};

function bindStream(
  stream: EventSource,
  ticketId: string,
  ui: ThreadUpdates,
  live: StreamLifecycle,
) {
  stream.onopen = () => {
    if (!live.current()) return;
    live.opened();
    ui.setConnection("live");
  };
  stream.onerror = () => {
    if (!live.current()) return;
    if (live.failed() || stream.readyState === EventSource.CLOSED) live.startPolling();
    else ui.setConnection("reconnecting");
  };
  stream.addEventListener("message.created", (event) => {
    const message = decode<PrivateMessage>(event);
    if (!live.current() || message?.ticketId !== ticketId) return;
    live.advance(message.id);
    ui.setThread((current) =>
      current ? { ...current, messages: mergeMessages(current.messages, message) } : current,
    );
  });
  stream.addEventListener("thread.state_changed", (event) => {
    const state = decode<ThreadState>(event);
    if (!live.current() || state?.ticketId !== ticketId) return;
    live.stop();
    ui.setThread((current) => {
      if (!current || !state.canView || state.ticketStatus !== "IN_PROGRESS") return null;
      const messages = state.message
        ? mergeMessages(current.messages, state.message)
        : current.messages;
      return { ticketStatus: state.ticketStatus, canView: true, canPost: false, messages };
    });
    ui.notify();
  });
  stream.addEventListener("access.revoked", () => {
    if (!live.current()) return;
    live.stop();
    ui.setThread(null);
    ui.notify();
  });
  stream.addEventListener("resync", () => {
    if (live.current()) live.resync();
  });
}

async function loadSnapshot(
  ticketId: string,
  signal: AbortSignal,
  update: { accept: (snapshot: TicketThread) => void; deny: () => void; failed: () => void },
) {
  try {
    const snapshot = await getTicketThread(ticketId, signal);
    if (!signal.aborted) update.accept(snapshot);
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof ApiError && [401, 403, 404].includes(error.status)) update.deny();
    else update.failed();
  }
}

function watchVisibility(pause: () => void, clearPoll: () => void, resume: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function changed() {
    clearTimeout(timer);
    clearPoll();
    if (document.hidden) timer = setTimeout(pause, 30_000);
    else resume();
  }
  document.addEventListener("visibilitychange", changed);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", changed);
  };
}

function streamURL(ticketId: string, cursor: string | undefined) {
  const path = "/api/v1/tickets/" + encodeURIComponent(ticketId) + "/thread/events";
  return cursor ? path + "?afterId=" + encodeURIComponent(cursor) : path;
}
