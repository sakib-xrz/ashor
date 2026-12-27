"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { SeatMap, SeatStatus } from "@/lib/types";

const SOCKET_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8000/ws";
/** The server sends a heartbeat every 5 seconds. */
const SILENCE_MS = 12_000;

type Message =
  | { type: "seats"; version: number; changes: { id: string; status: SeatStatus; until?: string }[] }
  | { type: "heartbeat"; version: number };

function applyChanges(map: SeatMap, message: Extract<Message, { type: "seats" }>): SeatMap {
  const changes = new Map(message.changes.map((c) => [c.id, c]));
  return {
    ...map,
    version: message.version,
    sections: map.sections.map((section) => ({
      ...section,
      rows: section.rows.map((row) =>
        row.seats.some((s) => changes.has(s.id))
          ? {
              ...row,
              seats: row.seats.map((seat) => {
                const change = changes.get(seat.id);
                return change ? { ...seat, status: change.status, until: change.until } : seat;
              }),
            }
          : row,
      ),
    })),
  };
}

/**
 * The seat map, kept live. Every change carries a version one higher than the last. If a message or
 * heartbeat shows we missed something, the whole map is loaded again.
 */
export function useSeatMap(eventId: string, enabled: boolean) {
  const client = useQueryClient();
  const [isLive, setIsLive] = useState(false);
  const newestSeen = useRef(0);
  const queryKey = ["seat-map", eventId];
  const query = useQuery({ queryKey, queryFn: () => api.seatMap(eventId), enabled, staleTime: 30_000 });
  const { data, refetch, isFetching } = query;

  // A change may commit while the map is loading. If so, the map we got is already old.
  useEffect(() => {
    if (data && !isFetching && data.version < newestSeen.current) void refetch();
  }, [data, isFetching, refetch]);

  useEffect(() => {
    if (!enabled) return;
    const key = ["seat-map", eventId];
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let stopped = false;

    const reload = () => client.invalidateQueries({ queryKey: key });

    const scheduleRetry = () => {
      if (stopped) return;
      clearTimeout(retry);
      const wait = Math.min(1_000 * 2 ** attempts++, 10_000) * (0.5 + Math.random() / 2);
      // Loading the map first also renews an expired session, which the socket needs.
      retry = setTimeout(() => void reload().then(connect), wait);
    };

    const drop = () => {
      clearTimeout(silence);
      const old = socket;
      socket = null;
      setIsLive(false);
      if (old) {
        old.onclose = old.onmessage = old.onopen = null;
        old.close();
      }
    };

    const listen = () => {
      clearTimeout(silence);
      silence = setTimeout(() => {
        drop();
        scheduleRetry();
      }, SILENCE_MS);
    };

    function connect() {
      if (stopped || socket) return;
      socket = new WebSocket(`${SOCKET_URL}?eventId=${eventId}`);
      socket.onopen = () => {
        attempts = 0;
        setIsLive(true);
        listen();
        void reload(); // Anything that changed while we were away.
      };
      socket.onmessage = (event) => {
        listen();
        const message = JSON.parse(event.data as string) as Message;
        newestSeen.current = Math.max(newestSeen.current, message.version);
        const current = client.getQueryData<SeatMap>(key);
        if (!current || message.version <= current.version) return;
        if (message.type === "seats" && message.version === current.version + 1) {
          client.setQueryData(key, applyChanges(current, message));
        } else void reload();
      };
      socket.onclose = () => {
        drop();
        scheduleRetry();
      };
    }

    const goOffline = () => {
      drop();
      scheduleRetry();
    };
    const goOnline = () => {
      attempts = 0;
      if (!socket) scheduleRetry();
    };
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      drop();
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, [client, enabled, eventId]);

  return { ...query, isLive };
}
