import { diagnose } from "./diagnose.ts";
import { candidates, engineVersions, policies } from "./engine.ts";
import type { Candidate, DependencyGraph, Engine, Evaluation, GraphVariant, Node, NodeId, Policy } from "./engine.ts";
import { difference } from "./oracle.ts";
import type { Recording } from "./recording.ts";
import { assessPair, summarizeTrial } from "./series.ts";
import type { Series } from "./series.ts";

export function omittedExecutions(evaluations: readonly Evaluation[], candidate: Candidate): Node[] {
  const unchanged = new Set<NodeId>();
  const omitted = new Set<Node>();
  // Функции наблюдаются после чтения аргументов, поэтому топологический порядок уже соблюдён.
  for (const event of evaluations) {
    if (event.node === candidate && event.comparison?.equal) {
      unchanged.add(candidate);
    } else if (event.changed.length && event.changed.every((dependency) => unchanged.has(dependency))) {
      omitted.add(event.node);
      unchanged.add(event.node);
    }
  }
  return [...omitted];
}

function descendants(graph: DependencyGraph, origin: Candidate) {
  const reached = new Set<NodeId>([origin]);
  // Узлы зарегистрированы в порядке зависимостей.
  for (const [node, dependencies] of Object.entries(graph)) {
    if (dependencies.some((dependency) => reached.has(dependency))) reached.add(node as Node);
  }
  return reached.size - 1;
}

let calibrationValue: unknown;
function cost(run: () => unknown, repetitions: number) {
  calibrationValue = run();
  const start = performance.now();
  for (let i = 0; i < repetitions; i++) calibrationValue = run();
  const elapsed = (performance.now() - start) / repetitions;
  calibrationValue = undefined;
  return elapsed;
}

export interface Explanation {
  action: number;
  equal: boolean | null;
  omitted: Node[];
  compareMs: number;
  savedMs: number;
}
interface Estimate {
  policy: Candidate;
  score: number;
  matches: number;
  checks: number;
  descendants: number;
  actions: Explanation[];
}
export const ruleLabels = {
  baseline: "Базовая",
  frequency: "Доля совпадений",
  descendants: "Число потомков",
  model: "Оценка затрат",
};
type Rule = keyof typeof ruleLabels;
export const forecastRules = Object.keys(ruleLabels) as Rule[];
export const validationRuleLabels = { ...ruleLabels, calibration: "Замер на калибровочной записи" };
export const calibrationChoiceRule = "Выбрать минимальную медиану среди политик с различимой экономией относительно базы. При равной медиане — первая по порядку политик; без подтверждённой экономии — база.";

export interface CalibrationChoice {
  policy: Policy;
  recommendationMs: number;
}

export interface Forecast {
  recording: Recording;
  engine: Engine;
  graph: GraphVariant;
  version: string;
  created: string;
  threshold: number;
  repetitions: number;
  profilingMs: number;
  calibrationMs: number;
  estimates: Estimate[];
  rules: Record<Rule, Policy>;
  recommendationMs: Record<Rule, number>;
}

export type ForecastDecision = Pick<Forecast, "recording" | "engine" | "graph" | "version" | "threshold" | "rules"> &
  Partial<Pick<Forecast, "recommendationMs">>;

