import { supabase } from "../../utils/supabase";
import { updatePrices } from "./updatePrices";

export async function getState(agentId: string) {
  // Refresh MTM values first
  await updatePrices();

  const [{ data: positions, error: posErr }, { data: logs, error: logErr }] = await Promise.all([
    supabase.from('positions').select('*').eq('agent_id', agentId),
    supabase.from('logs').select('*').eq('agent_id', agentId).order('timestamp', { ascending: false }).limit(50),
  ]);

  if (posErr) console.error('Error fetching positions:', posErr);
  if (logErr) console.error('Error fetching logs:', logErr);

  const [{ data: systemSuggestions }, { data: userSuggestions }] = await Promise.all([
    supabase.from('suggestions').select('*').eq('agent_id', agentId).eq('user_created', false).order('created_at', { ascending: false }).limit(3),
    supabase.from('suggestions').select('*').eq('agent_id', agentId).eq('user_created', true).order('created_at', { ascending: false }).limit(3),
  ]);

  const posArr: any[] = positions ?? [];
  const summary = posArr.reduce(
    (acc, p) => {
      const currentValue = Number(p.current_value ?? 0);
      const realized = Number(p.realized_pnl ?? 0);
      const cost = Number(p.cost_basis ?? 0);
      const unrealized = Number(p.unrealized_pnl ?? (currentValue - cost));
      const total = Number(p.total_pnl ?? (realized + unrealized));
      acc.total_current_value += currentValue;
      acc.total_cost_basis += cost;
      acc.total_realized_pnl += realized;
      acc.total_unrealized_pnl += unrealized;
      acc.total_pnl += total;
      return acc;
    },
    {
      total_current_value: 0,
      total_cost_basis: 0,
      total_realized_pnl: 0,
      total_unrealized_pnl: 0,
      total_pnl: 0,
    }
  );

  return {
    summary: { ...summary, num_positions: posArr.length },
    positions: posArr,
    logs: logs ?? [],
    suggestions: {
      system: systemSuggestions ?? [],
      user: userSuggestions ?? [],
    },
    snapshotTime: new Date().toISOString(),
  };
}
