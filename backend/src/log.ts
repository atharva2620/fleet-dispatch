type LogFields = Record<string, unknown>;

function write(level: string, event: string, fields: LogFields = {}) {
  const line = {
    ts: new Date().toISOString(),
    level,
    event,
    ...fields,
  };
  const text = JSON.stringify(line);
  if (level === "error") {
    console.error(text);
    return;
  }
  console.log(text);
}

export const log = {
  info(event: string, fields?: LogFields) {
    write("info", event, fields);
  },
  error(event: string, fields?: LogFields) {
    write("error", event, fields);
  },
};
