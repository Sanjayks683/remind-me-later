import type { Config, Context } from "@netlify/functions";
import decideHandler from "../../api/decide";

declare const Netlify: { env: { get(key: string): string | undefined } } | undefined;

export default async (req: Request, context: Context): Promise<Response> => {
  if (typeof Netlify !== "undefined") {
    const key = Netlify.env.get("GEMINI_API_KEY");
    if (key) process.env.GEMINI_API_KEY = key;
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  let statusCode = 200;
  let payload: unknown = {};
  const headers: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  if (context.ip && !headers["x-forwarded-for"]) {
    headers["x-forwarded-for"] = context.ip;
  }

  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader() {
      return res;
    },
    json(data: unknown) {
      payload = data;
      return res;
    },
  };

  await decideHandler(
    {
      method: req.method,
      headers,
      body,
      socket: { remoteAddress: context.ip },
    },
    res,
  );

  return Response.json(payload, { status: statusCode });
};

export const config: Config = {
  path: "/api/decide",
  method: ["POST"],
};
