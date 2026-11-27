import { query } from '../../db/db.js';

export async function reportingPeriod(days) {
  const { rows: [period] } = await query(`SELECT clock_timestamp() AS "endAt",
    (date_trunc('day', now() AT TIME ZONE 'Europe/Stockholm') - make_interval(days => $1 - 1))
      AT TIME ZONE 'Europe/Stockholm' AS "startAt"`, [days]);
  return period;
}
