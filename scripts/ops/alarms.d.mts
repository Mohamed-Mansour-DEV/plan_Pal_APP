export type Rule = { name: string; scope: string; metric: string; statistic: string; period: number; periods: number;
  comparison: string; threshold: number; missing: string; summary: string; requires?: string };
export type Point = { metric: string; value: number; at: number };
export const rules: Rule[];
export const localRules: Rule[];
export function metricsFrom(line: string): Point[];
export function isFiring(rule: Rule, points: Point[], now?: number): boolean;
export function firing(points: Point[], now?: number, list?: Rule[]): string[];
