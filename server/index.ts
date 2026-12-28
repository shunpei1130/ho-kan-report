import "dotenv/config";
import { createServer } from "node:http";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { app, errors } from "./app";
const http = createServer(app);
(async () => {
  await registerRoutes(http, app);
  app.use(errors);
  if (process.env.NODE_ENV === "production") serveStatic(app);
  else {
    const { setupVite } = await import("./vite");
    await setupVite(http, app);
  }
  const port = Number(process.env.PORT || 5000);
  http.listen({ host: "0.0.0.0", port }, () => console.log("Practice preview ready on " + port));
})();
