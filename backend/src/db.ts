import pg from "pg";

const { Pool } = pg;

export function createPool(databaseUrl: string) {
  const pool = new Pool({
    connectionString: databaseUrl,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 10000,
  });
  pool.on("error", (error) => {
    console.error(JSON.stringify({ ts: new Date().toISOString(), level: "error", event: "database_pool_error", reason: error.message }));
  });
  return pool;
}

export async function waitForDatabase(pool: pg.Pool, attempts = 30): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Database did not become ready.");
}

export async function databaseReady(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}
