import { Connection, Keypair } from "@solana/web3.js";
import bs58 from "bs58";

const rpcUrl = process.env.HELIUS_RPC_URL as string;

const cache: Record<string, { connection: Connection; keypair: Keypair }> = {};

function normalizeAgentId(agentId: string): string {
  return (agentId || "default").toUpperCase().replace(/[^A-Z0-9_]/g, "");
}

export function getAgentWallet(agentId: string): { connection: Connection; keypair: Keypair } {
  const key = normalizeAgentId(agentId);
  if (cache[key]) return cache[key];

  const pkEnvName = `SOLANA_PRIVATE_KEY_${key}`;
  const pk = (process.env[pkEnvName] || process.env.SOLANA_PRIVATE_KEY) as string;
  if (!pk) {
    throw new Error(`Missing private key for agent ${agentId}. Expected ${pkEnvName} or SOLANA_PRIVATE_KEY`);
  }

  const connection = new Connection(rpcUrl);
  const keypair = Keypair.fromSecretKey(bs58.decode(pk));
  cache[key] = { connection, keypair };
  return cache[key];
}


