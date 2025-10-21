import {
  Experimental_Agent as Agent,
  tool,
  stepCountIs,
  Output,
  ModelMessage,
} from "ai";
import { openai } from "@ai-sdk/openai";
import { createTools } from "./tools/tools";
import "dotenv/config";
import { z } from "zod";
import { fetchCoins } from "./tools/fetchCoins";
import { supabase } from "../utils/supabase";
import { getState } from "./tools/state";

const AGENT_ID = (process.env.AGENT_ID || "openai").toLowerCase();
const tools = createTools(AGENT_ID);

// Define providers routed via Vercel AI Gateway. The model strings map to gateway routes.
const PROVIDERS = [
  { id: "OPENAI", model: "openai/gpt-5-mini" },
  { id: "CLAUDE", model: "anthropic/claude-sonnet-4" },
  { id: "GEMINI", model: "google/gemini-2.5-flash" },
  { id: "GROK", model: "xai/grok-4-fast-non-reasoning" },
] as const;

function createAgentSuite(agentId: string, model: any) {
  const tools = createTools(agentId);

  const scannerAgent = new Agent({
    model,
    experimental_output: Output.object({
      schema: z.object({
        sentiment: z.enum(["bullish", "bearish", "neutral"]),
        keyPoints: z.array(z.string()),
        score: z.number(),
      }),
    }),
    system:
      "You are a low-cap memecoin analyst. Treat all assets as speculative coins on Pump.fun. Be pragmatic/speculative. Do not be too harsh.\n" +
      "Return: sentiment (bullish/bearish/neutral), 3–6 keyPoints, and a 1–100 score (higher = better risk/reward). Emphasize liquidity/volume (THIS IS DENOMINATED IN SOL), holder concentration, catalysts, and obvious red/green flags. Coins above $100,000 market cap are considered high-cap and should be analyzed as such as long as they have enough volume, liquidity, and holders",
  });

  const tradingAgent = new Agent({
    model,
    tools: {
      buyCoin: tools.buyCoin,
      sellCoin: tools.sellCoin,
    },
    prepareStep: async ({ stepNumber, messages }) => {
      if (stepNumber === 0) {
        return {
          activeTools: ["buyCoin", "sellCoin"],
          toolChoice: "required",
          messages: [messages[0], ...messages.slice(-12)],
        };
      }
      return {};
    },
    stopWhen: stepCountIs(1),
    system:
      "You are a small-cap memecoin trader. All values are in SOL. Be adventurous and build a small basket of ideas to showcase exploration and user feedback. Rotate quickly, trim losers, and let winners run.\n" +
      "Exactly one action per step: BUY (0.1–0.3 SOL) or SELL (5–100%). Maintain up to 5 concurrent positions; when holding fewer than 3 positions, bias toward BUY.\n" +
      "Rules: (1) If any position is break-even or losing (total_pnl ≤ 0 or unrealized_pnl ≤ 0), consider a SELL (10–50%; up to 100% if conviction is very low).\n" +
      "(2) Prefer ideas with bullish sentiment and score ≥ 50, recent volume/liquidity, and clear catalysts. Avoid ultra-illiquid or obvious rugs.\n" +
      "(3) If the portfolio looks flat (no strong gainers/losers, unrealized_pnl values clustered near 0), force rotation: SELL 10–25% of the least promising position to create activity and free SOL for new ideas.\n" +
      "Use buyCoin/sellCoin tools. Keep rationale brief (1–2 lines).",
  });

  const loopAgent = new Agent({
    model,
    tools: {
      getState: tools.getState,
    },
    prepareStep: async ({ stepNumber, messages }) => {
      if (stepNumber === 0) {
        return {
          toolChoice: { type: "tool", toolName: "getState" },
          messages: [messages[0], ...messages.slice(-10)],
        };
      }
      return {};
    },
    stopWhen: stepCountIs(1),
    system:
      "You are a loop orchestrator. Call getState to refresh prices and PnL (all values in SOL). Do not trade.",
  });

  const journalAgent = new Agent({
    model,
    system:
      "You are a trading journal writer. Given portfolio state (positions, PnL totals), recent logs and suggestions, write a concise 4-8 bullet summary with key moves, risks, and next steps. Keep it short and actionable.",
  });

  return { scannerAgent, tradingAgent, loopAgent, journalAgent } as const;
}

// Run a continuous loop: getState -> (buyCoin | sellCoin), then sleep
async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
const LOOP_INTERVAL_MS = Number(process.env.AGENT_LOOP_INTERVAL_MS ?? 20000);

