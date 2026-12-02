// Deploy ImbangVault from the manager: open a short EVM window with no targets (a scoped window refuses contract
// creation), deploy, close the window, and write the address into config/imbang.json and evidence/deploy.json.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { encodeDeployData, type Hex } from "viem";
import { Chain } from "../agent/src/chain.js";
import { CONTRACTS, NETWORK } from "../agent/src/config.js";
import { account, readSecretsFile } from "../agent/src/accounts.js";
import { ROOT, SECRETS } from "../agent/src/paths.js";

// Usage: deploy-vault [evidence file name]   (default deploy.json; v2 = deploy-v2.json). The previous vault address
// is kept in config/imbang.json contracts.previousVaults so its recorded runs can still be checked.
const evidenceName = process.argv[2] ?? "deploy.json";
const chain = new Chain(NETWORK);
const m = await account(readSecretsFile(SECRETS), "manager");
const art = JSON.parse(readFileSync(join(ROOT, "contracts/out/ImbangVault.sol/ImbangVault.json"), "utf8"));
const open = await chain.send(m, [chain.openWindowMsg(m.cosmos, { blocks: 60, maxTxs: 1, maxValue: 1_500_000n, targets: [] })], 400_000, "hybrid", "imbang: deploy window");
console.log(`open window: ${open.stage} code ${open.code} ${open.hash}`);
if (open.code !== 0) process.exit(1);
const data = encodeDeployData({ abi: art.abi, bytecode: art.bytecode.object as Hex, args: [CONTRACTS.fusd, CONTRACTS.mentari, NETWORK.chainId] });
const d = await chain.evmTx(m, { to: null, data, gas: 4_000_000n });
console.log(`deploy: ${JSON.stringify(d, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`);
const close = await chain.send(m, [chain.closeWindowMsg(m.cosmos)], 300_000, "hybrid", "imbang: close deploy window");
console.log(`close window: ${close.stage} code ${close.code} ${close.hash}`);
if (!d.contract || d.status !== "success") process.exit(1);
const cfgPath = join(ROOT, "config/imbang.json");
const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
if (cfg.contracts.vault) cfg.contracts.previousVaults = [...(cfg.contracts.previousVaults ?? []), cfg.contracts.vault];
cfg.contracts.vault = d.contract;
writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + "\n");
mkdirSync(join(ROOT, "evidence"), { recursive: true });
writeFileSync(
  join(ROOT, "evidence", evidenceName),
  JSON.stringify(
    {
      what: "ImbangVault deployed by the manager inside a one-transaction EVM window with no targets, then the window closed",
      vault: d.contract,
      deployTx: d.hash,
      block: d.block?.toString(),
      gasUsed: d.gasUsed?.toString(),
      openWindowTx: open.hash,
      closeWindowTx: close.hash,
      constructor: { fusd: CONTRACTS.fusd, mentari: CONTRACTS.mentari, chainName: NETWORK.chainId },
      deployer: { cosmos: m.cosmos, evm: m.evm },
    },
    null,
    2,
  ) + "\n",
);
console.log(`vault ${d.contract}`);
