import { randomUUID } from "node:crypto";
import type pg from "pg";
import { appendEvent } from "./events.js";
import { placeLabel } from "./places.js";

export type OrderStatus = "created" | "assigned" | "picked_up" | "delivered";

export type OrderInput = {
  shipment?: ReturnType<typeof shipment>;
  title?: string; merchant?:string; customerName?:string; pickupLabel?:string; dropoffLabel?:string;
  photo?:string|null;
  idempotencyKey: string;
  pickupLat: number;
  pickupLng: number;
  dropoffLat: number;
  dropoffLng: number;
  deadline: string;
};

const NEXT: Record<OrderStatus, OrderStatus | null> = {
  created: "assigned",
  assigned: "picked_up",
  picked_up: "delivered",
  delivered: null,
};

function coord(value: unknown, min: number, max: number, label: string): number {
  if(value==null||String(value).trim()==="")throw new Error(label+" is required.");
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${label} is out of range.`);
  return n;
}

function field(x:unknown,max=150,required=true){
  const value=typeof x==="string"?x.trim():"";
  if((required&&!value)||value.length>max) throw new Error("Check addresses, contacts and package details.");
  return value;
}
function shipment(raw:unknown){
  const s=raw as Record<string,unknown>;
  function amount(key:string,min:number,max:number,scale=100){
    const n=s[key];
    if(typeof n!=="number"||!Number.isFinite(n)||n<min||n>max||Math.round(n*scale)/scale!==n)
      throw new Error("Check "+key+" and its precision.");
    return n;
  }
  const phone=field(s.phone,20,false),payment=field(s.payment);
  if(phone&&!/^(?:\+91)?[6-9]\d{9}$/.test(phone)) throw new Error("Enter a valid Indian mobile number.");
  if(!["Prepaid","Cash on delivery"].includes(payment))throw new Error("Invalid payment method.");
  return {phone,payment,quantity:amount("quantity",1,999,1),weight:amount("weight",0.01,9999),
    unitPrice:amount("unitPrice",0,10000000),fare:amount("fare",0,100000),notes:field(s.notes,350,false)};
}
function photo(value:unknown){
  if(value==null||value==="")return null;
  if(typeof value!=="string"||value.length>700000||!/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(value)
    ||Buffer.from(value.slice(23),"base64").readUInt16BE(Buffer.from(value.slice(23),"base64").length-2)!==0xffd9)
    throw new Error("Invalid or oversized JPEG.");
  return value;
}

export function parseOrderInput(raw: unknown): OrderInput {
  if (!raw || typeof raw !== "object") throw new Error("Order body is required.");
  const body = raw as Record<string, unknown>;
  const idempotencyKey = String(body.idempotencyKey ?? "").trim();
  if (!idempotencyKey) throw new Error("idempotencyKey is required.");
  const deadline = String(body.deadline ?? "");
  if (Number.isNaN(Date.parse(deadline))) throw new Error("deadline must be a timestamp.");
  return {
    ...(body.shipment?{shipment:shipment(body.shipment),title:field(body.title),merchant:field(body.merchant),
      customerName:field(body.customerName),pickupLabel:field(body.pickupLabel,240),dropoffLabel:field(body.dropoffLabel,240),
      photo:photo(body.photo)}:{}),
    idempotencyKey,
    pickupLat: coord(body.pickupLat, -90, 90, "pickupLat"),
    pickupLng: coord(body.pickupLng, -180, 180, "pickupLng"),
    dropoffLat: coord(body.dropoffLat, -90, 90, "dropoffLat"),
    dropoffLng: coord(body.dropoffLng, -180, 180, "dropoffLng"),
    deadline,
  };
}

function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (n: number) => (n * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function etaMinutes(input: OrderInput): number {
  const km = distanceKm(input.pickupLat, input.pickupLng, input.dropoffLat, input.dropoffLng);
  return Math.max(1, Math.round((km / 22) * 60));
}

function present(row: Record<string, unknown>) {
  const deadline = new Date(String(row.deadline)).toISOString();
  const pickupLat = Number(row.pickup_lat);
  const pickupLng = Number(row.pickup_lng);
  const dropoffLat = Number(row.dropoff_lat);
  const dropoffLng = Number(row.dropoff_lng);
  return {
    id: row.id,
    shipment:row.shipment, driverName:row.driver_name, vehicle:row.vehicle, accepted:row.accepted,
    hasPhoto:row.has_photo,hasProof:row.has_proof,
    code: row.code ? String(row.code) : String(row.id).slice(0, 12),
    title: row.title ? String(row.title) : "Pune delivery",
    merchant: row.merchant ? String(row.merchant) : "Pune desk",
    pickupLabel: row.pickup_label ? String(row.pickup_label) : placeLabel(pickupLat, pickupLng),
    dropoffLabel: row.dropoff_label ? String(row.dropoff_label) : placeLabel(dropoffLat, dropoffLng),
    customerName: row.customer_name ? String(row.customer_name) : "Customer",
    driverId: row.driver_id ? String(row.driver_id) : null,
    idempotencyKey: row.idempotency_key,
    pickupLat,
    pickupLng,
    dropoffLat,
    dropoffLng,
    deadline,
    status: row.status,
    etaMinutes: row.eta_minutes,
    late: Date.now() > Date.parse(deadline) && row.status !== "delivered",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function nextOrderCode(pool: pg.Pool) {
  const result = await pool.query<{ n: string }>("SELECT nextval('fleet_order_code')::text AS n");
  return `PN-${result.rows[0].n}`;
}

export async function createOrder(pool: pg.Pool, input: OrderInput) {
  const existing = await pool.query("SELECT * FROM orders WHERE idempotency_key = $1", [input.idempotencyKey]);
  if (existing.rowCount) return { order: present(existing.rows[0]), replayed: true };

  if(input.shipment&&Date.parse(input.deadline)<=Date.now())throw new Error("Choose a future deadline.");
  const id = `ord-${randomUUID()}`;
  const eta = etaMinutes(input);
  const pickupLabel = input.pickupLabel || placeLabel(input.pickupLat, input.pickupLng);
  const dropoffLabel = input.dropoffLabel || placeLabel(input.dropoffLat, input.dropoffLng);
  const code = await nextOrderCode(pool);
  const inserted = await pool.query(
    `INSERT INTO orders (
       id, idempotency_key, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
       pickup_geom, dropoff_geom, deadline, status, eta_minutes,
       code, title, merchant, pickup_label, dropoff_label, customer_name, shipment, package_photo
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       ST_SetSRID(ST_MakePoint($4, $3), 4326)::geography,
       ST_SetSRID(ST_MakePoint($6, $5), 4326)::geography,
       $7, 'created', $8,
       $9, $10, $11, $12, $13, $14, $15, $16
     )
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING *`,
    [
      id,
      input.idempotencyKey,
      input.pickupLat,
      input.pickupLng,
      input.dropoffLat,
      input.dropoffLng,
      input.deadline,
      eta,
      code,
      input.title || `${pickupLabel} to ${dropoffLabel}`,
      input.merchant || "Pune desk",
      pickupLabel,
      dropoffLabel,
      input.customerName || "Walk-in customer",input.shipment,input.photo,
    ],
  );
  if (!inserted.rowCount) {
    const replay = await pool.query("SELECT * FROM orders WHERE idempotency_key = $1", [input.idempotencyKey]);
    return { order: present(replay.rows[0]), replayed: true };
  }
  const order = present(inserted.rows[0]);
  await appendEvent(pool, "order.created", "order", String(order.id), { status: order.status, idempotencyKey: order.idempotencyKey });
  return { order, replayed: false };
}

const columns = `id,idempotency_key,code,title,merchant,pickup_label,dropoff_label,customer_name,
  pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,driver_id,status,deadline,eta_minutes,created_at,updated_at,shipment,
  package_photo IS NOT NULL AS has_photo, delivery_photo IS NOT NULL AS has_proof,
  (SELECT name FROM drivers WHERE id=orders.driver_id) AS driver_name,
  COALESCE(delivery_plate,(SELECT vehicle_plate FROM drivers WHERE id=orders.driver_id)) AS vehicle,
  EXISTS(SELECT FROM assignments a WHERE a.order_id=orders.id AND a.status='accepted') AS accepted`;

export async function editOrder(pool:pg.Pool,id:string,input:OrderInput,version:string){
  if(!input.shipment||Date.parse(input.deadline)<=Date.now()) throw new Error("Complete the order and choose a future deadline.");
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const result=await client.query(`UPDATE orders SET title=$2,merchant=$3,customer_name=$4,pickup_label=$5,dropoff_label=$6,
      pickup_lat=$7,pickup_lng=$8,dropoff_lat=$9,dropoff_lng=$10,
      pickup_geom=ST_SetSRID(ST_MakePoint($8,$7),4326)::geography,dropoff_geom=ST_SetSRID(ST_MakePoint($10,$9),4326)::geography,
      shipment=$11,package_photo=$12,deadline=$13,eta_minutes=$14,updated_at=now()
      WHERE id=$1 AND status='created' AND driver_id IS NULL AND date_trunc('milliseconds',updated_at)=$15::timestamptz RETURNING id`,
      [id,input.title,input.merchant,input.customerName,input.pickupLabel,input.dropoffLabel,input.pickupLat,input.pickupLng,
       input.dropoffLat,input.dropoffLng,input.shipment,input.photo,input.deadline,etaMinutes(input),version]);
    if(!result.rowCount)throw Object.assign(new Error("Order changed or assigned. Reopen it to see the latest details."),{status:409});
    await appendEvent(client,"order.updated","order",id);
    await client.query("COMMIT");
    return result.rows[0];
  }catch(e){await client.query("ROLLBACK");throw e;}finally{client.release();}
}

export async function listOrders(pool: pg.Pool) {
  const result = await pool.query(`SELECT ${columns} FROM orders ORDER BY created_at DESC`);
  return result.rows.map((row) => present(row));
}

export type OrderListFilter = "all" | "waiting" | "active" | "delivered" | "late" | "open";

const ORDER_FILTERS = new Set<OrderListFilter>(["all", "waiting", "active", "delivered", "late", "open"]);

export function parseOrderListFilter(raw: unknown): OrderListFilter {
  const value = String(raw ?? "all");
  return ORDER_FILTERS.has(value as OrderListFilter) ? (value as OrderListFilter) : "all";
}

function orderFilterSql(filter: OrderListFilter) {
  if (filter === "waiting") return "status = 'created'";
  if (filter === "active") return "status IN ('assigned', 'picked_up')";
  if (filter === "delivered") return "status = 'delivered'";
  if (filter === "open") return "status <> 'delivered'";
  if (filter === "late") return "status <> 'delivered' AND deadline < now()";
  return "TRUE";
}

export async function listOrdersPage(
  pool: pg.Pool,
  query: { page: number; pageSize: number; filter: OrderListFilter; q: string },
) {
  const pageSize = Math.min(50, Math.max(1, query.pageSize));
  const filterSql = orderFilterSql(query.filter);
  const values: unknown[] = [];
  let searchSql = "";
  if (query.q) {
    values.push(`%${query.q}%`);
    searchSql = ` AND (id ILIKE $${values.length} OR code ILIKE $${values.length} OR title ILIKE $${values.length} OR merchant ILIKE $${values.length} OR pickup_label ILIKE $${values.length} OR dropoff_label ILIKE $${values.length} OR shipment->>'phone' ILIKE $${values.length} OR driver_id ILIKE $${values.length} OR customer_name ILIKE $${values.length})`;
  }
  const where = `WHERE ${filterSql}${searchSql}`;
  const count = await pool.query<{ total: string }>(`SELECT count(*)::text AS total FROM orders ${where}`, values);
  const total = Number(count.rows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, query.page));
  values.push(pageSize, (page - 1) * pageSize);
  const result = await pool.query(
    `SELECT ${columns} FROM orders ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );
  return {
    orders: result.rows.map((row) => present(row)),
    page,
    pageSize,
    total,
    totalPages,
    filter: query.filter,
    q: query.q,
  };
}

