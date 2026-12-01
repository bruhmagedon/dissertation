import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FileInput } from "@/components/ui/file-input";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectItem } from "@/components/ui/select";
import { diagnose, executionDelta } from "../employees/diagnose.ts";
import { engineLabels, engines, engineVersions, graphLabels, graphVariants, labels, policies, policyLabels } from "../employees/engine.ts";
import type { Engine, GraphVariant, Policy } from "../employees/engine.ts";
import {
  calibrationChoiceRule, checkHoldout, chooseCalibrationPolicy, forecastRules, validateForecast, validationRuleLabels,
} from "../employees/forecast.ts";
import type { CalibrationChoice, Forecast } from "../employees/forecast.ts";
import { integer, object, parseRecording } from "../employees/import.ts";
import { demoRecording, describeAction, makeStep, preset, profileLabels, sizes } from "../employees/recording.ts";
import type { Profile, Recording, Size } from "../employees/recording.ts";
import { extended, outcomeLabel, parseReport, pilot, protocol } from "../employees/series.ts";
import type { Environment, Report, Series } from "../employees/series.ts";
import { comparisonQuestionIds, comparisonQuestions } from "./employee-inspection.ts";
import type { ComparisonQuestion, Inspection, ReportInspection, ResearchSource } from "./employee-inspection.ts";
import { ArchitectureResults } from "./ArchitectureResults.tsx";
import { TransferConditions } from "./TransferConditions.tsx";
import { downloadJson, savedRecording } from "./recording-files.ts";
import { dataLabel, EffectChart, ms, SeriesResults } from "./SeriesResults.tsx";
import type { Observation, Request, Response } from "./series.worker.ts";
import { useProgressDelay } from "./use-progress-delay.ts";

type Work = "pilot" | "extended" | "forecast" | "forecast-calibration" | "validate";
type Source = Profile | "demo" | "custom";
interface SeriesEntry { report: Report; inspection?: ReportInspection }

function environment(): Environment {
  return {
    runtime: "browser",
    details: navigator.userAgent + " · " + navigator.hardwareConcurrency + " логических процессоров",
    build: protocol + " · " + import.meta.env.MODE + " · " + import.meta.env.VITE_LAB_BUILD,
  };
}

function heldOut(forecast: Forecast, profile: Profile | "same"): Recording {
  const { data, profile: original } = forecast.recording;
  if (data.kind === "generated") {
    const selected = profile === "same" ? original === "custom" || original === "demo" ? "mixed" : original : profile;
    return preset(selected, data.size, data.seed, 1);
  }
  return {
    ...demoRecording(), name: "Разбор по шагам · проверка",
    steps: [
      makeStep({ type: "phone", id: 9, phone: "+7 900 222-22-22" }, false),
      makeStep({ type: "sort", sort: "name-desc" }, false),
      makeStep({ type: "summary", open: true }, false),
      makeStep({ type: "department", id: 7, department: "Поддержка" }, true),
      makeStep({ type: "summary", open: false }, true),
      makeStep({ type: "filter", department: "Поддержка" }, false),
    ],
  };
}

function strongestEstimate(forecast: Forecast) {
  return forecast.estimates.reduce((best, current) => current.score > best.score ? current : best);
}

