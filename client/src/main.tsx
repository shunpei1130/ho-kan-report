import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

if (!window.location.hash) {
  window.location.hash = "#/";
}

createRoot(document.getElementById("root")!).render(<App />);
