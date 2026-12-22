import { defineConfig } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function attachLocalApiRoutes(middlewares: {
  use: (path: string, handler: (req: IncomingMessage, res: ServerResponse) => void) => void;
}) {
  const routes: Record<string, string> = {
    "/api/decide": "./api/decide.ts",
    "/api/write": "./api/write.ts",
  };

  for (const [route, modulePath] of Object.entries(routes)) {
    middlewares.use(route, async (req, res) => {
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }

      try {
        const raw = await readBody(req);
        let parsed: unknown = {};
        if (raw.length > 0) {
          parsed = JSON.parse(raw);
        }

        const mod = (await import(/* @vite-ignore */ modulePath)) as {
          default: (req: unknown, res: unknown) => Promise<void>;
        };
        const mockReq = {
          method: req.method,
          headers: req.headers,
          body: parsed,
          socket: req.socket,
        };
        const mockRes = {
          statusCode: 200,
          status(code: number) {
            res.statusCode = code;
            return mockRes;
          },
          setHeader(name: string, value: string) {
            res.setHeader(name, value);
            return mockRes;
          },
          json(payload: unknown) {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(payload));
            return mockRes;
          },
          end(body?: string) {
            res.end(body);
            return mockRes;
          },
        };

        await mod.default(mockReq, mockRes);
      } catch {
        res.statusCode = 400;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Invalid request body" }));
      }
    });
  }
}

export default defineConfig({
  plugins: [
    {
      name: "local-api-routes",
      configureServer(server) {
        attachLocalApiRoutes(server.middlewares);
      },
      configurePreviewServer(server) {
        attachLocalApiRoutes(server.middlewares);
      },
    },
  ],
  build: {
    target: "es2022",
    outDir: "dist",
    sourcemap: false,
  },
});
