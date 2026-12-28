type Fields = Record<string, unknown>;

function write(level: string, event: string, fields: Fields = {}) {
  process.stdout.write(`${JSON.stringify({ level, event, time: new Date().toISOString(), ...fields })}\n`);
}

export const log = {
  info: (event: string, fields?: Fields) => write("info", event, fields),
  error: (event: string, fields?: Fields) => write("error", event, fields),
};
