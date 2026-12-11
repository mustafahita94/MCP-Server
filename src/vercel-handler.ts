import { getSharedContainer } from "./app/container.js";
import { createHttpApp } from "./http-app.js";

let appPromise:
  | Promise<ReturnType<typeof createHttpApp>>
  | undefined;

async function getApp() {
  appPromise ??= getSharedContainer().then((container) =>
    createHttpApp(container),
  );
  return appPromise;
}

export async function handleVercelRequest(request: Request): Promise<Response> {
  const app = await getApp();
  return app.handleRequest(request);
}
