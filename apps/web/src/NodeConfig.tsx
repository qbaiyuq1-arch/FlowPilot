import { useState } from "react";
import { FlaskConical } from "lucide-react";
import { ModelFields } from "./Automation";
import { api, format, ops, useEditor, type Card, type Run } from "./model";

function ReferencePicker({ node }: { node: Card }) {
  const { nodes, edges, config } = useEditor();
  const ancestors = new Set([node.id]);
  for (const id of ancestors)
    for (const e of edges) if (e.target === id) ancestors.add(e.source);
  const upstream = nodes.filter((n) => n.id !== node.id && ancestors.has(n.id));
  return (
    <label className="refs">
      插入引用
      <select
        value=""
        onChange={(e) => {
          const token = "{{ " + e.target.value + " }}";
          config(
            "value",
            node.data.kind === "template" && node.data.value !== "{{ input }}"
              ? node.data.value + token
              : token,
          );
        }}
      >
        <option value="" disabled>
          选择输入或上游字段…
        </option>
        <option value="input">当前输入 · input</option>
        {upstream
          .filter((n) => n.data.kind === "set")
          .map((n) => (
            <option key={n.id} value={"vars." + n.data.key}>
              变量 · {n.data.key}
            </option>
          ))}
        {upstream.map((n) => (
          <option key={n.id} value={"nodes." + n.id + ".output"}>
            {n.data.name} · {n.id}
          </option>
        ))}
      </select>
    </label>
  );
}

