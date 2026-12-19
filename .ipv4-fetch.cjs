const { Agent, setGlobalDispatcher } = require("undici");

setGlobalDispatcher(
  new Agent({
    connect: { family: 4 },
  })
);

console.log("[StarkLaunch preview] IPv4 fetch enabled");
