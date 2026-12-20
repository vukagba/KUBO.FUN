// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Agent, setGlobalDispatcher } = require("undici");

setGlobalDispatcher(
  new Agent({
    connect: { family: 4 },
  })
);

console.log("[Kubo preview] IPv4 fetch enabled");
