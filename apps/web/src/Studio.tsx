import { useEffect, useRef, useState } from "react";
import {
  X,
  Import,
  Download,
  Layers3,
  ArrowUpRight,
  Keyboard,
} from "lucide-react";
import { useEditor, kinds, starter } from "./model";
import { examples } from "./examples";

const cards = [
  {
    name: "订单数据提取",
    graph: starter(),
    description: "从示例接口读取订单总额。",
  },
  ...examples,
];

const shortcuts = [
  ["撤销", "Ctrl + Z"],
  ["重做", "Ctrl + Shift + Z"],
  ["保存", "Ctrl + S"],
  ["运行工作流", "Ctrl + Enter"],
  ["自动布局", "L"],
  ["适应画布", "F"],
  ["添加节点", "A"],
  ["删除所选", "Delete"],
  ["关闭面板", "Esc"],
  ["快捷键", "?"],
];

async function download() {
  await useEditor.getState().save();
  const { doc, dirty } = useEditor.getState();
  if (!doc || dirty) throw Error("请等待草稿保存后重试");
  const r = await fetch(
    "/api/workflows/" + doc.id + "/template?revision=" + doc.revision,
  );
  if (!r.ok) throw Error((await r.json()).detail);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await r.blob());
  a.download = doc.name + ".flowpilot.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

type Props = {
  help: boolean;
  close: () => void;
  act: (fn: () => Promise<void>) => void;
};
export function Studio({ help, close, act }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [error, fail] = useState("");
  const Icon = help ? Keyboard : Layers3;
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      onClose={close}
      className="automate studio"
      aria-label={help ? "快捷键" : "模板库"}
    >
      <div className="row">
        <span className="glyph">
          <Icon />
        </span>
        <div className="grow">
          <strong>{help ? "编辑器快捷键" : "模板库"}</strong>
          <small>
            {help
              ? "在画布上使用 · Mac 请用 ⌘ 代替 Ctrl"
              : "从模板创建独立草稿，不改变原工作流"}
          </small>
        </div>
        <button aria-label="关闭窗口" onClick={close}>
          <X />
        </button>
      </div>
      {help ? (
        <div className="shortcuts">
          {shortcuts.map(([name, key]) => (
            <div className="row" key={key}>
              {name}
              <kbd>{key}</kbd>
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="cards">
            {cards.map((ex) => (
              <button
                key={ex.name}
                onClick={() => act(() => useEditor.getState().create(ex))}
              >
                <div className="row">
                  <strong>{ex.name}</strong>
                  <ArrowUpRight />
                </div>
                <p>{ex.description}</p>
                <div className="row">
                  {ex.graph.nodes.map((n) => {
                    const Glyph = kinds[n.kind].icon;
                    return (
                      <Glyph
                        key={n.id}
                        style={{ color: kinds[n.kind].color }}
                      />
                    );
                  })}
                  <small>{ex.graph.nodes.length} 节点</small>
                </div>
              </button>
            ))}
          </div>
          <div className="row actions">
            <input
              type="file"
              ref={file}
              hidden
              accept=".json,application/json"
              aria-label="选择模板文件"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                e.target.value = "";
                if (picked) act(() => useEditor.getState().importFile(picked));
              }}
            />
            <button className="primary" onClick={() => file.current?.click()}>
              <Import />
              导入模板
            </button>
            <button
              onClick={() => {
                fail("");
                void download().catch((e) => fail(e.message));
              }}
            >
              <Download />
              导出当前草稿
            </button>
          </div>
          <p>
            JSON · 最大 256
            KiB。保留提示词、请求地址和手动输入，不带模型连接、发布设置或运行记录。分享前请检查文本中的私密信息。
          </p>
          {error && (
            <p role="alert" className="failed">
              {error}
            </p>
          )}
        </>
      )}
    </dialog>
  );
}
