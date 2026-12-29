const delays = [1_000, 3_000, 9_000];

export async function retryRead<Value>(read: () => Value | Promise<Value>): Promise<Value> {
  for (let tries = 0; ; tries += 1) {
    try {
      return await read();
    } catch (cause) {
      const delay = delays[tries];
      if (delay === undefined) throw cause;
      const reason = cause instanceof Error ? cause.message : String(cause);
      process.stderr.write(`Trying again in ${delay / 1_000} s: ${reason}\n`);
      await new Promise<void>((done) => setTimeout(done, delay));
    }
  }
}
