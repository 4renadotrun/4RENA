import { VersionedTransaction } from "@solana/web3.js";
import { fetchCoin } from "./fetchCoins";
import { fetchPosition } from "./fetchPosition";
import "dotenv/config";
import { supabase } from "../../utils/supabase";
import { getAgentWallet } from "./wallet";

export async function buyCoin(
  mint: string,
  amount: number,
  isMock: boolean = false,
  agentId: string = "openai"
) {
  const { connection, keypair } = getAgentWallet(agentId);
  if (isMock) {
    const coinData = await fetchCoin(mint);
    const price = coinData.market_cap / 1_000_000_000;
    const tokensBought = amount / price;

    const { error: logErr } = await supabase.from("logs").insert({
      action: "buy",
      mint,
      amount,
      price,
      signature: "MOCK",
      agent_id: agentId,
    });
    if (logErr) {
      console.error("Error logging transaction:", logErr);
    }

    const { data: dbPos, error: posErr } = await supabase
      .from("positions")
      .select("total_amount, cost_basis, realized_pnl")
      .eq("mint", mint)
      .eq("agent_id", agentId)
      .single();
    if (posErr && posErr.code !== 'PGRST116') {
      console.error("Error reading position:", posErr);
    }

    const prevAmount = dbPos?.total_amount ?? 0;
    const prevCost = dbPos?.cost_basis ?? 0;
    const prevRealized = dbPos?.realized_pnl ?? 0;

    const newTotalAmount = prevAmount + tokensBought;
    const newCostBasis = prevCost + amount;
    const currentValue = newTotalAmount * price;
    const unrealized = currentValue - newCostBasis;
    const totalPnl = prevRealized + unrealized;

    const { error: upsertError } = await supabase.from("positions").upsert(
      {
        agent_id: agentId,
        mint,
        total_amount: newTotalAmount,
        current_value: currentValue,
        realized_pnl: prevRealized,
        unrealized_pnl: unrealized,
        total_pnl: totalPnl,
        cost_basis: newCostBasis,
        last_price: price,
      },
      { onConflict: "agent_id,mint" }
    );
    if (upsertError) {
      console.error("Error updating position:", upsertError);
    }

    return { signature: "MOCK", price, tokensBought };
  }

  const response = await fetch(`https://pumpportal.fun/api/trade-local`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      publicKey: keypair.publicKey, // Your wallet public key
      action: "buy", // "buy" or "sell"
      mint: mint, // contract address of the token you want to trade
      denominatedInSol: "true", // "true" if amount is amount of SOL, "false" if amount is number of tokens
      amount: amount, // amount of SOL or tokens
      slippage: 50, // percent slippage allowed
      priorityFee: 0.001, // priority fee
      pool: "auto", // exchange to trade on. "pump", "raydium", "pump-amm", 'launchlab', 'raydium-cpmm', 'bonk' or "auto"
    }),
  });
  if (isMock && response.status === 200) {
    console.log("Mock transaction generated");
    const data = await response.arrayBuffer();
    return VersionedTransaction.deserialize(new Uint8Array(data));
  } else {
    if (response.status === 200 && !isMock) {
      // successfully generated transaction
      const data = await response.arrayBuffer();
      const tx = VersionedTransaction.deserialize(new Uint8Array(data));
      // Refresh recent blockhash to avoid "Blockhash not found" on delayed sends
      const { blockhash } = await connection.getLatestBlockhash('finalized');
      tx.message.recentBlockhash = blockhash;
      const signerKeyPair = keypair;
      tx.sign([signerKeyPair]);
      const signature = await connection.sendTransaction(tx, { skipPreflight: false });
      const coinData = await fetchCoin(mint);
      console.log(coinData);
      const price = coinData.market_cap / 1_000_000_000;
      console.log("Price: ", price);
      console.log("Transaction: https://solscan.io/tx/" + signature);

      const { error } = await supabase.from("logs").insert({
        action: "buy",
        mint,
        amount,
        price,
        signature,
        agent_id: agentId,
      });
      if (error) {
        console.error("Error logging transaction:", error);
      }

      // Fetch updated on-chain position (token amount)
      await new Promise(resolve => setTimeout(resolve, 4000));
      const positionOnChain = await fetchPosition(mint, agentId);
      if (!positionOnChain || !positionOnChain.result || !positionOnChain.result.token_accounts.length) {
        console.error("Error fetching updated position or no token accounts found");
        return;
      }
      const totalAmount = positionOnChain.result.token_accounts[0].amount;

      // Load existing DB position for cost/realized state
      const { data: dbPos, error: posErr } = await supabase
        .from("positions")
        .select("total_amount, cost_basis, realized_pnl, current_value")
        .eq("mint", mint)
        .eq("agent_id", agentId)
        .single();
      if (posErr && posErr.code !== 'PGRST116') {
        console.error("Error reading position:", posErr);
      }
      const prevCost = dbPos?.cost_basis ?? 0;
      const prevRealized = dbPos?.realized_pnl ?? 0;

      // Increase cost basis by SOL spent
      const newCostBasis = prevCost + amount;

      // Revalue position at current price
      const currentValue = totalAmount * price;
      const unrealized = currentValue - newCostBasis;
      const totalPnl = prevRealized + unrealized;

      // Upsert position snapshot
      const { error: upsertError } = await supabase.from("positions").upsert(
        {
          agent_id: agentId,
          mint,
          total_amount: totalAmount,
          current_value: currentValue,
          realized_pnl: prevRealized,
          unrealized_pnl: unrealized,
          total_pnl: totalPnl,
          cost_basis: newCostBasis,
          last_price: price,
        },
        { onConflict: "agent_id,mint" }
      );

      if (upsertError) {
        console.error("Error updating position:", upsertError);
      }
    } else {
      console.log(response.statusText); // log error
    }
  }
}

// const result = await buyCoin("FdiKhbf4Ds95eVLSEJ8VWSwsdewgV2m6qt8YcFjRBvnm", 0.005, true);
// console.log(result);