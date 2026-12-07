import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, type ProxyOptions } from "vite";

const BACKEND_HOST = "127.0.0.1";
const BACKEND_PORT = 8000;
const BACKEND_TARGET = `http://${BACKEND_HOST}:${BACKEND_PORT}`;

function isPortOpen(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (open: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(300);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function resolveBackendPython(backendDir: string): string {
  if (process.env.PYTHON_BIN) {
    return process.env.PYTHON_BIN;
  }
  const winVenvPython = path.join(backendDir, ".venv", "Scripts", "python.exe");
  if (fs.existsSync(winVenvPython)) {
    return winVenvPython;
  }
  const unixVenvPython = path.join(backendDir, ".venv", "bin", "python");
  if (fs.existsSync(unixVenvPython)) {
    return unixVenvPython;
  }
  return "python";
}

function autoStartBackendPlugin(): Plugin {
  let backendProc: ChildProcess | null = null;

  const stopBackend = () => {
    if (backendProc && !backendProc.killed) {
      backendProc.kill();
      backendProc = null;
    }
  };

  return {
    name: "paysplit-auto-backend",
    apply: "serve",
    async configureServer(server) {
      const alreadyRunning = await isPortOpen(BACKEND_HOST, BACKEND_PORT);
      if (alreadyRunning) {
        return;
      }

      const backendDir = path.resolve(__dirname, "../backend");
      const pythonBin = resolveBackendPython(backendDir);

      backendProc = spawn(
        pythonBin,
        [
          "-m",
          "uvicorn",
          "app.main:app",
          "--reload",
          "--reload-dir",
          "app",
          "--host",
          BACKEND_HOST,
          "--port",
          String(BACKEND_PORT),
        ],
        {
          cwd: backendDir,
          stdio: "inherit",
        }
      );

      backendProc.on("error", (err) => {
        server.config.logger.error(
          `[paysplit-auto-backend] Failed to start FastAPI backend: ${err.message}`
        );
      });

      server.httpServer?.once("close", stopBackend);
      process.once("SIGINT", stopBackend);
      process.once("SIGTERM", stopBackend);
      process.once("exit", stopBackend);
    },
  };
}

function createApiProxy(allowHtmlSpaFallback = false): ProxyOptions {
  return {
    target: BACKEND_TARGET,
    changeOrigin: true,
    timeout: 15000,
    proxyTimeout: 15000,
    ...(allowHtmlSpaFallback
      ? {
          bypass: (req) => {
            if (
              req.method === "GET" &&
              typeof req.headers.accept === "string" &&
              req.headers.accept.includes("text/html")
            ) {
              return "/index.html";
            }
          },
        }
      : {}),
    configure: (proxy) => {
      proxy.on("error", (_err, _req, res) => {
        if ("writeHead" in res && !res.headersSent) {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              detail:
                "Backend API is unreachable on 127.0.0.1:8000. Start the FastAPI server and try again.",
            })
          );
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), autoStartBackendPlugin()],
  server: {
    port: 5173,
    proxy: {
      "/health": createApiProxy(),
      "/admin": createApiProxy(true),
      "/auth": createApiProxy(),
      "/profile": createApiProxy(true),
      "/kyc": createApiProxy(true),
      "/dashboard": createApiProxy(true),
      "/salary-account": createApiProxy(true),
      "/wallets": createApiProxy(true),
      "/banks": createApiProxy(),
      "/beneficiaries": createApiProxy(true),
      "/split-rules": createApiProxy(true),
      "/split-executions": createApiProxy(true),
      "/transactions": createApiProxy(true),
      "/statements": createApiProxy(true),
      "/settings": createApiProxy(true),
      "/notifications": createApiProxy(true),
      "/webhooks": createApiProxy(),
    },
  },
});
