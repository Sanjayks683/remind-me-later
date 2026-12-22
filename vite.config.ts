import { defineConfig } from "vite";
import { pathToFileURL } from "node:url";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

function loadLocalEnv(): void {
  const envPath = join(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

type ApiHandler = (req: unknown, res: unknown) => Promise<void>;

function attachApiMiddleware(
  middlewares: {
    use: (path: string, handler: (req: IncomingMessage, res: ServerResponse) => void) => void;
  },
  loadHandler: (route: "/api/decide" | "/api/write") => Promise<ApiHandler>,
) {
  const routes: Array<"/api/decide" | "/api/write"> = ["/api/decide", "/api/write"];
  for (const route of routes) {
    middlewares.use(route, async (req, res) => {
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Method not allowed" }));
        return;
      }

      let parsed: unknown = {};
      try {
        const raw = await readBody(req);
        if (raw.length > 0) parsed = JSON.parse(raw);
      } catch {
        res.statusCode = 400;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Invalid JSON body" }));
        return;
      }

      try {
        const handler = await loadHandler(route);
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
        await handler(mockReq, mockRes);
      } catch (err) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : "API error" }));
      }
    });
  }
}

export default defineConfig({
  plugins: [
    {
      name: "local-api-routes",
      configureServer(server) {
        loadLocalEnv();
        attachApiMiddleware(server.middlewares, async (route) => {
          const mod = (await server.ssrLoadModule(`${route}.ts`)) as { default: ApiHandler };
          return mod.default;
        });
      },
      configurePreviewServer(server) {
        loadLocalEnv();
        const compiled = new Map<string, Promise<ApiHandler>>();
        attachApiMiddleware(server.middlewares, async (route) => {
          // Store the promise, not the result, so requests that arrive together share one build.
          const cached = compiled.get(route);
          if (cached) return cached;
          const build = (async () => {
            const esbuild = await import("esbuild");
            const cacheDir = join(process.cwd(), "node_modules", ".vite-api");
            mkdirSync(cacheDir, { recursive: true });
            const outfile = join(cacheDir, `rml-${route.slice(5)}.mjs`);
            await esbuild.build({
              entryPoints: [`.${route}.ts`],
              bundle: true,
              platform: "node",
              format: "esm",
              packages: "external",
              outfile,
            });
            const mod = (await import(`${pathToFileURL(outfile).href}?t=${Date.now()}`)) as {
              default: ApiHandler;
            };
            return mod.default;
          })();
          compiled.set(route, build);
          build.catch(() => compiled.delete(route));
          return build;
        });
      },
    },
  ],
  build: {
    target: "es2022",
    outDir: "dist",
    sourcemap: false,
  },
});
