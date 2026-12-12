// Entry point: DEMO_SERVER=1 npm run demo-server   (listens on 127.0.0.1:8787, contract in docs/DEMO-API.md)
import { loadDemoConfig } from "./config.js";
import { createRealPorts } from "./ports.real.js";
import { makeRedactor } from "./redact.js";
import { createDemoServer } from "./server.js";
import { DemoState } from "./state.js";

let redact = makeRedactor([]);
const fail = (e: unknown): never => {
  console.error(redact(e instanceof Error ? e.message : String(e)));
  process.exit(1);
};
process.on("unhandledRejection", (e) => console.error("unhandled rejection:", redact(e instanceof Error ? e.message : String(e))));

try {
  const cfg = loadDemoConfig();
  redact = makeRedactor(cfg.secrets);
  const ports = await createRealPorts(cfg);
  const state = new DemoState(cfg.stateDir);
  const { listen } = createDemoServer({ ports, state, redact });
  const port = await listen(cfg.port);
  console.log(`demo server (preprod, throwaway wallets, DEMO MODE) on http://127.0.0.1:${port}`);
  console.log(`funder ${ports.addresses.funder}\nb1     ${ports.addresses.b1}\nb2     ${ports.addresses.b2}\nstate  ${cfg.stateDir}`);
  // First-run bootstrap (NOT part of the product flow): top up the demo wallets once at startup, so /demo never waits for it.
  // The top-up job is idempotent and does nothing when both wallets already hold enough tADA.
  void (async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/demo/topup`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      console.log(`bootstrap: wallet top-up job requested (HTTP ${r.status}); watch it in /demo or GET /api/demo/status`);
    } catch (e) {
      console.error("bootstrap top-up could not be requested:", redact(e instanceof Error ? e.message : String(e)));
    }
  })();
} catch (e) {
  fail(e);
}
