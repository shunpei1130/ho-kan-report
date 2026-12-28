import { Component, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

// Addresses of the previous version kept the page after a "#".
const old = window.location.hash.match(/^#\/([^?]*)/);
if (old) {
  const [area, page = "", id = ""] = old[1].split("/");
  const pages: Record<string, string> = {
    patients: "/patients" + (id ? "/" + id : ""),
    letters: "/request-documents",
    settings: id === "plan" ? "/plan" : "/settings",
    help: "/manual",
  };
  const entry: Record<string, string> = {
    app: pages[page] || "/dashboard",
    login: "/login",
    register: "/register",
    reset: "/recover",
  };
  window.history.replaceState(null, "", entry[area] || "/");
}

// If a screen fails, offer a way back instead of leaving the page blank.
class Boundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="account-page">
        <div className="account-box stack" role="alert">
          <h1>画面を表示できませんでした</h1>
          <p>保存済みの情報は残っています。再読み込みしても表示されないときは、時間をおいてから開いてください。</p>
          <button className="btn primary" onClick={() => window.location.reload()}>
            再読み込み
          </button>
          <a className="btn" href="/">
            トップページに戻る
          </a>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <Boundary>
    <App />
  </Boundary>,
);
