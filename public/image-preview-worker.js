// One explicit preview per worker. No document paths, editor tokens, cookies or redirects.
const maxBytes = 10 * 1024 * 1024;
self.onmessage = async ({ data }) => {
  try {
    const url = new URL(data);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error();
    const response = await fetch(url, {
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      cache: "no-store", signal: AbortSignal.timeout(15000),
    });
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes) throw new Error();
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error();
      }
      chunks.push(value);
    }
    self.postMessage(new Blob(chunks));
  } catch {
    self.postMessage(null);
  }
};
