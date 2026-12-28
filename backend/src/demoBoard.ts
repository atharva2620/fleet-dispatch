import type pg from "pg";
import { log } from "./log.js";

const DEMO_ID = "pune-desk-board-v2";

const DRIVER_NAMES = [
  "Rohan Patil", "Sneha Kulkarni", "Amit Jadhav", "Priya Deshmukh", "Nikhil Shinde",
  "Kavita More", "Sagar Pawar", "Meera Joshi", "Rahul Bhosale", "Anjali Gaikwad",
  "Vikram Salunkhe", "Pooja Chavan", "Kiran Jagtap", "Neha Kale", "Suresh Kadam",
  "Deepa Sawant", "Ajay Ghorpade", "Rutuja Mane", "Omkar Lokhande", "Swati Bhoite",
  "Mahesh Thorat", "Isha Khot", "Pratik Wagh", "Sonal Rane", "Ganesh Phadtare",
  "Asha Nikam", "Tushar Dabhade", "Manasi Apte", "Yogesh Kapse", "Pallavi Date",
  "Nilesh Bankar", "Shruti Oak", "Harshal Pisal", "Vaishali Gokhale", "Sachin Unde",
  "Madhuri Dhumal", "Abhijit Khedekar", "Tejaswi Sathe", "Prasad Chaudhari", "Komal Bandal",
  "Sameer Inamdar", "Rupali Mohite", "Akshay Landge", "Namrata Jagtap", "Vishal Yenpure",
  "Sonali Kadam", "Aditya Bhagat", "Trupti Shelar", "Kunal Auti", "Divya Phadke",
];

type DemoOrder = {
  code: string;
  title: string;
  merchant: string;
  customer: string;
  pickup: [number, number, string];
  drop: [number, number, string];
  status: "created" | "assigned" | "picked_up" | "delivered";
  driverId: string | null;
  hoursFromNow: number;
};

const DEMO_ORDERS: DemoOrder[] = [
  { code: "PN-2101", title: "Filter coffee and bun maska", merchant: "Goodluck Cafe, FC Road", customer: "Aditi Ranade", pickup: [18.5204, 73.8567, "Goodluck Cafe, FC Road"], drop: [18.5300, 73.8500, "JM Road office, Shivajinagar"], status: "created", driverId: null, hoursFromNow: 2 },
  { code: "PN-2102", title: "Grocery bag: atta, dal, milk", merchant: "Dorabjee, Kothrud", customer: "Suresh Kulkarni", pickup: [18.5074, 73.8077, "Dorabjee, Kothrud Depot"], drop: [18.5012, 73.8164, "Mayur Colony, Kothrud"], status: "created", driverId: null, hoursFromNow: 3 },
  { code: "PN-2103", title: "Pharmacy: BP tablets and ORS", merchant: "Wellness Forever, Baner", customer: "Meenal Apte", pickup: [18.5590, 73.7868, "Wellness Forever, Baner High Street"], drop: [18.5648, 73.7765, "Pancard Club Road, Baner"], status: "created", driverId: null, hoursFromNow: 1 },
  { code: "PN-2104", title: "Laptop charger and dock", merchant: "Croma, Kharadi", customer: "Rohit Bhave", pickup: [18.5515, 73.9476, "Croma, EON IT Park"], drop: [18.5598, 73.9142, "World Trade Center, Kharadi"], status: "created", driverId: null, hoursFromNow: 4 },
  { code: "PN-2105", title: "Tiffin: 2 veg thalis", merchant: "Asha Tiffin, Hadapsar", customer: "Kiran Magar", pickup: [18.5089, 73.9260, "Asha Tiffin, Hadapsar"], drop: [18.5158, 73.9272, "Magarpatta City, Hadapsar"], status: "created", driverId: null, hoursFromNow: -1 },
  { code: "PN-2106", title: "Documents for clinic", merchant: "Joshi Clinic, Deccan", customer: "Dr. Joshi", pickup: [18.5167, 73.8415, "Joshi Clinic, Deccan"], drop: [18.5286, 73.8743, "Pune Station cloak desk"], status: "assigned", driverId: "drv-008", hoursFromNow: 2 },
  { code: "PN-2107", title: "Birthday cake, keep upright", merchant: "Kayani Bakery, Camp", customer: "Farah Shaikh", pickup: [18.5126, 73.8790, "Kayani Bakery, Camp"], drop: [18.5362, 73.8938, "Koregaon Park Lane 6"], status: "picked_up", driverId: "drv-014", hoursFromNow: 1 },
  { code: "PN-2108", title: "Phone screen replacement kit", merchant: "Sancheti, Shivajinagar", customer: "Imran Shaikh", pickup: [18.5312, 73.8446, "Sancheti hospital road"], drop: [18.5074, 73.8077, "Kothrud Depot stand"], status: "delivered", driverId: "drv-003", hoursFromNow: -3 },
  { code: "PN-2109", title: "Office lunch boxes, 8 plates", merchant: "Vaishali, FC Road", customer: "Nandan Nilekani office", pickup: [18.5198, 73.8412, "Vaishali, FC Road"], drop: [18.5510, 73.9012, "Yerwada business bay"], status: "created", driverId: null, hoursFromNow: 2 },
  { code: "PN-2110", title: "Lab samples, keep cool", merchant: "Sahyadri Hospital, Bibwewadi", customer: "Sahyadri lab", pickup: [18.4785, 73.8672, "Sahyadri Hospital"], drop: [18.5204, 73.8567, "Sassoon collection, Pune"], status: "created", driverId: null, hoursFromNow: -2 },
  { code: "PN-2111", title: "School books and geometry box", merchant: "International Book Service, Deccan", customer: "Anaya Joshi", pickup: [18.5162, 73.8401, "IBS, Deccan"], drop: [18.5074, 73.8077, "MIT Junior College, Kothrud"], status: "delivered", driverId: "drv-011", hoursFromNow: -5 },
  { code: "PN-2112", title: "Spare two-wheeler battery", merchant: "Amar Battery, Hadapsar", customer: "Nitin Kamble", pickup: [18.5014, 73.9340, "Amar Battery, Hadapsar"], drop: [18.4968, 73.9412, "Amanora Park Town"], status: "created", driverId: null, hoursFromNow: 5 },
];

