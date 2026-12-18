/**
 * DC-047: evaluates infra/observability/alarms.json against metric lines from
 * real processes, the way CloudWatch would. Terraform builds the deployed alarms
 * from the same file. Rules on AWS-owned metrics (load balancer, RDS) cannot be
 * evaluated off AWS and are skipped here.
 */
import { readFileSync } from 'node:fs';

export const rules = JSON.parse(readFileSync(new URL('../../infra/observability/alarms.json', import.meta.url), 'utf8'));
export const localRules = rules.filter((rule) => rule.scope === 'app');

/** One data point per metric in every Embedded Metric Format line. Other lines are ignored. */
export function metricsFrom(line) {
  let parsed;
  try { parsed = JSON.parse(line); } catch { return []; }
  const emf = parsed?._aws;
  if (!emf) return [];
  return emf.CloudWatchMetrics[0].Metrics.map(({ Name }) => ({ metric: Name, value: parsed[Name], at: emf.Timestamp }));
}

function statistic(name, values) {
  if (name === 'Sum') return values.reduce((a, b) => a + b, 0);
  if (name === 'Maximum') return Math.max(...values);
  if (name === 'Minimum') return Math.min(...values);
  const percentile = /^p(\d+)$/.exec(name);
  if (!percentile) throw new Error('Unsupported statistic ' + name);
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * Number(percentile[1]) / 100) - 1)];
}

/** True when every one of the last `periods` periods before `now` breaches. */
export function isFiring(rule, points, now = Date.now()) {
  for (let i = 0; i < rule.periods; i++) {
    const end = now - i * rule.period * 1000;
    const values = points.filter((p) => p.metric === rule.metric && p.at > end - rule.period * 1000 && p.at <= end).map((p) => p.value);
    if (!values.length) { if (rule.missing !== 'breaching') return false; continue; }
    const value = statistic(rule.statistic, values);
    const breach = rule.comparison === 'LessThanThreshold' ? value < rule.threshold : value >= rule.threshold;
    if (!breach) return false;
  }
  return true;
}

export const firing = (points, now = Date.now(), list = localRules) => list.filter((rule) => isFiring(rule, points, now)).map((rule) => rule.name);
