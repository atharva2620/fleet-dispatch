import {account,history,saveAccount} from "./driverAccount.js";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import {
  clearSessionCookie,
  createWsTicket,
  findUserByUsername,
  hashPassword,
  readSession,
  requireRole,
  requireSimulator,
  requireUser,
  setSessionCookie,
  verifyPassword,
} from "./auth.js";
import { createPool, databaseReady, waitForDatabase } from "./db.js";
import { log } from "./log.js";
import { runMigrations } from "./migrate.js";
import { activeOfferForDriver, assignOrder, expireOffers, respondToOffer } from "./assignments.js";
import { editOrder, advanceOrder, createOrder, listOrders, listOrdersPage, parseOrderInput, parseOrderListFilter } from "./orders.js";
import { listAudit, listAuditPage } from "./audit.js";
import { latestEventSeq, listEvents, listEventsPage, listOrderEventsAfter, parseEventScope } from "./events.js";
import { answerCopilot } from "./copilot.js";
import { loadHistory } from "./insights.js";
import { assertCitedIds, buildFactPack } from "./facts.js";
import { ingestPing, parsePing } from "./pings.js";
import { suggestDrivers } from "./suggest.js";
import { listVoiceNotes, listVoiceNotesPage, parseVoiceNoteFilter, saveVoiceNote } from "./voice.js";
import { attachRealtime } from "./realtime.js";
import { runSeed } from "./seed.js";

const port = Number(process.env.PORT || 4000);
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  log.error("startup_failed", { reason: "DATABASE_URL is required" });
  process.exit(1);
}

const pool = createPool(databaseUrl);
let ready = false;

function allowCors(origin: string | undefined, response: express.Response) {
  const allowed = process.env.WEB_ORIGIN || "http://127.0.0.1:3000";
  if (origin === allowed || origin === "http://localhost:3000") {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  }
}

