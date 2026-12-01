import { MarkerType } from "@xyflow/react";
import type { DependencyGraph, Event, Frame, Node, NodeId } from "../employees/engine.ts";
import { comparisonStatus, graphValue, plainLabels, savedNodeValues, screenOutputs } from "./employee-explanation.ts";
import type { ReadingCardEdge, ReadingCardNode } from "./Graph.tsx";

interface Reading {
  id: string;
  node: NodeId;
  kind: "request" | "validation";
  parent?: Reading;
  requestId?: number;
  start: number;
  end: number;
  value?: unknown;
  executed?: true;
  comparison?: Extract<Event, { kind: "compare" }>;
}

export function employeeReadingGraph(graph: DependencyGraph, frame: Frame, history: readonly Frame[], step: number | null) {
  const values = savedNodeValues(history);
  const cards: Reading[] = [];
  const byRequest = new Map<number, Reading>();
  const byEvent: Reading[] = [];
  const lastExecution = new Map<NodeId, Reading>();
  const checks = new Map<string, Reading>();
  let screenRequest: { node: NodeId; index: number } | undefined;

  function addCard(node: NodeId, start: number, kind: Reading["kind"], parent?: Reading): Reading {
    const card = { id: String(cards.length + 1), node, kind, parent, start, end: start, value: values.get(node as Node) };
    cards.push(card);
    return card;
  }

  function owner(node: Node, request: number | null, index: number) {
    const parent = request === null ? undefined : byRequest.get(request);
    if (parent?.node === node) return parent;
    // Preact can run a dependency while validating an ancestor, outside that dependency’s own explicit read.
    const key = request + "-" + node;
    const existing = checks.get(key);
    if (existing && !existing.executed) return existing;
    const card = addCard(node, index, "validation", parent);
    checks.set(key, card);
    return card;
  }

  frame.events.forEach((event, index) => {
    if (event.kind === "request") {
      screenRequest = { node: event.node, index };
      return;
    }
    if (event.kind === "read") {
      const pending = event.from === "screen" && screenRequest?.node === event.node ? screenRequest : undefined;
      const parent = event.from === "screen" ? undefined : owner(event.from, event.parent, index);
      const card = addCard(event.node, pending?.index ?? index, "request", parent);
      card.requestId = event.id;
      card.end = index;
      if (pending) {
        byEvent[pending.index] = card;
        const output = screenOutputs.find((item) => item === event.node);
        if (output) card.value = frame.result[output];
      }
      byRequest.set(event.id, card);
      byEvent[index] = card;
      return;
    }
    if (event.kind === "execute") {
      const card = owner(event.node, event.within, index);
      card.executed = true;
      const output = !card.parent && card.kind === "request" && screenOutputs.find((item) => item === event.node);
      card.value = output ? frame.result[output] : event.value;
      card.end = index;
      values.set(event.node, event.value);
      lastExecution.set(event.node, card);
      byEvent[index] = card;
      return;
    }
    const card = lastExecution.get(event.node);
    if (card) {
      card.comparison = event;
      card.end = index;
      byEvent[index] = card;
    }
  });

  for (const card of [...cards].reverse()) {
    if (card.parent) card.parent.end = Math.max(card.parent.end, card.end);
  }
  const active = step === null ? undefined : byEvent[step];
  const completedAt = step ?? Infinity;
  const depths = new Map<Reading, number>();
  const edges: ReadingCardEdge[] = [];
  const nodes: ReadingCardNode[] = cards.map((card, index) => {
    const level = card.parent ? (depths.get(card.parent) ?? 0) + 1 : 0;
    depths.set(card, level);
    const complete = card.end <= completedAt;
    const ready = complete && card.kind === "request" && !card.executed && Object.hasOwn(graph, card.node);
    const hidden = card.start > completedAt;
    if (card.parent) edges.push({
      id: "to-" + card.id, type: "tree-edge", source: card.parent.id, target: card.id, hidden,
      markerEnd: { type: MarkerType.ArrowClosed, color: "var(--muted-foreground)" },
      data: { ready, active: active === card, validation: card.kind === "validation", showLabels: false },
    });
    return {
      id: card.id, type: "tree", position: { x: level * 22, y: index * 140 }, hidden,
      data: {
        node: card.node, title: plainLabels[card.node], order: index + 1, requestId: card.requestId,
        kind: card.kind, active: active === card,
        value: complete ? graphValue(card.node, card.value, frame) : undefined,
        status: !complete ? "В процессе"
          : card.comparison?.equal ? comparisonStatus(card.comparison.node)
          : card.executed ? (card.kind === "validation" ? "Проверка зависимости · выполнился" : "Выполнился")
          : ready ? "Взяли готовое" : "Прочитали вход",
        executions: complete && (card.executed || ready) ? Number(!!card.executed) : undefined,
      },
    };
  });
  return { nodes, edges };
}
