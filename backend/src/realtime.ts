import type { Server as HttpServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { readTicket } from "./auth.js";
import { log } from "./log.js";

type Client = WebSocket & { role?: string };

export function attachRealtime(server: HttpServer) {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (socket: Client, request) => {
    const url = new URL(request.url || "/ws", "http://127.0.0.1");
    const user = readTicket(url.searchParams.get("ticket") || "");
    if (!user) {
      socket.close(4401, "Sign in required.");
      return;
    }
    socket.role = user.role;
    socket.send(JSON.stringify({ type: "ready", role: user.role }));
  });

  function broadcast(payload: unknown) {
    const message = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === client.OPEN) client.send(message);
    }
  }

  log.info("realtime_ready", { path: "/ws" });
  return { broadcast };
}
