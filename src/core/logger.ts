function stamp(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

export const logger = {
  info: (...args: unknown[]) => console.log(`[${stamp()}] [info]`, ...args),
  warn: (...args: unknown[]) => console.warn(`[${stamp()}] [warn]`, ...args),
  error: (...args: unknown[]) => console.error(`[${stamp()}] [erreur]`, ...args),
};
