import type { Connect, Plugin } from "vite";

function isolate(paths: string[]): Connect.NextHandleFunction {
  return (req, res, next) => {
    const dest = req.headers["sec-fetch-dest"];
    const isPage = dest === "document" || dest === "iframe";
    const path = (req.url ?? "").split("?")[0].replace(/\/$/, "");
    if (!isPage || paths.includes(path)) {
      res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    }
    if (isPage && paths.includes(path)) res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    next();
  };
}

export function crossOriginIsolation(paths: string[]): Plugin {
  return {
    name: "cross-origin-isolation",
    configureServer(server) {
      server.middlewares.use(isolate(paths));
    },
    configurePreviewServer(server) {
      server.middlewares.use(isolate(paths));
    },
  };
}
