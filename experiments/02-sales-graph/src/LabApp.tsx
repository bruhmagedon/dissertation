import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeTogglerButton, ThemeTogglerButtonIcon } from "@/components/animate-ui/buttons/theme-toggler";
import { Hint, TooltipProvider } from "@/components/ui/tooltip";
import { SalesLab } from "./App.tsx";
import { EmployeeGraph } from "./EmployeeGraph.tsx";
import { Employees } from "./Employees.tsx";
import type { initialEmployeeScreen } from "./Employees.tsx";
import { Research } from "./Research.tsx";
import type { Inspection, ResearchSource } from "./employee-inspection.ts";

function route() {
  const hash = window.location.hash;
  if (hash === "#/employees") return { page: "employees" } as const;
  if (hash === "#/research") return { page: "research" } as const;
  const operation = /^#\/laboratory\/employees\/([\w-]+)\/(\d+)$/.exec(hash);
  if (operation) return { page: "employeeGraph", key: operation[1], index: Number(operation[2]) - 1 } as const;
  return { page: "sales" } as const;
}

function themeFromStorage(): "light" | "dark" {
  try {
    const saved = localStorage.getItem("reactivity-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch { /* Хранилище необязательно. */ }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function restoredInspection(key: string): Inspection | undefined {
  try {
    const raw = sessionStorage.getItem("employee-inspection/" + key);
    if (raw) {
      const saved = JSON.parse(raw) as Inspection | null;
      if (saved && Array.isArray(saved.primary)) return saved;
    }
  } catch { /* Хранилище необязательно. */ }
}

export function LabApp({ employeeScreen }: { employeeScreen: ReturnType<typeof initialEmployeeScreen> }) {
  const [location, setLocation] = useState(route);
  const [theme, setTheme] = useState(themeFromStorage);
  const [showExplanations, setShowExplanations] = useState(true);
  const [inspection, setInspection] = useState(() =>
    location.page === "employeeGraph" ? restoredInspection(location.key) : undefined);
  const inspections = useRef(new Map<string, Inspection>());
  const tableInspections = useRef(new Set<string>());
  const inspectionReturn = useRef<Partial<Record<Inspection["back"], { trigger: HTMLElement | null; scroll: number }>>>({});
  const [researchSource, setResearchSource] = useState<ResearchSource>();

  function openResearch(source: ResearchSource) {
    setResearchSource(source);
    window.location.hash = "/research";
  }

  useEffect(() => {
    let previous = route();
    function navigate() {
      const next = route();
      setLocation(next);
      if (next.page === "employeeGraph") setInspection(inspections.current.get(next.key) ?? restoredInspection(next.key));
      const sameInspection = previous.page === "employeeGraph" && next.page === "employeeGraph" && previous.key === next.key;
      if (!sameInspection && window.location.hash.startsWith("#/")) window.scrollTo(0, 0);
      previous = next;
    }
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
    try { localStorage.setItem("reactivity-theme", theme); } catch { /* Хранилище необязательно. */ }
  }, [theme]);

  useEffect(() => {
    document.documentElement.toggleAttribute("data-hide-explanations", !showExplanations);
  }, [showExplanations]);

  useEffect(() => {
    if (location.page !== "employees" && location.page !== "research") return;
    const saved = inspectionReturn.current[location.page];
    if (!saved) return;
    window.scrollTo(0, saved.scroll);
    saved.trigger?.focus();
    delete inspectionReturn.current[location.page];
  }, [location.page]);

  function showFrame(key: string, index: number) {
    window.location.hash = "/laboratory/employees/" + key + "/" + (index + 1);
  }

  function openInspection(item: Inspection, fromTable = false) {
    const tableInspectionOpen = location.page === "employeeGraph" && tableInspections.current.has(location.key);
    if (fromTable || location.page === "research") {
      const trigger = document.activeElement;
      inspectionReturn.current[item.back] = { trigger: trigger instanceof HTMLElement ? trigger : null, scroll: window.scrollY };
    }
    if (fromTable && location.page === "employeeGraph" && tableInspectionOpen && inspection?.primary === item.primary) {
      showFrame(location.key, item.action);
      document.getElementById("current-action")?.focus({ preventScroll: true });
      return;
    }
    const key = crypto.randomUUID?.() ?? Date.now().toString(36);
    if (item.back === "employees" && (fromTable || tableInspectionOpen)) tableInspections.current.add(key);
    inspections.current.set(key, item);
    try {
      const entry = JSON.stringify(item, (key, value: unknown) => key === "orderedIds" ? undefined : value);
      sessionStorage.setItem("employee-inspection/" + key, entry);
    } catch { /* Снимок доступен в памяти открытой страницы. */ }
    showFrame(key, item.action);
  }
  const page = location.page;
  const hasFrame = location.page === "employeeGraph" && inspection?.primary[location.index];
  const besideTable = location.page === "employeeGraph" && !!hasFrame && tableInspections.current.has(location.key);
  const employeesVisible = page === "employees" || besideTable;
  const laboratory = page === "sales" || (page === "employeeGraph" && !besideTable);
  const graph = location.page === "employeeGraph" && (inspection && hasFrame
    ? <EmployeeGraph key={location.key} inspection={inspection} index={location.index} theme={theme} embedded={besideTable}
      onAction={(next) => showFrame(location.key, next)}
      onBack={() => { window.location.hash = "/" + inspection.back; }} onResearch={openResearch} />
    : <main className="lab-page">
      <h1>Снимок действия недоступен</h1>
      <p>Снимки хранятся во вкладке, где был открыт разбор. Откройте действие заново из истории сотрудников.</p>
      <div><Button asChild><a href="#/employees">К сотрудникам</a></Button></div>
    </main>);

  return <TooltipProvider>
    <header className="lab-navigation">
      <a className="lab-brand" href="#/laboratory">Лаборатория реактивности</a>
      <nav aria-label="Разделы стенда">
        <a aria-current={laboratory ? "page" : undefined} href="#/laboratory">Лаборатория</a>
        <a aria-current={employeesVisible ? "page" : undefined} href="#/employees">Сотрудники</a>
        <a aria-current={page === "research" ? "page" : undefined} href="#/research">Исследование</a>
      </nav>
      <div className="lab-appearance">
        <Hint text={showExplanations ? "Скрыть пояснения" : "Показать пояснения"}>
          <Button variant="ghost" size="icon-sm" aria-label="Пояснения" aria-pressed={showExplanations}
            onClick={() => setShowExplanations((visible) => !visible)}>
            {showExplanations ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
          </Button>
        </Hint>
        <ThemeTogglerButton
          theme={theme}
          resolvedTheme={theme}
          setTheme={(next) => { if (next !== "system") setTheme(next); }}
          modes={["light", "dark"]}
          variant="ghost"
          size="sm"
          aria-label={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
        >
          <ThemeTogglerButtonIcon light={<Sun />} dark={<Moon />} />
        </ThemeTogglerButton>
      </div>
    </header>
    <div className="sales-route" hidden={page !== "sales"}><SalesLab theme={theme} /></div>
    <div hidden={!employeesVisible} className={besideTable ? "employee-inspector-layout" : undefined}>
      <div className="employee-inspector-table">
        <Employees opening={employeeScreen} onInspect={(item) => openInspection(item, true)}
          onResearch={(recording) => openResearch({ recording })} />
      </div>
      {besideTable && graph}
    </div>
    <div hidden={page !== "research"}><Research incoming={researchSource} onInspect={openInspection} /></div>
    {!besideTable && graph}
  </TooltipProvider>;
}
