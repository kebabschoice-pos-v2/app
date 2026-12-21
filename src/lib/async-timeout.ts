/** Reject when a promise does not settle within `ms` (network / hung Supabase). */
export function withAsyncTimeout<T>(
  promise: PromiseLike<T>,
  ms: number,
  label = "Operasi",
): Promise<T> {
  const timeoutMs = Math.max(1000, ms);
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((_, reject) => {
      setTimeout(
        () => reject(new Error(`${label} timeout setelah ${Math.round(timeoutMs / 1000)} detik`)),
        timeoutMs,
      );
    }),
  ]);
}