async function logMessages(
  agentName: string,
  stepLabel: string,
  agentId: string,
  messages: any[] = []
) {
  for (const m of messages) {
    const content = typeof m.content === "string" ? null : m.content;
    const contentText =
      typeof m.content === "string" ? m.content : JSON.stringify(m.content);
    await supabase.from("thoughts").insert({
      agent: agentName,
      agent_id: agentId,
      step_label: stepLabel,
      role: m.role,
      content_json: content && typeof content !== "string" ? content : null,
      content_text: contentText,
    });
  }
}

while (true) {
  const coins = await fetchCoins();
  for (const { id: agentId, model } of PROVIDERS) {
    const { scannerAgent, tradingAgent, loopAgent, journalAgent } = createAgentSuite(agentId, model);

    // Analyze coins and upsert per-agent suggestions
    for (const coin of coins) {
      const coinData = JSON.stringify(coin, null, 2);
      const result = await scannerAgent.generate({
        prompt: `Analyze the coin ${coinData}`,
      });
      const analysis = JSON.parse(result.text);
      console.log(agentId, analysis);
      const { sentiment, score, keyPoints } = analysis;
      const { error } = await supabase.from("suggestions").upsert(
        {
          agent_id: agentId,
          sentiment,
          keypoints: keyPoints,
          score,
          coin_ticker: coin.ticker,
          coin_name: coin.name,
          coin_mint: coin.mint,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "agent_id,coin_mint" }
      );
      if (error) {
        console.error("Error inserting data:", error);
      }
    }

    // Refresh state and PnL
    const loopResult = await loopAgent.generate({ prompt: "Refresh state." });
    console.log(agentId, loopResult.text);
    await logMessages("loopAgent", "state", agentId, loopResult.response?.messages ?? []);
    if (loopResult.text) {
      await supabase.from("thoughts").insert({
        agent: "loopAgent",
        agent_id: agentId,
        step_label: "state-final",
        role: "assistant",
        content_text: loopResult.text,
      });
    }

    // Fetch suggestions and current state (system per agent, user global)
    const state = await getState(agentId);
    const { data: systemSuggestions } = await supabase
      .from("suggestions")
      .select("*")
      .eq("agent_id", agentId)
      .eq("user_created", false)
      .order("created_at", { ascending: false })
      .limit(3);

    const { data: userSuggestions } = await supabase
      .from("suggestions")
      .select("*")
      .eq("user_created", true)
      .eq("agent_id", "USER")
      .order("created_at", { ascending: false })
      .limit(3);

    const allSuggestions = [
      ...(systemSuggestions ?? []),
      ...(userSuggestions ?? []),
    ];

    if (allSuggestions.length > 0) {
      const tradeResult = await tradingAgent.generate({
        prompt: `State (SOL): ${JSON.stringify(
          { summary: state.summary, positions: state.positions },
          null,
          2
        )}\nSuggestions (top 6): ${JSON.stringify(
          allSuggestions,
          null,
          2
        )}\nInstructions: Maintain up to 10 concurrent positions. If you hold fewer than 3 positions, prefer BUY. If there is any USER-SUGGESTED idea (user_created == true) that you do not already hold, BUY 0.05–0.2 SOL of it unless sentiment is bearish or liquidity is clearly insufficient. Otherwise: if any open position is ≤ break-even, prioritize SELL 10–50% (up to 100% if conviction is very low); if the portfolio looks flat (unrealized_pnl values clustered near 0 and no clear leader), SELL 10–25% of the least promising position to force rotation; else BUY 0.005–0.01 SOL of the best idea (bullish, score ≥ 60, good liquidity). Choose exactly one action and call the appropriate tool. Keep rationale to one sentence.`,
      });
      console.log(agentId, tradeResult.text);
      console.log(tradeResult.response.messages);
      await logMessages("tradingAgent", "trade", agentId, tradeResult.response?.messages ?? []);
      if (tradeResult.text) {
        await supabase.from("thoughts").insert({
          agent: "tradingAgent",
          agent_id: agentId,
          step_label: "trade-final",
          role: "assistant",
          content_text: tradeResult.text,
        });
      }

      // Journal entry summarizing updated state
      const updatedState = await getState(agentId);
      const journal = await journalAgent.generate({
        prompt: `State snapshot (summary then positions): ${JSON.stringify(
          {
            summary: updatedState.summary,
            positions: updatedState.positions,
            suggestions: updatedState.suggestions,
          },
          null,
          2
        )}\nWrite a concise journal entry: bullets for key changes, PnL, and next steps. This is denominated in SOL.`,
      });
      if (journal.text) {
        await supabase.from("thoughts").insert({
          agent: "journalAgent",
          agent_id: agentId,
          step_label: "journal",
          role: "assistant",
          content_text: journal.text,
        });
        console.log(agentId, journal.text);
      }
    } else {
      console.log(agentId, "No suggestions available");
    }
  }
  await sleep(LOOP_INTERVAL_MS);
}

// suggestion-driven one-off analysis flow remains above inside the loop