export function NodeConfig({ node }: { node: Card }) {
  const { kind, value, path, key, op, retries } = node.data;
  const config = useEditor((s) => s.config);
  if (kind === "manual")
    return (
      <label>
        手动测试输入 (JSON)
        <textarea
          value={value}
          maxLength={2048}
          placeholder="{}"
          onChange={(e) => config("value", e.target.value)}
        />
        <p>
          仅手动运行使用。Webhook 使用请求体，定时任务传入
          scheduled_at。请勿输入密钥。
        </p>
      </label>
    );
  if (kind === "ai")
    return (
      <>
        <ModelFields node={node} />
        <ReferencePicker node={node} />
      </>
    );
  if (kind === "export")
    return (
      <label>
        文件类型
        <select
          value={node.data.format ?? "json"}
          onChange={(e) => config("format", e.target.value)}
        >
          <option value="json">JSON</option>
          <option value="txt">纯文本 TXT</option>
          <option value="md">Markdown</option>
        </select>
        <p>
          结果保存在运行历史。成功后可在「最终输出」下载，不会自动写入电脑目录。
        </p>
      </label>
    );
  if (kind === "http")
    return (
      <label>
        临时错误重试
        <select
          value={retries ?? 0}
          onChange={(e) => config("retries", Number(e.target.value))}
        >
          {[0, 1, 2].map((n) => (
            <option key={n} value={n}>
              {n ? n + " 次" : "不重试"}
            </option>
          ))}
        </select>
      </label>
    );
  if (kind === "delay")
    return (
      <label>
        延迟（毫秒）
        <input
          type="number"
          min={1}
          max={30000}
          value={value}
          onChange={(e) => config("value", e.target.value)}
        />
        <p>1–30000 毫秒。等待后原样传递输入，不阻塞独立分支。</p>
      </label>
    );
  if (kind === "merge")
    return (
      <div className="notice">
        至少连接两个输入。按端口 A → D
        的顺序输出数组，忽略未选分支。若所有输入均跳过，合并节点也会跳过。
      </div>
    );
  if (kind === "filter" || kind === "if")
    return (
      <>
        <label>
          {kind === "if" ? "判断字段" : "数组元素字段"}
          <input
            className="mono"
            value={path ?? ""}
            placeholder={kind === "if" ? "input.data.total" : "price"}
            onChange={(e) => config("path", e.target.value)}
          />
        </label>
        <p>
          {kind === "if"
            ? "例如 input.data.total 或 vars.total；留空比较整个输入。"
            : "例如 count；留空比较每个元素本身。"}
        </p>
        <label>
          比较方式
          <select
            value={op ?? "eq"}
            onChange={(e) => config("op", e.target.value)}
          >
            {Object.entries(ops).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          比较值
          <input
            value={value}
            onChange={(e) => config("value", e.target.value)}
          />
        </label>
        <ReferencePicker node={node} />
        <p>
          数字、布尔值及数组按 JSON 解析。用双引号指定字符串。
          {kind === "if"
            ? "将原始输入发送到选中的出口。"
            : "只保留满足条件的元素。"}
        </p>
      </>
    );
  if (kind === "set" || kind === "template")
    return (
      <>
        {kind === "set" && (
          <label>
            变量名
            <input
              className="mono"
              value={key ?? ""}
              onChange={(e) => config("key", e.target.value)}
            />
          </label>
        )}
        <label>
          {kind === "set" ? "变量值" : "模板内容"}
          <textarea
            maxLength={2048}
            value={value}
            onChange={(e) => config("value", e.target.value)}
          />
        </label>
        <ReferencePicker node={node} />
        <p>
          {kind === "set"
            ? "变量名在工作流内唯一，变量值同时作为本节点输出。支持 JSON 或文本。"
            : "单独引用会保留原始类型；嵌入文本时转为字符串。"}
          可在引用末尾添加字段路径，如 <code>{"{{ input.items.0.name }}"}</code>
          。
        </p>
      </>
    );
  return null;
}

export function stepInput(run: Run, index: number) {
  const step = run.steps[index];
  if (!step || !["success", "running", "failed"].includes(step.status))
    return {};
  if (step.attempts != null) return step.input;
  // Runs recorded before M2 have only linear predecessor outputs.
  return index > 0 && run.steps[index - 1].attempts == null
    ? run.steps[index - 1].result
    : {};
}

export function Debugger({ node }: { node: Card }) {
  const run = useEditor((s) => s.run);
  const index = run?.steps.findIndex((step) => step.node === node.id) ?? -1;
  const ancestors = new Set([node.id]);
  for (const id of ancestors) {
    for (const edge of run?.snapshot.edges ?? []) {
      if (edge.target === id) ancestors.add(edge.source);
    }
  }
  const outputs = Object.fromEntries(
    (run?.steps ?? [])
      .filter(
        (s) =>
          s.status === "success" && s.node !== node.id && ancestors.has(s.node),
      )
      .map((s) => [s.node, s.result]),
  );
  const variables = Object.fromEntries(
    (run?.snapshot.nodes ?? [])
      .filter((n) => n.kind === "set" && n.key && Object.hasOwn(outputs, n.id))
      .map((n) => [n.key, outputs[n.id]]),
  );
  const [input, edit] = useState(() =>
    format(
      run && index >= 0
        ? stepInput(run, index)
        : node.data.kind === "merge" || node.data.kind === "filter"
          ? []
          : {},
    ),
  );
  const [context, editContext] = useState(() => format({ variables, outputs }));
  const [loading, busy] = useState(false);
  const [error, fail] = useState("");
  const [result, display] = useState("");
  async function test() {
    busy(true);
    fail("");
    display("");
    try {
      const { variables, outputs } = JSON.parse(context);
      const response = await api<{ result: unknown; branch?: string }>(
        "/debug",
        "POST",
        {
          node: { ...node.data, id: node.id, x: 0, y: 0 },
          input: JSON.parse(input),
          variables,
          outputs,
        },
      );
      display(
        (response.branch
          ? "出口：" + (response.branch === "true" ? "是" : "否") + "\n"
          : "") + format(response.result),
      );
    } catch (e) {
      fail(e instanceof SyntaxError ? "请填写有效 JSON" : (e as Error).message);
    } finally {
      busy(false);
    }
  }
  return (
    <>
      <p>
        仅执行当前节点，不触发上下游、不写入历史。
        {run ? "已从运行快照 v" + run.revision + " 预填可用数据。" : ""}
        {["http", "ai"].includes(node.data.kind)
          ? "将发出真实请求，可能产生费用。"
          : ""}
      </p>
      <label>
        调试输入 (JSON)
        <textarea value={input} onChange={(e) => edit(e.target.value)} />
      </label>
      <details>
        <summary>变量与节点输出</summary>
        <textarea
          aria-label="调试上下文"
          value={context}
          onChange={(e) => editContext(e.target.value)}
        />
      </details>
      <button disabled={loading} className="primary debug" onClick={test}>
        <FlaskConical />
        {loading ? "执行中…" : "单独执行"}
      </button>
      {error && <p className="failed">{error}</p>}
      {result && <pre data-testid="debug-output">{result}</pre>}
    </>
  );
}