async function start() {
  log.info("startup_begin", { port });
  await waitForDatabase(pool);
  log.info("database_connected");

  const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");
  await runMigrations(pool, migrationsDir);
  await runSeed(pool);
  ready = true;

  const app = express();
  app.use(express.json({ limit: "12mb" }));
  app.use((request, response, next) => {
    allowCors(request.headers.origin, response);
    if (request.method === "OPTIONS") {
      response.status(204).end();
      return;
    }
    next();
  });

  app.get("/health", async (_request, response) => {
    try {
      const databaseOk = ready && (await databaseReady(pool));
      if (!databaseOk) {
        response.status(503).json({ status: "unavailable", database: "unavailable" });
        return;
      }
      response.json({ status: "ok", database: "ok" });
    } catch {
      response.status(503).json({ status: "unavailable", database: "unavailable" });
    }
  });

  app.post("/auth/signup", async (request, response) => {
    const name = String(request.body?.name ?? "").trim();
    const username = String(request.body?.username ?? "")
      .trim()
      .toLowerCase();
    const password = String(request.body?.password ?? "");
    const role = String(request.body?.role ?? "");
    if (role !== "dispatcher" && role !== "driver") {
      response.status(400).json({ error: "Choose dispatcher or driver." });
      return;
    }
    if (name.length < 2) {
      response.status(400).json({ error: "Enter your name." });
      return;
    }
    if (!/^[a-z0-9._]{3,32}$/.test(username)) {
      response.status(400).json({ error: "Username must be 3 to 32 letters, numbers, dots, or underscores." });
      return;
    }
    if (password.length < 8) {
      response.status(400).json({ error: "Password must be at least 8 characters." });
      return;
    }
    const existing = await findUserByUsername(pool, username);
    if (existing) {
      response.status(409).json({ error: "That username is already taken." });
      return;
    }
    const id = `user-${username}`;
    await pool.query(
      `INSERT INTO users (id, username, name, role, driver_id, password_hash)
       VALUES ($1, $2, $3, $4, NULL, $5)`,
      [id, username, name, role, hashPassword(password)],
    );
    const user = { id, username, name, role: role as "dispatcher" | "driver", driverId: null };
    setSessionCookie(response, user);
    response.status(201).json({ user });
  });

  app.post("/auth/login", async (request, response) => {
    const username = String(request.body?.username ?? "");
    const password = String(request.body?.password ?? "");
    const record = await findUserByUsername(pool, username);
    if (!record || !verifyPassword(password, record.password_hash)) {
      response.status(401).json({ error: "Those credentials do not match an account." });
      return;
    }
    const user = {
      id: record.id,
      username: record.username,
      name: record.name,
      role: record.role,
      driverId: record.driver_id,
    };
    setSessionCookie(response, user);
    response.json({ user });
  });

  app.post("/auth/logout", (_request, response) => {
    clearSessionCookie(response);
    response.json({ ok: true });
  });

  app.get("/auth/session", (request, response) => {
    const user = readSession(request);
    if (!user) {
      response.status(401).json({ user: null });
      return;
    }
    response.json({ user });
  });

  app.get("/auth/ws-ticket", requireUser, (request, response) => {
    response.json({ ticket: createWsTicket(request.user!) });
  });

  app.get("/dispatcher/session", requireUser, requireRole("dispatcher"), (request, response) => {
    response.json({ user: request.user });
  });

  app.get("/driver/session", requireUser, requireRole("driver"), (request, response) => {
    response.json({ user: request.user });
  });

  app.get("/simulator/session", requireSimulator, (_request, response) => {
    response.json({ ok: true, role: "simulator" });
  });

  const server = http.createServer(app);
  const realtime = attachRealtime(server);
  setInterval(() => {
    void expireOffers(pool)
      .then((count) => {
        if (count) log.info("offers_expired", { count });
      })
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : "expiry failed";
        log.error("offers_expire_failed", { reason });
      });
  }, 1000);

  app.post("/simulator/pings", requireSimulator, async (request, response) => {
    const rawPings = Array.isArray(request.body?.pings) ? request.body.pings : [request.body];
    const results = [];
    try {
      for (const raw of rawPings) {
        const ping = parsePing(raw);
        const stored = await ingestPing(pool, ping);
        if (stored.acceptedLive) {
          realtime.broadcast({
            type: "driver.ping",
            driverId: stored.driverId,
            lat: stored.lat,
            lng: stored.lng,
            seq: stored.seq,
            quality: stored.quality,
            recordedAt: stored.recordedAt,
            serverTime: stored.serverTime,
          });
        }
        results.push({ driverId: stored.driverId, seq: stored.seq, acceptedLive: stored.acceptedLive });
      }
      response.json({ ok: true, results });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ping rejected.";
      const status = message === "Unknown driver." ? 404 : 400;
      response.status(status).json({ error: message });
    }
  });

  app.get("/dispatcher/drivers/:driverId/history", requireUser, requireRole("dispatcher"), async (request, response) => {
    const driverId = String(request.params.driverId || "");
    if (!/^drv-\d{3}$/.test(driverId)) {
      response.status(400).json({ error: "driverId must look like drv-001." });
      return;
    }
    const history = await pool.query(
      `SELECT lat, lng, recorded_at AS "recordedAt", seq, quality
       FROM driver_pings
       WHERE driver_id = $1 AND recorded_at >= now() - interval '30 minutes'
       ORDER BY recorded_at ASC, seq ASC`,
      [driverId],
    );
    const trail = history.rows.map((row) => ({ ...row, seq: Number(row.seq) }));
    const route = trail.slice(-12);
    response.json({ driverId, minutes: 30, trail, route });
  });

  app.get("/dispatcher/zones", requireUser, requireRole("dispatcher"), async (_request, response) => {
    const zones = await pool.query(
      `SELECT z.id, z.name,
              ST_AsGeoJSON(z.geom::geometry)::json AS geojson,
              (
                SELECT count(*)::int FROM driver_live d
                WHERE ST_Covers(z.geom, d.geom)
              ) AS "driverCount",
              (
                SELECT count(*)::int FROM orders o
                WHERE o.status <> 'delivered' AND ST_Covers(z.geom, o.pickup_geom)
              ) AS "orderCount"
       FROM zones z
       ORDER BY z.name`,
    );
    const outside = await pool.query<{ driverCount: number; orderCount: number }>(
      `SELECT
         (SELECT count(*)::int FROM driver_live d
          WHERE NOT EXISTS (SELECT 1 FROM zones z WHERE ST_Covers(z.geom, d.geom))) AS "driverCount",
         (SELECT count(*)::int FROM orders o
          WHERE o.status <> 'delivered'
            AND NOT EXISTS (SELECT 1 FROM zones z WHERE ST_Covers(z.geom, o.pickup_geom))) AS "orderCount"`,
    );
    response.json({
      zones: zones.rows,
      outside: {
        id: "zone-outside",
        name: "Outside zones",
        driverCount: outside.rows[0]?.driverCount ?? 0,
        orderCount: outside.rows[0]?.orderCount ?? 0,
      },
    });
  });

  app.get("/dispatcher/live", requireUser, requireRole("dispatcher"), async (_request, response) => {
    const live = await pool.query(
      `SELECT driver_id AS "driverId", lat, lng, recorded_at AS "recordedAt", seq, quality, updated_at AS "updatedAt"
       FROM driver_live ORDER BY driver_id`,
    );
    response.json({
      drivers: live.rows.map((row) => ({
        ...row,
        seq: Number(row.seq),
      })),
    });
  });

  app.get("/dispatcher/orders", requireUser, requireRole("dispatcher"), async (request, response) => {
    if (request.query.page === undefined && request.query.pageSize === undefined) {
      response.json({ orders: await listOrders(pool) });
      return;
    }
    const page = Number(request.query.page ?? 1);
    const pageSize = Number(request.query.pageSize ?? 8);
    response.json(
      await listOrdersPage(pool, {
        page: Number.isFinite(page) ? page : 1,
        pageSize: Number.isFinite(pageSize) ? pageSize : 8,
        filter: parseOrderListFilter(request.query.filter),
        q: String(request.query.q ?? "").trim(),
      }),
    );
  });

  app.get("/dispatcher/events", requireUser, requireRole("dispatcher"), async (request, response) => {
    const afterSeq = Number(request.query.afterSeq);
    if (request.query.afterSeq !== undefined) {
      const events = await listOrderEventsAfter(pool, Number.isFinite(afterSeq) ? afterSeq : 0);
      // Only advance over returned rows. GPS events and later pages must not skip orders.
      response.json({ events, latestSeq: events.at(-1)?.seq ?? afterSeq, hasMore:events.length===100 });
      return;
    }
    if (request.query.page !== undefined || request.query.pageSize !== undefined || request.query.scope !== undefined) {
      const page = Number(request.query.page ?? 1);
      const pageSize = Number(request.query.pageSize ?? 10);
      const listed = await listEventsPage(pool, {
        page: Number.isFinite(page) ? page : 1,
        pageSize: Number.isFinite(pageSize) ? pageSize : 10,
        q:String(request.query.q??"").trim().slice(0,100),
        until:Number.isSafeInteger(Number(request.query.until))?Number(request.query.until):undefined,
        scope: parseEventScope(request.query.scope),
      });
      response.json({ ...listed, latestSeq: await latestEventSeq(pool) });
      return;
    }
    const limit = Number(request.query.limit ?? 50);
    response.json({ events: await listEvents(pool, Number.isFinite(limit) ? limit : 50), latestSeq: await latestEventSeq(pool) });
  });

  app.get("/dispatcher/audit", requireUser, requireRole("dispatcher"), async (request, response) => {
    if (request.query.page !== undefined || request.query.pageSize !== undefined) {
      const page = Number(request.query.page ?? 1);
      const pageSize = Number(request.query.pageSize ?? 10);
      response.json(
        await listAuditPage(pool, {
          action:String(request.query.action||"all"),
          q:String(request.query.q??"").trim().slice(0,100),
          who:String(request.query.who||"all"),
        until:Number.isSafeInteger(Number(request.query.until))?Number(request.query.until):undefined,
          page: Number.isFinite(page) ? page : 1,
          pageSize: Number.isFinite(pageSize) ? pageSize : 10,
        }),
      );
      return;
    }
    const limit = Number(request.query.limit ?? 50);
    response.json({ audit: await listAudit(pool, Number.isFinite(limit) ? limit : 50) });
  });

  app.post("/dispatcher/voice-notes/:id/review",requireUser,requireRole("dispatcher"),async(req,res)=>{
    const updated=await pool.query("UPDATE voice_notes SET reviewed_at=now(),reviewed_by=$2 WHERE id=$1 AND reviewed_at IS NULL",[req.params.id,req.user?.username]);
    res.json({changed:!!updated.rowCount});
  });
  app.get("/dispatcher/voice-notes/:id/audio",requireUser,requireRole("dispatcher"),async(req,res)=>{
    const saved=await pool.query("SELECT recording FROM voice_notes WHERE id=$1 AND recording IS NOT NULL",[req.params.id]);
    if(!saved.rowCount){res.status(404).json({error:"No recording attached."});return;}
    res.set("Cache-Control","no-store").json({audio:saved.rows[0].recording.toString("base64")});
  });
  app.get("/dispatcher/voice-notes", requireUser, requireRole("dispatcher"), async (request, response) => {
    if (request.query.page !== undefined || request.query.pageSize !== undefined || request.query.filter !== undefined) {
      const page = Number(request.query.page ?? 1);
      const pageSize = Number(request.query.pageSize ?? 8);
      response.json(
        await listVoiceNotesPage(pool, {
          page: Number.isFinite(page) ? page : 1,
          pageSize: Number.isFinite(pageSize) ? pageSize : 8,
          q:String(request.query.q??"").trim().slice(0,120),
          filter: parseVoiceNoteFilter(request.query.filter),
        }),
      );
      return;
    }
    const limit = Number(request.query.limit ?? 20);
    response.json({ notes: await listVoiceNotes(pool, Number.isFinite(limit) ? limit : 20) });
  });

  app.get("/dispatcher/facts", requireUser, requireRole("dispatcher"), async (_request, response) => {
    response.json(await buildFactPack(pool));
  });

  app.post("/dispatcher/copilot", requireUser, requireRole("dispatcher"), async (request, response) => {
    try {
      const pack = await buildFactPack(pool);
      const question = String(request.body?.question ?? "");
      const ids = (value: unknown) => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(0, 200) : undefined);
      const focus = {
        orderIds: ids(request.body?.focus?.orderIds),
        driverIds: ids(request.body?.focus?.driverIds),
        driverId: typeof request.body?.focus?.driverId === "string" ? request.body.focus.driverId : undefined,
        orderId: typeof request.body?.focus?.orderId === "string" ? request.body.focus.orderId : undefined,
      };
      const result = await answerCopilot(pack, question, focus, await loadHistory(pool));
      response.status(result.status === "timeout" ? 504 : 200).json(result);
    } catch (error) {
      const status = (error as Error & { status?: number }).status ?? 400;
      const message = error instanceof Error ? error.message : "Copilot failed.";
      response.status(status).json({ error: message });
    }
  });

  app.post("/dispatcher/facts/check", requireUser, requireRole("dispatcher"), async (request, response) => {
    try {
      const pack = await buildFactPack(pool);
      const text = String(request.body?.text ?? "");
      assertCitedIds(pack, text);
      response.json({ ok: true, cited: text });
    } catch (error) {
      const status = (error as Error & { status?: number }).status ?? 400;
      const message = error instanceof Error ? error.message : "Citation check failed.";
      response.status(status).json({ error: message });
    }
  });

  app.get("/dispatcher/orders/:id/photos",requireUser,requireRole("dispatcher"),async(req,res)=>{
    const result=await pool.query("SELECT package_photo AS package, delivery_photo AS proof FROM orders WHERE id=$1",[req.params.id]);
    res.set("Cache-Control","no-store").json(result.rows[0]||{});
  });
  app.post("/dispatcher/orders/:id/edit",requireUser,requireRole("dispatcher"),async(req,res)=>{
    try{
      const order=await editOrder(pool,String(req.params.id),parseOrderInput(req.body),req.body.version);
      res.json({order});
    }catch(e){res.status((e as {status?:number}).status||400).json({error:(e as Error).message});}
  });
  app.post("/dispatcher/orders", requireUser, requireRole("dispatcher"), async (request, response) => {
    try {
      const created = await createOrder(pool, parseOrderInput(request.body));
      response.status(created.replayed ? 200 : 201).json(created);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Order rejected.";
      response.status(400).json({ error: message });
    }
  });

  app.get("/dispatcher/orders/:orderId/suggestions", requireUser, requireRole("dispatcher"), async (request, response) => {
    try {
      response.json(await suggestDrivers(pool, String(request.params.orderId)));
    } catch (error) {
      const status = (error as Error & { status?: number }).status ?? 400;
      const message = error instanceof Error ? error.message : "Suggestions failed.";
      response.status(status).json({ error: message });
    }
  });

  app.post("/dispatcher/orders/:orderId/assign", requireUser, requireRole("dispatcher"), async (request, response) => {
    try {
      const result = await assignOrder(
        pool,
        String(request.params.orderId),
        String(request.body?.driverId ?? ""),
        String(request.body?.idempotencyKey ?? ""),
        request.user?.username ?? "dispatcher",
        request.body?.version,
      );
      realtime.broadcast({ type: "assignment", assignment: result.assignment });
      response.status(result.replayed ? 200 : 201).json(result);
    } catch (error) {
      const status = (error as Error & { status?: number }).status ?? 400;
      const message = error instanceof Error ? error.message : "Assign rejected.";
      response.status(status).json({ error: message });
    }
  });

  app.get("/driver/drivers", requireUser, requireRole("driver"), async (_request, response) => {
    const drivers = await pool.query(`SELECT id, name,vehicle_plate AS plate,paused FROM drivers ORDER BY id`);
    response.json({ drivers: drivers.rows });
  });

  app.use("/driver", requireUser, (request,response,next)=>{
    if(request.body?.expectedDriverId && request.body.expectedDriverId!==request.user?.driverId){
      response.status(403).json({error:"Switch back to the driver who queued this update."});
      return;
    }
    next();
  });

  app.get("/driver/account",requireRole("driver"),async(req,res)=>{
    const id=req.user?.driverId;
    if(!id){res.status(409).json({error:"Choose a vehicle first."});return;}
    res.json({profile:await account(pool,id),trips:await history(pool,id)});
  });
  app.post("/driver/account",requireRole("driver"),async(req,res)=>{
    const id=req.user?.driverId;
    if(!id||id!==req.body?.expectedDriverId){res.status(409).json({error:"Driver changed. Refresh this tab."});return;}
    try{res.json({profile:await saveAccount(pool,id,req.body)});}
    catch(error){
      const status=(error as {status?:number}).status;
      res.status(status||500).json({error:status?(error as Error).message:"Could not save changes."});
    }
  });
  app.post("/driver/bind", requireUser, requireRole("driver"), async (request, response) => {
    const driverId = String(request.body?.driverId ?? "");
    if (!/^drv-\d{3}$/.test(driverId)) {
      response.status(400).json({ error: "driverId must look like drv-001." });
      return;
    }
    const driver = await pool.query("SELECT 1 FROM drivers WHERE id = $1", [driverId]);
    if (!driver.rowCount) {
      response.status(404).json({ error: "Unknown driver." });
      return;
    }
    await pool.query("UPDATE users SET driver_id = $2 WHERE id = $1", [request.user!.id, driverId]);
    const user = { ...request.user!, driverId };
    setSessionCookie(response, user);
    response.json({ user });
  });

  app.post("/driver/voice-notes", requireUser, requireRole("driver"), async (request, response) => {
    try {
      const driverId = request.user?.driverId;
      if (!driverId) {
        response.status(409).json({ error: "This driver account is not bound to a simulated driver." });
        return;
      }
      const saved = await saveVoiceNote(pool, {
        driverId,
        audioBase64: typeof request.body?.audioBase64 === "string" ? request.body.audioBase64 : undefined,
        mimeType: typeof request.body?.mimeType === "string" ? request.body.mimeType : undefined,
        transcript: typeof request.body?.transcript === "string" ? request.body.transcript : undefined,
        typedBackup: request.body?.typedBackup === true,
        requestId:request.body?.requestId,shareAudio:request.body?.shareAudio===true,
      });
      response.status(201).json(saved);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Voice note rejected.";
      response.status(400).json({ error: message });
    }
  });

  app.post("/driver/orders/:orderId/status", requireUser, requireRole("driver"), async (request, response) => {
    try {
      const driverId = request.user?.driverId;
      if (!driverId) {
        response.status(409).json({ error: "This driver account is not bound to a simulated driver." });
        return;
      }
      const orderId = String(request.params.orderId);
      const nextStatus = String(request.body?.status ?? "");
      const order=await advanceOrder(pool,orderId,nextStatus,driverId,request.body?.proof);
      realtime.broadcast({ type: "order", order:{id:order.id,status:order.status} });
      response.json({ order });
    } catch (error) {
      const status = (error as Error & { status?: number }).status ?? 400;
      const message = error instanceof Error ? error.message : "Status rejected.";
      response.status(status).json({ error: message });
    }
  });

  app.get("/driver/live", requireUser, requireRole("driver"), async (request, response) => {
    const driverId = request.user?.driverId;
    if (!driverId) {
      response.status(409).json({ error: "This driver account is not bound to a simulated driver." });
      return;
    }
    const live = await pool.query(
      `SELECT driver_id AS "driverId", lat, lng, recorded_at AS "recordedAt", seq, quality, updated_at AS "updatedAt"
       FROM driver_live WHERE driver_id = $1`,
      [driverId],
    );
    if (!live.rowCount) {
      response.status(404).json({ error: "No live position for this driver yet." });
      return;
    }
    const row = live.rows[0];
    response.json({ driver: { ...row, seq: Number(row.seq) } });
  });

  app.post("/driver/pings", requireUser, requireRole("driver"), async (request, response) => {
    try {
      const driverId = request.user?.driverId;
      if (!driverId) {
        response.status(409).json({ error: "This driver account is not bound to a simulated driver." });
        return;
      }
      const ping = parsePing({ ...request.body, driverId });
      const stored = await ingestPing(pool, ping);
      if (stored.acceptedLive) {
        realtime.broadcast({
          type: "driver.ping",
          driverId: stored.driverId,
          lat: stored.lat,
          lng: stored.lng,
          seq: stored.seq,
          quality: stored.quality,
          recordedAt: stored.recordedAt,
          serverTime: stored.serverTime,
        });
      }
      response.json({ ok: true, acceptedLive: stored.acceptedLive, seq: stored.seq });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ping rejected.";
      const status = message === "Unknown driver." ? 404 : 400;
      response.status(status).json({ error: message });
    }
  });

  app.get("/driver/offer/:id/photo",requireUser,requireRole("driver"),async(req,res)=>{
    const result=await pool.query(`SELECT o.package_photo AS photo FROM orders o JOIN assignments a ON a.order_id=o.id
      WHERE a.id=$1 AND a.driver_id=$2 AND a.status='accepted'`,[req.params.id,req.user?.driverId]);
    res.set("Cache-Control","no-store").json(result.rows[0]||{});
  });
  app.get("/driver/offer", requireUser, requireRole("driver"), async (request, response) => {
    const driverId = request.user?.driverId;
    if (!driverId) {
      response.status(409).json({ error: "This driver account is not bound to a simulated driver." });
      return;
    }
    response.json({ offer: await activeOfferForDriver(pool, driverId) });
  });

  app.post("/driver/offer/:assignmentId", requireUser, requireRole("driver"), async (request, response) => {
    try {
      const driverId = request.user?.driverId;
      if (!driverId) {
        response.status(409).json({ error: "This driver account is not bound to a simulated driver." });
        return;
      }
      const decision = request.body?.decision === "rejected" ? "rejected" : "accepted";
      const assignment = await respondToOffer(
        pool,
        String(request.params.assignmentId),
        driverId,
        decision,
        request.user?.username ?? driverId,
      );
      realtime.broadcast({ type: "assignment", assignment });
      response.json({ assignment });
    } catch (error) {
      const status = (error as Error & { status?: number }).status ?? 400;
      const message = error instanceof Error ? error.message : "Offer response rejected.";
      response.status(status).json({ error: message });
    }
  });

  app.post("/dispatcher/orders/:orderId/status", requireUser, requireRole("dispatcher"), async (request, response) => {
    try {
      const order = await advanceOrder(pool, String(request.params.orderId), String(request.body?.status ?? ""));
      response.json({ order });
    } catch (error) {
      const status = (error as Error & { status?: number }).status ?? 400;
      const message = error instanceof Error ? error.message : "Status rejected.";
      response.status(status).json({ error: message });
    }
  });

  server.listen(port, "0.0.0.0", () => {
    log.info("startup_ready", { port, health: "/health" });
  });
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown startup error";
  log.error("startup_failed", { reason: message });
  process.exit(1);
});
