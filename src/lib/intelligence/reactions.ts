import type { Pool } from "pg";

/**
 * Record observed BTC/USDT changes after detection. Do not infer causation or
 * use detection of old news as the original release time. Both points are kept
 * with the event so restarts and later quote replacements cannot rewrite them.
 */
export async function observeReactions(pool: Pool) {
  await pool.query(`
    with btc as (
      select at, (payload->>'price')::numeric as price
      from alpha_intelligence.quotes
      where symbol='BTC' and payload->>'source'='Binance spot'
        and payload->>'currency'='USDT' and jsonb_typeof(payload->'price')='number'
        and at between now()-interval '30 seconds' and now()
    )
    update alpha_intelligence.events e
    set payload = case
      when not (e.payload ? 'btcBaseline') then
        e.payload || jsonb_build_object('btcBaseline', jsonb_build_object('at',b.at,'price',b.price))
      else
        e.payload || jsonb_build_object(
          'btcFollowup', jsonb_build_object('at',b.at,'price',b.price),
          'reaction', format(
            'Binance BTC/USDT after detection moved %s%% over %s s (%s → %s). Timing alone cannot establish cause.',
            round(100*(b.price/nullif((e.payload#>>'{btcBaseline,price}')::numeric,0)-1),3),
            round(extract(epoch from b.at-(e.payload#>>'{btcBaseline,at}')::timestamptz)),
            e.payload#>>'{btcBaseline,price}', b.price))
      end
    from btc b
    where e.detected between now()-interval '7 minutes' and now()
      and e.latency between 0 and 900000
      and e.payload->>'kind' in ('official','report','measurement')
      and e.payload->>'status' in ('confirmed','developing')
      and e.payload->>'category' not in ('social','health')
      and b.price>0 and not (e.payload ? 'reaction')
      and (
        (not (e.payload ? 'btcBaseline') and b.at between e.detected and e.detected+interval '30 seconds')
        or (e.payload ? 'btcBaseline'
          and b.at - (e.payload#>>'{btcBaseline,at}')::timestamptz between interval '300 seconds' and interval '330 seconds'))
  `);
}
