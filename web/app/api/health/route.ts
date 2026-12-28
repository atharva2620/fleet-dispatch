export async function GET() {
  const backendUrl = process.env.BACKEND_URL || "http://127.0.0.1:4000";
  try {
    const response = await fetch(`${backendUrl}/health`, { cache: "no-store" });
    const body = await response.text();
    return new Response(body, {
      status: response.status,
      headers: { "content-type": "application/json" },
    });
  } catch {
    return Response.json({ status: "unavailable", database: "unavailable" }, { status: 503 });
  }
}