export function Research({ incoming, onInspect }: { incoming: ResearchSource | undefined; onInspect: (item: Inspection) => void }) {
  const [source, setSource] = useState<Source>("editing");
  const [custom, setCustom] = useState(savedRecording);
  const [size, setSize] = useState<Size>(100);
  const [seed, setSeed] = useState("42");
  const [engine, setEngine] = useState<Engine>("preact");
  const [graph, setGraph] = useState<GraphVariant>("A");
  const [comparison, setComparison] = useState<"policies" | "architecture">("policies");
  const [question, setQuestion] = useState<ComparisonQuestion>("result-equality");
  const [threshold, setThreshold] = useState(String(pilot.threshold));
  const [busy, setBusy] = useState<Work>();
  const [cancelling, setCancelling] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 1, phase: "" });
  const [error, setError] = useState("");
  const [forecastError, setForecastError] = useState("");
  const [reports, setReports] = useState<SeriesEntry[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<SeriesEntry>();
  const [forecast, setForecast] = useState<Forecast>();
  const [forecasts, setForecasts] = useState<Forecast[]>([]);
  const [calibration, setCalibration] = useState<{ report: Series; choice: CalibrationChoice | undefined }>();
  const [validation, setValidation] = useState<Series>();
  const [observation, setObservation] = useState<Observation>();
  const [holdout, setHoldout] = useState<Recording>();
  const [validationProfile, setValidationProfile] = useState<Profile | "same">("same");
  const [validationExtended, setValidationExtended] = useState(false);
  const [sampleAction, setSampleAction] = useState<number>();
  const worker = useRef<Worker | null>(null);
  const showAfterProgress = useProgressDelay();
  const selectRunResult = useRef(true);
  const interpretation = useMemo(() => forecast && validation ? validateForecast(forecast, validation, calibration?.choice) : undefined,
    [forecast, validation, calibration]);
  const selected = selectedEntry?.report;
  const selectedIndex = selectedEntry ? reports.indexOf(selectedEntry) : -1;

  useEffect(() => {
    if (incoming) {
      setCustom(incoming.recording);
      setSource("custom");
      if (incoming.action !== undefined || incoming.question !== undefined) setComparison("architecture");
      if (incoming.question) setQuestion(incoming.question);
    }
  }, [incoming]);
  useEffect(() => () => { worker.current?.terminate(); }, []);

  function recording() {
    if (source === "demo") return demoRecording();
    if (source === "custom" && custom) return custom;
    if (source === "custom") throw new Error("Сначала импортируйте запись.");
    const number = Number(seed);
    if (!seed.trim() || !Number.isInteger(number) || number < 0 || number > 0xffffffff) {
      throw new Error("Seed должен быть целым числом от 0 до 4294967295.");
    }
    return preset(source, size, number);
  }

  function remember(report: Report, inspection?: ReportInspection, select = true) {
    const entry = { report, inspection };
    setReports((previous) => [...previous, entry]);
    if (select) setSelectedEntry(entry);
  }

  function openInspection(item: Inspection) {
    selectRunResult.current = false;
    onInspect(item);
  }

  function start(work: Work) {
    if (busy || worker.current) return;
    const reportError = work === "forecast" || work === "forecast-calibration" || work === "validate" ? setForecastError : setError;
    reportError("");
    try {
      const calibrating = work === "forecast-calibration";
      const frozen = calibrating || work === "validate" ? forecast : undefined;
      if ((calibrating || work === "validate") && !frozen) throw new Error("Сначала получите прогноз.");
      const margin = frozen?.threshold ?? Number(threshold.replace(",", "."));
      if ((!frozen && !threshold.trim()) || !Number.isFinite(margin) || margin < 0) throw new Error("Практический порог должен быть числом от нуля.");
      const source = frozen ? (work === "validate" ? holdout ?? heldOut(frozen, validationProfile) : frozen.recording) : recording();
      if (!source.steps.length) throw new Error("В записи ещё нет действий.");
      if (frozen) {
        if (work === "validate") checkHoldout(frozen.recording, source);
        else setCalibration(undefined);
        setValidation(undefined);
        setObservation(undefined);
      }
      const targetEngine = frozen?.engine ?? engine;
      const targetGraph = frozen?.graph ?? graph;
      const parameters = calibrating || work === "extended" || (work === "validate" && validationExtended) ? extended : pilot;
      const task: Request = work === "forecast"
        ? { type: "forecast", recording: source, engine: targetEngine, graph: targetGraph, threshold: margin }
        : {
        type: !frozen && comparison === "architecture" ? "architecture" : "series",
        recording: source, engine: targetEngine, graph: targetGraph, environment: environment(),
        observePolicy: work === "validate" ? forecast?.rules.model : undefined,
        parameters: { ...parameters, threshold: margin },
      };
      const inspection: ReportInspection | undefined = task.type === "architecture"
        ? { question, action: incoming && source === incoming.recording ? incoming.action : undefined }
        : undefined;
      const active = new Worker(new URL("./series.worker.ts", import.meta.url), { type: "module" });
      const startedAt = performance.now();
      worker.current = active;
      selectRunResult.current = true;
      setBusy(work);
      setCancelling(false);
      setProgress({ done: 0, total: 1, phase: work === "forecast" ? "Профилирование и калибровка" : "Подготовка серии" });
      const stopWorker = () => {
        active.terminate();
        worker.current = null;
      };
      const finish = () => {
        setBusy(undefined);
        setCancelling(false);
        setFinishing(false);
      };
      active.onerror = ({ message }) => {
        stopWorker();
        reportError(message || "Ошибка измерительного процесса.");
        finish();
      };
      active.onmessage = ({ data }: MessageEvent<Response>) => {
        if (data.type === "progress") {
          setProgress(data);
          return;
        }
        stopWorker();
        if (data.type === "error") {
          reportError(data.message);
          finish();
          return;
        }

        const showResult = () => {
          if (data.type === "report") {
            remember(data.report, inspection, selectRunResult.current);
            if (!("comparison" in data.report)) {
              if (work === "validate") {
                setValidation(data.report);
                setObservation(data.observation);
              } else if (calibrating) {
                setCalibration({ report: data.report, choice: chooseCalibrationPolicy(data.report) });
              }
            }
          } else {
            const prediction = data.forecast;
            setForecast(prediction);
            setForecasts((previous) => [...previous, prediction]);
            setCalibration(undefined);
            setHoldout(undefined);
            setValidationProfile("same");
            setValidation(undefined);
            const actions = strongestEstimate(prediction).actions;
            setSampleAction(actions?.reduce((best, entry) => entry.savedMs - entry.compareMs > best.savedMs - best.compareMs ? entry : best).action);
          }
          finish();
        };
        if (data.type === "report" && data.report.status === "partial") showResult();
        else showAfterProgress(startedAt, showResult, () => setFinishing(true));
      };
      active.postMessage(task);
    } catch (issue) { reportError((issue as Error).message); }
  }

  async function importFile(file: File, kind: "source" | "validation" | "series") {
    const reportError = kind === "validation" ? setForecastError : setError;
    try {
      const json: unknown = JSON.parse(await file.text());
      if (kind === "series") {
        const report = parseReport(json);
        const link = object(json) && object(json.inspection) ? json.inspection : undefined;
        const question = comparisonQuestionIds.find((id) => id === link?.question);
        const action = link?.action;
        const inspection = "comparison" in report && question
          ? { question, action: integer(action, 0, report.recording.steps.length - 1) ? action : undefined }
          : undefined;
        remember(report, inspection);
      }
      else if (kind === "validation") setHoldout(parseRecording(json));
      else { setCustom(parseRecording(json)); setSource("custom"); }
      reportError("");
    } catch (issue) {
      reportError("Импорт: " + (issue as Error).message);
    }
  }

  function inspect(recording: Recording, currentEngine: Engine, variant: GraphVariant, policy: Policy, selectedAction?: number) {
    try {
      const current = diagnose(recording, currentEngine, policy, { graph: variant });
      const base = policy === "baseline" ? undefined : diagnose(recording, currentEngine, "baseline", { graph: variant });
      if (!current.stats.valid || (base && !base.stats.valid)) throw new Error(current.stats.error ?? base?.stats.error);
      const difference = base && current.frames.findIndex((frame, index) => {
        const delta = executionDelta(base.frames[index], frame);
        return delta.omitted.length || delta.added.length;
      });
      openInspection({
        recording, engine: currentEngine, policy, variant, graph: current.graph, primary: current.frames, initial: current.initial, compare: base?.frames, baseInitial: base?.initial,
        action: selectedAction ?? Math.max(0, difference ?? 0), back: "research",
      });
    } catch (issue) { setError((issue as Error).message); }
  }

  const validationExtendedId = useId();
  const other = forecast && forecasts.findLast((item) => item.engine !== forecast.engine &&
    item.graph === forecast.graph && item.threshold === forecast.threshold && JSON.stringify(item.recording) === JSON.stringify(forecast.recording));
  const estimate = forecast?.estimates.find((item) => item.policy === forecast.rules.model);
  const explainedCandidate = forecast && strongestEstimate(forecast);
  const explanation = sampleAction === undefined ? undefined : explainedCandidate?.actions[sampleAction];
  const invalidPolicies = validation ? policies.filter((policy) => validation.diagnostics[policy]?.valid === false) : [];
  const linkedAction = incoming && source === "custom" && custom === incoming.recording ? incoming.action : undefined;
  const forecastWork = busy === "forecast" || busy === "forecast-calibration" || busy === "validate";
  const runStatus = busy && <div className="lab-controls">
    <div role="status" className="lab-progress">
      <Progress aria-label="Прогресс серии" value={finishing ? progress.total : progress.done} max={progress.total} />
      {finishing ? "Результат готов" : cancelling ? "Отмена после текущего блока" : progress.phase}
    </div>
    {busy !== "forecast" && !finishing && <Button variant="outline" disabled={cancelling} onClick={() => {
      if (!worker.current) return;
      setCancelling(true);
      worker.current.postMessage({ type: "cancel" } satisfies Request);
    }}>Отменить серию</Button>}
  </div>;

  return <main className="lab-page">
    <header className="lab-page-head">
      <div><h1>Исследование</h1><p data-explanation>Две архитектуры отбора и проверки равенства на одной записи</p></div>
      <FileInput aria-label="Импорт серии" accept=".json,application/json" disabled={!!busy}
        onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file, "series"); event.target.value = ""; }}>Импорт серии</FileInput>
    </header>

    <section className="lab-card">
      <h2>Замер записи</h2>
      {source === "custom" && custom && <p className="lab-configuration">
        {custom.name} · {dataLabel(custom)} · Действий: {custom.steps.length}
      </p>}
      <p>{comparison === "architecture" ? comparisonQuestions[question].title : "Сравнение политик одного графа"}
        {" · "}{engineLabels[engine]}
        {linkedAction !== undefined && comparison === "architecture" && ` · На полотне: действие №${linkedAction + 1}`}</p>
      <fieldset className="lab-controls research-config" disabled={!!busy}>
        <label>Запись<Select aria-label="Запись" value={source} onValueChange={(value) => setSource(value as Source)}>
          {Object.entries(profileLabels).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}
          <SelectItem value="demo">Разбор по шагам</SelectItem>{custom && <SelectItem value="custom">{custom.name}</SelectItem>}
        </Select></label>
        {comparison === "architecture" && <label>Вопрос<Select aria-label="Вопрос сравнения" value={question}
          onValueChange={(value) => setQuestion(value as ComparisonQuestion)}>
          {comparisonQuestionIds.map((id) => <SelectItem key={id} value={id}>{comparisonQuestions[id].title}</SelectItem>)}
        </Select></label>}
      </fieldset>
      <div className="lab-controls">
        <Button disabled={!!busy} onClick={() => start("pilot")}>Запустить пилот</Button>
      </div>
      {!forecastWork && runStatus}
      {error && <p role="alert" className="lab-error">{error}</p>}
      {!busy && !selected && <p data-explanation className="lab-footnote">Пилот выполняет 5 парных повторов на свежих графах в браузерном воркере.</p>}
      <Accordion type="single" collapsible className="lab-details">
        <AccordionItem value="settings">
          <AccordionTrigger>Настройки и расширенная серия</AccordionTrigger>
          <AccordionContent className="lab-detail-body">
            <fieldset className="lab-controls research-config" disabled={!!busy}>
              <label>Эксперимент<Select aria-label="Эксперимент" value={comparison} onValueChange={(value) => setComparison(value as typeof comparison)}>
                <SelectItem value="policies">Политики одного графа</SelectItem><SelectItem value="architecture">Архитектуры A и B</SelectItem>
              </Select></label>
              {source !== "custom" && source !== "demo" && <>
                <label>Сотрудников<Select aria-label="Сотрудников" value={String(size)} onValueChange={(value) => setSize(Number(value) as Size)}>
                  {sizes.map((item) => <SelectItem key={item} value={String(item)}>{item}</SelectItem>)}
                </Select></label>
                <label>Seed<Input className="w-24" type="number" min="0" step="1" value={seed} onChange={(event) => setSeed(event.target.value)} /></label>
              </>}
              <label>Движок<Select aria-label="Движок" value={engine} onValueChange={(value) => setEngine(value as Engine)}>
                {engines.map((entry) => <SelectItem key={entry} value={entry}>{engineLabels[entry]}</SelectItem>)}
              </Select></label>
              <label>Граф для политик и прогноза<Select aria-label="Граф для политик и прогноза" value={graph} onValueChange={(value) => setGraph(value as GraphVariant)}>
                {graphVariants.map((item) => <SelectItem key={item} value={item}>{item} · {graphLabels[item]}</SelectItem>)}
              </Select></label>
              <label>Порог, мс на запись<Input className="w-24" inputMode="decimal" value={threshold} onChange={(event) => setThreshold(event.target.value)} /></label>
              <FileInput aria-label="Импорт записи для исследования" accept=".json,application/json" disabled={!!busy}
                onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file, "source"); event.target.value = ""; }}>Импорт записи</FileInput>
            </fieldset>
            <Button variant="outline" disabled={!!busy} onClick={() => start("extended")}>Запустить расширенную серию</Button>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </section>

    {selectedEntry && selected && <>
      <label className="series-picker">Показанная серия<Select aria-label="Показанная серия" value={String(selectedIndex)}
        onValueChange={(value) => { selectRunResult.current = false; setSelectedEntry(reports[Number(value)]); }}>
        {reports.map(({ report, inspection }, index) => <SelectItem key={index} value={String(index)}>
          {index + 1}. {report.recording.name} · {inspection ? comparisonQuestions[inspection.question].title
            : "comparison" in report ? "Архитектуры" : "Граф " + report.graph} · {engineLabels[report.engine]} · {report.created.slice(11, 19)}
        </SelectItem>)}
      </Select></label>
      {"comparison" in selected ? <ArchitectureResults key={selectedIndex} report={selected}
        inspection={selectedEntry.inspection} onInspect={openInspection} /> : <>
        <SeriesResults report={selected} onInspect={(report, policy) => {
          if (report.version !== engineVersions[report.engine]) setError("Для восстановления трассы нужна версия движка из паспорта серии.");
          else inspect(report.recording, report.engine, report.graph, policy);
        }} />
        <EffectChart reports={reports.flatMap(({ report }) => "comparison" in report ? [] : [report])} selected={selected} />
      </>}
    </>}

    <TransferConditions data={() => recording().data} engine={engine} graph={graph} onInspect={openInspection} />

    <section className="lab-card forecast-card">
      <div className="lab-section-head">
        <h2>Прогноз и проверка</h2>
        <Button disabled={!!busy} onClick={() => start("forecast")}>Получить прогноз</Button>
      </div>
      {forecastWork && runStatus}
      {forecastError && <p role="alert" className="lab-error">{forecastError}</p>}
      {!forecast && <p data-explanation>Сначала зафиксируйте выбор на калибровочной записи. Проверочная запись будет доступна после прогноза.</p>}
      {forecast && <>
        <p className="forecast-choice"><strong>{policyLabels[forecast.rules.model]}</strong> · {engineLabels[forecast.engine]} · граф {forecast.graph} · {graphLabels[forecast.graph]} · {forecast.recording.name} · {dataLabel(forecast.recording)} · порог {ms(forecast.threshold)} мс</p>
        <p>{estimate ? `Прогноз для калибровочной записи: пропущено выполнений — ${estimate.actions.reduce((sum, action) =>
          sum + action.omitted.length, 0)}, экономия — ${ms(estimate.score)} мс.` : "Оценки кандидатов не превысили практический порог."}</p>
        <div className="lab-table-scroll"><table className="lab-table">
          <thead><tr><th>Кандидат</th><th>Совпало / проверено</th><th>Потомки</th><th>Цена проверок, мс</th><th>Экономия, мс</th></tr></thead>
          <tbody>{forecast.estimates.map((item) => <tr key={item.policy}><th>{policyLabels[item.policy]}</th>
            <td>{item.matches} / {item.checks}</td><td>{item.descendants}</td>
            <td>{ms(item.actions.reduce((sum, action) => sum + action.compareMs, 0))}</td><td>{ms(item.score)}</td></tr>)}</tbody>
        </table></div>
        {explanation && explainedCandidate && <p>«{policyLabels[explainedCandidate.policy]}» · действие {explanation.action + 1} · {describeAction(forecast.recording.steps[explanation.action].action)}.
          {" "}{explanation.equal === null ? "Проверка не оценивалась." : explanation.equal ? "Результат совпал." : "Результат изменился."}
          {" "}{explanation.omitted.length ? "Можно пропустить: " + explanation.omitted.map((node) => labels[node]).join(", ") + "." : "Пропущенных функций модель не ожидает."}
          {" "}Оценка проверки {ms(explanation.compareMs)} мс.</p>}
        {other && <p>{engineLabels[other.engine]} предложил «{policyLabels[other.rules.model]}». {other.rules.model === forecast.rules.model ? "Рекомендации совпали." : "Рекомендации различаются."}</p>}
        <p data-explanation className="lab-footnote">Оценка приближённая. Она использует только выполненные функции и изменения их аргументов, без затрат на обход зависимостей, кеши движка и аллокации обёрток.</p>
        <Accordion type="single" collapsible className="lab-details">
          <AccordionItem value="calibration">
            <AccordionTrigger>Правила выбора и калибровочный замер</AccordionTrigger>
            <AccordionContent className="lab-detail-body">
              <p>Профилирование {ms(forecast.profilingMs)} мс · калибровка стоимости функций {ms(forecast.calibrationMs)} мс.
                {" "}Для правила по потомкам время считается при готовом графе.</p>
              <div className="lab-table-scroll"><table className="lab-table">
                <thead><tr><th>Правило</th><th>Рекомендация</th><th>Время получения, мс</th></tr></thead>
                <tbody>{forecastRules.map((rule) => <tr key={rule}>
                  <th scope="row">{validationRuleLabels[rule]}</th>
                  <td>{policyLabels[forecast.rules[rule]]}</td>
                  <td>{ms(forecast.recommendationMs[rule])}</td>
                </tr>)}
                  {calibration?.choice && <tr>
                    <th scope="row">{validationRuleLabels.calibration}</th>
                    <td>{policyLabels[calibration.choice.policy]}</td>
                    <td>{ms(calibration.choice.recommendationMs)}</td>
                  </tr>}
                </tbody>
              </table></div>
              <p className="lab-footnote">{calibrationChoiceRule}</p>
              {calibration && !calibration.choice && <p className="lab-footnote">Нет рекомендации по замеру: нужна завершённая серия, прошедшая эталон по всем политикам.</p>}
              <Button variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal py-1.5 text-left"
                disabled={!!busy} onClick={() => start("forecast-calibration")}>Замерить политики на калибровочной записи</Button>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
        <div className="lab-controls">
          <Button variant="outline" onClick={() => inspect(forecast.recording, forecast.engine, forecast.graph, explainedCandidate?.policy ?? forecast.rules.model, sampleAction)}>Разобрать прогноз на полотне</Button>
          <Button variant="outline" onClick={() => downloadJson("employee-forecast.json", calibration ? {
            ...forecast, calibration: calibration.report, calibrationChoice: calibration.choice, calibrationRule: calibrationChoiceRule,
          } : forecast)}>Скачать прогноз</Button>
        </div>
        <div className="validation-controls">
          <div className="lab-controls">
            {forecast.recording.data.kind === "generated" && <label>Проверочный профиль
              <Select aria-label="Проверочный профиль" value={validationProfile} disabled={!!holdout || !!busy} onValueChange={(value) => setValidationProfile(value as typeof validationProfile)}>
                <SelectItem value="same">{forecast.recording.profile === "custom" ? "Смешанная работа" : "Другая запись того же профиля"}</SelectItem>
                {Object.entries(profileLabels).map(([key, name]) => <SelectItem key={key} value={key}>{name} · перенос профиля</SelectItem>)}
              </Select>
            </label>}
            <FileInput aria-label="Импорт проверочной записи" accept=".json,application/json" disabled={!!busy}
              onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file, "validation"); event.target.value = ""; }}>{holdout?.name || "Импорт проверочной записи"}</FileInput>
            {holdout && <Button variant="outline" disabled={!!busy} onClick={() => setHoldout(undefined)}>Использовать пресет</Button>}
          </div>
          <div className="lab-controls validation-actions">
            <div className="lab-checkbox">
              <Checkbox id={validationExtendedId} checked={validationExtended} disabled={!!busy}
                onCheckedChange={(checked) => setValidationExtended(checked === true)} />
              <label htmlFor={validationExtendedId}>Расширенная проверка</label>
            </div>
            <Button disabled={!!busy} onClick={() => start("validate")}>Проверить прогноз</Button>
          </div>
        </div>
        {validation && <div className="forecast-validation">
          <h3>Проверочная запись · {validation.recording.name} · Действий: {validation.recording.steps.length}</h3>
          <p>Граф {validation.graph}. {validation.status === "partial" && "Серия прервана. "}
            {interpretation?.measured && "Минимальная наблюдавшаяся медиана среди прошедших эталон — «" + policyLabels[interpretation.measured] + "»."}</p>
          {invalidPolicies.length > 0 && <p className="lab-error">Эталон не прошли: {invalidPolicies.map((policy) => policyLabels[policy]).join(", ")}.</p>}
          {interpretation && <div className="lab-table-scroll"><table className="lab-table">
            <thead><tr><th>Правило</th><th>Зафиксированный выбор</th><th>Функций выполнилось</th><th>База − выбор, мс на запись</th><th>Цена выбора, мс на запись</th></tr></thead>
            <tbody>{interpretation.rules.map((item) => <tr key={item.rule}>
              <th scope="row">{validationRuleLabels[item.rule]}</th><td>{policyLabels[item.policy]}</td>
              <td>{item.executions ?? "—"}</td>
              <td>{ms(item.saving.median)}
                {item.saving.interval && <small className="lab-subline">95% [{ms(item.saving.interval[0])}; {ms(item.saving.interval[1])}]</small>}
                <small className="lab-subline">{outcomeLabel(item.saving)}</small>
              </td>
              <td>{item.cost ? <>
                {ms(item.cost.median)}
                {item.cost.interval && <small className="lab-subline">95% [{ms(item.cost.interval[0])}; {ms(item.cost.interval[1])}]</small>}
                <small className="lab-subline">{item.cost.outcome === "faster" ? "Выбор дороже" :
                  item.cost.outcome === "slower" ? "Выбор дешевле по парным разницам" : outcomeLabel(item.cost)}</small>
              </> : "Нет ориентира для сравнения"}</td>
            </tr>)}</tbody>
          </table></div>}
          <p data-explanation className="lab-footnote">Цена — медиана парных разниц «выбранная политика минус политика с минимальной наблюдавшейся медианой». Короткий пилот служит описательным ориентиром.</p>
          {observation && <p>Действие {observation.action + 1} · {describeAction(validation.recording.steps[observation.action].action)}.
            {" "}{observation.summary ? "Сводка запрошена." : "Сводка закрыта."}
            {" "}Пропущено функций: {observation.omitted.map((node) => labels[node]).join(", ") || "нет"}.
            {" "}Добавлено: {observation.added.map((node) => labels[node]).join(", ") || "нет"}.</p>}
          <Button variant="outline" disabled={!validation.diagnostics[forecast.rules.model]?.valid}
            onClick={() => inspect(validation.recording, validation.engine, validation.graph, forecast.rules.model, observation?.action)}>Разобрать проверку на полотне</Button>
        </div>}
      </>}
    </section>
  </main>;
}
