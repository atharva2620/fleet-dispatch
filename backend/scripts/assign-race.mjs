const base = process.env.BACKEND_URL || "http://127.0.0.1:4000";

async function login(username) {
  const response = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: "Dispatch!2026" }),
  });
  const cookie = response.headers.get("set-cookie");
  if (!response.ok || !cookie) throw new Error(`login failed for ${username}`);
  return cookie.split(";")[0];
}

async function createOrder(cookie, key) {
  const created = await fetch(`${base}/dispatcher/orders`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({
      idempotencyKey: key,
      pickupLat: 18.52,
      pickupLng: 73.85,
      dropoffLat: 18.53,
      dropoffLng: 73.84,
      deadline: new Date(Date.now() + 3600000).toISOString(),
    }),
  });
  if (!created.ok) throw new Error(await created.text());
  return (await created.json()).order;
}

async function raceDriver(cookies, driverId) {
  const orders = await Promise.all(cookies.map((cookie, i) => createOrder(cookie, `race-${driverId}-${Date.now()}-${i}`)));
  const attempts = await Promise.all(
    Array.from({ length: 20 }, (_, index) => {
      const order = orders[index % 2];
      const cookie = cookies[index % 2];
      return fetch(`${base}/dispatcher/orders/${order.id}/assign`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          driverId,
          idempotencyKey: `race-${order.id}-${index}`,
        }),
      }).then(async (response) => ({ status: response.status, body: await response.json() }));
    }
    ),
  );
  const successes = attempts.filter((item) => item.status === 201);
  const conflicts = attempts.filter((item) => item.status === 409);
  return { orderIds: orders.map(o => o.id), driverId, successes: successes.length, conflicts: conflicts.length, statuses: attempts.map((item) => item.status) };
}

async function main() {
  const cookies = await Promise.all(["dispatcher","dispatcher2"].map(login));
  for (let n = 1; n <= 50; n += 1) {
    const driverId = `drv-${String(n).padStart(3, "0")}`;
    const result = await raceDriver(cookies, driverId);
    if (result.conflicts === 20) continue;
    if (result.successes !== 1 || result.conflicts !== 19) throw new Error(JSON.stringify(result));
    if (result.successes === 1 && result.conflicts === 19) {
      console.log(JSON.stringify(result));
      return;
    }
  }
  throw new Error("no free driver produced exactly one winning assign");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
