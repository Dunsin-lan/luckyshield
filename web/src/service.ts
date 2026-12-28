/**
 * Asks our service. It never throws, because only BNB Chain can say what really happened. `error` is empty when the
 * service said yes.
 */
export async function askService<T = object>(path: string, body: object): Promise<{ error: string; data?: T }> {
  try {
    const response = await fetch(`${import.meta.env.VITE_SERVICE ?? ''}/api/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await response.json()) as T & { error?: string };
    return response.ok ? { error: '', data } : { error: data.error ?? 'NoAnswer' };
  } catch {
    return { error: 'NoAnswer' };
  }
}

/**
 * Sends something through our service, and looks at BNB Chain until it is there. `look` returns null while nothing
 * happened. The result is null when the time is over, or the error of the service.
 */
export async function sendAndLook<T>(path: string, body: object, look: () => Promise<T | null>) {
  let error: string | undefined;
  void askService(path, body).then((answer) => (error = answer.error));
  for (let i = 0; i < 80; i++) {
    await new Promise((done) => setTimeout(done, 750));
    const answered = error;
    const found = await look().catch(() => null);
    if (found !== null) return { found, error: '' };
    if (answered) return { found: null, error: answered };
  }
  return { found: null, error: 'NoAnswer' };
}