export async function refreshDemoDeadlines(pool: pg.Pool): Promise<void> {
  const now = Date.now();
  for (const order of DEMO_ORDERS) {
    if (order.status === "delivered") continue;
    const deadline = new Date(now + order.hoursFromNow * 60 * 60 * 1000).toISOString();
    await pool.query(
      `UPDATE orders
       SET deadline = $2
       WHERE id = $1 AND code = $3 AND status <> 'delivered'`,
      [`ord-${order.code.toLowerCase()}`, deadline, order.code],
    );
  }
  log.info("demo_deadlines_refreshed", { orders: DEMO_ORDERS.filter((order) => order.status !== "delivered").length });
}

export async function runDemoBoard(pool: pg.Pool): Promise<void> {
  const existing = await pool.query("SELECT 1 FROM seed_meta WHERE id = $1", [DEMO_ID]);
  if (existing.rowCount) {
    await refreshDemoDeadlines(pool);
    log.info("demo_board_skipped", { id: DEMO_ID });
    return;
  }

  await pool.query("UPDATE users SET name = $1 WHERE username = 'dispatcher'", ["Ananya Deshpande"]);
  await pool.query("UPDATE users SET name = $1 WHERE username = 'dispatcher2'", ["Kabir Mehta"]);
  await pool.query("UPDATE users SET name = $1 WHERE username = 'driver'", ["Rohan Patil"]);

  for (let i = 0; i < DRIVER_NAMES.length; i += 1) {
    const id = `drv-${String(i + 1).padStart(3, "0")}`;
    await pool.query("UPDATE drivers SET name = $2 WHERE id = $1", [id, DRIVER_NAMES[i]]);
  }

  for (const order of DEMO_ORDERS) {
    const deadline = new Date(Date.now() + order.hoursFromNow * 60 * 60 * 1000).toISOString();
    const eta = Math.max(8, Math.round(Math.hypot(order.pickup[0] - order.drop[0], order.pickup[1] - order.drop[1]) * 180));
    await pool.query(
      `INSERT INTO orders (
         id, idempotency_key, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng,
         pickup_geom, dropoff_geom, deadline, status, eta_minutes, driver_id,
         code, title, merchant, pickup_label, dropoff_label, customer_name, shipment
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         ST_SetSRID(ST_MakePoint($4, $3), 4326)::geography,
         ST_SetSRID(ST_MakePoint($6, $5), 4326)::geography,
         $7, $8, $9, $10,
         $11, $12, $13, $14, $15, $16, demo_shipment(right($11,2)::int)
       )
       ON CONFLICT (id) DO NOTHING`,
      [
        `ord-${order.code.toLowerCase()}`,
        `demo-${order.code}`,
        order.pickup[0],
        order.pickup[1],
        order.drop[0],
        order.drop[1],
        deadline,
        order.status,
        eta,
        order.driverId,
        order.code,
        order.title,
        order.merchant,
        order.pickup[2],
        order.drop[2],
        order.customer,
      ],
    );
  }

  const notes = [
    ["drv-008", "Traffic is slow near Sancheti, I will be 12 minutes late for the clinic papers.", "delay", "Shivajinagar", 12, "audio"],
    ["drv-014", "Reached Koregaon Park. Waiting at the society gate with the cake.", "location", "unknown", 0, "audio"],
    ["drv-020", "Puncture on Baner Road. Need 15 minutes to change the tube.", "incident", "Baner", 15, "audio"],
    ["drv-003", "Delivered the phone kit at Kothrud Depot.", "note", "Kothrud", 0, "typed-backup"],
    ["drv-011", "School books handed over at MIT Junior College.", "note", "Kothrud", 0, "audio"],
    ["drv-006", "Heavy rain in Hinjewadi Phase 1, adding 10 minutes.", "delay", "Hinjewadi", 10, "audio"],
  ] as const;

  for (const [driverId, transcript, type, location, delay, source] of notes) {
    await pool.query(
      `INSERT INTO voice_notes (
         id, driver_id, audio_bytes, mime_type, transcript, note_type, location, delay_minutes, source, affected_order_ids
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO NOTHING`,
      [
        `vn-demo-${driverId}`,
        driverId,
        source === "audio" ? 48210 : 0,
        source === "audio" ? "audio/wav" : "text/plain",
        transcript,
        type,
        location,
        delay,
        source,
        [],
      ],
    );
  }

  await pool.query(
    `INSERT INTO audit_log (action, actor, order_id, driver_id, assignment_id, result, detail)
     VALUES
       ('assign', 'ananya.deshpande', 'ord-pn-2106', 'drv-008', 'asg-demo-2106', 'offered', jsonb_build_object('note', 'Offer sent to ' || (SELECT name FROM drivers WHERE id = 'drv-008'))::text),
       ('accept', 'drv-008', 'ord-pn-2106', 'drv-008', 'asg-demo-2106', 'accepted', jsonb_build_object('note', (SELECT name FROM drivers WHERE id = 'drv-008') || ' accepted the offer')::text),
       ('assign', 'ananya.deshpande', 'ord-pn-2107', 'drv-014', 'asg-demo-2107', 'offered', jsonb_build_object('note', 'Offer sent to ' || (SELECT name FROM drivers WHERE id = 'drv-014'))::text),
       ('accept', 'drv-014', 'ord-pn-2107', 'drv-014', 'asg-demo-2107', 'accepted', jsonb_build_object('note', (SELECT name FROM drivers WHERE id = 'drv-014') || ' accepted the offer')::text),
       ('reject', 'drv-002', 'ord-pn-2105', 'drv-002', 'asg-demo-2105', 'rejected', '{"note":"Driver already on Hadapsar lunch run"}'),
       ('expiry', 'system', 'ord-pn-2103', 'drv-005', 'asg-demo-2103', 'expired', jsonb_build_object('note', 'No response from ' || (SELECT name FROM drivers WHERE id = 'drv-005') || ' within 30 seconds')::text)`,
  );

  await pool.query("INSERT INTO seed_meta (id, note) VALUES ($1, $2)", [
    DEMO_ID,
    "Seeded the Pune desk board.",
  ]);
  await refreshDemoDeadlines(pool);
  log.info("demo_board_ready", { orders: DEMO_ORDERS.length });
}
