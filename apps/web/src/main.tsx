import { createRoot } from "react-dom/client";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Handle,
  Position,
  type NodeProps,
  useReactFlow,
  Panel,
  SelectionMode,
} from "@xyflow/react";
import {
  Plus,
  Minus,
  Maximize,
  ChevronDown,
  ChevronUp,
  Check,
  CloudCheck,
  LoaderCircle,
  X,
  Play,
  History,
  Workflow,
  Trash2,
  MousePointer2,
  Hand,
  Box,
  FilePlus2,
  Settings2,
  ChevronRight,
  Terminal,
  Clock3,
  Copy,
  AlertCircle,
  Orbit,
  Info,
  LayoutGrid,
  CircleDashed,
  Cable,
  SkipForward,
  Ban,
  Square,
  GitBranch,
  Undo2,
  Redo2,
  Network,
  Keyboard,
  Sun,
  Moon,
  Layers3,
  RotateCcw,
} from "lucide-react";
import {
  useEditor as use,
  api,
  kinds,
  states,
  ops,
  format,
  type Kind,
  type Card,
  type Status,
} from "./model";
import { examples } from "./examples";
import { Automation, Downloads, sourceName } from "./Automation";
import { Debugger, NodeConfig, stepInput } from "./NodeConfig";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import "./orchestration.css";
import { Studio } from "./Studio";
import "./studio.css";

const set = use.setState;
const palette = Object.keys(kinds) as Kind[];
const color = (kind: Kind) =>
  ({ "--accent": kinds[kind].color }) as CSSProperties;
