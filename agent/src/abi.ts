import { parseAbi } from "viem";

export const VAULT_ABI = parseAbi([
  "struct Terms { address manager; address agent; address payee; uint64 maxWh; uint64 maxFusd; uint64 until; uint64 id; string building; }",
  "struct Mandate { Terms terms; uint64 usedWh; uint64 paidFusd; uint64 registeredAt; uint64 retirement; bool closed; }",
  "function registerMandate(Terms t, bytes signature) returns (bytes32)",
  "function pay(bytes32 key, uint64 wh, uint64 fusdAmount)",
  "function report(bytes32 key, uint256 n, bytes signature)",
  "function close(bytes32 key)",
  "function mandate(bytes32 key) view returns (Mandate)",
  "function mandatesCount() view returns (uint256)",
  "function mandateKey(uint256 i) view returns (bytes32)",
  "function mandateText(Terms t) view returns (string)",
  "function mandateMessage(Terms t) view returns (bytes)",
  "function reportText(bytes32 key, uint256 n) view returns (string)",
  "error OverBudget(uint64 asked, uint64 left)",
  "error OverWattHours(uint64 asked, uint64 left)",
  "error NotManager(address caller)",
  "error MandateExpired(bytes32 key, uint64 until)",
  "error MandateClosed(bytes32 key)",
  "error UnknownMandate(bytes32 key)",
  "error BadSignature(address signer)",
  "event MandateRegistered(bytes32 indexed key, address indexed manager, address indexed agent, address payee, uint64 maxWh, uint64 maxFusd, uint64 until)",
  "event Paid(bytes32 indexed key, address indexed payee, uint64 wh, uint64 fusd, uint64 usedWh, uint64 paidFusd)",
  "event Reported(bytes32 indexed key, address indexed agent, uint256 indexed retirement, uint64 wh, uint64 fusd)",
]);

export const MENTARI_ABI = parseAbi([
  "struct Retirement { address holder; uint64 wh; uint64 receiptId; uint64 timestamp; }",
  "function retire(uint256 wh, string memo) returns (uint256 n, uint64 receiptId)",
  "function retirementsCount() view returns (uint256)",
  "function retirement(uint256 n) view returns (Retirement)",
  "function balanceOf(address) view returns (uint256)",
]);
