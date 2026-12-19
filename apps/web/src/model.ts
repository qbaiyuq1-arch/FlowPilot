import { create } from "zustand";
import { arrange } from "./layout";
import {
  MousePointerClick,
  Sparkles,
  FileDown,
  Globe2,
  Braces,
  SquareTerminal,
  GitBranch,
  Merge,
  Variable,
  TextCursorInput,
  Filter,
  Timer,
} from "lucide-react";
import {
  type Connection,
  type Node,
  type Edge,
  applyNodeChanges,
  applyEdgeChanges,
  type NodeChange,
  type EdgeChange,
} from "@xyflow/react";

export const kinds = {
  manual: {
    name: "手动触发",
    icon: MousePointerClick,
    en: "Manual Trigger",
    label: "点击运行时触发",
    color: "#be96ff",
    value: "",
  },
  http: {
    name: "HTTP 请求",
    icon: Globe2,
    en: "HTTP Request",
    label: "GET",
    color: "#6fafff",
    value: "/demo/orders",
  },
  extract: {
    name: "JSON 提取",
    icon: Braces,
    en: "Extract JSON",
    label: "提取字段",
    color: "#f8b561",
    value: "data.total",
  },
  output: {
    name: "结果输出",
    icon: SquareTerminal,
    en: "Output",
    label: "显示运行结果",
    color: "#4bd4a6",
    value: "",
  },
  if: {
    name: "条件判断",
    icon: GitBranch,
    en: "If / Else",
    label: "选择分支",
    color: "#bf9afa",
    value: "100",
  },
  merge: {
    name: "合并数据",
    icon: Merge,
    en: "Merge",
    label: "按 A → D 顺序汇总",
    color: "#62d5d9",
    value: "",
  },
  set: {
    name: "设置变量",
    icon: Variable,
    en: "Set Variable",
    label: "定义变量",
    color: "#7bc6f4",
    value: "{{ input }}",
  },
  template: {
    name: "文本模板",
    icon: TextCursorInput,
    en: "Template",
    label: "格式化输出",
    color: "#ed96cc",
    value: "{{ input }}",
  },
  filter: {
    name: "数据过滤",
    icon: Filter,
    en: "Filter",
    label: "筛选数组",
    color: "#70ddb9",
    value: "0",
  },
  delay: {
    name: "延迟",
    icon: Timer,
    en: "Delay",
    label: "等待",
    color: "#f5b965",
    value: "1000",
  },
  ai: {
    name: "AI 文本生成",
    icon: Sparkles,
    en: "Chat Completions",
    label: "选择模型连接",
    color: "#be96ff",
    value: "请总结以下内容：{{ input }}",
  },
  export: {
    name: "文件导出",
    icon: FileDown,
    en: "Export",
    label: "下载运行结果",
    color: "#4bd4a6",
    value: "",
  },
};
export type Kind = keyof typeof kinds;
export type Config = {
  name: string;
  kind: Kind;
  value: string;
  key?: string;
  path?: string;
  op?: "gt" | "lt" | "eq" | "ne" | "ge" | "le" | "contains";
  retries?: number;
  provider?: string | null;
  model?: string;
  format?: "json" | "md" | "txt";
};
export const ops = {
  eq: "等于",
  ne: "不等于",
  gt: "大于",
  ge: "大于等于",
  lt: "小于",
  le: "小于等于",
  contains: "包含",
};
export type Point = {
  id: string;
  x: number;
  y: number;
} & Config;
type Link = {
  source: string;
  target: string;
  sourceHandle: "out" | "true" | "false";
  targetHandle: "in" | "a" | "b" | "c" | "d";
};
export type Graph = { nodes: Point[]; edges: Link[] };
type Info = { id: string; revision: number; name: string };
type Doc = Info & { graph: Graph };
type Frame = Pick<Doc, "name" | "graph">;
export type Status =
  | "queued"
  | "running"
  | "success"
  | "failed"
  | "interrupted"
  | "skipped"
  | "blocked"
  | "cancelled";
export type Summary = {
  source: "manual" | "cron" | "webhook";
  id: string;
  status: Status;
  revision: number;
  ms: number | null;
  started: string;
};
export type Run = Summary & {
  snapshot: Graph;
  steps: {
    node: string;
    status: Status;
    ms: number | null;
    error?: string;
    input: unknown;
    branch?: "true" | "false";
    attempts?: number;
    result: unknown;
  }[];
};
export type Card = Node<Config, "block">;
export const busy = (r?: Summary) =>
  r?.status === "queued" || r?.status === "running";
