import { useEffect, useRef, useState } from "react";
import { MarkerType } from "@xyflow/react";
import type { Edge, Viewport } from "@xyflow/react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import { executionDelta } from "../employees/diagnose.ts";
import { engineLabels, graphLabels, labels, policyLabels } from "../employees/engine.ts";
import type { DependencyGraph, Event, Frame, Node, NodeId } from "../employees/engine.ts";
import { EmployeeComparison } from "./EmployeeComparison.tsx";
import { FlowCanvas } from "./Graph.tsx";
import type { EmployeeDataNode } from "./Graph.tsx";
import { employeeReadingGraph } from "./employee-reading.ts";
import { comparisonQuestionIds, comparisonQuestions, explainArchitecture, inspectQuestion, inspectionTitle } from "./employee-inspection.ts";
import type { ComparisonQuestion, Inspection, ResearchSource } from "./employee-inspection.ts";
import {
  actionTitle, graphValue, nodeEvidence, nodeReason, outputDetails, outputStatus, plainEvent, plainLabels,
  savedNodeValues, screenOutputs,
} from "./employee-explanation.ts";

// Строки идут от входов к выходам. Пустые места, включая activeDepartments в A, сохраняют координаты.
const layout: NodeId[][] = [
  ["directory", "departments", "phones"],
  ["query", "filter", "sort"],
  ["page", "activeDepartments", "pageSize"],
  ["filtered"],
  ["sorted", "pagination", "summary"],
  ["pageIds"],
  ["rows"],
];
const readingViewport: Viewport = { x: 46, y: 22, zoom: 0.9 };
const format = (value: unknown) => JSON.stringify(value);

function message(event: Event): string {
  switch (event.kind) {
    case "request": return "Запрос выхода · " + labels[event.node];
    case "read": return "Явное чтение · " + labels[event.node] + " #" + event.id;
    case "execute": return "Выполнена функция · " + labels[event.node];
    case "compare": return "Проверка · " + labels[event.node] + " · " + event.reason + " · просмотрено " + event.inspected;
  }
}

function dependencyGraph(
  graph: DependencyGraph, frame: Frame, focused: boolean, selected: NodeId | null, onSelect: (node: NodeId) => void,
) {
  const dependencies = Object.entries(graph);
  const present = new Set<NodeId>(dependencies.flatMap(([node, inputs]) => [node as Node, ...inputs]));
  const used = new Set<string>();
  for (const event of frame.events) {
    if (event.kind === "read" && event.from !== "screen") used.add(`${event.node}-${event.from}`);
  }
  const executed = new Set<NodeId>(frame.evaluations.map(({ node }) => node));
  const edges: Edge[] = dependencies.flatMap(([target, inputs]) => inputs.map((source) => {
    const id = `${source}-${target}`;
    const read = used.has(id);
    const ready = read && Object.hasOwn(graph, source) && !executed.has(source);
    const color = read
      ? "color-mix(in oklch, var(--primary) 65%, var(--foreground))"
      : focused ? "color-mix(in oklch, var(--muted-foreground) 34%, var(--background))" : "var(--muted-foreground)";
    return {
      id, source, target, zIndex: read ? 1 : 0, focusable: false,
      markerEnd: { type: MarkerType.ArrowClosed, color },
      style: { stroke: color, strokeWidth: read ? (selected === source || selected === target ? 3 : 2) : 1,
        strokeDasharray: ready ? "5 4" : undefined },
    };
  }));
  const nodes = layout.flatMap((lane, row) => lane.flatMap<EmployeeDataNode>((node, column) => {
    if (!present.has(node)) return [];
    const evidence = nodeEvidence(frame, node, Object.hasOwn(graph, node));
    const ran = evidence.evaluations.length > 0;
    return {
      id: node, type: "employee-data", zIndex: 2, focusable: false,
      position: { x: (lane.length === 1 ? 1 : column) * 186, y: row * 90 },
      data: {
        title: plainLabels[node], compact: true, status: evidence.status,
        quiet: focused && !ran && !evidence.requested && !evidence.read && selected !== node,
        calculated: ran, selected: selected === node, onSelect: () => onSelect(node),
        detailsId: "employee-node-detail",
      },
    };
  }));
  return { nodes, edges };
}

