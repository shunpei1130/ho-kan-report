import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import type { TestContext } from "node:test";

// Starts the server and returns a function that opens a new, separate browser.
// Each one keeps its own cookies and sends the header that the app itself adds.
export async function serve(t: TestContext, listener: RequestListener) {
  const http = createServer(listener);
  await new Promise<void>((ready) => http.listen(0, "127.0.0.1", ready));
  t.after(() => {
    http.closeAllConnections();
    http.close();
  });
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port + "/api/";
  return () => {
    const jar = new Map<string, string>();
    async function send(path: string, body?: object, headers: Record<string, string> = {}) {
      const r = await fetch(origin + path, {
        method: body ? "POST" : "GET",
        headers: {
          "Content-Type": "application/json",
          "X-Shiori-App": "desk",
          Cookie: Array.from(jar, ([name, value]) => name + "=" + value).join("; "),
          ...headers,
        },
        body: body && JSON.stringify(body),
      });
      for (const line of r.headers.getSetCookie()) {
        const [, name, value] = line.match(/^([^=]+)=([^;]*)/)!;
        if (value) jar.set(name, value);
        else jar.delete(name);
      }
      return r;
    }
    async function json(path: string, body?: object): Promise<any> {
      const r = await send(path, body),
        data = await r.json();
      assert.equal(r.status, 200, path + ": " + (data.message || ""));
      return data;
    }
    // Checks that a request is refused with this status, and returns the message on the screen.
    async function refused(status: number, path: string, body?: object): Promise<string> {
      const r = await send(path, body);
      assert.equal(r.status, status, path);
      return (await r.json()).message;
    }
    return { jar, send, json, refused };
  };
}
export type Browser = ReturnType<Awaited<ReturnType<typeof serve>>>;