export const states = {
  running: "运行中",
  queued: "排队中",
  success: "成功",
  failed: "失败",
  interrupted: "已中断",
  skipped: "已跳过",
  blocked: "上游失败",
  cancelled: "已取消",
};
export const format = (value: unknown) =>
  JSON.stringify(value, null, 2) ?? "暂无数据";
export const starter = (): Graph => {
  const nodes = (["manual", "http", "extract", "output"] as Kind[]).map(
    (kind, i) => ({
      id: kind,
      kind,
      name: kinds[kind].name,
      value: kinds[kind].value,
      x: i * 274,
      y: i > 1 ? 158 : 0,
    }),
  );
  return {
    nodes,
    edges: nodes.slice(1).map((n, i) => ({
      source: nodes[i].id,
      target: n.id,
      sourceHandle: "out",
      targetHandle: "in",
    })),
  };
};
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const r = await fetch("/api" + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (r.status === 204) return undefined as T;
  const data = await r.json();
  if (!r.ok)
    throw Error(
      typeof data.detail === "string"
        ? data.detail
        : "参数无效，请检查节点配置",
    );
  return data;
}
function hydrate(g: Graph) {
  const nodes: Card[] = g.nodes.map(({ x, y, id, ...data }) => ({
    id,
    type: "block",
    position: { x, y },
    data,
  }));
  const edges: Edge[] = g.edges.map((e) => ({
    ...e,
    id: [e.source, e.sourceHandle, e.target, e.targetHandle].join(":"),
  }));
  return { nodes, edges };
}
function graph(s: Editor): Graph {
  return {
    nodes: s.nodes.map(({ id, data, position }) => ({
      id,
      ...data,
      ...position,
    })),
    edges: s.edges.map(({ source, target, sourceHandle, targetHandle }) => ({
      source,
      target,
      sourceHandle: sourceHandle as Link["sourceHandle"],
      targetHandle: targetHandle as Link["targetHandle"],
    })),
  };
}
type Editor = {
  past: Frame[];
  future: Frame[];
  travel: (direction: "past" | "future") => void;
  layout: () => void;
  restore: (source: "run" | "release", id: string) => Promise<void>;
  importFile: (file: File) => Promise<void>;
  flows: Info[];
  origins: string[];
  doc?: Doc;
  nodes: Card[];
  edges: Edge[];
  selected: string;
  dirty: boolean;
  saving: boolean;
  error: string;
  run?: Run;
  history: Summary[];
  active: string;
  tab: "log" | "result";
  zoom: number;
  init: () => Promise<void>;
  load: (id: string) => Promise<void>;
  create: (sample: boolean | { name: string; graph: Graph }) => Promise<void>;
  remove: () => Promise<void>;
  rename: (name: string) => void;
  config: (key: Exclude<keyof Config, "kind">, value: string | number) => void;
  changeNodes: (changes: NodeChange<Card>[]) => void;
  changeEdges: (changes: EdgeChange[]) => void;
  connect: (link: Connection) => void;
  add: (kind: Kind, x: number, y: number) => void;
  save: () => Promise<void>;
  execute: () => Promise<void>;
  cancel: () => Promise<void>;
  inspect: (id: string) => Promise<void>;
};
let change = 0;
let pending: Promise<void> | undefined;
let live: WebSocket | undefined;
let timer: number;
let request = 0;
export const useEditor = create<Editor>((set, get) => {
  let group = "",
    last = 0;
  function frame(): Frame {
    return { name: get().doc!.name, graph: graph(get()) };
  }
  function record(key = "") {
    const now = performance.now();
    const merge = key && key === group && (key === "drag" || now - last < 650);
    last = now;
    group = key;
    return {
      past: merge ? get().past : [...get().past.slice(-29), frame()],
      future: [],
    };
  }
  function fail(error: unknown) {
    set({ error: error instanceof Error ? error.message : "请求失败" });
  }
  function edit(patch: Partial<Editor>, history: Partial<Editor> = record()) {
    change++;
    set({ ...history, ...patch, dirty: true, error: "" });
    window.clearTimeout(timer);
    timer = window.setTimeout(() => get().save().catch(fail), 650);
  }
  async function save() {
    while (pending) await pending;
    const s = get();
    if (!s.doc || !s.dirty) return;
    const rev = change;
    set({ saving: true });
    pending = api<Doc>("/workflows/" + s.doc.id, "PUT", {
      ...s.doc,
      name: s.doc.name.trim() || "未命名工作流",
      graph: graph(s),
    })
      .then((doc) => {
        const newer = rev !== change;
        set({
          doc: newer ? { ...doc, name: get().doc!.name } : doc,
          dirty: newer,
          flows: get().flows.map((f) => (f.id === doc.id ? doc : f)),
        });
      })
      .finally(() => {
        pending = undefined;
        set({ saving: false });
      });
    await pending;
  }
  async function inspect(id: string) {
    const seq = ++request;
    live?.close();
    let updating = false,
      queued = false;
    async function refresh() {
      if (seq !== request) return;
      if (updating) {
        queued = true;
        return;
      }
      updating = true;
      try {
        const run = await api<Run>("/runs/" + id);
        if (seq !== request) return;
        const done = !busy(run);
        const wasLive = get().active === id;
        const { started, revision, status, ms, source } = run;
        set({
          run,
          history: [
            { id, started, revision, status, ms, source },
            ...get().history.filter((x) => x.id !== id),
          ]
            .sort((a, b) => b.started.localeCompare(a.started))
            .slice(0, 30),
          ...(done && wasLive
            ? { active: "", tab: run.status === "success" ? "result" : "log" }
            : {}),
        });
        if (!done && !wasLive) set({ active: id });
        if (done) {
          live?.close();
          return;
        }
        if (!live || live.readyState >= 2) {
          const socket = new WebSocket(
            "ws://" + location.host + "/api/events/" + id,
          );
          live = socket;
          socket.onmessage = refresh;
          socket.onclose = () => {
            if (seq === request && get().active === id)
              window.setTimeout(refresh, 450);
          };
        }
      } catch (e) {
        if (seq === request) {
          fail(e);
          set({ active: "" });
        }
      } finally {
        updating = false;
        if (queued) {
          queued = false;
          void refresh();
        }
      }
    }
    await refresh();
  }
  async function load(id: string) {
    await save();
    const doc = await api<Doc>("/workflows/" + id);
    const history = await api<Summary[]>("/workflows/" + id + "/runs");
    request++;
    live?.close();
    localStorage.setItem("flowpilot", id);
    group = "";
    set({
      past: [],
      future: [],
      doc,
      ...hydrate(doc.graph),
      history,
      run: undefined,
      active: "",
      tab: "log",
      selected:
        window.innerWidth <= 820
          ? ""
          : doc.graph.nodes.find((n) => n.kind === "http")?.id || "",
      dirty: false,
      error: "",
    });
    if (history.length) await inspect(history[0].id);
  }
  async function create(sample: boolean | { name: string; graph: Graph }) {
    await save();
    const doc = await api<Doc>(
      "/workflows",
      "POST",
      typeof sample === "object"
        ? sample
        : {
            name: sample ? "订单数据提取" : "未命名工作流",
            graph: sample ? starter() : { nodes: [], edges: [] },
          },
    );
    await openCopy(doc);
  }
  async function openCopy(doc: Doc) {
    set({ flows: [doc, ...get().flows] });
    await load(doc.id);
  }
  return {
    past: [],
    future: [],
    travel(direction) {
      const s = get();
      const next = s[direction].at(-1);
      if (!next || !s.doc) return;
      group = "";
      const other = direction === "past" ? "future" : "past";
      edit(
        {
          ...hydrate(next.graph),
          selected: "",
          doc: { ...s.doc, name: next.name },
        },
        {
          [direction]: s[direction].slice(0, -1),
          [other]: [...s[other], frame()],
        },
      );
    },
    layout() {
      const s = get();
      const nodes = arrange(s.nodes, s.edges);
      if (!nodes) return set({ error: "连线包含环路或无效端点，无法布局" });
      if (
        nodes.some(
          ({ position: p }, i) =>
            p.x !== s.nodes[i].position.x || p.y !== s.nodes[i].position.y,
        )
      )
        edit({ nodes });
    },
    async restore(source, id) {
      await save();
      const current = get().doc!;
      const doc = await api<Doc>(
        "/workflows/" + current.id + "/restore",
        "POST",
        { revision: current.revision, source, id },
      );
      set({
        ...record(),
        doc,
        ...hydrate(doc.graph),
        selected: "",
        dirty: false,
        error: "",
        flows: get().flows.map((f) => (f.id === doc.id ? doc : f)),
      });
    },
    async importFile(file) {
      if (file.size > 256 * 1024) throw Error("模板不能超过 256 KiB");
      await save();
      const res = await fetch("/api/workflows/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: file,
      });
      const doc = await res.json();
      if (!res.ok) throw Error(doc.detail || "无法导入模板");
      await openCopy(doc);
    },
    flows: [],
    origins: [],
    nodes: [],
    edges: [],
    selected: "",
    dirty: false,
    saving: false,
    error: "",
    history: [],
    active: "",
    tab: "log",
    zoom: 100,
    async init() {
      try {
        const settings = await api<{ origins: string[] }>("/session");
        const flows = await api<Info[]>("/workflows");
        set({ flows, ...settings });
        if (!flows.length) await create(true);
        else
          await load(
            (
              flows.find((f) => f.id === localStorage.getItem("flowpilot")) ||
              flows[0]
            ).id,
          );
      } catch (e) {
        fail(e);
      }
    },
    save,
    load,
    create,
    inspect,
    async remove() {
      await save();
      const id = get().doc!.id;
      if (!confirm("删除当前工作流及其所有运行记录？此操作不可撤销。")) return;
      await api("/workflows/" + id, "DELETE");
      const flows = get().flows.filter((f) => f.id !== id);
      set({ flows, doc: undefined });
      if (flows.length) await load(flows[0].id);
      else await create(true);
    },
    rename: (name) => edit({ doc: { ...get().doc!, name } }, record("name")),
    config: (key, value) =>
      edit(
        {
          nodes: get().nodes.map((n) =>
            n.id === get().selected
              ? { ...n, data: { ...n.data, [key]: value } }
              : n,
          ),
        },
        record(get().selected + ":" + key),
      ),
    changeNodes(changes) {
      const nodes = applyNodeChanges(changes, get().nodes);
      if (changes.some((c) => c.type === "position" || c.type === "remove")) {
        const ids = new Set(nodes.map((n) => n.id));
        const removing = changes.some((c) => c.type === "remove");
        edit(
          {
            nodes,
            selected: ids.has(get().selected) ? get().selected : "",
            edges: get().edges.filter(
              (e) => ids.has(e.source) && ids.has(e.target),
            ),
          },
          record(removing ? "delete" : "drag"),
        );
        if (!changes.some((c) => c.type === "position" && c.dragging))
          group = "";
      } else set({ nodes });
    },
    changeEdges(changes) {
      const edges = applyEdgeChanges(changes, get().edges);
      if (changes.some((c) => c.type === "remove")) {
        edit({ edges }, record("delete"));
        queueMicrotask(() => {
          if (group === "delete") group = "";
        });
      } else set({ edges });
    },
    connect({ source, target, sourceHandle, targetHandle }) {
      const edges = get().edges;
      if (edges.length >= 48) return set({ error: "最多 48 条连线" });
      if (
        edges.some(
          (e) => e.target === target && e.targetHandle === targetHandle,
        )
      )
        return set({ error: "输入端口已连接，请先删除旧连线" });
      const queue = [target],
        seen = new Set<string>();
      for (const id of queue) {
        if (id === source) return set({ error: "不能创建环路" });
        if (seen.has(id)) continue;
        seen.add(id);
        for (const e of edges) if (e.source === id) queue.push(e.target);
      }
      edit({
        edges: [
          ...edges,
          {
            id: [source, sourceHandle, target, targetHandle].join(":"),
            source,
            target,
            sourceHandle,
            targetHandle,
          },
        ],
      });
    },
    add(kind, x, y) {
      if (get().nodes.length >= 24)
        return set({ error: "每个工作流最多 24 个节点" });
      const id = kind + "_" + crypto.randomUUID().slice(0, 8);
      const { name, value } = kinds[kind];
      edit({
        nodes: [
          ...get().nodes,
          {
            id,
            type: "block",
            data: {
              name,
              value,
              kind,
              ...(kind === "set" ? { key: id } : {}),
              ...(kind === "if" ? { path: "input", op: "ge" } : {}),
            },
            position: { x, y },
          },
        ],
        selected: id,
      });
    },
    async cancel() {
      const id = get().active;
      if (!id || id === "starting") return;
      try {
        await api("/runs/" + id + "/cancel", "POST");
        if (get().active === id) await inspect(id);
      } catch (e) {
        fail(e);
      }
    },
    async execute() {
      if (get().active) return;
      set({ error: "", active: "starting", tab: "log", run: undefined });
      try {
        await save();
        const doc = get().doc!;
        let payload;
        try {
          payload = JSON.parse(
            doc.graph.nodes.find((n) => n.kind === "manual")?.value || "{}",
          );
        } catch {
          throw Error("手动输入须为有效 JSON 对象");
        }
        if (!payload || typeof payload !== "object" || Array.isArray(payload))
          throw Error("手动输入须为 JSON 对象");
        const { id } = await api<{ id: string }>(
          "/workflows/" + doc.id + "/runs",
          "POST",
          { revision: doc.revision, payload },
        );
        set({ active: id });
        await inspect(id);
      } catch (e) {
        set({ active: "" });
        fail(e);
      }
    },
  };
});
