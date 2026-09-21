export const log = {
  info(message: string, extra?: Record<string, unknown>): void {
    console.log(JSON.stringify({ level: "info", time: new Date().toISOString(), message, ...extra }));
  },
  warn(message: string, extra?: Record<string, unknown>): void {
    console.warn(JSON.stringify({ level: "warn", time: new Date().toISOString(), message, ...extra }));
  },
  error(message: string, extra?: Record<string, unknown>): void {
    console.error(JSON.stringify({ level: "error", time: new Date().toISOString(), message, ...extra }));
  },
};
