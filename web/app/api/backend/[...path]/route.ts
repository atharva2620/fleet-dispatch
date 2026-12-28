async function proxy(request: Request, path: string[]) {
  const backendUrl = process.env.BACKEND_URL || "http://127.0.0.1:4000";
  const target = `${backendUrl}/${path.join("/")}${new URL(request.url).search}`;
  const headers = new Headers();
  const cookie = request.headers.get("cookie");
  const contentType = request.headers.get("content-type");
  if (cookie) headers.set("cookie", cookie);
  if (contentType) headers.set("content-type", contentType);
  const init: RequestInit = { method: request.method, headers, cache: "no-store" };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = await request.text();
  }
  const response = await fetch(target, init);
  let body = await response.text();
  if(response.ok && path.join("/")==="auth/ws-ticket"){
    const port=Number(process.env.PUBLIC_WS_PORT || new URL(backendUrl).port || 4000);
    body=JSON.stringify({...JSON.parse(body),port});
  }
  const out = new Headers({ "content-type": response.headers.get("content-type") || "application/json" });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) out.set("set-cookie", setCookie);
  return new Response(body, { status: response.status, headers: out });
}

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return proxy(request, path);
}

export async function POST(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return proxy(request, path);
}
