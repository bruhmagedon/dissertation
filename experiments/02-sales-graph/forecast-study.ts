import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { engineVersions, policies } from "./employees/engine.ts";
import type { Engine, GraphVariant } from "./employees/engine.ts";
import {
  calibrationChoiceRule, checkHoldout, chooseCalibrationPolicy, forecastRules, predict, validateForecast,
} from "./employees/forecast.ts";
import type { CalibrationChoice, ForecastDecision } from "./employees/forecast.ts";
import { object, parseRecording } from "./employees/import.ts";
import { difference } from "./employees/oracle.ts";
import type { Recording } from "./employees/recording.ts";
import { parseSeries, runSeries } from "./employees/series.ts";
import type { Environment, Parameters } from "./employees/series.ts";

export async function saveForecastStudy(path: string, {
  recording, holdout, engine, graph, parameters, environment,
}: {
  recording: Recording; holdout: Recording; engine: Engine; graph: GraphVariant;
  parameters: Parameters; environment: Environment;
}) {
  if (existsSync(path)) throw new Error(`План уже существует: ${path}.`);
  checkHoldout(recording, holdout);
  const forecast = predict(recording, engine, parameters.threshold, graph);
  const calibration = await runSeries(recording, engine, parameters, environment, { graph });
  const calibrationChoice = chooseCalibrationPolicy(calibration);
  const plan = {
    schema: 1, forecast, holdout, calibration, calibrationChoice, policyOrder: policies,
    calibrationRule: calibrationChoiceRule,
    tieRule: "При равенстве оценок сохраняется порядок политик. Оценка модели должна превысить практический порог.",
  };
  writeFileSync(path, JSON.stringify(plan, null, 2) + "\n", { flag: "wx" });
  if (!calibrationChoice) process.exitCode = 1;
}

function policyFrom(value: unknown) {
  const policy = policies.find((candidate) => candidate === value);
  if (!policy) throw new Error("План содержит неизвестную политику.");
  return policy;
}

function costFrom(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("Не указано время получения рекомендации.");
  }
  return value;
}

function readForecastStudy(path: string) {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!object(value) || value.schema !== 1 || !object(value.forecast) ||
    difference(policies, value.policyOrder, "policyOrder") || value.calibrationRule !== calibrationChoiceRule) {
    throw new Error("Нужен план, сохранённый командой --calibrate-forecast.");
  }
  const calibration = parseSeries(value.calibration);
  const holdout = parseRecording(value.holdout);
  const saved = value.forecast;
  const recording = parseRecording(saved.recording);
  if (difference(calibration.recording, recording, "recording") || saved.engine !== calibration.engine ||
    saved.graph !== calibration.graph || saved.version !== calibration.version ||
    saved.threshold !== calibration.parameters.threshold || !object(saved.rules) || !object(saved.recommendationMs)) {
    throw new Error("Параметры прогноза и калибровочной серии в плане расходятся.");
  }
  checkHoldout(recording, holdout);
  const { rules: savedRules, recommendationMs: savedTimes } = saved;
  const rules = Object.fromEntries(forecastRules.map((rule) => [rule, policyFrom(savedRules[rule])])) as ForecastDecision["rules"];
  const recommendationMs = Object.fromEntries(forecastRules.map((rule) => [rule, costFrom(savedTimes[rule])])) as Record<typeof forecastRules[number], number>;
  const forecast: ForecastDecision = {
    recording, engine: calibration.engine, graph: calibration.graph, version: calibration.version,
    threshold: calibration.parameters.threshold, rules, recommendationMs,
  };
  let choice: CalibrationChoice | undefined;
  if (value.calibrationChoice !== undefined) {
    if (!object(value.calibrationChoice) || calibration.status !== "complete" ||
      !policies.every((policy) => calibration.diagnostics[policy]?.valid)) {
      throw new Error("Рекомендация перебора требует полной проверенной калибровочной серии.");
    }
    choice = { policy: policyFrom(value.calibrationChoice.policy), recommendationMs: costFrom(value.calibrationChoice.recommendationMs) };
  }
  return { forecast, holdout, calibration, choice };
}

export async function runForecastStudy(path: string, out: string, environment: Environment) {
  if (existsSync(out)) throw new Error(`Отчёт уже существует: ${out}.`);
  const { forecast, holdout, calibration, choice } = readForecastStudy(path);
  if (calibration.environment.build !== environment.build || forecast.version !== engineVersions[forecast.engine]) {
    throw new Error("Для проверки нужна та же сборка вычислительного ядра и версия движка, что в плане.");
  }
  const report = await runSeries(holdout, forecast.engine, calibration.parameters, environment, { graph: forecast.graph });
  const forecastValidation = validateForecast(forecast, report, choice);
  const result = { ...report, forecastPlan: path, forecastValidation };
  writeFileSync(out, JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
  if (policies.some((policy) => !report.diagnostics[policy]?.valid)) process.exitCode = 1;
}
