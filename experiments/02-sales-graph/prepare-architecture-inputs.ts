import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { transferPair } from "./employees/conditions.ts";
import { parseRecording } from "./employees/import.ts";
import { createOracle, difference } from "./employees/oracle.ts";
import { makeStep, preset } from "./employees/recording.ts";
import type { Recording } from "./employees/recording.ts";

function checkTransfers(all: Recording, sales: Recording, closed: Recording) {
  const commands = all.steps.map(({ action }) => action);
  const mismatch = difference(commands, sales.steps.map(({ action }) => action), "Команды перевода");
  if (mismatch) throw new Error(mismatch);

  const allOracle = createOracle(all);
  const salesOracle = createOracle(sales);
  const closedOracle = createOracle(closed);
  const first = makeStep({ type: "read" }, true);
  let allBefore = allOracle.calculate(first);
  let salesBefore = salesOracle.calculate(first);
  closedOracle.calculate(makeStep({ type: "read" }, false));

  for (const [index, step] of all.steps.entries()) {
    const { action } = step;
    const label = `Перевод №${index + 1}`;
    if (action.type !== "department" || action.department !== "Поддержка") {
      throw new Error(`${label}: ожидается перевод в «Поддержку».`);
    }
    if (![allBefore, salesBefore].every(({ result }) =>
      result.rows.some(({ id, department }) => id === action.id && department === "Продажи"))) {
      throw new Error(`${label}: сотрудник №${action.id} должен быть видим в обоих условиях до перевода.`);
    }

    const allAfter = allOracle.calculate(step);
    const salesAfter = salesOracle.calculate(sales.steps[index]);
    const closedAfter = closedOracle.calculate(closed.steps[index]);
    if (!allAfter.result.rows.some(({ id, department }) => id === action.id && department === action.department) ||
      difference(allBefore.orderedIds, allAfter.orderedIds, "ID")) {
      throw new Error(`${label}: при «Все отделы» должна измениться строка, а порядок ID остаться прежним.`);
    }
    const remaining = salesBefore.orderedIds.filter((id) => id !== action.id);
    if (difference(remaining, salesAfter.orderedIds, "ID")) {
      throw new Error(`${label}: при фильтре «Продажи» из отбора должен выбыть только сотрудник №${action.id}.`);
    }
    const { rows, pagination, summary } = allAfter.result;
    if (!summary || difference({ orderedIds: allAfter.orderedIds, result: { rows, pagination } }, closedAfter, "выходы")) {
      throw new Error(`${label}: закрытие сводки должно изменить только набор запрошенных выходов.`);
    }
    allBefore = allAfter;
    salesBefore = salesAfter;
  }
}

export function prepareArchitectureInputs(directory: string) {
  if (!directory.trim()) throw new Error("Укажите каталог для записей после --prepare-inputs.");
  const data = { kind: "generated", size: 1000, seed: 42 } as const;
  const [unfiltered, filtered] = transferPair(data, "filter", { summary: true, filter: "" });
  const all = { ...unfiltered, name: "Переводы · Все отделы · сводка открыта" };
  const sales = { ...filtered, name: "Переводы · Продажи · сводка открыта" };
  const closed = {
    ...all, name: "Переводы · Все отделы · сводка закрыта",
    initial: { ...all.initial, summary: false },
    steps: all.steps.map(({ action }) => makeStep(action, false)),
  };
  const recordings: Record<string, Recording> = {
    "transfers-all.json": all,
    "transfers-sales.json": sales,
    "transfers-summary-closed.json": closed,
    "mixed.json": preset("mixed", data.size, data.seed, 0),
  };
  const files = Object.entries(recordings).map(([name, recording]) => ({
    path: join(directory, name),
    content: JSON.stringify(parseRecording(recording), null, 2) + "\n",
    actions: recording.steps.length,
  }));
  checkTransfers(all, sales, closed);

  const missing = files.filter(({ path, content }) => {
    if (!existsSync(path)) return true;
    if (readFileSync(path, "utf8") !== content) throw new Error(`Файл ${path} уже существует с другим содержимым.`);
    return false;
  });
  mkdirSync(directory, { recursive: true });
  for (const { path, content } of missing) writeFileSync(path, content, { flag: "wx" });
  for (const { path, actions } of files) console.log(`${path} · действий: ${actions}`);
}