export async function advanceOrder(pool:pg.Pool, orderId:string, nextStatus:string, driverId?:string,proof?:unknown){
  const client=await pool.connect();
  const fail=(message:string,status:number)=>Object.assign(new Error(message),{status});
  try{
    await client.query("BEGIN");
    const current=(await client.query("SELECT * FROM orders WHERE id=$1 FOR UPDATE",[orderId])).rows[0];
    if(!current)throw fail("Order not found.",404);
    if(driverId && current.driver_id!==driverId)throw fail("This is not your delivery.",403);
    const status=current.status as OrderStatus;
    if(status===nextStatus){
      await client.query("COMMIT");
      return present(current);
    }
    if(nextStatus==="assigned"||NEXT[status]!==nextStatus)throw fail("Illegal status jump.",409);
    const accepted=await client.query("SELECT id FROM assignments WHERE order_id=$1 AND driver_id=$2 AND status='accepted' FOR UPDATE",[orderId,current.driver_id]);
    if(!accepted.rowCount)throw fail("Wait for the driver to accept the offer.",409);
    const result=await client.query("UPDATE orders SET status=$2,delivery_photo=$3,delivery_plate=CASE WHEN $2='delivered' THEN (SELECT vehicle_plate FROM drivers WHERE id=orders.driver_id) END,updated_at=now() WHERE id=$1 RETURNING *",[orderId,nextStatus,nextStatus==="delivered"?photo(proof):null]);
    const order=present(result.rows[0]);
    if(nextStatus==="delivered"){
      const id=accepted.rows[0].id;
      await client.query("UPDATE assignments SET status='completed',updated_at=now() WHERE id=$1",[id]);
      await appendEvent(client,"assignment.completed","assignment",id,{orderId,driverId:current.driver_id});
    }
    await appendEvent(client,"order.status","order",orderId,{from:status,to:nextStatus,driverId:current.driver_id});
    await client.query("COMMIT");
    return order;
  }catch(error){await client.query("ROLLBACK");throw error;}
  finally{client.release();}
}
