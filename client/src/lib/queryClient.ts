import { QueryClient, type QueryFunction } from "@tanstack/react-query";
declare global {
  interface Window {
    __API_BASE__: string;
  }
}
function base() {
  if (import.meta.env.VITE_CLOUD === "1") return "";
  const value = window.__API_BASE__ || "";
  if (!value || value.startsWith("__")) {
    if (["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) return "";
    throw new Error("サーバーの接続先が未設定です。非公開プレビューを開き直してください。");
  }
  return value.replace(/\/+$/, "");
}
// The private host supplies its own visitor scope. This per-tab nonce is only
// used when that header is absent, e.g. a local development build. It contains
// no account data. Never put a password, document, or session proof in a URL.
function tabScope() {
  const fresh = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(20)), (x) => x.toString(16).padStart(2, "0")).join("");
  let t = fresh();
  try {
    if (/^[a-f0-9]{40}$/.test(history.state?.shioriTab)) t = history.state.shioriTab;
  } catch {}
  const persist = () => {
    try {
      history.replaceState({ ...history.state, shioriTab: t }, "");
    } catch {}
  };
  persist();
  window.addEventListener("hashchange", persist);
  return t;
}
const tab = tabScope();
let proof = "";
export const setProof = (v: string) => {
  proof = v;
};
export async function apiRequest(
  method: string,
  url: string,
  data?: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  const headers: Record<string, string> = { "X-Shiori-App": "desk", "X-Shiori-Tab": tab };
  if (proof) headers["X-Shiori-Proof"] = proof;
  if (data !== undefined) headers["Content-Type"] = "application/json";
  let answer: Response;
  const target = base() + url;
  try {
    answer = await fetch(target, {
      method,
      headers,
      credentials: "same-origin",
      cache: "no-store",
      body: data === undefined ? undefined : JSON.stringify(data),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw Error("通信できませんでした。接続を確認して、もう一度お試しください。");
  }
  if (!answer.ok) {
    const r = await answer.json().catch(() => ({}));
    throw Error(r.message || "サーバーから応答がありません。しばらくしてから再度お試しください。");
  }
  if (url !== "/api/ticket" && !answer.headers.get("content-type")?.includes("application/json"))
    throw Error("アプリの接続先を確認できません。プレビューを再読み込みしてください。");
  return answer;
}
export const rpc = async (path: string, data: unknown = {}): Promise<any> =>
  (await apiRequest("POST", "/api" + path, data)).json();
export async function ticketDownload(type: string, id?: string, extra?: any) {
  if (import.meta.env.VITE_CLOUD === "1") {
    const response = await apiRequest("POST", "/api/ticket", { type, id, ...extra });
    const filename = response.headers
      .get("Content-Disposition")
      ?.match(/filename="(shiori-[a-z0-9-]+\.[a-z]+)"/)?.[1];
    if (!filename) throw Error("ファイルを用意できませんでした。");
    const a = document.createElement("a");
    a.download = filename;
    a.href = URL.createObjectURL(await response.blob());
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return;
  }
  const r = await rpc("/ticket", { type, id, ...extra });
  const a = document.createElement("a");
  if (!/^\/api\/file\/[a-f0-9]+$/.test(r.path)) throw Error("ファイルを用意できませんでした。");
  a.href = base() + r.path;
  a.rel = "noopener noreferrer";
  a.referrerPolicy = "no-referrer";
  a.hidden = true;
  if (r.filename) a.download = r.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
export const getQueryFn: <T>(options: { on401: "returnNull" | "throw" }) => QueryFunction<T> =
  ({ on401 }) =>
  async ({ queryKey, signal }) => {
    const answer = await apiRequest("GET", queryKey.join("/"), undefined, signal);
    return await answer.json();
  };
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      retry: false,
      staleTime: 0,
      refetchOnWindowFocus: false,
      refetchInterval: false,
    },
    mutations: { retry: false },
  },
});
