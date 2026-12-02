
type LogContext = Record<string, unknown>;

function writeLog(
  level: "DEBUG" | "INFO" | "WARN" | "ERROR",
  event: string,
  context: LogContext = {},
): void {
  // Convert Error objects into readable data.
  const formattedContext = Object.fromEntries(
    Object.entries(context).map(([key, value]) => [
      key,
      value instanceof Error
        ? {
            name: value.name,
            message: value.message,
            stack: value.stack,
          }
        : value,
    ]),
  );

  const logEntry = {
    ...formattedContext,
    timestamp: new Date().toISOString(),
    level,
    event,
  };

  const output = JSON.stringify(logEntry);

  switch (level) {
    case "ERROR":
      console.error(output);
      break;
    case "WARN":
      console.warn(output);
      break;
    default:
      console.log(output);
  }
}

export const logger = {
  debug: (event: string, context?: LogContext) =>
    writeLog("DEBUG", event, context),

  info: (event: string, context?: LogContext) =>
    writeLog("INFO", event, context),

  warn: (event: string, context?: LogContext) =>
    writeLog("WARN", event, context),

  error: (event: string, context?: LogContext) =>
    writeLog("ERROR", event, context),
};
