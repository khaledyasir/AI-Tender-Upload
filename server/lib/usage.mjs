// Self-tracked Claude API spend, the Anthropic API has no per-request "cost so
// far" endpoint scoped to this app, so every call logs its own token usage
// here and we price it ourselves. Not a full org billing reconciliation, just
// an honest running total of what THIS portal has spent.
import sql from 'mssql/msnodesqlv8.js';
import { getPool } from './db.mjs';

// $ per 1 million tokens. Source: Anthropic's published API pricing.
// ponytail: only the models this app actually uses; an unlisted model (a
// CLAUDE_MODEL override to something new) logs $0 rather than guess wrong -
// add a row here when that happens.
const PRICING = {
  'claude-sonnet-5': { input: 2.00, output: 10.00 },
  'claude-opus-5': { input: 5.00, output: 25.00 },
  'claude-haiku-4-5': { input: 1.00, output: 5.00 },
  'claude-sonnet-4-6': { input: 3.00, output: 15.00 },
  // DeepSeek, peak-hour cache-miss rates (api-docs.deepseek.com/quick_start/pricing): off-peak is half and cache hits ~50x
  // cheaper, so this overestimates a little. Re-check the page, DeepSeek changes prices.
  'deepseek-flash': { input: 0.30, output: 1.20 },
  'deepseek-v4-pro': { input: 1.32, output: 3.96 },
};

export function estimateCost(model, inputTokens, outputTokens) {
  const rate = PRICING[model];
  if (!rate) return 0;
  return (inputTokens / 1e6) * rate.input + (outputTokens / 1e6) * rate.output;
}

// `kind` groups spend in the dashboard: image_extract | url_extract | translate | pdf_enrich | bulk_dev
export async function logUsage(kind, model, usage) {
  const inputTokens = Number(usage?.input_tokens) || 0;
  const outputTokens = Number(usage?.output_tokens) || 0;
  if (!inputTokens && !outputTokens) return;
  const cost = estimateCost(model, inputTokens, outputTokens);
  try {
    const pool = await getPool();
    await pool.request()
      .input('kind', sql.NVarChar(30), kind)
      .input('model', sql.NVarChar(50), model)
      .input('input_tokens', sql.Int, inputTokens)
      .input('output_tokens', sql.Int, outputTokens)
      .input('cost_usd', sql.Float, cost)
      .query(
        'INSERT INTO api_usage (kind, model, input_tokens, output_tokens, cost_usd) ' +
        'VALUES (@kind, @model, @input_tokens, @output_tokens, @cost_usd)',
      );
  } catch (err) {
    // Never let usage logging break the actual extraction it's tracking.
    console.error('[usage] failed to log API usage', err.message);
  }
}