export function predict(recording: Recording, engine: Engine, threshold: number, graph: GraphVariant = "A"): Forecast {
  if (!recording.steps.length) throw new Error("Для прогноза нужна запись с действиями.");
  const start = performance.now();
  const diagnostic = diagnose(recording, engine, "baseline", { calibrate: true, graph });
  const profilingMs = performance.now() - start;
  if (!diagnostic.stats.valid) throw new Error(diagnostic.stats.error);

  const frequencyStarted = performance.now();
  const counts = candidates.map((policy) => {
    let matches = 0;
    let checks = 0;
    for (const frame of diagnostic.frames) {
      const comparison = frame.evaluations.find(({ node }) => node === policy)?.comparison;
      if (comparison) {
        checks++;
        if (comparison.equal) matches++;
      }
    }
    return { policy, matches, checks, fraction: checks ? matches / checks : 0 };
  });
  // При ничьей сохраняется порядок кандидатов.
  const frequency = counts.reduce((best, next) => next.fraction > best.fraction ? next : best);
  const frequencyMs = profilingMs + (performance.now() - frequencyStarted);

  const descendantsStarted = performance.now();
  const structure = candidates.map((policy) => ({ policy, count: descendants(diagnostic.graph, policy) }));
  const largest = structure.reduce((best, next) => next.count > best.count ? next : best);
  const descendantsMs = performance.now() - descendantsStarted;

  const calibrationStarted = performance.now();
  const repetitions = 24;
  const estimates: Estimate[] = counts.map(({ policy, matches, checks }, index) => ({
    policy, score: 0, matches, checks, descendants: structure[index].count, actions: [],
  }));
  for (const [index, frame] of diagnostic.frames.entries()) {
    const functions = new Map(frame.evaluations.filter(({ compute }) => compute).map(({ node, compute }) => [node, compute!]));
    const prices = new Map<Node, number>();
    for (const estimate of estimates) {
      const comparison = frame.evaluations.find(({ node }) => node === estimate.policy)?.comparison;
      const omitted = comparison?.equal ? omittedExecutions(frame.evaluations, estimate.policy) : [];
      let savedMs = 0;
      for (const node of omitted) {
        if (!prices.has(node)) prices.set(node, cost(functions.get(node)!, repetitions));
        savedMs += prices.get(node)!;
      }
      const compareMs = comparison ? cost(comparison.measure, repetitions * 4) : 0;
      estimate.score += savedMs - compareMs;
      estimate.actions.push({ action: index, equal: comparison?.equal ?? null, omitted, compareMs, savedMs });
    }
  }
  const model = estimates.reduce((best, next) => next.score > best.score ? next : best);
  const calibrationMs = performance.now() - calibrationStarted;
  return {
    recording, engine, graph, version: engineVersions[engine], created: new Date().toISOString(),
    threshold, repetitions, profilingMs, calibrationMs, estimates,
    rules: {
      baseline: "baseline",
      frequency: frequency.matches > 0 ? frequency.policy : "baseline",
      descendants: largest.policy,
      model: model.score > threshold ? model.policy : "baseline",
    },
    recommendationMs: {
      baseline: 0, frequency: frequencyMs, descendants: descendantsMs,
      model: frequencyMs + descendantsMs + calibrationMs,
    },
  };
}

export function chooseCalibrationPolicy(report: Series): CalibrationChoice | undefined {
  if (report.status !== "complete" || !policies.every((policy) => report.diagnostics[policy]?.valid)) return;
  const started = performance.now();
  let choice: Policy = "baseline";
  let bestMedian = Infinity;
  for (const policy of candidates) {
    if (assessPair(report, "baseline", policy).outcome !== "faster") continue;
    const { median } = summarizeTrial(report, policy);
    if (median < bestMedian) {
      choice = policy;
      bestMedian = median;
    }
  }
  return { policy: choice, recommendationMs: report.wallMs + (performance.now() - started) };
}

export function checkHoldout(recording: Recording, holdout: Recording) {
  if (!holdout.steps.length || difference(recording.data, holdout.data, "data") ||
    !difference(recording.steps, holdout.steps, "steps")) {
    throw new Error("Для проверки нужна другая запись с действиями на том же наборе сотрудников.");
  }
}

export function validateForecast(forecast: ForecastDecision, report: Series, calibration?: CalibrationChoice) {
  checkHoldout(forecast.recording, report.recording);
  if ((forecast.graph ?? "A") !== report.graph) throw new Error("Граф проверочной серии отличается от графа прогноза.");
  if (forecast.engine !== report.engine || forecast.version !== report.version ||
    forecast.threshold !== report.parameters.threshold) {
    throw new Error("Для проверки нужна другая запись на том же наборе, движке и пороге.");
  }
  const ranked = policies.filter((policy) => report.diagnostics[policy]?.valid)
    .map((policy) => ({ policy, ...summarizeTrial(report, policy) }))
    .filter(({ count }) => count > 0)
    .sort((a, b) => a.median - b.median);
  const measured = report.status === "complete" ? ranked[0]?.policy : undefined;
  const againstMinimum = measured && policies.map((policy) => ({ policy, ...assessPair(report, policy, measured) }));
  const decisions = forecastRules.map((rule) => ({
    rule: rule as keyof typeof validationRuleLabels,
    policy: forecast.rules[rule],
    recommendationMs: forecast.recommendationMs?.[rule],
  }));
  if (calibration) decisions.push({ rule: "calibration", ...calibration });
  const rules = decisions.map(({ rule, policy, recommendationMs }) => {
    const saving = assessPair(report, "baseline", policy);
    const cost = measured ? assessPair(report, policy, measured) : undefined;
    return { rule, policy, recommendationMs, executions: report.diagnostics[policy]?.executions, saving, cost };
  });
  return { measured, againstMinimum, rules };
}
