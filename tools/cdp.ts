// Minimal Chrome DevTools Protocol (CDP) client and headless Chrome launcher using Node's built-in WebSocket.
import { spawn, type ChildProcess } from 'node:child_process';

export class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private eventHandlers = new Map<string, Array<(params: unknown) => void>>();

  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(`CDP error (${msg.error.code}): ${msg.error.message}`));
        else entry.resolve(msg.result);
      } else if (msg.method) {
        for (const handler of this.eventHandlers.get(msg.method) ?? []) handler(msg.params);
      }
    });
    ws.addEventListener('close', () => {
      for (const entry of this.pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('CDP WebSocket closed unexpectedly'));
      }
      this.pending.clear();
    });
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((res, rej) => {
      const timer = setTimeout(() => rej(new Error(`Timed out connecting to CDP at ${wsUrl}`)), 10_000);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        res();
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        rej(new Error(`Failed to connect to CDP at ${wsUrl}`));
      });
    });
    return new CdpClient(ws);
  }

  on(method: string, handler: (params: unknown) => void): void {
    const list = this.eventHandlers.get(method) ?? [];
    list.push(handler);
    this.eventHandlers.set(method, list);
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((res, rej) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rej(new Error(`CDP command timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: res as (value: unknown) => void, reject: rej, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

export async function launchChrome(
  chromeBin: string,
  size: { width: number; height: number },
  userDataDir: string,
): Promise<{ proc: ChildProcess; port: number }> {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    `--window-size=${size.width},${size.height}`,
    '--disable-gpu-sandbox',
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader-webgl',
    '--ignore-gpu-blocklist',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--mute-audio',
    '--hide-scrollbars',
    'about:blank',
  ];
  const proc = spawn(chromeBin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise<number>((res, rej) => {
    let stderrBuf = '';
    const timer = setTimeout(() => rej(new Error(`Timed out waiting for Chrome DevTools port.\n${stderrBuf}`)), 15_000);
    proc.once('exit', (code, signal) => {
      clearTimeout(timer);
      rej(new Error(`Chrome exited before opening DevTools (code=${code}, signal=${signal}).\n${stderrBuf}`));
    });
    proc.stderr.on('data', (chunk) => {
      stderrBuf += String(chunk);
      const match = stderrBuf.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//);
      if (match) {
        clearTimeout(timer);
        res(Number(match[1]));
      }
    });
  });
  return { proc, port };
}

export async function terminateChild(proc: ChildProcess | null, force = false, timeoutMs = 2_000): Promise<void> {
  if (!proc) return;
  proc.stdin?.destroy();
  const isAlive = () => proc.exitCode === null && proc.signalCode === null;
  if (!isAlive()) return;
  proc.kill(force ? 'SIGKILL' : 'SIGTERM');
  await Promise.race([onceExit(proc), new Promise((r) => setTimeout(r, timeoutMs))]);
  if (isAlive()) {
    proc.kill('SIGKILL');
    await Promise.race([onceExit(proc), new Promise((r) => setTimeout(r, timeoutMs))]);
  }
}

function onceExit(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve();
  return new Promise<void>((res) => {
    proc.once('exit', () => res());
    proc.once('error', () => res());
  });
}
