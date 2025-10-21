import { VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import 'dotenv/config';
import { fetchCoin } from "./fetchCoins";
import { supabase } from "../../utils/supabase";
import { fetchPosition } from "./fetchPosition";
import { getAgentWallet } from "./wallet";

export async function sellCoin(mint: string, percentage: number, isMock: boolean = false, agentId: string = "openai") {
    const { connection, keypair } = getAgentWallet(agentId);
    // Determine total tokens held depending on mode
    let totalAmount = 0;
    if (isMock) {
        // Prefer DB snapshot for mock sells
        const { data: dbPos } = await supabase
            .from('positions')
            .select('total_amount')
            .eq('mint', mint)
            .eq('agent_id', agentId)
            .single();
        totalAmount = Number(dbPos?.total_amount ?? 0);
        if (!totalAmount || totalAmount <= 0) {
            // Fallback to on-chain if DB empty
            const positionData = await fetchPosition(mint, agentId);
            if (positionData?.result?.token_accounts?.length) {
                totalAmount = positionData.result.token_accounts[0].amount;
            }
        }
    } else {
        const positionData = await fetchPosition(mint, agentId);
        if (!positionData || !positionData.result || !positionData.result.token_accounts.length) {
            console.error('Error fetching position or no token accounts found');
            return;
        }
        totalAmount = positionData.result.token_accounts[0].amount;
    }

    const amountToSell = (totalAmount * percentage) / 100;

    const coinDataMock = await fetchCoin(mint);
    const priceMock = coinDataMock.market_cap / 1_000_000_000;

    if (isMock) {
        const signature = 'MOCK';
        
        const { error: logErr } = await supabase.from('logs').insert({
            action: 'sell',
            mint,
            amount: amountToSell,
            price: priceMock,
            signature,
            agent_id: agentId,
        });

        console.log("logged!")
        if (logErr) {
            console.error('Error logging transaction:', logErr);
        }

        const { data: dbPos, error: posErr } = await supabase
          .from('positions')
          .select('total_amount, cost_basis, realized_pnl')
          .eq('mint', mint)
          .eq('agent_id', agentId)
          .single();
        if (posErr && posErr.code !== 'PGRST116') {
          console.error('Error reading position:', posErr);
        }
        const prevCost = dbPos?.cost_basis ?? 0;
        const prevRealized = dbPos?.realized_pnl ?? 0;

        const proportion = totalAmount > 0 ? amountToSell / totalAmount : 0;
        const costReleased = prevCost * proportion;
        const proceeds = amountToSell * priceMock;
        const realizedThis = proceeds - costReleased;

        const newTotalAmount = totalAmount - amountToSell;
        const newCostBasis = Math.max(0, prevCost - costReleased);
        const newCurrentValue = newTotalAmount * priceMock;
        const unrealizedPnl = newCurrentValue - newCostBasis;
        const realizedPnl = prevRealized + realizedThis;
        const totalPnl = realizedPnl + unrealizedPnl;

        const { error: upsertError } = await supabase.from('positions').upsert({
            agent_id: agentId,
            mint,
            total_amount: newTotalAmount,
            current_value: newCurrentValue,
            realized_pnl: realizedPnl,
            unrealized_pnl: unrealizedPnl,
            total_pnl: totalPnl,
            cost_basis: newCostBasis,
            last_price: priceMock,
        }, { onConflict: 'agent_id,mint' });
        if (upsertError) {
            console.error('Error updating position:', upsertError);
        }
        return;
    }

    const response = await fetch(`https://pumpportal.fun/api/trade-local`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            "publicKey": keypair.publicKey,
            "action": "sell",
            "mint": mint,
            "denominatedInSol": "false",
            "amount": amountToSell, // Use calculated amount
            "slippage": 50,
            "priorityFee": 0.001,
            "pool": "auto"
        })
    });
    if(response.status === 200){ // successfully generated transaction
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

        const { error } = await supabase.from('logs').insert({
            action: 'sell',
            mint,
            amount: amountToSell,
            price,
            signature,
            agent_id: agentId,
        });
        if (error) {
            console.error('Error logging transaction:', error);
        }

        // Load existing DB position for cost/realized state
        const { data: dbPos, error: posErr } = await supabase
          .from('positions')
          .select('total_amount, cost_basis, realized_pnl')
          .eq('mint', mint)
          .eq('agent_id', agentId)
          .single();
        if (posErr && posErr.code !== 'PGRST116') {
          console.error('Error reading position:', posErr);
        }
        const prevCost = dbPos?.cost_basis ?? 0;
        const prevRealized = dbPos?.realized_pnl ?? 0;

        // Calculate realized PNL for this sale
        const proportion = totalAmount > 0 ? amountToSell / totalAmount : 0;
        const costReleased = prevCost * proportion;
        const proceeds = amountToSell * price;
        const realizedThis = proceeds - costReleased;

        // Update position after selling
        const newTotalAmount = totalAmount - amountToSell;
        const newCostBasis = Math.max(0, prevCost - costReleased);
        const newCurrentValue = newTotalAmount * price;
        const unrealizedPnl = newCurrentValue - newCostBasis;
        const realizedPnl = prevRealized + realizedThis;
        const totalPnl = realizedPnl + unrealizedPnl;

        const { error: upsertError } = await supabase.from('positions').upsert({
            agent_id: agentId,
            mint,
            total_amount: newTotalAmount,
            current_value: newCurrentValue,
            realized_pnl: realizedPnl,
            unrealized_pnl: unrealizedPnl,
            total_pnl: totalPnl,
            cost_basis: newCostBasis,
            last_price: price,
        }, { onConflict: 'agent_id,mint' });

        if (upsertError) {
            console.error('Error updating position:', upsertError);
        }
    } else {
        console.log(response.statusText); // log error
    }
  
}