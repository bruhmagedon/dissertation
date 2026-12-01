import { useEffect, useRef } from "react";
import type { MutableRefObject } from "react";
import { ChevronDown, ChevronUp, Crosshair, ListTree, Network, Rows3 } from "lucide-react";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  Controls,
  ControlButton,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  useReactFlow,
  useStore,
} from "@xyflow/react";
import type { Edge, EdgeProps, Node, NodeProps, Viewport } from "@xyflow/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { formatDisplayValue as formatValue } from "./formatForDisplay.ts";
import type { ComputedNode, NodeId, Snapshot, Value } from "../experiment.ts";
import {
  computationCount,
  nodeLabels,
  operationTraces,
  operationSteps,
  requestCount,
  traceFrame,
} from "../trace.ts";
import type { OperationTrace } from "../trace.ts";

const formulas = {
  threshold: "минимальная продажа",
  filtered: "продажа ≥ порог",
  sum: "sum(выборка)",
  count: "length(выборка)",
  average: "сумма / количество",
};
type GraphNode = Node<
  { title: string; formula: string; value: Value | undefined; calls?: number; delta?: number; ready?: boolean },
  "experiment"
>;
export type ReadingCardNode = Node<
  {
    node: string;
    title: string;
    order: number;
    value?: string;
    status: string;
    executions?: number;
    requestId?: number;
    kind: "request" | "validation" | "write";
    active: boolean;
    activeEvent?: string;
  },
  "tree"
>;
export type ReadingCardEdge = Edge<{ ready: boolean; active: boolean; validation?: boolean; requestId?: number; showLabels?: boolean }, "tree-edge">;

function ExperimentNode({ id, data }: NodeProps<GraphNode>) {
  return (
    <div className={`graph-node ${id === "average" ? "graph-node-result" : ""}`}>
      {id !== "threshold" && <Handle type="target" position={Position.Left} />}
      <div className="node-heading">
        <strong>{data.title}</strong>
        <Hint text="Сущность @preact/signals-core"><Badge variant="outline" tabIndex={0}>
          {id === "threshold" ? "signal" : "computed"}
        </Badge></Hint>
      </div>
      <div className="node-value">{formatValue(data.value)}</div>
      <div className="node-formula">{data.formula}</div>
      {data.calls !== undefined && (
        <div className="node-counter" data-testid={`calls-${id}`}>
          ×{data.calls} всего · {data.ready ? "готовый результат" : `+${data.delta ?? 0} сейчас`}
        </div>
      )}
      {id !== "average" && <Handle type="source" position={Position.Right} />}
    </div>
  );
}

