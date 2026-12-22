import type { Config, Context } from "@netlify/functions";
import writeHandler from "../../api/write";

declare const Netlify: { env: { get(key: string): string | undefined } } | undefined;

export default async (req: Request, context: Context): Promise<Response> => {
  if (typeof Netlify !== "undefined") {
    const key = Netlify.env.get("GEMINI_API_KEY");
    if (key) process.env.GEMINI_API_KEY = key;
    const writer = Netlify.env.get("GEMINI_WRITER_MODEL");
    if (writer) process.env.GEMINI_WRITER_MODEL = writer;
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

  await writeHandler(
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
  path: "/api/write",
  method: ["POST"],
};
