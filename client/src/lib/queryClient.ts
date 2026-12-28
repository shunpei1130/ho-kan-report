import { QueryClient } from "@tanstack/react-query";

export class ApiError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}
// Tell the app when the server no longer accepts the session.
let expired = () => {};
export function onExpired(run: () => void) {
  expired = run;
  return () => {
    expired = () => {};
  };
}
// The session is an HttpOnly cookie. The custom header tells the server that the
// request was made by this app rather than by a form or link on another site.
export async function request(path: string, data?: unknown, signal?: AbortSignal) {
  let answer: Response;
  try {
    answer = await fetch("/api" + path, {
      method: data === undefined ? "GET" : "POST",
      headers: {
        "X-Shiori-App": "desk",
        ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      },
      credentials: "same-origin",
      cache: "no-store",
      body: data === undefined ? undefined : JSON.stringify(data),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError("通信できませんでした。接続を確認して、もう一度お試しください。");
  }
  if (answer.ok) return answer;
  const { message } = await answer.json().catch(() => ({ message: "" }));
  if (answer.status === 401 && !/^\/(auth|operator)/.test(path)) expired();
  throw new ApiError(
    message ||
      (answer.status === 413
        ? "ファイルの合計容量が大きすぎます。分けて追加してください。"
        : "サーバーから応答がありません。しばらくしてからもう一度お試しください。"),
    answer.status,
  );
}
export const rpc = async <T = any>(path: string, data: unknown = {}): Promise<T> => (await request(path, data)).json();
export function saveText(name: string, text: string, type = "text/plain") {
  saveBlob(name, new Blob([text], { type }));
}
function saveBlob(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(blob);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
export async function downloadFile(type: string, extra: object = {}) {
  const answer = await request("/ticket", { type, ...extra });
  const name = answer.headers.get("Content-Disposition")?.match(/filename="(shiori-[a-z0-9-]+\.[a-z]+)"/)?.[1];
  if (!name) throw new ApiError("ファイルを用意できませんでした。");
  saveBlob(name, await answer.blob());
}
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: async ({ queryKey, signal }) => (await request(String(queryKey[0]), undefined, signal)).json(),
      retry: false,
      staleTime: 0,
      refetchOnWindowFocus: false,
    },
    mutations: { retry: false },
  },
});