function NodeDetails({ node, graph, frame, history }: {
  node: NodeId; graph: DependencyGraph; frame: Frame; history: readonly Frame[];
}) {
  const computed = Object.hasOwn(graph, node);
  const evidence = nodeEvidence(frame, node, computed);
  const output = screenOutputs.find((item) => item === node);
  const earlier = savedNodeValues(history);
  const execution = savedNodeValues([frame]);
  const previous = history.at(-1);
  const before = output ? previous?.result[output] : earlier.get(node as Node);
  const after = output ? frame.result[output] : execution.has(node as Node) ? execution.get(node as Node) : before;
  const beforeText = graphValue(node, before, frame);
  const afterText = graphValue(node, after, frame);
  const lastKnown = !output && !execution.has(node as Node) && afterText && !evidence.read;
  return <>
    <h3>{plainLabels[node]}</h3>
    <p><strong>{evidence.status}</strong>{computed && ` · выполнений за действие: ${evidence.evaluations.length}`}</p>
    <p>{nodeReason(evidence, earlier.has(node as Node))}</p>
    <dl className="employee-node-values">
      <div><dt>До</dt><dd>{beforeText ?? (output && previous ? "Экран не запрашивал" : "Значение не записано")}</dd></div>
      <div><dt>После</dt><dd>{lastKnown ? `Последнее записанное: ${afterText}`
        : afterText ?? (output && !evidence.requested ? "Экран не запрашивал" : "Значение не записано")}</dd></div>
    </dl>
  </>;
}

