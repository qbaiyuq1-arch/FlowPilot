import { kinds, type Config, type Graph, type Kind } from "./model";

function point(
  id: string,
  kind: Kind,
  column: number,
  row = 0,
  options: Partial<Config> = {},
) {
  return {
    id,
    kind,
    x: column * 274,
    y: row * 190,
    name: kinds[kind].name,
    value: kinds[kind].value,
    ...options,
  };
}
function link(
  source: string,
  target: string,
  sourceHandle: Graph["edges"][number]["sourceHandle"] = "out",
  targetHandle: Graph["edges"][number]["targetHandle"] = "in",
) {
  return { source, target, sourceHandle, targetHandle };
}
export const examples: { name: string; description: string; graph: Graph }[] = [
  {
    name: "自动化通知",
    description: "把传入的消息生成可下载的文本。",
    graph: {
      nodes: [
        point("start", "manual", 0, 0, {
          value: '{"text":"来自 FlowPilot 的消息"}',
        }),
        point("message", "template", 1, 0, { value: "收到通知：{{ input }}" }),
        point("file", "export", 2, 0, { format: "txt" }),
      ],
      edges: [link("start", "message"), link("message", "file")],
    },
  },
  {
    name: "AI 订单摘要",
    description: "连接模型，生成 Markdown 摘要。",
    graph: {
      nodes: [
        point("start", "manual", 0),
        point("http", "http", 1),
        point("ai", "ai", 2, 0.75),
        point("file", "export", 3, 0.75, { format: "md" }),
      ],
      edges: [link("start", "http"), link("http", "ai"), link("ai", "file")],
    },
  },
  {
    name: "订单条件分流",
    description: "按金额分两条路径，最后合并。",
    graph: {
      nodes: [
        point("start", "manual", 0),
        point("amount", "set", 1, 0, {
          key: "total",
          value: "128",
          name: "订单金额",
        }),
        point("check", "if", 2, 0, {
          path: "vars.total",
          op: "ge",
          value: "100",
        }),
        point("high", "template", 3, -0.65, {
          name: "大额订单",
          value: "大额订单：{{ vars.total }}",
        }),
        point("low", "template", 3, 0.65, {
          name: "常规订单",
          value: "常规订单：{{ vars.total }}",
        }),
        point("join", "merge", 4),
        point("end", "output", 5),
      ],
      edges: [
        link("start", "amount"),
        link("amount", "check"),
        link("check", "high", "true"),
        link("check", "low", "false"),
        link("high", "join", "out", "a"),
        link("low", "join", "out", "b"),
        link("join", "end"),
      ],
    },
  },
  {
    name: "并行汇总",
    description: "同时执行两项任务，按端口汇总。",
    graph: {
      nodes: [
        point("start", "manual", 0),
        point("wait", "delay", 1, -0.65, { value: "1800" }),
        point("slow", "template", 2, -0.65, {
          name: "分支 A",
          value: "慢分支",
        }),
        point("fast", "template", 1.5, 0.65, {
          name: "分支 B",
          value: "快分支",
        }),
        point("join", "merge", 3),
        point("end", "output", 4),
      ],
      edges: [
        link("start", "wait"),
        link("wait", "slow"),
        link("start", "fast"),
        link("fast", "join", "out", "b"),
        link("slow", "join", "out", "a"),
        link("join", "end"),
      ],
    },
  },
  {
    name: "订单商品筛选",
    description: "从商品数组中筛出数量至少 60 的项。",
    graph: {
      nodes: [
        point("start", "manual", 0),
        point("http", "http", 1),
        point("items", "extract", 2, 0, { value: "data.items" }),
        point("choose", "filter", 3, 1, {
          path: "count",
          op: "ge",
          value: "60",
        }),
        point("end", "output", 4, 1),
      ],
      edges: [
        link("start", "http"),
        link("http", "items"),
        link("items", "choose"),
        link("choose", "end"),
      ],
    },
  },
];
