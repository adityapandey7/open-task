// Checks a deployed app from outside (E11 S94). It only reads and signs in nobody.
//   node scripts/check-deployment.mjs tasks.example.com
// Run it on another computer than the server: the ports are checked from here.
import { connect } from "node:net";

const LIMIT_MS = 15_000;
const domain = process.argv[2];
if (!domain || /[/:]/.test(domain)) {
  console.error("Usage: node scripts/check-deployment.mjs <domain>");
  process.exit(1);
}

const get = (url, options) =>
  fetch(url, { redirect: "manual", signal: AbortSignal.timeout(LIMIT_MS), ...options });

const portOpen = (port) =>
  new Promise((resolve) => {
    const socket = connect({ host: domain, port, timeout: 5_000 });
    const end = (open) => {
      socket.destroy();
      resolve(open);
    };
    socket.on("connect", () => end(true));
    socket.on("timeout", () => end(false));
    socket.on("error", () => end(false));
  });

/** Each returns null when all is well, else what is wrong. */
const checks = {
  "http redirects to https": async () => {
    const { status, headers } = await get(`http://${domain}/sign-in`);
    const to = headers.get("location");
    return [301, 308].includes(status) && to === `https://${domain}/sign-in`
      ? null
      : `answered ${status}, location ${to}`;
  },
  "https works with a certificate this computer trusts": async () => {
    const { status } = await get(`https://${domain}/sign-in`);
    return status === 200 ? null : `answered ${status}`;
  },
  "browsers are told to stay on https": async () => {
    const { headers } = await get(`https://${domain}/sign-in`);
    const value = headers.get("strict-transport-security");
    return /max-age=[1-9]\d{6,}/.test(value ?? "") ? null : `the header is ${value}`;
  },
  "jobs cannot be started without the secret": async () => {
    const { status } = await get(`https://${domain}/api/jobs/run`, { method: "POST" });
    return status === 401 ? null : `answered ${status}`;
  },
  "the app and the database cannot be reached directly": async () => {
    const open = [];
    for (const port of [3000, 5432]) if (await portOpen(port)) open.push(port);
    return open.length === 0 ? null : `open ports: ${open.join(", ")}`;
  },
};

let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  const problem = await check().catch((error) => error.cause?.message ?? error.message);
  if (problem !== null) failed += 1;
  console.log(problem === null ? `ok    ${name}` : `FAIL  ${name}: ${problem}`);
}
process.exitCode = failed ? 1 : 0;