function Glyph({ kind }: { kind: Kind }) {
  const Icon = kinds[kind].icon;
  return (
    <span className="glyph" style={color(kind)}>
      <Icon />
    </span>
  );
}
function Light({ status }: { status?: Status }) {
  if (!status) return <CircleDashed className="muted" />;
  if (status === "success") return <Check className="success" />;
  if (status === "skipped") return <SkipForward className="muted" />;
  if (status === "cancelled" || status === "blocked")
    return <Ban className="muted" />;
  if (status === "running" || status === "queued")
    return <LoaderCircle className="spin" />;
  return <AlertCircle className="failed" />;
}
function Block({ id, data }: NodeProps<Card>) {
  const focus = use((s) => s.selected === id);
  const step = use((s) =>
    !s.dirty && s.run?.revision === s.doc?.revision
      ? s.run?.steps.find((t) => t.node === id)
      : undefined,
  );
  const { kind, name, value } = data;
  const summary =
    kind === "delay"
      ? value + " ms"
      : kind === "set"
        ? data.key + " = " + value
        : kind === "if" || kind === "filter"
          ? (data.path || "输入") + " " + ops[data.op ?? "eq"] + " " + value
          : value || kinds[kind].label;
  return (
    <div
      className={"block " + (focus ? "focus " : "") + (step?.status ?? "")}
      style={color(kind)}
    >
      {kind === "merge"
        ? ["a", "b", "c", "d"].map((port, i) => (
            <Handle
              key={port}
              type="target"
              id={port}
              position={Position.Left}
              style={{ top: 14 + i * 24 + "%" }}
            >
              <span>{port.toUpperCase()}</span>
            </Handle>
          ))
        : kind !== "manual" && (
            <Handle type="target" id="in" position={Position.Left} />
          )}
      <div className="nodeTop">
        <Glyph kind={kind} />
        <div className="grow">
          <strong>{name || kinds[kind].name}</strong>
          <small>{kinds[kind].en}</small>
        </div>
        {step && <Light status={step.status} />}
      </div>
      <div className="summary">
        {kind === "http" && <b>GET</b>}
        <span title={summary}>{summary}</span>
        {step?.ms != null && <em>{step.ms}ms</em>}
      </div>
      {kind === "if"
        ? ["true", "false"].map((port, i) => (
            <Handle
              key={port}
              type="source"
              id={port}
              position={Position.Right}
              className={"route " + port}
              style={{ top: (i ? 76 : 25) + "%" }}
            >
              <span>{i ? "否" : "是"}</span>
            </Handle>
          ))
        : kind !== "output" &&
          kind !== "export" && (
            <Handle type="source" id="out" position={Position.Right} />
          )}
    </div>
  );
}
const nodeTypes = { block: Block };
function Inspector() {
  const { nodes, selected, config, changeNodes, run, origins, doc, dirty } =
    use();
  const n = nodes.find((n) => n.id === selected);
  const [tab, selectTab] = useState("配置");
  useEffect(() => selectTab("配置"), [selected]);
  if (!n) return null;
  const { kind, name, value } = n.data;
  const step = run?.steps.find((x) => x.node === n.id);
  const index = run?.steps.findIndex((x) => x.node === n.id) ?? -1;
  return (
    <aside>
      <div className="row title">
        <Settings2 />
        节点详情
        <div className="grow" />
        <button aria-label="关闭节点面板" onClick={() => set({ selected: "" })}>
          <X />
        </button>
      </div>
      <div className="intro">
        <Glyph kind={kind} />
        <div className="grow">
          <strong>{name || kinds[kind].name}</strong>
          <small>{kinds[kind].en}</small>
        </div>
      </div>
      <div className="tabs">
        {["配置", "输入", "输出", "调试"].map((t) => (
          <button
            key={t}
            className={tab === t ? "current" : ""}
            onClick={() => selectTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <section key={n.id}>
        {tab === "配置" ? (
          <>
            <label>
              节点名称
              <input
                maxLength={80}
                value={name}
                onChange={(e) => config("name", e.target.value)}
              />
            </label>
            <NodeConfig node={n} />
            {kind === "http" && (
              <>
                <label>
                  请求方法
                  <div className="method">
                    <b>GET</b>
                    <span>只读请求</span>
                  </div>
                </label>
                <label>
                  请求地址
                  <input
                    spellCheck={false}
                    className="mono"
                    placeholder="/demo/orders"
                    value={value}
                    onChange={(e) => config("value", e.target.value)}
                  />
                </label>
                <div className="notice">
                  <div className="row">
                    <Info />
                    访问范围
                  </div>
                  <p>
                    内置示例 <code>/demo/orders</code> 可直接运行。
                    {origins.length
                      ? "已允许：" + origins.join("、")
                      : "其他来源请在 .env 的 HTTP_ORIGINS 中授权。"}
                  </p>
                </div>
                <h4>请求限制</h4>
                <p className="row">
                  超时上限<span>12 秒</span>
                </p>
                <p className="row">
                  最大响应<span>256 KiB</span>
                </p>
              </>
            )}
            {kind === "extract" && (
              <>
                <label>
                  提取路径
                  <input
                    spellCheck={false}
                    className="mono"
                    placeholder="data.items.0.name"
                    value={value}
                    onChange={(e) => config("value", e.target.value)}
                  />
                </label>
                <p>
                  用点号访问嵌套字段，数组从 0 开始。示例：
                  <code>data.items.0.name</code>
                </p>
              </>
            )}
            {kind === "manual" && (
              <p>
                点击右上角的「运行工作流」开始执行。每次运行独立保存当前草稿快照。
              </p>
            )}
            {kind === "output" && (
              <p>
                保留上游数据的原始 JSON 类型，可在「最终输出」中查看和复制。
              </p>
            )}
          </>
        ) : tab === "调试" ? (
          <Debugger key={run?.id} node={n} />
        ) : (
          <>
            {(dirty || run?.revision !== doc?.revision) && run && (
              <p>来自历史版本 v{run.revision}，不代表当前草稿。</p>
            )}
            {step &&
            ![
              "skipped",
              "blocked",
              "queued",
              "cancelled",
              "interrupted",
            ].includes(step.status) ? (
              <pre>
                {tab === "输入"
                  ? format(stepInput(run!, index))
                  : step.error || format(step.result)}
              </pre>
            ) : (
              <p>{step ? states[step.status] : "运行后在此查看数据"}</p>
            )}
          </>
        )}
      </section>
      <footer className="row">
        <small title={n.id}>ID: {n.id}</small>
        <button
          className="danger"
          title="删除节点"
          onClick={() => {
            changeNodes([{ id: n.id, type: "remove" }]);
            set({ selected: "" });
          }}
        >
          <Trash2 />
        </button>
      </footer>
    </aside>
  );
}
function ConsolePane() {
  const { run, nodes, tab, active, dirty, doc } = use();
  const [open, toggle] = useState(true);
  const [copied, copiedSet] = useState(false);
  useEffect(() => {
    if (active) toggle(true);
  }, [active]);
  const outputs =
    run?.steps.filter(
      (step) =>
        step.status === "success" &&
        run.snapshot.nodes.some(
          (n) => n.id === step.node && ["output", "export"].includes(n.kind),
        ),
    ) ?? [];
  const value =
    run?.status === "success"
      ? format(
          outputs.length === 1
            ? outputs[0].result
            : Object.fromEntries(outputs.map((s) => [s.node, s.result])),
        )
      : undefined;
  const output =
    run?.steps.find((s) => s.error)?.error || value || "运行成功后在此查看输出";
  const points =
    run?.snapshot.nodes ?? nodes.map((n) => ({ id: n.id, ...n.data }));
  const order = run
    ? [
        ...run.steps.map((s) => points.find((p) => p.id === s.node)!),
        ...points.filter((p) => !run.steps.some((s) => s.node === p.id)),
      ]
    : points;
  return (
    <div className={"console " + (open ? "" : "collapsed")}>
      <div className="row tabs">
        <button
          className={tab === "log" ? "current" : ""}
          onClick={() => {
            toggle(true);
            set({ tab: "log" });
          }}
        >
          <Terminal />
          运行日志
        </button>
        <button
          className={tab === "result" ? "current" : ""}
          onClick={() => {
            toggle(true);
            set({ tab: "result" });
          }}
        >
          <Box />
          最终输出
        </button>
        <div className="grow" />
        {run ? (
          <div className="row meta">
            <span>{sourceName[run.source]}</span>
            <span className={run.status}>{states[run.status]}</span>
            <span>
              {dirty || doc?.revision !== run.revision ? "历史 " : ""}v
              {run.revision}
            </span>
            <Clock3 />
            {run.ms ?? "–"} ms
          </div>
        ) : (
          <span className="meta">等待运行</span>
        )}
        <button title="展开或收起" onClick={() => toggle(!open)}>
          {open ? <ChevronDown /> : <ChevronUp />}
        </button>
      </div>
      {open && (
        <div className="log">
          {tab === "log" ? (
            order.map((p, i) => {
              const step = run?.steps.find((x) => x.node === p.id);
              return (
                <button
                  className="row logLine"
                  key={p.id}
                  onClick={() => {
                    if (nodes.some((n) => n.id === p.id))
                      set({ selected: p.id });
                  }}
                >
                  <small>{String(i + 1).padStart(2, "0")}</small>
                  <Glyph kind={p.kind} />
                  <span>{p.name}</span>
                  <span className={"row " + step?.status}>
                    <Light status={step?.status} />
                    {step
                      ? states[step.status]
                      : run && !active
                        ? "未执行"
                        : "等待执行"}
                  </span>
                  <code className={step?.error ? "" : "extra"}>
                    {step?.error ??
                      (step?.branch
                        ? "出口：" + (step.branch === "true" ? "是" : "否")
                        : step?.attempts && step.attempts > 1
                          ? "已尝试 " + step.attempts + " 次"
                          : "")}
                  </code>
                  <em>{step?.ms != null ? step.ms + " ms" : "—"}</em>
                </button>
              );
            })
          ) : (
            <div className="result">
              <pre data-testid="result">{output}</pre>
              {run && value && <Downloads run={run} />}
              {value && (
                <button
                  title="复制输出"
                  onClick={async () => {
                    await navigator.clipboard.writeText(value);
                    copiedSet(true);
                    setTimeout(() => copiedSet(false), 1500);
                  }}
                >
                  {copied ? <Check /> : <Copy />}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
function Editor({
  light,
  show,
  menu,
}: {
  light: boolean;
  show: (s: string) => void;
  menu: string;
}) {
  const {
    nodes,
    edges,
    changeEdges,
    changeNodes,
    connect,
    add,
    zoom,
    run,
    dirty,
    doc,
    past,
    future,
    travel,
    layout,
  } = use();
  const [hand, pan] = useState(false);
  const [library, toggle] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const rf = useReactFlow();
  const fit = () =>
    rf.fitView({ padding: 0.095, maxZoom: 1.15, duration: 240 });
  function rearrange(action: () => void) {
    action();
    requestAnimationFrame(() => void fit());
  }
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (
        e.isComposing ||
        e.altKey ||
        e.defaultPrevented ||
        document.querySelector("dialog[open]")
      )
        return;
      if (e.key === "Escape") {
        if (menu) show("");
        else if (library) toggle(false);
        else set({ selected: "" });
        return;
      }
      const key = e.key.toLowerCase();
      if (menu) return;
      if ((e.ctrlKey || e.metaKey) && key === "s") {
        e.preventDefault();
        if (!e.repeat)
          void use
            .getState()
            .save()
            .catch((err) => set({ error: err.message }));
        return;
      }
      if (
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.closest("input,textarea,select"))
      )
        return;
      const commands: Record<string, () => void> =
        e.ctrlKey || e.metaKey
          ? {
              z: () => travel(e.shiftKey ? "future" : "past"),
              y: () => travel("future"),
              enter: () => void use.getState().execute(),
            }
          : {
              l: () => rearrange(layout),
              f: () => void fit(),
              a: () => toggle(!library),
              "?": () => show("help"),
            };
      if (!Object.hasOwn(commands, key)) return;
      e.preventDefault();
      if (!e.repeat) commands[key]();
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [menu, library, rf]);
  useEffect(() => {
    const ro = new ResizeObserver(() => {
      if (nodes.length) void fit();
    });
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, [doc?.id, nodes.length]);
  function insert(k: Kind, x?: number, y?: number) {
    const box = wrap.current!.getBoundingClientRect();
    let pos = rf.screenToFlowPosition({
      x: x ?? box.left + box.width / 2,
      y: y ?? box.top + box.height / 2,
    });
    const prev =
      nodes.find((n) => n.id === use.getState().selected) ?? nodes.at(-1);
    pos =
      x === undefined && prev
        ? { x: prev.position.x + 274, y: prev.position.y }
        : { x: pos.x - 105, y: pos.y - 52 };
    while (
      nodes.some(
        (n) =>
          Math.abs(n.position.x - pos.x) < 215 &&
          Math.abs(n.position.y - pos.y) < 116,
      )
    )
      pos.y += 140;
    add(k, pos.x, pos.y);
    toggle(false);
    requestAnimationFrame(() => void fit());
  }
  return (
    <div
      className="canvas"
      ref={wrap}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const k = e.dataTransfer.getData("flowpilot") as Kind;
        if (palette.includes(k)) insert(k, e.clientX, e.clientY);
      }}
    >
      <ReactFlow<Card>
        key={doc?.id}
        nodes={nodes}
        nodeTypes={nodeTypes}
        edges={edges.map((e) => {
          const steps =
            run && !dirty && doc?.revision === run.revision ? run.steps : [];
          const source = steps.find((s) => s.node === e.source);
          const inactive =
            source?.status === "skipped" ||
            (!!source?.branch && source.branch !== e.sourceHandle);
          return {
            ...e,
            className: inactive
              ? "inactive"
              : source?.status === "success"
                ? "traversed"
                : "",
            animated:
              !inactive &&
              steps.some((s) => s.node === e.target && s.status === "running"),
          };
        })}
        onNodesChange={changeNodes}
        onEdgesChange={changeEdges}
        onConnect={connect}
        onNodeClick={(_, n) => {
          set({ selected: n.id });
          toggle(false);
        }}
        onPaneClick={() => {
          toggle(false);
          set({ selected: "" });
        }}
        onMove={(_, v) => set({ zoom: Math.round(v.zoom * 100) })}
        panOnDrag={hand ? true : [1, 2]}
        selectionOnDrag={!hand}
        selectionMode={SelectionMode.Partial}
        nodesDraggable={!hand}
        fitView
        fitViewOptions={{ padding: 0.095, maxZoom: 1.15 }}
        minZoom={0.18}
        maxZoom={2}
        deleteKeyCode={menu ? null : ["Delete", "Backspace"]}
        colorMode={light ? "light" : "dark"}
      >
        <Background
          color={light ? "#c4c8db" : "#383940"}
          gap={20}
          size={1.15}
        />
        <Panel position="top-left" className="tools">
          <button
            className="new"
            onClick={() => toggle(!library)}
            title="添加节点"
          >
            <Plus />
            添加节点
          </button>
          <i />
          <button
            className={!hand ? "chosen" : ""}
            onClick={() => pan(false)}
            title="选择"
          >
            <MousePointer2 />
          </button>
          <button
            title="平移"
            className={hand ? "chosen" : ""}
            onClick={() => pan(true)}
          >
            <Hand />
          </button>
          <i />
          <button
            disabled={!past.length}
            aria-label="撤销"
            title="撤销 Ctrl+Z"
            onClick={() => travel("past")}
          >
            <Undo2 />
          </button>
          <button
            disabled={!future.length}
            aria-label="重做"
            title="重做 Ctrl+Shift+Z"
            onClick={() => travel("future")}
          >
            <Redo2 />
          </button>
          <button
            disabled={!nodes.length}
            aria-label="自动布局"
            title="自动布局 L"
            onClick={() => rearrange(layout)}
          >
            <Network className="horizontal" />
          </button>
        </Panel>
        <Panel position="top-right" className="counts">
          <LayoutGrid />
          {nodes.length} 个节点
          <i />
          <Cable />
          {edges.length} 条连线
        </Panel>
        <Panel position="bottom-left" className="tools">
          <button title="缩小" onClick={() => rf.zoomOut()}>
            <Minus />
          </button>
          <button title="重置缩放" onClick={() => rf.zoomTo(1)}>
            {zoom}%
          </button>
          <button title="放大" onClick={() => rf.zoomIn()}>
            <Plus />
          </button>
          <i />
          <button title="适应画布" onClick={fit}>
            <Maximize />
          </button>
          <i />
          <button
            aria-label="快捷键"
            title="快捷键 ?"
            onClick={() => show("help")}
          >
            <Keyboard />
          </button>
        </Panel>
      </ReactFlow>
      {library && (
        <div className="popup library">
          <h4>节点库 · 点击或拖入画布</h4>
          {palette.map((k) => (
            <button
              draggable
              onDragStart={(e) => e.dataTransfer.setData("flowpilot", k)}
              key={k}
              onClick={() => insert(k)}
            >
              <Glyph kind={k} />
              {kinds[k].name}
              <div className="grow" />
              <Plus />
            </button>
          ))}
        </div>
      )}
      {!nodes.length && !library && (
        <div className="empty">
          <Orbit />
          <h2>从一个触发器开始</h2>
          <button onClick={() => insert("manual")}>
            <Plus />
            添加手动触发
          </button>
        </div>
      )}
    </div>
  );
}
function App() {
  const s = use();
  const [menu, show] = useState("");
  const [switching, switchView] = useState(false);
  const [light, setLight] = useState(
    () => localStorage.getItem("fp-theme") === "light",
  );
  useEffect(() => {
    const theme = light ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("fp-theme", theme);
  }, [light]);
  function recover(source: "run" | "release", id: string, rev: number) {
    if (
      confirm(
        "将 v" +
          rev +
          " 的节点和连线恢复为新草稿？保留当前名称，不改变生效版本或运行历史。",
      )
    )
      void act(() => s.restore(source, id));
  }
  useEffect(() => {
    void s.init();
    const warn = (e: BeforeUnloadEvent) => {
      if (use.getState().dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  }, []);
  async function act(fn: () => Promise<void>) {
    show("");
    if (fn !== s.save) switchView(true);
    try {
      await fn();
    } catch (e) {
      set({ error: (e as Error).message });
    } finally {
      switchView(false);
    }
  }
  if (switching) return <main className="loading">正在载入工作流…</main>;
  if (!s.doc)
    return <main className="loading">{s.error || "正在连接工作区…"}</main>;
  return (
    <>
      <header>
        <div className="brand">
          <img src="/mark.svg" />
          FlowPilot
        </div>
        <i />
        <button
          aria-label="工作流列表"
          disabled={s.active === "starting"}
          className="workspace"
          onClick={() => show("flows")}
        >
          <Workflow />
          <span>工作空间</span>
          <ChevronDown />
        </button>
        <span className="slash">/</span>
        <input
          className="name"
          aria-label="工作流名称"
          maxLength={80}
          value={s.doc.name}
          onChange={(e) => s.rename(e.target.value)}
        />
        <div className="grow" />
        <button
          aria-label="模板库"
          title="模板库与导入导出"
          className="templates"
          disabled={s.active === "starting"}
          onClick={() => show("templates")}
        >
          <Layers3 />
          <span>模板库</span>
        </button>
        <button
          title={light ? "切换深色主题" : "切换浅色主题"}
          aria-label={light ? "切换深色主题" : "切换浅色主题"}
          onClick={() => setLight(!light)}
        >
          {light ? <Moon /> : <Sun />}
        </button>
        <button
          className="saved"
          title="保存 Ctrl+S"
          onClick={() => act(s.save)}
        >
          {s.saving ? <LoaderCircle className="spin" /> : <CloudCheck />}
          <span>{s.saving ? "保存中" : s.dirty ? "未保存" : "已保存"}</span>
        </button>
        <i />
        <button
          className="history"
          aria-label="运行历史"
          onClick={async () => {
            const id = s.doc!.id;
            try {
              const rows = await api<typeof s.history>(
                "/workflows/" + id + "/runs",
              );
              if (use.getState().doc?.id === id) {
                set({ history: rows });
                show("history");
              }
            } catch (e) {
              set({ error: (e as Error).message });
            }
          }}
        >
          <History />
          <span>运行历史</span>
        </button>
        <Automation
          key={s.doc.id}
          fid={s.doc.id}
          restore={(id, rev) => recover("release", id, rev)}
        />
        {s.active ? (
          <button
            className="cancel"
            disabled={s.active === "starting"}
            onClick={() => s.cancel()}
          >
            <Square fill="currentColor" />
            取消运行
          </button>
        ) : (
          <button className="primary" onClick={() => s.execute()}>
            <Play fill="currentColor" />
            运行工作流
          </button>
        )}
      </header>
      <main>
        <div className="work">
          <ReactFlowProvider>
            <Editor light={light} show={show} menu={menu} />
          </ReactFlowProvider>
          <ConsolePane />
        </div>
        <Inspector />
      </main>
      {(menu === "templates" || menu === "help") && (
        <Studio help={menu === "help"} close={() => show("")} act={act} />
      )}
      {(menu === "flows" || menu === "history") && (
        <>
          <div className="shade" onClick={() => show("")} />
          <div className={"popup " + menu}>
            {menu === "flows" ? (
              <>
                <h4>我的工作流</h4>
                {s.flows.map((f) => (
                  <button key={f.id} onClick={() => act(() => s.load(f.id))}>
                    <Workflow />
                    {f.name}
                    <div className="grow" />
                    {f.id === s.doc?.id && <Check />}
                  </button>
                ))}
                <hr />
                <button onClick={() => act(() => s.create(false))}>
                  <Plus />
                  空白工作流
                </button>
                <button onClick={() => act(() => s.create(true))}>
                  <FilePlus2 />
                  从示例新建
                </button>
                <h4>示例 · 创建副本</h4>
                {examples.map((ex) => (
                  <button
                    key={ex.name}
                    aria-label={"新建示例：" + ex.name}
                    onClick={() => act(() => s.create(ex))}
                  >
                    <GitBranch />
                    {ex.name}
                  </button>
                ))}
                <hr />
                <button className="danger" onClick={() => act(s.remove)}>
                  <Trash2 />
                  删除当前工作流
                </button>
              </>
            ) : (
              <>
                <h4>运行历史 · 最近 30 次</h4>
                {!s.history.length && <p>暂无运行记录</p>}
                {s.history.map((r) => (
                  <div className="row runRow" key={r.id}>
                    <button
                      disabled={!!s.active}
                      onClick={() =>
                        act(async () => {
                          set({ tab: "log" });
                          await s.inspect(r.id);
                        })
                      }
                    >
                      <Light status={r.status} />
                      {new Date(r.started).toLocaleString("zh-CN", {
                        hour12: false,
                      })}{" "}
                      <small>
                        {sourceName[r.source]} · v{r.revision}
                      </small>
                      <ChevronRight />
                    </button>
                    <button
                      className="recover"
                      disabled={!!s.active}
                      aria-label={"恢复运行版本 v" + r.revision}
                      title="从此快照恢复草稿"
                      onClick={() => recover("run", r.id, r.revision)}
                    >
                      <RotateCcw />
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        </>
      )}
      {s.error && (
        <div role="alert" className="toast">
          <AlertCircle />
          {s.error}
          <button title="关闭提示" onClick={() => set({ error: "" })}>
            <X />
          </button>
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