export function EmployeeGraph({ inspection, index, theme, embedded, onAction, onBack, onResearch }: {
  inspection: Inspection; index: number; theme: "light" | "dark";
  embedded: boolean;
  onAction: (index: number) => void; onBack: () => void;
  onResearch: (source: ResearchSource) => void;
}) {
  const [mode, setMode] = useState<"focus" | "dependencies" | "reading">("focus");
  const [error, setError] = useState("");
  const [comparisonOpen, setComparisonOpen] = useState(inspection.question !== undefined);
  const [comparison, setComparison] = useState(inspection.question ? inspection : undefined);
  const [readingStep, setReadingStep] = useState<{ action: number; event: number }>();
  const [showBase, setShowBase] = useState(false);
  const [selectedDependency, setSelectedDependency] = useState<NodeId | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const nodePanel = useRef<HTMLDivElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const [traceIndex, setTraceIndex] = useState(0);
  const traces = comparison ? [comparison, ...(comparison.alternatives ?? [])]
    : [inspection, ...(inspection.question ? [] : inspection.alternatives ?? [])];
  const question = comparison?.question;
  const candidate = question ? traces[1]?.primary[index] : undefined;
  const active = traces[traceIndex] ?? inspection;
  const viewport = useRef<Viewport | null>(null);
  const frame = active.primary[index];
  const reference = traces.find(({ title }) => title === "A0") ?? inspection;
  const base = !comparison ? inspection.compare?.[index] ?? (active !== reference ? reference.primary[index] : undefined) : undefined;
  const current = showBase && base ? base : frame;
  const diff = base ? executionDelta(base, frame) : undefined;
  const currentFrames = showBase && inspection.compare ? inspection.compare : active.primary;
  const initial = showBase && inspection.compare ? inspection.baseInitial : active.initial;
  const history = initial ? [initial, ...currentFrames.slice(0, index)] : currentFrames.slice(0, index);
  const previous = history.at(-1);
  const step = readingStep?.action === index ? readingStep.event : null;
  const selectedEvent = step === null ? undefined : current.events[step];
  const reading = mode === "reading";
  const data = reading ? employeeReadingGraph(active.graph, current, history, step) :
    dependencyGraph(active.graph, current, mode === "focus", selectedDependency, selectNode);
  const selected = !reading && selectedDependency && data.nodes.some(({ id }) => id === selectedDependency)
    ? selectedDependency : null;
  const total = currentFrames.reduce((sum, item) => sum + item.evaluations.length, 0);
  const title = actionTitle(current, previous);
  const Container = embedded ? "section" : "main";

  function setStep(event: number | null) {
    setReadingStep(event === null ? undefined : { action: index, event });
  }

  function selectNode(node: NodeId) {
    if (node !== selectedDependency) nodePanel.current?.scrollIntoView({ block: "nearest" });
    setSelectedDependency(node === selectedDependency ? null : node);
  }

  function selectExecution(position: number) {
    if (traceIndex === position) return;
    setStep(null);
    setShowBase(false);
    setTraceIndex(position);
  }

  function compareAction(next: ComparisonQuestion) {
    if (next === question) return;
    try {
      const pair = inspectQuestion(inspection.recording, inspection.engine, next, inspection.back, index);
      setComparison(pair);
      setShowBase(false);
      setStep(null);
      if (!question) setTraceIndex(0);
      setError("");
    } catch (issue) {
      setError(`Не удалось сравнить исполнения. ${comparisonQuestions[next].title} ${(issue as Error).message}`);
    }
  }

  function toggleComparison() {
    if (comparisonOpen) {
      setComparison(undefined);
      setTraceIndex(0);
      setStep(null);
      setError("");
    }
    setComparisonOpen(!comparisonOpen);
  }

  function modeChange(next: typeof mode) {
    if ((next === "reading") !== reading) {
      viewport.current = next === "reading" ? readingViewport : null;
      setStep(null);
    }
    setMode(next);
  }

  return <Container className="lab-page employee-graph-page" aria-labelledby="current-action">
    <header className="lab-card employee-action">
      <div className="lab-page-head">
        <div>
          <h1 id="current-action" ref={heading} tabIndex={-1}>{title}</h1>
          <p>Действие {index + 1} из {currentFrames.length} · {inspection.recording.name}</p>
        </div>
        <Button variant="outline" onClick={onBack}>{inspection.back === "research" ? "К исследованию" : "Закрыть разбор"}</Button>
      </div>
      <div className="lab-controls">
        <label className="series-picker">Действие<Select aria-label="Действие" value={String(index)}
          onValueChange={(value) => onAction(Number(value))}>
          {active.primary.map((item, i) => <SelectItem value={String(i)} key={i}>{i + 1} · {actionTitle(item, active.primary[i - 1] ?? active.initial)}</SelectItem>)}
        </Select></label>
      </div>
      <div className="employee-output-cards">
        {screenOutputs.map((output) => <article key={output} aria-label={plainLabels[output]}>
          <h3>{plainLabels[output]}</h3>
          <strong>{outputStatus(current, previous, output)}</strong>
          <p>{outputDetails(current, previous, output)}</p>
        </article>)}
      </div>
      <div className="lab-controls">
        {inspection.back === "employees" && !!inspection.recording.steps[index] &&
          <Button variant="outline" aria-expanded={comparisonOpen} aria-controls="employee-comparison" onClick={toggleComparison}>
            {comparisonOpen ? "Скрыть сравнение" : "Сравнить варианты"}
          </Button>}
      </div>
    </header>
    {comparisonOpen && <section id="employee-comparison" className="lab-card employee-trace-comparison" aria-label="Сравнение исполнений">
      <h2 id="employee-comparison-question">Вопрос сравнения</h2>
      <div className="employee-comparison-questions" role="group" aria-labelledby="employee-comparison-question">
        {comparisonQuestionIds.map((id) => <Button key={id} variant="outline"
          className="h-auto min-h-9 max-w-full whitespace-normal py-1.5 text-left aria-pressed:border-primary aria-pressed:bg-muted aria-pressed:font-semibold"
          aria-pressed={id === question}
          onClick={() => compareAction(id)}>{comparisonQuestions[id].title}</Button>)}
      </div>
      {error && <p role="alert" className="lab-error">{error}</p>}
      {question && candidate && <>
        <EmployeeComparison question={question} baseline={traces[0].primary[index]} candidate={candidate}
          active={traceIndex} onSelect={selectExecution} />
        {inspection.back === "employees" && <Button onClick={() => onResearch({ recording: inspection.recording, action: index, question })}>
          Замерить запись
        </Button>}
      </>}
    </section>}
    {!question && traces.length > 1 && <section className="lab-card employee-trace-comparison">
      <h2>Как выполнили действие {index + 1}</h2>
      <div className="employee-variant-options" role="group" aria-label="Вариант выполнения">
        {traces.map((trace, position) => {
          const explanation = explainArchitecture(trace.title ?? "");
          return <Button key={trace.title} variant="outline"
            className="h-auto min-h-11 min-w-0 flex-col items-start justify-start gap-1 rounded-xl px-3 py-2.5 text-left whitespace-normal aria-pressed:border-primary aria-pressed:bg-muted"
            aria-pressed={position === traceIndex} onClick={() => selectExecution(position)}>
            <strong>{inspectionTitle(trace.title ?? "")}</strong>
            {explanation && <span data-explanation className="text-xs font-normal text-muted-foreground">{explanation}</span>}
          </Button>;
        })}
      </div>
      <Accordion type="single" collapsible className="lab-details">
        <AccordionItem value="executions">
          <AccordionTrigger>Подробная таблица выполнений</AccordionTrigger>
          <AccordionContent className="lab-detail-body">
            <div className="lab-table-scroll"><table className="lab-table results-table">
              <thead><tr><th>Исполнение</th><th>Запрошено</th><th>Отбор</th><th>Сортировка</th><th>Сравнение ID отбора</th><th>Сводка</th></tr></thead>
              <tbody>{traces.map((trace) => {
                const frame = trace.primary[index];
                const executed = (node: NodeId) => frame.evaluations.some((entry) => entry.node === node);
                const comparison = frame.events.find((event) => event.kind === "compare" && event.node === "filtered");
                return <tr key={trace.title}>
                  <th scope="row">{trace.title}</th>
                  <td>{frame.events.flatMap((event) => event.kind === "request" ? [labels[event.node]] : []).join(", ")}</td>
                  <td>{executed("filtered") ? "Выполнился" : "Пропущен"}</td>
                  <td>{executed("sorted") ? "Выполнилась" : "Пропущена"}</td>
                  <td>{comparison?.kind === "compare" ? comparison.equal ? "Прежний результат" : "Результат изменился" : "Не выполнялось"}</td>
                  <td>{!frame.step.outputs.includes("summary") ? "Не запрошена" : executed("summary") ? "Пересчитана" : "Из кеша"}
                    {frame.result.summary && <small className="lab-subline">
                      {frame.result.summary.map(([department, count]) => department + " " + count).join(", ") || "Пустая"}
                    </small>}
                  </td>
                </tr>;
              })}</tbody>
            </table></div>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </section>}
    <section className="lab-card employee-flow">
      <div className="lab-controls employee-flow-toolbar">
        <div className="lab-controls" role="group" aria-label="Вид полотна">
          <Button variant={mode === "focus" ? "default" : "outline"} aria-pressed={mode === "focus"} onClick={() => modeChange("focus")}>Что понадобилось</Button>
          <Button variant={mode === "dependencies" ? "default" : "outline"} aria-pressed={mode === "dependencies"} onClick={() => modeChange("dependencies")}>Все зависимости</Button>
          <Button variant={mode === "reading" ? "default" : "outline"} aria-pressed={mode === "reading"} onClick={() => modeChange("reading")}>Порядок чтения</Button>
        </div>
        {!comparison && inspection.compare && <Button variant="outline" aria-pressed={showBase} onClick={() => { setShowBase(!showBase); setStep(null); }}>Базовая трасса</Button>}
      </div>
      {reading ? <p className="employee-flow-caption employee-dependency-legend">
        <span>Запрос → вложенное чтение</span>
        <span><i aria-hidden="true" className="employee-edge-key employee-edge-key-dashed" />Взяли готовое</span>
        <span><i aria-hidden="true" className="employee-edge-key employee-edge-key-dotted" />Проверка зависимости</span>
      </p> : <p className="employee-flow-caption employee-dependency-legend">
        <strong>Вход → результат</strong>
        <span><i aria-hidden="true" className="employee-edge-key" />Записано чтение</span>
        <span><i aria-hidden="true" className="employee-edge-key employee-edge-key-dashed" />Прочитали готовый результат</span>
        <span><i aria-hidden="true" className="employee-edge-key employee-edge-key-quiet" />В трассе нет чтения по связи</span>
      </p>}
      <FlowCanvas key={reading ? "reading" : "dependencies"} {...data} viewport={viewport} theme={theme}
        reading={reading} fitOnResize={false} />
      {!reading && <div id="employee-node-detail" ref={nodePanel} className="employee-flow-toolbar employee-node-detail" aria-live="polite">
        {selected ? <NodeDetails node={selected} graph={active.graph} frame={current} history={history} />
          : <p className="lab-footnote">Выберите узел, чтобы увидеть его значения и причину выполнения или пропуска.</p>}
      </div>}
      {reading && <div className="lab-controls employee-flow-toolbar">
        <Button variant="outline" disabled={step === null} onClick={() => setStep(step !== null && step > 0 ? step - 1 : null)}>Предыдущее событие</Button>
        <Button variant="outline" disabled={!current.events.length || step === current.events.length - 1}
          onClick={() => setStep(step === null ? 0 : step + 1)}>Следующее событие</Button>
        <Button variant="outline" onClick={() => setStep(null)}>Все события</Button>
        {step !== null && <span>Событие {step + 1} из {current.events.length}</span>}
      </div>}
      {reading && selectedEvent && <div className="employee-flow-toolbar employee-step-details">
        <p>{plainEvent(selectedEvent)}</p>
        <Accordion key={step} type="single" collapsible>
          <AccordionItem value="event">
            <AccordionTrigger>Технические данные события</AccordionTrigger>
            <AccordionContent className="lab-detail-body">
              <p>{message(selectedEvent)}</p>
              <pre>{JSON.stringify(selectedEvent, null, 2)}</pre>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </div>}
    </section>
    <section className="lab-card employee-result">
      <h2>Подробности действия</h2>
      <p data-testid="employee-counts">{current.evaluations.length} выполнений за действие · {total} за прогон · {current.events.length} событий</p>
      {diff && <p>Пропущено: {diff.omitted.map((node) => labels[node]).join(", ") || "нет"} · Добавилось: {diff.added.map((node) => labels[node]).join(", ") || "нет"}</p>}
      <Accordion type="multiple" className="lab-details">
        <AccordionItem value="outputs">
          <AccordionTrigger>Значения выходов</AccordionTrigger>
          <AccordionContent className="lab-detail-body">
            <p>ID страницы: [{current.result.rows.map(({ id }) => id).join(", ")}]</p>
            <pre>{JSON.stringify(current.result, null, 2)}</pre>
            {base && !showBase && <><h3>Базовые значения</h3><pre>{JSON.stringify(base.result, null, 2)}</pre></>}
          </AccordionContent>
        </AccordionItem>
        <AccordionItem value="events">
          <AccordionTrigger>Все события действия</AccordionTrigger>
          <AccordionContent>
            <Accordion type="multiple" className="employee-events">
              {current.events.map((event, i) => <AccordionItem key={i} value={String(i)}>
                <AccordionTrigger>{i + 1}. {plainEvent(event)}</AccordionTrigger>
                <AccordionContent className="lab-detail-body">
                  <p>{message(event)}{event.kind === "execute" && " · " + format(event.value)}
                    {event.kind === "compare" && event.equal && " · возвращён прежний результат"}</p>
                  <pre>{JSON.stringify(event, null, 2)}</pre>
                </AccordionContent>
              </AccordionItem>)}
            </Accordion>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
      <p className="lab-footnote">{engineLabels[inspection.engine]} · {active.title ? inspectionTitle(active.title) : `граф ${active.variant ?? "A"} · ${graphLabels[active.variant ?? "A"]} · ${policyLabels[showBase ? "baseline" : active.policy]}`}</p>
    </section>
  </Container>;
}
