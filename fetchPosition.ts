import "dotenv/config";
import { getMint } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import { getAgentWallet } from "./wallet";

export async function fetchPosition(mint: string, agentId: string = "openai") {
  const { connection, keypair } = getAgentWallet(agentId);
  const pubkey = keypair.publicKey;
  const response = await fetch(process.env.HELIUS_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "1",
      method: "getTokenAccounts",
      params: {
        owner: pubkey,
        mint: mint,
      },
    }),
  });
  const data = await response.json();
  const mint_data = await getMint(
    connection,
    new PublicKey(mint),
  );
//   console.log(data.result.token_accounts[0].amount / 10 ** mint_data.decimals);
  data.result.token_accounts[0].amount = data.result.token_accounts[0].amount / 10 ** mint_data.decimals;
  return data;
}

// const result = await fetchPosition(
//   "DRrvpz2gEzortn1vkhurdp1uzntseuEkroeHN2aMpump"
// );
// console.log(JSON.stringify(result, null, 2));
