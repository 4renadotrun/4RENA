import "dotenv/config";
import PumpSdk from "@pump-fun/pump-sdk";
import { Connection, Keypair, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import bs58 from "bs58";

const { OnlinePumpSdk } = PumpSdk;
const connection = new Connection(process.env.HELIUS_RPC_URL, "confirmed");
const sdk = new OnlinePumpSdk(connection);
const keypair = Keypair.fromSecretKey(bs58.decode(process.env.SOLANA_PRIVATE_KEY));

export async function claimFees() {
  const fees = await sdk.getCreatorVaultBalanceBothPrograms(
    new PublicKey("AQdBYZNy3BZ1vouGUjA1w9Ay7aq7kH5UQSuh4LQWKotY")
  );
  console.log(fees.toString() / LAMPORTS_PER_SOL);
  const instructions = await sdk.collectCoinCreatorFeeInstructions(new PublicKey("AQdBYZNy3BZ1vouGUjA1w9Ay7aq7kH5UQSuh4LQWKotY"));
  console.log(instructions);
}

claimFees();
