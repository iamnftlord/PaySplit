import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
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
    socket.setTimeout(400);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function checkBackendHealth(timeoutMs = 1500): Promise<"healthy" | "unresponsive" | "down"> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: BACKEND_HOST,
        port: BACKEND_PORT,
        path: "/health",
        timeout: timeoutMs,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode && res.statusCode >= 200 && res.statusCode < 300 ? "healthy" : "unresponsive");
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve("unresponsive");
    });
    req.on("error", () => {
      resolve("down");
    });
  });
}

async function waitForBackendHealthy(maxWaitMs = 8000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if ((await checkBackendHealth(800)) === "healthy") {
      return true;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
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

function terminateProcessTree(proc: ChildProcess): void {
  const pid = proc.pid;
  if (!pid) return;
  if (process.platform === "win32") {
    try {
      // Uvicorn --reload spawns child Python workers that outlive proc.kill() on Windows.
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
      return;
    } catch {
      // Fall back to Node's kill signal if taskkill fails (e.g., process already exited).
    }
  }
  if (!proc.killed) {
    proc.kill();
  }
}

function autoStartBackendPlugin(): Plugin {
  let backendProc: ChildProcess | null = null;

  const stopBackend = () => {
    if (backendProc) {
      const target = backendProc;
      backendProc = null;
      terminateProcessTree(target);
    }
  };

  return {
    name: "paysplit-auto-backend",
    apply: "serve",
    async configureServer(server) {
      const health = await checkBackendHealth(1200);
      if (health === "healthy") {
        return;
      }

      if (health === "unresponsive" || (await isPortOpen(BACKEND_HOST, BACKEND_PORT))) {
        server.config.logger.error(
          "[paysplit-auto-backend] Port 8000 is already bound by an unresponsive process (likely a stale uvicorn worker). Stop old python/uvicorn processes on port 8000 and restart Vite."
        );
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

      const ready = await waitForBackendHealthy(8000);
      if (!ready) {
        server.config.logger.warn(
          "[paysplit-auto-backend] FastAPI backend did not respond on /health within 8s; verify PostgreSQL and backend logs."
        );
      }
    },
  };
}

function createApiProxy(allowHtmlSpaFallback = false): ProxyOptions {
  return {
    target: BACKEND_TARGET,
    changeOrigin: true,
    timeout: 25000,
    proxyTimeout: 25000,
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
      proxy.on("error", (err, _req, res) => {
        if ("writeHead" in res && !res.headersSent) {
          const code = (err as NodeJS.ErrnoException)?.code;
          const isTimeout = code === "ETIMEDOUT" || code === "ESOCKETTIMEDOUT";
          res.writeHead(isTimeout ? 504 : 503, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              detail: isTimeout
                ? "Backend API on 127.0.0.1:8000 timed out waiting for a response (check for hung uvicorn workers)."
                : "Backend API is unreachable on 127.0.0.1:8000. Start the FastAPI server and try again.",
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
      "/mock": createApiProxy(),
    },
  },
});
