import { fetchCoins } from "./fetchCoins";
import { tool } from "ai";
import { z } from "zod";
import { buyCoin } from "./buyCoin";
import { sellCoin } from "./sellCoin";
import { getState } from "./state";

export function createTools(agentId: string) {
  return {
    getState: tool({
      description: "Refresh prices and return portfolio summary, positions, logs, and suggestions for agent context",
      inputSchema: z.object({}),
      execute: async () => {
        const state = await getState(agentId);
        return { output: state };
      },
    }),
    analyzeCoins: tool({
      description: "Analyze coins from the Pump.fun Graduated CoinsAPI",
      inputSchema: z.object({}),
      execute: async () => {
        const coins = await fetchCoins();
        return { output: coins };
      },
    }),
    buyCoin: tool({
      description: "Buy one coin from the set of suggested coins provided",
      inputSchema: z.object({
        mint: z.string().describe("The mint address of the coin to buy"),
        amount: z.number().describe("The amount of the coin to buy in SOL"),
        // isMock: z.boolean().default(false),
      }),
      execute: async ({ mint, amount }) => {
        const result = await buyCoin(mint, amount, false , agentId);
        return { output: result };
      },
    }),
    sellCoin: tool({
      description: "Sell a percentage of current holdings for a coin",
      inputSchema: z.object({
        mint: z.string().describe("The mint address of the coin to sell"),
        percentage: z.number().min(0).max(100).describe("Percentage of holdings to sell"),
        // isMock: z.boolean().default(false),
      }),
      execute: async ({ mint, percentage }) => {
        const result = await sellCoin(mint, percentage, false , agentId);
        return { output: result ?? null };
      },
    }),
  } as const;
}