function RequestNode({ data }: NodeProps<ReadingCardNode>) {
  return (
    <div
      className={`request-card ${data.active ? "request-card-active" : ""}`}
      data-testid="request-card"
      data-request-id={data.requestId}
      data-node={data.node}
      data-kind={data.kind}
    >
      <Handle type="target" position={Position.Left} />
      <Handle type="source" position={Position.Left} />
      <div className="request-card-heading">
        <span className="request-order">{data.order}</span>
        <strong>{data.title}</strong>
        {data.requestId !== undefined && <span className="request-id">#{data.requestId}</span>}
      </div>
      {data.activeEvent && <div className="request-card-event">{data.activeEvent}</div>}
      {data.value !== undefined && <div className="request-card-result">{data.value}</div>}
      <div className="request-card-status">
        <span>{data.status}</span>
        {data.executions !== undefined && <span>+{computationCount(data.executions)}</span>}
      </div>
    </div>
  );
}

export type EmployeeDataNode = Node<{
  title: string;
  value?: string;
  status?: string;
  horizontal?: boolean;
  compact?: boolean;
  quiet?: boolean;
  calculated?: boolean;
  selected?: boolean;
  onSelect?: () => void;
  detailsId?: string;
}, "employee-data">;

function EmployeeDataCard({ data }: NodeProps<EmployeeDataNode>) {
  const content = <>
    <div className="request-card-heading"><strong>{data.title}</strong></div>
    {data.value && <div className="request-card-result">{data.value}</div>}
    {data.status && <div className="request-card-status">{data.status}</div>}
  </>;
  const className = "request-card employee-data-card" +
    (data.compact ? " employee-data-card-compact" : "") +
    (data.quiet ? " employee-data-card-quiet" : "") +
    (data.calculated || data.selected ? " request-card-active" : "");
  return <>
    <Handle type="target" position={data.horizontal ? Position.Left : Position.Top} />
    {data.onSelect
      ? <button type="button" className={className + " nodrag nopan"} aria-pressed={data.selected}
          aria-controls={data.detailsId} onClick={data.onSelect}>
          {content}
        </button>
      : <div className={className}>{content}</div>}
    <Handle type="source" position={data.horizontal ? Position.Right : Position.Bottom} />
  </>;
}

function RequestEdge(props: EdgeProps<ReadingCardEdge>) {
  // The left gutter keeps an edge to a later sibling away from intervening cards.
  const validation = props.data?.validation;
  const gutter = Math.min(props.sourceX, props.targetX) - (validation ? 50 : 24);
  const path = `M ${props.sourceX} ${props.sourceY} H ${gutter} V ${props.targetY} H ${props.targetX}`;
  return (
    <>
    <BaseEdge
      id={props.id}
      path={path}
      markerEnd={props.markerEnd}
      data-testid={`edge-${props.target}`}
      data-source={props.source}
      data-target={props.target}
      style={{
        stroke: props.data?.active ? "var(--primary)" : "var(--muted-foreground)",
        strokeWidth: props.data?.active ? 2.5 : validation ? 1 : 1.5,
        strokeDasharray: validation ? "2 6" : props.data?.ready ? "6 4" : undefined,
      }}
    />
    {props.data?.showLabels !== false && validation && <EdgeLabelRenderer><span className="ready-edge-label validation-edge-label" style={{ transform: `translate(-100%, -50%) translate(${gutter - 5}px, ${props.targetY}px)` }}>Проверка зависимости · запрос #{props.data?.requestId}</span></EdgeLabelRenderer>}
    {props.data?.showLabels !== false && props.data?.ready && <EdgeLabelRenderer><span className="ready-edge-label" style={{ transform: `translate(-100%, -50%) translate(${gutter - 5}px, ${(props.sourceY + props.targetY) / 2}px)` }}>Готовый результат</span></EdgeLabelRenderer>}
    </>
  );
}

const nodeTypes = { experiment: ExperimentNode, tree: RequestNode, "employee-data": EmployeeDataCard };
const edgeTypes = { "tree-edge": RequestEdge };
const dependencyPositions: Record<NodeId, { x: number; y: number }> = {
  threshold: { x: 0, y: 140 },
  filtered: { x: 280, y: 140 },
  sum: { x: 560, y: 0 },
  count: { x: 560, y: 280 },
  average: { x: 840, y: 140 },
};
const dependencyEdges: Edge[] = [
  ["threshold", "filtered"],
  ["filtered", "sum"],
  ["filtered", "count"],
  ["sum", "average"],
  ["count", "average"],
].map(([source, target]) => ({
  id: `${source}-${target}`,
  source,
  target,
  markerEnd: { type: MarkerType.ArrowClosed },
  type: "smoothstep",
}));

function Dependencies({ snapshot, viewport, theme, trace }: { snapshot: Snapshot; viewport: MutableRefObject<Viewport | null>; theme: "light" | "dark"; trace?: OperationTrace }) {
  const shown = trace?.after ?? snapshot;
  const nodes: GraphNode[] = (["threshold", "filtered", "sum", "count", "average"] as NodeId[]).map(
    (id) => ({
      id,
      type: "experiment",
      position: dependencyPositions[id],
      data: {
        title: nodeLabels[id],
        formula: formulas[id],
        value: id === "threshold" ? shown.threshold : shown.values[id],
        calls: id === "threshold" ? undefined : shown.calls[id],
        delta: id === "threshold" || !trace ? 0 : trace.after.calls[id] - trace.before.calls[id],
        ready: id !== "threshold" && !!trace && trace.requests.some((request) => request.node === id && request.executions === 0) && trace.after.calls[id] === trace.before.calls[id],
      },
    }),
  );
  return <FlowCanvas nodes={nodes} edges={dependencyEdges} viewport={viewport} theme={theme} />;
}

function CenterGraphButton() {
  const flow = useReactFlow();

  function centerGraph() {
    const nodes = flow.getNodes().filter((node) => !node.hidden);
    if (nodes.length === 0) return;
    const bounds = flow.getNodesBounds(nodes);
    void flow.setCenter(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, {
      zoom: flow.getZoom(),
      duration: 300,
    });
  }

  return (
    <Hint text="Центрировать граф">
      <ControlButton aria-label="Центрировать граф" onClick={centerGraph}>
        <Crosshair className="center-graph-icon" aria-hidden="true" />
      </ControlButton>
    </Hint>
  );
}

function FitOnResize({ padding }: { padding: number }) {
  const flow = useReactFlow();
  const width = useStore((state) => state.width);
  const previous = useRef(0);
  useEffect(() => {
    if (!width || width === previous.current) return;
    const changed = previous.current > 0;
    previous.current = width;
    if (!changed) return;
    const frame = requestAnimationFrame(() => { void flow.fitView({ padding }); });
    return () => cancelAnimationFrame(frame);
  }, [width, flow, padding]);
  return null;
}

function FollowReadingCard({ id }: { id: string }) {
  const flow = useReactFlow();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const x = useStore((state) => state.nodeLookup.get(id)?.position.x);
  const y = useStore((state) => state.nodeLookup.get(id)?.position.y);
  const cardWidth = useStore((state) => state.nodeLookup.get(id)?.measured.width);
  const treeWidth = useStore((state) => Math.max(0, ...state.nodes.map((node) => node.position.x)));
  const shortTreeHeight = useStore((state) => state.nodes.length <= 5 ? state.nodes.at(-1)?.position.y : undefined);
  const previousLayout = useRef({ width: 0, treeWidth: 0 });
  useEffect(() => {
    if (!width || !height || x === undefined || y === undefined || !cardWidth) return;
    const visibleWidth = x === 0 ? treeWidth + cardWidth : cardWidth;
    const fitShortTree = shortTreeHeight !== undefined && y === 0 ? (height - 40) / (shortTreeHeight + 110) : Infinity;
    const resized = previousLayout.current.width !== width || previousLayout.current.treeWidth !== treeWidth;
    previousLayout.current = { width, treeWidth };
    const zoom = Math.min(resized ? 1 : flow.getZoom(), (width - 36) / visibleWidth, fitShortTree);
    const offsetX = Math.max(18, (width - visibleWidth * zoom) / 2);
    void flow.setViewport({ x: offsetX - x * zoom, y: (y === 0 ? 22 : height * .3) - y * zoom, zoom });
  }, [flow, width, height, x, y, cardWidth, treeWidth, shortTreeHeight]);
  return null;
}

export function FlowCanvas({
  nodes,
  edges,
  reading = false,
  controls,
  followCard,
  viewport,
  theme,
  fitOnResize = true,
}: {
  theme: "light" | "dark";
  viewport: MutableRefObject<Viewport | null>;
  nodes: Node[];
  edges: Edge[];
  reading?: boolean;
  controls?: React.ReactNode;
  followCard?: string;
  fitOnResize?: boolean;
}) {
  return (
    <div
      className={`graph ${reading ? "graph-reading" : ""}`}
      aria-label={reading ? "Дерево обращений" : "Граф зависимостей"}
      data-testid="graph"
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        colorMode={theme}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultViewport={viewport.current ?? undefined}
        fitView={!followCard && viewport.current === null}
        fitViewOptions={{ padding: reading ? 0.12 : 0.18 }}
        onMove={(_, nextViewport) => { viewport.current = nextViewport; }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        minZoom={0.15}
        maxZoom={1.5}
        ariaLabelConfig={{
          "controls.zoomIn.ariaLabel": "Увеличить граф",
          "controls.zoomOut.ariaLabel": "Уменьшить граф",
          "controls.fitView.ariaLabel": "Вместить граф",
        }}
      >
        {followCard ? <FollowReadingCard id={followCard} />
          : fitOnResize && <FitOnResize padding={reading ? 0.12 : 0.18} />}
        <Background variant={BackgroundVariant.Dots} color="color-mix(in oklch, var(--muted-foreground) 45%, var(--muted))" gap={22} size={1.5} />
        <Controls showInteractive={false}>
          <CenterGraphButton />
        </Controls>
        {controls && (
          <Panel position="top-right" className="reading-panel">
            {controls}
          </Panel>
        )}
      </ReactFlow>
    </div>
  );
}

function ReadingView({ snapshot, trace, viewport, theme, activeStep, onStepChange }: { snapshot: Snapshot; trace: OperationTrace; viewport: MutableRefObject<Viewport | null>; theme: "light" | "dark"; activeStep: number | null; onStepChange: (index: number | null) => void }) {
  const steps = operationSteps(snapshot.log, trace);
  const selectedStep = activeStep === null ? -1 : steps.findIndex((item) => item.start === activeStep);
  const step = selectedStep < 0 ? null : selectedStep;
  const setStep = (next: number | null) => onStepChange(next === null ? null : steps[next].start);
  const frame = traceFrame(snapshot.log, trace, step, steps);
  const computations =
    Object.values(trace.after.calls).reduce((sum, count) => sum + count, 0) -
    Object.values(trace.before.calls).reduce((sum, count) => sum + count, 0);
  const completedComputations = Object.values(frame.delta).reduce((sum, count) => sum + count, 0);
  const root = trace.requests.find((item) => item.request?.from === "external");
  const rootCompleted = root !== undefined && root.end < frame.end;
  const current = step === null ? null : steps[step];
  const depth = new Map<string, number>();
  const nodes: ReadingCardNode[] = trace.timeline.map((item, index) => {
    const level = item.parentCardId === null ? 0 : (depth.get(item.parentCardId) ?? -1) + 1;
    depth.set(item.id, level);
    const complete = item.end < frame.end;
    const status = !complete
      ? item.kind === "validation"
        ? "Проверка зависимости · выполняется"
        : "В процессе"
      : item.kind === "validation"
        ? "Проверка зависимости · вычислилось"
        : item.node === "threshold"
          ? "Прочитали сигнал"
          : item.executions
            ? "Вычислилось"
            : "Готовое значение";
    return {
      id: item.id,
      type: "tree",
      position: { x: level * 105, y: index * 128 },
      hidden: step !== null && item.start >= frame.end,
      data: {
        node: item.node,
        title: nodeLabels[item.node],
        order: index + 1,
        requestId: item.request?.id,
        kind: item.kind,
        value: complete && item.value !== undefined ? formatValue(item.value) : "Ожидает завершения",
        status,
        executions: complete && item.node !== "threshold" ? item.executions : undefined,
        active: current?.cardId === item.id,
        activeEvent: current?.cardId !== item.id ? undefined : current.kind === "finalization"
          ? "Операция завершена · результат возвращён"
          : current.kind === "computed"
          ? `Запуск computed ${nodeLabels[current.node]} #${current.call} · запрос #${current.requestId}`
          : current.kind === "validation"
            ? "Запуск вычисления при проверке зависимости"
            : `Начало обращения #${current.requestId}`,
      },
    };
  });
  if (trace.operation.type === "write") {
    nodes.push({
      id: `write-${trace.start}`,
      type: "tree",
      position: { x: 0, y: 0 },
      data: {
        node: "threshold",
        title: "Запись порога",
        order: 1,
        kind: "write",
        value: formatValue(trace.after.threshold),
        status: `${computations} вычислений`,
        active: false,
      },
    });
  }
  const edges: ReadingCardEdge[] = trace.timeline.flatMap((item, index) =>
    item.parentCardId === null
      ? []
      : [
          {
            id: `to-${item.id}`,
            type: "tree-edge" as const,
            source: item.parentCardId,
            target: item.id,
            hidden: step !== null && item.start >= frame.end,
            markerEnd: item.kind === "validation" ? undefined : {
              type: MarkerType.ArrowClosed,
              color: current?.cardId === item.id && current.kind === "request" ? "var(--primary)" : "var(--muted-foreground)",
            },
            data: {
              validation: item.kind === "validation",
              requestId: item.validationRequestId,
              ready:
                item.end < frame.end &&
                item.kind === "request" &&
                item.node !== "threshold" &&
                item.executions === 0,
              active: current?.cardId === item.id,
            },
          },
        ],
  );
  const relevant = (["average", "sum", "count", "filtered"] as ComputedNode[]).filter(
    (node) =>
      trace.requests.some((item) => item.node === node) ||
      trace.after.calls[node] !== trace.before.calls[node],
  );
  return (
    <>
      <div className="operation-summary" data-testid="operation-summary">
        <strong>
          Операция {trace.index + 1}:{" "}
          {trace.operation.type === "write"
            ? `запись порога = ${trace.after.threshold}`
            : `чтение среднего${rootCompleted ? ` = ${formatValue(root.value)}` : ""}`}
        </strong>
        <span>
          Вычислений: {completedComputations} · Записанные чтения:{" "}
          {trace.requests.filter((item) => item.start < frame.end).length}
        </span>
        {trace.operation.type === "read" &&
          rootCompleted &&
          trace.requests.length === 1 &&
          computations === 0 && <span>Готовый результат · Новых обращений к зависимостям нет</span>}
        {relevant.length > 0 && (
          <ul className="operation-node-summary" aria-label="Сводка по узлам">
            {relevant.map((node) => {
              const requests = trace.requests.filter(
                (item) => item.node === node && item.start < frame.end,
              ).length;
              return (
                <li key={node} data-testid={`summary-${node}`}>
                  <strong>{nodeLabels[node]}</strong> · {requestCount(requests)} ·{" "}
                  {computationCount(frame.delta[node])} за операцию ·{" "}
                  {computationCount(frame.snapshot.calls[node])} с начала прогона
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <FlowCanvas
        nodes={nodes}
        edges={edges}
        viewport={viewport}
        theme={theme}
        reading
        controls={
          <>
            <div className="reading-navigation" aria-label="Просмотр операции">
              <Hint text="Назад">
                <span>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label="Назад"
                    disabled={step === null}
                    onClick={() => setStep(step === 0 ? null : step! - 1)}
                  >
                    <ChevronUp className="reading-direction-icon" aria-hidden="true" />
                  </Button>
                </span>
              </Hint>
              <Hint text={step === null ? "Операция целиком" : `Шаг ${step + 1} из ${steps.length}${current ? ` · ${nodeLabels[current.node]}${current.kind === "finalization" ? " · Операция завершена" : current.kind === "validation" ? " · Проверка зависимости" : current.kind === "computed" ? ` · computed #${current.call} · запрос #${current.requestId}` : ""}` : ""}`}>
                <span className="reading-step" tabIndex={0} data-testid="reading-step" aria-label={step === null ? "Операция целиком" : `Шаг ${step + 1} из ${steps.length}`}>
                  {step === null ? "Вся" : `${step + 1} / ${steps.length}`}
                </span>
              </Hint>
              <Hint text="Вперёд">
                <span>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    aria-label="Вперёд"
                    disabled={steps.length === 0 || step === steps.length - 1}
                    onClick={() => setStep(step === null ? 0 : step + 1)}
                  >
                    <ChevronDown className="reading-direction-icon" aria-hidden="true" />
                  </Button>
                </span>
              </Hint>
              {step !== null && (
                <Hint text="Вся операция">
                  <Button size="icon-sm" variant="ghost" aria-label="Вся операция" onClick={() => setStep(null)}>
                    <Rows3 aria-hidden="true" />
                  </Button>
                </Hint>
              )}
            </div>
            {current && (
              <span className="sr-only" data-testid="current-request">
                {step! + 1}. {nodeLabels[current.node]}
                {current.kind === "finalization" ? " · Операция завершена" : current.kind === "validation" ? " · Проверка зависимости" : current.kind === "computed" ? ` · computed #${current.call} · запрос #${current.requestId}` : ""}
              </span>
            )}
          </>
        }
      />
      <p className="sr-only">
        Сверху вниз — начала обращений и проверок. На каждом шаге показаны только события до
        выделенной строки журнала включительно. Последний шаг показывает завершение операции.
        Проверки показываются только по записанным запускам computed.
      </p>
    </>
  );
}

export function Graph({
  snapshot,
  selectedEvent,
  selectionVersion,
  theme,
  mode,
  onModeChange,
  activeStep,
  onStepChange,
}: {
  mode: "dependencies" | "reading";
  onModeChange: (mode: "dependencies" | "reading") => void;
  activeStep: number | null;
  onStepChange: (index: number | null) => void;
  theme: "light" | "dark";
  snapshot: Snapshot;
  selectedEvent: number | null;
  selectionVersion: number;
}) {
  const viewport = useRef<Viewport | null>(null);
  const traces = operationTraces(snapshot.log);
  const trace =
    selectedEvent === null
      ? traces.at(-1)
      : traces.find(
          (operation) => operation.start <= selectedEvent && selectedEvent < operation.end,
        );
  return (
    <div className="graph-surface">
      <div className="graph-toolbar" role="group" aria-label="Режим графа">
        <Hint text="Зависимости">
          <Button type="button" size="icon-sm" variant={mode === "dependencies" ? "secondary" : "ghost"}
            aria-label="Зависимости" aria-pressed={mode === "dependencies"} onClick={() => onModeChange("dependencies")}>
            <Network aria-hidden="true" />
          </Button>
        </Hint>
        <Hint text="Порядок чтения">
          <Button type="button" size="icon-sm" variant={mode === "reading" ? "secondary" : "ghost"}
            aria-label="Порядок чтения" aria-pressed={mode === "reading"} onClick={() => onModeChange("reading")}>
            <ListTree aria-hidden="true" />
          </Button>
        </Hint>
      </div>
      {mode === "dependencies" ? (
        <Dependencies key="dependencies" snapshot={snapshot} viewport={viewport} theme={theme} trace={trace} />
      ) : trace ? (
        <ReadingView key={`${trace.start}:${selectionVersion}`} snapshot={snapshot} trace={trace} viewport={viewport} theme={theme} activeStep={activeStep} onStepChange={onStepChange} />
      ) : (
        <>
          <Dependencies key="empty-reading" snapshot={snapshot} viewport={viewport} theme={theme} />
          <div className="operation-summary">Выберите операцию в журнале или прочитайте среднее.</div>
        </>
      )}
    </div>
  );
}
