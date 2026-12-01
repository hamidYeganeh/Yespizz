import { isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [from, until] = process.argv.slice(2);
if (!from || !until || !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(until)) ||
    Date.parse(from) >= Date.parse(until)) {
  throw new Error("Usage: node scripts/pilot-order-report.mjs <start ISO timestamp> <end ISO timestamp>");
}
const path = process.env.ORDER_DATABASE_PATH;
if (!path || !isAbsolute(path)) throw new Error("Set ORDER_DATABASE_PATH to the persistent SQLite file.");
const start = new Date(from).toISOString();
const end = new Date(until).toISOString();
const excludedReferences = [...new Set((process.env.PILOT_EXCLUDE_ORDER_REFERENCES ?? "").split(",").map(value => value.trim()).filter(Boolean))];
const db = new DatabaseSync(path, { readOnly: true });
try {
  db.exec("PRAGMA busy_timeout=5000");
  const counts = db.prepare(`
    WITH cohort AS (
      SELECT stage, payment, sessionId, attempt, events, data FROM commerce_orders WHERE date>=? AND date<?
        AND reference NOT IN (SELECT value FROM json_each(?))
    ), milestones AS (
      SELECT stage, payment, sessionId, attempt, data,
        (SELECT min(json_extract(value,'$.at')) FROM json_each(events)
         WHERE json_extract(value,'$.stage')='received') AS received,
        (SELECT min(json_extract(value,'$.at')) FROM json_each(events)
         WHERE json_extract(value,'$.stage')='accepted') AS accepted,
        (SELECT min(json_extract(value,'$.at')) FROM json_each(events)
         WHERE json_extract(value,'$.stage')='delivered') AS completed
      FROM cohort
    ), deadlines AS (
      SELECT *, coalesce(julianday(json_extract(data,'$.scheduledAt')),
        CASE WHEN json_type(data,'$.etaMinutes')='integer'
             THEN julianday(received)+json_extract(data,'$.etaMinutes')/1440.0 END) AS originalDeliveryTarget
      FROM milestones
    )
    SELECT count(*) AS created, count(received) AS paymentConfirmed,
      count(CASE WHEN sessionId IS NOT NULL OR attempt > 0 OR received IS NOT NULL THEN 1 END) AS paymentStarted,
      count(accepted) AS accepted, count(CASE WHEN stage='delivered' THEN 1 END) AS delivered,
      count(CASE WHEN stage='cancelled' THEN 1 END) AS cancelled,
      count(CASE WHEN stage='rejected' THEN 1 END) AS rejected,
      count(CASE WHEN stage='delivered' AND originalDeliveryTarget IS NOT NULL AND completed IS NOT NULL THEN 1 END) AS deliveriesWithTarget,
      count(CASE WHEN stage='delivered' AND julianday(completed)<=originalDeliveryTarget THEN 1 END) AS deliveredByOriginalTarget,
      count(CASE WHEN payment IN ('refund_pending','refund_failed') THEN 1 END) AS refundsNeedingAttention,
      count(CASE WHEN stage='delivered' AND payment='paid' AND json_extract(data,'$.currency')='eur'
        AND json_type(data,'$.total')='integer' THEN 1 END) AS paidDeliveredRevenueSamples,
      coalesce(sum(CASE WHEN stage='delivered' AND payment='paid' AND json_extract(data,'$.currency')='eur'
        AND json_type(data,'$.total')='integer' THEN json_extract(data,'$.total') END),0) AS paidDeliveredGrossCents,
      count(CASE WHEN stage='delivered' AND payment='paid' AND json_extract(data,'$.currency')='eur'
        AND json_type(data,'$.total')='integer' AND json_type(data,'$.tax')='integer' THEN 1 END) AS paidDeliveredTaxSamples,
      coalesce(sum(CASE WHEN stage='delivered' AND payment='paid' AND json_extract(data,'$.currency')='eur'
        AND json_type(data,'$.total')='integer' AND json_type(data,'$.tax')='integer' THEN json_extract(data,'$.tax') END),0) AS paidDeliveredKnownTaxCents,
      count(CASE WHEN accepted >= received THEN 1 END) AS acceptanceTimingSamples,
      round(avg(CASE WHEN accepted >= received
        THEN (julianday(accepted)-julianday(received))*1440 END),2) AS meanMinutesToAccept
    FROM deadlines
  `).get(start, end, JSON.stringify(excludedReferences));
  console.log(JSON.stringify({ from: start, until: end, ...counts,
    excludedReferenceCount: excludedReferences.length,
    paymentConfirmationRate: counts.created ? counts.paymentConfirmed / counts.created : null,
    paymentCompletionRate: counts.paymentStarted ? counts.paymentConfirmed / counts.paymentStarted : null,
    deliveryByOriginalTargetRate: counts.deliveriesWithTarget ? counts.deliveredByOriginalTarget / counts.deliveriesWithTarget : null,
    paidDeliveredNetCents: counts.paidDeliveredRevenueSamples && counts.paidDeliveredTaxSamples === counts.paidDeliveredRevenueSamples
      ? counts.paidDeliveredGrossCents - counts.paidDeliveredKnownTaxCents : null,
  }, null, 2));
} finally {
  db.close();
}
